#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🎯 스튜디오 실제 생성 검증 (Gemini 실호출 · 2026-12-04)

확인하는 것
  1) 🛍️ 쇼핑 커넥트 양식으로 만든 글이 자가진단 85점 이상인가 (기본 2,500자+)
  2) 📏 장문(4,500자+)으로 만든 글이 85점 이상인가
  3) 🎯 기법·전문 분석 주제(서희파더 매매법)가 생활정보 일반론으로 뭉개지지 않고
     자료의 진입 기준·손절/익절·실전 예시를 중심으로 쓰이는가
  4) [FOX_STICKER:id] 원시 태그가 출력에 남지 않는가

  python3 scripts/verify_studio_generate.py            # 로컬 dev_server · 실제 Gemini
  python3 scripts/verify_studio_generate.py --url URL  # 배포본
"""
import json
import os
import re
import socket
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(ROOT)
SHOT_DIR = os.path.join(WS, 'downloads', '_fc_shots')
results = []


def ok(n, d=''):
    results.append((True, n, d)); print('PASS  ' + n + ((' · ' + d) if d else ''), flush=True)


def bad(n, d=''):
    results.append((False, n, d)); print('FAIL  ' + n + ((' · ' + d) if d else ''), flush=True)


def check(c, n, d=''):
    ok(n, d) if c else bad(n, d); return c


def find_node():
    import glob, shutil
    for c in [os.environ.get('NODE_BIN'), shutil.which('node'), '/workspace/.tools/node-v20.18.0-linux-x64/bin/node']:
        if c and os.path.exists(c): return c
    g = sorted(glob.glob('/workspace/.tools/node-v*/bin/node'))
    return g[-1] if g else 'node'


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def start_dev_server():
    port = free_port(); env = dict(os.environ)
    env['PORT'] = str(port); env['PATH'] = os.path.dirname(find_node()) + ':' + env.get('PATH', '')
    env.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    try:
        for line in open(os.path.join(WS, '.env.gemini.local'), encoding='utf-8'):
            m = re.match(r'\s*(?:GEMINI_API_KEY|GEMINI_KEY)\s*=\s*(.+)\s*$', line)
            if m: env['GEMINI_API_KEY'] = m.group(1).strip().strip('"').strip("'")
    except OSError:
        pass
    proc = subprocess.Popen([find_node(), 'dev_server.mjs'], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = 'http://127.0.0.1:%d' % port
    for _ in range(150):
        try:
            socket.create_connection(('127.0.0.1', port), 0.3).close()
            return proc, base + '/content-v2.html'
        except OSError:
            time.sleep(0.1)
    proc.kill(); raise RuntimeError('dev_server 시작 실패')


SHOP_SRC = """[실측 상품]
· 상품명: 미즈노 넥워머 겨울 운동 필수템 2컬러 블랙 32JYB70539 FREE
· 최저가: 31,550원 (롯데홈쇼핑, 비교 몰 31곳)
· 실제 후기에서 자주 보이는 의견(판매처 리뷰 요약): 목이 길어 바람을 잘 막는다는 장점, 프리사이즈라 목이 가는 사람은 헐렁하다는 아쉬움.
· 확인 필요: 소재 혼용률, 세탁 방법은 판매처 표기에서 확인하지 못함."""

TECH_SRC = """서희파더 《빅 트레이더의 주도주 매매법》 상위 블로그 3건 요약
· 핵심 주장: 시장의 답은 종목, 그중에서도 1등 대장주에 있다. 2등주·소외주는 하락장에서 먼저 무너진다.
· 전상(눌림)매매: 전일 상한가 종목이 다음 날 박스권 지지를 확인하면 진입한다.
· 상한가 따라잡기(상따): 상한가 이후 거래대금이 유지되는 종목을 관찰한다.
· 직장인 스윙: 2~3일 주기, 진입 전 손절선을 먼저 정한다.
· 비중 관리: 한 종목에 몰빵하지 않고 분할로 접근한다.
· 자료에 없는 것: 구체적 손절 % 수치, 종목 예시의 실제 수익률은 블로그마다 달라 확인하지 못함."""


def gen(page, topic, src, length, prev=''):
    page.evaluate("""(a) => {
      const t = document.getElementById('topic');
      t.value = a.topic; t.dispatchEvent(new Event('input', {bubbles:true}));
      const s = document.getElementById('srcMaterial');
      s.value = a.src; s.dispatchEvent(new Event('input', {bubbles:true}));
    }""", {'topic': topic, 'src': src})
    page.evaluate("() => { try { window.CS2_DRAFT.set(''); } catch(e){} }""")
    page.wait_for_timeout(200)
    page.evaluate("""(mode) => {
      const b = document.querySelector('#lenMode [data-len="' + mode + '"]');
      if (b) b.click();
    }""", length)
    page.wait_for_timeout(300)
    page.evaluate("() => { const b = document.getElementById('stepGenBtn') || document.getElementById('genBtn'); if (b) b.click(); }")
    body = ''
    for _ in range(200):   # 최대 100초
        page.wait_for_timeout(500)
        body = page.evaluate("() => (document.getElementById('outText')||{}).textContent || ''")
        if len(body.strip()) > 800 and body != prev:
            break
    page.wait_for_timeout(800)
    st = page.evaluate("""() => {
      const r = window.CS2_SC_COMPUTE ? window.CS2_SC_COMPUTE() : null;
      const st = window.CS2_STATE || {};
      return { body: (document.getElementById('outText')||{}).textContent || '', score: r, titles: (st.titles||[]).map(x=>x.text),
               status: (document.getElementById('outStat')||{}).textContent || '',
               parts: r ? r.parts : [], todo: r ? r.todo : [], rep: r ? r.rep : [], risk: r ? r.risk.map(x=>x.w) : [],
               kw: r ? r.kw : '', dens: r ? r.dens : 0 };
    }""")
    return st


def main():
    args = sys.argv[1:]
    url = args[args.index('--url') + 1] if '--url' in args else ''
    proc = None
    if not url:
        proc, url = start_dev_server()
    os.makedirs(SHOT_DIR, exist_ok=True)
    from playwright.sync_api import sync_playwright
    os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    console_err, page_err = [], []
    reqs, resp_notes = [], []
    out = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(args=['--no-sandbox'], env={'LD_LIBRARY_PATH': '/workspace/.libs', 'HOME': WS})
            ctx = browser.new_context(viewport={'width': 400, 'height': 900}, locale='ko-KR')
            page = ctx.new_page()
            page.on('console', lambda m: console_err.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_err.append(str(e)))
            def on_req(r):
                if '/api/content-ai' in r.url and r.method == 'POST':
                    try: reqs.append(json.loads(r.post_data or '{}'))
                    except Exception: pass
            def on_resp(r):
                if '/api/content-ai' in r.url and r.request.method == 'POST':
                    try:
                        j = r.json()
                        if j.get('action') in ('blog', 'blog_boost'):
                            resp_notes.append({'action': j.get('action'), 'model': j.get('model'), 'fellBack': j.get('fellBack'),
                                               'len': len(((j.get('data') or {}).get('body')) or ''), 'notes': j.get('notes'), 'elapsed': j.get('elapsedMs')})
                    except Exception: pass
            page.on('request', on_req)
            page.on('response', on_resp)
            page.goto(url, wait_until='domcontentloaded')
            page.wait_for_timeout(2600)

            # 🛍️ 쇼핑 커넥트 · 기본
            page.evaluate("() => { try { window.CS2_LC5.set('shopping'); } catch(e){} }")
            page.wait_for_timeout(400)
            b = gen(page, '미즈노 넥워머 32JYB70539 겨울 방한 추천', SHOP_SRC, 'base')
            out['shop_base'] = {'len': len(b['body']), 'score': (b['score'] or {}).get('score'), 'status': b['status'], 'titles': b['titles'],
                                'parts': b['parts'], 'todo': b['todo'], 'rep': b['rep'], 'risk': b['risk'], 'kw': b['kw'], 'dens': b['dens']}
            check(len(b['body']) >= 2200, '쇼핑 기본 생성 · 2,200자 이상', '%d자 · %s' % (len(b['body']), b['status']))
            check((b['score'] or {}).get('score', 0) >= 85, '쇼핑 기본 생성 · 자가진단 85점+', '%s점' % ((b['score'] or {}).get('score'),))
            check('[FOX_STICKER:' not in b['body'], '쇼핑 본문 · 원시 스티커 태그 0건')
            check('정합성' not in b['body'] and '검색 결과 점검' not in b['body'], '쇼핑 본문 · 내부 점검 문장 0건')

            # 📏 쇼핑 커넥트 · 장문
            lg = gen(page, '미즈노 넥워머 32JYB70539 겨울 방한 추천', SHOP_SRC, 'long', b['body'])
            out['shop_long'] = {'len': len(lg['body']), 'score': (lg['score'] or {}).get('score'), 'status': lg['status'], 'titles': lg['titles'],
                                'parts': lg['parts'], 'todo': lg['todo'], 'rep': lg['rep'], 'risk': lg['risk'], 'kw': lg['kw'], 'dens': lg['dens']}
            check(len(lg['body']) >= 4200, '쇼핑 장문 생성 · 4,200자 이상', '%d자 · %s' % (len(lg['body']), lg['status']))
            check((lg['score'] or {}).get('score', 0) >= 85, '쇼핑 장문 생성 · 자가진단 85점+', '%s점' % ((lg['score'] or {}).get('score'),))
            check('[FOX_STICKER:' not in lg['body'], '쇼핑 장문 · 원시 스티커 태그 0건')

            # 🎯 기법·전문 분석 — 서희파더
            page.evaluate("() => { try { window.CS2_LC5.set('econ'); } catch(e){} }")
            page.wait_for_timeout(400)
            tech = gen(page, '서희파더 빅트레이더 주도주 매매법 분석', TECH_SRC, 'base', lg['body'])
            tb = tech['body']
            out['tech'] = {'len': len(tb), 'score': (tech['score'] or {}).get('score'), 'status': tech['status'], 'titles': tech['titles'], 'head': tb[:400],
                           'parts': tech['parts'], 'todo': tech['todo'], 'rep': tech['rep'], 'risk': tech['risk'], 'kw': tech['kw'], 'dens': tech['dens']}
            check(len(tb) >= 2000, '기법 분석 글 생성', '%d자' % len(tb))
            check(any(w in tb for w in ['상한가', '박스권', '거래대금', '손절', '익절', '비중']),
                  '기법 분석 · 실제 기준·수치 중심', ', '.join([w for w in ['상한가', '박스권', '거래대금', '손절', '익절', '비중'] if w in tb]))
            check('직장인이나 육아로 바쁜 일상' not in tb and '매매 주기를 길게' not in tb,
                  '기법 분석 · 생활정보 일반론 0건')
            check((tech['score'] or {}).get('score', 0) >= 85, '기법 분석 · 자가진단 85점+', '%s점' % ((tech['score'] or {}).get('score'),))
            check('[FOX_STICKER:' not in tb, '기법 분석 · 원시 스티커 태그 0건')

            page.set_viewport_size({'width': 400, 'height': 900})
            page.evaluate("() => window.scrollTo(0, 0)")
            page.wait_for_timeout(300)
            m = os.path.join(SHOT_DIR, 'studio_generate_400.png'); page.screenshot(path=m)
            page.set_viewport_size({'width': 1280, 'height': 900})
            page.wait_for_timeout(300)
            d = os.path.join(SHOT_DIR, 'studio_generate_1280.png'); page.screenshot(path=d)
            check(os.path.exists(m) and os.path.exists(d), '스크린샷 저장', m + ' / ' + d)
            check(not [e for e in page_err if e], '페이지 오류 0건', '; '.join([e for e in page_err if e][:2]))
            check(len([c for c in console_err if 'favicon' not in c.lower()]) == 0, '콘솔 오류 0건',
                  '; '.join([c for c in console_err if 'favicon' not in c.lower()][:2]) or '0건')
            browser.close()
    finally:
        if proc:
            try: proc.terminate()
            except Exception: pass
    good = sum(1 for r in results if r[0])
    print('\n── 결과: %d/%d 통과 ──' % (good, len(results)))
    print('ALL PASS' if good == len(results) else 'FAIL')
    out['requests'] = [{'lengthMode': r.get('lengthMode'), 'category': r.get('category'), 'theme': r.get('theme'),
                        'style': (r.get('stylePreset') or {}).get('name')} for r in reqs]
    out['responses'] = resp_notes
    try:
        with open(os.path.join(SHOT_DIR, 'gen_last.json'), 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
    except OSError:
        pass
    print('\n[수집값]')
    print(json.dumps(out, ensure_ascii=False, indent=1)[:8000])
    return 0 if good == len(results) else 1


if __name__ == '__main__':
    sys.exit(main())
