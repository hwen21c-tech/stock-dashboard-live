#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""⏱️ 스튜디오 시간대 버튼 회귀 검증 (2026-12-03)

스튜디오(`content-v2.html` · `preview-content-v2.html`)를 고칠 때마다 이 스크립트를 돌린다.

  python3 scripts/verify_studio_slots.py                 # 라이브: Vercel(동적) + GitHub Pages(정적)
  python3 scripts/verify_studio_slots.py --url URL ...   # 원하는 주소만
  python3 scripts/verify_studio_slots.py --quick          # 위쪽 버튼만(로컬 반복용)

검증 규칙 (brief 2026-12-03)
  · content_auto_latest.json 의 두 사본(정적 사본 · Vercel 사본) 중 '더 새로운' 사본을 기준값으로 삼는다.
  · 오늘 날짜 + shorts.script 가 있는 슬롯(pre·lunch·close·after)은
      - 위 🦊 시간대 1클릭 버튼과 아래 ⏱️ 시간대 원클릭 템플릿 버튼을 **하나씩 직접 클릭**해서
      - '대기 중'이 뜨지 않고, 실제 컷 수(= infographicModel.cuts 개수)와 제목·공식 배지가 화면에 올라오면 PASS.
      - 옛 샘플(4,869.96)이 뜨면 즉시 FAIL.
  · 오늘 초안이 없는 슬롯은 '대기 중'이 정상 — 다만 옛 샘플을 채우면 FAIL.
  · 콘솔 오류 0 이어야 PASS. 하나라도 어긋나면 exit 1.
"""
import argparse
import json
import re
import sys
import time
import urllib.parse
import urllib.request

VERCEL = 'https://stock-dashboard-live-bice.vercel.app'
PAGES = 'https://hwen21c-tech.github.io/stock-dashboard/preview-content-v2.html'
TARGETS = [
    {'name': 'vercel', 'url': VERCEL + '/content-v2.html', 'data': VERCEL + '/data/content_auto_latest.json'},
    {'name': 'pages', 'url': PAGES, 'data': 'https://hwen21c-tech.github.io/stock-dashboard/data/content_auto_latest.json'},
]
SLOTS = ['pre', 'noon', 'close', 'after']
OFFICIAL_BADGE = {'pre': '🌅 장전', 'lunch': '☀️ 점심', 'noon': '☀️ 점심', 'close': '🌆 정규마감', 'after': '🌙 통합마감'}
SAMPLE_MARK = '4,869.96'


def today():
    return time.strftime('%Y-%m-%d', time.localtime())


def http_json(url):
    sep = '&' if '?' in url else '?'
    req = urllib.request.Request(url + sep + 'cb=' + str(int(time.time() * 1000)),
                                 headers={'Cache-Control': 'no-cache', 'Pragma': 'no-cache'})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode('utf-8'))


def score(j):
    if not isinstance(j, dict):
        return -1
    t = 0
    try:
        t = int(time.mktime(time.strptime(str(j.get('updatedAt') or j.get('date'))[:19], '%Y-%m-%dT%H:%M:%S')))
    except Exception:
        t = 0
    n = 0
    for k, nd in (j.get('slots') or {}).items():
        if isinstance(nd, dict) and str(nd.get('date') or '')[:10] == today() \
                and str(((nd.get('shorts') or {}).get('script')) or '').strip():
            n += 1
    return n * 10 ** 13 + t


def best_feed(targets):
    """두 사본 중 페이지가 고를 '더 새로운' 초안 + 어느 사본인지."""
    cands = []
    for t in targets:
        try:
            cands.append((score(http_json(t['data'])), t['data'], http_json(t['data'])))
        except Exception as e:
            print('  ! 초안 읽기 실패 %s — %s' % (t['data'], e))
    if not cands:
        return None, ''
    cands.sort(key=lambda x: -x[0])
    return cands[0][2], cands[0][1]


def expected_slot(feed, slot):
    """오늘 그 슬롯의 기대값 — 없으면 None."""
    s = str(slot)
    alt = 'lunch' if s == 'noon' else ('noon' if s == 'lunch' else s)
    slots = (feed or {}).get('slots') or {}
    node = slots.get(s) if s in slots else slots.get(alt)
    if not isinstance(node, dict):
        return None
    if str(node.get('date') or '')[:10] != today():
        return None
    sh = node.get('shorts') or {}
    if not str(sh.get('script') or '').strip():
        return None
    model = sh.get('infographicModel') or {}
    cuts = model.get('cuts') or []
    return {
        'slot': node.get('slot') or s,
        'date': str(node.get('date')),
        'title': str(sh.get('title') or (node.get('blog') or {}).get('title') or ''),
        'cuts': len(cuts) if cuts else None,
        'badge': OFFICIAL_BADGE.get(node.get('slot') or s, ''),
        'updatedAt': str(node.get('updatedAt') or ''),
    }


JS_STATE = """() => {
  const panel = document.getElementById('panelShorts');
  const txt = el => el ? String(el.innerText||'').replace(/\\s+/g,' ') : '';
  let cuts = -1, first = '', all = [];
  try { const t = window.WVID.timeline(); cuts = t.length; all = t.map(x => String(x.text||'')); first = all[0]||''; }
  catch (e) { cuts = -99; }
  let badge = ''; try { badge = String(window.WVID.badgeNow()||''); } catch (e) {}
  const ta = document.getElementById('wvPasteTa');
  const cv = document.querySelector('#panelShorts canvas') || document.querySelector('canvas');
  return {
    cuts: cuts, first: first, all: all.slice(0, 8), badge: badge,
    hint: txt(document.getElementById('wvPresetHint')),
    slotState: txt(document.getElementById('shSlotState')),
    panelText: txt(panel).slice(0, 4000),
    paste: ta ? String(ta.value||'').slice(0, 400) : '',
    canvas: !!cv,
    load: (window.CS2_SLOT_LOAD_INFO && window.CS2_SLOT_LOAD_INFO()) || null
  };
}"""


def open_studio(page, url):
    page.goto(url, wait_until='domcontentloaded', timeout=60000)
    page.wait_for_timeout(3000)
    page.click('#tabShorts')
    page.wait_for_timeout(500)
    if not page.evaluate("() => !!document.getElementById('wvPanel').open"):
        page.click('#wvPanel > summary')
        page.wait_for_timeout(400)


def click_slot(page, slot, lower):
    if lower:
        key = 'lunch' if slot == 'noon' else slot
        sel = '#wvPresetRow [data-wvpreset="%s"]' % key
    else:
        sel = '#panelShorts .slotrow [data-cs-slot="%s"]:not([data-wvpreset])' % slot
    loc = page.locator(sel).first
    loc.scroll_into_view_if_needed(timeout=8000)
    loc.click(timeout=8000)


def check_one(page, slot, lower, exp):
    """클릭 1회 검증 — [ok, reason]"""
    click_slot(page, slot, lower)
    page.wait_for_timeout(2600)
    st = page.evaluate(JS_STATE)
    where = ('아래 ⏱️ 템플릿' if lower else '위 🦊 1클릭') + ' · ' + slot
    msg_for = st['hint'] if lower else (st['slotState'] + ' ' + st['hint'])
    if exp:
        if st['cuts'] != (exp['cuts'] or st['cuts']) and exp['cuts']:
            return False, '%s — 컷 수 %s ≠ 기대 %s' % (where, st['cuts'], exp['cuts'])
        if st['cuts'] <= 0:
            return False, '%s — 대본이 올라오지 않음(대기)' % where
        if '대기' in msg_for:
            return False, '%s — "대기 중" 문구가 떴습니다: %s' % (where, msg_for[:120])
        if SAMPLE_MARK in st['panelText']:
            return False, '%s — 옛 샘플(%s)이 화면에 남았습니다' % (where, SAMPLE_MARK)
        if exp['badge'] and st['badge'] != exp['badge']:
            return False, '%s — 배지 %r ≠ 공식 %r' % (where, st['badge'], exp['badge'])
        if exp['title'] and exp['title'][:12] not in st['paste']:
            return False, '%s — 제목이 대본 칸에 없음: %r' % (where, st['paste'][:80])
        if not st['canvas']:
            return False, '%s — 캔버스 없음' % where
        if not st['first']:
            return False, '%s — 첫 컷 텍스트 비어 있음' % where
        return True, '%s — %d컷 · 배지 %s · 제목 %r' % (where, st['cuts'], st['badge'], st['paste'][:40])
    else:
        if st['cuts'] > 0 and (st['load'] or {}).get('ok'):
            return False, '%s — 오늘 초안이 없는데 대본이 올라왔습니다' % where
        wait_ok = ('대기' in msg_for) or ('오늘 대본 아직 없음' in msg_for)
        if not wait_ok:
            return False, '%s — 오늘 초안이 없는데 "대기 중" 안내가 없습니다: %s' % (where, msg_for[:120])
        if SAMPLE_MARK in st['panelText']:
            return False, '%s — 옛 샘플(%s)이 화면에 남았습니다' % (where, SAMPLE_MARK)
        return True, '%s — 오늘 초안 없음 → 대기 안내 정상(옛 샘플 없음)' % where


def verify(page, target, feed, quick=False):
    res = {'name': target['name'], 'url': target['url'], 'checks': [], 'console': []}
    errors, http_bad = [], []
    page.on('console', lambda m: errors.append('console: ' + m.text[:200]) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)[:200]))
    page.on('response', lambda r: http_bad.append('http %d: %s' % (r.status, r.url)) if r.status >= 400 else None)
    open_studio(page, target['url'])
    res['json_updatedAt'] = str((feed or {}).get('updatedAt') or '')
    for slot in SLOTS:
        exp = expected_slot(feed, slot)
        for lower in ([False] if quick else [False, True]):
            ok, why = check_one(page, slot, lower, exp)
            res['checks'].append({'slot': slot, 'button': 'lower' if lower else 'upper', 'pass': ok, 'why': why})
            print(('  ✅ ' if ok else '  ❌ ') + why)
    # 리소스 로드 실패는 http_bad 로 따로 본다(콘솔 문구만으로는 어느 요청인지 알 수 없다)
    errors = [e for e in errors if 'favicon' not in e and 'Failed to load resource' not in e]
    out = res['url']
    local = ('127.0.0.1' in out) or ('localhost' in out)
    http_bad = [h for h in http_bad if 'favicon' not in h]
    if local:   # 로컬 정적 서버에는 /api 서버리스가 없다 — 그 404 는 사이트 오류가 아니다
        http_bad = [h for h in http_bad if '/api/' not in h]
    res['console'] = errors[:20]
    res['http_bad'] = http_bad[:20]
    res['console_ok'] = (len(errors) == 0 and len(http_bad) == 0)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', action='append', default=None, help='검증할 스튜디오 주소')
    ap.add_argument('--quick', action='store_true', help='위쪽 🦊 1클릭 버튼만')
    ap.add_argument('--json-out', default='')
    a = ap.parse_args()

    targets = TARGETS
    if a.url:
        targets = []
        for u in a.url:
            base = u.split('/content-v2.html')[0].split('/preview-content-v2.html')[0]
            targets.append({'name': ('vercel' if 'vercel.app' in u else ('pages' if 'github.io' in u else 'custom')),
                            'url': u, 'data': base + '/data/content_auto_latest.json'})

    if not any(t['url'].startswith('http') for t in targets):
        print('검증할 주소가 없습니다.'); return 2

    feed, src = best_feed(targets)
    print('기준 초안: %s (updatedAt %s)' % (src, (feed or {}).get('updatedAt')))
    for s in SLOTS:
        e = expected_slot(feed, s)
        print('  · %-6s %s' % (s, ('오늘 초안 %d컷 · %s' % (e['cuts'] or 0, e['title'][:40])) if e else '오늘 초안 없음 → 대기 정상'))
    if not (feed or {}).get('slots'):
        print('❗ 초안 JSON 을 읽지 못해 검증할 수 없습니다.'); return 2

    from playwright.sync_api import sync_playwright
    results = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox'])
        for t in targets:
            print('\n▶ %s — %s' % (t['name'], t['url']))
            ctx = b.new_context(viewport={'width': 430, 'height': 932})
            page = ctx.new_page()
            try:
                results.append(verify(page, t, feed, quick=a.quick))
            except Exception as e:
                results.append({'name': t['name'], 'url': t['url'], 'error': str(e), 'checks': [], 'console_ok': False})
                print('  ❌ 예외: %s' % e)
            ctx.close()
        b.close()

    allpass = True
    for r in results:
        bad = [c for c in r.get('checks', []) if not c['pass']]
        ok = (not r.get('error')) and (not bad) and r.get('console_ok')
        allpass = allpass and ok
        print('\n%s %s — 체크 %d/%d%s' % ('✅ PASS' if ok else '❌ FAIL', r['name'],
              len(r.get('checks', [])) - len(bad), len(r.get('checks', [])),
              '' if r.get('console_ok') else ' · 콘솔오류 %d' % len(r.get('console'))))
        for c in bad:
            print('   · 실패: ' + c['why'])
        for e in (r.get('console', []) + r.get('http_bad', []))[:6]:
            print('   · ' + e)
    if a.json_out:
        json.dump({'at': time.strftime('%Y-%m-%d %H:%M:%S'), 'feed_src': src, 'results': results},
                  open(a.json_out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('\n' + ('🟢 ALL PASS' if allpass else '🔴 FAIL 있음'))
    return 0 if allpass else 1


if __name__ == '__main__':
    sys.exit(main())
