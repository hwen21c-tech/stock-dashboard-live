#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🦊 폭스 컴퍼니 → ✍️ 생활·수익 핸드오프 격리 검증 (2026-12-03)

확인하는 것
  1) `fox_studio_handoff`(생활·쇼핑 초안)로 `content-v2.html?handoff=1` 을 열면
     → 자동으로 ✍️ 생활·수익 + 쇼핑 커넥트(shopping)로 전환되고 주제·참고 자료가 채워진다.
  2) 1.5초 뒤 도는 피클 자동 초안(feedAuto)이 증시 초안으로 덮지 않는다.
     (야간선물 기준선 5,461.10 · 코스피 · 코스닥 0건)
  3) [🤖 AI 본문 생성] 요청 payload 와 생성 본문에 증시 키워드가 0건이다.
  4) [📥 폭스 컴퍼니 산출물 불러오기] 버튼 → 목록(증시 제외) → 고르면 카테고리·주제·자료가 바뀐다.
  5) 블로거 양식(1번 게으른주부)이 켜져 있어도 본문 구성이 '준비물 / 순서대로 따라하기'로 덮이지 않는다.

쓰는 법
  python3 sd_live/scripts/verify_studio_handoff.py                    # 로컬(작업 사본) · 실제 Gemini 생성 1회
  python3 sd_live/scripts/verify_studio_handoff.py --no-gen           # 로컬 · 생성 없이 화면/가드만
  python3 sd_live/scripts/verify_studio_handoff.py --url https://stock-dashboard-live-bice.vercel.app/content-v2.html
  python3 sd_live/scripts/verify_studio_handoff.py --url https://hwen21c-tech.github.io/stock-dashboard/preview-content-v2.html
  python3 sd_live/scripts/verify_studio_handoff.py --url .../preview-content-v2.html --static-gen
      · 정적(Pages) 버전은 Gemini 를 브라우저가 직접 부르므로, 키·응답을 목킹해 '프롬프트에 증시 값·양식 뼈대가 없는지'를 본다.
"""
import json
import os
import re
import socket
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # sd_live
WS = os.path.dirname(ROOT)
SHOT = os.path.join(WS, 'downloads', '_fc_shots', 'handoff_life_verify.png')

STOCK_WORDS = ['5,461', '5461', '야간선물', '야간 선물', '코스피', '코스닥', '시초가', '수급']
HANDOFF = {
    'v': 2, 'at': '2026-12-03T13:00:00.000Z',
    'dept': 'content', 'cat': 'shop', 'catLabel': '🛒 쇼핑',
    'kind': '상품 분석 보고서', 'request': '빅토리아 나눔접시 중 대 사이즈 분석',
    'title': '빅토리아 나눔접시 중 대 사이즈 분석 보고서',
    'headline': '경쟁 블로그 3곳을 비교한 실사용 관점 정리',
    'body': ('# 빅토리아 나눔접시 중 대 사이즈 분석 보고서\n\n'
             '## 왜 이 접시인가\n나눔접시는 반찬을 덜어 담을 때 국물이 새지 않는 턱이 핵심이다. 중(中) 사이즈는 2~3인, '
             '대(大)는 4인 가족 반찬 두 가지를 한 번에 담을 때 편하다.\n\n'
             '## 실측 비교\n- 중: 지름 21cm · 무게 480g · 2~3인\n- 대: 지름 25cm · 무게 640g · 4인\n\n'
             '## 구매 전 확인\n식기세척기 사용 가능 여부, 전자레인지 대응 여부, 바닥면 미끄럼 방지 코팅 여부를 확인한다.\n\n'
             '## 정리\n반찬을 두 가지 이상 담는다면 대, 국물 요리를 자주 담는다면 중이 낫다.'),
    'shots': ['나눔접시 중 vs 대 비교', '국물 안 새는 턱', '식세기 사용 후', '4인 상차림', '가격 비교', '정리'],
    'slot': 'live',
    'products': [{'name': '빅토리아 나눔접시 3P 세트', 'priceText': '24,900원', 'seller': '빅토리아몰'}],
    'books': [],
}

results = []


def ok(name, detail=''):
    results.append((True, name, detail))
    print('PASS  ' + name + ((' · ' + detail) if detail else ''), flush=True)


def bad(name, detail=''):
    results.append((False, name, detail))
    print('FAIL  ' + name + ((' · ' + detail) if detail else ''), flush=True)


def check(cond, name, detail=''):
    ok(name, detail) if cond else bad(name, detail)
    return cond


def find_node():
    import glob
    import shutil
    for c in [os.environ.get('NODE_BIN'), shutil.which('node'), '/workspace/.tools/node-v20.18.0-linux-x64/bin/node']:
        if c and os.path.exists(c):
            return c
    for pat in ['/workspace/.tools/node-v*/bin/node']:
        g = sorted(glob.glob(pat))
        if g:
            return g[-1]
    return 'node'


def gemini_key():
    for p in [os.path.join(WS, '.env.gemini.local'), os.path.join(ROOT, '.env.local')]:
        try:
            for line in open(p, encoding='utf-8'):
                m = re.match(r'\s*(?:GEMINI_API_KEY|GEMINI_KEY)\s*=\s*(.+)\s*$', line)
                if m:
                    return m.group(1).strip().strip('"').strip("'")
        except OSError:
            pass
    return os.environ.get('GEMINI_API_KEY', '')


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def start_dev_server():
    port = free_port()
    env = dict(os.environ)
    env['PORT'] = str(port)
    env['PATH'] = os.path.dirname(find_node()) + ':' + env.get('PATH', '')
    k = gemini_key()
    if k:
        env['GEMINI_API_KEY'] = k
    env.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    proc = subprocess.Popen([find_node(), 'dev_server.mjs'], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = 'http://127.0.0.1:%d' % port
    for _ in range(120):
        try:
            socket.create_connection(('127.0.0.1', port), 0.3).close()
            return proc, base + '/content-v2.html'
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError('dev_server 시작 실패')


ARTIFACTS = {
    'ok': True, 'action': 'artifacts', 'pending': 1,
    'items': [
        {'id': 'a1', 'dept': 'economy', 'kind': '시황 보고서', 'cat': 'stock', 'catLabel': '📈 증시',
         'title': '오늘 시황 — 야간선물 5,461.10 기준선', 'headline': '코스피 마감 정리', 'text': '야간선물 5,461.10 · 코스피 5,420',
         'status': 'pending', 'at': '2026-12-03T09:10:00.000Z'},
        {'id': 'a2', 'dept': 'content', 'kind': '상품 분석 보고서', 'cat': 'shop', 'catLabel': '🛒 쇼핑',
         'title': '빅토리아 나눔접시 중 대 사이즈 분석 보고서', 'headline': '경쟁 블로그 3곳 비교',
         'text': '나눔접시는 국물이 새지 않는 턱이 핵심이다. 중은 21cm, 대는 25cm.', 'status': 'approved',
         'at': '2026-12-03T12:40:00.000Z'},
        {'id': 'a3', 'dept': 'research', 'kind': '상품 블로그 리서치', 'cat': 'shop', 'catLabel': '🛒 쇼핑',
         'title': '인기 육아템 1개 — 동일 제품 블로그 5개', 'headline': '에누리 실측 1개',
         'text': '[실측 상품 1개]\n· 리안 육아 매트\n\n[동일 상품 블로그 5개]\n#1 리안 육아 매트 후기', 'status': 'pending',
         'at': '2026-12-03T12:55:00.000Z'},
    ],
}


def main():
    args = sys.argv[1:]
    url = args[args.index('--url') + 1] if '--url' in args else ''
    do_gen = '--no-gen' not in args
    static_gen = '--static-gen' in args
    if static_gen:
        do_gen = True
    local = not url
    proc = None
    if local:
        proc, url = start_dev_server()
    shot_dir = os.path.dirname(SHOT)
    os.makedirs(shot_dir, exist_ok=True)

    from playwright.sync_api import sync_playwright

    env_os = dict(os.environ)
    env_os.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    os.environ.update(env_os)

    console_err, page_err, reqs = [], [], []
    payload = {
        'ok': True, 'ok_count': 0, 'error': '',
        'view': '', 'cat': '', 'topic': '', 'src': '', 'out': '',
        'art_view': '', 'art_cat': '', 'art_topic': '', 'art_src': '', 'art_items': [],
    }
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(args=['--no-sandbox'], env={'LD_LIBRARY_PATH': '/workspace/.libs', 'HOME': WS})
            ctx = browser.new_context(viewport={'width': 400, 'height': 900}, locale='ko-KR')
            page = ctx.new_page()
            page.on('console', lambda m: console_err.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_err.append(str(e)))
            page.on('request', lambda r: reqs.append(r) if '/api/content-ai' in r.url and r.method == 'POST' else None)

            # 📥 산출물 목록은 목킹한다(서버 Supabase 상태와 무관하게 결정론적으로)
            def on_route(route):
                try:
                    body = json.loads(route.request.post_data or '{}')
                except Exception:
                    body = {}
                if body.get('action') == 'artifacts':
                    route.fulfill(status=200, content_type='application/json; charset=utf-8',
                                  body=json.dumps(ARTIFACTS, ensure_ascii=False))
                else:
                    route.continue_()

            page.route('**/api/company-task*', on_route)

            CAND_BODY = {
                'titles': [{'type': '호기심형', 'text': '나눔접시 중·대, 무엇이 다를까'},
                           {'type': 'SEO형', 'text': '빅토리아 나눔접시 중 대 비교 3가지'},
                           {'type': '친근형', 'text': '반찬 담을 접시, 이거 하나만 보세요'}],
                'tags': ['나눔접시', '빅토리아', '주방그릇', '반찬접시', '4인식기', '중대비교', '식세기', '국물접시', '살림템', '주방살림'],
                'seoKeywords': ['빅토리아 나눔접시', '나눔접시 중 대', '반찬 접시 추천'],
                'gaps': ['대부분 용량만 비교한다 — 국물 높이를 빠뜨린다', '식세기 사용 후 변색을 안 쓴다'],
                'stickers': [{'id': 'cook_start', 'where': '도입부'}],
                'body': ('## 왜 나눔접시인가\n나눔접시는 국물이 새지 않는 턱이 핵심입니다. 반찬을 덜어 담을 때 '
                         '국물이 흘러 상이 젖는 일이 없습니다. 중과 대의 차이는 지름과 무게에서 갈립니다.\n\n'
                         '## 중과 대, 무엇이 다른가\n| 구분 | 중 | 대 |\n|---|---|---|\n| 지름 | 21cm | 25cm |\n'
                         '| 무게 | 480g | 640g |\n| 인원 | 2~3인 | 4인 |\n\n'
                         '## 구매 전 확인\n식기세척기 대응 여부와 전자레인지 사용 가능 여부를 확인하세요. '
                         '바닥면 미끄럼 방지 코팅이 있으면 상에서 밀리지 않습니다.\n\n'
                         '## 정리\n반찬을 두 가지 이상 담는다면 대, 국물 요리를 자주 담는다면 중이 낫습니다. '
                         '가격 차이는 세트 구성에 따라 달라지므로 결제 전 총액을 확인하세요.'),
                'warnings': [],
            }
            gem_reqs = []

            def on_gem(route_):
                gem_reqs.append(route_.request.post_data or '')
                payload = 'data: ' + json.dumps({'candidates': [{'content': {'parts': [{'text': json.dumps(CAND_BODY, ensure_ascii=False)}]}, 'finishReason': 'STOP'}]}, ensure_ascii=False) + '\n\n'
                route_.fulfill(status=200, content_type='text/event-stream', body=payload)

            if static_gen:
                page.route('**generativelanguage.googleapis.com/**', on_gem)
                ctx.add_init_script("try{localStorage.setItem('cs_gemini_api_key','test-key-000000');}catch(e){}")
            ctx.add_init_script("localStorage.setItem('fox_studio_handoff', %s);" % json.dumps(json.dumps(HANDOFF, ensure_ascii=False), ensure_ascii=False))
            if local or 'vercel.app' in url:
                ctx.add_init_script("try{localStorage.removeItem('content_lc5_active_v1');}catch(e){}")

            page.goto(url + ('&' if '?' in url else '?') + 'handoff=1', wait_until='domcontentloaded')
            filled = False
            for _ in range(120):
                try:
                    if page.evaluate('!!(window.__foxHandoffApplied)'):
                        filled = True
                        break
                except Exception:
                    pass
                time.sleep(0.12)
            check(filled, '핸드오프 수신 · 주제/자료 채움 실행')
            time.sleep(2.4)   # feedAuto(1.5초) 이후까지 기다려 증시 초안이 덮는지 본다

            def snap():
                return page.evaluate("""() => {
                  const v = document.documentElement.getAttribute('data-cs-view') || '';
                  const t = document.getElementById('topic');
                  const s = document.getElementById('srcMaterial');
                  const o = document.getElementById('outText');
                  let cat = ''; try { cat = (window.CS2_LC5 && window.CS2_LC5.current()) || ''; } catch(e){}
                  return { view: v, cat: cat, topic: (t && t.value) || '', src: (s && s.value) || '', out: (o && o.textContent) || '' };
                }""")

            st = snap()
            payload.update({'view': st['view'], 'cat': st['cat'], 'topic': st['topic'], 'src': st['src'], 'out': st['out']})
            check(st['view'] == 'life', '자동 전환 ✍️ 생활·수익 (data-cs-view=life)', st['view'])
            check(st['cat'] == 'shopping', '카테고리 자동 선택 · shopping(🛍️ 쇼핑 커넥트)', st['cat'])
            check('나눔접시' in st['topic'], '주제에 핸드오프 제목', st['topic'][:40])
            check('나눔접시' in st['src'], '참고 자료에 초안 본문', '%d자' % len(st['src']))
            joined = ' '.join([st['topic'], st['src'], st['out']])
            hits = [w for w in STOCK_WORDS if w in joined]
            check(not hits, '자동 초안(feedAuto)이 증시 데이터로 덮지 않음', '증시 키워드 0건' if not hits else '남음: ' + ', '.join(hits))

            if do_gen:
                # 🤖 AI 본문 생성 — 요청 payload 를 붙잡아 검사한다
                page.evaluate("""() => {
                  const b = document.getElementById('stepGenBtn') || document.getElementById('genBtn');
                  if (b) b.scrollIntoView({block:'center'});
                }""")
                time.sleep(0.4)
                page.click('#stepGenBtn' if page.query_selector('#stepGenBtn') else '#genBtn')
                body_txt, waited = '', 0
                for _ in range(300):   # 최대 90초
                    try:
                        body_txt = page.evaluate("(document.getElementById('outText')||{}).textContent || ''")
                    except Exception:
                        body_txt = ''
                    if len(body_txt.strip()) > 400:
                        break
                    time.sleep(0.3)
                    waited += 0.3
                if static_gen:
                    prompt_txt = ' '.join(gem_reqs)
                    check(bool(prompt_txt.strip()), '정적 생성 요청 캡처(Gemini)', '%d건' % len(gem_reqs))
                    phr = [w for w in ['5,461', '야간선물', '야간 선물', '코스피', '코스닥'] if w in prompt_txt]
                    check(not phr, '정적 프롬프트에 증시 값 0건', '0건' if not phr else '남음: ' + ', '.join(phr))
                    check('말투·호흡·줄바꿈' in prompt_txt, '정적 프롬프트 · 양식은 말투·호흡만(rhythmOnly)', 'rhythmOnly 적용')
                    struct_injected = ('구성 뼈대(위에서부터 이 순서대로' in prompt_txt
                                       or '- 준비물 — ' in prompt_txt
                                       or '반드시 넣는 블록' in prompt_txt)
                    check(not struct_injected, '정적 프롬프트 · 양식 구성 뼈대(준비물·따라하기) 미주입',
                          '구성 뼈대 미주입' if not struct_injected else '주입됨')
                gen_pay = None
                for r in reqs:
                    try:
                        j = json.loads(r.post_data or '{}')
                    except Exception:
                        continue
                    if j.get('action') == 'blog':
                        gen_pay = j
                        break
                if gen_pay and not static_gen:
                    check(gen_pay.get('theme') != 'stock', '생성 payload · theme 이 stock 이 아님', str(gen_pay.get('theme')))
                    check(gen_pay.get('category') == 'shopping', '생성 payload · category=shopping', str(gen_pay.get('category')))
                    check(not gen_pay.get('foxPunch'), '생성 payload · foxPunch 없음', repr(gen_pay.get('foxPunch')))
                    pj = json.dumps(gen_pay, ensure_ascii=False)
                    ph = [w for w in STOCK_WORDS if w in pj]
                    check(not ph, '생성 payload 에 증시 데이터 0건', '0건' if not ph else '남음: ' + ', '.join(ph))
                    check('stockGuard' in pj or gen_pay.get('theme') == 'life', '생성 payload · 생활 가드 표시', str(gen_pay.get('stockGuard') or gen_pay.get('theme')))
                elif not static_gen:
                    bad('생성 요청 payload 캡처', 'action=blog 요청을 못 잡음 (요청 %d건)' % len(reqs))
                check(len(body_txt.strip()) > 400, 'AI 본문 생성 완료', '%d자 (%.1f초)' % (len(body_txt), waited))
                bh = [w for w in ['야간선물', '야간 선물', '코스피', '코스닥', '5,461'] if w in body_txt]
                check(not bh, '생성 본문에 증시 키워드 0건', '0건' if not bh else '남음: ' + ', '.join(bh))
                sh = [w for w in ['준비물', '순서대로 따라하기'] if w in body_txt]
                check(not sh, '블로거 양식(1번) 구성 뼈대가 본문을 덮지 않음', '준비물/따라하기 0건' if not sh else '남음: ' + ', '.join(sh))
                payload['out'] = body_txt[:4000]

            # 📥 폭스 컴퍼니 산출물 불러오기
            page.evaluate("() => { const b = document.getElementById('fcArtBtn'); if (b) b.scrollIntoView({block:'center'}); }")
            page.click('#fcArtBtn')
            opts = []
            for _ in range(80):
                opts = page.evaluate("() => Array.from(document.querySelectorAll('#fcArtSel option')).map(o => o.textContent)")
                if len(opts) > 1:
                    break
                time.sleep(0.15)
            payload['art_items'] = opts
            check(len(opts) >= 3, '산출물 불러오기 · 목록 표시', '%d개' % max(0, len(opts) - 1))
            check(all('야간선물' not in o and '시황' not in o for o in opts), '산출물 목록에서 증시 산출물 제외', ' · '.join(o[:22] for o in opts[1:]))
            vals = page.evaluate("() => Array.from(document.querySelectorAll('#fcArtSel option')).map(o => o.value)")
            pick_idx = 1
            for i, t in enumerate(opts[1:], start=1):
                # 지금 주제와 다른 산출물을 골라야 '주제 교체'가 실제로 확인된다
                if '육아템' in t and '육아템' not in st['topic']:
                    pick_idx = i
                    break
                if '나눔접시' in t and '나눔접시' not in st['topic']:
                    pick_idx = i
                    break
            page.select_option('#fcArtSel', value=vals[pick_idx])
            time.sleep(0.5)
            st2 = snap()
            payload.update({'art_view': st2['view'], 'art_cat': st2['cat'], 'art_topic': st2['topic'], 'art_src': st2['src']})
            check(st2['view'] == 'life', '산출물 선택 후에도 ✍️ 생활·수익 유지', st2['view'])
            check(bool(st2['cat']), '산출물 선택 → 카테고리 자동', st2['cat'])
            check(bool(st2['topic'].strip()) and st2['topic'] != st['topic'], '산출물 선택 → 주제 교체', st2['topic'][:40])
            j2 = ' '.join([st2['topic'], st2['src']])
            h2 = [w for w in STOCK_WORDS if w in j2]
            check(not h2, '산출물 선택 결과에 증시 데이터 0건', '0건' if not h2 else '남음: ' + ', '.join(h2))

            page.screenshot(path=SHOT, full_page=False)
            check(os.path.exists(SHOT), '스크린샷 저장', SHOT)
            pes = [e for e in page_err if e]
            ces = [c for c in console_err if 'favicon' not in c.lower()]
            check(not pes, '페이지 오류 0건', '; '.join(pes[:2]))
            check(len(ces) <= 3, '콘솔 오류 3건 이하', '; '.join(ces[:2]) or '0건')
            browser.close()
    finally:
        if proc:
            try:
                proc.terminate()
            except Exception:
                pass

    good = sum(1 for r in results if r[0])
    print('\n── 결과: %d/%d 통과 ──' % (good, len(results)))
    print(('ALL PASS' if good == len(results) else 'FAIL'))
    if good != len(results):
        print('\n[수집값]')
        print(json.dumps(payload, ensure_ascii=False, indent=1)[:4000])
    return 0 if good == len(results) else 1


if __name__ == '__main__':
    sys.exit(main())
