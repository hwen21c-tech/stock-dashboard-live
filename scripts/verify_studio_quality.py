#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🛠️ 스튜디오 발행 품질 회귀 검증 (2026-12-04)

확인하는 것
  1) 🛍️ 쇼핑 커넥트 카테고리를 고르면 전용 양식(쇼핑 커넥트 프리셋)이 자동 선택된다.
  2) 핸드오프 참고 자료에 리서치 내부 메타(정합성·확보 건수·타 품번·확인 범위)가 남지 않는다.
  3) [FOX_STICKER:id] 원시 태그가 출력·복사본에 남지 않고, 아는 스티커는 읽을 수 있는 표기로 바뀐다.
  4) 자가진단이 기본(2,500자)과 장문(4,500자) 모두 85점 이상이다 — 장문 반복 허용치가 길이에 비례한다.
  5) [🎯 85점+ 자동 보완] 버튼이 동작하고, 보완 뒤 85점 이상 + 원시 태그 0건이 된다.
  6) 400px·1280px 스크린샷 · 콘솔 오류 0건.

쓰는 법
  python3 scripts/verify_studio_quality.py                 # 로컬 dev_server (Gemini 호출 없음 · /api 목킹)
  python3 scripts/verify_studio_quality.py --url URL       # 배포본 확인(자동 보완은 목킹 불가 시 생략)
"""
import argparse
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(ROOT)
SHOT_DIR = os.path.join(WS, 'downloads', '_fc_shots')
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
    env.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    try:
        for line in open(os.path.join(WS, '.env.gemini.local'), encoding='utf-8'):
            m = re.match(r'\s*(?:GEMINI_API_KEY|GEMINI_KEY)\s*=\s*(.+)\s*$', line)
            if m:
                env['GEMINI_API_KEY'] = m.group(1).strip().strip('"').strip("'")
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
    proc.kill()
    raise RuntimeError('dev_server 시작 실패')


# ── 본문 픽스처 — 실제 생성 글과 같은 모양(소제목·표·목록·사진 자리) ─────────────
def build_body(long_mode=False):
    kw = '나눔접시'
    sections = 7 if long_mode else 6
    paras_per = 5 if long_mode else 3
    table = ('| 구분 | 중 | 대 |\n|---|---|---|\n| 지름 | 21cm | 25cm |\n| 무게 | 480g | 640g |\n| 인원 | 2~3인 | 4인 |')
    out = []
    out.append('[📸 사진: 반찬을 담은 나눔접시 두 가지 | search: ceramic bowl table]')
    out.append('반찬을 두 가지 이상 담을 때 접시마다 국물이 흘러 상이 젖는 일이 잦습니다. 오늘은 %s 중과 대를 같은 기준으로 놓고, 무엇이 다른지 숫자로 확인해 보겠습니다. 첫 문단에서 결론부터 말하면 4인 상차림이면 대, 국물 요리 중심이면 중이 낫습니다.' % kw)
    titles = ['왜 크기보다 턱 높이가 먼저인가', '중과 대, 숫자로 보는 차이', '국물 요리에서 갈리는 지점',
              '식기세척기와 전자레인지 확인', '4인 상차림에 맞는 조합', '가격과 세트 구성 읽는 법', '사기 전 마지막 체크']
    for i in range(sections):
        out.append('## ' + titles[i])
        if i == 1:
            out.append('같은 재질이라도 지름과 무게가 다르면 쓰임이 갈립니다. 아래 표는 제가 확인한 값만 정리한 것입니다.')
            out.append(table)
            out.append('- 중: 2~3인 반찬 두 가지에 적합\n- 대: 4인 반찬 두세 가지를 한 번에\n- 국물 요리는 턱 높이가 높은 쪽이 유리')
        for j in range(paras_per):
            if j == 0:
                out.append('%s를 고를 때는 지름보다 테두리 턱의 높이를 먼저 봅니다. 국물이 많은 반찬을 담으면 턱이 낮은 접시는 상까지 흘러내리기 쉽고, 설거지할 때도 손이 더 갑니다. 매장에서 접시를 기울여 물을 부어 보면 차이가 바로 드러납니다.' % kw)
            elif j == 1:
                out.append('무게도 무시할 수 없습니다. 같은 지름이라도 100g 이상 차이가 나면 한 손으로 옮길 때 wrist에 부담이 오고, 식기세척기 바구니에서 자리를 더 차지합니다. 가족 수와 상차림 횟수를 먼저 세어 보면 필요한 크기가 좁혀집니다.')
            elif j == 2:
                out.append('가격은 세트 구성에 따라 달라집니다. 1개짜리와 3개 세트의 개당 가격을 나눠 보고, 배송비와 반품 조건까지 더해야 실제 부담이 보입니다. 확인한 날짜를 적어 두면 나중에 가격이 바뀌었을 때 비교하기 쉽습니다.')
            else:
                out.append('관리 방법도 함께 봅니다. 식기세척기 사용 가능 여부와 전자레인지 대응 여부는 제품 표기에서 확인하고, 코팅이 있는 제품은 수세미 재질도 가려야 합니다. 표기와 실제 사용 후기가 다르면 제조사 안내를 우선합니다.')
        if i == 0:
            out.append('[📸 사진: 접시 턱에 담긴 국물 | search: soup bowl closeup]')
        if i == 3:
            out.append('| 항목 | 확인 방법 | 기준 |\n|---|---|---|\n| 식세기 | 표기 확인 | 가능/불가 |\n| 전자레인지 | 표기 확인 | 가능/불가 |\n| 반품 | 판매처 안내 | 7일 이내 |')
    tail = '정리하면 크기만 보고 고르기보다 턱 높이와 무게, 관리 방법을 함께 보는 편이 오래 씁니다. 우리 집 상차림에 맞는지 먼저 세어 보고, 세트의 개당 가격과 배송비까지 확인한 뒤 결정하시면 됩니다.'
    if long_mode:
        tail = ('주방 ' * 20) + tail
    out.append('## 마무리')
    out.append(tail)
    out.append('#나눔접시 #반찬접시 #주방그릇 #4인식기 #식세기')
    return '\n\n'.join(out)


GOOD_TITLE = '나눔접시 중 대, 3가지 차이일까?'


def api_post(base, payload, timeout=60):
    req = urllib.request.Request(base + '/api/content-ai', data=json.dumps(payload).encode('utf-8'),
                                 headers={'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def check_api_params(base):
    """검색어 이름(q)·카테고리 기본값이 사용자 입력을 덮지 않는지 — 실제 네이버 블로그 검색(모델 0회)."""
    q = '서희파더 빅트레이더 주도주 매매법'
    try:
        j = api_post(base, {'action': 'topic_search', 'mode': 'blog', 'category': 'econ', 'q': q}, 60)
    except Exception as e:  # noqa
        bad('API topic_search(q=) 호출', str(e))
        return
    items = j.get('items') or []
    titles = ' '.join([str(x.get('title') or '') for x in items])
    check(j.get('ok') and j.get('query') == q, "API topic_search · q 검색어가 그대로 쓰임", 'query=%r' % (j.get('query'),))
    related = [t for t in items if any(w in str(t.get('title') or '') for w in ['서희파더', '주도주', '빅트레이더', '매매법', '빅 트레이더'])]
    check(len(related) >= 2, 'API topic_search · q에 맞는 블로그 반환', '%d/%d건 관련' % (len(related), len(items)))
    check('연말정산' not in titles, 'API topic_search · 카테고리 기본 키워드(연말정산)로 덮이지 않음', titles[:80])
    try:
        j2 = api_post(base, {'action': 'topic_search', 'mode': 'blog', 'category': 'econ', 'query': q}, 60)
        check(j2.get('query') == q and j2.get('ok'), 'API topic_search · query 이름도 동일 동작', 'query=%r' % (j2.get('query'),))
    except Exception as e2:  # noqa
        bad('API topic_search(query=) 호출', str(e2))


def main():
    args = sys.argv[1:]
    url = args[args.index('--url') + 1] if '--url' in args else ''
    proc = None
    local = not url
    if local:
        proc, url = start_dev_server()
    base = url.split('/content-v2.html')[0]
    os.makedirs(SHOT_DIR, exist_ok=True)
    if local or 'vercel.app' in base:
        check_api_params(base)   # 정적 Pages 는 서버 API 가 없다 — 브라우저 Gemini 로 돈다

    from playwright.sync_api import sync_playwright

    os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/.libs')
    console_err, page_err = [], []
    payload = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(args=['--no-sandbox'], env={'LD_LIBRARY_PATH': '/workspace/.libs', 'HOME': WS})
            ctx = browser.new_context(viewport={'width': 400, 'height': 900}, locale='ko-KR')
            page = ctx.new_page()
            page.on('console', lambda m: console_err.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_err.append(str(e)))

            boost_calls = []

            def on_api(route):
                try:
                    body = json.loads(route.request.post_data or '{}')
                except Exception:
                    body = {}
                if body.get('action') == 'blog_boost':
                    boost_calls.append(body)
                    data = {
                        'titles': [{'type': '호기심형', 'text': GOOD_TITLE},
                                   {'type': 'SEO형', 'text': '나눔접시 중 대 비교 3가지 기준'},
                                   {'type': '친근형', 'text': '반찬 접시, 3가지만 보세요'}],
                        'tags': ['나눔접시', '반찬접시', '주방그릇', '4인식기', '식세기', '국물접시', '중대비교', '살림템', '주방살림', '그릇추천'],
                        'seoKeywords': ['나눔접시 중 대', '반찬 접시 추천', '4인 식기'],
                        'body': build_body(False),
                        'warnings': [],
                        'fixes': ['제목 30자 압축', '비교표·목록 보강'],
                        'stickers': [],
                    }
                    route.fulfill(status=200, content_type='application/json; charset=utf-8',
                                  body=json.dumps({'ok': True, 'model': 'test-model', 'data': data}, ensure_ascii=False))
                    return
                route.continue_()

            page.route('**/api/content-ai', on_api)
            page.goto(url, wait_until='domcontentloaded')
            page.wait_for_timeout(2500)

            # 1) 쇼핑 커넥트 카테고리 → 전용 양식 자동 선택
            page.evaluate("() => { try { window.CS2_LC5.set('shopping'); } catch(e){} }")
            page.wait_for_timeout(600)
            st = page.evaluate("""() => {
              const chip = document.querySelector('#formChips .fchip.on');
              const style = document.getElementById('styleBody');
              return {
                cat: (window.CS2_LC5 && window.CS2_LC5.current && window.CS2_LC5.current()) || '',
                form: chip ? chip.getAttribute('data-id') : '',
                theme: (window.CS2_BLOG_AUTO && window.CS2_BLOG_AUTO.theme) ? window.CS2_BLOG_AUTO.theme() : '',
                styleTxt: style ? style.textContent : '',
                styleNow: (document.getElementById('styleNow') || {}).textContent || '',
                styleOn: (() => { const t = document.getElementById('styleToggle'); return t ? !!t.checked : false; })()
              };
            }""")
            payload['shop'] = st
            check(st['cat'] == 'shopping', '쇼핑 카테고리 선택', st['cat'])
            check(st['form'] == 'shopping' and st['theme'] == 'shopping', '🛍️ 쇼핑 커넥트 전용 양식 자동 선택', 'form=%s theme=%s' % (st['form'], st['theme']))
            check(st['styleOn'] and '쇼핑 커넥트' in (st['styleNow'] + ' ' + st['styleTxt']), '쇼핑 커넥트 프리셋 내용 표시', (st['styleNow'] or st['styleTxt'])[:50])
            check('구매 링크 자리' in st['styleTxt'] or 'Q&A' in st['styleTxt'], '프리셋 구성(후기·구매 링크·Q&A)', st['styleTxt'][:80])

            # 2) 핸드오프 내부 메타 제거
            page.evaluate("""() => {
              const body = [
                '미즈노 넥워머 32JYB70539 실무 분석',
                '■ 1. 핵심 요약',
                '· 상품명: 미즈노 넥워머 / 판매가: 31,550원 (롯데홈쇼핑, 몰 31개)',
                '· 동일 제품 블로그 검색 결과 총 3건의 본문만 확보됨',
                '■ 3. 시사점·대응',
                '· 요청한 동일 제품 블로그 5건 중 3건만 확인되었으므로 부족분 2건을 임의로 채우지 않았다.',
                '· 타 제품 품번이 섞여 있으니 주의해야 한다.',
                '■ 4. 출처 링크',
                '· 네이버 블로그(재팬프로그) - https://blog.naver.com/x/1'
              ].join('\\n');
              window.CS2_FOX_DRAFT({ v:2, dept:'research', cat:'shop', catLabel:'🛒 쇼핑', kind:'상품 블로그 리서치',
                title:'미즈노 넥워머 31,550원 분석 및 블로그 검색 결과 점검', body: body, products:[{name:'미즈노 넥워머', priceText:'31,550원', seller:'롯데홈쇼핑'}] }, { from:'test' });
            }""")
            page.wait_for_timeout(400)
            hs = page.evaluate("""() => ({ src: (document.getElementById('srcMaterial')||{}).value || '', topic: (document.getElementById('topic')||{}).value || '', cat: (window.CS2_LC5&&window.CS2_LC5.current())||'' })""")
            payload['handoff'] = hs
            check(hs['cat'] == 'shopping', '리서치 핸드오프 → 쇼핑 커넥트', hs['cat'])
            meta_hits = [w for w in ['정합성', '확보', '부족분', '타 제품', '출처 링크', '검색 결과'] if w in hs['src']]
            check(not meta_hits, '핸드오프 참고 자료에 내부 메타 0건', '남음: ' + ', '.join(meta_hits) if meta_hits else '0건')
            check('31,550원' in hs['src'] and '미즈노' in hs['src'], '제품 핵심 정보는 유지', '%d자' % len(hs['src']))
            check('검색 결과 점검' not in hs['topic'], '주제에서 점검 문구 제거', hs['topic'])

            # 3) 스티커 원시 태그
            fox = page.evaluate("""() => ({
              known: window.CS2_FOX_TAG_TEXT ? window.CS2_FOX_TAG_TEXT('본문\\n[FOX_STICKER:best]\\n끝') : '',
              unknown: window.CS2_FOX_TAG_TEXT ? window.CS2_FOX_TAG_TEXT('본문\\n[FOX_STICKER:nope]\\n끝') : ''
            })""")
            payload['fox'] = fox
            check('[FOX_STICKER:' not in fox['known'] and '여우 스티커' in fox['known'], '아는 스티커 → 읽을 수 있는 표기', fox['known'].replace('\n', ' | ')[:70])
            check('[FOX_STICKER:' not in fox['unknown'] and 'nope' not in fox['unknown'], '모르는 스티커 id 제거', fox['unknown'].replace('\n', ' | ')[:70])

            # 4) 기본·장문 자가진단 85점+
            def score_with(body, title):
                page.evaluate("""(args) => {
                  const t = document.getElementById('topic'); if (t) { t.value = '나눔접시 중 대 비교'; t.dispatchEvent(new Event('input', {bubbles:true})); }
                  window.CS2_DRAFT.set(args.body);
                  const st = window.CS2_STATE;
                  if (st) {
                    st.titles = [{ tag: 'SEO형', text: args.title }];
                    st.titleIdx = 0;
                    st.lastDraft = { topic: '나눔접시 중 대 비교', formId: 'shopping', text: args.body };
                  }
                }""", {'body': body, 'title': title})
                page.wait_for_timeout(250)
                return page.evaluate("() => window.CS2_SC_COMPUTE ? window.CS2_SC_COMPUTE() : null")

            base_body = build_body(False)
            long_body = build_body(True)
            s_base = score_with(base_body, GOOD_TITLE)
            s_long = score_with(long_body, GOOD_TITLE)
            payload['base'] = {'len': s_base and s_base.get('len'), 'score': s_base and s_base.get('score'), 'rep': s_base and s_base.get('rep')}
            payload['long'] = {'len': s_long and s_long.get('len'), 'score': s_long and s_long.get('score'), 'rep': s_long and s_long.get('rep')}
            check(s_base and s_base['score'] >= 85, '기본(2,500자+) 자가진단 85점+', '%s점 · %s자' % (s_base and s_base['score'], s_base and s_base['len']))
            check(s_long and s_long['score'] >= 85, '장문(4,500자+) 자가진단 85점+', '%s점 · %s자' % (s_long and s_long['score'], s_long and s_long['len']))
            check(s_long and s_base and s_long['len'] > 4000, '장문 길이 4,500자 근처', '%s자' % (s_long and s_long['len']))

            # 5) 85점+ 자동 보완
            if local:
                weak = '## 도입\n나눔접시는 좋습니다. ' * 12 + '\n\n## 끝\n좋은 선택입니다.'
                page.evaluate("""(args) => {
                  const t = document.getElementById('topic'); if (t) { t.value = args.title; t.dispatchEvent(new Event('input', {bubbles:true})); }
                  window.CS2_DRAFT.set(args.body);
                  const st = window.CS2_STATE;
                  if (st) { st.titles = [{ tag: 'SEO형', text: args.title }]; st.titleIdx = 0; st.lastDraft = { topic: args.title, formId: 'shopping', text: args.body }; }
                }""", {'body': weak, 'title': '나눔접시 중 대'})
                page.wait_for_timeout(200)
                before = page.evaluate("() => window.CS2_SC_COMPUTE()")
                page.evaluate("() => document.getElementById('scoreCard').hidden = false")
                page.evaluate("() => { const b = document.getElementById('scBoostBtn'); if (b) b.click(); }")
                for _ in range(60):
                    page.wait_for_timeout(300)
                    after = page.evaluate("() => window.CS2_SC_COMPUTE()")
                    if after and after.get('score', 0) >= 85:
                        break
                payload['boost'] = {'before': before and before.get('score'), 'after': after and after.get('score'), 'calls': len(boost_calls),
                                    'outHasTag': '[FOX_STICKER:' in page.evaluate("() => (document.getElementById('outText')||{}).textContent || ''")}
                check(len(boost_calls) >= 1, '85점+ 자동 보완 요청 전송', '%d회' % len(boost_calls))
                check(boost_calls and boost_calls[0].get('issues'), '부족 항목을 함께 전송', str((boost_calls[0].get('issues') or [])[:2]) if boost_calls else '')
                check(after and after.get('score', 0) >= 85, '자동 보완 후 85점+', '%s → %s' % (before and before.get('score'), after and after.get('score')))
                check(not payload['boost']['outHasTag'], '보완 결과에 원시 스티커 태그 0건')

            # 6) 스크린샷 · 콘솔
            page.set_viewport_size({'width': 400, 'height': 900})
            page.evaluate("() => window.scrollTo(0, 0)")
            page.wait_for_timeout(300)
            m = os.path.join(SHOT_DIR, 'studio_quality_400.png')
            page.screenshot(path=m)
            page.set_viewport_size({'width': 1280, 'height': 900})
            page.wait_for_timeout(300)
            d = os.path.join(SHOT_DIR, 'studio_quality_1280.png')
            page.screenshot(path=d)
            check(os.path.exists(m) and os.path.exists(d), '스크린샷 저장', m + ' / ' + d)
            pes = [e for e in page_err if e]
            ces = [c for c in console_err if 'favicon' not in c.lower()]
            check(not pes, '페이지 오류 0건', '; '.join(pes[:2]))
            check(len(ces) == 0, '콘솔 오류 0건', '; '.join(ces[:2]) or '0건')
            browser.close()
    finally:
        if proc:
            try:
                proc.terminate()
            except Exception:
                pass

    good = sum(1 for r in results if r[0])
    print('\n── 결과: %d/%d 통과 ──' % (good, len(results)))
    print('ALL PASS' if good == len(results) else 'FAIL')
    if good != len(results):
        print('\n[수집값]')
        print(json.dumps(payload, ensure_ascii=False, indent=1)[:5000])
    return 0 if good == len(results) else 1


if __name__ == '__main__':
    sys.exit(main())
