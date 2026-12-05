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
    # ⏳ 새 지시 실행 즉시 결과 영역 전환 · 실패 카드 (2026-12-04 사용자 지적)
    check('새 지시를 처리 중입니다' in a and 'renderWorkingCard' in a and "id = 'repWorking'" in a,
          'STATIC 실행 즉시 결과 영역 → “⏳ ○○팀이 새 지시를 처리 중입니다…”')
    check('이번 지시 실패 — 옛 결과를 보여주지 않습니다' in a and 'renderFailureCard' in a and 'function retryJob' in a,
          'STATIC 실패 시 옛 결과 대신 실패 카드')
    check("'🔁 다시 시도'" in a and "rb.id = 'repRetry'" in a,
          'STATIC 실패 카드 [🔁 다시 시도] 버튼(repRetry)')
    check('if (state.busy[key]) { renderWorkingCard(box, key); return; }' in a,
          'STATIC 작업 중에는 옛 결과를 그리지 않음(보고서 영역 선점)')
    check('/* ⚠️ 실패 — 옛 결과를' in a and 'state.reports[key] = null;' in a,
          'STATIC 실패 응답은 이번 결과를 비움(직전 결과는 prevReport 로)')
    check('state.prevReport[key] = state.reports[key]' in a and 'state.prevAt[key]' in a,
          'STATIC 직전 결과는 prevReport/prevAt 로 보관(산출물함 안내)')
    check("no_book_data: '도서 검색 결과 없음'" in a and "bad_response: '서버 응답 오류" in a,
          'STATIC 오류 문구에 도서 검색·504 표기')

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
    check('function reviewKeywords' in fc3 and 'REVIEW_CTRL_WORDS' in fc3,
          'STATIC 체험단 키워드 파서(공통 제어어 제외)')
    check('keywords: { type: \'array\', items: { type: \'string\' } }' in fc3 and 'keywords: arr(x.keywords, 4)' in fc3,
          'STATIC AI 의도 스키마에 체험단 keywords 포함')
    check('kwList.length && !pick.picks.length' in fc3 and '조건 일치 캠페인이 0건입니다' in fc3,
          'STATIC 체험단 키워드 0건 → 엉뚱한 상품 대신 0건 보고')
    check('function topicBlogPlan' in fc3 and 'function runTopicResearch' in fc3 and 'CONTENT_TOPIC_RE' in fc3,
          'STATIC 리서치 · 콘텐츠 소재 분리(경제·재테크 → 쇼핑 아님)')
    # 📚 도서·서적 요청 분리 (2026-12-04) — "주식 관련 서적 인기순으로 5개"가 소재 5개×블로그 3개로 새지 않게
    check('function bookRequestOf' in fc3 and 'function researchBookPlan' in fc3 and 'BOOK_REQ_RE' in fc3,
          'STATIC 도서·서적 요청 분기(bookRequestOf · researchBookPlan)')
    check("'product_blog', 'topic_blog', 'news', 'books', 'draft'" in fc3,
          'STATIC AI 의도 스키마에 books 추가')
    check('intent=books' in fc3 and '베스트셀러' in fc3 and '추천서' in fc3,
          'STATIC AI 의도 규칙에 books(서적·책·도서·베스트셀러)')
    check('if (bookRequestOf(t)) return null;' in fc3,
          'STATIC 소재 리서치(topic_blog)가 책 요청을 가로채지 않음')
    check('async function runBookResearch' in fc3 and 'searchAladinTop' in fc3 and 'RESEARCH_SAFE_MS = 22000' in fc3,
          'STATIC 도서 딥서치(알라딘 판매지수순 · 22초 안전 상한)')
    check('const bplan = researchBookPlan(task, aiIntent);' in fc3,
          'STATIC 리서치 핸들러가 소재보다 도서를 먼저 본다')
    check("if (/도서|서적|책|베스트셀러|추천서|신간/.test(k)) return { key: 'book', label: '📚 도서' };" in fc3,
          'STATIC catOf · 리서치 산출물 📚 도서 분류')
    check("lines.push({ label: '📚 도서'" in fc3 and 'data.bookDesk' in fc3,
          "STATIC deskOf('research') 카드에 📚 도서 분기")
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

    # 🔎 후보 탐색 패널 (2026-12-04) — 기사·블로그·쇼핑 후보 → 클릭 한 번 딥서치
    check('id="ideaPanel"' in h and 'id="ideaKw"' in h and 'id="ideaList"' in h and 'id="ideaHead"' in h,
          'STATIC 후보 패널 DOM(#ideaPanel · #ideaKw · #ideaList · #ideaHead)')
    for kind, label in (('news', '📰 기사 후보'), ('blog', '🟢 블로그 후보'), ('shop', '🛍️ 쇼핑 커넥트')):
        check('data-idea="%s"' % kind in h and label in h, 'STATIC 후보 버튼 %s' % label)
    check('.idea-btns' in h and '.idcard' in h, 'STATIC 후보 패널 스타일')
    check("d.key === 'research' || d.key === 'content'" in a, 'STATIC 후보 패널은 리서치·콘텐츠팀에서만 노출')
    check("'topic_search'" in a and "action: 'shopping-search'" in a and 'action=news-rss' in a,
          'STATIC 후보 후보 엔드포인트(topic_search · shopping-search · news-rss 폴백)')
    check('function ideaRun' in a and 'function ideaDirective' in a and 'function ideaCard' in a,
          'STATIC 후보 → 즉시 실행(ideaRun · ideaDirective · ideaCard)')
    check("'「' + T + '」 딥서치" in a and "'「' + T + '」 제품 1개" in a,
          'STATIC 지시문에 고른 후보 제목·상품명을 그대로 넣는다')
    check('body.q = String(extra.q)' in a, 'STATIC 쇼핑 후보의 정확한 상품명을 서버 q 로 전달')
    check('handleNewsRss' in srv_js and "act === 'news-rss'" in srv_js and 'RSS_FALLBACK_Q' in srv_js,
          'STATIC 서버 기사 후보 폴백(Gemini 없이 구글뉴스 RSS)')
    dep_html = os.path.join(WS, 'deploy_repo', 'fox-company.html')
    check(os.path.exists(dep_html) and open(dep_html, encoding='utf-8').read() == h,
          'STATIC 두 사본 동일(fox-company.html)')

    # 🚀 2026-12-04 통합 업그레이드 — 8부서 · 명령 빌더 · 후보 체크박스 · 체험단 토글 · 전광판 · 사용법
    check("key: 'monetize'" in a and '수익화 PRO팀' in a and '수익화 여우' in a,
          'STATIC 8번째 부서 수익화 PRO팀(프론트)')
    check("key: 'monetize', cx: 1092" in a and "key: 'monetize', cx: 668" in a,
          'STATIC 수익화 책상 배치(PC 1092/480 · 모바일 668/574)')
    check('RUN_LABEL' in a and 'monetize:' in a and '수익 루틴' in a, 'STATIC 수익화 작업 중 문구(RUN_LABEL)')
    check("'monetize'" in fc3 and "name: '수익화 PRO팀'" in fc3, 'STATIC 백엔드 DEPTS 수익화 PRO팀')
    check("deptKey === 'monetize'" in fc3 and "dept.key === 'monetize'" in fc3,
          'STATIC 수익화 수집·쓰기 경로(gather · write)')
    check('aura:' in fc3 and "saju: 'https://hwen21c-tech.github.io/aura-studio-pro/'" not in fc3,
          'STATIC AURA 키 saju→aura 정리(작곡)')
    check('id="ticker"' in h and 'id="tkItems"' in h and 'id="tkPhase"' in h,
          'STATIC 상단 증시 전광판 DOM(#ticker · #tkItems · #tkPhase)')
    check("'/api/stock-live?light=1'" in a and '/api/macro-live?mode=breadth' in a and "'/api/tabs-live'" in a,
          'STATIC 전광판은 기존 API 만 사용(새 함수 파일 없음)')
    check('function tkPaint' in a and 'function tkRefresh' in a and '야간선물' in a and '상승/하락' in a and '주도 테마 Top3' in a,
          'STATIC 전광판 실측 항목(야간선물·상승/하락·테마 Top3)')
    check('id="builderPanel"' in h and 'data-btype="news"' in h and 'data-bout="report"' in h and 'id="bPrev"' in h,
          'STATIC 단계별 명령 빌더 DOM(4단계)')
    check('function bldTaskOf' in a and 'function builderPreview' in a and 'function builderRun' in a,
          'STATIC 빌더 지시문 생성·미리보기·실행')
    check('id="ideaSelRun"' in h and 'id="ideaSelCount"' in h and "'idcb'" in a,
          'STATIC 후보 체크박스·선택 딥서치 버튼')
    check('function ideaSelRun' in a and 'function ideaSelItems' in a and 'body.candidates' in a,
          'STATIC 선택 후보 → candidates 전달')
    check('function candidateResearch' in fc3 and 'selected_candidates' in fc3,
          'STATIC 서버 · 선택 후보만 딥서치(candidateResearch)')
    check('id="reviewOpts"' in h and 'data-rv="face"' in h and 'data-rv="area"' in h and 'data-rv="n"' in h,
          'STATIC 체험단 빠른 조건 토글(배송형·얼굴·지역·개수)')
    check('body.filters' in a and 'function reviewToStudio' in a and '이 캠페인으로 글 쓰기' in a,
          'STATIC 체험단 구조화 filters + 캠페인별 스튜디오 넘기기')
    check("typeof b.filters === 'object'" in fc3 and "area: s(rf.area, 6) === '동탄'" in fc3,
          'STATIC 서버 · filters 우선 반영(이중 방어)')
    check('id="helpBtn"' in h and 'function openHelp' in a and '폭스 컴퍼니 사용법' in a,
          'STATIC 📖 사용법 버튼·모달')
    check('aura-studio-pro' in a and 'emoticon-studio-pro' in a and 'shorts-studio-pro' in a,
          'STATIC 콘텐츠·수익화팀 창작 앱 바로가기(AURA·이모티콘·쇼츠)')
    check('8부서' in h and '7부서' not in h, 'STATIC 화면 문구 7부서→8부서')

    # 🧠 자연어 의도 라우터 · 매주 반복 · 확인 배지 · 빠른 칩 (2026-12-04)
    check('function extractIntentWithAI' in fc3 and 'AI_INTENT_SCHEMAS' in fc3 and 'normalizeAIIntent' in fc3,
          'STATIC AI 의도 라우터(extractIntentWithAI · 스키마 · 정규화)')
    check("b && b.natural === false" in fc3, 'STATIC 버튼·루틴은 AI 라우터 통과(natural:false)')
    check("'aiintent:'" in fc3, 'STATIC AI 의도 결과 캐시(3분)')
    check('function weekdayOfText' in fc3 and '욜' in fc3, 'STATIC 요일 축약(목욜) 해석')
    check('const REPEAT_WEEKS = 8' in fc3 and '매주 ' in fc3 and 'repeatWeekly: true' in fc3,
          'STATIC 매주 ○요일 반복 파서(REPEAT_WEEKS=8)')
    check('function bridgeAddEvents' in fc3 and 'added.items' in fc3, 'STATIC 반복 일정 구글 브릿지 다건 전달(bridgeAddEvents)')
    check("function newWorkEvent" in fc3 and "src: 'fox-company'" in fc3, 'STATIC 대시보드 일정 항목 src=fox-company')
    check('지금 대시보드·캘린더에 넣기' in a and '확인 대기 (아직 저장 안 됨)' in a and '실제 저장 완료' in a,
          'STATIC 확인 대기 배지 · [✅ 지금 대시보드·캘린더에 넣기] 버튼')
    check('function confirmInsert' in a and "action: 'apply_pending'" in a and 'confirmAction: true' in a,
          'STATIC 바로 넣기 = 저장된 pendingPayload(apply_pending) 우선 · 예전 경로 폴백')

    # ⏳ 일정 등록 대기(pendingPayload) · 세 곳(지시·산출물·결재함) 원클릭 실제 등록 (2026-12-04)
    check('const PENDING_ART_KIND' in fc3 and "'일정 대기'" in fc3 and 'const APPLY_STATUS' in fc3 and "'applied'" in fc3,
          'STATIC 서버 · 등록 대기 산출물 kind/status(일정 대기 · applied)')
    check('function pendingPayloadOf' in fc3 and 'pendingPayload: pend || undefined' in fc3 and 'kind: pend ? PENDING_ART_KIND' in fc3,
          'STATIC 서버 · dry 산출물에 pendingPayload 저장(비서 브리핑·승인 금지)')
    check('function derivePendingPayload' in fc3 and 'derived: true' in fc3 and 'function artifactViewOf' in fc3,
          'STATIC 서버 · 예전 대기 산출물 request 에서 등록 값 되살리기')
    check('function applyPendingArtifact' in fc3 and "action === 'apply_pending'" in fc3 and 'applyResult' in fc3,
          'STATIC 서버 · apply_pending 액션 · 적용 결과 기록')
    check("if (!r.dup && r.kind === 'event' && bridgeUrl) google = await bridgeAddEvents" in fc3,
          'STATIC apply_pending · 구글 캘린더 다건 전달')
    check('let endHM = hmOk(item.time2)' in fc3, 'STATIC 구글 브릿지 종료시간(time2) 반영 — 14:00~16:00')
    check('x.canApply' in fc3 and "goLabel: a.canApply ? '대시보드·캘린더에 넣기'" in fc3,
          'STATIC 결재함 · 등록 대기 산출물은 [✅ 대시보드·캘린더에 넣기]')
    check('if (found && found.canApply)' in fc3, 'STATIC 결재함 [진행] → 승인이 아니라 실제 등록')
    check('function applyArtifact' in a and "action: 'apply_pending'" in a and 'function artReady' in a and 'function artBadge' in a,
          'STATIC 산출물 카드 · [✅ 지금 대시보드·캘린더에 넣기] 원클릭(applyArtifact)')
    check('lastArt' in a and '최근</span>' in a and 'window.foxCompanyBubble' in a,
          'STATIC 말풍선 · 새로고침 뒤 Supabase 최근 산출물 표시(lastArt)')
    check('warnings: hasCard ? srcErrors' in fc3 and '(!hasCard && srcErrors.length)' in fc3,
          'STATIC 자료원 일부 응답 없음은 부서 오류가 아님(가짜 ⚠️ 오류 차단)')
    check("'⚡ 빠른 수정 — 누르면 바로 재실행'" in a and 'QUICK_CHIPS' in a and 'chip-q' in a,
          'STATIC 결과 밑 빠른 수정 칩(QUICK_CHIPS)')
    check("state.typed = true" in a and "extra.natural = !!state.typed" in a,
          'STATIC 타이핑한 지시만 AI 라우터(input → state.typed)')
    check('function lastArtifactContext' in fc3 and 'contextToPrompt' in fc3 and '[직전 산출물' in fc3,
          'STATIC 부서 직전 산출물 맥락 연결(lastArtifactContext · contextToPrompt)')
    # 2026-12-05: 쓰기 경로의 AI 의도는 도구 라우터가 위임했을 때만 건너뛴다 →
    #   `const aiIntent = (toolRun && toolRun.delegate) ? null : await aiIntentFor(dept.key, task, b)`
    #   라우터 도입 뒤에도 같은 주입이 살아 있는지 두 형태를 모두 인정한다.
    check("aiIntentFor('secretary', text, b)" in fc3 and
          ("const aiIntent = await aiIntentFor(dept.key, task, b)" in fc3
           or "await aiIntentFor(dept.key, task, b)" in fc3),
          'STATIC 비서 쓰기·dept_add 경로에 AI 의도 주입')
    check("aiIntentFor('secretary', text, b)" in fc3, 'STATIC dept_add 게이트에 AI 의도 주입')
    check("aiIntent.action === 'add_event'" in fc3, 'STATIC AI가 add_event/add_todo로 분류하면 지시어 달라도 등록')
    check("rAi.type === '배송형' || rAi.type === '방문형'" in fc3, 'STATIC 체험단 · AI 의도 유형 필터 적용')

    # ══════════ 2단계(2026-12-05) — 메모 · 상태색 · 합동 회의 · 결재함 · 연쇄 루틴 ══════════
    # 1) 🧠 부서별 영구 메모
    check('function memoDocOf' in fc3 and 'async function memoAdd' in fc3 and 'async function memoDel' in fc3,
          'STATIC 기억 메모 저장·삭제(메모 객체 · memoAdd · memoDel)', 'fox_company_rules_v1 v2')
    check('function memoryInstruction' in fc3 and 'MEMO_VERB' in fc3 and 'MEMO_LEAD' in fc3,
          'STATIC "앞으로 ~ 기억해" 감지(선행어+동사)')
    check("action === 'memo'" in fc3 and "action === 'memo_add'" in fc3 and "action === 'memo_del'" in fc3,
          'STATIC 기억 메모 액션(memo · memo_add · memo_del)')
    check('act: \'company_memo\'' in fc3 or "action: 'company_memo'" in fc3, 'STATIC 메모만 남긴 응답 company_memo')
    check('memoRulesCached' in fc3 and '[부서 기억 메모' in fc3,
          'STATIC AI 의도 라우터에 기억 메모 주입(프롬프트 자동 반영)')
    check('rulesGet()' in fc3 and "'- ' + x.text" in fc3, 'STATIC 프롬프트용 지침은 메모 합본(rulesGet)')
    check("action: 'memo_add'" in a and "action: 'memo_del'" in a and 'function addMemo' in a and 'function delMemo' in a,
          'STATIC 프론트 기억 메모 추가·삭제(memo_add · memo_del)')
    check('id="memoList"' in h and 'id="memoInput"' in h and 'id="memoAdd"' in h and '🧠 기억 메모' in h,
          'STATIC 부서 패널 🧠 기억 메모 DOM')
    check('r.memorized' in a and '이 부서가 기억했습니다' in a, 'STATIC 메모 응답을 결과 카드에 표시')
    check("r.action === 'company_memo' || r.memoSaved" in a, 'STATIC company_memo 응답 처리(작업 완료 대신)')

    # 2) 🎨 책상 실시간 상태 색·작업 칩 (5상태)
    for key, color in (('idle', '#94A3B8'), ('work', '#3B82F6'), ('appr', '#F59E0B'), ('bad', '#EF4444'), ('done', '#22C55E')):
        check("%s: { label: " % key in a and color in a, 'STATIC 상태색 %s %s' % (key, color))
    check('function stPulse' in a and 'function statusSnapshot' in a and 'stk.chip' in a,
          'STATIC 책상 모니터·테두리 색 + 작업 칩(대기/작업/승인/오류/완료)')
    check('window.foxCompanyStatus' in a and "setAttribute('data-st'" in a,
          'STATIC 상태 검사 훅(foxCompanyStatus · data-st)')
    check("setStatus(key, 'done')" in a and 'doneTimers' in a, 'STATIC 완료(초록) 표시·12초 뒤 복귀')
    check('.pill .dot.done' in h and 'stpulse' in h, 'STATIC 부서 알약 완료 점·파랑 펄스')

    # 3) 🤝 합동 회의
    check('function meetingDepts' in fc3 and 'MEETING_TOPIC_RE' in fc3 and 'async function meetingRun' in fc3,
          'STATIC 합동 회의 — 주제로 2~3부서 선택 + 회의 실행')
    check('MEETING_SCHEMA' in fc3 and 'function normMeeting' in fc3 and 'function meetingFallback' in fc3,
          'STATIC 합동 회의 스키마·정규화·실측 폴백')
    check("action === 'meeting'" in fc3 and '합동 회의' in fc3, 'STATIC action=meeting')
    check('id="btnMeeting"' in h and 'function openMeeting' in a and 'function meetRun' in a,
          'STATIC 🤝 합동 회의 버튼·모달(openMeeting · meetRun)')
    check("action: 'meeting'" in a and '합의 실행안' in a and 'planbox' in a,
          'STATIC 합동 회의 결과 카드(부서 의견 + 합의안)')
    check("if (k === 'meeting') { openMeeting('')" in a, 'STATIC 평면도 회의 테이블 클릭 → 합동 회의')

    # 4) ⏳ 아침 1초 결재함
    check('async function inboxBuild' in fc3 and 'function inboxItemsFrom' in fc3 and 'inboxDecide' in fc3,
          'STATIC 결재함 수집·결정 기록(inboxBuild · inboxItemsFrom)')
    check("action === 'inbox'" in fc3 and "action === 'inbox_act'" in fc3 and 'async function inboxGo' in fc3,
          'STATIC 결재함 액션(inbox · inbox_act · inboxGo)')
    for k in ('review', 'artifact', 'secretary', 'econ'):
        check("kind: '%s'" % k in fc3, 'STATIC 결재함 항목 종류 %s' % k)
    check('id="cApprBox"' in h and 'function openInbox' in a and 'function inboxAct' in a,
          'STATIC 상단 ⏳ 결재 버튼 · 결재함 모달(openInbox · inboxAct)')
    check("'✅ ' + (it.goLabel" in a and '❌ 패스' in a, 'STATIC [✅ 진행] / [❌ 패스] 원클릭 버튼')
    check("$('cApprBox').addEventListener('click', openInbox)" in a, 'STATIC ⏳ 결재 클릭 → 결재함')

    # 5) 🔁 연쇄 루틴 (여러 개 + carry)
    check('function routinePresets' in fc3 and 'preset-hot' in fc3 and 'preset-morning' in fc3 and 'preset-money' in fc3,
          'STATIC 연쇄 루틴 프리셋 3개')
    check('async function routineList' in fc3 and 'routineDel' in fc3 and 'carry' in fc3,
          'STATIC 연쇄 루틴 다건 저장·삭제·carry')
    check("b.del" in fc3 and "const saved = await routineSave(b.name, b.steps, b.id)" in fc3,
          'STATIC routine 액션 save/del/id')
    check('id="routinePanel"' in h and 'id="rtnList"' in h and 'id="rtnNew"' in h,
          'STATIC 🔁 연쇄 루틴 패널 DOM')
    check('function renderRoutinePanel' in a and 'function rtnToggle' in a and 'function openRoutineEditor' in a,
          'STATIC 연쇄 루틴 카드 렌더·펼침·편집기')
    check("body.context = '■ 직전 단계('" in a, 'STATIC ↳ 단계는 앞 단계 결과를 context 로 전달')

    # 6) 🛠️ Gemini Tool Calling + 🎯 선택 항목 후속 (2026-12-05)
    check('const TOOL_DECLS' in fc3 and 'function geminiToolTurn' in fc3 and 'async function runToolRouter' in fc3,
          'STATIC Tool Calling 엔진(functionDeclarations · 라우터)')
    check("mode: turn === 0 ? 'ANY' : 'AUTO'" in fc3 and 'TOOL_TURNS_MAX = 3' in fc3,
          'STATIC 1턴 강제 도구 호출(ANY) + 최대 3턴 루프')
    check('functionResponse' in fc3 and 'functionCalls' in fc3, 'STATIC functionResponse 로 결과를 모델에 반환')
    check("route: 'tool-calling'" in fc3 and "'tool_failed'" in fc3, 'STATIC route · 도구 실패 코드')
    check('function selectedItemOf' in fc3 and 'selectedPromptLine' in fc3 and 'function selectedFollowupOf' in fc3,
          'STATIC 선택 항목 고정(selectedItem · 후속 규칙)')
    check('fatal: true' in fc3 and 'userMessage' in fc3, 'STATIC 도구 실패는 솔직한 오류 카드')
    check("if (!trace.length) return { failed: 'no_tool_call'" in fc3, 'STATIC 도구 미호출 응답은 기존 경로 폴백')
    check('function selectableOf' in a and 'function renderSelection' in a and 'function selectItem' in a,
          'STATIC 결과 목록 → 행 클릭 선택(selectableOf · renderSelection · selectItem)')
    check('function followButtons' in a and '🔍 심화분석' in a and '📝 리뷰 블로그 5개' in a and '✍️ 스튜디오 넘기기' in a,
          'STATIC 선택 행 바로 아래 후속 버튼 3개')
    check('body.selectedItem = {' in a and 'selNow = (extra && extra.selectedItem)' in a and 'state.selected' in a,
          'STATIC 지시 실행 시 selectedItem 함께 전송')
    check('function checkToolReady' in a and 'toolReady' in a and "'tool_calling'" in fc3,
          'STATIC 서버 도구 준비 확인(health features) — 옛 백엔드엔 선택 UI 숨김')
    check('function renderSelectedChip' in a and 'id="selChip"' in h, 'STATIC 입력창 위 🎯 선택 칩(selChip)')
    check('function runFollowup' in a and 'function studioFromItem' in a and 'STUDIO_BLOG' in a,
          'STATIC 후속 실행 · 스튜디오 핸드오프')
    check('r.toolsUsed' in a and '🛠️ 도구 호출' in a, 'STATIC 결과 카드에 도구 호출 배지')

    # ══════════ 📒 업무 매뉴얼 · 👍/🔁 피드백 학습 (2026-12-05) ══════════
    check('id="tab-manual"' in h and 'id="pane-manual"' in h and 'id="mnList"' in h and 'id="mnInput"' in h and 'id="mnReset"' in h,
          'STATIC 📒 매뉴얼 탭 DOM(탭 · 목록 · 추가 · 초기화)')
    check('.tabs{grid-template-columns:repeat(5,1fr)}' in h and '.mnitem' in h and '.rsum' in h and '.rfb' in h and '.rtpanel' in h,
          'STATIC 매뉴얼·요약·피드백 스타일(5탭 · mnitem · rsum · rfb · rtpanel)')
    check('function renderManuals' in a and 'function mnAddRule' in a and 'function mnUpdateRule' in a and 'function mnRemoveRule' in a,
          'STATIC 매뉴얼 관리(renderManuals · 추가 · 고치기 · 빼기)')
    check("action: 'manuals_save'" in a and "action: 'manuals'" in a and 'function mnPush' in a and 'foxco3.manuals' in a,
          'STATIC 매뉴얼 저장(localStorage + manuals_save) · 서버 조회')
    check("body.manuals = mnPayload(body.dept)" in a and 'state.sentManuals[body.dept]' in a,
          'STATIC 부서 실행마다 manuals 동봉(전사 + 부서)')
    check('function renderResultTop' in a and '무엇이 핵심인가' in a and '확인 포인트' in a and 'function checkPointsOf' in a,
          'STATIC 결과 카드 상단 요약(무엇이 핵심인가 · 확인 포인트)')
    check("'✅ 매뉴얼 ' + mnN + '건 적용'" in a and "'✅ 실측 기준 확인'" in a,
          'STATIC 기준 검수(매뉴얼 N건 적용 · 실측 기준 확인)')
    check('function renderResultFeedback' in a and "id = 'rfUp'" in a and "id = 'rfDown'" in a and 'function retryRun' in a,
          'STATIC 결과 카드 [👍 좋아요] [🔁 다시](renderResultFeedback · retryRun)')
    check("mnAddRule(scope, key, v, 'retry')" in a and "runTaskNow(task, key, { force: true, mode: 'new' })" in a,
          'STATIC 🔁 사유 → 매뉴얼 누적 → 같은 지시 즉시 재실행')
    check('function manualsDocOf' in fc3 and 'function manualPromptBlock' in fc3 and 'function manualsOfRequest' in fc3,
          'STATIC 서버 매뉴얼 문서·프롬프트 블록(manualsDocOf · manualPromptBlock · manualsOfRequest)')
    check("manuals: 'fox_company_manuals_v1'" in fc3 and "action === 'manuals'" in fc3 and "action === 'manuals_save'" in fc3 and "action === 'manuals_add'" in fc3,
          'STATIC family_sync fox_company_manuals_v1 · manuals 액션 3종')
    check("const rules = (manualBlock ? manualBlock + '\\n\\n' : '') + rulesBase;" in fc3 and 'ctx.manualBlock' in fc3,
          'STATIC 매뉴얼을 프롬프트 최우선 규칙으로 주입(rules 앞 · 라우터 시스템 프롬프트)')
    sw = open(os.path.join(PUBLIC, 'fox-company-sw.js'), encoding='utf-8').read()
    check("var VERSION = 'v2'" in sw, 'STATIC fox-company-sw.js 버전 v2')


# ────────────────────────────── UNIT ──────────────────────────────
def unit_manuals():
    """📒 매뉴얼 — 번호(L01…) 겹침 없음 · 프롬프트 블록 · 화면이 보낸 최신본 우선"""
    node = find_node()
    js = ("const m=require(%s);"
          "const doc=m.manualsDocOf({company:[{text:'제목에 이모지 금지',src:'retry'}],"
          "depts:{economy:[{text:'300억 미만 종목은 빼 줘',src:'retry'},{text:'표 위주 3줄',src:'manual'}]}});"
          "const list=m.manualsForDept(doc,'economy');"
          "const block=m.manualPromptBlock(list);"
          "const body=m.manualsOfRequest({manuals:{company:[{n:9,text:'전사 규칙 A'}],dept:[{n:10,text:'부서 규칙 B'}]}},doc,'economy');"
          "const store=m.manualsOfRequest({},doc,'economy');"
          "const other=m.manualsOfRequest({},doc,'content');"
          "console.log(JSON.stringify({nos:list.map(x=>m.manualNo(x.n)),block,body:body.list.map(x=>x.n),store:store.list.length,other:other.list.length,counts:m.manualCountsOf(doc)}));"
          % json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=60)
    except Exception as e:  # noqa
        bad('UNIT manuals 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT manuals 실행', (out.stderr or '')[-300:])
        return
    try:
        d = json.loads(out.stdout.strip().splitlines()[-1])
    except Exception as e:  # noqa
        bad('UNIT manuals JSON', str(e) + ' ' + out.stdout[-200:])
        return
    check(d['nos'] == ['L01', 'L02', 'L03'], 'UNIT 매뉴얼 번호 L01~L03 겹침 없음', str(d['nos']))
    check('L01 [전사·다시 이유] 제목에 이모지 금지' in d['block'] and 'L03 [부서·직접 추가] 표 위주 3줄' in d['block'],
          'UNIT 프롬프트 블록 — 전사→부서 · 출처 배지', d['block'].splitlines()[-1] if d['block'] else '')
    check('최우선 규칙' in d['block'] and '[🔁 다시]로 반려' in d['block'], 'UNIT 최우선 규칙 문구')
    check(d['body'] == [9, 10], 'UNIT 화면이 보낸 최신 manuals 우선', str(d['body']))
    check(d['store'] == 3 and d['other'] == 1, 'UNIT 저장본 — 그 부서만 전사+부서 3건 · 다른 부서는 전사 1건',
          '%s / %s' % (d['store'], d['other']))
    check(d['counts']['company'] == 1 and d['counts']['depts']['economy'] == 2, 'UNIT 범위별 건수', json.dumps(d['counts'], ensure_ascii=False))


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


def unit_candidate_directives(directives):
    """🔎 후보 클릭 지시문 — 서버가 '소재 N개 뽑기'·'기사 목록'·'상품' 분기로 새지 않는지.
    E2E 가 실제로 실행한 지시문 문자열을 그대로 받아 검사한다(후보 '딴소리' 방지의 핵심)."""
    if not directives:
        bad('UNIT 후보 지시문 — E2E 에서 수집된 지시문이 없습니다')
        return
    node = find_node()
    js = ("const m=require(%s);const ds=%s;"
          "console.log(JSON.stringify(ds.map(d=>({plan:m.topicBlogPlan(d.task)||null,"
          "product:m.wantsProductResearch(d.task,d.q||''),newsList:m.newsListPlan(d.task)||null,"
          "query:m.researchNewsQuery(d.task)}))));"
          % (json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')),
             json.dumps(directives, ensure_ascii=False)))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=90)
    except Exception as e:  # noqa
        bad('UNIT 후보 지시문 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT 후보 지시문 실행', (out.stderr or '')[-300:])
        return
    rows = json.loads(out.stdout.strip().splitlines()[-1])
    for d, r in zip(directives, rows):
        mode = d.get('mode')
        task = d.get('task') or ''
        if mode in ('deep-news', 'draft-blog'):
            check(r.get('plan') is None and r.get('product') is False,
                  'UNIT 후보 지시문(%s) · 소재/상품 분기로 새지 않음' % mode,
                  'plan=%s product=%s' % (r.get('plan'), r.get('product')))
        if mode == 'draft-blog':
            check(r.get('newsList') is None, 'UNIT 후보 지시문(글쓰기) · 기사 목록으로 새지 않음',
                  str(r.get('newsList'))[:40])
        if mode == 'fill-shop':
            check(r.get('product') is True, 'UNIT 후보 지시문(쇼핑) · 제품 리서치로 인식',
                  'product=%s' % (r.get('product'),))
        if mode == 'deep-news':
            q = r.get('query') or ''
            check(len(q) >= 4 and '경제' in q, 'UNIT 후보 지시문 · 뉴스 검색어에 후보 제목이 살아 있음', q[:44])


def unit_tool_calling():
    """🛠️ Gemini Tool Calling — 8부서 도구 19개 · 선택 항목 후속 규칙 · 라우터 폴백."""
    node = find_node()
    mod = json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js'))
    js = (
        "const m=require(%s);"
        "const NAMES=['add_schedule_pending','add_todo_pending','get_schedule_summary',"
        "'search_aladin_books','search_naver_blog','search_battery_kb','web_deep_research','deep_analyze_item',"
        "'search_revu_campaigns','draft_content','handoff_to_studio','get_market_live','diagnose_stock','search_naver_news',"
        "'get_kids_learning_status','check_api_health','audit_content_rules','get_publish_stats','get_hot_deals'];"
        "const decls=m.TOOL_DECLS;const all=[];Object.keys(decls).forEach(k=>decls[k].forEach(d=>all.push(d.name)));"
        "const sel={n:1,kind:'book',title:'진보를 위한 주식투자',data:{authors:'이광수'}};"
        "(async()=>{const r=await m.runToolRouter({dept:{key:'research',name:'x',staff:'y',deliverable:'z'},task:'책 찾아줘',body:{},base:'http://127.0.0.1:9',started:Date.now(),keyConfigured:false,prevCtx:null,rules:'',memo:'',selectedItem:null,trace:[]});"
        "console.log(JSON.stringify({names:all,deptCounts:Object.keys(decls).map(k=>decls[k].length),missing:NAMES.filter(n=>all.indexOf(n)<0),"
        "types:all.map(n=>{const d=[].concat(...Object.values(decls)).find(x=>x.name===n);return n+'='+(d&&d.parameters&&d.parameters.type);}),"
        "f1:m.selectedFollowupOf('심화분석해줘',sel),f2:m.selectedFollowupOf('리뷰 블로그 5개 찾아줘',sel),"
        "f3:m.selectedFollowupOf('스튜디오로 넘겨줘',sel),f4:m.selectedFollowupOf('심화분석해줘',null),"
        "noKey:r,turns:m.TOOL_TURNS_MAX,router:typeof m.runToolRouter,gemini:typeof m.geminiToolTurn}));})();"
        % mod)
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=90)
    except Exception as e:  # noqa
        bad('UNIT Tool Calling 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT Tool Calling 실행', (out.stderr or '')[-300:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])
    check(not d.get('missing'), 'UNIT 도구 19개 모두 등록', str(d.get('missing'))[:80])
    check(len(d.get('names') or []) == 19, 'UNIT 도구 선언 수 19', str(len(d.get('names') or [])))
    check(sorted(d.get('deptCounts') or []) == [1, 1, 2, 2, 2, 3, 3, 5], 'UNIT 부서별 도구 수(3·5·1·2·3·1·2·2)', str(d.get('deptCounts')))
    check(all(t.endswith('=OBJECT') for t in (d.get('types') or [])), 'UNIT 모든 도구 파라미터 OBJECT', str((d.get('types') or [])[:2]))
    f1 = d.get('f1') or {}
    check(f1.get('tool') == 'deep_analyze_item' and (f1.get('args') or {}).get('title') == '진보를 위한 주식투자',
          'UNIT "심화분석해줘" → 선택 항목 심화분석', json.dumps(f1, ensure_ascii=False)[:90])
    f2 = d.get('f2') or {}
    check(f2.get('tool') == 'search_naver_blog' and (f2.get('args') or {}).get('count') == 5 and (f2.get('args') or {}).get('query') == '진보를 위한 주식투자',
          'UNIT "리뷰 블로그 5개" → 선택 항목 블로그 5건', json.dumps(f2, ensure_ascii=False)[:90])
    check((d.get('f3') or {}).get('tool') == 'handoff_to_studio', 'UNIT "스튜디오로 넘겨줘" → 핸드오프', json.dumps(d.get('f3'), ensure_ascii=False)[:60])
    check(d.get('f4') is None, 'UNIT 선택 항목 없으면 후속 규칙 없음(라우터가 고른다)')
    check(d.get('noKey') is None, 'UNIT 키 없으면 라우터 null → 기존 규칙 경로', str(d.get('noKey')))
    check(d.get('turns') == 3, 'UNIT 도구 루프 최대 3턴', str(d.get('turns')))
    check(d.get('router') == 'function' and d.get('gemini') == 'function', 'UNIT 라우터·도구 호출 함수 존재')


def unit_tool_loop_stub():
    """가짜 fetch 로 functionCall → functionResponse 2턴 루프를 실제로 돌린다(네트워크 0)."""
    node = find_node()
    script = os.path.join(ROOT, 'scripts', 'fox_tool_stub_test.cjs')
    try:
        out = subprocess.run([node, script, os.path.join(ROOT, 'lib', 'fox-company-v3.js')],
                             capture_output=True, text=True, timeout=120)
    except Exception as e:  # noqa
        bad('UNIT 도구 2턴 루프 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT 도구 2턴 루프 실행', (out.stderr or '')[-300:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])
    check(d.get('payload') is True and d.get('tools') == ['search_naver_blog'], 'UNIT 도구 호출 → 실행', str(d.get('tools')))
    check(d.get('turns') == 2 and d.get('hasFnResp'), 'UNIT 2턴 루프(functionResponse 반환)', 'turns=%s' % d.get('turns'))
    check(d.get('route') == 'tool-calling', 'UNIT 응답 route=tool-calling', str(d.get('route')))
    check('한우 블로그' in (d.get('title') or ''), 'UNIT 최종 보고서 = 모델 JSON', str(d.get('title')))
    check('한우 블로그 1' in (d.get('deliverable') or '') and 'https://blog.naver.com/fox/1' in (d.get('deliverable') or ''),
          'UNIT 실측 목록이 산출물에 남음(제목·URL)', str(d.get('listSection')))
    check((d.get('blogs') or 0) >= 2, 'UNIT 실측 블로그 2건', str(d.get('blogs')))


def unit_depts():
    """8부서 — 수익화 PRO팀이 들어오고, 부서 순서·역할·산출물이 응답 스키마와 맞는지."""
    node = find_node()
    js = ("const m=require(%s);console.log(JSON.stringify({keys:m.DEPT_KEYS,mon:m.DEPTS.monetize||null,"
          "content:m.DEPTS.content||null}));" % json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=60)
    except Exception as e:  # noqa
        bad('UNIT 8부서 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT 8부서 실행', (out.stderr or '')[-300:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])
    keys = d.get('keys') or []
    check(len(keys) == 8 and 'monetize' in keys, 'UNIT 부서 8개 · monetize 포함', ','.join(keys))
    mon = d.get('mon') or {}
    check(mon.get('name') == '수익화 PRO팀' and mon.get('icon') == '💰', 'UNIT 수익화 PRO팀 이름·아이콘',
          str({k: mon.get(k) for k in ('name', 'icon')}))
    check(len(mon.get('sections') or []) == 4 and '수익' in (mon.get('deliverable') or ''),
          'UNIT 수익화 4섹션·산출물', str(mon.get('sections')))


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
    cnt = d.get('counts') or {}
    check(cnt.get('mid3') == 3, "UNIT 개수 파서 · '5건 중 3건' → 3건", str(cnt.get('mid3')))
    check(cnt.get('mid5') == 5, "UNIT 개수 파서 · '5건 중 5건' → 5건", str(cnt.get('mid5')))
    check(cnt.get('midE3') == 3, "UNIT 개수 파서 · '5개 중에 3개' → 3개", str(cnt.get('midE3')))
    check(cnt.get('plain3') == 3, 'UNIT 개수 파서 · 기존 블로그 3개 → 3개', str(cnt.get('plain3')))
    check((cnt.get('poolMid3') or 0) >= 15, "UNIT 검색 풀 · '5건 중 3건' → 최소 15건 조회", str(cnt.get('poolMid3')))
    check((cnt.get('poolMid5') or 0) >= 15, "UNIT 검색 풀 · '5건 중 5건' → 최소 15건 조회", str(cnt.get('poolMid5')))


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


def unit_review_keywords():
    """체험단 — '한우 배송형 체험단 찾아줘' → 한우만(우마음 나인 선물세트), 디젤 클리너 0건, 없으면 솔직히 0건."""
    d = _run_unit_case('reviewkw')
    if not d:
        return
    ri = d.get('riHanwoo') or {}
    check(ri.get('keywords') == ['한우'] and ri.get('type') == '배송형' and ri.get('explicit') is True,
          'UNIT 체험단 키워드 · 지시문에서 한우 추출', json.dumps(ri, ensure_ascii=False))
    check((d.get('riConds') or {}).get('keywords') == [],
          'UNIT 체험단 키워드 · 공통 제어어는 키워드 아님', json.dumps(d.get('riConds') or {}, ensure_ascii=False))
    ai = d.get('aiOk') or {}
    check(ai.get('ok') and ai.get('keywords') == ['한우'],
          'UNIT AI 의도 · 체험단 keywords 구조화', json.dumps(ai, ensure_ascii=False))
    check(d.get('norm') == ['한우', '선물세트'], 'UNIT AI 의도 · keywords 공백 정리', json.dumps(d.get('norm'), ensure_ascii=False))
    r1 = d.get('r1') or {}
    p1 = [p.get('title') or '' for p in (r1.get('picks') or [])]
    check(r1.get('ok') and (r1.get('kw') == ['한우']), 'UNIT 체험단 키워드 · 핸들러가 키워드 필터 적용', json.dumps(r1.get('kw'), ensure_ascii=False))
    check(len(p1) == 3 and all('한우' in t for t in p1), 'UNIT 체험단 키워드 · 한우 3건만', ' / '.join(t[:20] for t in p1))
    check(any('우마음' in t for t in p1), 'UNIT 체험단 키워드 · [우마음 나인] 한우 선물세트 포함', ' / '.join(t[:26] for t in p1))
    check(not any('디젤' in t for t in p1), 'UNIT 체험단 키워드 · 디젤 클리너 0건')
    r2 = d.get('r2') or {}
    p2 = [p.get('title') or '' for p in (r2.get('picks') or [])]
    check(r2.get('kw') == ['한우'] and len(p2) == 3 and all('한우' in t for t in p2) and not any('디젤' in t for t in p2),
          'UNIT 체험단 키워드 · AI 가 읽은 키워드로도 디젤 0건', ' / '.join(t[:18] for t in p2))
    r3 = d.get('r3') or {}
    check(r3.get('ok') and not (r3.get('picks') or []), 'UNIT 체험단 키워드 0건 · 다른 상품으로 채우지 않음')
    check("'골프' 조건 일치 캠페인이 0건입니다" in (r3.get('headline') or '') and
          ('현재 수집본(%s건)' % (r3.get('total'),)) in (r3.get('headline') or ''),
          'UNIT 체험단 키워드 0건 · "현재 수집본(N건) 중 OO 0건" 문구', r3.get('headline') or '')
    check('디젤' not in json.dumps(r3, ensure_ascii=False), 'UNIT 체험단 키워드 0건 · 보고서에 엉뚱한 상품 없음')
    check((r3.get('liveAll') or 0) > 0, 'UNIT 체험단 키워드 0건 · 키워드 빼고 마감 전 몇 건인지 밝힘', str(r3.get('liveAll')))
    r4 = d.get('r4') or {}
    b4 = ' '.join(sum([(x.get('bullets') or []) for x in (r4.get('sections') or [])], []))
    check(not (r4.get('picks') or []) and (r4.get('keywordLive') or 0) == 1,
          'UNIT 체험단 키워드 · 필수 키워드(캠핑)만 있는 캠페인도 찾아냄', str(r4.get('keywordLive')))
    check("키워드 '캠핑'만 보면 마감 전 1건이 있지만" in b4 and '방문형' in b4,
          'UNIT 체험단 키워드 0건 · 유형 조건에서 빠졌다고 설명', b4[:70])


def unit_book_research():
    """📚 '주식 관련 서적 인기순으로 5개 골라줘' — 소재 5개×블로그 3개가 아니라 책 5권(알라딘 판매지수순).

    · AI 의도가 topic_blog 로 잘못 읽혀도(스텁이 그렇게 답한다) 규칙이 이겨서 도서로 간다.
    · 책 제목·저자·출판사·정가는 알라딘 응답 실측만, 순서는 세일즈포인트(판매지수) 내림차순.
    """
    d = _run_unit_case('books')
    if not d:
        return
    check(d.get('ok') is True, 'UNIT 도서 · 요청 성공', 'kind=%s' % d.get('kind'))
    check(d.get('kind') == '도서 리스트' and d.get('cat') == 'book' and d.get('catLabel') == '📚 도서',
          'UNIT 도서 · 산출물 kind/cat = 도서(📚)', json.dumps({k: d.get(k) for k in ('kind', 'cat', 'catLabel')}, ensure_ascii=False))
    check(d.get('bookCount') == 5, 'UNIT 도서 · 지시한 5권', '%s권' % d.get('bookCount'))
    check(d.get('hasTopicSection') is False and d.get('topicCalls') == 0,
          'UNIT 도서 · ★소재(N개)×블로그 섹션 없음(블로그 소재로 새지 않음)',
          'topicCalls=%s' % d.get('topicCalls'))
    order = d.get('order') or []
    check(len(order) == 5 and all(order[i] >= order[i + 1] for i in range(len(order) - 1)) and order[0] == 57361,
          'UNIT 도서 · 판매지수 내림차순(=인기순)', ','.join(str(x) for x in order))
    check('진보를 위한 주식투자' in (d.get('firstTitle') or ''), 'UNIT 도서 · 1위는 판매지수 최고 책', d.get('firstTitle') or '')
    check(all(d.get('authors') or []) and all(a and a != '저자 미상' for a in d['authors']),
          'UNIT 도서 · 저자 실측', ' / '.join((d.get('authors') or [])[:3]))
    heads = ' '.join(d.get('headings') or [])
    check('알라딘' in heads and '한 줄 요약' in heads and '확인 범위' in heads,
          'UNIT 도서 · 섹션(도서 목록 · 한 줄 요약 · 확인 범위)', heads[:70])
    check((d.get('summaryLines') or 0) >= 5, 'UNIT 도서 · 책마다 한 줄 요약', str(d.get('summaryLines')))
    check(d.get('summaryCalls') == 1, 'UNIT 도서 · 요약 Gemini 1회(책 목록만 근거)', str(d.get('summaryCalls')))
    check(d.get('intentCalls') == 1 and d.get('bookIntent') == 'rule',
          'UNIT 도서 · ★AI가 topic_blog 로 오분류해도 규칙이 도서로 보낸다', 'bookIntent=%s' % d.get('bookIntent'))
    # 분류기 자체 — 지시문 3형태
    check((d.get('aiIntentRule') or {}).get('n') == 5 and (d.get('aiIntentRule') or {}).get('q') == '주식',
          'UNIT 도서 · "서적 인기순 5개" → n=5, 검색어 주식', json.dumps(d.get('aiIntentRule'), ensure_ascii=False))
    check((d.get('aiIntentBad') or {}).get('by') == 'rule', 'UNIT 도서 · AI 오분류(topic_blog) 무시',
          json.dumps(d.get('aiIntentBad'), ensure_ascii=False))
    check((d.get('aiIntentBooks') or {}).get('by') == 'gemini' and (d.get('aiIntentBooks') or {}).get('n') == 5,
          'UNIT 도서 · AI가 books 로 읽으면 그 값을 우선', json.dumps(d.get('aiIntentBooks'), ensure_ascii=False))
    check(d.get('topicPlanBlocked') is None, 'UNIT 도서 · topicBlogPlan 이 책 요청을 막음', str(d.get('topicPlanBlocked')))
    check(d.get('bookQ') == '주식', 'UNIT 도서 · 검색어에 지시어·개수가 안 섞임', str(d.get('bookQ')))
    check((d.get('elapsedMs') or 0) < 22000, 'UNIT 도서 · 22초 안전 상한 안에서 끝남', '%sms' % d.get('elapsedMs'))
    check((d.get('budget') or 0) <= 22000, 'UNIT 도서 · RESEARCH_SAFE_MS ≤ 22초', str(d.get('budget')))


def unit_secretary_weekly():
    """🗓️ 비서 반복 일정 + 실쓰기 — '매주 목요일 … 넣어줘' 미리보기(0건) → 실쓰기 8건 → 재시도 중복 → AI 의도 폴백."""
    d = _run_unit_case('secretary')
    if not d:
        return
    dry = d.get('dry') or {}
    check(dry.get('ok') and dry.get('dry') and dry.get('repeatWeekly') and dry.get('weekday') == 4,
          'UNIT 비서 · 매주 목요일 반복 인식(weekday=4)', json.dumps(dry, ensure_ascii=False)[:90])
    check(dry.get('count') == 8, 'UNIT 비서 · 미리보기 8주치 안내', '%s회' % dry.get('count'))
    check('매주 목요일 (총 8회' in (dry.get('message') or ''), 'UNIT 비서 · 안내 문구 형식', (dry.get('message') or '')[:60])
    check(dry.get('needsConfirm') is True, 'UNIT 비서 · 미리보기에 확인 요청 플래그')
    check(d.get('dryPuts') == 0, 'UNIT 비서 · 미리보기는 0건 쓰기(dry)', 'puts=%s' % d.get('dryPuts'))
    real = d.get('real') or {}
    ev = d.get('evAfter') or []
    check(real.get('ok') and real.get('inserted') == 8 and len(ev) == 8,
          'UNIT 비서 · 실쓰기 8건(업무 대시보드 doc.ev)', 'ids=%s nid=%s' % ((real.get('ids') or [])[:2], d.get('docNid')))
    dates = [e.get('date') for e in ev]
    check(len(set(dates)) == 8 and all(dates[i + 1] > dates[i] for i in range(7)),
          'UNIT 비서 · 8주 연속 날짜(중복 없이 오름차순)', ','.join(dates[:3]) + '…')
    check(all((e.get('src') or '') == 'fox-company' for e in ev), 'UNIT 비서 · 모든 건 src=fox-company')
    again = d.get('again') or {}
    check(again.get('dup') is True and again.get('ok'), 'UNIT 비서 · 재시도는 8회 모두 중복(dup)', (again.get('message') or '')[:44])
    parse = d.get('parse') or {}
    check(parse.get('date') == d.get('expectFirst') and parse.get('weekday') == 4,
          'UNIT 비서 · 목욜 축약·가장 가까운 목요일', json.dumps(parse, ensure_ascii=False))
    check(parse.get('time') == '02:00', 'UNIT 비서 · 오전/오후 없는 2시는 02:00(규칙 유지)', str(parse.get('time')))
    ai_ok = d.get('aiOk') or {}
    check(ai_ok.get('ok') and (ai_ok.get('intent') or {}).get('repeatWeekly') is True and (ai_ok.get('intent') or {}).get('weekday') == 4,
          'UNIT AI 의도 · 비서 repeatWeekly·weekday 구조화', json.dumps(ai_ok.get('intent') or {}, ensure_ascii=False)[:90])
    wa = d.get('withAi') or {}
    check(wa.get('time') == '14:00' and wa.get('repeatWeekly') is True,
          'UNIT AI 의도 · AI 값이 규칙 파싱보다 우선(2시→14:00)', str(wa.get('time')))
    check(not (d.get('aiFail') or {}).get('ok'), 'UNIT AI 의도 · 실패 시 규칙 폴백 경로 열림', str((d.get('aiFail') or {}).get('reason')))
    check((d.get('planAi') or {}).get('by') == 'gemini' and (d.get('planAi') or {}).get('n') == 3,
          'UNIT AI 의도 · 리서치 topic_blog 우선 적용', json.dumps(d.get('planAi')))
    check((d.get('newsAi') or {}).get('by') == 'gemini' and (d.get('newsAi') or {}).get('q') == '경제 재테크',
          'UNIT AI 의도 · 기사 목록 키워드 구조화', json.dumps(d.get('newsAi'), ensure_ascii=False))
    ri = d.get('riAi') or {}
    check(ri.get('wantN') == 8 and ri.get('type') == '배송형' and ri.get('faceFree') is True,
          'UNIT 체험단 · 구어체(8개만·얼굴 안나오는) 규칙 파싱', json.dumps(ri, ensure_ascii=False))


def unit_apply_pending():
    """⏳ 예전 대기 산출물 → request 에서 8주치 14:00~16:00 값으로 대시보드+캘린더 실제 등록 · 재클릭 중복 금지."""
    d = _run_unit_case('apply')
    if not d:
        return
    dr = d.get('derived') or {}
    check(dr.get('title') == '중점과제 보고 회의' and dr.get('date') == '2026-12-10',
          'UNIT 등록 값 되살리기 · 제목·첫 날짜', '%s / %s' % (dr.get('title'), dr.get('date')))
    check(dr.get('time') == '14:00' and dr.get('time2') == '16:00', 'UNIT 등록 값 되살리기 · 14:00~16:00',
          '%s~%s' % (dr.get('time'), dr.get('time2')))
    dates = dr.get('dates') or []
    check(len(dates) == 8 and dates[0] == '2026-12-10' and dates[-1] == '2027-01-28',
          'UNIT 등록 값 되살리기 · 매주 목요일 8회(12/10~1/28)', ','.join(dates[:2] + dates[-1:]))
    check('회의내용은' in (dr.get('memo') or ''), 'UNIT 등록 값 되살리기 · 메모 유지', (dr.get('memo') or '')[:30])
    vb = d.get('viewBefore') or {}
    check(vb.get('canApply') is True and vb.get('hasPayload') is True,
          'UNIT 산출물 목록 · 예전 approved 산출물도 canApply=true(버튼 노출)')
    check(d.get('noPayloadArt') is None, 'UNIT 일반 산출물(블로그)은 등록 대기 아님')
    pl = d.get('payloadOf') or {}
    check(pl.get('time2') == '16:00' and pl.get('count') == 8 and (pl.get('aiIntent') or {}).get('action') == 'add_event',
          'UNIT 신규 dry → pendingPayload(time2·8회·aiIntent)', json.dumps({k: pl.get(k) for k in ('time2', 'count')}, ensure_ascii=False))
    r1 = d.get('r1') or {}
    check(r1.get('ok') and r1.get('applied'), 'UNIT apply_pending · 실제 등록 성공', (r1.get('message') or '')[:50])
    ev = d.get('ev') or []
    check(len(ev) == 8 and all(e.get('time') == '14:00' and e.get('time2') == '16:00' for e in ev),
          'UNIT 대시보드 8건 · 14:00~16:00', '%d건' % len(ev))
    check(ev and ev[0].get('date') == '2026-12-10' and ev[-1].get('date') == '2027-01-28' and all(e.get('src') == 'fox-company' for e in ev),
          'UNIT 대시보드 8주 연속 · src=fox-company', '%s ~ %s' % (ev[0].get('date') if ev else '', ev[-1].get('date') if ev else ''))
    check(ev and '회의내용은' in (ev[0].get('memo') or ''), 'UNIT 대시보드 일정에 메모 저장')
    a1 = d.get('art1') or {}
    check(a1.get('status') == 'applied' and a1.get('kind') == '일정 등록 완료' and a1.get('appliedAt') is True,
          'UNIT 산출물 상태 → applied · 일정 등록 완료', json.dumps({k: a1.get(k) for k in ('status', 'kind')}, ensure_ascii=False))
    check(len(a1.get('dates') or []) == 8, 'UNIT 산출물 pendingPayload 날짜 8개 유지', str(len(a1.get('dates') or [])))
    g = r1.get('google') or {}
    check(g.get('ok') and g.get('added') == 8 and g.get('total') == 8, 'UNIT 구글 캘린더 8건 전달',
          '%s/%s' % (g.get('added'), g.get('total')))
    bb = d.get('bridgeBodies') or []
    check(len(bb) == 8 and bb[0].get('start') == '2026-12-10T14:00:00+09:00' and bb[0].get('end') == '2026-12-10T16:00:00+09:00',
          'UNIT 캘린더 종료시간 16:00(1시간으로 깎이지 않음)', str(bb[0] if bb else ''))
    r2 = d.get('r2') or {}
    check(r2.get('ok') and r2.get('already'), 'UNIT 같은 버튼 재클릭 → already(중복 등록 금지)', (r2.get('message') or '')[:40])
    check(d.get('evAfter') == 8, 'UNIT 재클릭 뒤에도 일정 8건 그대로', str(d.get('evAfter')))
    r3 = d.get('r3') or {}
    check(not r3.get('ok') and r3.get('error') == 'no_payload',
          'UNIT 등록 값 없는 산출물은 정직하게 거절(no_payload)', str(r3.get('error')))


def unit_step2():
    """2단계 5기능 — 기억 메모 파서 · 메모 병합 · 합동 회의 선택/폴백 · 결재함 항목 · 루틴 프리셋"""
    node = find_node()
    js = r'''
const m = require(LIB);
const memCases = [
  '앞으로 배송형·얼굴미노출 위주로만 기억해',
  '앞으로 배송형 위주로만 기억해 두고 5개 찾아줘',
  '매주 목요일 주간회의 넣어줘',
  '기억나? 어제 그거',
  '이제부터 블로그 글은 부드러운 권고형으로 써줘 명심해',
].map((t) => m.memoryInstruction(t));
const memoLegacy = m.memoDocOf({ rules: { content: '표 위주로 3줄만' } });
const memoMerged = m.memoDocOf({ memo: { content: [{ id: 'x', text: '부드러운 권고형', src: 'user' }] }, rules: { content: '옛 지침' } });
const presets = m.routinePresets();
const meetDepts = m.meetingDepts('체험단 수익화 블로그 전략');
const meetAuto = m.meetingDepts('그냥 좋은 하루');
const meetOne = m.meetingDepts('증시');
const fb = m.meetingFallback('수익 늘리기', ['content', 'monetize'], {});
const normBad = m.normMeeting({ opinions: [{ dept: 'nope', line: 'a' }, { dept: 'content', line: 'b' }], plan: { title: 't', summary: 's', steps: [] } }, 't', ['content', 'monetize'], fb);
const normGood = m.normMeeting({ opinions: [{ dept: 'content', line: '콘텐츠 의견' }, { dept: 'monetize', line: '수익화 의견' }], plan: { title: '합의', summary: '요약', steps: ['1단계', '2단계'], owner: '콘텐츠' } }, 't', ['content', 'monetize'], fb);
const inbox = m.inboxItemsFrom({
  today: '2026-12-05',
  arts: [{ id: 'a1', dept: 'content', title: '블로그 초안', status: 'pending', catLabel: '✍️ 콘텐츠', at: '2026-12-05T00:10:00Z' },
         { id: 'a2', dept: 'research', title: '이미 승인됨', status: 'approved', at: '2026-12-05T00:10:00Z' }],
  revu: { items: [{ id: 'c1', title: '테스트 캠페인', platformName: '레뷰', type: '방문형', deadline: '2026-12-07', dday: 'D-2', offer: '제공', applyUrl: 'https://x/y' },
                  { id: 'c2', title: '먼 캠페인', platformName: '레뷰', type: '배송형', deadline: '2026-12-30', dday: 'D-25', offer: '제공' }] },
  alerts: { wl: ['삼성전자'], isToday: true, date: '2026-12-05' },
  tabs: { themes: [{ name: '시스템반도체', avgPct: 5.6 }] },
  work: { doc: { ev: [{ id: 1, date: '2026-12-05', time: '23:00', title: '주간회의' }], td: [{ id: 2, t: '보고서 제출', due: '2026-12-06' }] }, updatedAt: 'x' },
  dec: { 'art:a2': { act: 'pass', at: '2026-12-05T00:00:00Z' } },
});
const inboxNoDup = m.inboxItemsFrom({ today: '2026-12-05', dec: { 'review:c1': { act: 'go', at: 'x' } },
  revu: { items: [{ id: 'c1', title: '테스트', platformName: '레뷰', type: '방문형', deadline: '2026-12-07', dday: 'D-2' }] } });
console.log(JSON.stringify({ memCases, memoLegacy, memoMerged, presets, meetDepts, meetAuto, meetOne, fb, normBad, normGood, inbox, inboxNoDup }));
'''.replace('LIB', json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=90)
    except Exception as e:  # noqa
        bad('UNIT 2단계 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT 2단계 실행', (out.stderr or '')[-400:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])

    mc = d.get('memCases') or []
    check(len(mc) >= 5, 'UNIT 기억 메모 · 케이스 5개 실행', str(len(mc)))
    check((mc[0] or {}).get('line') == '배송형·얼굴미노출 위주로만' and not (mc[0] or {}).get('rest'),
          'UNIT 기억 메모 · "앞으로 ~ 기억해" → 규칙 문장만', json.dumps(mc[0], ensure_ascii=False))
    check((mc[1] or {}).get('rest') == '5개 찾아줘', 'UNIT 기억 메모 · 기억+일 같이 → 남은 일 유지', json.dumps(mc[1], ensure_ascii=False))
    check(mc[2] is None, 'UNIT 기억 메모 · 일반 지시는 메모 아님(주간회의)')
    check(mc[3] is None, 'UNIT 기억 메모 · "기억나?" 같은 잡담은 걸러냄')
    check((mc[4] or {}).get('line', '').startswith('블로그 글은 부드러운 권고형'), 'UNIT 기억 메모 · 명심해 문장', json.dumps(mc[4], ensure_ascii=False))

    lg = (d.get('memoLegacy') or {}).get('content') or []
    check(len(lg) == 1 and lg[0].get('src') == 'rule' and lg[0].get('text') == '표 위주로 3줄만',
          'UNIT 기억 메모 · 옛 1문장 지침을 rule 메모로 승격', json.dumps(lg, ensure_ascii=False)[:120])
    mg = (d.get('memoMerged') or {}).get('content') or []
    check(len(mg) == 2 and any(x.get('text') == '부드러운 권고형' for x in mg) and any(x.get('text') == '옛 지침' for x in mg),
          'UNIT 기억 메모 · 새 메모 + 옛 지침 함께 보존', json.dumps([x.get('text') for x in mg], ensure_ascii=False))

    pr = d.get('presets') or []
    check(len(pr) == 3, 'UNIT 연쇄 루틴 · 프리셋 3개', str(len(pr)))
    check(all(2 <= len(p.get('steps') or []) <= 3 for p in pr), 'UNIT 연쇄 루틴 · 각 2~3단계',
          ' / '.join('%s=%d' % (p.get('name', '')[:8], len(p.get('steps') or [])) for p in pr))
    check(any((p.get('steps') or [{}])[0].get('dept') == 'research' and any(s.get('carry') for s in p.get('steps') or [])
              for p in pr if p.get('id') == 'preset-hot'),
          'UNIT 연쇄 루틴 · 핫템 리서치→콘텐츠(↳ carry)')

    md = d.get('meetDepts') or []
    check(len(md) == 3 and 'content' in md and 'review' in md, 'UNIT 합동 회의 · 주제로 3부서 선택', ','.join(md))
    check(len(d.get('meetAuto') or []) >= 2, 'UNIT 합동 회의 · 주제가 안 걸려도 최소 2부서', ','.join(d.get('meetAuto') or []))
    check(len(d.get('meetOne') or []) >= 2, 'UNIT 합동 회의 · 1부서만 걸리면 2부서로 보충', ','.join(d.get('meetOne') or []))
    fb = d.get('fb') or {}
    check(len(fb.get('opinions') or []) == 2 and len((fb.get('plan') or {}).get('steps') or []) == 2,
          'UNIT 합동 회의 · 실측 폴백(부서별 1줄 + 2단계)', json.dumps(fb, ensure_ascii=False)[:120])
    check((fb.get('plan') or {}).get('owner') == '콘텐츠', 'UNIT 합동 회의 · 폴백 담당자', str((fb.get('plan') or {}).get('owner')))
    nb = d.get('normBad') or {}
    check(len(nb.get('opinions') or []) == 2 and len(((nb.get('plan') or {}).get('steps')) or []) == 2,
          'UNIT 합동 회의 · 엉뚱한 부서·빈 단계는 폴백으로', json.dumps(nb, ensure_ascii=False)[:120])
    ng = d.get('normGood') or {}
    check((ng.get('plan') or {}).get('title') == '합의' and len((ng.get('opinions') or [])) == 2,
          'UNIT 합동 회의 · 정상 응답은 그대로', json.dumps((ng.get('plan') or {}), ensure_ascii=False)[:100])

    ib = d.get('inbox') or []
    kinds = [x.get('kind') for x in ib]
    check('review' in kinds and 'artifact' in kinds and 'secretary' in kinds and 'econ' in kinds,
          'UNIT 결재함 · 네 팀 항목 모두 등장', ','.join(kinds))
    check(kinds[0] == 'review', 'UNIT 결재함 · 마감 임박 체험단이 맨 위', ','.join(kinds))
    check(all(x.get('id') for x in ib), 'UNIT 결재함 · 항목마다 id(결정 기록 키)')
    check(not any(x.get('ref') == 'a2' for x in ib), 'UNIT 결재함 · 이미 결정된 산출물은 제외(pass)')
    check(any(x.get('ref') == 'c1' and x.get('url') == 'https://x/y' for x in ib), 'UNIT 결재함 · 체험단 신청 URL 유지')
    check(not any(x.get('ref') == 'c2' for x in ib), 'UNIT 결재함 · D-25 처럼 먼 캠페인은 아침 결재함 아님')
    check(not d.get('inboxNoDup'), 'UNIT 결재함 · 오늘 결정한 건은 다시 안 뜸', str(len(d.get('inboxNoDup') or [])))


def unit_step2_memo_live_shape():
    """메모 저장 응답 모양 — 프론트가 그대로 그릴 수 있는지(텍스트·id·src)."""
    node = find_node()
    js = ("const m=require(%s);const d=m.memoDocOf({memo:{content:[{id:'a',text:'한 줄',src:'user'}]}});"
          "console.log(JSON.stringify({rules:m.memoRulesOf(d)}));"
          % json.dumps(os.path.join(ROOT, 'lib', 'fox-company-v3.js')))
    try:
        out = subprocess.run([node, '-e', js], capture_output=True, text=True, timeout=60)
    except Exception as e:  # noqa
        bad('UNIT 메모 응답 모양 실행', str(e))
        return
    if out.returncode != 0:
        bad('UNIT 메모 응답 모양 실행', (out.stderr or '')[-300:])
        return
    d = json.loads(out.stdout.strip().splitlines()[-1])
    r = (d.get('rules') or {}).get('content') or ''
    check(r.strip() == '- 한 줄', 'UNIT 기억 메모 · 프롬프트 문장은 "- 줄" 목록', r)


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
        self.last_task = ''         # 마지막 write 의 task
        self.last_dept = ''
        self.last_q = ''
        self.write_count = 0
        self.idea_log = []          # content-ai 호출 기록(news/blog/shop/news-rss)
        self.fail_news = False      # 기사 후보를 Gemini 실패로 응답해 RSS 폴백을 본다
        self.directives = []        # 🔎 후보 클릭으로 실제 실행된 지시문(task · q)
        self.last_filters = None    # 🛍️ 체험단 구조화 filters(body.filters)
        self.last_candidates = None   # ☑ 후보 다중 선택(body.candidates)
        self.last_selected = None     # 🎯 선택 항목(selectedItem)
        # 2단계(2026-12-05) — 기억 메모 · 결재함 · 합동 회의 · 연쇄 루틴
        self.memo = {}
        self.inbox_items = [dict(x) for x in INBOX_ITEMS]
        self.inbox_acts = []
        self.last_meeting = None
        self.routines_saved = []
        self.last_context = ''
        self.write_bodies = []
        # ⏳ 일정 등록 대기(pendingPayload) — 산출물 탭·결재함·말풍선 검사용
        self.artifacts_items = []
        self.apply_calls = []

    def handler(self, route):
        try:
            raw = route.request.post_data or '{}'
            body = json.loads(raw)
        except Exception:
            body = {}
        action = body.get('action') or ''
        self.log.append(action)
        if action == 'memo':
            rules = {k: '\n'.join('- ' + x['text'] for x in v) for k, v in self.memo.items() if v}
            self._json(route, {'ok': True, 'action': 'memo', 'memo': self.memo, 'rules': rules})
            return
        if action == 'memo_add':
            dept = body.get('dept') or ''
            txt = (body.get('text') or '').strip()
            self.memo.setdefault(dept, [])
            added = not any(x['text'] == txt for x in self.memo[dept])
            if added:
                self.memo[dept].insert(0, {'id': 'm%d' % (len(self.memo[dept]) + 1), 'text': txt, 'src': 'user', 'at': '2026-12-05T00:00:00Z'})
            self._json(route, {'ok': True, 'action': 'memo_add', 'dept': dept, 'memo': self.memo[dept], 'added': added,
                               'message': ('🧠 기억해 뒀습니다 — ' if added else '이미 기억하고 있습니다 — ') + txt})
            return
        if action == 'memo_del':
            dept = body.get('dept') or ''
            self.memo[dept] = [x for x in self.memo.get(dept, []) if x['id'] != body.get('id')]
            self._json(route, {'ok': True, 'action': 'memo_del', 'dept': dept, 'memo': self.memo[dept], 'message': '메모를 지웠습니다.'})
            return
        if action == 'apply_pending':
            self.apply_calls.append(body.get('id'))
            hid = body.get('id')
            for it in self.artifacts_items:
                if it.get('id') == hid:
                    it['status'] = 'applied'
                    it['kind'] = '일정 등록 완료'
                    it['appliedAt'] = '2026-12-05T00:00:00Z'
                    it['canApply'] = False
            self._json(route, {'ok': True, 'action': 'apply_pending', 'applied': True,
                               'artifact': {'id': hid, 'title': '중점과제 보고 회의', 'status': 'applied'},
                               'inserted': {'ok': True, 'kind': 'event', 'inserted': 8, 'count': 8,
                                            'message': '매주 목요일 8회를 업무 대시보드에 넣었습니다(2026-12-10 ~ 2027-01-28)',
                                            'items': [{'id': 400 + i, 'date': '2026-12-%02d' % (9 + i), 'time': '14:00', 'time2': '16:00', 'title': '중점과제 보고 회의'} for i in range(1, 9)]},
                               'google': {'ok': True, 'added': 8, 'total': 8},
                               'message': '매주 목요일 8회를 업무 대시보드에 넣었습니다(2026-12-10 ~ 2027-01-28) · 📆 구글 캘린더 8건'})
            return
        if action == 'inbox':
            self._json(route, {'ok': True, 'action': 'inbox', 'items': self.inbox_items, 'count': len(self.inbox_items),
                               'asOf': '12/05(금) 07:40', 'sources': ['체험단 수집', '산출물함'], 'errors': []})
            return
        if action == 'inbox_act':
            self.inbox_acts.append({'id': body.get('id'), 'act': body.get('act'), 'item': body.get('item')})
            self.inbox_items = [x for x in self.inbox_items if x.get('id') != body.get('id')]
            it = body.get('item') or {}
            msg = '체험단 진행으로 기록했습니다.' if it.get('kind') == 'review' else (
                '결재 승인 — ' + str(it.get('title') or '')[:40] if it.get('kind') == 'artifact' else '기록했습니다.')
            # ⏳ 등록 대기 산출물은 서버처럼 실제 쓰기(apply_pending)로 동작 — 진행=등록
            if it.get('kind') == 'artifact':
                hid = it.get('ref')
                hit = [x for x in self.artifacts_items if x.get('id') == hid]
                if hit and hit[0].get('canApply'):
                    self.apply_calls.append(hid)
                    hit[0]['status'] = 'applied'
                    hit[0]['kind'] = '일정 등록 완료'
                    hit[0]['appliedAt'] = '2026-12-05T00:00:00Z'
                    hit[0]['canApply'] = False
                    msg = '매주 목요일 8회를 업무 대시보드에 넣었습니다(2026-12-10 ~ 2027-01-28) · 📆 구글 캘린더 8건'
            self._json(route, {'ok': True, 'action': 'inbox_act', 'id': body.get('id'), 'act': body.get('act'),
                               'message': msg, 'url': it.get('url') or ''})
            return
        if action == 'meeting':
            self.last_meeting = body
            keys = body.get('depts') or ['content', 'review', 'monetize']
            names = {'content': '콘텐츠·스튜디오팀', 'review': '체험단·리뷰팀', 'monetize': '수익화 PRO팀', 'economy': '경제·증시팀'}
            icons = {'content': '✍️', 'review': '🛍️', 'monetize': '💰', 'economy': '📈'}
            shorts = {'content': '콘텐츠', 'review': '체험단', 'monetize': '수익화', 'economy': '증시'}
            ops = [{'dept': k, 'name': names.get(k, k), 'icon': icons.get(k, '•'), 'line': '%s 의견 — 실측 기준 한 줄' % shorts.get(k, k)} for k in keys]
            plan = {'title': '🤝 ' + str(body.get('topic') or '') + ' — 합의 실행안', 'summary': '세 부서가 같은 주제로 모였습니다.',
                    'steps': ['1) 콘텐츠가 소재 1개를 정한다', '2) 체험단이 그 소재로 캠페인을 찾는다', '3) 수익화가 순서를 정한다'],
                    'owner': '콘텐츠', 'firstAction': '1) 콘텐츠가 소재 1개를 정한다', 'caution': ''}
            self._json(route, {'ok': True, 'action': 'meeting', 'topic': body.get('topic'),
                               'depts': [{'key': k, 'name': names.get(k, k), 'short': shorts.get(k, k), 'icon': icons.get(k, k)} for k in keys],
                               'opinions': ops, 'plan': plan, 'aiOk': True, 'model': 'stub',
                               'text': '회의록 본문', 'artifact': {'id': 'm1', 'title': plan['title'], 'status': 'pending', 'cat': 'meeting', 'catLabel': '🤝 합의안'},
                               'generatedAtKst': '12/05(금) 07:41', 'elapsedMs': 900})
            return
        if action == 'routine':
            if body.get('save'):
                one = {'id': body.get('id') or 'r1', 'name': body.get('name') or '내 연쇄 루틴', 'steps': body.get('steps') or [], 'preset': False}
                self.routines_saved = [x for x in self.routines_saved if x.get('id') != one['id']] + [one]
                self._json(route, {'ok': True, 'action': 'routine_save', 'routine': one, 'routines': self.routines_saved,
                                   'presets': PRESETS, 'list': self.routines_saved + PRESETS})
                return
            if body.get('del'):
                self.routines_saved = [x for x in self.routines_saved if x.get('id') != body.get('del')]
                self._json(route, {'ok': True, 'action': 'routine_del', 'routines': self.routines_saved, 'presets': PRESETS, 'list': self.routines_saved + PRESETS})
                return
            self._json(route, {'ok': True, 'action': 'routine', 'routine': PRESETS[0], 'routines': self.routines_saved,
                               'presets': PRESETS, 'list': self.routines_saved + PRESETS, 'defaults': PRESETS[1]})
            return
        if action == 'write':
            self.last_context = body.get('context') or ''
            self.write_bodies.append(body)
            if '기억해' in (body.get('task') or '') and not body.get('confirmAction'):
                dept = body.get('dept') or 'secretary'
                line = '배송형·얼굴미노출 위주로만'
                self.memo.setdefault(dept, [])
                if not any(x['text'] == line for x in self.memo[dept]):
                    self.memo[dept].insert(0, {'id': 'mm1', 'text': line, 'src': 'user', 'at': '2026-12-05T00:00:00Z'})
                self._json(route, {'ok': True, 'action': 'company_memo', 'dept': dept, 'memoSaved': True,
                                   'memo': self.memo[dept], 'message': '🧠 기억해 뒀습니다 — ' + line})
                return
        if action == 'write':
            self.write_count += 1
            self.last_task = body.get('task') or ''
            self.last_dept = body.get('dept') or ''
            self.last_q = body.get('q') or ''
            self.last_filters = body.get('filters')
            self.last_candidates = body.get('candidates')
            self.last_selected = body.get('selectedItem')
            if self.fail_write:
                route.abort('failed')
                return
            head = self.writes.pop(0) if self.writes else NEW_HEAD
            rep = make_report(body.get('dept') or 'content', head)
            if body.get('dept') == 'secretary':
                if body.get('confirmAction'):
                    rep['inserted'] = {'ok': True, 'kind': 'event', 'count': 8, 'message': '매주 목요일 8회를 업무 대시보드에 넣었습니다(2026-12-10 ~ 2027-01-28)',
                                       'item': {'id': 401, 'date': '2026-12-10', 'time': '10:00', 'title': '주간회의'},
                                       'items': [{'id': 400 + i, 'date': '2026-12-%02d' % (9 + i), 'time': '10:00', 'title': '주간회의'} for i in range(1, 9)],
                                       'repeatWeekly': True, 'weekday': 4, 'dates': ['2026-12-10', '2027-01-28']}
                elif '매주' in (body.get('task') or ''):
                    rep['inserted'] = {'ok': True, 'dry': True, 'needsConfirm': True, 'kind': 'event', 'repeatWeekly': True, 'weekday': 4, 'count': 8,
                                       'dates': ['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28'],
                                       'dupDates': [], 'title': '주간회의', 'time': '10:00',
                                       'artifactId': 'test-artifact',
                                       'item': {'date': '2026-12-10', 'time': '10:00', 'title': '주간회의'},
                                       'message': '확인 대기 — 매주 목요일 (총 8회, 첫 날짜 2026-12-10 ~ 2027-01-28) 10:00 주간회의'}
            if body.get('dept') == 'research' and ('서적' in (body.get('task') or '') or '도서' in (body.get('task') or '')):
                rep['books'] = [
                    {'n': 1, 'title': '진보를 위한 주식투자', 'authors': '이광수', 'publisher': '21세기북스', 'price': 19800, 'salesPoint': 57361, 'page': 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=379685661'},
                    {'n': 2, 'title': '주식투자 무작정 따라하기', 'authors': '윤재수', 'publisher': '길벗', 'price': 22500, 'salesPoint': 19215, 'page': 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=384735645'},
                    {'n': 3, 'title': '주식 투자의 기쁨', 'authors': '후지모토 시게루', 'publisher': '다산북스', 'price': 17820, 'salesPoint': 18561, 'page': 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=369563884'},
                    {'n': 4, 'title': '주식투자를 잘한다는 것', 'authors': '육과장', 'publisher': '노티스', 'price': 19800, 'salesPoint': 17027, 'page': 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=391172295'},
                    {'n': 5, 'title': '최고의 주식 최적의 타이밍', 'authors': '윌리엄 J. 오닐', 'publisher': '굿모닝북스', 'price': 17820, 'salesPoint': 15630, 'page': 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=17788668'},
                ]
                rep['toolsUsed'] = ['search_aladin_books']
                rep['route'] = 'tool-calling'
            if body.get('dept') == 'review':
                rep['picks'] = [{'title': '테스트 캠페인 A', 'platform': '레뷰', 'deadline': '2026-12-10', 'dday': 'D-6',
                                 'applyLine': '얼굴은 사진에 담지 않고, 직접 써 본 점만 솔직하게 쓰겠습니다.',
                                 'url': 'https://example.com/c/1', 'offer': '제품 제공'}]
            payload = json.dumps(rep, ensure_ascii=False)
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
            'artifacts': {'items': self.artifacts_items, 'pending': len([x for x in self.artifacts_items if x.get('status') == 'pending' or x.get('canApply')])},
            'rules': {'rules': {}},
            'schedule': {'schedule': {}, 'saju': None},
            'health': {},
        }
        payload = dict(table.get(action, {}))
        payload.update({'ok': True, 'action': action})
        route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps(payload, ensure_ascii=False))

    def content_ai(self, route):
        """🔎 후보 탐색(/api/content-ai) 목.— 실서버 모양(topic_search · shopping-search · news-rss) 그대로."""
        req = route.request
        url = req.url or ''
        if req.method == 'GET' or 'action=news-rss' in url:
            self.idea_log.append('news-rss')
            self._json(route, CAND_RSS)
            return
        try:
            body = json.loads(req.post_data or '{}')
        except Exception:
            body = {}
        act = body.get('action') or ''
        if act == 'shopping-search':
            self.idea_log.append('shop')
            self._json(route, CAND_SHOP)
            return
        if act == 'topic_search' and body.get('mode') == 'blog':
            self.idea_log.append('blog')
            self._json(route, CAND_BLOG)
            return
        self.idea_log.append('news')
        self._json(route, CAND_NEWS_FAIL if self.fail_news else CAND_NEWS)

    def _json(self, route, payload):
        route.fulfill(status=200, content_type='application/json; charset=utf-8',
                      body=json.dumps(payload, ensure_ascii=False))

    def release(self):
        if self.held is None:
            return False
        r, self.held = self.held, None
        self.hold_writes = False
        r.fulfill(status=200, content_type='application/json; charset=utf-8', body=self.held_body)
        return True


NEWS_TITLE = '경제 후보 기사 A — 기준금리 인하와 대출금리'
BLOG_TITLE = '아기 치약 고르는 법 B (불소 함량)'
SHOP_NAME = '테스트 아기 치약 C 1000ppm'
RSS_TITLE = '구글뉴스 실측 기사 D — 연말정산 환급'

NEWS_TITLE2 = '경제 후보 기사 E — 환율과 물가'
CAND_NEWS = {
    'ok': True, 'action': 'topic_search', 'mode': 'news', 'source': 'google_news_rss', 'grounded': True,
    'date': '2026-12-04', 'category': 'econ', 'label': '폭스 경제·재테크',
    'items': [{'title': NEWS_TITLE, 'subtitle': '한 줄 각도', 'whyNow': '왜 지금인지 한두 문장',
               'keywords': ['기준금리', '대출금리'], 'points': ['포인트'], 'sourceNo': 1},
              {'title': NEWS_TITLE2, 'subtitle': '두 번째 각도', 'whyNow': '왜 지금인지',
               'keywords': ['환율'], 'points': ['포인트'], 'sourceNo': 2}],
    'news': [{'no': 1, 'title': NEWS_TITLE, 'media': '테스트일보', 'link': 'https://example.com/news-a', 'date': '12/04'},
             {'no': 2, 'title': NEWS_TITLE2, 'media': '테스트일보', 'link': 'https://example.com/news-e', 'date': '12/04'}],
}

TICKER_STOCK = {
    'ok': True, 'generatedAtKst': '09:12:11', 'marketStatus': 'OPEN',
    'indices': [{'key': 'KOSPI', 'name': '코스피', 'price': 5518.27, 'changePct': 3.17, 'value': 19261333000000, 'valueText': '19조 2,613억'},
                {'key': 'KOSDAQ', 'name': '코스닥', 'price': 756.13, 'changePct': -3.27, 'value': 7334248000000, 'valueText': '7조 3,342억'}],
    'fx': {'key': 'USDKRW', 'price': 1321.0, 'changePct': -0.49, 'tradedDate': '2026-12-03'},
    'futures': [], 'macro': {},
}
TICKER_BREADTH = {'ok': True, 'markets': {'KOSPI': {'up': 1755, 'down': 581}, 'KOSDAQ': {'up': 1429, 'down': 265},
                                          'ALL': {'up': 3184, 'down': 846}}}
TICKER_TABS = {'ok': True, 'sessionPhase': '장중', 'generatedAtKst': '09:12:09',
               'futuresKis': {'night': {'price': 868.85, 'changePct': 1.15, 'live': False, 'badge': '12/04 06:00 마감'}},
               'themes': [{'name': '시스템반도체', 'avgPct': 5.6}, {'name': '양자암호/양자컴퓨팅', 'avgPct': 16.57},
                          {'name': '보안주(정보)', 'avgPct': 10.24}]}
CAND_NEWS_FAIL = {'ok': False, 'action': 'topic_search', 'reason': 'all_models_busy',
                  'message': 'Gemini가 지금 답하지 않았습니다 — 테스트용 실패 응답'}
CAND_RSS = {
    'ok': True, 'action': 'news-rss', 'source': 'google_news_rss', 'date': '2026-12-04', 'query': '경제 재테크',
    'items': [{'title': RSS_TITLE, 'media': '테스트일보', 'link': 'https://example.com/rss-d', 'date': '2026-12-03 12:00'}],
}
CAND_BLOG = {
    'ok': True, 'action': 'topic_search', 'mode': 'blog', 'source': 'naver_blog', 'grounded': True,
    'date': '2026-12-04', 'category': 'life', 'label': '폭스 생활정보',
    'items': [{'title': BLOG_TITLE, 'blogName': '테스트블로그', 'meta': '3일 전',
               'whyNow': '블로그 요약문', 'link': 'https://blog.naver.com/t/1'}],
}
CAND_SHOP = {
    'ok': True, 'action': 'shopping-search', 'q': '아기 치약',
    'items': [{'name': SHOP_NAME, 'price': 9900, 'priceText': '9,900원', 'seller': '테스트몰',
               'image': '', 'url': 'https://example.com/p', 'mallCount': 12}],
}

# 2단계(2026-12-05) — 결재함 · 연쇄 루틴 목업
INBOX_ITEMS = [
    {'id': 'review:c1', 'kind': 'review', 'ref': 'c1', 'team': 'review', 'teamName': '체험단·리뷰팀', 'icon': '🛍️',
     'title': '테스트 캠페인 A — 마감 임박', 'meta': '레뷰 · 방문형 · 마감 2026-12-07', 'badge': 'D-2',
     'goLabel': '신청 열기', 'url': 'https://example.com/apply/c1', 'detail': '제품 제공'},
    {'id': 'art:a9', 'kind': 'artifact', 'ref': 'a9', 'team': 'content', 'teamName': '콘텐츠·스튜디오팀', 'icon': '✍️',
     'title': '블로그 초안 — 테스트', 'meta': '✍️ 콘텐츠 · 12/05 07:10', 'badge': '결재', 'goLabel': '승인', 'url': '',
     'detail': '테스트 요약'},
    {'id': 'econ:삼성전자', 'kind': 'econ', 'ref': '삼성전자', 'team': 'economy', 'teamName': '경제·증시팀', 'icon': '📈',
     'title': '삼성전자 — 주의 종목 점검', 'meta': '관심종목 · 오늘 알람', 'badge': '주의', 'goLabel': '지금 점검', 'url': '',
     'detail': '오늘 1위 테마 시스템반도체'},
]
PRESETS = [
    {'id': 'preset-hot', 'name': '핫템 리서치 → 블로그 초안', 'preset': True, 'hint': '리서치 → 콘텐츠',
     'steps': [{'dept': 'research', 'task': '오늘 뜨는 핫템 상품 1개를 골라 가격·후기·경쟁 블로그를 딥서치해 보고서로 정리'},
               {'dept': 'content', 'task': '직전 리서치에서 고른 상품 1개로 네이버 블로그 초안을 써줘', 'carry': True}]},
    {'id': 'preset-morning', 'name': '아침 3분 점검', 'preset': True, 'hint': '비서 → 증시 → 체험단',
     'steps': [{'dept': 'secretary', 'task': '오늘 일정과 마감 임박 할 일 3줄로 정리'},
               {'dept': 'economy', 'task': '지금 시장 사실과 주도 테마 3개'},
               {'dept': 'review', 'task': '이번 주 지원할 체험단 TOP 3와 신청 한마디'}]},
    {'id': 'preset-money', 'name': '수익화 하루 루틴', 'preset': True, 'hint': '수익화 → 콘텐츠 → 체험단',
     'steps': [{'dept': 'monetize', 'task': '이번 주 수익 루틴을 3단계로 짜줘'},
               {'dept': 'content', 'task': '직전 수익 루틴 1단계를 블로그 원고로 써줘', 'carry': True},
               {'dept': 'review', 'task': '배송형 체험단 3건을 추려서 신청 한마디까지'}]},
]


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


def wait_pump(page, fn, timeout=12.0):
    """목(mock) 상태를 기다릴 때 — time.sleep 만 돌리면 Playwright 목 핸들러가 돌지 않는다.
    page 호출로 이벤트를 펌프하면서 본다."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            page.wait_for_timeout(60)
        except Exception:
            time.sleep(0.06)
        if fn():
            return True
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
        page.route('**/api/content-ai*', mock.content_ai)
        page.route('**/api/stock-live*', lambda r: mock._json(r, TICKER_STOCK))
        page.route('**/api/macro-live*', lambda r: mock._json(r, TICKER_BREADTH))
        page.route('**/api/tabs-live*', lambda r: mock._json(r, TICKER_TABS))
        ctx.route('**/content-v2.html*', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8',
                                                             body='<html><body>studio mock</body></html>'))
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
        # ⏳ 실행 즉시 결과 영역이 '새 지시 처리 중'으로 바뀐다(부서 이름 포함)
        rw = text(page, '#reportBox')
        check('새 지시를 처리 중입니다' in rw, 'E2E ★작업 중 결과 영역 = “⏳ ○○팀이 새 지시를 처리 중입니다…”', rw.replace('\n', ' ')[:60])
        check('지시: 그 상품 블로그 3개 정리' in rw, 'E2E 작업 중 카드에 이번 지시문 표시', rw.replace('\n', ' ')[:70])
        check(page.is_visible('#repWorking'), 'E2E 작업 중 카드(#repWorking) 표시')
        page.wait_for_timeout(1200)
        check(OLD_HEAD not in text(page, '#bubbleWin') and text(page, '#bwReply') == WORK_MSG,
              'E2E 작업 중 1.2초 뒤에도 옛 응답 없음')
        page.screenshot(path=shot)
        ok('E2E 스크린샷', shot)

        # ── 3) 응답 도착 → 새 응답으로 교체 ──
        check(mock.release(), 'E2E 응답 도착 처리(held route 해제)')
        got_new = wait_for(lambda: NEW_HEAD in text(page, '#bubbleWin'), 10)
        check(got_new, 'E2E 완료 후 새 응답 표시', text(page, '#bwReply')[:40])
        check(page.get_attribute('#bubbleWin', 'data-state') in ('idle', 'appr', 'done'), 'E2E 완료 상태 복귀',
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
        # ⚠️ 실패 → 옛 결과 대신 실패 카드(원인 + [🔁 다시 시도])
        fb = text(page, '#reportBox')
        check('이번 지시 실패' in fb and '옛 결과를 보여주지 않습니다' in fb,
              'E2E ★실패 시 결과 영역이 실패 카드(옛 결과 없음)', fb.replace('\n', ' ')[:70])
        check('API 연결 실패' in fb, 'E2E 실패 카드에 원인 표시', fb.replace('\n', ' ')[:80])
        check(page.locator('#repRetry').count() == 1, 'E2E 실패 카드 [🔁 다시 시도] 버튼',
              str(page.locator('#repRetry').count()))
        check(page.is_visible('#repFailed'), 'E2E 실패 카드(#repFailed) 표시')
        mock.fail_write = False
        page.click('#repRetry')
        check(wait_for(lambda: NEW_HEAD in text(page, '#reportBox'), 20),
              'E2E [🔁 다시 시도] → 새 결과가 이번 지시 결과에 표시', text(page, '#reportBox').replace('\n', ' ')[:60])
        mock.fail_write = False
        page.click('#btnRefresh')
        healed = wait_for(lambda: text(page, '#cErr') == '0' and '연결됨' in text(page, '#connState'), 12)
        check(healed, 'E2E 실측 갱신 성공 → 부서 오류 상태 해소(오류 0 · 연결됨)', text(page, '#connState'))
        check(page.locator('#pills .dot.bad').count() == 0, 'E2E 부서 배지 오류 점 제거')

        # ── 7) 🔎 후보 탐색 → 클릭 한 번 딥서치 (2026-12-04) ──
        page.set_viewport_size({'width': 1280, 'height': 1000})
        page.click('#tab-ask')
        check(page.is_visible('#ideaPanel'), 'E2E 🔎 후보 패널 — 콘텐츠팀에서 보임')
        page.click('#pills button:has-text("비서")')
        page.wait_for_timeout(200)
        check(page.is_hidden('#ideaPanel'), 'E2E 🔎 후보 패널 — 비서팀에서는 숨김')
        page.click('#pills button:has-text("콘텐츠")')
        page.wait_for_timeout(200)
        check(page.is_visible('#ideaPanel'), 'E2E 🔎 후보 패널 — 콘텐츠팀 복귀 시 보임')
        check(page.is_hidden('#ideaBody'), 'E2E 🔎 후보 패널 기본은 접힘(compact)')
        page.click('#ideaHead')
        check(page.is_visible('#ideaBody'), 'E2E 🔎 후보 패널 펼침(#ideaBody)')
        page.click('#ideaHead')
        check(page.is_hidden('#ideaBody'), 'E2E 🔎 후보 패널 다시 접힘(토글 동작)')
        page.click('#ideaHead')
        check(page.is_visible('#ideaBody'), 'E2E 🔎 후보 패널 재펼침')
        page.fill('#ideaKw', '경제, 재테크')

        # ① 기사 후보 → 카드 → 🔍 바로 딥서치
        page.click('.idea-btns button[data-idea="news"]')
        check(wait_for(lambda: page.locator('.idcard').count() > 0, 12), 'E2E 📰 기사 후보 → 카드 표시', text(page, '#ideaList')[:40])
        check(NEWS_TITLE in text(page, '#ideaList'), 'E2E 기사 카드에 실제 제목 그대로', NEWS_TITLE[:24])
        check('🔍 바로 딥서치' in text(page, '#ideaList'), 'E2E 카드마다 🔍 바로 딥서치 버튼')
        mock.writes = []
        page.locator('.idcard').first.locator('button.deep').first.click()
        check(wait_pump(page, lambda: NEWS_TITLE in (mock.last_task or ''), 12),
              'E2E ★🔍 바로 딥서치 → 리서치팀에 정확한 제목으로 지시', (mock.last_task or '')[:56])
        check(mock.last_dept == 'research', 'E2E 후보 딥서치 대상 부서 = 리서치팀', mock.last_dept)
        check(NEWS_TITLE in (page.input_value('#taskInput') or ''), 'E2E 지시창에 고른 후보 제목이 그대로 들어감')
        check(text(page, '#selName') == '리서치팀', 'E2E 부서가 리서치팀으로 전환', text(page, '#selName'))
        check(wait_for(lambda: not page.is_disabled('#runBtn'), 15), 'E2E 후보 딥서치 완료(지시 버튼 복귀)')
        mock.directives.append({'task': mock.last_task, 'q': mock.last_q, 'mode': 'deep-news'})

        # ② 기사 후보 Gemini 실패 → 구글뉴스 RSS 실측 폴백
        mock.fail_news = True
        rss0 = mock.idea_log.count('news-rss')
        page.click('.idea-btns button[data-idea="news"]')
        check(wait_pump(page, lambda: mock.idea_log.count('news-rss') > rss0, 15),
              'E2E 기사 후보 Gemini 실패 → 구글뉴스 RSS 폴백 호출', 'log=%s' % mock.idea_log)
        check(wait_for(lambda: RSS_TITLE in text(page, '#ideaList'), 12),
              'E2E 폴백 기사도 카드로 표시', RSS_TITLE[:22])
        mock.fail_news = False

        # ③ 블로그 후보 → ✍️ 글쓰기 초안
        page.click('.idea-btns button[data-idea="blog"]')
        check(wait_for(lambda: BLOG_TITLE in text(page, '#ideaList'), 12), 'E2E 🟢 블로그 후보 카드(네이버 실측)')
        w0 = mock.write_count
        page.locator('.idcard').first.locator('button.draft').first.click()
        check(wait_pump(page, lambda: mock.write_count > w0 and BLOG_TITLE in (mock.last_task or ''), 12),
              'E2E ★✍️ 글쓰기 초안 → 콘텐츠팀에 정확한 제목으로 지시', (mock.last_task or '')[:56])
        check(mock.last_dept == 'content' and text(page, '#selName') == '콘텐츠·스튜디오팀',
              'E2E 글쓰기 대상 = 콘텐츠팀', text(page, '#selName'))
        mock.directives.append({'task': mock.last_task, 'q': mock.last_q, 'mode': 'draft-blog'})
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)

        # ④ 쇼핑 커넥트 → 📋 지시창에(실행은 사용자가)
        page.fill('#ideaKw', '아기 치약')
        page.click('.idea-btns button[data-idea="shop"]')
        check(wait_for(lambda: SHOP_NAME in text(page, '#ideaList'), 15), 'E2E 🛍️ 쇼핑 커넥트 카드(에누리 실측)')
        check('9,900원' in text(page, '#ideaList'), 'E2E 쇼핑 카드에 실측 가격')
        w1 = mock.write_count
        page.locator('.idcard').first.locator('button:has-text("📋 지시창에")').first.click()
        page.wait_for_timeout(400)
        tfill = page.input_value('#taskInput') or ''
        check(SHOP_NAME in tfill, 'E2E 📋 지시창에 → 상품명이 그대로', tfill[:44])
        check(mock.write_count == w1, 'E2E 📋 지시창에는 실행하지 않음')
        mock.directives.append({'task': tfill, 'q': SHOP_NAME, 'mode': 'fill-shop'})

        # ── 8) 🚀 통합 업그레이드 — 8부서 · 전광판 · 빌더 · 체크박스 · 체험단 토글 · 사용법 (2026-12-04) ──
        page.set_viewport_size({'width': 1280, 'height': 1000})
        page.click('#tab-ask')
        check(page.locator('#pills .pill').count() == 8, 'E2E 부서 8개(수익화 PRO팀 포함)',
              str(page.locator('#pills .pill').count()))
        check(text(page, '#cIdle') == '8', 'E2E 상단 Idle 8', text(page, '#cIdle'))
        page.click('#pills button:has-text("수익화")')
        page.wait_for_timeout(250)
        check('수익화' in text(page, '#selName'), 'E2E 수익화 PRO팀 선택', text(page, '#selName'))
        check(page.locator('#chips a.chipLink').count() >= 3, 'E2E 수익화팀 스튜디오 바로가기 3개 이상',
              str(page.locator('#chips a.chipLink').count()))
        check(page.is_hidden('#builderPanel') and page.is_hidden('#reviewOpts') and page.is_hidden('#ideaPanel'),
              'E2E 수익화팀은 빌더·체험단 조건·후보 패널 숨김')

        # 8-1) 📊 상단 전시 전광판 — 실측 값 그대로
        tk = text(page, '#tkItems')
        check('5,518.27' in tk and '756.13' in tk, 'E2E 전광판 코스피·코스닥 실측', tk.replace('\n', ' | ')[:60])
        check('야간선물' in tk and '868.85' in tk, 'E2E 전광판 야간선물 실측')
        check('3,184 / 846' in tk, 'E2E 전광판 상승/하락 종목수', tk.replace('\n', ' | ')[:80])
        check('시스템반도체' in tk and 'Top3' in tk, 'E2E 전광판 주도 테마 Top3')
        check(text(page, '#tkConn') in ('실시간', '일부 지연'), 'E2E 전광판 연결 상태', text(page, '#tkConn'))
        check(page.get_attribute('#tkPhase', 'class').find('live') >= 0, 'E2E 전광판 국면 표시(장중 클래스)',
              str(page.get_attribute('#tkPhase', 'class')))

        # 8-2) 🧱 단계별 명령 빌더
        page.click('#pills button:has-text("리서치")')
        page.wait_for_timeout(250)
        check(page.is_visible('#builderPanel'), 'E2E 빌더 — 리서치팀에서 보임')
        check(page.is_hidden('#builderBody'), 'E2E 빌더 기본 접힘')
        page.click('#builderHead')
        check(page.is_visible('#builderBody'), 'E2E 빌더 펼침')
        page.fill('#bKw', '전고체 배터리')
        page.click('#builderPanel [data-btype="blog"]')
        page.select_option('#bPool', '10')
        page.select_option('#bPick', '3')
        pv = text(page, '#bPrev')
        check('전고체 배터리' in pv and '블로그 10건 중 3건' in pv, 'E2E 빌더 미리보기 문장', pv.replace('\n', ' ')[:64])
        page.click('#bFill')
        page.wait_for_timeout(200)
        check('전고체 배터리' in page.input_value('#taskInput'), 'E2E 빌더 [지시창에] → 지시문',
              page.input_value('#taskInput')[:40])
        w2 = mock.write_count
        page.click('#bRun')
        check(wait_pump(page, lambda: mock.write_count > w2 and '블로그 10건 중 3건' in (mock.last_task or ''), 15),
              'E2E ★빌더 [바로 실행] → 리서치팀 정확한 지시', (mock.last_task or '')[:48])
        check(mock.last_dept == 'research', 'E2E 빌더 실행 대상 = 리서치팀', mock.last_dept)
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)

        # 8-3) ☑ 후보 체크박스 다중 선택 딥서치
        if page.is_hidden('#ideaBody'):
            page.click('#ideaHead')
        page.fill('#ideaKw', '경제')
        page.click('.idea-btns button[data-idea="news"]')
        check(wait_for(lambda: page.locator('#ideaList .idcard').count() >= 2, 12), 'E2E 후보 2건 이상 표시')
        check(page.locator('#ideaList .idcb').count() >= 2, 'E2E 카드마다 체크박스')
        page.click('#ideaSelAll')
        page.wait_for_timeout(150)
        check('선택 2개' in text(page, '#ideaSelCount'), 'E2E [전체] → 선택 2개', text(page, '#ideaSelCount'))
        check(page.is_enabled('#ideaSelRun') and '선택한 2개' in text(page, '#ideaSelRun'), 'E2E 선택 버튼 활성화',
              text(page, '#ideaSelRun'))
        w3 = mock.write_count
        page.click('#ideaSelRun')
        check(wait_pump(page, lambda: mock.write_count > w3 and mock.last_candidates, 15),
              'E2E ★선택한 N개 딥서치 → 후보 목록 전달', str(mock.last_candidates)[:60])
        check(len(mock.last_candidates or []) == 2 and any(NEWS_TITLE in (c.get('title') or '') for c in (mock.last_candidates or [])),
              'E2E candidates 에 고른 제목·링크만', str(len(mock.last_candidates or [])))
        check(mock.last_dept == 'research', 'E2E 다중 선택 대상 = 리서치팀', mock.last_dept)
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)

        # 8-4) 🛍️ 체험단 조건 토글 + 캠페인별 스튜디오 넘기기
        page.click('#pills button:has-text("체험단")')
        page.wait_for_timeout(250)
        check(page.is_visible('#reviewOpts'), 'E2E 체험단 빠른 조건 표시')
        page.click('#reviewOpts [data-rv="type"][data-v="delivery"]')
        page.click('#reviewOpts [data-rv="face"][data-v="off"]')
        page.click('#reviewOpts [data-rv="area"][data-v="dongtan"]')
        page.click('#reviewOpts [data-rv="n"][data-v="10"]')
        rt = page.input_value('#taskInput')
        check('체험단 10건' in rt and '배송형만' in rt and '얼굴노출' in rt and '동탄' in rt,
              'E2E 조건 토글 → 지시문 자동 반영', rt[:60])
        w4 = mock.write_count
        page.click('#runBtn')
        check(wait_pump(page, lambda: mock.write_count > w4 and mock.last_filters, 15),
              'E2E 구조화 filters 전달', str(mock.last_filters))
        f = mock.last_filters or {}
        check(f.get('n') == 10 and f.get('faceFree') is True and f.get('area') == '동탄' and f.get('type') == '배송형',
              'E2E filters 값 정확(10건·얼굴X·동탄·배송형)', json.dumps(f, ensure_ascii=False))
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)
        page.wait_for_timeout(300)
        btn = page.locator('#reportBox button:has-text("이 캠페인으로 글 쓰기")')
        check(btn.count() >= 1, 'E2E 캠페인마다 [✍️ 이 캠페인으로 글 쓰기]', str(btn.count()))
        with ctx.expect_page() as pi:
            btn.first.click()
        pop = pi.value
        try:
            pop.wait_for_timeout(400)
        except Exception:
            pass
        hs = page.evaluate("() => localStorage.getItem('fox_studio_handoff')")
        hs = hs or ''
        check('테스트 캠페인 A' in hs and '신청 한마디' in hs and '"cat":"revu"' in hs.replace(' ', ''),
              'E2E 스튜디오 핸드오프 payload(캠페인·신청 한마디·revu)', hs[:60])
        try:
            pop.close()
        except Exception:
            pass

        # 8-5) 📖 사용법 모달
        page.click('#helpBtn')
        page.wait_for_timeout(250)
        hb = text(page, '#modalBody')
        check(page.is_visible('#modal') and '8개 부서' in hb and '수익화 PRO팀' in hb and '단계별 명령 빌더' in hb,
              'E2E 📖 사용법 모달 — 8부서·빌더·체크박스 안내')
        page.click('#modalClose')
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(300)
        ov2 = page.evaluate('() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})')
        check(ov2['sw'] <= ov2['iw'] + 2, 'E2E 400px 전광판·빌더 포함 가로 넘침 없음', str(ov2))

        # ── 9) 🗓️ 비서 매주 반복 · 확인 대기 배지 · 바로 넣기 버튼 · 빠른 수정 칩 · 도구 근거 (2026-12-04) ──
        page.set_viewport_size({'width': 1280, 'height': 1000})
        page.click('#tab-ask')
        page.click('#pills button:has-text("비서")')
        page.wait_for_timeout(250)
        # 9-1) 미리보기(확인 대기) — 8주치 안내 · 0건 쓰기
        mock.writes = []
        page.fill('#taskInput', '매주 목요일 오전 10시 주간회의 넣어줘')
        page.click('#runBtn')
        check(wait_for(lambda: '확인 대기 (아직 저장 안 됨)' in text(page, '#reportBox'), 20),
              'E2E 비서 · ⏳ 확인 대기 (아직 저장 안 됨) 배지 표시', text(page, '#reportBox')[:50].replace('\n', ' '))
        check('총 8회' in text(page, '#reportBox'), 'E2E 비서 · 미리보기에 8주치 안내',
              text(page, '#reportBox').replace('\n', ' ')[:80])
        big = page.locator('#reportBox button:has-text("지금 대시보드·캘린더에 넣기")')
        check(big.count() == 1, 'E2E 비서 · [✅ 지금 대시보드·캘린더에 넣기] 버튼 1개', str(big.count()))
        bb = big.first.bounding_box()
        check(bb and bb['height'] >= 44 and bb['width'] >= 260, 'E2E 비서 · 넣기 버튼 큼직(400px 에서도 누름)',
              'w=%s h=%s' % (bb and round(bb['width']), bb and round(bb['height'])))
        # 9-2) 바로 넣기 클릭 → 실제 저장 완료 배지 전환
        big.first.click()
        check(wait_for(lambda: '실제 저장 완료' in text(page, '#reportBox'), 25),
              'E2E 비서 · 클릭 1번에 실등록 → ✅ 실제 저장 완료 배지 전환', text(page, '#reportBox').replace('\n', ' ')[:70])
        done = text(page, '#reportBox')
        check('8건' in done or '8회' in done, 'E2E 비서 · 저장 완료에 건수 표시', done.replace('\n', ' ')[:80])
        check('확인 대기 (아직 저장 안 됨)' not in done, 'E2E 비서 · 완료 후 대기 배지 사라짐')
        check('work_dashboard_v3 8건 저장 완료' in text(page, '#reportBox'),
              'E2E 비서 · 도구 근거 배지(work_dashboard_v3 8건)', text(page, '#reportBox').replace('\n', ' ')[-160:])

        # 9-3) ⚡ 빠른 수정 칩 — 비서팀 결과 아래 칩 · 클릭 시 규칙 기반 즉시 재실행
        check(page.locator('#reportBox button.chip-q').count() >= 1, 'E2E 비서 · ⚡ 빠른 수정 칩 표시',
              str(page.locator('#reportBox button.chip-q').count()))
        wq = mock.write_count
        page.locator('#reportBox button.chip-q').first.click()
        check(wait_pump(page, lambda: mock.write_count > wq, 15), 'E2E 비서 · 칩 클릭 → 재실행(다시 타이핑 없이)')
        check(mock.last_dept == 'secretary', 'E2E 비서 · 칩 재실행 대상 = 비서팀', mock.last_dept)
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)

        # 9-4) 모바일 400px — 대기 카드가 화면에 들어오고 버튼이 눌린다(다음 지시에서 확인)
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(300)
        page.fill('#taskInput', '매주 수요일 21시 팀스탠드업 넣어줘')
        page.click('#runBtn')
        check(wait_for(lambda: '확인 대기 (아직 저장 안 됨)' in text(page, '#reportBox'), 20),
              'E2E 비서(400px) · 대기 배지 표시')
        big2 = page.locator('#reportBox button:has-text("지금 대시보드·캘린더에 넣기")')
        check(big2.count() == 1, 'E2E 비서(400px) · 넣기 버튼 존재')
        big2.first.scroll_into_view_if_needed()
        page.wait_for_timeout(250)
        b2 = big2.first.bounding_box()
        check(b2 is not None and -5 <= b2['y'] <= 884 and b2['height'] >= 44,
              'E2E 비서(400px) · 버튼이 화면 안 · 44px 이상', 'y=%s h=%s' % (b2 and round(b2['y']), b2 and round(b2['height'])))
        page.screenshot(path=shot.replace('.png', '_weekly_m.png'))
        ok('E2E 비서 반복 일정 모바일(400) 스크린샷', shot.replace('.png', '_weekly_m.png'))
        big2.first.click()
        check(wait_for(lambda: '실제 저장 완료' in text(page, '#reportBox'), 25),
              'E2E 비서(400px) · 바로 넣기 → 실제 저장 완료', text(page, '#reportBox').replace('\n', ' ')[:70])

        # ── 10) 🧠 기억 메모 · 🎨 상태색 · 🤝 합동 회의 · ⏳ 결재함 · 🔁 연쇄 루틴 (2026-12-05 2단계) ──
        page.set_viewport_size({'width': 1280, 'height': 1000})
        page.click('#tab-ask')
        # 10-1) 🧠 기억 메모 — 패널에서 추가 → 다음 지시부터 반영 → 삭제
        page.click('#pills button:has-text("콘텐츠")')
        page.wait_for_timeout(250)
        check(page.is_visible('#memoBlock') and page.is_visible('#memoInput'), 'E2E 🧠 기억 메모 패널 표시')
        page.fill('#memoInput', '부드러운 권고형으로 쓰고 이유 1줄 붙이기')
        page.click('#memoAdd')
        check(wait_pump(page, lambda: '부드러운 권고형으로' in text(page, '#memoList'), 10),
              'E2E 기억 메모 추가 → 목록 표시', text(page, '#memoList')[:50])
        check('🧠 기억 1' in text(page, '#rulesBadge'), 'E2E 부서 고정 지침 배지에 기억 개수', text(page, '#rulesBadge'))
        check(mock.memo.get('content') and mock.memo['content'][0]['text'].startswith('부드러운'),
              'E2E 기억 메모 서버 전송(memo_add)', str(mock.memo.get('content'))[:60])
        page.locator('#memoList .memoitem button').first.click()
        check(wait_pump(page, lambda: '부드러운 권고형으로' not in text(page, '#memoList'), 10),
              'E2E 기억 메모 × 삭제 → 목록에서 사라짐')

        # 10-2) 🎨 책상 상태 색 — 대기(회색) → 완료(초록) → 작업(파랑)
        st0 = page.evaluate('() => window.foxCompanyStatus()')
        idle_key = [k for k, v in (st0 or {}).items() if v.get('state') == 'idle']
        check(bool(idle_key) and st0[idle_key[0]]['color'] == '#94A3B8' and st0[idle_key[0]]['chip'] == '대기',
              'E2E 상태색 · 대기 = 회색(#94A3B8)', str((st0 or {}).get(idle_key[0] if idle_key else 'game')))
        mock.writes = []
        page.fill('#taskInput', '오늘의 소재 3개 정리')
        page.click('#runBtn')
        check(wait_for(lambda: text(page, '#selState') != '' and 'done' in page.get_attribute('#cwrap', 'data-st'), 15),
              'E2E 상태색 · 작업 완료 → done', page.get_attribute('#cwrap', 'data-st'))
        st1 = page.evaluate('() => window.foxCompanyStatus()')
        check(st1 and st1['content']['state'] == 'done' and st1['content']['color'] == '#22C55E',
              'E2E 상태색 · 완료 = 초록(#22C55E)', str((st1 or {}).get('content')))
        mock.hold_writes = True
        page.fill('#taskInput', '제목 3안 다시')
        page.click('#runBtn')
        page.wait_for_timeout(600)
        st2 = page.evaluate('() => window.foxCompanyStatus()')
        check(st2['content']['state'] == 'work' and st2['content']['color'] == '#3B82F6',
              'E2E 상태색 · 작업·검색 중 = 파랑(#3B82F6)', str((st2 or {}).get('content')))
        check(mock.release(), 'E2E 상태색 · 완료 응답 해제')
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)

        # 10-3) 🧠 "앞으로 ~ 기억해" — 자연어 한 줄로 저장(산출물 없이)
        page.click('#pills button:has-text("체험단")')
        page.wait_for_timeout(250)
        page.fill('#taskInput', '앞으로 배송형·얼굴노출 없는 것만 기억해')
        page.click('#runBtn')
        check(wait_for(lambda: '기억했습니다' in text(page, '#reportBox'), 15),
              'E2E 자연어 기억 → 결과 카드에 기억 안내', text(page, '#reportBox')[:60].replace('\n', ' '))
        check(page.evaluate("() => !!(window.foxCompanyState().reports.review || {}).memorized"),
              'E2E 자연어 기억은 산출물이 아니라 기억 응답(memorized)', str(mock.log[-3:]))
        check('배송형' in text(page, '#memoList'), 'E2E 자연어 기억이 🧠 기억 메모 목록에 쌓임', text(page, '#memoList')[:60])
        st3 = page.evaluate('() => window.foxCompanyStatus()')
        check(st3['review']['state'] == 'done', 'E2E 기억 저장 후 체험단 상태 = 완료', str(st3['review']))

        # 10-4) ⏳ 결재함 — 상단 버튼 → 카드 → [✅ 진행]/[❌ 패스]
        page.wait_for_timeout(300)
        page.click('#cApprBox')
        check(wait_for(lambda: page.locator('.ibcard').count() == 3, 12), 'E2E ⏳ 결재함 열기 → 카드 3건',
              str(page.locator('.ibcard').count()))
        ib = text(page, '#modalBody')
        check('테스트 캠페인 A' in ib and '블로그 초안' in ib and '삼성전자' in ib,
              'E2E 결재함 카드 — 체험단·산출물·주의종목', ib.replace('\n', ' | ')[:80])
        check(page.locator('.ibcard .acts button.pass').count() == 3, 'E2E 카드마다 [❌ 패스] 버튼')
        go_rev = page.locator('.ibcard.k-review button.go').first
        check('✅ 신청 열기' in go_rev.inner_text(), 'E2E 체험단 진행 버튼 문구', go_rev.inner_text())
        try:
            with ctx.expect_page(timeout=6000) as pi:
                go_rev.click()
            pop = pi.value
            check(True, 'E2E 결재함 ✅ 진행 → 신청 페이지 열림')
            try:
                pop.close()
            except Exception:
                pass
        except Exception as e:  # noqa
            check(False, 'E2E 결재함 ✅ 진행 → 신청 페이지 열림', str(e)[:90])
        check(wait_pump(page, lambda: any(x.get('act') == 'go' and x.get('id') == 'review:c1' for x in mock.inbox_acts), 12),
              'E2E 결재함 · 진행 클릭이 서버로(inbox_act go)', str(mock.inbox_acts))
        check(wait_for(lambda: text(page, '#cAppr') == '2', 10), 'E2E 결재함 · 처리 후 상단 결재 수 감소',
              text(page, '#cAppr'))
        page.locator('.ibcard.k-econ button.pass').first.click()
        check(wait_pump(page, lambda: any(x.get('act') == 'pass' for x in mock.inbox_acts), 12),
              'E2E 결재함 · [❌ 패스]가 서버로 기록됨', str(mock.inbox_acts[-1] if mock.inbox_acts else ''))
        page.wait_for_timeout(600)
        page.screenshot(path=shot.replace('.png', '_inbox.png'))
        ok('E2E 결재함 스크린샷', shot.replace('.png', '_inbox.png'))

        # 10-5) 🤝 합동 회의 — 주제 → 부서 의견 → 합의 실행안 1개
        page.click('#modalClose')
        page.wait_for_timeout(200)
        page.click('#btnMeeting')
        check(wait_for(lambda: page.is_visible('#modal') and page.is_visible('#meetTopic'), 8),
              'E2E 🤝 합동 회의 모달')
        check(page.locator('.meetdept button').count() == 8, 'E2E 합동 회의 — 참석 부서 8개 선택지',
              str(page.locator('.meetdept button').count()))
        page.fill('#meetTopic', '체험단·블로그 수익 전략')
        page.click('.meetdept button:has-text("콘텐츠")')
        page.click('.meetdept button:has-text("체험단")')
        page.click('#meetRunBtn')
        check(wait_pump(page, lambda: page.locator('.planbox').count() == 1, 20),
              'E2E 합동 회의 → 합의 실행안 카드')
        mb = text(page, '#modalBody')
        check(page.locator('.meetcard').count() >= 2, 'E2E 합동 회의 — 부서별 의견 카드 2개 이상',
              str(page.locator('.meetcard').count()))
        check('합의 실행안' in mb and '1)' in mb and '산출물함에 저장됨' in mb,
              'E2E 합동 회의 결과 — 합의안·단계·산출물 저장 안내', mb.replace('\n', ' | ')[:90])
        check(mock.last_meeting and mock.last_meeting.get('depts') == ['content', 'review'],
              'E2E 합동 회의 — 고른 부서 2개가 서버로', str((mock.last_meeting or {}).get('depts')))
        page.screenshot(path=shot.replace('.png', '_meeting.png'))
        ok('E2E 합동 회의 스크린샷', shot.replace('.png', '_meeting.png'))
        page.click('#modalClose')

        # 10-6) 🔁 연쇄 루틴 — 프리셋 카드 → ▶ 한 번에 순서 실행(↳ carry)
        page.click('#btnRoutine')
        check(wait_for(lambda: page.is_visible('#rtnBody'), 8), 'E2E 🔁 연쇄 루틴 패널 펼침')
        check(wait_pump(page, lambda: page.locator('#rtnList .rtncard').count() == 3, 12),
              'E2E 연쇄 루틴 프리셋 카드 3개', str(page.locator('#rtnList .rtncard').count()))
        check('핫템 리서치 → 블로그 초안' in text(page, '#rtnList'), 'E2E 프리셋 이름·흐름 표시',
              text(page, '#rtnList')[:60].replace('\n', ' '))
        w0 = mock.write_count
        mock.writes = ['핫템 리서치 보고 — 테스트 상품 A', '블로그 초안 — 테스트 상품 A']
        page.locator('#rtnList .rtncard').first.locator('button.go').first.click()
        check(wait_pump(page, lambda: mock.write_count >= w0 + 2, 25),
              'E2E 연쇄 루틴 ▶ 실행 → 2단계 순차 실행', '%d→%d' % (w0, mock.write_count))
        bodies = mock.write_bodies[-2:]
        check(len(bodies) == 2 and bodies[0].get('dept') == 'research' and bodies[1].get('dept') == 'content',
              'E2E 연쇄 루틴 순서(리서치 → 콘텐츠)', str([x.get('dept') for x in bodies]))
        check('직전 단계' in (bodies[1].get('context') or ''), 'E2E ↳ 단계가 앞 결과를 맥락으로 받음',
              (bodies[1].get('context') or '')[:50])
        wait_for(lambda: not page.is_disabled('#runBtn'), 15)
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(350)
        if page.is_hidden('#rtnBody'):
            page.click('#rtnHead')
        try:
            page.locator('#routinePanel').scroll_into_view_if_needed()
        except Exception:
            pass
        page.wait_for_timeout(250)
        ov3 = page.evaluate('() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})')
        check(ov3['sw'] <= ov3['iw'] + 2, 'E2E 400px 연쇄 루틴 가로 넘침 없음', str(ov3))
        page.screenshot(path=shot.replace('.png', '_step2_m.png'))
        ok('E2E 2단계 모바일(400) 스크린샷', shot.replace('.png', '_step2_m.png'))

        # ── 11) ⏳ 일정 대기 pendingPayload — 산출물 탭 · 결재함 · 말풍선 (2026-12-04) ──
        page.set_viewport_size({'width': 1280, 'height': 1000})
        mock.artifacts_items = [
            {'id': 'art-p1', 'dept': 'secretary', 'kind': '일정 대기', 'status': 'pending',
             'title': '중점과제 보고 회의 일정 등록 요청 결과', 'headline': '매주 목요일 중점과제 보고 회의 등록 대기 중입니다.',
             'at': '2026-12-04T02:00:37Z', 'cat': 'secretary', 'catLabel': '🗓️ 비서',
             'request': '매주 목요일 14:00~16:00 중점과제 보고 회의 넣어줘',
             'pendingPayload': {'v': 1, 'kind': 'event', 'title': '중점과제 보고 회의', 'date': '2026-12-10',
                                'time': '14:00', 'time2': '16:00', 'repeatWeekly': True, 'weekday': 4, 'count': 8,
                                'dates': ['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28'],
                                'request': '매주 목요일 14:00~16:00 중점과제 보고 회의 넣어줘'},
             'canApply': True},
            {'id': 'art-p2', 'dept': 'secretary', 'kind': '일정 대기', 'status': 'pending',
             'title': '중점과제 보고 회의 일정 등록 요청 결과 2', 'headline': '매주 목요일 중점과제 보고 회의 등록 대기 중입니다.',
             'at': '2026-12-04T02:05:00Z', 'cat': 'secretary', 'catLabel': '🗓️ 비서',
             'request': '매주 목요일 14:00~16:00 중점과제 보고 회의 넣어줘',
             'pendingPayload': {'v': 1, 'kind': 'event', 'title': '중점과제 보고 회의', 'date': '2026-12-10',
                                'time': '14:00', 'time2': '16:00', 'repeatWeekly': True, 'weekday': 4, 'count': 8,
                                'dates': ['2026-12-10', '2027-01-28'], 'request': '매주 목요일 14:00~16:00 중점과제 보고 회의 넣어줘'},
             'canApply': True},
        ]
        page.click('#tab-box')
        page.click('#boxRefresh')
        check(wait_for(lambda: '중점과제 보고 회의 일정 등록 요청 결과' in text(page, '#boxList'), 12),
              'E2E 산출물 탭 · 일정 대기 카드 표시')
        page.wait_for_timeout(300)
        bl = text(page, '#boxList')
        check('⏳ 등록 대기' in bl, 'E2E 산출물 탭 · ⏳ 등록 대기 배지', bl.replace('\n', ' ')[:60])
        check('14:00~16:00' in bl and '총 8회' in bl, 'E2E 산출물 탭 · 무엇을 넣는지(14:00~16:00 · 8회)', bl.replace('\n', ' ')[:90])
        ab = page.locator('#boxList button:has-text("지금 대시보드·캘린더에 넣기")')
        check(ab.count() == 2, 'E2E 산출물 탭 · 카드마다 [✅ 지금 대시보드·캘린더에 넣기]', str(ab.count()))
        bb2 = ab.first.bounding_box()
        check(bb2 and bb2['height'] >= 40 and bb2['width'] >= 180, 'E2E 산출물 탭 · 넣기 버튼 큼직',
              'w=%s h=%s' % (bb2 and round(bb2['width']), bb2 and round(bb2['height'])))
        ab.first.scroll_into_view_if_needed()
        ab.first.click()
        check(wait_pump(page, lambda: 'art-p1' in mock.apply_calls, 15),
              'E2E 산출물 탭 · [넣기] → apply_pending(art-p1)', str(mock.apply_calls))
        check(wait_for(lambda: '✅ 실제 저장 완료' in text(page, '#boxList'), 12),
              'E2E 산출물 탭 · 적용 뒤 카드가 ✅ 실제 저장 완료', text(page, '#boxList').replace('\n', ' ')[:70])
        page.screenshot(path=shot.replace('.png', '_apply_box.png'))
        ok('E2E 산출물 탭 적용 스크린샷', shot.replace('.png', '_apply_box.png'))

        # 11-2) ⏳ 결재함 — 등록 대기 건의 [✅ 진행] = 실제 등록
        mock.inbox_items = [{'id': 'art:art-p2', 'kind': 'artifact', 'ref': 'art-p2', 'team': 'secretary',
                             'teamName': '비서·일정팀', 'icon': '🗓️', 'title': '중점과제 보고 회의 일정 등록 요청 결과 2',
                             'meta': '🗓️ 비서 · 12/04 11:05', 'badge': '등록 대기', 'goLabel': '대시보드·캘린더에 넣기',
                             'url': '', 'canApply': True, 'detail': '🔁 매주 목요일 총 8회 · 2026-12-10 14:00~16:00 중점과제 보고 회의'}]
        page.click('#cApprBox')
        check(wait_pump(page, lambda: page.locator('.ibcard.k-artifact').count() == 1, 12), 'E2E 결재함 · 등록 대기 카드 1건')
        ib2 = text(page, '#modalBody')
        check('대시보드·캘린더에 넣기' in ib2 and '등록 대기' in ib2, 'E2E 결재함 · 버튼이 [✅ 대시보드·캘린더에 넣기]', ib2.replace('\n', ' | ')[:90])
        page.locator('.ibcard.k-artifact button.go').first.click()
        check(wait_pump(page, lambda: 'art-p2' in mock.apply_calls, 15),
              'E2E 결재함 · [✅ 진행] → apply_pending(art-p2)', str(mock.apply_calls))
        page.wait_for_timeout(900)
        page.click('#modalClose')

        # ⑤ 스크린샷 — PC 1280 · 모바일 400 (후보 패널은 콘텐츠팀에서)
        page.set_viewport_size({'width': 1280, 'height': 1000})
        page.click('#pills button:has-text("콘텐츠")')
        page.wait_for_timeout(300)
        page.screenshot(path=shot.replace('.png', '_idea_pc.png'))
        ok('E2E 후보 패널 PC(1280) 스크린샷', shot.replace('.png', '_idea_pc.png'))
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(350)
        if not page.is_visible('#ideaBody') and page.is_visible('#ideaHead'):
            page.click('#ideaHead')
        try:
            page.locator('#ideaPanel').scroll_into_view_if_needed()
        except Exception:
            pass
        page.wait_for_timeout(250)
        ov = page.evaluate('() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})')
        check(ov['sw'] <= ov['iw'] + 2, 'E2E 후보 패널 400px 가로 넘침 없음', str(ov))
        check(page.locator('.idcard').count() > 0, 'E2E 모바일(400px)에서도 후보 카드 표시')
        page.screenshot(path=shot.replace('.png', '_idea_m.png'))
        ok('E2E 후보 패널 모바일(400) 스크린샷', shot.replace('.png', '_idea_m.png'))

        # 11-4) 🎯 목록 항목 선택 → 후속 버튼 → selectedItem 전송 (2026-12-05)
        page.set_viewport_size({'width': 400, 'height': 884})
        page.click('#tab-ask')
        page.click('#pills button:has-text("리서치")')
        page.wait_for_timeout(250)
        w0 = mock.write_count
        page.fill('#taskInput', '주식 관련 서적 인기순으로 5개 찾아 보여줘')
        page.click('#runBtn')
        check(wait_pump(page, lambda: page.locator('#reportBox .selrow').count() == 5, 25),
              'E2E 🎯 도서 5권 → 선택 행 5개', str(page.locator('#reportBox .selrow').count()))
        check('항목 선택' in text(page, '#reportBox'), 'E2E 🎯 항목 선택 안내')
        check(page.is_hidden('#selChip') or text(page, '#selChip') == '', 'E2E 선택 전에는 🎯 칩 없음')
        check('진보를 위한 주식투자' in text(page, '#reportBox .selrow'), 'E2E 선택 행에 책 제목',
              text(page, '#reportBox .selrow')[:40].replace('\n', ' '))
        page.locator('#reportBox .selrow').first.click()
        check(wait_for(lambda: page.locator('#reportBox .sfollow').count() == 1, 8),
              'E2E 선택한 행 바로 아래 후속 버튼', str(page.locator('#reportBox .sfollow').count()))
        sf = text(page, '#reportBox .sfollow')
        check('심화분석' in sf and '리뷰 블로그 5개' in sf and '스튜디오 넘기기' in sf,
              'E2E 후속 버튼 3개(심화분석·리뷰 블로그·스튜디오)', sf.replace('\n', ' ')[:60])
        check('진보를 위한 주식투자' in text(page, '#selChip') and '선택' in text(page, '#selChip'),
              'E2E 입력창 위 🎯 선택 칩', text(page, '#selChip').replace('\n', ' ')[:60])
        check(page.get_attribute('#reportBox .selrow', 'aria-pressed') == 'true',
              'E2E 선택 행 aria-pressed=true')
        page.screenshot(path=shot.replace('.png', '_sel_m.png'))
        ok('E2E 400px 선택·후속 버튼 스크린샷', shot.replace('.png', '_sel_m.png'))
        w1 = mock.write_count
        page.locator('#reportBox .sfollow button:has-text("리뷰 블로그")').first.click()
        check(wait_pump(page, lambda: mock.write_count > w1, 25), 'E2E 📝 리뷰 블로그 5개 → 즉시 실행',
              '%d→%d' % (w1, mock.write_count))
        sel_body = mock.last_selected or {}
        check(sel_body.get('title') == '진보를 위한 주식투자' and sel_body.get('kind') == 'book',
              'E2E ★후속 요청에 선택 항목(selectedItem) 동봉', json.dumps(sel_body, ensure_ascii=False)[:80])
        check(mock.last_dept == 'research' and ('블로그' in (mock.last_task or '')),
              'E2E 후속 지시 = 리서치팀 · 블로그', (mock.last_task or '')[:50])
        page.wait_for_timeout(400)
        check(wait_for(lambda: not page.is_disabled('#runBtn'), 15), 'E2E 후속 실행 완료')

        # 11-3) 🔄 새로고침 뒤 말풍선 — 마지막에(다른 화면 상태를 흐트러뜨리지 않게)
        page.reload(wait_until='domcontentloaded')
        page.wait_for_selector('#runBtn', timeout=30000)
        check(wait_for(lambda: '연결됨' in text(page, '#connState'), 15), 'E2E 새로고침 후 재연결', text(page, '#connState'))
        check(wait_pump(page, lambda: page.evaluate("() => !!(window.foxCompanyState().lastArt || {}).secretary"), 12),
              'E2E 새로고침 후 최근 산출물 로드(lastArt)')
        page.evaluate("() => window.foxCompanyBubble('secretary')")
        bw = text(page, '#bubbleWin')
        check(page.is_visible('#bubbleWin'), 'E2E 말풍선 열기(비서)')
        check('아직 지시 없음' not in bw, 'E2E ★말풍선에 "아직 지시 없음" 없음', bw.replace('\n', ' ')[:60])
        check('중점과제 보고 회의' in bw, 'E2E 말풍선에 최근 산출물 요약', bw.replace('\n', ' ')[:80])
        check('실제 저장 완료' in bw or '등록 대기' in bw, 'E2E 말풍선에 산출물 상태', bw.replace('\n', ' ')[:90])
        page.screenshot(path=shot.replace('.png', '_bubble_art.png'))
        ok('E2E 말풍선 최근 산출물 스크린샷', shot.replace('.png', '_bubble_art.png'))
        page.set_viewport_size({'width': 400, 'height': 884})
        page.wait_for_timeout(300)
        bw2 = text(page, '#bubbleWin')
        check('중점과제 보고 회의' in bw2, 'E2E 400px 말풍선에도 최근 산출물 표시', bw2.replace('\n', ' ')[:60])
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
    unit_depts()
    unit_grammar()
    unit_research_product_blogs()
    unit_book_research()
    unit_review_conditions()
    unit_review_keywords()
    unit_topic_research()
    unit_secretary_weekly()
    unit_apply_pending()
    unit_step2()
    unit_step2_memo_live_shape()
    unit_tool_calling()
    unit_manuals()
    unit_tool_loop_stub()

    srv = None
    target = url
    if local:
        srv, target = serve_local()
    print('E2E 대상: ' + target, flush=True)
    mock = None
    try:
        mock = e2e(target, shot)
    finally:
        if srv:
            srv.shutdown()

    unit_candidate_directives(getattr(mock, 'directives', []) if mock else [])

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
