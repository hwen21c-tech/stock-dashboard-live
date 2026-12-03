#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🦊 폭스 컴퍼니 영구 회귀 검증 — 말풍선 옛 응답 노출 · 오류 배지 · 의도 분해

배포 전에 이 한 줄로 확인한다:

    python3 sd_live/scripts/verify_fox_company.py                     # 로컬(작업 사본) 전체 검증
    python3 sd_live/scripts/verify_fox_company.py --url https://stock-dashboard-live-bice.vercel.app/fox-company.html
    python3 sd_live/scripts/verify_fox_company.py --live-write        # 실제 Gemini write 1회(상품 1개+블로그 3개) + 산출물 정리

검사 항목
  [STATIC] sd_live/public/fox-company.js 와 deploy_repo/fox-company.js 동일 · 말풍선 '작업 중' 분기가 o.head 보다 먼저 · 오류 배지 버튼/연결 바인딩
  [UNIT]   contentPlan() — 대표 지시문이 상품 N개·도서 N권·블로그 N개·딥서치 플래그로 정확히 분해되는지
  [E2E]    Playwright(요청 목킹, 결정론적)
           1) 지시 실행 → 완료: 말풍선에 이번 응답
           2) 새 지시 실행(Working): 말풍선에 옛 응답이 절대 안 뜨고 '⏳ 작업 중…' 만 뜨는지 → 완료 후 새 응답
           3) 상단 ⚠️ 오류 배지 클릭 → 활동 로그 탭 + 오류 내용이 맨 위에 표시(모바일 400px 스크롤 포함)
           4) morning/office 'Failed to fetch' → ↻ 재시도 성공 시 오류 0 · 연결됨 복구
           5) 콘솔/페이지 오류 0건
"""
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))      # sd_live
WS = os.path.dirname(ROOT)                                               # /workspace
PUBLIC = os.path.join(ROOT, 'public')
DEPLOY_JS = os.path.join(WS, 'deploy_repo', 'fox-company.js')
LIVE_JS = os.path.join(PUBLIC, 'fox-company.js')
LIVE_HTML = os.path.join(PUBLIC, 'fox-company.html')
DEFAULT_URL = 'https://stock-dashboard-live-bice.vercel.app/fox-company.html'
DEFAULT_SHOT = os.path.join(WS, 'downloads', '_fc_shots', 'fix_bubble_verify.png')

WORK_MSG = '⏳ 작업 중… 결과가 나오면 여기에 바로 표시됩니다.'
OLD_HEAD = '오늘의 쇼핑 커넥트 인기상품 3선을 비교합니다'
NEW_HEAD = '빅토리아 나눔접시 1개 — 경쟁 블로그 3곳 분석 요약'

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


# ────────────────────────────── STATIC ──────────────────────────────
def static_checks():
    a = open(LIVE_JS, encoding='utf-8').read()
    b = open(DEPLOY_JS, encoding='utf-8').read() if os.path.exists(DEPLOY_JS) else ''
    check(a == b, 'STATIC 두 사본 동일(sd_live/public · deploy_repo)', 'diff' if a != b else '%d bytes' % len(a))

    work_i = a.find("o.st === 'work') h += ")
    head_i = a.find('else if (o.head) h += ')
    check(work_i > 0 and head_i > work_i, 'STATIC 말풍선: 작업 중(work) 분기가 o.head 보다 먼저',
          'work@%d head@%d' % (work_i, head_i))
    check("state.reports[key] = null" in a and 'beginJob' in a, 'STATIC 새 작업 시작 시 직전 결과 즉시 비움(beginJob)',
          'beginJob/jobId 방어')
    check('isCurrentJob' in a, 'STATIC 늦게 온 이전 응답 무시(isCurrentJob)')

    h = open(LIVE_HTML, encoding='utf-8').read()
    check(re.search(r'<button[^>]+id="cErrBox"', h) is not None, 'STATIC 상단 오류 배지가 버튼', 'button#cErrBox')
    check('id="errFocus"' in h, 'STATIC 활동 로그 상단 오류 요약 영역', '#errFocus')
    check("$('cErrBox').addEventListener('click', showErrors)" in a, 'STATIC 오류 배지 클릭 → showErrors 연결')
    check('clearResolvedNetErrors' in a and 'state.connOk' in a, 'STATIC 연결 계열 오류 해소 · 연결됨 표시 복구')
    # 🦊 스튜디오 핸드오프 격리(2026-12-03) — 부서·카테고리를 함께 넘겨야 생활 초안이 증시 화면에 얹히지 않는다
    check("cat: a.cat || ''" in a and "request: a.request || ''" in a and 'v: 2' in a,
          'STATIC 핸드오프 payload · dept/cat/request 포함')
    cv2 = os.path.join(PUBLIC, 'content-v2.html')
    pv2 = os.path.join(WS, 'deploy_repo', 'preview-content-v2.html')
    for label, pth in (('content-v2', cv2), ('preview-content-v2', pv2)):
        src = open(pth, encoding='utf-8').read() if os.path.exists(pth) else ''
        check('CS2_FOX_DRAFT' in src and '__CS2_SKIP_BOOT_FOX' in src,
              'STATIC %s · 핸드오프 격리(CS2_FOX_DRAFT · boot 가드)' % label)
        check("stockGuard = 'life'" in src, 'STATIC %s · 생성 payload 생활 가드' % label)
        # content-v2 는 프롬프트를 서버가 만들므로 rhythmOnly 는 서버 검사에서 본다(아래).
        if label == 'preview-content-v2':
            check('rhythmOnly' in src, 'STATIC %s · 블로거 양식은 말투·호흡만(rhythmOnly)' % label)
        check('id="fcArtBtn"' in src, 'STATIC %s · 📥 폭스 컴퍼니 산출물 불러오기 버튼' % label)
    srv_js = open(os.path.join(ROOT, 'api', 'content-ai.js'), encoding='utf-8').read()
    check('function lifeStockGuard' in srv_js and 'STOCK_ONLY_KEYS' in srv_js,
          'STATIC 서버 이중 방어 · lifeStockGuard(증시 값 제거)')
    check('const styleRhythmOnly' in srv_js and 'opts.rhythmOnly' in srv_js,
          'STATIC 서버 · 생활 카테고리에서 양식 구성 뼈대 미주입')
    fc3 = open(os.path.join(ROOT, 'lib', 'fox-company-v3.js'), encoding='utf-8').read()
    check('function reviewIntent' in fc3 and 'sameProductBlogs' in fc3 and 'researchBlogCount' in fc3,
          'STATIC 리서치 동일 상품 · 체험단 조건 파서')
    check('function topicBlogPlan' in fc3 and 'function runTopicResearch' in fc3 and 'CONTENT_TOPIC_RE' in fc3,
          'STATIC 리서치 · 콘텐츠 소재 분리(경제·재테크 → 쇼핑 아님)')
    shop = open(os.path.join(ROOT, 'lib', 'shop-search.js'), encoding='utf-8').read()
    check("'https://price.enuri.com' + (it.link" not in shop and 'function absEnuriUrl' in shop,
          'STATIC 에누리 URL · 절대주소에 접두어 미부착')
    # 📝 영어 문법 학습지 ↔ 게임·학습앱팀 (2026-12-03)
    check("'grammar_0623'" in fc3 and 'function grammarStatus' in fc3 and 'GRAMMAR_URL' in fc3,
          'STATIC 게임팀 · 문법 학습지 클라우드(grammar_0623) 읽기')
    check("soft(sbGet(SB.grammar)" in fc3 and 'grammar: st.grammar' in fc3,
          'STATIC gameStatus 실측 수집에 문법 학습지 포함')
    check("label: '📝 문법 학습지'" in fc3 and '문법 ' + "' + gr.profiles[0].xp" in fc3.replace('\n', ' '),
          'STATIC 게임팀 카드에 📝 문법 학습지 진도 줄')
    check("key === 'game' ? [{ label: '📝 영어 문법 학습지'" in fc3,
          'STATIC office 응답에 문법 학습지 바로가기 링크')
    check('grammar-worksheet' in a and '문법 학습지 진도·약점 점검해줘' in a and "a.className = 'chipLink'" in a,
          'STATIC 게임팀 빠른 지시 칩 · 📝 문법 학습지 바로가기')
    check('.chips a.chipLink' in h, 'STATIC chipLink 스타일')
    check('아직 문법 학습지 클라우드 기록 없음' in fc3, 'STATIC 기록 없으면 정직 표기(수치 생성 금지)')
    check('[문법 학습지] 영어 문법 학습지 ' in fc3 and 'GRAMMAR_URL' in fc3 and 'grammar.hasRecord' in fc3,
          'STATIC 게임 지시 프롬프트에 학습지 URL·실측 상태 규칙')


# ────────────────────────────── UNIT ──────────────────────────────
def find_node():
    for c in [os.environ.get('NODE_BIN'), shutil.which('node'), '/workspace/.tools/node-v20.18.0-linux-x64/bin/node']:
        if c and os.path.exists(c):
            return c
    import glob
    for pat in ['/workspace/.tools/node-v*/bin/node', os.path.expanduser('~/.nvm/versions/node/*/bin/node')]:
        g = sorted(glob.glob(pat))
        if g:
            return g[-1]
    return 'node'


CASES = [
    ('쇼핑 커넥트 인기상품 중에 1개를 찾고, 이 제품에 대해 분석한 블로그를 찾아서 그거 바탕으로 상위3개 블로그를 딥서치해서 정리해줘',
     {'shop': True, 'product': 1, 'blogN': 3, 'needsBlogDive': True, 'postN': 1}),
    ('도서 3권 선정하고 각 권 블로그 3개 딥서치',
     {'shop': False, 'product': 0, 'bookN': 3, 'blogN': 3, 'needsBlogDive': True}),
    ('삼성전자 1초 딥서치',
     {'shop': False, 'product': 0, 'bookN': 0, 'blogN': 0, 'needsBlogDive': False}),
    ('쇼핑 커넥트 인기상품 3개 비교 글',
     {'shop': True, 'product': 3, 'blogN': 3, 'needsBlogDive': True, 'postN': 1}),
    ('오늘 시장 흐름 쇼츠 45초 대본',
     {'shop': False, 'product': 0, 'wantsShorts': True, 'postN': 0}),
]


def unit_content_plan():
    node = find_node()
    js = ("const m=require(%s);const cases=%s;"
          "console.log(JSON.stringify(cases.map(t=>m.contentPlan(t))));"
          % (json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')), json.dumps([c[0] for c in CASES], ensure_ascii=False)))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=90)
    except Exception as e:  # noqa
        bad('UNIT contentPlan 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT contentPlan 실행', (out.stderr or '')[-300:])
        return
    plans = json.loads(out.stdout.strip().splitlines()[-1])
    for (task, exp), plan in zip(CASES, plans):
        diffs = ['%s=%r(기대 %r)' % (k, plan.get(k), v) for k, v in exp.items() if plan.get(k) != v]
        check(not diffs, 'UNIT contentPlan “%s”' % task[:34], ', '.join(diffs) if diffs else json.dumps({k: plan.get(k) for k in exp}, ensure_ascii=False))


def unit_grammar():
    """📝 문법 학습지 — 기록이 없으면 수치를 만들지 않고, 있으면 XP·풀이·약점·정복을 그대로 옮긴다."""
    node = find_node()
    row = {
        'code': 'grammar_0623', 'updated_at': '2026-12-03T13:10:00+00:00',
        'data': {'v': 1, 'app': 'grammar-worksheet', 'profiles': {
            'arin': {'id': 'arin', 'name': '첫째', 'xp': 320, 'solved': 40, 'correct': 34, 'stamps': 3,
                     'streak': {'d': '2026-12-03', 'n': 4},
                     'wrongTags': [{'tag': 'do_does', 'ko': 'do / does', 'w': 5, 'streak': 0, 'mastered': False, 'repair': True, 'last': 1},
                                   {'tag': 'pronoun_basic', 'ko': 'I·You·He·She', 'w': 3, 'streak': 3, 'mastered': True, 'repair': False, 'last': 3}],
                     'completedSheets': [{'id': 'S2-A', 'best': 90, 'n': 9, 'at': 1}], 'updatedAt': 5, 'resetAt': 0},
            'chick': {'id': 'chick', 'name': '둘째', 'xp': 120, 'solved': 18, 'correct': 15, 'stamps': 1,
                      'streak': {'d': '2026-12-02', 'n': 1}, 'wrongTags': [], 'completedSheets': [], 'updatedAt': 6, 'resetAt': 0},
        },
        },
    }
    js = ("const m=require(%s);const row=%s;"
          "console.log(JSON.stringify({empty:m.grammarStatus(null), full:m.grammarStatus(row)}));"
          % (json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')), json.dumps(row, ensure_ascii=False)))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=60)
    except Exception as e:  # noqa
        bad('UNIT grammarStatus 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT grammarStatus 실행', (out.stderr or '')[-300:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])
    em, fu = d.get('empty') or {}, d.get('full') or {}
    check(em.get('hasRecord') is False and em.get('profiles') == [], 'UNIT 문법 · 기록 없음이면 profiles 비움', str(em.get('lines')))
    check('아직 문법 학습지 클라우드 기록 없음' in (em.get('lines') or []), 'UNIT 문법 · 기록 없음 정직 표기')
    profs = fu.get('profiles') or []
    check(fu.get('hasRecord') is True and len(profs) == 2, 'UNIT 문법 · 첫째·둘째 두 프로필(안 푼 게스트 제외)', str([p.get('name') for p in profs]))
    a = profs[0] if profs else {}
    check(a.get('xp') == 320 and a.get('solved') == 40 and a.get('rate') == 85, 'UNIT 문법 · XP·풀이·정답률', str({k: a.get(k) for k in ('xp', 'solved', 'rate')}))
    check(len(a.get('wrong') or []) == 1 and (a.get('wrong') or [{}])[0].get('tag') == 'do_does', 'UNIT 문법 · 약점 태그(정복 제외)', str(a.get('wrong')))
    check(a.get('mastered') == ['I·You·He·She'], 'UNIT 문법 · 정복 규칙', str(a.get('mastered')))
    check(a.get('completed') == 1 and fu.get('url', '').endswith('grammar-worksheet/'), 'UNIT 문법 · 완료 학습지·URL', fu.get('url'))
    line = (fu.get('lines') or [''])[0]
    check('320XP' in line and '약점 1' in line and '정복 1' in line, 'UNIT 문법 · 한 줄 요약', line)


def _run_unit_case(name, timeout=120):
    node = find_node()
    script = os.path.join(ROOT, 'scripts', 'fox_unit_cases.cjs')
    try:
        out = subprocess.run([node, script, name], capture_output=True, text=True, timeout=timeout,
                             env=dict(os.environ, NODE_PATH=os.path.join(ROOT, 'node_modules')))
    except Exception as e:  # noqa
        bad('UNIT %s 실행' % name, str(e))
        return None
    if out.returncode != 0:
        bad('UNIT %s 실행' % name, (out.stderr or '')[-300:])
        return None
    try:
        return json.loads(out.stdout.strip().splitlines()[-1])
    except Exception as e:  # noqa
        bad('UNIT %s JSON' % name, '%s · %s' % (e, out.stdout[-200:]))
        return None


def unit_research_product_blogs():
    """리서치 — '상품 1개 고르고 동일 제품 블로그 N개' → 같은 상품만, 모자라면 정직하게."""
    d = _run_unit_case('research')
    if not d:
        return
    full = d.get('full') or {}
    short = d.get('short') or {}
    calls = d.get('fullCalls') or {}
    check(full.get('ok') and '실측 상품 1개' in (full.get('prodHeading') or ''),
          'UNIT 리서치 · [실측 상품 1개] 섹션', (full.get('prodHeading') or '')[:40])
    check('동일 상품 블로그 5개' in (full.get('blogHeading') or ''),
          'UNIT 리서치 · 요청한 5개 그대로', full.get('blogHeading') or '')
    check(len(full.get('blogBullets') or []) == 5, 'UNIT 리서치 · 블로그 #1~#5 번호·링크',
          '%d건' % len(full.get('blogBullets') or []))
    nq = calls.get('naver') or []
    check(bool(nq) and all(('빅토리아' in q or '나눔접시' in q) for q in nq),
          'UNIT 리서치 · 블로그 검색어가 상품명만(넓은 키워드 0건)', ' / '.join(nq))
    check(all(('빅토리아' in q or '나눔접시' in q) for q in ((d.get('shortCalls') or {}).get('naver') or [])),
          'UNIT 리서치 · 부족할 때도 다른 키워드로 채우지 않음', ' / '.join((d.get('shortCalls') or {}).get('naver') or []))
    check('동일 상품 블로그 2개' in (short.get('blogHeading') or '') and '부족' in (short.get('blogHeading') or ''),
          'UNIT 리서치 · 모자라면 확인된 개수만 + 부족 표기', (short.get('blogHeading') or '')[:44])
    cau = ' '.join(short.get('cautions') or [])
    check('다른 제품 블로그로 채우지 않았습니다' in cau, 'UNIT 리서치 · 다른 제품으로 채우지 않음 안내')
    check(all('테스트 블로그' in b or '빅토리아' in b or '나눔접시' in b for b in (full.get('blogBullets') or [])),
          'UNIT 리서치 · 다른 제품 블로그 0건')


def unit_topic_research():
    """리서치 — '경제·재테크 아이템 3개, 각 블로그 5개' → 쇼핑 안 감 · 소재 3개 · 무관한 글 0."""
    d = _run_unit_case('topics')
    if not d:
        return
    check(d.get('ok') and d.get('wantsProduct') is False, 'UNIT 소재 리서치 · 경제·재테크 아이템은 쇼핑 상품 아님',
          'wantsProductResearch=%r' % (d.get('wantsProduct'),))
    check(d.get('plan') == {'n': 3, 'blogN': 5}, 'UNIT 소재 리서치 · 소재 3개 + 각 블로그 5개 파싱', json.dumps(d.get('plan'), ensure_ascii=False))
    check(d.get('enuriCalls') == 0, 'UNIT 소재 리서치 · 에누리 상품검색 0회', '%s회' % (d.get('enuriCalls'),))
    check(d.get('topicCount') == 3, 'UNIT 소재 리서치 · 소재 섹션 3개', '%s개' % (d.get('topicCount'),))
    per = d.get('perTopic') or []
    check(bool(per) and all((x.get('n') or 0) == 5 for x in per), 'UNIT 소재 리서치 · 소재마다 블로그 5개',
          ' / '.join('%s=%s' % ((x.get('heading') or '')[:12], x.get('n')) for x in per))
    check(d.get('hasUnrelated') is False, 'UNIT 소재 리서치 · 필라테스·카시트 0건')
    check(not d.get('enDoublePrefix'), 'UNIT 에누리 URL · https:// 이중 접두어 없음', d.get('enUrl') or '')
    kept = d.get('kept') or []
    check(len(kept) == 1 and '한국경제신문사' in kept[0], 'UNIT 동일 상품 블로그 · 일반어 1개로는 통과 안 함',
          ' / '.join(kept) or '0건')
    kept2 = d.get('kept2') or []
    check(len(kept2) == 1 and '코지템' in kept2[0], 'UNIT 동일 상품 블로그 · 스펙만 같은 다른 제품 0건',
          ' / '.join(kept2) or '0건')
    check('소재 3개' in (d.get('title') or ''), 'UNIT 소재 리서치 · 보고서 제목', d.get('title') or '')


def unit_review_conditions():
    """체험단 — '리스트 10개 · 배송형 · 얼굴노출 없음' → 10건 배송형, 동탄/4인 가족 문구 없음."""
    d = _run_unit_case('review')
    if not d:
        return
    check(d.get('ok') and d.get('count') == 10, 'UNIT 체험단 · 지시한 10건', '%s건' % d.get('count'))
    check(d.get('types') == ['배송형'], 'UNIT 체험단 · 배송형만(방문형 0건)', ','.join(d.get('types') or []))
    check(d.get('faceRequired') == 0, 'UNIT 체험단 · 얼굴노출 캠페인 0건', '%s건' % d.get('faceRequired'))
    check(not d.get('hasDongtan'), 'UNIT 체험단 · 동탄 문구 미노출')
    check(not d.get('hasFamilyPhrase'), 'UNIT 체험단 · 4인 가족·초등·유아 문구 미노출')
    hs = d.get('headings') or []
    check(any('지금 지원할 10건' in h for h in hs) and not any('TOP 5' in h for h in hs),
          'UNIT 체험단 · TOP 5 하드코딩 제거(동적 개수)', ' / '.join(h[:18] for h in hs[:2]))
    check(all('TOP 5' not in x for x in (d.get('summary') or [])), 'UNIT 체험단 · 요약에도 TOP 5 없음')
    al = ' '.join(d.get('applyLines') or [])
    check('얼굴은 사진에 담지 않고' in al, 'UNIT 체험단 · 신청 한마디에 얼굴 미노출 반영')


# ────────────────────────────── E2E ──────────────────────────────
def make_report(dept, head):
    return {
        'ok': True, 'action': 'company_write', 'dept': dept, 'deptName': '테스트', 'staff': '테스트',
        'report': {'title': '테스트 보고 — ' + head[:18], 'headline': head, 'summary': ['회귀 테스트 응답'],
                   'sections': [{'heading': '테스트 절', 'bullets': ['값 1', '값 2']}],
                   'actions': [], 'cautions': []},
        'audit': {'supported': 2, 'total': 2}, 'relayLine': '', 'plan': {},
        'artifact': {'id': 'test-artifact', 'title': '테스트', 'status': 'pending', 'cat': 'etc', 'catLabel': '테스트'},
    }


class ApiMock:
    """company-task 요청을 결정론적으로 응답한다(작업 중 화면을 잡기 위해 필요하면 응답을 붙잡아 둔다)."""

    def __init__(self):
        self.fail_write = False
        self.fail_morning = False
        self.fail_office = False
        self.hold_writes = False    # 다음 write 응답을 붙잡아 'Working' 화면을 관찰한다
        self.held = None            # 응답을 붙잡아 둔 route
        self.held_body = None
        self.writes = []            # write 응답 대기열(headline 문자열)
        self.log = []

    def handler(self, route):
        try:
            raw = route.request.post_data or '{}'
            body = json.loads(raw)
        except Exception:
            body = {}
        action = body.get('action') or ''
        self.log.append(action)
        if action == 'write':
            if self.fail_write:
                route.abort('failed')
                return
            head = self.writes.pop(0) if self.writes else NEW_HEAD
            payload = json.dumps(make_report(body.get('dept') or 'content', head), ensure_ascii=False)
            if self.hold_writes and self.held is None:
                self.held = route
                self.held_body = payload
                return
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body=payload)
            return
        if action == 'morning' and self.fail_morning:
            route.abort('failed')
            return
        if action == 'office' and self.fail_office:
            route.abort('failed')
            return
        table = {
            'office': {'desks': {}, 'generatedAtKst': '12/03(목) 21:00'},
            'morning': {'generatedAtKst': '12/03(목) 21:00', 'lines': [{'icon': '🗓️', 'label': '일정', 'text': '테스트'}], 'sajuLine': '테스트', 'pending': {'count': 0}},
            'artifacts': {'items': [], 'pending': 0},
            'rules': {'rules': {}},
            'schedule': {'schedule': {}, 'saju': None},
            'health': {},
        }
        payload = dict(table.get(action, {}))
        payload.update({'ok': True, 'action': action})
        route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps(payload, ensure_ascii=False))

    def release(self):
        if self.held is None:
            return False
        r, self.held = self.held, None
        self.hold_writes = False
        r.fulfill(status=200, content_type='application/json; charset=utf-8', body=self.held_body)
        return True


class Quiet(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=PUBLIC, **kw)

    def log_message(self, *a):
        pass


def serve_local():
    srv = ThreadingHTTPServer(('127.0.0.1', 0), Quiet)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, 'http://127.0.0.1:%d/fox-company.html' % srv.server_address[1]


def text(page, sel):
    try:
        return page.inner_text(sel).strip()
    except Exception:
        return ''


def wait_for(fn, timeout=8.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if fn():
            return True
        time.sleep(0.1)
    return False


def e2e(url, shot):
    from playwright.sync_api import sync_playwright

    mock = ApiMock()
    console_err, page_err = [], []
    shot_dir = os.path.dirname(shot)
    if shot_dir:
        os.makedirs(shot_dir, exist_ok=True)

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 1280, 'height': 900})
        page = ctx.new_page()
        page.on('console', lambda m: console_err.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: page_err.append(str(e)))
        page.route('**/api/company-task', mock.handler)
        page.goto(url, wait_until='domcontentloaded', timeout=60000)
        page.wait_for_selector('#runBtn', timeout=30000)
        # 첫 화면(office·morning 성공) 상태
        wait_for(lambda: '연결됨' in text(page, '#connState'), 15)
        check(text(page, '#cErr') == '0', 'E2E 첫 화면 오류 0 · 연결됨', text(page, '#connState'))
        check('오류 0' in text(page, '#connState'), 'E2E 연결 표시 “연결됨 · 오류 0”', text(page, '#connState'))

        # ── 1) 첫 지시 → 옛 응답(OLD) 표시 ──
        page.click('#pills button:has-text("콘텐츠")')
        mock.writes = [OLD_HEAD, NEW_HEAD]
        page.fill('#taskInput', '쇼핑 커넥트 인기상품 1개 분석')
        page.click('#runBtn')
        got_old = wait_for(lambda: OLD_HEAD in text(page, '#bubbleWin'), 10)
        check(got_old, 'E2E 지시 실행 완료 → 말풍선에 이번 응답 표시', text(page, '#bwReply')[:40])
        page.wait_for_timeout(300)

        # ── 2) 새 지시(Working) — 옛 응답 노출 금지 ──
        page.fill('#taskInput', '그 상품 블로그 3개 정리')
        mock.hold_writes = True          # 응답을 일부러 붙잡아 'Working' 화면을 본다
        page.click('#runBtn')
        page.wait_for_timeout(400)
        state_attr = page.get_attribute('#bubbleWin', 'data-state')
        reply = text(page, '#bwReply')
        inside = text(page, '#bubbleWin')
        check(page.is_visible('#bubbleWin'), 'E2E 새 지시 직후 말풍선 표시')
        check(state_attr == 'work', 'E2E 작업 중 상태(data-state=work)', str(state_attr))
        check(reply == WORK_MSG, 'E2E 작업 중 문구만 표시', reply[:44])
        check(OLD_HEAD not in inside, 'E2E ★작업 중 옛 응답(OLD) 미노출', '말풍선 전체 검사')
        check(text(page, '#reportBox').find(OLD_HEAD) < 0, 'E2E ★작업 중 오른쪽 보고서에도 옛 응답 없음')
        page.wait_for_timeout(1200)
        check(OLD_HEAD not in text(page, '#bubbleWin') and text(page, '#bwReply') == WORK_MSG,
              'E2E 작업 중 1.2초 뒤에도 옛 응답 없음')
        page.screenshot(path=shot)
        ok('E2E 스크린샷', shot)

        # ── 3) 응답 도착 → 새 응답으로 교체 ──
        check(mock.release(), 'E2E 응답 도착 처리(held route 해제)')
        got_new = wait_for(lambda: NEW_HEAD in text(page, '#bubbleWin'), 10)
        check(got_new, 'E2E 완료 후 새 응답 표시', text(page, '#bwReply')[:40])
        check(page.get_attribute('#bubbleWin', 'data-state') in ('idle', 'appr'), 'E2E 완료 상태 복귀',
              str(page.get_attribute('#bubbleWin', 'data-state')))
        check(OLD_HEAD not in text(page, '#bubbleWin'), 'E2E 완료 후에도 옛 응답 없음')

        # ── 4) 오류 배지: morning 실패 → 클릭 → 활동 로그에 내용 ──
        mock.fail_morning = True
        page.click('#mRefresh')
        wait_for(lambda: text(page, '#cErr') not in ('0', ''), 8)
        check(text(page, '#cErr') not in ('0', ''), 'E2E morning 실패 → 오류 배지 증가', '오류 ' + text(page, '#cErr'))
        check('연결 실패' in text(page, '#connState'), 'E2E 실패 시 연결 표시', text(page, '#connState'))

        # 모바일 폭에서도 배지 클릭 → 로그 섹션이 화면에 들어오는지
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(300)
        page.click('#cErrBox')
        page.wait_for_timeout(700)
        check(not page.is_hidden('#pane-log'), 'E2E 배지 클릭 → 활동 로그 탭 열림')
        check(page.is_visible('#errFocus'), 'E2E 배지 클릭 → 오류 요약 표시')
        ef = text(page, '#errFocus')
        check('출근 1초 요약' in ef and 'morning' in ef, 'E2E 오류 요약에 실패 요청 이름·내용', ef.replace('\n', ' ')[:70])
        box = page.locator('#errFocus').bounding_box()
        logbox = page.locator('#logBox').bounding_box()
        check(box and logbox and box['y'] <= logbox['y'], 'E2E 오류 요약이 로그 맨 위에 위치')
        check(box is not None and -5 <= box['y'] <= 884, 'E2E 모바일(400px) 오류 요약이 화면 안으로 스크롤', 'y=%s' % (box and round(box['y'])))
        page.screenshot(path=shot.replace('.png', '_err.png'))
        ok('E2E 오류 배지 스크린샷', shot.replace('.png', '_err.png'))

        # ── 5) 재시도 성공 → 오류 0 · 연결됨 복구 ──
        mock.fail_morning = False
        page.click('#errFocus .ef-b')
        recovered = wait_for(lambda: text(page, '#cErr') == '0' and '연결됨' in text(page, '#connState'), 10)
        check(recovered, 'E2E ↻ 재시도 성공 → 오류 0 · 연결됨 복구', text(page, '#connState'))

        # ── 6) 부서 요청 실패(Failed to fetch) → 실측 갱신 성공 시 해소 ──
        page.set_viewport_size({'width': 1280, 'height': 900})
        page.click('#tab-ask')
        mock.fail_write = True
        page.fill('#taskInput', '오늘 일정 3줄 요약')
        page.click('#runBtn')
        wait_for(lambda: text(page, '#cErr') not in ('0', ''), 10)
        check(text(page, '#cErr') not in ('0', ''), 'E2E 지시 실패(Failed to fetch) → 오류 배지 증가', '오류 ' + text(page, '#cErr'))
        check('API 연결 실패' in text(page, '#bubbleWin'), 'E2E 말풍선에 실패 원인 표시', text(page, '#bwReply')[:34])
        mock.fail_write = False
        page.click('#btnRefresh')
        healed = wait_for(lambda: text(page, '#cErr') == '0' and '연결됨' in text(page, '#connState'), 12)
        check(healed, 'E2E 실측 갱신 성공 → 부서 오류 상태 해소(오류 0 · 연결됨)', text(page, '#connState'))
        check(page.locator('#pills .dot.bad').count() == 0, 'E2E 부서 배지 오류 점 제거')

        page.close()
        ctx.close()
        b.close()

    noise = ('favicon.ico', 'net::ERR_')
    real_console = [e for e in console_err if not any(n in e for n in noise)]
    net_console = [e for e in console_err if 'net::ERR_' in e]
    check(not page_err, 'E2E 페이지 오류 0건', '; '.join(page_err[:2]))
    check(not real_console, 'E2E 콘솔 오류 0건', '; '.join(real_console[:2]))
    ok('E2E 의도한 요청 실패(morning/write) 외 네트워크 오류 없음', 'net::ERR_ %d건 = 시험용 abort' % len(net_console))
    return mock


# ────────────────────────────── 실서버 write 1회 ──────────────────────────────
def live_write(base):
    """실제 Gemini write — 지시가 '상품 1개 + 그 상품 블로그 상위 3개'로 나오는지. 만든 산출물은 지운다."""
    url = base.rstrip('/') + '/api/company-task'
    task = '쇼핑 커넥트 인기상품 중에 1개를 찾고, 이 제품에 대해 분석한 블로그를 찾아서 그거 바탕으로 상위3개 블로그를 딥서치해서 정리해줘'

    def call(payload, timeout=180):
        req = urllib.request.Request(url, data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                                     headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8'))

    j = call({'action': 'write', 'dept': 'content', 'task': task, 'mode': 'new'})
    art = (j.get('artifact') or {}).get('id')
    try:
        plan = j.get('plan') or {}
        check(j.get('ok') and j.get('aiOk'), 'LIVE write 응답 성공', 'elapsed %sms' % j.get('elapsedMs'))
        check(plan.get('product') == 1 and plan.get('blogN') == 3 and plan.get('needsBlogDive') is True,
              'LIVE 의도 분해 product=1 · blogN=3 · needsBlogDive=true', json.dumps(plan, ensure_ascii=False))
        check(len(j.get('products') or []) == 1, 'LIVE 실측 상품 1개', (j.get('products') or [{}])[0].get('name', '')[:40])
        check(len(j.get('posts') or []) >= 1, 'LIVE 원고 1편 이상', str(len(j.get('posts') or [])))
        blogs = j.get('blogs') or []
        check(1 <= len(blogs) <= 3, 'LIVE 블로그 딥서치 결과 수(1~3, 지시 3개)', '%d개' % len(blogs))
        check(all(b.get('n') for b in blogs), 'LIVE 블로그 번호 유지')
    finally:
        if art:
            try:
                call({'action': 'artifact_remove', 'id': art}, timeout=40)
                ok('LIVE 테스트 산출물 정리', art)
            except Exception as e:  # noqa
                bad('LIVE 테스트 산출물 정리', '%s %s' % (art, e))


def main():
    args = sys.argv[1:]
    url = DEFAULT_URL
    if '--url' in args:
        url = args[args.index('--url') + 1]
    shot = DEFAULT_SHOT
    if '--shot' in args:
        shot = args[args.index('--shot') + 1]
    local = '--local' in args or '--url' not in args

    print('== 폭스 컴퍼니 회귀 검증 ==', flush=True)
    static_checks()
    unit_content_plan()
    unit_grammar()
    unit_research_product_blogs()
    unit_review_conditions()
    unit_topic_research()

    srv = None
    target = url
    if local:
        srv, target = serve_local()
    print('E2E 대상: ' + target, flush=True)
    try:
        e2e(target, shot)
    finally:
        if srv:
            srv.shutdown()

    if '--live-write' in args:
        live_write(DEFAULT_URL.rsplit('/fox-company.html', 1)[0])

    total = len(results)
    passed = sum(1 for r in results if r[0])
    print('\n── 결과: %d/%d 통과 ──' % (passed, total), flush=True)
    for good, name, detail in results:
        if not good:
            print('   ✗ ' + name + ((' · ' + detail) if detail else ''))
    print('ALL PASS' if passed == total else 'FAILED', flush=True)
    sys.exit(0 if passed == total else 1)


if __name__ == '__main__':
    main()
