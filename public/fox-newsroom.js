/* 🏭 폭스 컴퍼니 (FOX COMPANY) — 정형 4단계 파이프라인
   인사팀 · 금융분석팀 · 인재개발팀 · 트렌드 조사팀 · 심층 분석팀 · 미디어 기획팀(+품질검증팀) · 결재함 · 매뉴얼
   · 자료: ./data/newsroom_latest.json (1시간 순번 파이프라인이 만든 실측)
   · 즉시 실행: 개인 Gemini 키(⚙️ 저장 시)는 브라우저가 직접 호출 — 1순위
   · 개인 키가 없으면 fox-api 서버 AI(content-ai newsroom)가 기본 — 2순위
   · 서버 AI도 429·네트워크 오류면 축적 실측·규칙엔진으로 조용히 전환 — 3순위
*/
(function () {
  'use strict';

  var LS = {
    cards: 'nr.v1.cards', manuals: 'nr.v1.manuals', likes: 'nr.v1.likes', theme: 'nr.theme',
    tab: 'nr.v1.tab', key: 'nr.gemini_key', model: 'nr.v1.model', sel: 'nr.v1.sel',
    deepSel: 'nr.v1.deepsel', topic: 'nr.v1.topic', form: 'nr.v1.form',
    fail: 'nr.v1.fail', ok: 'nr.v1.lastok', saju: 'nr.v1.saju', sajuQ: 'nr.v1.sajuq', kw: 'nr.v1.kw', mind: 'nr.v1.mind',
    routine: 'nr.v2.routine', picks: 'nr.v2.picks', watch: 'nr.v2.watch', battQ: 'nr.v2.battq',
    deepInput: 'nr.v2.deepinput', blogger: 'nr.v2.blogger', fulltext: 'nr.v2.fulltext'
  };
  /* ⏰ 루틴 시간표 — 이 브라우저 + Supabase family_sync(newsroom_routine_0623) 공유 */
  var ROUTINE = { url: 'https://hiruybkapzuhjrzjoyik.supabase.co', key: 'sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8', table: 'family_sync', code: 'newsroom_routine_0623' };
  var ROUTINE_CATS = [
    { k: 'books', label: '도서', icon: '📚' }, { k: 'stockbooks', label: '주식 도서', icon: '📈' },
    { k: 'economy', label: '경제', icon: '💰' }, { k: 'policy', label: '정책', icon: '🏛️' },
    { k: 'travel', label: '여행', icon: '🧳' }, { k: 'living', label: '생활', icon: '🏠' },
    { k: 'revu', label: '체험단', icon: '🎁' }, { k: 'deals', label: '특가', icon: '🏷️' },
    { k: 'shopping', label: '쇼핑 커넥트', icon: '🛍️' },
    { k: 'moneykw', label: '검색유입 키워드', icon: '💎' },
    { k: 'stock', label: '증시', icon: '📊' }
  ];
  /* ⏰ '다음 순번' 은 지금 시각 기준으로 계산한다.
     정적 자료(data/newsroom_latest.json)의 nextAt 은 마지막 실행 시점 값이라 그대로 쓰면
     과거 시각(예: 12:00)이 화면에 박힌다. 순서는 ① 루틴 시간표의 조사 칸 → ② 1시간 순번
     파이프라인(GitHub Actions · 매시 05분) ③ 자료가 오래됐으면 '실시간 대기'로 알린다. */
  var NR_SHORT = { economy: '경제', policy: '정책', stockbooks: '주식도서', books: '도서', travel: '여행', living: '생활', hotissue: '핫이슈', moneykw: '검색키워드' };
  var NR_RESEARCH_CATS = { economy: 1, policy: 1, stockbooks: 1, books: 1, travel: 1, living: 1, moneykw: 1 };
  function slotMin(t) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : -1; }
  function nextResearchSlot() {
    var now = new Date(), cur = now.getHours() * 60 + now.getMinutes();
    /* 기본값(저장 전) 시간표는 '내 일정'이 아니므로 쓰지 않는다 — 저장한 시간표가 있을 때만 루틴을 따른다 */
    var savedSlots = state.routineSavedAt ? ((state.routine || {}).slots || []) : [];
    var slots = savedSlots.filter(function (s) { return NR_RESEARCH_CATS[s.cat]; })
      .slice().sort(function (a, b) { return slotMin(a.t) - slotMin(b.t); });
    if (slots.length) {
      for (var i = 0; i < slots.length; i++) {
        var m = slotMin(slots[i].t);
        if (m > cur) return { t: slots[i].t, cat: slots[i].cat, label: NR_SHORT[slots[i].cat] || slots[i].cat, inMin: m - cur, tomorrow: 0 };
      }
      var m0 = slotMin(slots[0].t);
      return { t: slots[0].t, cat: slots[0].cat, label: NR_SHORT[slots[0].cat] || slots[0].cat, inMin: 1440 - cur + m0, tomorrow: 1 };
    }
    var rot = ((state.data || {}).research || {}).rotation || {};
    var order = (rot.order && rot.order.length) ? rot.order : ['economy', 'policy', 'stockbooks', 'books', 'travel', 'living'];
    var key = order[(now.getHours() + 1) % order.length] || 'economy';
    var nh = (now.getHours() + 1) % 24;
    return { t: pad2(nh) + ':05', cat: key, label: NR_SHORT[key] || key, inMin: (60 - now.getMinutes()) + 5, tomorrow: nh === 0 };
  }
  function nextResearchText() {
    var n = nextResearchSlot(), st = dataStamp();
    return (st && st.stale ? '실시간 대기 · 다음 ' : '다음 순번 ') + n.label + ' ' + n.t + (n.tomorrow ? ' · 내일' : '');
  }

  /* 🔎 선택 키워드 실측 수집 프록시 — Cloudflare Worker (기사: Google 뉴스 RSS · 블로그: 네이버 검색) */
  var NR_API = 'https://fox-newsroom-search.hwen21c.workers.dev';
  /* 🦊 서버 AI — 개인 Gemini 키가 없을 때 컴퍼니 전체 AI 호출을 맡는다(fox-api content-ai) */
  var SRV_AI = 'https://fox-api.hwen21c.workers.dev/api/content-ai';
  var LIVE_CAT = { economy: 'economy', policy: 'policy', stockbooks: 'stockbooks', books: 'books', travel: 'travel', living: 'living', trend: 'tech_trend', idea: 'tech_idea', plan: 'tech_plan' };
  /* 업무 대시보드 v3 — 공개 읽기(publishable) 키. 개인 자료는 이 브라우저에서만 읽고 저장하지 않는다. */
  var SB = { url: 'https://hiruybkapzuhjrzjoyik.supabase.co', key: 'sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8', table: 'family_sync', code: 'work_dashboard_v3' };

  var DEPTS = [
    { k: 'secretary', icon: '📋', name: '인사팀' },
    { k: 'economy', icon: '📈', name: '금융분석팀' },
    { k: 'tech', icon: '🧪', name: '인재개발팀' },
    { k: 'sales', icon: '🤝', name: '영업부' },
    { k: 'research', icon: '🔎', name: '트렌드 조사팀' },
    { k: 'deep', icon: '🔬', name: '심층 분석팀' },
    { k: 'content', icon: '✍️', name: '미디어 기획팀' },
    { k: 'verify', icon: '🔍', name: '품질검증팀' },
    { k: 'mind', icon: '💚', name: '마음건강센터' },
    { k: 'inbox', icon: '🗂', name: '결재함' },
    { k: 'manual', icon: '📒', name: '매뉴얼' }
  ];
  /* 🗺️ 파이프라인 맵 노드 — 왼쪽 4(지시·수집·영업) / 오른쪽 6(생산·검수·결재) */
  var MAP_L = [{ k: 'secretary', icon: '📋', name: '인사팀' }, { k: 'economy', icon: '📈', name: '금융분석팀' }, { k: 'tech', icon: '🧪', name: '인재개발팀' }, { k: 'sales', icon: '🤝', name: '영업부' }];
  var MAP_R = [{ k: 'research', icon: '🔎', name: '트렌드 조사팀' }, { k: 'deep', icon: '🔬', name: '심층 분석팀' }, { k: 'content', icon: '✍️', name: '미디어 기획팀' }, { k: 'verify', icon: '🔍', name: '품질검증팀' }, { k: 'mind', icon: '💚', name: '마음건강센터' }, { k: 'inbox', icon: '🗂', name: '결재함' }];
  var DEPT_BY = {}; DEPTS.forEach(function (d) { DEPT_BY[d.k] = d; });
  var TOPIC_DEPT = { secretary: 'secretary', economy: 'economy', tech: 'tech', sales: 'sales', research: 'research', deep: 'deep', content: 'content' };

  var FORMS = {
    blog: { key: 'blog', label: '블로그 초안', icon: '📝' },
    shorts: { key: 'shorts', label: '쇼츠 대본', icon: '🎬' },
    plan: { key: 'plan', label: '학습 앱 기획안', icon: '🧩' },
    sum: { key: 'sum', label: '핵심 요약', icon: '🧾' }
  };

  /* ══════════════════════ 📐 분야별 블로그 양식 (스튜디오 v2 LIFE_CATS 기준) ══════════════════════
     스튜디오 v2 의 카테고리 구성(econ·book·deals·revu·life·shopping·travel)을 컴퍼니 6분야로 묶었다.
     blocks = 그 분야 글이 반드시 갖춰야 하는 칸. 품질검증팀이 이 칸을 세어 100점 중 10점을 준다. */
  var BLOG_TPL = {
    econ: {
      key: 'econ', label: '경제·재테크·정책', icon: '💰', short: '결론 선제시 → 왜?(이유) → 비교표·수치 → 계좌·생활 적용 3가지',
      topics: ['economy', 'policy'],
      blocks: [
        { id: 'conclusion', first: true, label: '결론 선제시', re: /결론|핵심|요약|한 줄|정리하면|답은/, make: 'conclusion' },
        { id: 'why', label: '왜?(이유)', re: /왜|이유|배경|원인|때문/, make: 'why' },
        { id: 'table', label: '비교표·수치', re: /표|수치|비교|숫자|지표|지갑/, make: 'table', table: true },
        { id: 'apply', label: '계좌·생활 적용 3가지', re: /적용|계좌|생활|체크|확인할|지갑/, make: 'apply' }
      ],
      prompt: '결론 선제시 → 왜?(이유) → 비교표·수치 → 계좌·생활 적용 순서. 결론은 첫 3줄 안에, 적용은 1) 2) 3) 세 개로 쓴다. 여섯 칸을 억지로 채우지 말고 주제에 맞는 자연스러운 소제목을 지어라. 표는 자료에 비교할 숫자가 있을 때만 만들고 "올해 MM/DD 기준" 같은 날짜 열을 만들지 않는다. [확인 필요]는 정말 모르는 값에만 쓰고 표를 [확인 필요]로 도배하지 않는다.'
    },
    book: {
      key: 'book', label: '도서(주식·투자기법 / 일반)', icon: '📚', noDate: true, short: '책 핵심 3줄 요약 → 내 상황에 대입한 이유 → 밑줄 문장·적용법 → 추천 대상',
      topics: ['stockbooks', 'books'],
      blocks: [
        { id: 'sum3', first: true, label: '책 핵심 3줄 요약', re: /요약|핵심|3줄|세 줄/, make: 'book3' },
        { id: 'mine', label: '내 상황에 대입한 이유', re: /내 상황|대입|적용|왜/, make: 'bookMine' },
        { id: 'line', label: '밑줄 문장·적용법', re: /밑줄|문장|인용|적용법/, make: 'bookLine' },
        { id: 'who', label: '추천 대상', re: /추천|대상|맞는 사람|이런 분/, make: 'bookWho' }
      ],
      prompt: '책 핵심 3줄 요약 → 내 상황에 대입한 이유 → 밑줄 문장·적용법 → 추천 대상 흐름. 요약은 1) 2) 3) 세 줄, 추천 대상은 "이런 분께 / 이런 분은"으로 나눈다. 책·기법 글에는 기준일·"MM/DD 기준"·"뉴스 N건·블로그 M건" 같은 메타 문구를 쓰지 않고, 표에 날짜 열을 만들지 않는다. [확인 필요]는 정말 모르는 값에만 — 표를 [확인 필요]로 도배하지 않는다.'
    },
    deal: {
      key: 'deal', label: '특가·쇼핑 커넥트', icon: '🏷️', short: '한눈에 비교표(가격·핵심 스펙) → 실사용 관점 장단점 → 이런 분께 추천/비추천',
      topics: ['deals', 'shopping', 'shop'],
      blocks: [
        { id: 'table', first: true, label: '한눈에 비교표', re: /비교|표|가격|스펙|한눈/, make: 'dealTable', table: true },
        { id: 'pros', label: '실사용 장단점', re: /장단점|장점|단점|아쉬운|실사용/, make: 'dealPros' },
        { id: 'who', label: '추천/비추천', re: /추천|비추천|이런 분/, make: 'dealWho' }
      ],
      prompt: '한눈에 비교표(가격·핵심 스펙) → 실사용 관점 장단점 → 이런 분께 추천/이런 분은 비추천 순서. 확인되지 않은 가격은 [확인 필요]로 적는다.'
    },
    revu: {
      key: 'revu', label: '리뷰·체험단', icon: '🎁', short: '첫인상·선정 이유 → 핵심 포인트 3가지 → 솔직한 아쉬운 점·꿀팁 → 한 줄 총평',
      topics: ['revu', 'review'],
      blocks: [
        { id: 'first', first: true, label: '첫인상·선정 이유', re: /첫인상|선정|계기|이유|후기/, make: 'revuFirst' },
        { id: 'points', label: '핵심 포인트 3가지', re: /포인트|핵심|3가지/, make: 'revuPoints' },
        { id: 'sorry', label: '아쉬운 점·꿀팁', re: /아쉬|단점|꿀팁|팁/, make: 'revuSorry' },
        { id: 'total', label: '한 줄 총평', re: /총평|한 줄|마무리|결론/, make: 'revuTotal' }
      ],
      prompt: '첫인상/선정 이유 → 핵심 포인트 3가지 → 솔직한 아쉬운 점·꿀팁 → 한 줄 총평 순서. 장점만 늘어놓지 말고 아쉬운 점을 먼저 말한다.'
    },
    life: {
      key: 'life', label: '여행·라이프·생활정보', icon: '🧳', short: '핵심 일정·비용/체크리스트 표 → 동선·준비물 꿀팁 → 주의할 점',
      topics: ['travel', 'living', 'life'],
      blocks: [
        { id: 'table', first: true, label: '일정·비용 체크리스트 표', re: /일정|비용|체크|준비|표/, make: 'lifeTable', table: true },
        { id: 'route', label: '동선·준비물 꿀팁', re: /동선|준비물|코스|꿀팁|순서/, make: 'lifeRoute' },
        { id: 'care', label: '주의할 점', re: /주의|조심|유의|리스크|함정/, make: 'lifeCare' }
      ],
      prompt: '핵심 일정·비용(또는 체크리스트) 표 → 동선·준비물 꿀팁 → 주의할 점 순서. 조건·기간·금액을 앞세우고 확인되지 않은 값은 [확인 필요]로 적는다.'
    },
    tech: {
      key: 'tech', label: '인재개발(기술·AI·교육·게임)', icon: '🧪', short: '핵심 변화 1줄 → 아이·실생활 적용 아이디어 → 바로 써먹을 팁',
      topics: ['tech', 'trend', 'idea', 'plan'],
      blocks: [
        { id: 'change', first: true, label: '핵심 변화 1줄', re: /핵심 변화|변화|한 줄|요약/, make: 'techChange' },
        { id: 'idea', label: '아이·실생활 적용 아이디어', re: /적용|아이디어|활용|우리 아이|실생활/, make: 'techIdea' },
        { id: 'tip', label: '바로 써먹을 팁', re: /팁|써먹|방법|실천/, make: 'techTip' }
      ],
      prompt: '핵심 변화 1줄 → 아이/실생활 적용 아이디어 → 바로 써먹을 팁 순서. 초등·유아 눈높이의 예시를 하나씩 붙인다.'
    }
  };
  var TPL_ORDER = ['econ', 'book', 'deal', 'revu', 'life', 'tech'];

  /* ── 블로거 양식 선택 — 분야 양식 → 프리셋 묶음. 도서는 주식·투자 도서면 stockbook 묶음을 쓴다 ── */
  function bloggerGroupKey(tplKey, pack) {
    var c = (pack && pack.candidate) || {};
    var probe = [c.topicKey || '', c.topicLabel || '', c.title || '', (pack && pack.keyword) || ''].join(' ');
    if (tplKey === 'book') return /stockbooks|주식|투자기법|매매법|차트|수급/.test(probe) ? 'stockbook' : 'book';
    if (tplKey === 'life') return /travel|여행|숙소|호텔|항공|캠핑|호캉스|리조트/.test(probe) ? 'travel' : 'living';
    if (tplKey === 'tech') return 'parenting';
    return tplKey;
  }
  function bloggerByGroup(gk, no) {
    var grp = BLOGGER_PRESETS[gk];
    if (!grp) return null;
    var p = grp.items.filter(function (x) { return String(x.no) === String(no); })[0];
    return p ? Object.assign({ group: gk, groupLabel: grp.label }, p) : null;
  }
  /* 고른 블로거 양식 — '0'이면 쓰지 않음(분야 양식만 적용) */
  function bloggerPick(tplKey, pack) {
    var gk = bloggerGroupKey(tplKey, pack);
    var grp = BLOGGER_PRESETS[gk];
    if (!grp) return null;
    var no = String(sel('content', 'bg_' + gk, '1'));
    if (no === '0') return null;
    return bloggerByGroup(gk, no) || bloggerByGroup(gk, '1');
  }
  function bloggerChipsHtml(tplKey, pack) {
    var gk = bloggerGroupKey(tplKey, pack), grp = BLOGGER_PRESETS[gk];
    if (!grp) return '';
    var cur = String(sel('content', 'bg_' + gk, '1'));
    var items = [{ k: '0', label: '쓰지 않음', icon: '🚫' }].concat(grp.items.map(function (p) {
      return { k: String(p.no), label: p.no + '번 · ' + p.name, icon: '🏆' };
    }));
    var pick = bloggerPick(tplKey, pack);
    return '<div class="bgpick">' +
      chipRow('🏆 인기 블로거 양식 (' + grp.label + ')', items, cur, 'sel', ' data-dept="content" data-key="bg_' + gk + '"') +
      (pick
        ? '<div class="bgprev"><div class="row" style="justify-content:space-between;gap:6px;flex-wrap:wrap"><b>🏆 ' + pick.no + '번 · ' + esc(pick.name) + '</b>' +
          '<span class="badge fox">' + esc(grp.label) + ' · 구성 ' + pick.structure.length + '단계</span></div>' +
          '<div class="small muted" style="margin:3px 0 5px">' + esc(pick.who) + '</div>' +
          '<ol class="tplblocks">' + pick.structure.map(function (x, i) { return '<li><b>' + (i + 1) + '. ' + esc(x) + '</b></li>'; }).join('') + '</ol>' +
          '<div class="small muted">🫧 호흡: ' + esc(pick.rhythm) + '</div>' +
          '<div class="small muted">🔣 기호: ' + esc(pick.symbols.join(' · ')) + '</div>' +
          '<div class="small muted">🗣 말투: ' + esc(pick.voice) + '</div>' +
          '<div class="small muted">⚠️ 주의: ' + esc(pick.rules.join(' · ')) + '</div></div>'
        : '<div class="small muted" style="margin:5px 0 2px">블로거 양식을 쓰지 않습니다 — 분야 양식 순서만 적용합니다.</div>') +
      '</div>';
  }
  /* 블로거 양식 구성 단계가 본문에 살아 있는지 — 소제목·첫 3줄·본문에서 핵심 낱말로 센다 */
  function bgCoverage(body, bg) {
    var heads = diagHeads(body).join(' ');
    var first3 = diagFirst(body, 3).join(' ');
    var plain = diagPlain(body);
    var hay = heads + ' ' + first3 + ' ' + plain;
    var hits = [], miss = [];
    (bg.structure || []).forEach(function (step) {
      var toks = String(step).replace(/[^가-힣A-Za-z0-9]+/g, ' ').split(/\s+/)
        .filter(function (w) { return krLen(w) >= 2; });
      var long = toks.filter(function (w) { return krLen(w) >= 3; });
      var short = toks.filter(function (w) { return krLen(w) === 2; });
      var ok = long.some(function (w) { return hay.indexOf(w) >= 0; }) ||
        short.filter(function (w) { return hay.indexOf(w) >= 0; }).length >= 2;
      if (ok) hits.push(step); else miss.push(step);
    });
    return { hits: hits, miss: miss, ratio: bg.structure.length ? hits.length / bg.structure.length : 1 };
  }

  /* ══════════════════════ 🏆 인기 블로거 양식 (1·2·3번) ══════════════════════
     스튜디오 v2(preview-content-v2.html)의 STYLE_PRESETS 에서 1·2·3번 프리셋의
     구성 뼈대·문단 호흡·기호·말투 DNA 만 그대로 옮겼다(타인 문장 복제 없음).
     분야 양식 아래 칩에서 1·2·3번을 골라 쓰고, 고른 양식이 초안 프롬프트·100점 자가진단·수정본에 들어간다. */
  var BLOGGER_PRESETS = {
    econ: { label: '경제·재테크·정책', items: [
      /* 2026-12-10 — 고정 6칸 소제목 틀·기계적 기호·날짜/[확인 필요] 강제를 걷어냈다(사용자 제보).
         이제 이 양식은 '무엇을 말할지 + 말투·호흡'만 주고, 소제목은 주제에 맞게 AI가 짓는다. */
      { no: 1, name: '하우스마켓', who: '무슨 일이 있었고 내 통장에 어떻게 닿는지를 먼저 풀고, 지금 할 수 있는 일로 닫는 담백한 설명',
        structure: ['지금 내 지갑에 생긴 변화를 한 줄로', '무슨 일이 있었고 언제부터인지 — 확인된 사실만', '내 통장·대출·연금·생활비에 어떻게 닿나', '내 조건으로 계산한 예시(가정이면 가정이라고 밝힌다)', '지금 확인하거나 바꿔 볼 일, 대상에서 빠지는 경우'],
        rhythm: '2~3문장 단락. 조건이 붙는 숫자는 조건과 한 문장 안에 같이 쓴다. 첫 문장이 결론, 뒤에 근거. 소제목은 주제에 맞게 짓는다.',
        symbols: ['> 핵심 한 줄은 인용구로(필요할 때만)', '조건 비교가 필요할 때만 표로', '📌 마지막에 확인할 것'],
        voice: '"~입니다" 담백한 설명체. 단정할 수 없는 것은 조건으로 쓴다(“총급여 5,500만원 이하면”처럼).',
        rules: ['숫자는 자료에 있는 값만 쓴다 — 모르면 그 항목을 빼고 일반 원칙으로 설명한다', '제도·한도는 바뀔 수 있으니 글 끝에 한 줄 안내로 정리한다(예: 금리·한도는 가입 시점에 금융사 공지를 확인)', '내 소득·대출 조건을 지어내지 않는다(예시는 가정이라고 밝힌다)', '"MM/DD 기준"·"발표일·기준일"을 문장마다 붙이지 않는다'] },
      { no: 2, name: '킴찹', who: '어디까지 왔는지 먼저 주고 무엇을 언제 하면 되는지 단계로 훑게 하는 브리핑형 안내',
        structure: ['어디까지 왔는지 한 줄', '무엇이 언제 열리고 언제 마감되는지', '단계별로 지금 할 일', '작년과 달라진 점', '한눈에 보는 표(필요할 때만)와 마지막 한 줄'],
        rhythm: '한 항목 1~2문장. 날짜·기간은 짧게 끊고 같은 형식을 반복한다. 소제목은 주제에 맞게 짓는다.',
        symbols: ['> 요약은 인용구로(필요할 때만)', '일정이 여러 개일 때만 표로', '단계는 1) 2) 3) 또는 불릿으로'],
        voice: '"~예정입니다", "~하시면 됩니다" 안내체. 날짜는 확인된 것만 연·월·일까지.',
        rules: ['일정은 공지·보도로 확인된 것만 쓴다 — 확인 못 한 날짜는 항목을 빼고 "일정은 공지 확인" 한 줄로 끝낸다', '작년 일정과 올해 일정을 섞지 않는다', '마감이 지난 항목은 지났다고 밝힌다'] },
      { no: 3, name: '꿈그림', who: '한도·공제율을 숫자로 비교하고 전략을 목록으로 쌓아 바로 실행하게 하는 계산형 설명',
        structure: ['얼마까지·무엇이 유리한지 한 줄', '알아야 할 개념을 짧게', '숫자 비교 — 한도·공제율·실수령 차이(자료에 있는 값만)', '내 상황에 쓰는 전략 몇 가지(무엇을 → 조건 → 얼마)', '내 경우 계산 예시(가정이면 밝힌다)', '함정과 체크리스트'],
        rhythm: '개념은 짧게, 표 다음엔 해석 2~3문장. 전략은 같은 형식으로 반복한다. 소제목은 주제에 맞게 짓는다.',
        symbols: ['> 결론은 인용구로(필요할 때만)', '숫자를 비교할 때만 표로 — 날짜 열은 만들지 않는다', '📌 체크리스트는 필요할 때만'],
        voice: '"~씩 돌려받습니다", "~가 유리합니다" 계산해 주는 설명체. 과장 없이 금액으로 말한다.',
        rules: ['공제율·한도는 자료에 있는 값만 — 기준연도는 한 번만 밝힌다', '세법·금융 조건은 바뀔 수 있음을 밝히고 확인처를 적는다', '이자·수익률을 보장하지 않는다'] }
    ] },
    book: { label: '도서(일반)', items: [
      { no: 1, name: '별하늘', who: '저자 이력과 내 판단을 교차해 신뢰와 기준을 같이 주는 구성',
        structure: ['책 한 줄 소개(저자·주제)', '핵심 논리 3단', '근거 데이터·사례', '내 판단 — 동의/반대', '한계와 반론'],
        rhythm: '논리 1개 = 문단 1개(3~4문장). 소제목마다 첫 문장이 주장, 뒤에 근거.',
        symbols: ['📌 핵심 논리 3줄 요약', '| 항목 | 책의 주장 | 내 판단 | 표', '💸 숫자·비율은 출처와 시점 병기'],
        voice: '전문 분석형. "~로 판단된다", "조건을 보면". 단정 대신 근거를 먼저 둔다.',
        rules: ['수치는 출처·시점 없이 쓰지 않는다', '저자 주장과 내 해석을 섞지 않는다'] },
      { no: 2, name: '지유', who: '책 정보·추천 독자를 먼저 보여 주고 내 감상과 마무리 인용으로 닫는 정보형 서평',
        structure: ['책이 답하는 질문 한 줄', '책 기본 정보 — 제목·저자·출판사·발매', '이 책을 추천하는 독자 목록(5~7개)', '핵심 내용 3단 요약', '내가 읽고 든 생각 2~3문장', '> 마무리 인용 한 줄'],
        rhythm: '짧은 문장을 줄바꿈으로 끊어 리듬을 만든다. 정보 블록 다음에는 반드시 내 감상 2~3문장.',
        symbols: ['> 도서소개 (출판사 문구)', '- 추천 독자 불릿 5~7개', '표지·목차 사진 자리', '> 마무리 인용구'],
        voice: '"~라고 말한다", "~라고 생각했다" 담담한 서평체. 광고 문구는 인용으로만 두고 내 판단과 섞지 않는다.',
        rules: ['출판사 소개와 내 감상을 표기로 구분한다', '가격·페이지 수는 확인한 값만 쓴다'] },
      { no: 3, name: '수북', who: '저자 일화와 책의 논리를 번호 소제목으로 풀고 마지막에 내 판단을 붙이는 해설형 리뷰',
        structure: ['【 책 제목 _ 저자 】 한 줄 소개', '> 대표 문장 인용', '1. 이 책을 소개하자면(저자 일화)', '2. 내용 리뷰(인물·사건·논리)', '3. 이 책에서 가져갈 것 3가지', '내 판단 — 동의 / 유보'],
        rhythm: '번호 소제목마다 4~6문장. 한 문장을 한 줄로 끊고, 인용은 인용구로 분리해 호흡을 만든다.',
        symbols: ['> 1. / > 2. / > 3. 번호 인용구 소제목', '【 책 제목 _ 저자 】', '* 소제목 강조 *', '-추천사 중- 처럼 출처 표기'],
        voice: '"~라고 합니다", "~조언합니다" 전달체. 저자 말은 인용으로, 내 판단은 "~로 본다"로 구분.',
        rules: ['저자 주장과 내 해석을 문단으로 분리한다', '인용에는 출처(추천사·본문)를 붙인다'] }
    ] },
    stockbook: { label: '도서(주식·투자기법)', items: [
      { no: 1, name: '기법 해설', who: '책·대가의 주장을 진입 기준·손절·비중 규칙으로 번역해 독자가 자기 계좌에 대입하게 만드는 실전 해설',
        structure: ['책·대가의 핵심 주장 한 줄', '실전 기법과 진입 기준 — 조건·수치', '손절·익절·리스크 관리 원칙', '비중 조절과 실전 예시', '초보가 흔히 틀리는 지점과 자료의 한계', '📌 도서·출처 기본 정보'],
        rhythm: '주장 1문장 → 근거 2~3문장 → "그래서 기준은 이 숫자" 1문장으로 끊는다. 수치를 쓴 문장 다음에는 그 수치가 왜 기준인지 한 줄 붙인다.',
        symbols: ['==핵심 기준 문장== 형광펜 3~5곳', '| 구분 | 기준 | 확인할 값 | 표', '> 책·자료 인용(출처 표기)', '📌 도서·출처 기본 정보'],
        voice: '"저자는 ~라고 말한다 / 이 기준을 그대로 쓰면 ~다" 해설체. 단정 대신 조건으로 쓴다.',
        rules: ['책·자료에 없는 수치·종목·수익률을 만들지 않는다 — 모르면 [확인 필요]', '매수·매도 권유·수익 보장·리딩방 유도 금지', '"직장인은 주기를 길게" 같은 대상 독자 일반론으로 분량을 채우지 않는다', '자료 속 사례는 시간 순서로만 재구성한다(없으면 "자료 없음")'] },
      { no: 2, name: '도서 심층 분석', who: '책의 논리를 먼저 세우고, 그 논리가 실제 매매 규칙(진입·청산·비중)으로 바뀌는 지점을 따라가는 심층 분석',
        structure: ['이 책이 답하는 질문', '핵심 논리 3단 — 주장·근거·전제', '논리가 매매 규칙이 되는 지점(진입·청산)', '리스크 관리와 비중', '반론과 자료의 한계', '📌 도서·출처 기본 정보'],
        rhythm: '논리 1개 = 문단 1개(3~4문장). 소제목 첫 문장이 주장이고 뒤에 근거·조건을 붙인다. 인용은 인용구로 분리한다.',
        symbols: ['> 대표 문장 인용(출처 표기)', '| 논리 | 근거 | 내 판단 | 표', '==핵심 기준 문장== 형광펜 3~5곳', '📌 도서·출처 기본 정보'],
        voice: '"~라고 주장한다", "조건을 보면 ~다" 분석체. 저자 주장과 내 해석을 문단으로 나눈다.',
        rules: ['책에 없는 문장을 인용하지 않는다(쪽수는 [확인 필요])', '수치는 출처·시점 없이 쓰지 않는다', '매수·매도 권유·수익 보장 금지', '감상 위주 서평으로 흐르지 않는다 — 기법·기준이 중심이다'] },
      { no: 3, name: '대가 비교', who: '두세 대가·책의 기준을 같은 표에 놓고 무엇이 같고 무엇이 다른지 가려내는 비교형',
        structure: ['비교 대상과 비교 기준', '대가별 진입 기준 비교표', '손절·익절·비중의 차이', '내 계좌에 맞는 조합', '이 비교의 한계와 확인할 것', '📌 도서·출처 기본 정보'],
        rhythm: '대상마다 같은 항목 순서로 2~3문장. 비교표 다음에는 "그래서 무엇이 다른가" 1문단을 반드시 붙인다.',
        symbols: ['| 구분 | A 대가 | B 대가 | 표', '✔ 같은 점 / ✔ 다른 점', '==내 기준으로 고른 한 줄== 형광펜 3곳', '📌 도서·출처 기본 정보'],
        voice: '"A 는 ~, B 는 ~로 갈린다" 비교체. 우열을 단정하지 않고 조건 차이로 설명한다.',
        rules: ['비교 대상의 주장을 섞지 않는다 — 누구 말인지 문장마다 밝힌다', '자료에 없는 대가·책을 끌어오지 않는다', '어느 쪽이 낫다고 단정하지 않는다(조건이 다르다고 쓴다)', '표의 값은 자료에 있는 것만'] }
    ] },
    deal: { label: '특가·쇼핑 커넥트', items: [
      { no: 1, name: '쇼핑 커넥트', who: '독자 고민에서 시작해 고르기 전 체크 → 제품별 실제 후기 인용과 가격 → 상황별 추천 → Q&A로 닫는 구매 가이드',
        structure: ['도입 — 독자가 겪는 고민에 공감하는 2~3줄 + 오늘 볼 제품을 한 줄로', '✔ 고르기 전 체크할 것 — 선택 기준 3~4줄(각 기준마다 왜 중요한지 한 줄)', '제품별 설명 — 핵심 포인트 2~3줄 + 실제 후기 인용(장점 후기 1줄 · 아쉬운 점/단점 후기 1줄) + ✔ 가격/할인/평점·스펙(미확인은 [확인 필요]) + 👉 [구매 링크 자리]', '✔ 상황별 추천 정리 — 이 조건이면 이 제품(3~4줄) + 글쓴이의 한 줄 생각', 'Q&A 2개 + 가격·행사 기준일 안내 한 줄'],
        rhythm: '문단은 2~3문장으로 짧게. 제품마다 같은 순서(포인트 → 후기 → 가격 → 링크)를 반복해 비교가 눈에 들어오게 한다. 표는 제품 비교 1개.',
        symbols: ['✔ 고르기 전 체크할 것', '| 제품 | 가격 | 평점·스펙 | 이런 사람에게 | 표', '“후기 인용” — 출처(판매처·블로그)', '👉 [구매 링크 자리]', 'Q. …? / A. …'],
        voice: '객관 비교 큐레이션. ~입니다체로 담백하게. 취향과 조건을 나눠 말하고, 안 써본 제품을 써본 것처럼 쓰지 않는다.',
        rules: ['가격·할인·평점·스펙은 확인 시점을 붙이고, 확인 안 된 값은 [확인 필요]로 둔다', '실제 후기 인용은 [참고 자료]에 있는 문장만 쓰고 출처(판매처·블로그)를 밝힌다', '안 써본 제품을 1인칭 사용 후기(써봤다·내돈내산)로 쓰지 않는다', '구매 링크는 [구매 링크 자리]로만 두고 없는 URL을 만들지 않는다', '광고·제휴가 포함될 수 있음을 도입 또는 마무리에 한 줄로 밝힌다'] },
      { no: 2, name: '가격 먼저', who: '같은 기준의 가격·스펙 표를 먼저 놓고, 싼 이유와 비싼 이유를 짚어 고르게 하는 비교형',
        structure: ['한 줄 결론 — 예산별로 무엇이 유리한가', '같은 기준 비교표 — 가격·용량/사이즈·소모품비·배송·평점', '싼 제품의 이유 / 비싼 제품의 값어치', '실제 후기에서 갈리는 지점(장점·아쉬운 점 각 1줄, 출처 표기)', '상황별 추천 + 구매 전 확인(배송·반품·인증)', '가격 확인 기준일 한 줄'],
        rhythm: '표 → 해석 2문장 → 다음 항목. 숫자는 단위와 조건을 함께 쓴다.',
        symbols: ['> 한 줄 결론', '| 제품 | 가격 | 용량 | 배송 | 평점 | 표', '✔ 이 가격이면 이걸', '📌 구매 전 확인'],
        voice: '계산해 주는 설명체. “이 조건이면 ~가 유리합니다”로 쓴다.',
        rules: ['표시가와 실제 결제 총액을 구분한다', '가격·평점은 확인 시점을 붙인다', '안 써본 제품을 후기형으로 쓰지 않는다'] },
      { no: 3, name: '상황별 추천', who: '독자 상황을 3~4가지로 나눠 각 상황에 맞는 제품만 골라 주는 선택 가이드',
        structure: ['독자 상황 3~4가지로 나누기(예산·공간·사용 목적)', '상황마다 추천 제품 1개 — 이유 2줄 + 가격·스펙', '실제 후기 인용(장점·아쉬운 점 각 1줄, 출처 표기)', '공통으로 확인할 것(배송·반품·인증·소모품)', 'Q&A 2개 + 가격·행사 기준일'],
        rhythm: '상황 소제목마다 같은 형식(추천 → 이유 → 가격 → 후기)으로 짧게 반복한다.',
        symbols: ['✔ 이런 상황이면', '👉 [구매 링크 자리]', '| 상황 | 추천 | 가격 | 이유 | 표', 'Q. …? / A. …'],
        voice: '옆에서 골라 주는 안내체. 단정보다 조건으로 말한다.',
        rules: ['확인 안 된 가격·평점은 [확인 필요]로 둔다', '상황에 맞지 않는 제품을 억지로 추천하지 않는다', '안 써본 제품을 1인칭 후기로 쓰지 않는다'] }
    ] },
    revu: { label: '리뷰·체험단', items: [
      { no: 1, name: '콩콩이', who: '몇 개월 써 본 뒤 장점을 항목별로 쌓고 아쉬운 점·총평으로 닫는 실사용 후기',
        structure: ['한 줄 결론 — 얼마나 써 보고, 살 만한가', '왜 샀나 — 구매 계기와 기대', '구성·스펙 — 확인된 것만', '장점 항목별 3~5개(손잡이·세척·소음 등, 각 2~3문장)', '아쉬운 점 — 실제로 겪은 것', '이런 사람에게 / 이런 사람에겐 아쉬움'],
        rhythm: '사진 → 설명 → 다음 항목. 항목마다 짧은 소제목, 문단은 2~3문장.',
        symbols: ['> 한 줄 결론', '✔ 장점 항목 소제목', '⚠️ 아쉬운 점', '📌 구매 전 확인'],
        voice: '"~더라고요", "저는 ~했어요" 1인칭 후기체. 장점도 단점도 같은 온도로.',
        rules: ['내가 실제로 써 본 것만 1인칭으로 쓴다', '가격·스펙은 확인한 값·시점을 붙인다', '협찬·체험단이면 첫머리에 그 사실을 밝힌다'] },
      { no: 2, name: '또또맘', who: '어디서 얼마에 샀는지부터 언박싱·장점·단점 목록까지 한 편에 담는 구매 기록형',
        structure: ['구매 정보 — 어디서·얼마에·언제 도착', '스펙·사이즈 표', '언박싱 첫인상', '장점 목록 5~6개(번호로, 한 줄씩)', '단점 목록 3~4개(번호로, 한 줄씩)', '결론 — 그래도 쓸 만한가'],
        rhythm: '짧은 문장 위주. 목록은 같은 길이로 끊고 사이에 사진 자리.',
        symbols: ['> 구매 정보 박스(판매처·가격·도착일)', '| 사이즈 | 용량 | 무게 | 표', '장점 1. 2. 3.', '단점 1. 2. 3.', '☑️ 결론'],
        voice: '"~임", "~더라" 가벼운 후기체. 금액·날짜만은 정확하게.',
        rules: ['구매처·가격은 실제 결제 기준으로 쓴다', '안 사본 제품을 써본 것처럼 쓰지 않는다', '단점을 빼지 않는다'] },
      { no: 3, name: '소현', who: '내가 보는 기준을 먼저 말하고, 직접 시험해 본 장면과 추천 대상으로 닫는 구성',
        structure: ['내가 이 물건을 고를 때 보는 기준 3가지', '이번에 이걸 고른 이유', '구성과 첫인상', '직접 시험해 본 것 — 새는지·세척은 어떤지', '오래 쓴 뒤 달라진 점', '이런 사람에게 권한다'],
        rhythm: '한 문장 한 줄로 끊는 호흡. 감탄은 글당 두 번까지, 사진 자리로 문단을 나눈다.',
        symbols: ['> 내 기준 3가지', '🔎 직접 시험한 것', '✔ 추천 / ✔ 비추천', '📌 오래 쓰려면'],
        voice: '"~였음", "~하는 편" 가벼운 1인칭. 판단은 취향과 성능을 나눠 말한다.',
        rules: ['취향 차이와 성능 차이를 구분한다', '가격·스펙은 확인 시점을 붙인다', '체험단·협찬 여부를 밝힌다'] }
    ] },
    travel: { label: '여행·라이프', items: [
      { no: 1, name: '냥이유', who: '숙소를 구관/신관으로 나눠 비교하고, OTA별 실가격 표로 끝내는 구성',
        structure: ['한 줄 결론 — 누구에게·얼마에 맞는 숙소인지', '위치·이동(차로 몇 분·주차)', '객실 비교 — 구관 vs 신관, 사진 자리 먼저', '실가격 비교표(같은 날짜·같은 인원)', '아이·가족 동선 체크', '솔직한 아쉬운 점 2가지와 재방문 의사'],
        rhythm: '짧은 문단 2~3문장. 사진 → 설명 → 표 순서로 끊고, 표 앞에서 결론을 한 줄 먼저 말한다.',
        symbols: ['첫 문단은 결론 한 줄을 인용구(>)로', '📌 예약 전 확인 — 불릿 2~3개', '| 구분 | OTA A | OTA B | 직접 예약 | 실가격 표', '✔ 좋았던 점 / ✔ 아쉬운 점'],
        voice: '"~더라고요", "솔직히", "이 정도면" 같은 구어체. 감탄사는 글당 두 번까지. 금액은 조건(날짜·인원)과 항상 같이 쓴다.',
        rules: ['가격은 날짜·인원 조건 없이 쓰지 않는다', '직접 가지 않은 곳을 후기형 1인칭으로 쓰지 않는다'] },
      { no: 2, name: 'Erin쌤', who: '할인·쿠폰 조건을 확인한 날짜와 함께 먼저 풀고, 숙소별 체감 할인액을 계산해 주는 구성',
        structure: ['오늘 기준 확인된 결론 — 지금 어디서 받을 수 있나', '쿠폰 조건 3가지 체크(1인 1매·해당 플랫폼만·결제 기한)', '한 숙소 2박 vs 나눠 예약 — 계산 예시', '가격대별 추천 숙소 2~3곳(내가 묵은 곳 우선)', '표시 최저가와 실제 총액의 차이 경고', '내 일정이면 이렇게 — 마무리'],
        rhythm: '2~3문장 단락으로 문제 → 계산 → 결론. 소제목마다 번호(1. 2. 3.)를 인용구로 달고 사진을 먼저 둔다.',
        symbols: ['> 1. 소제목(번호 인용구)', '사진 자리 먼저 → 설명은 그 아래', '📌 쿠폰 조건 체크 3개', '| 숙소 | 표시 최저가 | 2박 총액 | 쿠폰 적용가 | 표', '🙌 마무리 한 줄'],
        voice: '"~였어요", "직접 확인해 보니", "체감이 커요" 담백한 안내체. 할인율 자랑보다 내 경우 얼마인지를 먼저.',
        rules: ['쿠폰·할인 조건에는 확인한 날짜를 붙인다', '묵지 않은 숙소를 후기형 1인칭으로 쓰지 않는다'] },
      { no: 3, name: '멜리', who: '이동수단을 시간·가격으로 비교하고 옵션별 티켓을 표로 끊어 바로 예약하게 만드는 실무형',
        structure: ['한 줄 결론 — 무엇이 가장 빠른가(소요 시간)', '다른 수단과 비교(버스·일반 전철)', '옵션별 가격·이용 조건', '타는 법 순서(어디서 타고 어디서 내리는지)', '주의할 점 — 날짜·좌석 옵션', '예약 링크 자리와 마무리'],
        rhythm: '한 문장을 한 줄로 끊는 호흡. 문단은 2~4줄. 사진 → 한 줄 설명 → 다음 사진으로 리듬을 유지한다.',
        symbols: ['> 옵션별 티켓 가격', '1️⃣ 2️⃣ 3️⃣ 번호 단계', '| 옵션 | 가격 | 이용 조건 | 표', '💚 짧은 감탄 한 줄(글당 두 번까지)'],
        voice: '"~이에요", "~하시는 게 좋아요", "~거든요" 친절한 존댓말. 가격은 "○원부터"로 시작점을 밝힌다.',
        rules: ['소요 시간·가격은 확인한 값만 쓴다', '광고·제휴 링크를 넣으면 광고임을 밝힌다'] }
    ] },
    living: { label: '생활정보', items: [
      { no: 1, name: '또블리', who: '후보를 같은 기준으로 나란히 놓고 체크리스트로 걸러 조건별 추천으로 닫는 스펙 비교 큐레이션형',
        structure: ['한 줄 결론 — 누구에게 맞는 선택인지', '고르기 전 체크리스트 5개(항목마다 한 줄 이유)', '후보 3~5개 스펙·가격 비교표(같은 기준)', '상황별 추천 — 이 조건이면 이걸', '가격·조건 확인 시점과 주의'],
        rhythm: '짧은 문단 2~3문장. 표 앞에서 결론을 한 줄 먼저 말하고, 표 뒤에 해석 2문장을 붙인다.',
        symbols: ['> 한 줄 결론 인용구', '✔ 체크리스트 5개', '| 항목 | A | B | C | 표', '📌 이 조건이면 이걸'],
        voice: '"~입니다", "~가 유리합니다" 담백한 안내체. 취향과 조건을 나눠 말한다.',
        rules: ['가격·스펙은 확인 시점을 붙인다', '안 써본 제품을 1인칭 사용 후기로 쓰지 않는다', '확인되지 않은 수치·인증을 만들지 않는다'] },
      { no: 2, name: '경제그린', who: '대상·기간·금액·방법을 조건표로 먼저 주고 내 경우에 대입해 지금 할 일로 닫는 지원금·일정형',
        structure: ['한 줄 결론 — 무엇이 언제까지인지', '조건표(대상 | 기간 | 금액 | 방법)', '내 경우엔 — 조건 대입한 한 문단', '지금 할 일 1·2·3', '놓치기 쉬운 예외와 문의처'],
        rhythm: '표 → 해석 2문장 → 불릿. 날짜는 연·월·일까지, 금액은 단위와 함께 쓴다.',
        symbols: ['> 한 줄 결론', '| 대상 | 기간 | 금액 | 방법 | 표', '✅ 해당 / ❌ 제외', '📅 마감일 강조'],
        voice: '"~하시면 됩니다" 안내체. 조건을 단정하지 않고 “이 조건이면”으로 쓴다.',
        rules: ['마감이 지난 일정은 지났다고 밝힌다', '확인 못 한 금액·날짜는 [확인 필요]로 둔다', '작년 제도와 올해 제도를 섞지 않는다'] },
      { no: 3, name: '도치맘', who: '준비물 → 1·2·3단계 → 자주 하는 실수로 이어지는 실용 꿀팁 3단계형',
        structure: ['한 줄 결론 — 무엇이 얼마나 편해지나', '준비물(집에 있는 것 우선)', '1·2·3단계 — 한 단계에 한 동작', '자주 하는 실수와 주의', '하기 전 / 하고 난 뒤 비교'],
        rhythm: '한 단계는 두 문장 이내. 단계마다 “왜 이렇게 하는지” 한 줄을 붙인다.',
        symbols: ['> 결론 한 줄', '1️⃣ 2️⃣ 3️⃣ 단계', '📌 준비물', '✔ 전 / ✔ 후'],
        voice: '"~하면 돼요", "저는 이렇게 해요" 말하듯 한 호흡. 과장 없이.',
        rules: ['효과·소요 시간은 확인된 범위에서만 쓴다', '없는 제품명·가격을 만들지 않는다', '안전 주의(재질·화상·어린이)를 빼지 않는다'] }
    ] },
    parenting: { label: '인재개발(기술·AI·교육·게임)', items: [
      { no: 1, name: '라후맘이일린', who: '부모 입장과 아이 입장을 나눠 쓰고 위치·시간·요금 표로 마무리하는 구성',
        structure: ['한 줄 요약 — 누구에게 맞는 곳인지 + 아이 나이', '✔ 부모 입장 — 주차·비용·대기', '✔ 아이 입장 — 재미·안전·집중 시간', '🚗 위치 · ⏰ 이용시간 · 💸 요금 표', '아쉬운 점과 준비물 팁'],
        rhythm: '부모/아이 시점을 나눠 각 3줄 이내. 마지막은 표로 정리한다.',
        symbols: ['✔ 부모 입장', '✔ 아이 입장', '| 구분 | 내용 | 표', '📌 준비물(간식·여벌옷·물티슈)'],
        voice: '"우리 애 기준으로는", "이건 꼭 챙기세요" 엄마 후기 말투. 아이 나이를 먼저 밝힌다.',
        rules: ['아이 나이 기준을 반드시 적는다', '안전·요금은 확인된 것만 쓴다'] },
      { no: 2, name: '째토리', who: '아이 나이를 먼저 밝히고 입장료·할인 → 체험 → 카페 순서로 후기를 쌓는 동행 후기',
        structure: ['아이 나이 + 방문 날짜·상황', '위치·운영시간·전화 정보 박스', '입장료와 예약 할인 팁', '무엇을 했나(체험 순서)', '아이 반응과 부모 관점', '아쉬운 점·준비물'],
        rhythm: '한 문장을 한 줄로. 감탄·이모지를 문장 끝에 붙이고 사진 자리로 끊는다.',
        symbols: ['> 장소 정보 박스(주소·시간·전화)', '💡 할인 꿀팁', '> 가격 인용구', '📌 준비물'],
        voice: '"~했어요", "~더라고요" 엄마 후기체. 아이 나이와 반응을 먼저 배치한다.',
        rules: ['아이 나이 기준을 반드시 적는다', '요금·운영시간은 확인한 날짜와 함께'] },
      { no: 3, name: '로로네테이블', who: '월령별 발달을 먼저 정리하고 추천 장난감과 집에서 하는 놀이를 목록으로 주는 정보형',
        structure: ['한 줄 요약 — 이 시기에 무엇이 바뀌나', '> 한눈에 보는 핵심정리', '월령별 발달 특징', '추천 장난감 4~5개(이름 + 이유)', '집에서 하는 놀이 3가지', '주의할 점'],
        rhythm: '짧은 문장 위주, 목록은 같은 형식으로. 인용구로 요약을 먼저 주고 본문으로 내려간다.',
        symbols: ['> 💡 한눈에 보는 핵심정리 ✅', '1️⃣ 2️⃣ 3️⃣ 놀이 단계', '- 장난감 이름 + 이유', '📌 주의'],
        voice: '"~하죠", "~정리해 볼게요" 안내체. 단정 대신 "아이마다 달라요"를 붙인다.',
        rules: ['발달 시기는 개인차를 밝힌다', '안전 주의를 함께 적는다'] }
    ] },
  };
  function tplByKey(k) { return BLOG_TPL[k] || BLOG_TPL.econ; }
  /* 주제 팩의 topicKey·키워드로 분야를 고른다. 사용자가 [분야 양식] 칩으로 바꾸면 그 값이 우선. */
  function tplAuto(pack) {
    var c = (pack && pack.candidate) || {};
    var key = String(c.topicKey || '');
    var probe = [key, c.topicLabel || '', c.title || '', pack && pack.keyword || ''].join(' ');
    if (/economy|policy/.test(key)) return 'econ';
    if (/stockbooks|books/.test(key)) return 'book';
    if (/travel|living/.test(key)) return 'life';
    if (/revu|review/.test(key)) return 'revu';
    if (/deals|shopping|shop/.test(key)) return 'deal';
    if (/tech|trend|idea|plan/.test(key)) return 'tech';
    if (/주식|증시|금리|환율|물가|세금|연금|대출|청약|지원금|정책|재테크|예산/.test(probe)) return 'econ';
    if (/책|도서|서평|저자|베스트셀러|출간|매매법|투자법/.test(probe)) return 'book';
    if (/특가|할인|쇼핑|가격|스펙|핫템|상품/.test(probe)) return 'deal';
    if (/리뷰|체험단|후기|내돈내산/.test(probe)) return 'revu';
    if (/AI|인공지능|기술|교육|게임|학습|앱|에듀테크/.test(probe)) return 'tech';
    return 'life';
  }
  function tplCur(pack) {
    var pick = sel('content', 'cat', 'auto');
    return tplByKey(pick === 'auto' ? tplAuto(pack) : pick);
  }

  var state = {
    data: null, tab: 'secretary', busy: false, cards: [], manuals: null, likes: {},
    theme: 'dark', sel: {}, deepSel: null, topic: null, lastRun: {}, model: 'gemini-3.5-flash',
    dataError: '', loading: true, runMsg: '', runBusy: false, verifyBusy: false, verifyBusyId: '', revuQ: '', shopQ: '', lastCardId: '', kw: {},
    activity: {}, activityDone: {}, fails: [], lastOkAt: {}, saju: null, curDept: '', mind: null, cardView: {},
    ticker: null, tickerAt: 0, tickerErr: '',
    fin: null, finAt: 0, finErr: '', finOpen: null,
    debate: { q: '', busy: false, step: 0, err: '', facts: null, res: null, engine: '', at: 0 },
    gradar: { busy: false, data: null, at: 0, err: '', res: null, resBusy: false, resErr: '', resEngine: '' },
    picks: {}, pickCard: '',
    deepInput: null, deepLive: null, deepBusy: false, deepPick: {}, deepSend: null,
    fullTexts: {}, fullBusy: false, fullNote: '',
    batt: null, battQ: '', battHits: null, battPapers: null, battWeb: null, battAsk: null, battBusy: false, battErr: '',
    routine: null, routineSavedAt: 0, routineMsg: '', routineBusy: false,
    salesTab: 'campaign', revu: null, revuErr: '', revuAt: 0, revuPick: '', revuDraft: {}, revuQ2: '', revuBusy: false,
    mall: null, mallErr: '', mallLoading: false, mallQ: '',
    wd: null, wdSending: false, secForm: { kind: 'todo', title: '', date: '', time: '' }
  };

  /* ────────────────────────── 유틸 ────────────────────────── */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsJson(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsJsonSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var toastT = null;
  function toast(msg, ms) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('on'); }, ms || 2600);
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function mmdd(s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? (+m[2]) + '/' + m[3] : ''; }
  function timeAgo(iso) {
    if (!iso) return '';
    var t = Date.parse(iso); if (!t) return '';
    var d = Math.round((Date.now() - t) / 60000);
    if (d < 1) return '방금';
    if (d < 60) return d + '분 전';
    if (d < 1440) return Math.round(d / 60) + '시간 전';
    return Math.round(d / 1440) + '일 전';
  }
  function deptName(k) { return (DEPT_BY[k] || {}).name || k; }

  /* 마크다운-lite (제목·목록·표·인용·굵게·출처 배지) */
  function inline(s) {
    return esc(s)
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, function (_, t, u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + t + '</a>'; })
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[S(\d+)\]/g, '<span class="pill">S$1</span>');
  }
  function md(src) {
    var lines = String(src || '').split(/\r?\n/), out = [], list = null, tbl = null;
    function closeList() { if (list) { out.push('</' + list + '>'); list = null; } }
    function closeTbl() {
      if (tbl) {
        var body = tbl.rows.map(function (r, i) {
          var tag = i === 0 ? 'th' : 'td';
          return '<tr>' + r.map(function (c) { return '<' + tag + '>' + inline(c) + '</' + tag + '>'; }).join('') + '</tr>';
        }).join('');
        out.push('<div class="tw"><table>' + body + '</table></div>');
        tbl = null;
      }
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i], t = ln.trim();
      /* 표 — 머리글에 | 를 쓴 줄은 앞 | 가 없어도(모델이 흔히 그렇게 쓴다) 표로 본다 */
      if (/^\|/.test(t) || (t.match(/\|/g) || []).length >= 2) {
        var cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (x) { return x.trim(); });
        if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) continue;
        closeList(); if (!tbl) tbl = { rows: [] }; tbl.rows.push(cells); continue;
      }
      closeTbl();
      if (!t) { closeList(); continue; }
      var h = /^(#{1,4})\s+(.*)$/.exec(t);
      if (h) { closeList(); out.push('<h4>' + inline(h[2]) + '</h4>'); continue; }
      if (/^[-*]\s+/.test(t)) {
        if (!list) { list = 'ul'; out.push('<ul>'); }
        out.push('<li>' + inline(t.replace(/^[-*]\s+/, '')) + '</li>'); continue;
      }
      if (/^\d+\)\s+/.test(t)) {
        if (list !== 'ol') { closeList(); list = 'ol'; out.push('<ol>'); }
        out.push('<li>' + inline(t.replace(/^\d+\)\s+/, '')) + '</li>'); continue;
      }
      closeList();
      if (/^>\s?/.test(t)) { out.push('<blockquote>' + inline(t.replace(/^>\s?/, '')) + '</blockquote>'); continue; }
      if (/^(-{3,}|\*{3,})$/.test(t)) { out.push('<hr>'); continue; }
      out.push('<p>' + inline(t) + '</p>');
    }
    closeList(); closeTbl();
    return out.join('');
  }

  /* ────────────────────────── 저장 ────────────────────────── */
  function saveCards() { lsJsonSet(LS.cards, state.cards.slice(0, 80)); }
  function saveManuals() { lsJsonSet(LS.manuals, state.manuals); }
  function loadLocal() {
    state.cards = lsJson(LS.cards, []) || [];
    state.likes = lsJson(LS.likes, {}) || {};
    state.theme = themeOf(lsGet(LS.theme, '') || lsGet('nr.v1.theme', 'dark'));
    state.fails = lsJson(LS.fail, []) || [];
    state.lastOkAt = lsJson(LS.ok, {}) || {};
    state.saju = lsJson(LS.saju, null);
    state.model = lsGet(LS.model, 'gemini-3.5-flash') || 'gemini-3.5-flash';
    state.sel = lsJson(LS.sel, {}) || {};
    state.deepSel = lsGet(LS.deepSel, '') || null;
    state.topic = lsJson(LS.topic, null);
    state.manuals = normalizeManuals(lsJson(LS.manuals, null));
    state.kw = lsJson(LS.kw, {}) || {};
    state.deepInput = lsJson(LS.deepInput, null) || null;   /* 내가 넘긴 심층 주제 — 새로고침해도 정적 후보에 갇히지 않게 */
    state.fullTexts = lsJson(LS.fulltext, {}) || {};        /* 📄 원문 본문 캐시 — 링크별로 한 번만 읽는다 */
    state.picks = lsJson(LS.picks, {}) || {};               /* 체크한 항목 — 새로고침 뒤에도 선택 수가 그대로 보이게 */
    state.mind = null;   /* 💚 마음건강센터 대화는 처음 쓸 때 LS 에서 읽는다 */
  }
  function normalizeManuals(m) {
    m = m && typeof m === 'object' ? m : {};
    m.company = Array.isArray(m.company) ? m.company : [];
    m.dept = m.dept && typeof m.dept === 'object' ? m.dept : {};
    m.overrides = m.overrides && typeof m.overrides === 'object' ? m.overrides : {};
    m.disabled = Array.isArray(m.disabled) ? m.disabled : [];
    m.next = typeof m.next === 'number' && m.next > 7 ? m.next : 8;
    return m;
  }
  function nextRuleId() {
    var n = state.manuals.next || 8; state.manuals.next = n + 1;
    return 'L' + (n < 10 ? '0' + n : n);
  }

  /* ────────────────────────── 자료 ────────────────────────── */
  function loadData(force) {
    state.loading = true; state.dataError = '';
    var url = './data/newsroom_latest.json' + (force ? '?ts=' + Date.now() : '');
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (!j || j.schema !== 'fox-newsroom/v1') throw new Error('스키마 불일치');
        state.data = j; state.loading = false;
        if (!state.deepSel && j.deep) {
          /* 정적 deep.selected 는 도서 후보일 때가 많다 — 분야가 고른 후보(도서 제외)를 먼저 연다 */
          var cs = (j.research || {}).candidates || [];
          var pref = cs.filter(function (c) { return c.topicKey !== 'books' && c.topicKey !== 'stockbooks'; })[0] || cs[0];
          state.deepSel = (pref || {}).id || (j.deep.selected || {}).id;
        }
        if (!state.topic && j.content && j.content.topic) state.topic = { keyword: j.content.keyword, title: j.content.topic, candidateId: (j.deep.selected || {}).id };
        render(); return j;
      })
      .catch(function (e) {
        state.loading = false; state.dataError = String((e && e.message) || e);
        render(); return null;
      });
  }

  function dataStamp() {
    var d = state.data; if (!d) return null;
    var t = Date.parse(d.generatedAt || ''); var ageMin = t ? Math.round((Date.now() - t) / 60000) : 9999;
    return { text: '실측 ' + (d.generatedAtKst || ''), stale: ageMin > 180, ageMin: ageMin };
  }

  /* ────────────────────────── 상단 · 탭 ────────────────────────── */
  function renderHeader() {
    var st = dataStamp();
    var chip = $('#stampChip');
    if (chip) {
      if (state.loading) { chip.className = 'chip'; chip.textContent = '자료 확인 중…'; }
      else if (!state.data) { chip.className = 'chip stale'; chip.textContent = '⚠️ 실측 자료 없음'; }
      else { chip.className = 'chip ' + (st.stale ? 'stale' : 'live'); chip.textContent = (st.stale ? '⏳ ' : '🟢 ') + st.text; }
    }
    var ki = $('#kpiInbox'), kd = $('#kpiDone'), ke = $('#kpiErr');
    var pn = pendingN(), dn = doneN(), en = failsIn(86400e3).length, hot = has429();
    if (ki) { ki.innerHTML = '결재 대기 <b>' + pn + '</b>'; ki.className = 'chip kpi' + (pn ? ' need' : ''); }
    if (kd) { kd.innerHTML = '보관/완료 <b>' + dn + '</b>'; kd.className = 'chip kpi'; }
    if (ke) { ke.innerHTML = '오류/한도 <b>' + (hot ? '⚠️ ' : '') + en + '</b>'; ke.className = 'chip kpi' + (hot ? ' bad' : (en ? ' need' : '')); }
    applyTheme();
    syncMapSeg();
  }

  function renderTabs() {
    var host = $('#tabs'); if (!host) return;
    host.innerHTML = DEPTS.map(function (d) {
      var n = 0;
      if (d.k === 'inbox') n = state.cards.filter(function (c) { return c.status === '대기'; }).length;
      return '<button type="button" class="tab" role="tab" data-act="tab" data-tab="' + d.k + '" aria-selected="' + (state.tab === d.k) + '">' +
        '<span aria-hidden="true">' + d.icon + '</span><span class="n">' + d.name + '</span>' +
        (n ? '<span class="badge">' + n + '</span>' : '') + '</button>';
    }).join('');
  }

  /* ── 7일 기록(이 브라우저) — 결재·스튜디오 전송한 주제/링크를 다시 쓰지 않는다 ── */
  function pubHistory() {
    var all = lsJson('nr.v1.pubhistory', []) || [];
    var cut = Date.now() - 7 * 86400000;
    return all.filter(function (e) { return e && e.at && Date.parse(e.at) >= cut; });
  }
  function pubSeen() {
    var urls = {}, kws = {};
    pubHistory().forEach(function (e) {
      (e.urls || []).forEach(function (u) { if (u) urls[u] = 1; });
      if (e.keyword) kws[e.keyword] = 1;
    });
    return { urls: urls, kws: kws, count: pubHistory().length };
  }
  function pubAdd(o) {
    var all = lsJson('nr.v1.pubhistory', []) || [];
    all.push(Object.assign({ at: new Date().toISOString() }, o));
    var cut = Date.now() - 7 * 86400000;
    all = all.filter(function (e) { return e && e.at && Date.parse(e.at) >= cut; }).slice(-200);
    lsJsonSet('nr.v1.pubhistory', all);
  }

  /* ────────────────────────── 카드 ────────────────────────── */
  function mkCard(o) {
    if (o && !o.kw) { try { o.kw = kwOf(o); } catch (e) {} }
    var c = Object.assign({
      id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      at: new Date().toISOString(), status: '대기', likes: 0
    }, o);
    state.cards.unshift(c);
    if (state.cards.length > 80) state.cards = state.cards.slice(0, 80);
    saveCards(); state.lastCardId = c.id;
    /* ✅ 그 부서가 다시 일을 끝냈다 — 규칙엔진 대체본이 아닐 때만 '성공'으로 친다 */
    if (c.dept && !c.ruleFallback && c.badge !== '규칙엔진' && c.generatedBy !== '규칙엔진') okMark(c.dept);
    actDone(c.dept);
    render();
    return c;
  }

  function badgeOf(card) {
    if (card.score) return scoreBadgeOf(card.score);
    if (card.verify && card.verify.badge) {
      var bad = card.verify.status === 'pass';
      return '<span class="badge ' + (bad ? 'ok' : 'warn') + '">' + esc(card.verify.badge) + '</span>';
    }
    if (card.badge) return '<span class="badge ' + esc(card.badgeTone || 'info') + '">' + esc(card.badge) + '</span>';
    return '';
  }

  function scoreBadgeOf(s) {
    if (!s) return '';
    var tone = s.after >= DIAG_LINE ? 'ok' : (s.after >= 70 ? 'warn' : 'bad');
    var txt;
    if (s.stage === 'media') txt = '🔍 ' + s.after + '점 · 검수 전';
    else if (s.stage === 'verify') txt = '🔍 ' + s.before + '점 → ' + s.after + '점';
    else txt = s.tried
      ? ('🔍 ' + s.before + '점 → ' + s.after + '점' + (s.after > s.before ? ' · 자동 보완 1회' : ' · 보완 1회(점수 유지)'))
      : ('🔍 ' + s.after + '점 · 1차 통과');
    return '<span class="badge ' + tone + '">' + esc(txt) + '</span>';
  }

  /* 100점 자가진단 표 — 카드 안에서 접었다 펼 수 있다 */
  function scorePanelHtml(card, noToggle) {
    var s = card.score; if (!s) return '';
    var viewingDraft = !!(card.draft && state.cardView[card.id] === 'draft');
    var g = s.after >= DIAG_LINE ? 'good' : (s.after >= 70 ? 'mid' : 'bad');
    var h = '<div class="diagbox">' +
      '<div class="diagtop"><div class="dial ' + g + '"><b>' + s.after + '</b><span>/100</span></div>' +
      '<div class="dmeta"><b>' + (s.stage === 'media' ? '1차 초안 자가진단' : (s.stage === 'verify' ? '2차 수정본 · ' + esc(s.by || '규칙') + ' 보완' : (s.tried ? ('자동 보완 1회 · ' + esc(s.by || '규칙') + (s.after > s.before ? '' : ' (점수 유지)')) : '1차 통과'))) + '</b>' +
      '<span>' + esc(card.tplKey ? tplByKey(card.tplKey).icon + ' ' + tplByKey(card.tplKey).label + ' 양식' : '블로그 양식') + ' · 기준 ' + DIAG_LINE + '점' +
      (s.tried ? ' · 초안 ' + s.before + ' → 수정본 ' + s.after + '점' : '') + '</span></div>' +
      (card.draft && !noToggle ? '<button type="button" class="btn sm" data-act="cardView" data-id="' + card.id + '" aria-pressed="' + viewingDraft + '">' +
        (viewingDraft ? '✅ 수정본 보기' : '📄 초안(수정 전) 보기') + '</button>' : '') +
      '</div>';
    if (viewingDraft) h += '<div class="banner warn" style="margin:6px 0 2px">지금은 <b>수정 전 초안(' + card.score.before + '점)</b>을 보고 있습니다. 결재함 전송은 항상 최종 수정본으로 됩니다.</div>';
    if (s.failed) h += '<div class="banner bad" style="margin:6px 0 2px">보완본이 점수를 올리지 못해 초안을 그대로 두었습니다 — 감점 항목을 직접 손봐 주세요.</div>';
    if (s.stage === 'media') {
      var mded = (s.items || []).filter(function (p) { return p.got < p.max; });
      h += '<div class="deduct"><b>감점 문제점 ' + mded.length + '개</b>' +
        (mded.length ? '<ul class="sc-todo">' + mded.map(function (p) { return '<li><b>' + esc(p.label) + '</b> −' + (p.max - p.got) + '점 · ' + esc(p.note) + '</li>'; }).join('') + '</ul>' : '<div class="small muted">감점 없음 — 그대로 검수로 넘겨도 됩니다.</div>') +
        '<div class="small muted">이 초안은 아직 고치지 않았습니다 — [🔍 품질검증팀으로 검수·수정 넘기기]를 누르면 감점 항목만 1회 보완해 2차 수정본을 만듭니다.</div></div>';
    }
    var lost = (s.items || []).filter(function (p) { return p.got < p.max; });
    var lf = ((card.verify || {}).checks || []).filter(function (c) { return !c.ok; });
    var beforeLost = (s.beforeItems || []).filter(function (p) { return p.got < p.max; });
    if (s.tried && beforeLost.length) {
      h += '<details class="dclip"><summary>🔎 초안 감점 사유 ' + beforeLost.length + '항목 (보완 전 ' + s.before + '점)</summary><ul class="sc-todo">' +
        beforeLost.map(function (p) { return '<li><b>' + esc(p.label) + '</b> −' + (p.max - p.got) + '점 · ' + esc(p.note) + '</li>'; }).join('') +
        (s.beforeLFails || []).map(function (id) { return '<li><b>' + esc(id) + '</b> 규칙 위반</li>'; }).join('') +
        '</ul></details>';
    }
    if (lost.length || lf.length) {
      h += '<details class="dclip"><summary>🔎 남은 감점 ' + (lost.length + lf.length) + '항목</summary><ul class="sc-todo">' +
        lost.map(function (p) { return '<li><b>' + esc(p.label) + '</b> −' + (p.max - p.got) + '점 · ' + esc(p.note) + '</li>'; }).join('') +
        lf.map(function (c) { return '<li><b>' + esc(c.id) + ' ' + esc(c.label) + '</b> · ' + esc(c.detail || '') + '</li>'; }).join('') +
        '</ul></details>';
    } else {
      h += '<div class="small okline">✅ 수정본 기준 감점 항목이 없습니다.</div>';
    }
    if (s.fixes && s.fixes.length) {
      h += '<details class="dclip"><summary>🛠 고친 항목 ' + s.fixes.length + '개</summary><ul class="sc-todo">' +
        s.fixes.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></details>';
    }
    h += '<details class="dclip"><summary>📊 항목별 점수 8개 (' + s.after + '/100)</summary><div class="diagrows">' + (s.items || []).map(function (p) {
      var pct = Math.max(0, Math.min(100, Math.round(p.got / p.max * 100)));
      return '<div class="drow"><div class="drh"><b>' + esc(p.label) + '</b>' +
        (p.l ? '<span class="lpill">' + esc(p.l) + '</span>' : '') +
        '<span class="dv">' + p.got + ' / ' + p.max + '</span></div>' +
        '<div class="dbar' + (pct < 50 ? ' low' : '') + '"><i style="width:' + pct + '%"></i></div>' +
        '<div class="dnote">' + esc(p.note) + '</div></div>';
    }).join('') + '</div></details>';
    h += '<div class="small muted" style="margin-top:5px">점수는 형식·구조 기준입니다 — 사실·수치는 아래 출처 목록에서 직접 확인하세요.</div>';
    return h + '</div>';
  }

  /* 검수 카드 — 무엇을 어떻게 고쳤는지 접지 않고 바로 보여준다 */
  function fixBoxHtml(card) {
    var s = card.score;
    if (!s || s.stage !== 'verify' || !(s.fixes || []).length) return '';
    return '<div class="fixbox"><b>🛠 무엇을 어떻게 고쳤나 — ' + s.fixes.length + '개</b>' +
      '<ul class="sc-todo">' + s.fixes.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' +
      '<div class="small muted">점수: ' + s.before + '점 → ' + s.after + '점 (' + (s.by || '규칙') + ' 보완)</div></div>';
  }

  function cardHtml(card, compact) {
    var d = DEPT_BY[card.dept] || { icon: '🗂', name: card.dept };
    var stTag = { '대기': 'info', '보관': 'gold', '발행완료': 'ok', '폐기': 'bad' }[card.status] || 'info';
    var viewDraft = !!(card.draft && state.cardView[card.id] === 'draft');
    var bodySrc = viewDraft ? card.draft.body : card.body;
    var titleSrc = viewDraft ? card.draft.title : card.title;
    var body = bodySrc ? '<div class="card-body">' + (viewDraft ? '<div class="draftnote">📄 수정 전 초안 · ' + (card.score ? card.score.before : '') + '점</div>' : '') + md(bodySrc) + '</div>' : '';
    var items = '';
    if (card.items && card.items.length) {
      items = '<div class="card-body" style="padding-top:0"><div class="items">' + card.items.map(function (it, i) {
        var u = safeUrl(it.url);
        return '<div class="item' + (it.dup ? ' dup' : '') + '">' +
          (it.pickUrl ? '<label class="pkwrap" title="심층 분석으로 넘길 항목 선택"><input type="checkbox" class="pickbox" data-act="pickItem" data-url="' + esc(it.pickUrl) + '" data-card="' + card.id + '"' + (state.picks[it.pickUrl] ? ' checked' : '') + ' /><span aria-hidden="true"></span></label>' : '') +
          '<div class="idx">' + (i + 1) + '</div>' + thumbHtml(card, it, i) + '<div class="it">' +
          (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(it.title || u) + '</a>' : '<span>' + esc(it.title || '') + '</span>') +
          '<div class="im">' + (it.meta || []).map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('<span aria-hidden="true">·</span>') +
          (it.dup ? '<span class="badge warn">7일 내 중복</span>' : '') + '</div>' +
          dlBtn(it) + '</div>' +
          (it.action && !compact ? '<div class="act">' + it.action + '</div>' : '') +
          '</div>';
      }).join('') + '</div></div>';
    }
    var checks = '';
    if (card.verify && card.verify.checks && card.verify.checks.length) {
      checks = '<div class="card-body" style="padding-top:0"><details><summary>🔍 품질검증팀 검사 ' + card.verify.checks.length + '항목 — ' + esc(card.verify.summary || '') + '</summary>' +
        '<ul class="checks">' + card.verify.checks.map(function (c) {
          return '<li><span class="ci">' + (c.ok ? '✅' : '⚠️') + '</span><span><b>' + esc(c.id || '') + '</b> ' + esc(c.label || '') +
            ' <span class="cd">— ' + esc(c.detail || '') + '</span></span></li>';
        }).join('') + '</ul></details></div>';
    }
    var srcs = '';
    if (card.sources && card.sources.length) {
      srcs = '<div class="card-body" style="padding-top:0"><div class="srcs">📎 출처 ' + card.sources.length + '건' +
        '<ol>' + card.sources.slice(0, 12).map(function (s) {
          var u = safeUrl(s.url);
          return '<li>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(s.title || u) + '</a>' : esc(s.title || '')) +
            ' <span class="muted">' + esc([s.publisher, s.publishedDate].filter(Boolean).join(' · ')) + '</span></li>';
        }).join('') + '</ol></div></div>';
    }
    /* 카드 하단은 두 줄 — ① 지금 누를 대표 버튼 1개(primary) ② 보관·발행·폐기·좋아요·다시(보조) */
    var acts = '';
    if (!compact) {
      var primaryBtn = ((card.dept === 'content' || card.dept === 'sales') && card.status === '대기' && !card.jobSent)
        ? '<button type="button" class="btn sm primary" data-act="toVerify" data-id="' + card.id + '" title="이 초안을 품질검증팀이 고쳐 2차 수정본을 만듭니다">🔍 품질검증팀으로 검수·수정 넘기기</button>'
        : (card.dept === 'verify'
          ? '<button type="button" class="btn sm" data-act="copyBody" data-id="' + card.id + '" title="2차 수정본 제목·본문을 네이버 블로그 서식(HTML)으로 복사합니다">📋 본문 복사</button>' +
            '<button type="button" class="btn sm primary" data-act="studio" data-id="' + card.id + '" title="2차 수정본을 스튜디오 v2로">✍️ 최종본 스튜디오로</button>'
          : '<button type="button" class="btn sm primary" data-act="studio" data-id="' + card.id + '" title="스튜디오 v2로 제목·본문·카테고리를 넘깁니다">✍️ 스튜디오 v2로 보내기</button>');
      /* 📋 결재함에서 바로 복사 — 스튜디오를 거치지 않아도 붙여넣을 수 있게(2026-12-10 사용자 제보) */
      var hasBody = !!(card.body || (card.raw && card.raw.body));
      var copyBtns = hasBody
        ? '<button type="button" class="btn sm" data-act="copyNaver" data-id="' + card.id + '" title="네이버 스마트에디터용 서식(HTML)과 평문을 함께 복사합니다">📋 네이버 복사</button>' +
          '<button type="button" class="btn sm" data-act="copyTistory" data-id="' + card.id + '" title="티스토리 글쓰기(HTML)에 붙여넣기 좋은 서식으로 복사합니다">📋 티스토리 복사</button>'
        : '';
      acts = '<div class="card-foot">' + primaryBtn + copyBtns + '</div>' +
        '<div class="card-foot-sub">' +
        '<span class="cf-lab">관리</span>' +
        '<button type="button" class="btn sm ghost" data-act="status" data-id="' + card.id + '" data-status="보관" title="결재함에 보관">⭐ 보관</button>' +
        '<button type="button" class="btn sm ghost" data-act="status" data-id="' + card.id + '" data-status="발행완료" title="발행까지 마쳤습니다">✅ 발행완료</button>' +
        '<button type="button" class="btn sm ghost bad" data-act="status" data-id="' + card.id + '" data-status="폐기" title="폐기">🗑 폐기</button>' +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn sm ghost" data-act="like" data-id="' + card.id + '" aria-pressed="' + !!state.likes[card.id] + '">👍 좋아요' + (card.likes ? ' ' + card.likes : '') + '</button>' +
        '<button type="button" class="btn sm ghost" data-act="retry" data-id="' + card.id + '">🔁 다시</button>' +
        '</div>';
    }
    return '<article class="card' + (card.id === state.lastCardId ? ' new' : '') + '" id="card-' + card.id + '">' +
      '<div class="card-head"><span class="ic" aria-hidden="true">' + d.icon + '</span><div class="tt">' +
      '<h3>' + esc(titleSrc || '결과') + '</h3>' +
      '<div class="meta"><span>' + esc(d.name) + '</span><span>' + esc(card.subtitle || '') + '</span>' +
      '<span>' + esc(timeAgo(card.at)) + '</span>' +
      '<span class="badge ' + stTag + '">' + esc(card.status) + '</span>' + badgeOf(card) + '</div></div></div>' +
      scorePanelHtml(card) + fixBoxHtml(card) + body + mediaHtml(card) + items + pickBarHtml(card) + checks + srcs + acts + '</article>';
  }

  function scoreRecordHtml(card) {
    var d = DEPT_BY[card.dept] || { icon: '🗂', name: card.dept };
    var stTag = { '대기': 'info', '보관': 'gold', '발행완료': 'ok', '폐기': 'bad' }[card.status] || 'info';
    return '<article class="card" id="rec-' + card.id + '"><div class="card-head"><span class="ic" aria-hidden="true">' + d.icon + '</span><div class="tt">' +
      '<h3>' + esc(card.title || '') + '</h3><div class="meta"><span>' + esc(d.name) + '</span><span>' + esc(timeAgo(card.at)) + '</span>' +
      '<span class="badge ' + stTag + '">' + esc(card.status) + '</span>' + badgeOf(card) + '</div></div></div>' +
      scorePanelHtml(card, true) + '</article>';
  }

  function cardsOf(dept) {
    return state.cards.filter(function (c) { return c.dept === dept && c.status !== '폐기'; });
  }
  function cardsHtml(dept) {
    var list = cardsOf(dept);
    if (!list.length) return '';
    return '<div class="sec-title">이 부서 결과 <span class="hint">결재함과 같은 카드입니다</span></div><div class="cards">' +
      list.map(function (c) { return cardHtml(c); }).join('') + '</div>';
  }

  /* ────────────────────────── 정형 지시 패널 ────────────────────────── */
  function chipRow(label, items, cur, act, extra) {
    return '<div class="irow"><span class="lab">' + esc(label) + '</span><div class="chips">' +
      items.map(function (it) {
        var k = it.k != null ? it.k : it, lab = it.label != null ? it.label : it, ic = it.icon || '';
        return '<button type="button" class="fchip" aria-pressed="' + (String(cur) === String(k)) + '" ' +
          'data-act="' + act + '" data-v="' + esc(k) + '"' + (extra || '') + '>' + (ic ? '<span aria-hidden="true">' + ic + '</span>' : '') + esc(lab) +
          (it.sub ? ' <span class="k">' + esc(it.sub) + '</span>' : '') + '</button>';
      }).join('') + '</div></div>';
  }

  function sel(dept, key, def) {
    if (!state.sel[dept]) state.sel[dept] = {};
    if (state.sel[dept][key] == null) state.sel[dept][key] = def;
    return state.sel[dept][key];
  }
  function setSel(dept, key, v) {
    if (!state.sel[dept]) state.sel[dept] = {};
    state.sel[dept][key] = v; lsJsonSet(LS.sel, state.sel);
  }

  /* ── 선택 키워드 · 수집 대상 ───────────────────────────────── */
  var MODES = [{ k: 'both', label: '기사+블로그 (반반)', icon: '📰' }, { k: 'news', label: '기사만', icon: '📄' }, { k: 'blog', label: '블로그만', icon: '🟢' }, { k: 'web', label: '일반 웹검색', icon: '🌐' }];
  function modeOf(dept) { return sel(dept, 'mode', 'both'); }
  function modeLabel(m) { return m === 'news' ? '기사만 최대 10' : (m === 'blog' ? '블로그만 최대 10' : (m === 'web' ? '일반 웹문서 최대 10' : '기사 5 + 블로그 5')); }
  function modeCount(m) { return m === 'news' ? '기사 10' : (m === 'blog' ? '블로그 10' : (m === 'web' ? '웹문서 10' : '5+5')); }
  function kwInputOf(dept) { return String((state.kw || {})[dept] || '').trim(); }
  function setKw(dept, v) {
    if (!state.kw) state.kw = {};
    state.kw[dept] = v; lsJsonSet(LS.kw, state.kw);
  }
  /* 지금 고른 카테고리에서 자주 쓰는 빠른 칩 */
  function kwChips(dept) {
    if (dept === 'research') {
      var c = sel('research', 'cat', 't:economy');
      if (c.indexOf('t:') === 0) {
        return ({ economy: ['연말정산', '금리', '환율'], policy: ['청년지원금', '정부지원', '연말정산'],
          stockbooks: ['만쥬', '홍인기', '신정재'], books: ['베스트셀러', '신간', '서평'],
          travel: ['동탄', '캠핑', '호캉스'], living: ['연말정산', '지원금', '전기요금'] })[c.slice(2)] || [];
      }
      return ({ revu: ['떡볶이', '식품', '배송형'], shop: ['가습기', '캠핑 의자', '선물'],
        deals: ['동탄', '키즈', '호텔'], review: ['체험단', '리뷰'] })[c] || [];
    }
    var tc = sel('tech', 'cat', 'trend');
    return ({ trend: ['AI', '생성형 AI', '에듀테크'], idea: ['초등 연산게임', '한글 게임', '영어 게임'],
      plan: ['초등 연산게임', '포켓몬', '수 세기'] })[tc] || [];
  }
  function kwRow(dept) {
    var v = kwInputOf(dept), chips = kwChips(dept);
    return '<div class="irow kwrow"><span class="lab">키워드 (선택)</span><div class="kwbox">' +
      '<div class="kwin">' +
      '<input type="text" id="kw-' + dept + '" data-kwdept="' + dept + '" value="' + esc(v) + '" ' +
      'placeholder="비우면 최신 대표 · 입력 시 집중 검색 (예: 만쥬, 연말정산, 초등 연산게임)" autocomplete="off" enterkeyhint="search" />' +
      (v ? '<button type="button" class="kwclear" data-act="kwclear" data-dept="' + dept + '" aria-label="키워드 지우기">✕</button>' : '') +
      '</div>' +
      (chips.length ? '<div class="chips kwchips">' + chips.map(function (c) {
        return '<button type="button" class="fchip" aria-pressed="' + (v === c) + '" data-act="kwq" data-dept="' + dept + '" data-v="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('') + '</div>' : '') +
      '</div></div>';
  }

  function runFoot(label, hint) {
    return '<div class="instr-foot">' +
      '<button type="button" class="btn primary" data-act="run" data-dept="' + label + '"' + (state.runBusy ? ' disabled' : '') + '>' +
      (state.runBusy ? '⏳ 실행 중…' : '▶ 실행') + '</button>' +
      '<span class="runstate" id="runState">' + esc(state.runMsg || hint || '') + '</span></div>';
  }

  function keyHint() {
    if (localStorage.getItem(LS.key)) return '';
    return '<div class="banner ok"><span aria-hidden="true">🦊</span><div><b>서버 AI 기본 연결</b> — 개인 키가 없어도 fox-api 서버 AI로 초안·품질 보완·사주가 돌아갑니다. 개인 키를 넣으면 개인 키가 우선 적용됩니다. <button type="button" class="btn sm" data-act="settings">⚙️ 설정</button></div></div>';
  }

  /* ────────────────────────── 인사팀 ────────────────────────── */
  function viewSecretary() {
    var d = state.data || {}, s = d.secretary || {};
    var cur = sel('secretary', 'cat', 'work');
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">버튼 하나로 그 자리에서 정리합니다 · PIN 잠금 없음</span></div>' +
      chipRow('명령', [{ k: 'work', label: '업무·회의·런', icon: '🗂' }, { k: 'personal', label: '개인일정·사주', icon: '🔮' }, { k: 'brief', label: '통합 브리핑', icon: '🧾' }], cur, 'sel', ' data-dept="secretary" data-key="cat"') +
      runFoot('secretary', '업무 대시보드(Supabase)를 이 브라우저에서 직접 읽고, 아래에서 바로 넣습니다') +
      '</section>';
    return panel + secDashHtml() + secAddHtml() + sajuCard() + routinePanelHtml() + cardsHtml('secretary') + keyHint();
  }

  /* ══════════════════════ 📊 인사팀 · 업무 대시보드 v3 ══════════════════════
     · 읽기: 공개 읽기 키로 이 브라우저에서만 읽는다(개인 일정 포함, 서버 저장 없음).
     · 쓰기: 최신 행을 먼저 읽어 ev/td 를 그대로 둔 채 새 항목만 더해 PATCH.
       work-dashboard 의 📌 '내 할 일로 보내기' 와 같은 필드(id/g/t/done/due)를 쓴다. */
  function wdIsWork(e) { return e && (e.type === 'run' || e.type === 'work' || e.type === 'meeting'); }
  function wdIsPers(e) { return e && e.type === 'etc'; }
  function wdWhen(e) {
    var d = mmdd(e.date) || e.date || '';
    var t = e.time ? String(e.time).replace(':00', '시').replace(/^(\d+):(\d+)$/, '$1:$2') : '';
    return d + (t ? ' ' + t : '');
  }
  function wdSort(a, b) {
    return String((a.date || '') + (a.time || '99:99')).localeCompare(String((b.date || '') + (b.time || '99:99')));
  }
  /* 개인·사주 실행 카드에 '다가오는 개인 일정'을 함께 붙인다 (업무 대시보드에서 이미 읽어 둔 값) */
  function persBlockHtml() {
    var c = state.wd || {};
    if (!c.ev) { wdEnsure(false); return '**다가오는 개인·가족 일정** — 업무 대시보드에서 읽는 중입니다. 잠시 뒤 다시 실행해 주세요.'; }
    var today = todayStr();
    var pers = (c.ev || []).filter(function (e) { return wdIsPers(e) && String(e.date || '') >= today; }).sort(wdSort).slice(0, 5);
    return '**다가오는 개인·가족 일정 ' + pers.length + '건**\n' +
      (pers.length ? pers.map(function (e) { return '- ' + wdWhen(e) + ' — ' + e.title; }).join('\n') : '- 예정된 개인 일정이 없습니다.');
  }
  function wdItemHtml(e) {
    return '<div class="wditem"><span class="d">' + esc(wdWhen(e)) + '</span><span class="t">' + esc(e.title || '') + '</span></div>';
  }
  function secDashHtml() {
    var c = state.wd;
    var stamp = !c ? '읽는 중…' : (c.busy ? '읽는 중…' : (c.err ? '연결 실패' : (c.at ? timeAgo(new Date(c.at).toISOString()) + ' 동기화' : '')));
    var head = '<div class="wdhd">📊 업무 대시보드 <span class="small muted">' + esc(stamp) + '</span><span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="wdReload">🔄 새로고침</button></div>';
    if (c && c.err) return '<section class="panel pad wdcard" id="secDash">' + head +
      '<div class="small" style="color:var(--warn)">⚠️ 업무 대시보드를 읽지 못했습니다 — ' + esc(c.err) + '<br>네트워크 또는 Supabase 공개 읽기 권한을 확인해 주세요.</div></section>';
    if (!c || !c.ev) return '<section class="panel pad wdcard" id="secDash">' + head +
      '<div class="small muted">업무 대시보드(Supabase · work_dashboard_v3)를 이 브라우저에서 읽는 중…</div></section>';
    var today = todayStr();
    var up = function (e) { return String(e.end || e.date || '') >= today; };
    var work = (c.ev || []).filter(function (e) { return wdIsWork(e) && up(e); }).sort(wdSort).slice(0, 5);
    var pers = (c.ev || []).filter(function (e) { return wdIsPers(e) && up(e); }).sort(wdSort).slice(0, 5);
    var todos = (c.td || []).filter(function (t) { return !t.done; }).slice(0, 6);
    var runs = (c.ev || []).filter(function (e) { return e.type === 'run' && e.st !== '완료' && e.st !== '종료'; });
    var body = '<div class="wdgrid">' +
      '<div class="wdcol"><h4>🗂 업무·회의·런 <span class="n">' + work.length + '</span></h4>' +
      (work.length ? work.map(wdItemHtml).join('') : '<div class="small muted">다가오는 업무 일정이 없습니다.</div>') +
      (runs.length ? '<div class="small muted" style="margin-top:5px">진행 중 런 ' + runs.length + '건 — ' + esc(runs.slice(0, 3).map(function (e) { return e.title + '(' + (e.part || '') + ')'; }).join(', ')) + '</div>' : '') +
      '</div>' +
      '<div class="wdcol"><h4>🏠 개인·가족 일정 <span class="n">' + pers.length + '</span></h4>' +
      (pers.length ? pers.map(wdItemHtml).join('') : '<div class="small muted">다가오는 개인 일정이 없습니다.</div>') +
      '</div></div>' +
      '<div class="wdcol" style="margin-top:9px"><h4>📌 미완료 할 일 <span class="n">' + todos.length + '</span></h4>' +
      (todos.length ? todos.map(function (t) { return '<div class="wditem"><span class="t">' + esc(t.t) + '</span>' + (t.due ? '<span class="d">기한 ' + esc(mmdd(t.due)) + '</span>' : '') + '</div>'; }).join('') : '<div class="small muted">미완료 할 일이 없습니다.</div>') +
      '</div>' +
      '<div class="small muted" style="margin-top:7px">개인 일정·할 일은 공개 자료에 저장하지 않고, 이 브라우저가 업무 대시보드에서 직접 읽었습니다.' +
      ' <a href="https://foxsignal-app.pages.dev/work-dashboard/" target="_blank" rel="noopener">업무 대시보드 열기 ↗</a></div>';
    return '<section class="panel pad wdcard" id="secDash">' + head + body + '</section>';
  }
  function secAddHtml() {
    var f = state.secForm || {};
    var dflt = f.date || todayStr();
    return '<section class="panel pad wdadd" id="secAdd">' +
      '<div class="sec-title" style="margin:0">📥 업무 대시보드에 추가 <span class="hint">여기서 넣으면 내 업무 대시보드 v3 에 바로 저장됩니다</span></div>' +
      '<div class="wdform">' +
      '<div class="wdrow">' +
      '<select id="wdKind" data-secf="kind" aria-label="구분">' +
      '<option value="todo"' + (f.kind === 'todo' || !f.kind ? ' selected' : '') + '>📌 할 일</option>' +
      '<option value="work"' + (f.kind === 'work' ? ' selected' : '') + '>🗂 업무 일정</option>' +
      '<option value="pers"' + (f.kind === 'pers' ? ' selected' : '') + '>🏠 개인 일정</option>' +
      '</select>' +
      '<input id="wdTitle" data-secf="title" type="text" maxlength="120" autocomplete="off" enterkeyhint="done" placeholder="제목 — 예) VT05차 양극 조성 실험" value="' + esc(f.title || '') + '" aria-label="제목" />' +
      '</div>' +
      '<div class="wdrow">' +
      '<input id="wdDate" data-secf="date" type="date" value="' + esc(dflt) + '" aria-label="날짜" />' +
      '<input id="wdTime" data-secf="time" type="time" value="' + esc(f.time || '') + '" aria-label="시간(선택)" />' +
      '<button type="button" class="btn primary" data-act="wdSend" id="wdSendBtn">' + (state.wdSending ? '⏳ 보내는 중…' : '📥 업무 대시보드로 보내기') + '</button>' +
      '</div>' +
      '<div class="small muted">할 일은 기한(날짜)만 · 업무 일정은 회의(meeting) · 개인 일정은 etc 로 저장됩니다. 시간은 일정에만 씁니다.</div>' +
      '</div></section>';
  }
  function wdEnsure(force) {
    var c = state.wd || {};
    if (!force && c.at && Date.now() - c.at < 45000) return;
    if (c.busy) return;
    state.wd = Object.assign({}, c, { busy: true });
    sbLoad().then(function (w) {
      state.wd = { at: Date.now(), busy: false, ev: w.ev, td: w.td, ut: w.ut, raw: w.raw, app: w.app, err: '' };
      wdPaint();
    }).catch(function (e) {
      state.wd = { at: Date.now(), busy: false, err: (e && e.message) || String(e) };
      wdPaint();
    });
  }
  function wdPaint() {
    var host = document.getElementById('secDash'); if (!host) return;
    var t = document.createElement('div');
    t.innerHTML = secDashHtml();
    if (t.firstChild && host.parentNode) host.parentNode.replaceChild(t.firstChild, host);
  }
  function wdSend() {
    if (state.wdSending) return;
    var f = state.secForm || {};
    var title = String(f.title || '').replace(/[\t\u00a0]+/g, ' ').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).join(' — ').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) { toast('보낼 제목을 먼저 적어 주세요.'); var el = document.getElementById('wdTitle'); if (el) el.focus(); return; }
    var kind = f.kind || 'todo', date = f.date || todayStr(), time = String(f.time || '');
    state.wdSending = true;
    var btn = document.getElementById('wdSendBtn'); if (btn) { btn.disabled = true; btn.textContent = '⏳ 보내는 중…'; }
    var done = function (msg, bad) {
      state.wdSending = false;
      var b2 = document.getElementById('wdSendBtn'); if (b2) { b2.disabled = false; b2.textContent = '📥 업무 대시보드로 보내기'; }
      toast(msg, bad ? 4200 : 2800);
    };
    sbLoad().then(function (w) {
      var raw = Object.assign({}, w.raw || {});
      var ev = (w.ev || []).slice(), td = (w.td || []).slice();
      var nid = Number(raw.nid || w.rowUt || 400) || 400;
      if (kind === 'todo') {
        var tdItem = { id: nid, g: 1, t: title, done: 0 };
        if (date) tdItem.due = date;
        td.push(tdItem);
      } else {
        ev.push({
          id: nid, ad: [], title: title, date: date, time: time || '', time2: '',
          type: kind === 'work' ? 'meeting' : 'etc', end: '', grp: '', part: '', st: '대기',
          f: {}, loc: '', who: '', adt: {}, memo: '', decision: '', actions: '', summary: ''
        });
      }
      raw.nid = nid + 1; raw.ev = ev; raw.td = td; raw.ut = Date.now();
      var data = { j: JSON.stringify(raw), ut: raw.ut, app: w.app || 'work-dashboard-v3' };
      var u = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(SB.code);
      return fetch(u, {
        method: 'PATCH', cache: 'no-store',
        headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ data: data, updated_at: new Date().toISOString() })
      }).then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + ' ' + String(t).slice(0, 120)); });
        return { kind: kind, title: title };
      });
    }).then(function (ok) {
      state.secForm = { kind: kindOf(kind), title: '', date: date, time: time };
      state.wd = null;
      render();
      wdEnsure(true);
      done((kind === 'todo' ? '📌 할 일로 보냈습니다 — ' : (kind === 'work' ? '🗂 업무 일정으로 보냈습니다 — ' : '🏠 개인 일정으로 보냈습니다 — ')) + ok.title);
    }).catch(function (e) {
      done('⚠️ 저장하지 못했습니다: ' + ((e && e.message) || e) + ' — 업무 대시보드를 열어 두었다면 새로고침 후 다시 시도해 주세요.', true);
    });
  }
  function kindOf(k) { return k === 'work' || k === 'pers' ? k : 'todo'; }

  function sbLoad() {
    var u = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(SB.code) + '&select=code,data,updated_at';
    return fetch(u, { headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('Supabase HTTP ' + r.status); return r.json(); })
      .then(function (rows) {
        var row = rows && rows[0]; if (!row) throw new Error('업무 대시보드 행이 없습니다');
        var d = row.data || {}; var j = {};
        try { j = typeof d.j === 'string' ? JSON.parse(d.j) : (d.j || {}); } catch (e) { j = {}; }
        return { ev: j.ev || [], td: j.td || [], ut: row.updated_at, raw: j, app: d.app || '', rowUt: d.ut || 0 };
      });
  }

  function runSecretary(cat) {
    var d = state.data || {}, s = d.secretary || {};
    state.runBusy = true; state.runMsg = '인사팀 실행 중…'; render();
    var fin = function (c) { state.runBusy = false; state.runMsg = ''; state.lastRun.secretary = { cat: cat }; mkCard(c); };

    if (cat === 'personal') {
      var t = sajuToday(), L = sajuLines(t);
      var cache = state.saju || {};
      var live = (cache.date === t.date && cache.lines) ? cache.lines : L;
      var by = (cache.date === t.date && cache.by) ? cache.by : '규칙';
      fin({
        dept: 'secretary', title: '🔮 사주비서 — 오늘 ' + t.gz + '일 3줄',
        subtitle: '1984-06-23 명식 · ' + (s.weekday || '') + ' ' + (s.dateLabel || ''),
        body: '**【일】** ' + live.il + '\n\n**【재물】** ' + live.jae + '\n\n**【컨디션】** ' + live.cond + '\n\n' +
          persBlockHtml() + '\n\n' +
          '> 근거: 일간 戊(양토) · 천간 ' + t.stemSip + ' · 지지 ' + t.jSip + ' · 지지 관계 ' +
          (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') +
          ' · 시주 미상(3주 기준) · 풀이 ' + by + '\n> 사주 풀이는 참고용입니다 — 투자·계약의 최종 판단은 실측 자료로 하세요.',
        badge: by === '규칙' ? '규칙 계산' : by, badgeTone: by === '규칙' ? 'gold' : 'info',
        sources: [{ title: '사주웹 saju.html (만세력·명리 규칙)', publisher: '내 사주웹', url: './saju.html' }]
      });
      return;
    }

    if (cat === 'work') {
      sbLoad().then(function (w) {
        var today = todayStr();
        var soon = w.ev.filter(function (e) { return e.date && e.date >= today; }).sort(function (a, b) { return String(a.date + (a.time || '')).localeCompare(String(b.date + (b.time || ''))); }).slice(0, 6);
        var runs = w.ev.filter(function (e) { return e.type === 'run'; });
        var openRuns = runs.filter(function (e) { return e.st !== '완료' && e.st !== '종료'; }).slice(0, 6);
        var todos = w.td.filter(function (t) { return !t.done; }).slice(0, 8);
        var body = '**업무 대시보드 기준으로 오늘 볼 것만 추렸습니다.** (' + timeAgo(w.ut) + ' 동기화)\n\n' +
          '### 일정·회의 ' + soon.length + '건\n' +
          (soon.length ? soon.map(function (e) { return '- ' + e.date + (e.time ? ' ' + e.time : '') + ' — ' + e.title + (e.part ? ' (' + e.part + ')' : ''); }).join('\n') : '- 예정된 일정이 없습니다.') + '\n\n' +
          '### 진행 중 런 ' + openRuns.length + '건\n' +
          (openRuns.length ? openRuns.map(function (e) { return '- ' + e.title + ' — ' + (e.part || '') + ' · 상태 ' + (e.st || '진행') + (e.f && e.f.doe ? ' · DOE ' + String(e.f.doe).slice(0, 60) : ''); }).join('\n') : '- 진행 중 런이 없습니다.') + '\n\n' +
          '### 미완료 할 일 ' + todos.length + '건\n' +
          (todos.length ? todos.map(function (t) { return '- ' + t.t + (t.due ? ' (기한 ' + t.due + ')' : ''); }).join('\n') : '- 미완료 할 일이 없습니다.') + '\n\n' +
          '> 개인 일정·할 일은 공개 JSON에 저장하지 않고, 이 브라우저가 업무 대시보드(Supabase)에서 직접 읽었습니다.';
        fin({
          dept: 'secretary', title: '🗂 업무·회의·런 — 오늘 할 것',
          subtitle: '업무 대시보드 v3 · ' + (soon.length) + '일정 · ' + openRuns.length + '런 · ' + todos.length + '할 일',
          body: body, badge: '실측', badgeTone: 'ok',
          sources: [{ title: '업무 대시보드 v3 (Supabase family_sync · work_dashboard_v3)', publisher: 'Supabase', publishedDate: timeAgo(w.ut), url: 'https://foxsignal-app.pages.dev/work-dashboard/' }]
        });
      }).catch(function (e) {
        state.runBusy = false; state.runMsg = '⚠️ 업무 대시보드를 읽지 못했습니다: ' + (e.message || e); render();
        toast('업무 대시보드를 읽지 못했습니다 — 네트워크 또는 공개 읽기 권한을 확인해 주세요.');
      });
      return;
    }

    /* 통합 브리핑 */
    var eco = d.economy || {};
    var idx = (eco.indices || []).map(function (i) { return i.name + ' ' + i.value + '(' + i.change + ')'; }).join(' · ');
    var il2 = s.ilsin || {};
    var body2 = '**' + (d.weekdayKst || '') + ' ' + (d.dateKst || '') + ' 기준 통합 브리핑입니다.**\n\n' +
      '### 1) 증시 (마지막 실측)\n' + (eco.briefTitle || eco.asOf || '자료 없음') + '\n' + (idx ? '- ' + idx : '') + '\n' + (eco.summaryLine ? '- ' + eco.summaryLine : '') + '\n' +
      (eco.themes && eco.themes.length ? '\n### 2) 주도테마\n- ' + eco.themes.join(' · ') : '') + '\n' +
      '\n### 3) 오늘의 리서치\n- 이번 순번: ' + ((d.cycle || {}).label || '') + ' · ' + nextResearchText() + '\n' +
      '- 수집: 뉴스 ' + ((d.counts || {}).news || 0) + '건 · 블로그 ' + ((d.counts || {}).blogs || 0) + '건 (7일 중복 제외 ' + ((d.counts || {}).skipped || 0) + '건)\n' +
      '\n### 4) 일진\n- ' + (il2.ganzi || '') + '日 — ' + (il2.note || '') + '\n' +
      '\n> 증시 값은 장 마감 뒤 저장된 관제탑 실측이고, 오늘 일정·할 일은 업무 대시보드에서 따로 읽습니다.';
    fin({
      dept: 'secretary', title: '🧾 통합 브리핑 — 증시 · 리서치 · 일진',
      subtitle: (d.dateKst || '') + ' ' + (d.weekdayKst || ''),
      body: body2, badge: '통합', badgeTone: 'fox',
      sources: (eco.sources || []).map(function (x) { return { title: x, publisher: '관제탑', url: '' }; })
    });
  }

  /* ────────────────────────── 금융분석팀 ────────────────────────── */
  /* ══════════════════════ 📈 금융분석팀 v3 — 실시간 브리핑 · 관심종목 · 증시 뉴스 · 시초가 · 종가베팅 ══════════════════════
     fox-api 의 /api/live-briefing(지수·선물·환율·뉴스)과 /api/tabs-live(검색순위·종가베팅·전략)를
     그대로 읽어 보여준다. 값은 지어내지 않고 받은 것만, 기준 시각과 함께 표기한다. */
  var FIN_API = 'https://fox-api.hwen21c.workers.dev';
  var FIN_TABS = [
    { k: 'brief', label: '실시간 브리핑', icon: '📡' },
    { k: 'watch', label: '관심종목', icon: '⭐' },
    { k: 'debate', label: '찬반 토론', icon: '🧠' },
    { k: 'gradar', label: '글로벌 레이더', icon: '🌍' },
    { k: 'news', label: '증시 뉴스', icon: '📰' },
    { k: 'open', label: '시초가 후보', icon: '🌅' },
    { k: 'close', label: '종가베팅 후보', icon: '🌇' }
  ];
  var WATCH_DEFAULT = ['005930', '000660', '373220'];

  function nfmt(v) {
    var n = Number(v);
    if (!isFinite(n)) return String(v == null ? '' : v);
    return n.toLocaleString('ko-KR');
  }
  function pctTxt(v) {
    var n = Number(v);
    if (!isFinite(n)) return '';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function dirCls(v) { var n = Number(v); return n > 0 ? 'up' : (n < 0 ? 'down' : ''); }

  function watchCodes() {
    var a = lsJson(LS.watch, null);
    if (!Array.isArray(a) || !a.length) a = WATCH_DEFAULT.slice();
    return a.filter(function (c) { return /^\d{6}$/.test(String(c)); }).slice(0, 12);
  }
  function setWatchCodes(a) { lsJsonSet(LS.watch, a.slice(0, 12)); }

  function finLoad(force) {
    if (state.finLoading) return;
    if (!force && state.fin && Date.now() - state.finAt < 60000) return;
    state.finLoading = true; state.finErr = '';
    var one = function (u, ms) {
      return fetchJson(u, ms).catch(function (e) {
        /* 한 번 실패하면 캐시를 피해 한 번 더 — 콜드 스타트·순간 502 대응 */
        return fetchJson(u + (u.indexOf('?') >= 0 ? '&' : '?') + '_r=' + Date.now(), ms).catch(function (e2) { return { __err: shortErr(e2) }; });
      });
    };
    Promise.all([
      one(FIN_API + '/api/live-briefing', 22000),
      one(FIN_API + '/api/tabs-live', 26000),
      one('./data/opening-picks.json', 15000)
    ]).then(function (r) {
      var brief = r[0] && !r[0].__err ? r[0] : null;
      var tabs = r[1] && !r[1].__err ? r[1] : null;
      var open = r[2] && !r[2].__err ? r[2] : null;
      var errs = [];
      if (!brief) errs.push('브리핑 ' + ((r[0] || {}).__err || '응답 없음'));
      if (!tabs) errs.push('관제탑 ' + ((r[1] || {}).__err || '응답 없음'));
      if (!open) errs.push('시초가 ' + ((r[2] || {}).__err || '응답 없음'));
      state.fin = { brief: brief, tabs: tabs, open: open };
      state.finAt = Date.now();
      state.finErr = errs.join(' · ');
      state.finLoading = false;
      if (state.tab === 'economy') render();
    });
  }
  function loadQuotes(force) {
    var codes = watchCodes();
    if (!codes.length) return;
    if (!force && state.quotesAt && Date.now() - state.quotesAt < 45000) return;
    state.quotesBusy = true;
    fetchJson(NR_API + '/?action=quote&codes=' + encodeURIComponent(codes.join(',')) + '&nocache=' + (force ? '1' : '0'), 15000)
      .then(function (j) {
        state.quotes = (j && j.items) || [];
        state.quotesAt = Date.now(); state.quotesErr = (j && j.error) || '';
      })
      .catch(function (e) { state.quotesErr = shortErr(e); })
      .then(function () { state.quotesBusy = false; if (state.tab === 'economy' && (state.finOpen || 'brief') === 'watch') render(); });
  }

  function finRow(label, value, sub, cls) {
    return '<div class="finrow"><span class="fl">' + esc(label) + '</span><b class="' + (cls || '') + '">' + esc(value) + '</b><span class="fs">' + esc(sub || '') + '</span></div>';
  }
  function finKpis(f) {
    var b = (f || {}).brief || {}, idx = b.indices || [], fut = b.futures || [], fx = b.fx || null;
    var out = [];
    idx.forEach(function (i) {
      out.push('<div class="kpi"><div class="k">' + esc(i.name) + '</div><div class="v ' + dirCls(i.changePct) + '">' + nfmt(i.price) + '</div><div class="s">' + esc(pctTxt(i.changePct)) + ' · ' + esc(i.status === 'CLOSE' ? '종가' : (i.status || '')) + '</div></div>');
    });
    fut.forEach(function (i) {
      out.push('<div class="kpi"><div class="k">' + esc(i.name) + '</div><div class="v ' + dirCls(i.changePct) + '">' + nfmt(i.price) + '</div><div class="s">' + esc(pctTxt(i.changePct)) + ' · ' + esc(i.asOfKst || '') + '</div></div>');
    });
    if (fx && fx.price != null) {
      out.push('<div class="kpi"><div class="k">' + esc(fx.name || '원/달러') + '</div><div class="v ' + dirCls(fx.changePct) + '">' + nfmt(fx.price) + '</div><div class="s">' + esc(pctTxt(fx.changePct)) + ' · ' + esc(fx.tradedDate || '') + '</div></div>');
    }
    if (!out.length) out.push('<div class="kpi"><div class="k">지수</div><div class="v" style="font-size:12.5px">불러오는 중…</div><div class="s">fox-api</div></div>');
    return '<div class="kpis" style="margin-top:8px">' + out.join('') + '</div>';
  }

  function finBriefHtml(f) {
    var b = (f || {}).brief || {}, tabs = (f || {}).tabs || {};
    var d = state.data || {}, eco = d.economy || {};
    var L = [];
    L.push('<div class="banner ' + (b.ok === false ? 'warn' : 'ok') + '" style="margin-top:8px"><span aria-hidden="true">📡</span><div><b>' + esc(b.marketPhaseLabel || tabs.sessionLabel || '시황') + '</b> · ' + esc(b.generatedAtLabel || tabs.generatedAtLabel || '') +
      (b.partial ? ' · 일부 지연' : '') + '<br><span class="small">' + esc(b.headline || eco.briefTitle || '브리핑 문장이 아직 없습니다.') + '</span></div></div>');
    var idx = b.indices || [];
    if (idx.length) {
      L.push('<div class="tw"><table><tr><th>지수</th><th>현재</th><th>등락</th><th>시가</th><th>고가</th><th>저가</th><th>거래대금</th></tr>' + idx.map(function (i) {
        return '<tr><td>' + esc(i.name) + '</td><td class="num">' + nfmt(i.price) + '</td><td class="num ' + dirCls(i.changePct) + '">' + esc(pctTxt(i.changePct)) + '</td>' +
          '<td class="num">' + (i.open != null ? nfmt(i.open) : '-') + '</td><td class="num">' + (i.high != null ? nfmt(i.high) : '-') + '</td><td class="num">' + (i.low != null ? nfmt(i.low) : '-') + '</td><td class="num">' + esc(i.valueText || '-') + '</td></tr>';
      }).join('') + '</table></div>');
    }
    var fut = b.futures || [];
    if (fut.length) {
      L.push('<h4 style="margin:10px 0 4px">선물</h4><div class="items">' + fut.map(function (x) {
        var tag = String(x.name || '').indexOf('나스닥') >= 0 ? 'NQ' : 'ES';
        return '<div class="item"><div class="idx">' + tag + '</div><div class="it"><b>' + esc(x.name) + '</b><div class="im"><span>' + nfmt(x.price) + '</span><span class="' + dirCls(x.changePct) + '">' + esc(pctTxt(x.changePct)) + '</span><span>' + esc(x.asOfKst || '') + '</span></div></div></div>';
      }).join('') + '</div>');
    }
    var themes = tabs.themes || [];
    if (themes.length) {
      L.push('<h4 style="margin:10px 0 4px">주도테마 실측</h4><div class="chips">' + themes.slice(0, 12).map(function (t) {
        var nm = typeof t === 'string' ? t : (t.name || t.theme || '');
        return '<span class="fchip">' + esc(nm) + '</span>';
      }).join('') + '</div>');
    }
    if (eco.themes && eco.themes.length) L.push('<div class="small muted" style="margin-top:6px">관제탑 저장 기준 테마: ' + esc(eco.themes.join(' · ')) + '</div>');
    L.push('<div class="small muted" style="margin-top:8px">기준: ' + esc(b.generatedAtLabel || '') + ' · 출처 ' + esc((b.sources || []).slice(0, 4).join(', ') || 'fox-api') + '</div>');
    return L.join('');
  }

  function finWatchHtml() {
    var codes = watchCodes(), q = state.quotes || [];
    var byCode = {};
    q.forEach(function (x) { byCode[x.code] = x; });
    var rows = codes.map(function (c) {
      var x = byCode[c];
      return '<tr><td>' + esc((x && x.name) || c) + ' <span class="muted small">' + esc(c) + '</span></td>' +
        '<td class="num">' + (x && x.price ? nfmt(x.price) : '—') + '</td>' +
        '<td class="num ' + (x ? dirCls(x.changePct) : '') + '">' + (x ? esc(pctTxt(x.changePct)) : '—') + '</td>' +
        '<td class="num">' + (x && x.volume != null ? nfmt(x.volume) : '—') + '</td>' +
        '<td class="num">' + (x && x.valueText ? esc(x.valueText) : '—') + '</td>' +
        '<td><button type="button" class="btn sm bad" data-act="watchDel" data-v="' + esc(c) + '">빼기</button></td></tr>';
    }).join('');
    var top = ((state.fin || {}).tabs || {}).searchTop || [];
    return '<div class="banner ok" style="margin-top:8px"><span aria-hidden="true">⭐</span><div><b>관심종목</b> — 네이버 실시간 시세를 프록시로 읽습니다. 코드 6자리를 넣고 [추가]. ' +
      (state.quotesBusy ? '<span class="muted">불러오는 중…</span>' : (state.quotesAt ? '<span class="muted">' + esc(timeAgo(new Date(state.quotesAt).toISOString())) + ' 기준</span>' : '')) +
      (state.quotesErr ? ' <span class="badge warn">' + esc(state.quotesErr) + '</span>' : '') + '</div></div>' +
      '<div class="row" style="margin-top:8px"><input type="text" id="watchIn" placeholder="예) 005930 또는 005930 삼성전자" style="flex:1;min-width:150px;background:var(--panel3);border:1px solid var(--line2);border-radius:10px;padding:7px 9px;color:var(--ink)" />' +
      '<button type="button" class="btn primary" data-act="watchAdd">➕ 추가</button><button type="button" class="btn" data-act="watchNow">🔄 지금 시세</button></div>' +
      '<div class="tw"><table><tr><th>종목</th><th>현재가</th><th>등락</th><th>거래량</th><th>대금</th><th></th></tr>' + rows + '</table></div>' +
      (top.length ? '<details style="margin-top:8px"><summary>🔥 오늘 검색 상위 종목 ' + top.length + '개</summary><div class="chips" style="margin-top:6px">' + top.slice(0, 20).map(function (t) {
        var nm = t.name || t.stockName || '', cd = t.code || t.itemCode || '';
        return cd ? '<button type="button" class="fchip" data-act="watchAdd" data-v="' + esc(cd) + '">' + esc(nm) + ' <span class="k">' + esc(cd) + '</span></button>' : '<span class="fchip">' + esc(nm) + '</span>';
      }).join('') + '</div></details>' : '');
  }

  function finNewsHtml(f) {
    var b = (f || {}).brief || {}, t = (f || {}).tabs || {};
    var list = (t.news || []).concat(b.news || []);
    var seen = {};
    list = list.filter(function (x) {
      var k = (x.title || '').replace(/\s/g, '').slice(0, 30);
      if (!k || seen[k]) return false; seen[k] = 1; return true;
    });
    if (!list.length) return '<div class="empty">증시 뉴스가 아직 없습니다 — 잠시 뒤 [새로고침]을 눌러 주세요.</div>';
    return '<div class="items" style="margin-top:8px">' + list.slice(0, 16).map(function (x, i) {
      var u = safeUrl(x.url || x.link);
      return '<div class="item"><div class="idx">' + (i + 1) + '</div><div class="it">' +
        (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(x.title || u) + '</a>' : '<span>' + esc(x.title || '') + '</span>') +
        '<div class="im">' + [x.publisher || x.media || x.press, x.publishedDate || x.time || x.datetime].filter(Boolean).map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('<span aria-hidden="true">·</span>') + '</div></div></div>';
    }).join('') + '</div><div class="small muted" style="margin-top:6px">출처: 네이버 증시 뉴스 · 기준 ' + esc(t.generatedAtKst || b.generatedAtKst || '') + '</div>';
  }

  function finOpenHtml(f) {
    var o = (f || {}).open || null;
    if (!o) return '<div class="empty">시초가 후보 자료(data/opening-picks.json)를 읽지 못했습니다.</div>';
    var L = [];
    L.push('<div class="banner ok" style="margin-top:8px"><span aria-hidden="true">🌅</span><div><b>' + esc(o.leaderBadge || '시초가 후보') + '</b> · ' + esc(o.date || '') + ' ' + esc(o.stamp || '') +
      '<br><span class="small">' + esc(o.leaderCriteria || '') + '</span></div></div>');
    var rows = (o.leaderPicks || []).concat(o.picks || []);
    if (rows.length) {
      L.push('<div class="tw"><table><tr><th>#</th><th>종목</th><th>전일 등락</th><th>가격</th><th>대금</th><th>재료·테마</th></tr>' + rows.map(function (p) {
        return '<tr><td class="num">' + esc(p.rank || '') + '</td><td><b>' + esc(p.name) + '</b> <span class="muted small">' + esc(p.code || '') + '</span></td>' +
          '<td class="num ' + dirCls(p.chg) + '">' + esc(p.chgText || pctTxt(p.chg)) + '</td><td class="num">' + esc(p.priceText || '') + '</td><td class="num">' + esc(p.valueText || '') + '</td>' +
          '<td class="small">' + esc(short(p.themeText || p.materialWhy || p.reason || '', 80)) + '</td></tr>';
      }).join('') + '</table></div>');
    } else L.push('<div class="empty">이 날짜의 시초가 후보가 비어 있습니다.</div>');
    if (o.note) L.push('<div class="small muted" style="margin-top:8px">' + esc(o.note) + '</div>');
    L.push('<div class="small muted" style="margin-top:4px">기준: ' + esc(o.leaderFor || o.forDate || '') + ' · ' + esc(o.source || '') + '</div>');
    return L.join('');
  }

  function finTrackRows(rows, kind) {
    if (!rows || !rows.length) return '';
    return '<div class="tw"><table><tr><th>#</th><th>종목</th><th>현재</th><th>등락</th><th>대금</th><th>' + (kind === 'theme' ? '테마' : '수급') + '</th></tr>' + rows.slice(0, 10).map(function (p, i) {
      return '<tr><td class="num">' + esc(p.rank || (i + 1)) + '</td><td><b>' + esc(p.name) + '</b> <span class="muted small">' + esc(p.code || '') + '</span></td>' +
        '<td class="num">' + (p.price != null ? nfmt(p.price) : '—') + '</td><td class="num ' + dirCls(p.changePct) + '">' + esc(pctTxt(p.changePct)) + '</td>' +
        '<td class="num">' + (p.valueEok != null ? nfmt(p.valueEok) + '억' : '—') + '</td><td class="small">' + esc(short(p.themeName || p.supplyLabel || p.ruleHint || '', 60)) + '</td></tr>';
    }).join('') + '</table></div>';
  }
  function finStrategyCards(tabs) {
    var sl = (tabs || {}).strategyLive || {};
    var DEF = [
      { k: 'hong', name: '홍인기 D+0', icon: '🔴' },
      { k: 'jongbe', name: '신정재 종가베팅', icon: '🌇' },
      { k: 'bij', name: '비중법사 기준봉', icon: '📐' },
      { k: 'kkangto', name: '깡통(급등)', icon: '🚀' },
      { k: 'rnzone', name: 'RN존', icon: '🎯' }
    ];
    var out = DEF.map(function (s) {
      var v = sl[s.k];
      if (!v || typeof v !== 'object') return '';
      var cards = v.cards || [];
      var names = cards.slice(0, 3).map(function (c) { return c.name || c.stockName || c.title || c.code; }).filter(Boolean);
      return '<div class="finstrat"><b>' + s.icon + ' ' + esc(s.name) + '</b>' +
        '<span class="badge ' + (cards.length ? 'ok' : '') + '">' + (cards.length ? cards.length + '종' : '후보 없음') + '</span>' +
        '<div class="small muted">' + esc(v.basisLabel || v.dayLabel || '') + (names.length ? ' · ' + esc(names.join(', ')) : '') + '</div></div>';
    }).filter(Boolean).join('');
    return out ? '<h4 style="margin:10px 0 4px">전략별 후보 (관제탑 실측)</h4><div class="fingrid">' + out + '</div>' : '';
  }
  function finCloseHtml(f) {
    var cp = (((f || {}).tabs || {}).closingPicks) || {};
    var L = [];
    L.push('<div class="banner ' + (cp.confirmed ? 'ok' : 'warn') + '" style="margin-top:8px"><span aria-hidden="true">🌇</span><div><b>종가베팅 후보</b> · ' + esc(cp.asOfLabel || '') +
      '<br><span class="small">' + esc((cp.marketBanner || {}).line || '') + '</span></div></div>');
    L.push('<h4 style="margin:10px 0 4px">🔥 테마주도주 트랙 <span class="pill">신정재·만쥬 결</span></h4>' + (finTrackRows(cp.themeTrack, 'theme') || '<div class="small muted">테마 트랙 후보가 없습니다.</div>'));
    L.push('<h4 style="margin:12px 0 4px">💧 수급주도주 트랙 <span class="pill">침착해·홍인기 결</span></h4>' + (finTrackRows(cp.supplyTrack, 'supply') || '<div class="small muted">수급 트랙 후보가 없습니다 — 재료·프로그램 조건을 통과한 종목만 올립니다.</div>'));
    L.push(finStrategyCards((f || {}).tabs));
    var rules = cp.rules || {};
    var keys = Object.keys(rules);
    if (keys.length) {
      L.push('<details style="margin-top:8px"><summary>📏 종가베팅 규칙 (' + keys.length + ')</summary><ul class="small" style="margin:6px 0 0;padding-left:18px">' +
        keys.map(function (k) { return '<li><b>' + esc(k) + '</b> — ' + esc(rules[k]) + '</li>'; }).join('') + '</ul></details>');
    }
    if ((cp.notes || []).length) L.push('<div class="small muted" style="margin-top:6px">' + esc(cp.notes.slice(0, 3).join(' · ')) + '</div>');
    return L.join('');
  }

  /* ══════════════════ 🧠 찬반 토론 (TradingAgents 식 4관점) · 🌍 글로벌 레이더 심층 분석 ══════════════════
     2026-12-08 사용자 승인 기능. 관제탑은 장중 1초 판별이 최우선이라 무거운 AI 토론은 여기(금융분석팀)에만 둔다.
     · 근거는 fox-api 실측(/api/stock-live · /api/global-radar)과 뉴스 검색(NR_API) 결과만 프롬프트에 넣는다.
     · AI 가 실패하면 규칙엔진(실측 숫자만 사용)으로 대체한다 — 없는 수치를 만들지 않는다. */
  var NL = String.fromCharCode(10);
  var DEB_STEPS = ['실측 수집 — 시세·수급·52주·재무', '재료 확인 — 뉴스·글로벌 이슈', '4관점 찬반 토론', '진입/관망 조건선 정리'];

  function debVal(v, unit, digits) {
    if (v == null || v === '' || !isFinite(Number(v))) return '—';
    var n = Number(v);
    var s = digits != null ? n.toFixed(digits) : nfmt(n);
    return s + (unit || '');
  }

  function debFacts(o) {
    var d = (o && o.detail) || {};
    var s = d.stock || {};
    var k = d.kisQuote || {};
    var isx = d.indices || [];
    var idx = {};
    isx.forEach(function (x) { if (x && x.key) idx[x.key] = x; });
    var flow = (d.indexFlowSupply || {}).kospi || {};
    var news = ((o && o.news && o.news.news) || []).slice(0, 6).map(function (x) {
      return { title: x.title || '', url: x.url || x.link || '', publisher: x.publisher || '', published: x.publishedDate || x.published || '' };
    });
    var gr = (((o && o.radar) || {}).items || []).slice(0, 4).map(function (x) {
      return { title: x.title || '', source: x.source || '', publishedKst: x.publishedKst || '', sectors: x.sectors || [], link: x.link || '' };
    });
    return {
      code: s.code || k.code || (o && o.code) || '',
      name: s.name || k.name || '',
      market: s.market || k.market || '',
      sector: k.sector || '',
      price: s.price, changePct: s.changePct, open: s.open, high: s.high, low: s.low, prevClose: s.prevClose,
      valueText: s.valueText || '', valueTotalText: s.valueTotalText || '', volume: s.volume,
      marketStatus: s.marketStatus || d.marketStatus || '', tradedAtKst: s.tradedAtKst || '',
      w52High: k.w52High, w52Low: k.w52Low, per: k.per, pbr: k.pbr, eps: k.eps, foreignHeldRate: k.foreignHeldRate,
      marketCapEok: k.marketCapEok, upperLimit: k.upperLimit, lowerLimit: k.lowerLimit,
      marketWarn: k.marketWarn || '', vi: !!k.vi, tempStop: !!k.tempStop,
      kospi: idx.KOSPI || null, kosdaq: idx.KOSDAQ || null, fx: d.fx || null, fut: (d.futures || [])[0] || null,
      supplyForeign: flow.foreign, supplyOrgan: flow.organ, supplyAt: (d.indexFlowSupply || {}).at || '',
      news: news, global: gr, atKst: d.generatedAtKst || ''
    };
  }

  function debLines(f) {
    var L = [];
    L.push('- 종목: ' + (f.name || '?') + '(' + (f.code || '?') + ') · ' + (f.market || '') + (f.sector ? ' · ' + f.sector : ''));
    L.push('- 현재가: ' + debVal(f.price) + ' (' + (f.changePct > 0 ? '+' : '') + (isFinite(f.changePct) ? Number(f.changePct).toFixed(2) : '?') + '%) · 시 ' + debVal(f.open) + ' · 고 ' + debVal(f.high) + ' · 저 ' + debVal(f.low) + ' · 전일 ' + debVal(f.prevClose));
    L.push('- 거래대금: ' + (f.valueText || '—') + (f.valueTotalText && f.valueTotalText !== f.valueText ? ' (통합 ' + f.valueTotalText + ')' : '') + ' · 시장상태 ' + (f.marketStatus || '—') + ' · 기준 ' + (f.tradedAtKst || f.atKst || '—'));
    L.push('- 52주: 최고 ' + debVal(f.w52High) + ' / 최저 ' + debVal(f.w52Low) + ' · 상한가 ' + debVal(f.upperLimit) + ' / 하한가 ' + debVal(f.lowerLimit));
    L.push('- 재무: PER ' + debVal(f.per, '', 2) + ' · PBR ' + debVal(f.pbr, '', 2) + ' · EPS ' + debVal(f.eps, '', 0) + ' · 시총 ' + debVal(f.marketCapEok, '억') + ' · 외인보유율 ' + debVal(f.foreignHeldRate, '%', 2));
    L.push('- 시장: 코스피 ' + debVal((f.kospi || {}).price) + ' (' + (isFinite(((f.kospi || {}).changePct)) ? Number((f.kospi || {}).changePct).toFixed(2) : '?') + '%) · 코스닥 ' + debVal((f.kosdaq || {}).price) + ' · 원/달러 ' + debVal((f.fx || {}).price) + ' · 나스닥선물 ' + debVal((f.fut || {}).price) + ' (' + (isFinite(((f.fut || {}).changePct)) ? Number((f.fut || {}).changePct).toFixed(2) : '?') + '%)');
    L.push('- 수급(코스피, ' + (f.supplyAt || '—') + '): 외인 ' + debVal(f.supplyForeign, '억') + ' · 기관 ' + debVal(f.supplyOrgan, '억'));
    if (f.marketWarn && f.marketWarn !== '00') L.push('- 시장경보 코드: ' + f.marketWarn + (f.vi ? ' · VI 발동' : '') + (f.tempStop ? ' · 거래정지' : ''));
    if (f.news.length) {
      L.push('- 뉴스(실측 헤드라인):');
      f.news.forEach(function (n, i) { L.push('   ' + (i + 1) + ') ' + n.title + ' — ' + (n.publisher || '') + ' ' + (n.published || '')); });
    } else L.push('- 뉴스: 수집된 헤드라인 없음(자료 없음으로 표기)');
    if (f.global.length) {
      L.push('- 오늘 글로벌 이슈(실측 헤드라인 · 섹터 태그는 예상):');
      f.global.forEach(function (g, i) { L.push('   ' + (i + 1) + ') ' + g.title + ' — ' + (g.source || '') + ' ' + (g.publishedKst || '') + ' [' + (g.sectors || []).join(', ') + ']'); });
    }
    return L.join(NL);
  }

  function debAsk(f) {
    var prompt = '너는 폭스 컴퍼니 금융분석팀의 "찬반 토론 리서처"다. 아래 [실측]만 근거로 한 종목을 4관점에서 나눠 토론하고, 마지막에 진입/관망 조건선을 정리해라.' + NL +
      '[4관점] ① 기업·공시·재료 ② 거시·글로벌·금리 ③ 수급·차트·거래대금 ④ 리스크·반대 논리' + NL +
      '[규칙]' + NL +
      '1) [실측]에 있는 수치만 쓴다. 없는 수치·사건·공시·목표가는 쓰지 말고 "확인 필요"로 적는다.' + NL +
      '2) 매수·매도 권유, 수익 보장, 리딩방 유도 금지. 단정 대신 조건과 근거를 쓴다.' + NL +
      '3) 글로벌 이슈의 섹터 태그는 "예상(가설)"이며 실제 체결·거래대금(팩트)과 섞지 않는다.' + NL +
      '4) 찬성(매수·긍정) 논거와 반대(리스크) 논거를 각각 3~4개, 서로 맞붙는 라운드 2~3개, 조건선 3개로 정리한다.' + NL +
      '5) 초보자 눈높이의 짧은 문장. 각 논거에는 어느 실측 수치에 기댔는지 evidence 로 밝힌다.' + NL +
      '[실측]' + NL + debLines(f) + NL + NL +
      'JSON만 출력: {"title":"","verdict":"","bull":[{"point":"","pov":"기업|거시|수급","evidence":""}],"bear":[{"point":"","pov":"기업|거시|수급","evidence":""}],"rounds":[{"topic":"","bull":"","bear":"","judge":""}],"conditions":{"entry":"","watch":"","invalidate":""},"body":"결론·핵심 논거·조건선을 4~8줄 평문으로"}';
    return gemini(prompt, 'draft');
  }

  /* AI 가 막혔을 때 — 실측 숫자만으로 만드는 규칙엔진 토론(숫자를 지어내지 않는다) */
  function debFallback(f) {
    var bull = [], bear = [], rounds = [];
    var price = Number(f.price), w52h = Number(f.w52High), w52l = Number(f.w52Low);
    var from52 = (price && w52h) ? Math.round((price / w52h - 1) * 1000) / 10 : null;
    var off52l = (price && w52l) ? Math.round((price / w52l - 1) * 1000) / 10 : null;
    var valEok = f.valueText || '';
    if (isFinite(f.changePct) && f.changePct > 0) bull.push({ point: '오늘 상승 흐름 — ' + Number(f.changePct).toFixed(2) + '%', pov: '수급', evidence: '현재가 ' + debVal(f.price) + ' · 대금 ' + (valEok || '—') });
    if (from52 != null && from52 <= -20) bull.push({ point: '52주 최고 대비 ' + Math.abs(from52) + '% 아래 — 되돌림 여지', pov: '수급', evidence: '52주 최고 ' + debVal(w52h) + ' / 현재 ' + debVal(price) });
    if ((f.supplyForeign || 0) > 0) bull.push({ point: '코스피 외인 순매수 ' + debVal(f.supplyForeign, '억'), pov: '수급', evidence: '투자자별 누적(' + (f.supplyAt || '—') + ')' });
    if (f.per != null && Number(f.per) > 0 && Number(f.per) < 15) bull.push({ point: 'PER ' + debVal(f.per, '', 2) + ' — 이익 대비 부담이 크지 않음', pov: '기업', evidence: 'KIS 재무 실측' });
    if (isFinite(f.changePct) && f.changePct < 0) bear.push({ point: '오늘 하락 — ' + Number(f.changePct).toFixed(2) + '%', pov: '수급', evidence: '현재가 ' + debVal(f.price) });
    if (from52 != null && from52 > -5) bear.push({ point: '52주 최고 근처(' + from52 + '%) — 위쪽 부담', pov: '수급', evidence: '52주 최고 ' + debVal(w52h) });
    if ((f.supplyForeign || 0) < 0) bear.push({ point: '코스피 외인 순매도 ' + debVal(f.supplyForeign, '억') + ' — 수급 역풍', pov: '수급', evidence: '투자자별 누적(' + (f.supplyAt || '—') + ')' });
    if (f.vi || (f.marketWarn && f.marketWarn !== '00') || f.tempStop) bear.push({ point: '시장경보·VI·거래정지 신호 확인', pov: '리스크', evidence: '경보코드 ' + (f.marketWarn || '00') + (f.vi ? ' · VI' : '') + (f.tempStop ? ' · 정지' : '') });
    if (!bull.length) bull.push({ point: '실측상 뚜렷한 매수 논거가 약함 — 확인 필요', pov: '기업', evidence: '자료에 없는 호재를 만들지 않습니다' });
    if (!bear.length) bear.push({ point: '실측상 뚜렷한 리스크 신호 없음 — 다만 재료·공시는 확인 필요', pov: '리스크', evidence: '뉴스 헤드라인 기준' });
    rounds.push({ topic: '수급 vs 가격 위치', bull: bull[0].point, bear: bear[0].point, judge: '두 논거 모두 실측 숫자에서 나왔습니다 — 어느 쪽이 우세한지는 대금 지속과 외인 방향으로 확인.' });
    if (bull[1] || bear[1]) rounds.push({ topic: '재무 vs 시장 분위기', bull: (bull[1] || bull[0]).point, bear: (bear[1] || bear[0]).point, judge: '시장(코스피 ' + debVal((f.kospi || {}).price) + ') 방향과 종목 대금을 함께 봅니다.' });
    return {
      title: (f.name || f.code) + ' — 4관점 찬반 정리(규칙엔진)',
      verdict: 'AI 토론이 막혀 실측 숫자만으로 정리했습니다. 매수·매도 판단은 조건선과 대금으로 직접 확인하세요.',
      bull: bull, bear: bear, rounds: rounds,
      conditions: {
        entry: '거래대금 ' + (f.valueText || '—') + ' 이상 유지 + 현재가(' + debVal(f.price) + ') 위 5분봉 흐름일 때만 검토 — 대금이 줄면 진입 보류',
        watch: '외인 순매도 지속 또는 코스피 -1% 이하 이탈 시 관망',
        invalidate: '전일 종가(' + debVal(f.prevClose) + ') 종가 이탈 — 그 아래에서는 이 시나리오 무효'
      },
      body: (f.name || f.code) + ': ' + bull[0].point + ' / 반대: ' + bear[0].point + ' — 조건선은 진입·관망·무효화 3줄로 정리했습니다.',
      engine: 'rule'
    };
  }

  function debNorm(j, f) {
    var o = j || {};
    var arr = function (a) { return Array.isArray(a) ? a.filter(function (x) { return x && (x.point || x.text || x.title); }).map(function (x) { return { point: x.point || x.text || x.title, pov: x.pov || '', evidence: x.evidence || x.basis || '' }; }) : []; };
    var rounds = Array.isArray(o.rounds) ? o.rounds.filter(function (r) { return r && (r.topic || r.bull || r.bear); }).map(function (r) { return { topic: r.topic || '', bull: r.bull || '', bear: r.bear || '', judge: r.judge || r.verdict || '' }; }) : [];
    var c = o.conditions || {};
    var out = {
      title: o.title || ((f.name || f.code) + ' 찬반 토론'),
      verdict: o.verdict || o.summary || '',
      bull: arr(o.bull || o.pros || o.buy), bear: arr(o.bear || o.cons || o.risk),
      rounds: rounds,
      conditions: { entry: c.entry || c.buy || '', watch: c.watch || c.wait || '', invalidate: c.invalidate || c.stop || '' },
      body: o.body || ''
    };
    if (!out.bull.length || !out.bear.length) throw new Error('AI 응답에 찬반 논거가 비었습니다');
    return out;
  }

  function debStart() {
    var st = state.debate;
    var inp = $('#debIn');
    var q = String((inp && inp.value) || st.q || '').trim();
    if (!q) { toast('종목명이나 6자리 코드를 넣어 주세요 — 예) 삼성전자 / 005930'); return; }
    if (st.busy) return;
    st.q = q; st.busy = true; st.err = ''; st.res = null; st.facts = null; st.step = 1; st.at = 0;
    var y = window.scrollY; render(); window.scrollTo(0, y);
    var codeRe = /^(?:\d{6}|\d{4}[A-Z]\d)$/i;
    var p0 = codeRe.test(q)
      ? Promise.resolve({ code: q.toUpperCase(), name: '' })
      : fetchJson(FIN_API + '/api/stock-live?q=' + encodeURIComponent(q), 26000).then(function (j) {
        var list = (j && j.stocks) || [];
        var hit = null;
        for (var i = 0; i < list.length; i++) { if (String(list[i].name || '') === q) { hit = list[i]; break; } }
        if (!hit) hit = list[0];
        if (!hit || !hit.code) throw new Error('종목을 찾지 못했습니다 — 코드 6자리로 다시 시도해 주세요');
        return { code: hit.code, name: hit.name || '' };
      });
    p0.then(function (r) {
      st.step = 2;
      var yy = window.scrollY; render(); window.scrollTo(0, yy);
      return Promise.all([
        fetchJson(FIN_API + '/api/stock-live?code=' + encodeURIComponent(r.code), 26000),
        fetchJson(NR_API + '/?cat=economy&q=' + encodeURIComponent(r.name || r.code), 16000).catch(function () { return null; }),
        fetchJson(FIN_API + '/api/global-radar?n=4', 14000).catch(function () { return null; })
      ]).then(function (a) { return { code: r.code, name: r.name, detail: a[0], news: a[1], radar: a[2] }; });
    }).then(function (o) {
      st.facts = debFacts(o);
      st.step = 3;
      var y2 = window.scrollY; render(); window.scrollTo(0, y2);
      return debAsk(st.facts).then(function (j) {
        st.res = debNorm(j, st.facts);
        st.engine = hasUserKey() ? 'Gemini(개인 키)' : '🦊 서버 AI';
      }).catch(function (e) {
        st.res = debFallback(st.facts);
        st.engine = '규칙엔진(실측)';
        st.err = 'AI 토론 실패(' + shortErr(e) + ') — 실측 숫자로만 정리했습니다';
      });
    }).then(function () {
      st.step = 4; st.busy = false; st.at = Date.now();
      var y3 = window.scrollY; render(); window.scrollTo(0, y3);
      toast('🧠 찬반 토론 완료 — ' + (st.facts ? (st.facts.name || st.facts.code) : ''), 2200);
    }).catch(function (e) {
      st.busy = false; st.err = shortErr(e);
      var y4 = window.scrollY; render(); window.scrollTo(0, y4);
    });
  }

  function debBlock(arr, tone) {
    if (!arr || !arr.length) return '<div class="small muted">논거가 비었습니다.</div>';
    return '<ul style="margin:4px 0 0;padding-left:16px;font-size:12px;line-height:1.55">' + arr.map(function (x) {
      return '<li style="margin-bottom:5px"><b>' + esc(x.point) + '</b>' + (x.pov ? ' <span class="pill" style="font-size:9px">' + esc(x.pov) + '</span>' : '') +
        (x.evidence ? '<div class="small muted">근거: ' + esc(x.evidence) + '</div>' : '') + '</li>';
    }).join('') + '</ul>';
  }

  function debHtml() {
    var st = state.debate, f = st.facts, r = st.res;
    var L = [];
    L.push('<div class="banner ' + (st.err ? 'warn' : 'ok') + '" style="margin-top:8px"><span aria-hidden="true">🧠</span><div><b>TradingAgents 식 4관점 찬반 토론</b> — ① 기업·공시·재료 ② 거시·글로벌·금리 ③ 수급·차트·거래대금 ④ 리스크·반대 논리로 나눠 <b>매수 논거 vs 반대 논거</b>를 맞붙이고, 마지막에 <b>진입/관망 조건선</b>을 정리합니다.<br><span class="small">근거: fox-api 실측(시세·수급·52주·재무)과 뉴스 헤드라인. 실측에 없는 수치는 AI가 쓰지 못하게 막았습니다.</span></div></div>');
    L.push('<div class="row" style="margin-top:8px"><input type="text" id="debIn" value="' + esc(st.q || '') + '" placeholder="종목명 또는 6자리 코드 — 예) 삼성전자 / 005930" style="flex:1;min-width:150px;background:var(--panel3);border:1px solid var(--line2);border-radius:10px;padding:8px 9px;color:var(--ink)" />' +
      '<button type="button" class="btn primary" data-act="debStart"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? '⏳ 토론 중…' : '🧠 찬반 토론 실행') + '</button></div>');
    var wc = watchCodes();
    if (wc.length) L.push('<div class="chips" style="margin-top:6px"><span class="small muted" style="margin-right:4px">관심종목</span>' +
      wc.slice(0, 6).map(function (c) { return '<button type="button" class="fchip" data-act="debPick" data-v="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>');
    if (st.busy && st.step) {
      L.push('<div style="margin-top:10px;font-size:11.5px;line-height:1.7">' + DEB_STEPS.map(function (s, i) {
        var n = i + 1;
        var mark = n < st.step ? '✅' : (n === st.step ? '⏳' : '·');
        return '<div class="' + (n === st.step ? '' : 'muted') + '">' + mark + ' ' + esc(s) + '</div>';
      }).join('') + '</div>');
    }
    if (f) {
      L.push('<div class="banner ok" style="margin-top:10px"><span aria-hidden="true">📊</span><div><b>' + esc(f.name || '') + '</b> <span class="muted small">' + esc(f.code) + (f.market ? ' · ' + esc(f.market) : '') + (f.sector ? ' · ' + esc(f.sector) : '') + '</span><br>' +
        '<b class="' + dirCls(f.changePct) + '">' + debVal(f.price) + ' (' + (f.changePct > 0 ? '+' : '') + (isFinite(f.changePct) ? Number(f.changePct).toFixed(2) : '?') + '%)</b>' +
        ' <span class="small muted">대금 ' + esc(f.valueText || '—') + ' · 52주 ' + debVal(f.w52Low) + '~' + debVal(f.w52High) + ' · 기준 ' + esc(f.tradedAtKst || f.atKst || '') + '</span></div></div>');
    }
    if (st.err) L.push('<div class="banner warn"><span aria-hidden="true">⚠️</span><div>' + esc(st.err) + '</div></div>');
    if (r) {
      L.push('<h4 style="margin:12px 0 4px">🥊 ' + esc(r.title) + ' <span class="pill">' + esc(st.engine) + '</span></h4>');
      if (r.verdict) L.push('<div class="small" style="margin-bottom:6px">' + esc(r.verdict) + '</div>');
      L.push('<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px">' +
        '<div style="background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.35);border-radius:8px;padding:8px 10px"><b style="color:#6ee7b7">🟢 매수·긍정 논거</b>' + debBlock(r.bull, 'bull') + '</div>' +
        '<div style="background:rgba(248,113,113,0.08);border:1px solid rgba(248,113,113,0.35);border-radius:8px;padding:8px 10px"><b style="color:#fca5a5">🔴 반대·리스크 논거</b>' + debBlock(r.bear, 'bear') + '</div></div>');
      if ((r.rounds || []).length) {
        L.push('<h4 style="margin:12px 0 4px">🗣 라운드 토론</h4>');
        r.rounds.forEach(function (x, i) {
          L.push('<div style="border-left:3px solid var(--line2);padding:2px 0 2px 8px;margin-bottom:7px"><b class="small">R' + (i + 1) + '. ' + esc(x.topic || '') + '</b>' +
            '<div class="small" style="margin-top:2px"><span style="color:#6ee7b7">긍정</span> ' + esc(x.bull || '') + '</div>' +
            '<div class="small"><span style="color:#fca5a5">반대</span> ' + esc(x.bear || '') + '</div>' +
            (x.judge ? '<div class="small muted">판정: ' + esc(x.judge) + '</div>' : '') + '</div>');
        });
      }
      var c = r.conditions || {};
      L.push('<h4 style="margin:12px 0 4px">📏 진입 / 관망 조건선</h4><div class="items">' +
        [['진입 조건', c.entry, '#38bdf8'], ['관망 조건', c.watch, '#fbbf24'], ['무효화(손절)', c.invalidate, '#f87171']].map(function (x) {
          return '<div class="item"><div class="idx" style="background:' + x[2] + ';color:#0b1220">' + esc(x[0].slice(0, 2)) + '</div><div class="it"><b>' + esc(x[0]) + '</b><div class="im"><span>' + esc(x[1] || '확인 필요') + '</span></div></div></div>';
        }).join('') + '</div>');
      L.push('<div class="small muted" style="margin-top:8px">※ 이 리포트는 리서치 정리이며 매수·매도 권유가 아닙니다. 조건선은 실측 수치로만 계산했고, 뉴스 재료·공시의 사실 여부는 원문으로 확인하세요.</div>');
      if (f && (f.news || []).length) {
        L.push('<details style="margin-top:8px"><summary>📎 근거 뉴스 헤드라인 ' + f.news.length + '건</summary><div class="items" style="margin-top:6px">' + f.news.map(function (n, i) {
          var u = safeUrl(n.url);
          return '<div class="item"><div class="idx">' + (i + 1) + '</div><div class="it">' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(n.title) + '</a>' : '<span>' + esc(n.title) + '</span>') + '<div class="im"><span>' + esc(n.publisher || '') + '</span><span>' + esc(n.published || '') + '</span></div></div></div>';
        }).join('') + '</div></details>');
      }
    }
    return L.join('');
  }

  function finDebateHtml() { return debHtml(); }

  /* ── 🌍 글로벌 레이더 심층 분석 (이슈 → 국내 섹터/테마) ── */
  function grLoad(force) {
    var g = state.gradar;
    if (g.busy) return;
    if (!force && g.data && Date.now() - g.at < 15 * 60000) return;
    g.busy = true; render();
    fetchJson(FIN_API + '/api/global-radar?n=4' + (force ? '&fresh=1' : ''), 20000)
      .then(function (j) { g.data = j; g.at = Date.now(); g.err = (j && j.ok === false) ? '피드를 읽지 못했습니다' : ''; })
      .catch(function (e) { g.err = shortErr(e); })
      .then(function () { g.busy = false; if (state.tab === 'economy' && state.finOpen === 'gradar') { var y = window.scrollY; render(); window.scrollTo(0, y); } });
  }

  function grAsk() {
    var g = state.gradar, d = g.data;
    var items = ((d && d.items) || []);
    var L = [];
    items.forEach(function (x, i) {
      L.push((i + 1) + ') ' + x.title + ' — ' + (x.source || '') + ' ' + (x.publishedKst || '') + ' [예상 섹터: ' + (x.sectors || []).join(', ') + ']');
    });
    var mkt = '';
    var prompt = '너는 폭스 컴퍼니 금융분석팀의 글로벌 이슈 분석 기자다. 아래 [오늘 글로벌 이슈]는 실제 RSS 헤드라인이고, 대괄호 섹터는 키워드 규칙으로 붙인 예상이다.' + NL +
      '[할 일] 각 이슈가 왜 국내 어느 섹터·테마에 영향을 줄 수 있는지(수혜/피해 시나리오)를 정리하고, 장전 브리핑에 바로 붙일 초안을 써라.' + NL +
      '[규칙]' + NL +
      '1) 헤드라인에 있는 사실만 쓴다. 종목명·수치는 지어내지 말고, 근거가 없으면 "확인 필요"로 적는다.' + NL +
      '2) 이것은 "이슈 기반 예상(가설)"이다 — 실제 장중 거래대금·체결(팩트)과 섞지 말고 문장마다 "예상"임을 드러낸다.' + NL +
      '3) 매수·매도 권유·수익 보장 금지. 초보자 눈높이로 짧게.' + NL +
      '[오늘 글로벌 이슈]' + NL + L.join(NL) + NL + NL +
      'JSON만 출력: {"title":"","summary":"","items":[{"issue":"","benefit":[""],"hurt":[""],"themes":[""],"up":"","down":""}],"draft":"장전 브리핑 초안 3~6줄","body":"요약 평문 3~6줄"}';
    return gemini(prompt, 'draft');
  }

  function grAnalyze() {
    var g = state.gradar;
    if (g.resBusy) return;
    if (!g.data || !(g.data.items || []).length) { toast('먼저 글로벌 레이더를 불러와 주세요'); grLoad(true); return; }
    g.resBusy = true; g.resErr = ''; render();
    grAsk().then(function (j) {
      var o = j || {};
      var items = Array.isArray(o.items) ? o.items.map(function (x) {
        return { issue: x.issue || '', benefit: x.benefit || [], hurt: x.hurt || [], themes: x.themes || [], up: x.up || '', down: x.down || '' };
      }) : [];
      if (!items.length && !o.body && !o.summary) throw new Error('응답이 비었습니다');
      g.res = { title: o.title || '오늘 글로벌 이슈 → 국내 테마(예상)', summary: o.summary || '', items: items, draft: o.draft || '', body: o.body || '' };
      g.resEngine = hasUserKey() ? 'Gemini(개인 키)' : '🦊 서버 AI';
    }).catch(function (e) {
      g.resErr = shortErr(e);
    }).then(function () {
      g.resBusy = false; var y = window.scrollY; render(); window.scrollTo(0, y);
    });
  }

  function grToCard() {
    var g = state.gradar, r = g.res, d = g.data;
    var L = [];
    if (r) {
      L.push('**' + (r.title || '글로벌 이슈 → 국내 테마') + '**');
      if (r.summary) L.push('', r.summary);
      (r.items || []).forEach(function (x) {
        L.push('', '- **' + x.issue + '**');
        if (x.benefit && x.benefit.length) L.push('  · 수혜 예상: ' + x.benefit.join(', '));
        if (x.hurt && x.hurt.length) L.push('  · 피해 예상: ' + x.hurt.join(', '));
        if (x.themes && x.themes.length) L.push('  · 국내 테마: ' + x.themes.join(', '));
        if (x.up || x.down) L.push('  · 시나리오: ' + [x.up, x.down].filter(Boolean).join(' / '));
      });
      if (r.draft) L.push('', '**장전 브리핑 초안**', r.draft);
    } else {
      L.push('**🌍 오늘 글로벌 이슈 → 국내 섹터(예상)**');
      ((d && d.items) || []).forEach(function (x, i) {
        L.push((i + 1) + '. ' + x.title + ' — ' + (x.source || '') + ' ' + (x.publishedKst || '') + ' → ' + (x.sectors || []).join(', '));
      });
    }
    L.push('', '> 이슈 기반 예상(가설) · 실제 장중 거래대금·체결(팩트)과 다릅니다.');
    var sources = ((d && d.items) || []).filter(function (x) { return safeUrl(x.link); }).map(function (x) { return { title: x.title, publisher: x.source || '', url: x.link }; });
    mkCard({ dept: 'economy', title: '🌍 ' + ((r && r.title) || '글로벌 이슈 → 국내 테마(예상)'), subtitle: ((d && d.generatedAtKst) || '') + ' · 이슈 기반 예상', body: L.join(NL), badge: r ? '가설(AI)' : '실측+규칙', badgeTone: 'gold', sources: sources });
    toast('📥 결재함에 글로벌 이슈 초안을 올렸습니다');
  }

  function finGradarHtml() {
    var g = state.gradar, d = g.data, r = g.res;
    if (!d && !g.err && !g.busy) grLoad(false);
    var L = [];
    L.push('<div class="banner warn" style="margin-top:8px"><span aria-hidden="true">🌍</span><div><b>글로벌 레이더 — 이슈 기반 예상(가설)</b><br><span class="small">무료 공개 RSS(BBC World·Business, OilPrice, 연합뉴스 국제·경제)에서 읽은 <b>실제 헤드라인·시각</b>에, 키워드 규칙으로 <b>국내 섹터 태그</b>를 붙입니다. 태그는 예상이며 <b>실제 장중 거래대금·체결(팩트)과 다릅니다</b>.</span></div></div>');
    L.push('<div class="row" style="margin-top:8px"><span class="small muted">' + (d ? esc(d.generatedAtKst || '') + ' 기준 · 15분 캐시' : (g.busy ? '불러오는 중…' : '아직 못 읽었습니다')) + '</span><span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="grLoad"' + (g.busy ? ' disabled' : '') + '>🔄 새로 읽기</button>' +
      '<button type="button" class="btn sm primary" data-act="grAnalyze"' + (g.resBusy || !d ? ' disabled' : '') + '>' + (g.resBusy ? '⏳ 분석 중…' : '🧠 국내 테마 심층 분석') + '</button></div>');
    if (g.err) L.push('<div class="banner warn"><span aria-hidden="true">⚠️</span><div>' + esc(g.err) + ' — 옛 헤드라인으로 채우지 않습니다.</div></div>');
    if (d && (d.items || []).length) {
      L.push('<div class="items" style="margin-top:8px">' + d.items.map(function (x) {
        var u = safeUrl(x.link);
        return '<div class="item"><div class="idx">' + esc(x.rank) + '</div><div class="it">' +
          (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' : '<span>' + esc(x.title) + '</span>') +
          '<div class="im"><span>' + esc(x.source || '') + '</span><span>' + esc(x.publishedKst || '') + '</span><span>' + esc(x.ageText || '') + '</span></div>' +
          '<div class="chips" style="margin-top:3px">' + (x.sectors || []).map(function (s) { return '<span class="fchip">' + esc(s) + '</span>'; }).join('') + '</div>' +
          '</div></div>';
      }).join('') + '</div>');
      if ((d.sources || []).length) L.push('<div class="small muted" style="margin-top:6px">소스 ' + d.sources.filter(function (s) { return s.ok; }).length + '/' + d.sources.length + '개 정상 · ' + d.sources.map(function (s) { return esc(s.name) + (s.ok ? '✓' : '✕'); }).join(' · ') + '</div>');
    } else if (d) L.push('<div class="empty">지금은 읽어 온 글로벌 이슈가 없습니다 — 잠시 뒤 [새로 읽기]를 눌러 주세요.</div>');
    if (g.resErr) L.push('<div class="banner warn"><span aria-hidden="true">⚠️</span><div>AI 심층 분석 실패(' + esc(g.resErr) + ') — 위 실측 헤드라인과 섹터 태그를 그대로 보세요.</div></div>');
    if (r) {
      L.push('<h4 style="margin:12px 0 4px">🧠 ' + esc(r.title || '오늘 글로벌 이슈 → 국내 테마(예상)') + ' <span class="pill">' + esc(g.resEngine) + '</span></h4>');
      if (r.summary) L.push('<div class="small" style="margin-bottom:6px">' + esc(r.summary) + '</div>');
      if ((r.items || []).length) L.push((r.items || []).map(function (x) {
        return '<div style="border:1px solid var(--line2);border-radius:8px;padding:8px 10px;margin-bottom:7px"><b class="small">' + esc(x.issue) + '</b>' +
          (x.benefit && x.benefit.length ? '<div class="small" style="margin-top:3px"><span style="color:#6ee7b7">수혜 예상</span> ' + esc(x.benefit.join(', ')) + '</div>' : '') +
          (x.hurt && x.hurt.length ? '<div class="small"><span style="color:#fca5a5">피해 예상</span> ' + esc(x.hurt.join(', ')) + '</div>' : '') +
          (x.themes && x.themes.length ? '<div class="small"><span style="color:#7dd3fc">국내 테마</span> ' + esc(x.themes.join(', ')) + '</div>' : '') +
          ((x.up || x.down) ? '<div class="small muted">시나리오: ' + esc([x.up, x.down].filter(Boolean).join(' / ')) + '</div>' : '') + '</div>';
      }).join(''));
      if (r.draft) L.push('<div class="banner ok"><span aria-hidden="true">📝</span><div><b>장전/마감 브리핑 초안</b><br><span class="small">' + esc(r.draft) + '</span></div></div>');
      L.push('<div class="row" style="margin-top:6px"><button type="button" class="btn sm primary" data-act="grToCard">📥 결재함에 초안 올리기</button></div>');
      L.push('<div class="small muted" style="margin-top:6px">※ 이 초안은 "이슈 기반 예상(가설)"입니다 — 07:05 장전·20:05 마감 브리핑에서 실제 체결(팩트)과 칸을 나눠 씁니다.</div>');
    }
    return L.join('');
  }

  function viewEconomy() {
    var cur = state.finOpen || 'brief';
    if (!state.fin && !state.finErr && !state.finLoading) finLoad();
    if (cur === 'watch' && !state.quotesAt && !state.quotesBusy) loadQuotes();
    var f = state.fin || {};
    var eco = (state.data || {}).economy || {};
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>📈 금융분석팀</b><span class="hint">fox-api 실시간 + 관제탑 실측 — 숫자는 받은 값만 씁니다</span></div>' +
      chipRow('보기', FIN_TABS, cur, 'finTab') +
      '<div class="row" style="padding-left:2px"><span class="small muted">기준 ' + esc(((f.brief || {}).generatedAtLabel) || eco.asOf || '') + '</span><span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="finRefresh">🔄 새로고침</button></div>' +
      (state.finErr ? '<div class="banner warn"><span aria-hidden="true">⚠️</span><div>' + esc(state.finErr) + '</div></div>' : '') +
      '</section>';
    var body = '';
    if (cur === 'brief') body = finKpis(f) + finBriefHtml(f);
    else if (cur === 'watch') body = finWatchHtml();
    else if (cur === 'debate') body = finDebateHtml();
    else if (cur === 'gradar') body = finGradarHtml();
    else if (cur === 'news') body = finNewsHtml(f);
    else if (cur === 'open') body = finOpenHtml(f);
    else body = finCloseHtml(f);
    return panel + '<div class="panel pad" style="margin-top:10px">' + body + '</div>' + cardsHtml('economy') + keyHint();
  }

  function economyText(eco, cat) {
    var L = [];
    if (cat === 'all' || cat === 'market') {
      L.push('**시황 — ' + (eco.asOf || '저장 실측') + '**');
      if (eco.briefTitle) L.push('- 브리핑: ' + eco.briefTitle);
      (eco.indices || []).forEach(function (i) { L.push('- ' + i.name + ' ' + i.value + ' (' + i.change + ')'); });
      if (eco.summaryLine) L.push('- ' + eco.summaryLine);
    }
    if (cat === 'all' || cat === 'theme') {
      L.push('', '**주도테마·신호 점수**');
      if (eco.themes && eco.themes.length) L.push('- 테마: ' + eco.themes.join(' · '));
      if (eco.scorecardHeadline) L.push('- 점수표: ' + eco.scorecardHeadline);
      (eco.picks || []).forEach(function (p) {
        L.push('- ' + p.name + ' — ' + (p.verdict || '') + (p.changePct != null ? ' ' + p.changePct + '%' : '') + (p.valueEok ? ' · 대금 ' + p.valueEok + '억' : ''));
      });
    }
    if (cat === 'all' || cat === 'flow') {
      L.push('', '**수급**');
      var sm = eco.scorecardSummary || {};
      if (sm.measured) L.push('- 신호 ' + sm.measured + '건 채점: 상승 ' + (sm.up || 0) + ' · 하락 ' + (sm.down || 0) + ' · 보합 ' + (sm.held || 0));
      L.push('- 수급 상세(투자자별 매매)는 저장 실측에 없습니다 — 관제탑 수급 탭에서 확인하세요.');
    }
    L.push('', '> 기준: ' + (eco.asOfAt || '') + ' · ' + (eco.note || ''));
    return L.join('\n');
  }

  function runEconomy(cat, form) {
    var eco = (state.data || {}).economy || {};
    state.runBusy = true; state.runMsg = '금융분석팀 실행 중…'; render();
    var base = economyText(eco, cat);
    var title = { all: '증시 통합', market: '시황', theme: '주도테마', flow: '수급' }[cat] || '증시';
    var sources = (eco.sources || []).map(function (s) { return { title: s, publisher: '관제탑 실측', url: '' }; });
    if (form === 'sum') {
      state.runBusy = false; state.runMsg = '';
      state.lastRun.economy = { cat: cat, form: form };
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — 실측 정리', subtitle: eco.asOf || '', body: base, badge: '실측', badgeTone: 'ok', sources: sources });
      return;
    }
    var prompt = '너는 폭스 컴퍼니 금융분석팀 기자다. 아래 관제탑 실측만 근거로 ' + (form === 'blog' ? '블로그 초안(1200~2000자, 소제목 3개, 표 1개)' : '쇼츠 대본(6컷, 자막+나레이션, 45~70초)') + '을 써라.\n' +
      '규칙: 자료에 없는 수치·종목·사건 금지, 단정·매수권유 금지, 초보자 눈높이, 결론 먼저, 각 사실에 근거 표시. 표는 마크다운 표로 — 머리글 행부터 각 행을 | 로 구분한 한 줄로 써라(예: | 종목 | 등락률 |).\n' +
      manualBlock('economy') +
      '\n[실측]\n' + base + '\n\nJSON만 출력: {"title":"","body":"","scenes":[{"t":"","sub":"","narr":""}]}';
    gemini(prompt, 'draft').then(function (j) {
      state.runBusy = false; state.runMsg = ''; state.lastRun.economy = { cat: cat, form: form };
      var body = j.body || '';
      if (form === 'shorts' && j.scenes) body = (j.title ? '**' + j.title + '**\n\n' : '') + j.scenes.map(function (s) { return '- `' + (s.t || '') + '` **' + (s.sub || '') + '** — ' + (s.narr || ''); }).join('\n');
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — ' + (j.title || '초안'), subtitle: eco.asOf || '', body: body, badge: hasUserKey() ? 'Gemini' : '🦊 서버 AI', badgeTone: 'info', sources: sources });
    }).catch(function (e) {
      state.runBusy = false; state.runMsg = '⚠️ AI 실패: ' + shortErr(e); render();
      state.lastRun.economy = { cat: cat, form: form };
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — 실측 정리', subtitle: eco.asOf || '', body: base, badge: '규칙엔진', badgeTone: 'gold', sources: sources });
      toast('AI 호출이 안 되어 실측 정리로 대체했습니다 (' + shortErr(e) + ')');
    });
  }

  /* ────────────────────────── 인재개발팀 ────────────────────────── */
  /* ══════════════════════ 🧪 인재개발팀 v3 — 이차전지 KB + 실무 대백과 + 논문 + AI 종합 답변 ══════════════════════
     · 교과서 7권(마스터 교육자료 v5.1 포함) + 실무 대백과 61항목을 data/battery_kb_public.json(정적) 한 파일로 받아
       브라우저에서 즉시(수십 ms) 검색한다. 서버 왕복 없음.
     · 논문은 fox-newsroom-search 워커의 ?action=papers (arXiv · Semantic Scholar)로 찾는다.
     · 일반 웹 자료(네이버 웹문서)는 트렌드 조사팀과 같은 워커의 mode=web 으로 함께 찾는다 — 교재·논문에 없는
       최신 용어·일반 기술 설명을 보완한다(웹검색이 막혀도 교과서·논문은 그대로 보인다).
     · 질문 하나로 교과서 근거 + 논문 + 웹 자료 + AI 종합 답변을 한 화면에 모은다. */
  var KB_URL = './data/battery_kb_public.json';
  var BATT_QUICK = ['dQ/dV가 뭐야?', '실리콘 음극 스웰링 논문 찾아줘', 'ORI·LLI·LAM 차이', 'SEI 형성 원리', 'N/P ratio 설계 기준', '가스 발생 원인'];

  function kbLoad() {
    if (state.batt) return Promise.resolve(state.batt);
    if (state.battLoading) return state.battPromise;
    state.battLoading = true; state.battErr = '';
    state.battPromise = fetchJson(KB_URL, 20000).then(function (j) {
      state.batt = { sections: (j && j.sections) || [], books: (j && j.books) || [], count: (j && j.count) || ((j && j.sections) || []).length, builtAt: (j && j.builtAt) || '', sources: (j && j.sources) || [] };
      state.battLoading = false;
      if (state.tab === 'tech') render();
      return state.batt;
    }).catch(function (e) {
      state.battLoading = false; state.battErr = shortErr(e);
      if (state.tab === 'tech') render();
      return null;
    });
    return state.battPromise;
  }
  function kbNorm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s\-_/·.,()\[\]'"“”‘’]+/g, ''); }
  function kbTokens(q) {
    return String(q || '').toLowerCase().split(/[\s,+/]+/).map(function (t) { return t.replace(/[?？!.]/g, '').trim(); })
      .filter(function (t) { return t.length >= 2; }).slice(0, 8);
  }
  function kbSnippet(text, tokens) {
    var s = String(text || '');
    var low = s.toLowerCase(), at = -1;
    tokens.forEach(function (t) { var i = low.indexOf(t.toLowerCase()); if (at < 0 || (i >= 0 && i < at)) at = i; });
    if (at < 0) return short(s, 220);
    var a = Math.max(0, at - 70);
    return (a ? '…' : '') + s.slice(a, a + 240) + '…';
  }
  function kbSearch(q, n) {
    var kb = state.batt || { sections: [] }, toks = kbTokens(q);
    if (!toks.length) return [];
    /* 영숫자 혼합 고유 코드(bm720h, ncm89, lb126 등)가 질문에 있으면, 그 코드가 안 들어간 일반 용어 매칭은 제외 */
    var codeToks = toks.filter(function (t) { return /[a-z]/i.test(t) && /[0-9]/.test(t); }).map(kbNorm);
    var out = [];
    (kb.sections || []).forEach(function (x) {
      var T = kbNorm(x.title), H = kbNorm(x.chapter), G = kbNorm(x.tag), K = kbNorm(x.keywords), B = kbNorm(x.text);
      var all = T + ' ' + K + ' ' + H + ' ' + G + ' ' + B;
      if (codeToks.length) {
        var hasCode = codeToks.some(function (c) { return all.indexOf(c) >= 0; });
        if (!hasCode) return;
      }
      var score = 0, hits = 0;
      toks.forEach(function (t) {
        var k = kbNorm(t), hit = false;
        if (T.indexOf(k) >= 0) { score += 6; hit = true; }
        if (K.indexOf(k) >= 0) { score += 3; hit = true; }
        if (H.indexOf(k) >= 0) { score += 2; hit = true; }
        if (G.indexOf(k) >= 0) { score += 1; hit = true; }
        if (B.indexOf(k) >= 0) { score += 1; hit = true; }
        if (hit) hits++;
      });
      if (hits) out.push({ x: x, score: score + hits * 2 });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, n || 8).map(function (o) { return { id: o.x.id, book: o.x.book, chapter: o.x.chapter, title: o.x.title, tag: o.x.tag, text: o.x.text, snippet: kbSnippet(o.x.text, toks), score: o.score, src: o.x.src }; });
  }

  function papersFind(q) {
    var u = NR_API + '/?action=papers&n=6&q=' + encodeURIComponent(q || '');
    state.papersBusy = true;
    return fetchJson(u, 25000).then(function (j) {
      state.battPapers = { items: (j && j.items) || [], notes: (j && j.notes) || [], at: Date.now(), q: q };
      state.papersBusy = false;
      if (state.tab === 'tech') render();
      return state.battPapers;
    }).catch(function (e) {
      state.papersBusy = false;
      state.battPapers = { items: [], error: shortErr(e), at: Date.now(), q: q };
      if (state.tab === 'tech') render();
      return state.battPapers;
    });
  }

  /* 🌐 일반 웹 검색 — 트렌드 조사팀과 같은 워커(mode=web, 네이버 웹문서)를 쓴다.
     질문 전체를 키워드로 넘기고, 10건 중 앞 8건을 화면에, 그중 5건을 AI 발췌에 쓴다. */
  function webFind(q) {
    var u = NR_API + '/?cat=tech_trend&mode=web&q=' + encodeURIComponent(q || '');
    state.battWebBusy = true;
    return fetchJson(u, 22000).then(function (j) {
      var items = ((j && j.web) || []).map(normWeb).filter(function (x) { return x.title && x.url; }).slice(0, 8);
      if (items.length) return { items: items, notes: (j && j.notes) || [] };
      /* 긴 문장으로 0건이면 영숫자 코드 또는 핵심 2단어로 재검색 */
      var toks = kbTokens(q);
      var codeTok = toks.filter(function (t) { return /[a-z]/i.test(t) && /[0-9]/.test(t); })[0];
      var subQ = codeTok || toks.slice(0, 2).join(' ');
      if (!subQ || subQ === String(q || '').trim()) return { items: [], notes: (j && j.notes) || [] };
      return fetchJson(NR_API + '/?cat=tech_trend&mode=web&q=' + encodeURIComponent(subQ), 22000).then(function (j2) {
        var items2 = ((j2 && j2.web) || []).map(normWeb).filter(function (x) { return x.title && x.url; }).slice(0, 8);
        return { items: items2, notes: ((j2 && j2.notes) || []).concat(['핵심어 "' + subQ + '"로 보완 검색']) };
      });
    }).then(function (res) {
      state.battWebBusy = false;
      state.battWeb = { items: res.items, notes: res.notes, at: Date.now(), q: q };
      if (state.tab === 'tech') render();
      return state.battWeb;
    }).catch(function (e) {
      state.battWebBusy = false;
      state.battWeb = { items: [], error: shortErr(e), at: Date.now(), q: q };
      if (state.tab === 'tech') render();
      return state.battWeb;
    });
  }

  function battAsk(aiToo) {
    var q = String(state.battQ || '').trim();
    if (!q) { toast('질문을 넣어 주세요 — 예) dQ/dV가 뭐야?'); return; }
    state.battBusy = true; state.battErr = ''; state.battAsk = null;
    state.battWeb = null; state.battWebBusy = true;
    if (state.tab === 'tech') render();
    /* 교과서(KB)·논문·일반 웹을 병렬로 — 하나가 늦거나 막혀도 나머지는 그대로 보인다 */
    var pKb = kbLoad().then(function (kb) {
      if (!kb) return null;
      state.battHits = kbSearch(q, 8);
      return kb;
    });
    Promise.all([pKb, papersFind(q), webFind(q)]).then(function (res) {
      var kb = res[0], pp = res[1], ww = res[2];
      var hits = state.battHits || [], papers = (pp && pp.items) || [], web = (ww && ww.items) || [];
      state.battBusy = false;
      if (state.tab === 'tech') render();
      if (!kb) { state.battErr = state.battErr || 'KB를 읽지 못했습니다'; return; }
      if (!aiToo) return;
      var excerpts = hits.slice(0, 6).map(function (h, i) {
        return '[교과서' + (i + 1) + '] ' + (h.book || '') + ' · ' + (h.title || '') + '\n' + short(h.text || '', 700);
      }).join('\n\n');
      var pblock = papers.slice(0, 4).map(function (p, i) {
        return '[논문' + (i + 1) + '] ' + (p.title || '') + ' — ' + (p.authors || '') + ' (' + (p.year || '') + ', ' + (p.venue || p.source || '') + ')\n' + short(p.abstract || '', 500);
      }).join('\n\n');
      var wblock = web.slice(0, 5).map(function (w, i) {
        return '[웹' + (i + 1) + '] ' + (w.title || '') + ' — ' + (w.publisher || '') + '\n' + short(w.summary || '', 400);
      }).join('\n\n');
      var prompt = '너는 폭스 컴퍼니 인재개발팀의 이차전지 기술 리서처다. 아래 [교과서]·[논문]·[웹] 발췌를 우선 근거로 질문에 답하되, 특정 상용 제품명·소재 코드가 발췌에 없으면 엉뚱한 교과서 내용을 억지로 끌어다 대지 마라.\n' +
        '규칙: ① 발췌에서 확인된 문장은 끝에 [교과서1]·[논문1]·[웹1] 중 실제 있는 번호만 붙인다 ② 발췌에 특정 제품명/모델명이 없으면 "내부 교재·검색 발췌에는 직접 수록돼 있지 않음"을 먼저 밝히고, 일반적인 이차전지/소재 지식(확실히 아는 범위만, 모르면 모른다고)으로 보완 설명한다 ③ 초보자도 이해할 비유 1개를 첫 문단에 ④ 마지막에 "실무에서 확인할 것 2가지" ⑤ 600~1200자, 한국어.\n' +
        '⑥ 인사말·자기소개·직함 소개 없이 곧바로 첫 문단으로 시작한다.\n\n' +
        '[질문] ' + q + '\n\n[교과서]\n' + (excerpts || '(없음)') + '\n\n[논문]\n' + (pblock || '(없음)') + '\n\n[웹]\n' + (wblock || '(없음)');
      geminiText(prompt, 'mind').then(function (txt) {
        state.battAsk = { text: txt, by: hasUserKey() ? 'Gemini' : '🦊 서버 AI', at: Date.now() };
        render();
      }).catch(function (e) {
        state.battAsk = { text: 'AI 종합 답변을 만들지 못했습니다(' + shortErr(e) + '). 위 교과서·논문·웹 발췌를 직접 읽어 주세요.', by: 'AI 실패' };
        render();
      });
    });
  }

  function battHitsHtml() {
    var hits = state.battHits;
    if (!hits) return '<div class="empty"><span class="big">🧪</span>질문을 넣으면 <b>교과서 7권(마스터 v5.1 포함) · 실무 대백과</b>에서 근거를 먼저 찾고, 이어서 <b>논문 · 일반 웹 자료</b>를 함께 찾습니다.<br><span class="small">예) dQ/dV가 뭐야? · 전고체 배터리 황화물계 · 실리콘 음극 스웰링 논문 찾아줘</span></div>';
    if (!hits.length) return '<div class="banner warn"><span aria-hidden="true">🔍</span><div>교과서·대백과에서 맞는 대목을 찾지 못했습니다 — 영어 약어(ORI, SEI, dQ/dV)나 다른 표현으로 다시 시도해 보세요.</div></div>';
    return '<div class="sec-title" style="margin:4px 0 6px">📚 교과서·대백과 근거 ' + hits.length + '건 <span class="hint">위에서부터 관련도 순</span></div>' +
      '<div class="items">' + hits.map(function (h, i) {
        return '<div class="item"><div class="idx">' + (i + 1) + '</div><div class="it"><b class="batt-t">' + esc(h.title || '') + '</b>' +
          '<div class="im"><span class="badge info">' + esc(h.book || '') + '</span>' + (h.tag ? '<span>' + esc(h.tag) + '</span>' : '') + (h.src === 'bible' ? '<span class="badge gold">대백과</span>' : '') + '</div>' +
          '<div class="batt-s">' + esc(h.snippet || '') + '</div></div></div>';
      }).join('') + '</div>';
  }
  function battPapersHtml() {
    var p = state.battPapers;
    if (!p) return '';
    if (state.papersBusy) return '<div class="sec-title" style="margin:12px 0 6px">📄 논문 검색 중…</div>';
    if (p.error) return '<div class="banner warn" style="margin-top:10px"><span aria-hidden="true">📄</span><div>논문 검색이 막혔습니다 (' + esc(p.error) + ') — 교과서 근거는 위에 있습니다.</div></div>';
    var items = p.items || [];
    if (!items.length) return '<div class="small muted" style="margin-top:10px">논문 「' + esc(p.q || '') + '」 결과가 없습니다. 영문 키워드(silicon anode swelling 등)로 다시 시도해 보세요.</div>';
    return '<div class="sec-title" style="margin:12px 0 6px">📄 논문 ' + items.length + '편 <span class="hint">arXiv · Semantic Scholar · 초록 발췌</span></div>' +
      '<div class="items">' + items.map(function (x, i) {
        var u = safeUrl(x.url);
        return '<div class="item"><div class="idx">P' + (i + 1) + '</div><div class="it">' +
          (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(x.title || u) + '</a>' : '<b>' + esc(x.title || '') + '</b>') +
          '<div class="im"><span>' + esc(short(x.authors || '', 60)) + '</span><span>' + esc(x.year || '') + '</span><span>' + esc(x.venue || x.source || '') + '</span>' + (x.pdf ? '<span>PDF</span>' : '') + '</div>' +
          (x.abstract ? '<div class="batt-s">' + esc(short(x.abstract, 220)) + '</div>' : '') +
          (x.pdf ? '<div style="margin-top:4px"><a class="btn sm" href="' + esc(safeUrl(x.pdf)) + '" target="_blank" rel="noopener">📥 PDF</a></div>' : '') +
          '</div></div>';
      }).join('') + '</div>' + ((p.notes || []).length ? '<div class="small muted" style="margin-top:5px">' + esc(p.notes.join(' · ')) + '</div>' : '');
  }

  function battWebHtml() {
    var w = state.battWeb;
    if (!w) {
      return state.battWebBusy ? '<div class="sec-title" style="margin:12px 0 6px">🌐 일반 웹 자료 검색 중…</div>' : '';
    }
    if (state.battWebBusy && !(w.items || []).length) return '<div class="sec-title" style="margin:12px 0 6px">🌐 일반 웹 자료 검색 중…</div>';
    if (w.error) return '<div class="banner warn" style="margin-top:10px"><span aria-hidden="true">🌐</span><div>일반 웹 검색이 막혔습니다 (' + esc(w.error) + ') — 교과서·논문 근거는 위에 있습니다.</div></div>';
    var items = w.items || [];
    if (!items.length) return '<div class="small muted" style="margin-top:10px">🌐 웹 「' + esc(w.q || '') + '」 결과가 없습니다. 키워드를 짧게(황화물계 전해질 등) 다시 시도해 보세요.</div>';
    return '<div class="sec-title" style="margin:12px 0 6px">🌐 웹 자료 ' + items.length + '건 <span class="hint">네이버 웹문서 · 제목·요약 발췌 — 교재에 없는 최신 용어 보완</span></div>' +
      '<div class="items">' + items.map(function (x, i) {
        var u = safeUrl(x.url);
        return '<div class="item"><div class="idx">웹' + (i + 1) + '</div><div class="it">' +
          (u ? '<a class="batt-t" href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(x.title || u) + '</a>' : '<b class="batt-t">' + esc(x.title || '') + '</b>') +
          '<div class="im"><span class="badge gold">🌐 웹</span><span>' + esc(short(x.publisher || '웹문서', 40)) + '</span></div>' +
          (x.summary ? '<div class="batt-s">' + esc(short(x.summary, 200)) + '</div>' : '') +
          '</div></div>';
      }).join('') + '</div><div class="small muted" style="margin-top:5px">네이버 웹문서(webkr) 검색 · 요약은 검색 엔진이 뽑은 발췌라 원문 대목을 제목 링크에서 확인하세요.</div>';
  }

  function viewTech() {
    kbLoad();
    var kb = state.batt || {};
    var books = kb.books || [];
    var bookCnt = books.filter(function (b) { return String(b).indexOf('대백과') < 0; }).length || 7;
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧪 인재개발팀(원)</b><span class="hint">이차전지 교과서 ' + bookCnt + '권(마스터 v5.1 포함) · 실무 대백과 61항목 · 논문 · 일반 웹 자료 · AI 종합 답변</span></div>' +
      '<div class="row" style="gap:6px;margin:2px 0 4px;flex-wrap:wrap">' +
      '<a class="btn primary" href="./battery-master.html" target="_blank" rel="noopener">📘 마스터 교육자료 v5.1 열기</a>' +
      '<a class="btn" href="./battery-bible.html" target="_blank" rel="noopener">📕 실무 대백과</a>' +
      '</div>' +
      '<div class="row" style="gap:6px"><input type="text" id="battQ" data-battq="1" placeholder="예) dQ/dV가 뭐야? · 실리콘 음극 스웰링 논문 찾아줘" value="' + esc(state.battQ || '') + '" style="flex:1;min-width:180px;background:var(--panel3);border:1px solid var(--line2);border-radius:10px;padding:8px 10px;color:var(--ink);font-size:13px" />' +
      '<button type="button" class="btn primary" data-act="battAsk">🔍 찾기</button>' +
      '<button type="button" class="btn" data-act="battAskAI">🤖 AI 종합 답변</button></div>' +
      '<div class="chips" style="margin-top:6px">' + BATT_QUICK.map(function (q) {
        return '<button type="button" class="fchip" data-act="battQuick" data-v="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('') + '</div>' +
      '<div class="small muted" style="margin-top:4px">' + (kb.count ? 'KB ' + kb.count + '개 항목 · 교과서 ' + bookCnt + '권 · ' + esc(String(kb.builtAt || '').slice(0, 10)) + ' 구축' : (state.battErr ? '⚠️ KB를 읽지 못했습니다: ' + esc(state.battErr) : 'KB 불러오는 중…')) + ' · 검색은 브라우저에서 즉시(0.1초) 처리됩니다.</div>' +
      '</section>';
    var ans = '';
    if (state.battAsk) {
      ans = '<div class="panel pad" style="margin-top:10px"><div class="row" style="justify-content:space-between"><b>🤖 AI 종합 답변</b><span class="badge ' + (state.battAsk.by === 'AI 실패' ? 'warn' : 'info') + '">' + esc(state.battAsk.by) + '</span></div>' +
        '<div class="batt-ans">' + md(state.battAsk.text) + '</div><div class="small muted">근거 번호는 위 교과서·논문·웹 자료 목록의 번호입니다([교과서1]·[논문1]·[웹1]) — 원문 대목을 함께 확인하세요.</div></div>';
    }
    return panel + '<div class="panel pad" style="margin-top:10px">' +
      (state.battBusy ? '<div class="row"><span class="sk" style="width:40%"></span><span class="sk" style="width:30%"></span></div>' : (battHitsHtml() + battPapersHtml() + battWebHtml())) +
      '</div>' + ans + cardsHtml('tech') + keyHint();
  }

  /* doRun('tech')·다시 실행이 부르는 이름 유지 */
  function runTech(cat, form) { return battAsk(form === 'plan' || cat === 'ai'); }

  /* ────────────────────────── 트렌드 조사팀 ────────────────────────── */
  var REQ = [{ k: 'revu', label: '체험단 필터', icon: '🎁' }, { k: 'shop', label: '쇼핑 커넥트', icon: '🛍️' }, { k: 'review', label: '리뷰 작성', icon: '✍️' }, { k: 'deals', label: '맞춤 특가', icon: '🏷️' }];

  /* ══════════════════════ 🔥 실시간 핫이슈 — 분야 칩(세부 필터) ══════════════════════
     워커(fox-newsroom-search)가 분야별 검색어를 실측으로 돌려 오늘·최근 기사를 모으고,
     같은 제목이 여러 검색어·분야에서 겹칠수록 위로 올린다. 화면은 그 결과만 그린다(가짜 0건). */
  var HOT_FIELDS = [
    { k: 'all', label: '전체', icon: '🔥' },
    { k: 'world', label: '국제·전쟁', icon: '🌍' },
    { k: 'sports', label: '스포츠', icon: '⚽' },
    { k: 'economy', label: '경제·정책', icon: '💰' },
    { k: 'goods', label: '화제 상품·책', icon: '🛍️' },
    { k: 'it', label: 'IT·사회', icon: '📱' },
    { k: 'ent', label: '연예·OTT', icon: '🎬' },
    { k: 'life', label: '건강·육아', icon: '🩺' },
    { k: 'estate', label: '부동산·차', icon: '🏠' }
  ];
  function hotFieldOf(k) {
    for (var i = 0; i < HOT_FIELDS.length; i++) if (HOT_FIELDS[i].k === k) return HOT_FIELDS[i];
    return null;
  }
  /* 발행일(한국 날짜) 기준 나이 — 카드에 적힌 날짜와 '오늘/어제'가 어긋나지 않게 */
  function hotAge(pubDate) {
    if (!pubDate) return '';
    var t = Date.parse(pubDate + 'T00:00:00+09:00');
    if (!t) return '';
    var d = Math.floor((Date.now() - t) / 86400000);
    if (d <= 0) return '오늘';
    if (d === 1) return '어제';
    return d + '일 전';
  }
  function hotSearch(field, kw) {
    var u = NR_API + '/?cat=hotissue&field=' + encodeURIComponent(field || 'all') + '&q=' + encodeURIComponent(kw || '');
    return fetchJson(u, 28000).then(function (j) {
      if (!j || !(j.items || []).length) throw new Error(((j && j.notes) || [])[0] || '핫이슈를 받지 못했습니다(빈 응답)');
      return j;
    });
  }

  /* ══════════════════════ 💎 검색유입 돈되는 키워드 — 수익 분야 칩 ══════════════════════
     워커가 돈되는 분야 시드 + 구글 트렌드 급상승 시드에 정보성 수식어를 붙여 후보를 만들고,
     후보마다 네이버 블로그·뉴스를 실제로 질의해 잰 값(전체 결과 수·최근 7일 새 글·뉴스 건수)으로 점수를 낸다. */
  var MONEY_FIELDS = [
    { k: 'all', label: '전체', icon: '💎' },
    { k: 'finance', label: '금융·재테크', icon: '🏦' },
    { k: 'tax', label: '세금·환급', icon: '🧾' },
    { k: 'policy', label: '정부정책·지원금', icon: '🏛️' },
    { k: 'living', label: '생활비·요금', icon: '🏠' },
    { k: 'appliance', label: '가전·비교', icon: '🔌' },
    { k: 'it', label: 'IT·AI', icon: '📱' },
    { k: 'camping', label: '캠핑·여행', icon: '🏕️' },
    { k: 'kids', label: '육아·아이', icon: '🧸' },
    { k: 'health', label: '건강·검진', icon: '🩺' }
  ];
  function moneyFieldOf(k) {
    for (var i = 0; i < MONEY_FIELDS.length; i++) if (MONEY_FIELDS[i].k === k) return MONEY_FIELDS[i];
    return MONEY_FIELDS[0];
  }
  function moneySearch(field) {
    var u = NR_API + '/?cat=moneykw&field=' + encodeURIComponent(field || 'all');
    return fetchJson(u, 45000).then(function (j) {
      if (!j || !(j.items || []).length) throw new Error(((j && j.notes) || [])[0] || '검색유입 키워드를 받지 못했습니다(빈 응답)');
      return j;
    });
  }
  /* 상단 요약 — 잰 값과 기준만 적는다(지어낸 검색량·경쟁률 금지) */
  function moneyBriefMd(j, lab) {
    var b = j.brief || {}, it = j.items || [];
    var dl = b.datalab || {};
    var t = '**' + lab + '** — 후보 ' + it.length + '개를 **빈집 지수** 순으로 추렸습니다.\n\n';
    t += '- **빈집 지수 = 수요 ÷ 경합** — 수요는 네이버 데이터랩 검색어트렌드 상대지수(기준 «' + (b.anchor || '금리') + '»=100, 최근 13주), 경합은 **하루 발행 수 + 전체 결과 2만 건당 1**입니다.\n';
    t += '- 잰 방법: 후보마다 네이버 블로그 **최신 100건(날짜순)**으로 7일 새 글·오늘 글·하루 발행 수를 세고, 데이터랩으로 그 키워드의 **상위어 검색 추이**를 쟀습니다.' + (j.generatedAtKst ? ' (' + j.generatedAtKst + ' 측정)' : '') + '\n';
    if (dl.ok === false) t += '- ⚠️ 데이터랩 응답 실패' + (dl.error ? ' (' + dl.error + ')' : '') + ' — 수요 미확인 후보는 목록 뒤로 뺐습니다.\n';
    t += '- 수요 지수 1 미만은 **수요 미미**로 뒤로 뺐습니다. ' + ((b.searchAd || {}).connected ? '검색광고 월간 검색량까지 합산했습니다.' : '검색광고(월간 검색량) 키가 등록되면 월간 검색량이 함께 표시됩니다.') + '\n';
    if ((b.trendSeeds || []).length) t += '- 📈 급상승 시드(' + (b.trendVia || '구글 트렌드') + '): ' + b.trendSeeds.join(' · ') + '\n';
    t += '- 검색량·경쟁률 같은 추정치는 쓰지 않았습니다 — 잰 값 그대로입니다.\n';
    it.slice(0, 3).forEach(function (x, i) {
      t += '\n**' + (i + 1) + '위 「' + x.keyword + '」 빈집 ' + (x.opportunityScore == null ? '—' : x.opportunityScore) + ' · 수요 ' + (x.demandScore == null ? '미확인' : x.demandScore) + ' ÷ 경합 ' + (x.supplyScore == null ? '—' : x.supplyScore) + '**\n' + x.why + '\n';
    });
    t += '\n👉 아래에서 **3~5개를 체크**하고 [🔬 선택한 항목으로 심층분석]을 누르면 그 키워드로 기사·블로그를 다시 모읍니다. 공식 조건·가격은 반드시 원문에서 다시 확인하세요.';
    return t;
  }

  function runMoney() {
    var field = sel('research', 'moneyField', 'all'), fl = moneyFieldOf(field);
    state.runBusy = true; state.runMsg = '💎 ' + fl.label + ' 검색유입 키워드 재는 중…'; render();
    moneySearch(field).then(function (j) {
      var items = j.items || [];
      state.runBusy = false; state.runMsg = '';
      state.lastRun.research = { cat: 'moneykw', field: field };
      state.picks = {}; state.pickItems = []; state.pickCard = '';
      state.pickCat = 'moneykw';
      state.pickKw = ((items[0] || {}).keyword) || '';
      state.pickLabel = '💎 검색유입 돈되는 키워드 · ' + (fl.label || '');
      lsJsonSet(LS.picks, state.picks);
      var ph = pubSeen();
      var rows = items.map(function (x) {
        return {
          title: x.keyword, url: x.url, pickUrl: x.url, kind: 'money',
          meta: (x.meta || []).concat(ph.urls[x.url] ? ['7일 내 다룸'] : []),
          dup: !!ph.urls[x.url],
          action: approveBtn({ url: x.url, title: x.keyword }, x.keyword)
        };
      });
      var srcs = [];
      items.forEach(function (x) {
        (x.newsSamples || []).slice(0, 1).forEach(function (n) {
          srcs.push({ title: n.title, publisher: n.publisher || '', publishedDate: n.publishedDate || '', url: n.url });
        });
        (x.samples || []).slice(0, 1).forEach(function (b2) {
          srcs.push({ title: b2.title, publisher: '네이버 블로그' + (b2.blogger ? ' · ' + b2.blogger : ''), publishedDate: b2.publishedDate || '', url: b2.url });
        });
      });
      var rc = mkCard({
        dept: 'research', topicLabel: '💎 검색유입 돈되는 키워드 · ' + (fl.label || ''), keyword: state.pickKw, cat: 'moneykw',
        title: '💎 검색유입 돈되는 키워드 — 후보 ' + items.length + '개',
        subtitle: '빈집 지수순 · 실측 ' + (j.generatedAtKst || '') + ' · 네이버 데이터랩 + 블로그·뉴스' + ((j.brief || {}).trendVia ? ' + ' + j.brief.trendVia : ''),
        body: moneyBriefMd(j, '💎 검색유입 돈되는 키워드 · ' + (fl.label || '')),
        badge: '실측', badgeTone: 'ok', pickbar: true, items: rows, sources: srcs.slice(0, 10)
      });
      state.pickItems = (rc.items || []).map(function (it) { return { title: it.title, url: it.url, kind: it.kind, meta: it.meta }; });
      if ((j.errors || []).length) toast('참고: ' + j.errors[0], 5000);
    }).catch(function (e) {
      state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'moneykw', field: field };
      failAdd(e);
      mkCard({
        dept: 'research', cat: 'moneykw', topicLabel: '💎 검색유입 돈되는 키워드 · ' + fl.label,
        title: '💎 검색유입 돈되는 키워드 — 수집 실패(0건)', subtitle: '실측 실패 · 후보를 지어내지 않았습니다', badge: '실패', badgeTone: 'bad',
        body: '**검색유입 키워드 후보를 모으지 못했습니다 — 결과 0건으로 두었습니다.**\n\n- 원인: ' + shortErr(e) + '\n- 잠시 뒤 [▶ 실행]을 다시 눌러 주세요. 계속되면 검색 워커(fox-newsroom-search) 상태를 확인해야 합니다.',
        items: []
      });
      toast('검색유입 키워드 수집에 실패했습니다 — 카드에 원인을 적었습니다.', 4000);
    });
  }

  /* 상단 요약 — 실제 수집된 제목·겹침 횟수만으로 만든다(지어낸 해설 금지) */
  function hotBriefMd(j, lab) {
    var b = j.brief || {}, tp = b.topics || [], win = b.windowDays || 3;
    var t = '**' + lab + '** — 훑은 기사 ' + (b.scanned || 0) + '건에서 같은 제목을 ' + (b.merged || 0) + '건으로 묶었습니다(' + (win <= 3 ? '최근 3일' : '최근 ' + win + '일') + ').\n\n';
    t += '- 수집: 네이버 뉴스 API Hub · 다음 뉴스 · 네이버 블로그' + (j.generatedAtKst ? ' · ' + j.generatedAtKst : '') + '\n';
    if ((b.trendSeeds || []).length) t += '- 📈 급상승 검색어 시드: ' + b.trendSeeds.join(' · ') + ' (구글 트렌드 한국 — 이 말로도 기사를 더 모았습니다)\n';
    if (b.byField && b.byField.length) t += '- 분야: ' + b.byField.map(function (f) { return f.icon + ' ' + f.label + ' ' + f.n + '건'; }).join(' · ') + '\n';
    if ((b.trendSummary || []).length) {
      t += '\n**지금 바로 쓸 3줄 — 왜 터졌나**\n' + b.trendSummary.map(function (x, i) {
        return (i + 1) + '. ' + short(x.title, 46) + '\n   - ' + (x.trendReason || '') + (x.kw2 ? ' → 검색어 «' + x.kw2 + '»' : '');
      }).join('\n') + '\n';
    }
    if (b.today != null) t += '- 발행일: 오늘 ' + b.today + '건' + (b.yesterday ? ' · 어제 ' + b.yesterday + '건' : '') + (b.older ? ' · 그 이전 ' + b.older + '건' : '') + '\n';
    t += '- 순위: 최신성 + 서로 다른 검색어·분야에서 겹친 횟수 — 같은 사건이 여러 매체에 동시에 뜰수록 위로 옵니다.\n';
    if (tp.length) {
      t += '\n**왜 지금 뜨는지 — 수집한 제목에서 겹친 말**\n' + tp.map(function (x, i) {
        return (i + 1) + '. 「' + x.name + '」 ' + x.n + '건' + (x.inTop ? ' · 위 목록 ' + x.inTop + '건' : '') + ((x.fields && x.fields.length) ? ' · ' + x.fields.join('·') : '') +
          (x.sample ? '\n   - 예: ' + short(x.sample, 58) : '');
      }).join('\n') + '\n';
    } else {
      t += '\n**왜 지금 뜨는지**\n- 오늘 올라온 기사가 분야별로 고루 퍼져 한 사건으로 쏠리지 않았습니다 — 발행일이 오늘·어제인 항목부터 보세요.\n';
    }
    var top = tp.filter(function (x) { return x.inTop; })[0] || tp[0];
    t += '\n**블로그 글로 풀 포인트**\n';
    if (top) {
      t += '- 「' + top.name + '」 — ① 무슨 일인지 3줄(언제·어디서·누가) ② 왜 지금 터졌는지 배경 한 단락 ③ 원문 링크 2개로 숫자 확인. 검색 유입이 몰리는 구간이라 결론을 먼저 씁니다.\n';
      if (tp[1]) t += '- 「' + tp[1].name + '」 — 내 생활·지갑에 어떻게 닿는지(요금·일정·구매) 한 문단 + 확인할 원문 1개.\n';
    } else {
      t += '- 가장 위 기사 1건을 골라 ① 무슨 일 ② 왜 지금 ③ 무엇을 확인할지 3단으로 풀면 됩니다.\n';
    }
    t += '\n👉 아래에서 **3~5개를 체크**하고 [🔬 선택한 항목으로 심층분석]을 누르면 그 항목들로 같은 화제를 더 깊게 모읍니다. 각 항목의 [⭐ 결재]는 그 제목으로 바로 심층 분석을 엽니다.\n';
    return t;
  }

  function runHot() {
    var field = sel('research', 'field', 'all'), fl = hotFieldOf(field) || HOT_FIELDS[0];
    var kw = kwInputOf('research');
    state.runBusy = true; state.runMsg = '🔥 ' + fl.label + (kw ? ' · ' + kw : '') + ' 핫이슈 모으는 중…'; render();
    hotSearch(field, kw).then(function (j) {
      var items = j.items || [], b = j.brief || {}, flabel = j.fieldLabel || fl.label;
      var deepKw = b.topTopic || kw || '';
      state.runBusy = false; state.runMsg = '';
      state.lastRun.research = { cat: 'hotissue', field: field, kw: kw };
      state.picks = {}; state.pickItems = []; state.pickCard = '';
      state.pickCat = 'hotissue'; state.pickKw = deepKw; state.pickLabel = '🔥 실시간 핫이슈 · ' + flabel;
      lsJsonSet(LS.picks, state.picks);
      var ph = pubSeen();
      var rows = items.map(function (x) {
        var isBlog = x.kind === 'blog';
        return {
          title: x.title, url: x.url, pickUrl: x.url, kind: isBlog ? 'blog' : 'news',
          meta: [isBlog ? '🟢 블로그 확산' : ((x.fieldIcon || '') + ' ' + (x.fieldLabel || '')).trim(),
            x.publisher || (isBlog ? '네이버 블로그' : ''), mmdd(x.publishedDate || x.published), hotAge(x.publishedDate),
            x.surgeNote || '', (x.topic && x.topic.indexOf(' ') > 0) ? '화제어 ' + x.topic : '', ph.urls[x.url] ? '7일 내 다룸' : ''].filter(Boolean),
          dup: !!ph.urls[x.url],
          action: approveBtn(x, x.kw2 || x.topic || deepKw || flabel)
        };
      });
      var rc = mkCard({
        dept: 'research',
        topicLabel: '🔥 실시간 핫이슈 · ' + flabel, keyword: deepKw, cat: 'hotissue',
        title: '🔥 실시간 핫이슈 — ' + flabel + ' · 기사 ' + ((j.counts || {}).news || 0) + ' + 블로그 ' + ((j.counts || {}).blogs || 0),
        subtitle: '실측 ' + (j.generatedAtKst || '') + ' · ' + ((b.windowDays || 3) <= 3 ? '최근 3일' : b.windowDays + '일') + ' · 기사+블로그',
        body: hotBriefMd(j, '🔥 실시간 핫이슈 · ' + flabel),
        badge: '실측', badgeTone: 'ok',
        pickbar: true, items: rows, sources: []
      });
      state.pickItems = (rc.items || []).map(function (it) { return { title: it.title, url: it.url, kind: it.kind, meta: it.meta }; });
    }).catch(function (e) {
      state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'hotissue', field: field, kw: kw };
      failAdd(e);
      mkCard({
        dept: 'research', cat: 'hotissue', topicLabel: '🔥 실시간 핫이슈 · ' + fl.label,
        title: '🔥 실시간 핫이슈 — 수집 실패(0건)', subtitle: '실측 실패 · 가짜 기사를 채우지 않았습니다', badge: '실패', badgeTone: 'bad',
        body: '**핫이슈를 모으지 못했습니다 — 결과 0건으로 두었습니다(지어낸 기사 없음).**\n\n- 원인: ' + shortErr(e) + '\n- 잠시 뒤 [▶ 실행]을 다시 눌러 주세요. 계속되면 검색 워커(fox-newsroom-search) 상태를 확인해야 합니다.',
        items: []
      });
      toast('핫이슈 수집에 실패했습니다 — 카드에 원인을 적었습니다.', 4000);
    });
  }

  /* ══════════════════════ 🔎 트렌드 조사팀 v3 — 기사·블로그·일반 웹검색 + 10개 중 직접 선택(3~5) ══════════════════════ */
  function pickBarHtml(card) {
    if (!card || !card.pickbar) return '';
    var items = (card.items || []).filter(function (it) { return it.pickUrl; });
    var n = items.filter(function (it) { return state.picks[it.pickUrl]; }).length;
    /* 고른 개수에 따라 지금 눌러도 되는지 초록/노랑으로 분명히 알려 준다 */
    var hint = n === 0
      ? '<span class="pk-hint">3~5개를 체크하세요</span>'
      : (n >= 3 && n <= 5
        ? '<span class="pk-hint ok">✅ 3~5개 선택 완료 — 바로 심층분석하세요</span>'
        : (n < 3
          ? '<span class="pk-hint warn">3~5개 권장 (지금도 진행 가능)</span>'
          : '<span class="pk-hint warn">' + n + '개 — 3~5개를 권합니다 (지금도 진행 가능)</span>'));
    return '<div class="pickbar' + (n >= 3 && n <= 5 ? ' ready' : '') + '"><span class="pk-n"><b>' + n + '</b> / ' + items.length + ' 선택</span>' +
      hint + '<span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="pickAll" data-id="' + card.id + '">전체</button>' +
      '<button type="button" class="btn sm" data-act="pickClear" data-id="' + card.id + '">해제</button>' +
      '<button type="button" class="btn sm primary" data-act="toDeepSelected" data-id="' + card.id + '"' + (n ? '' : ' disabled') + '>🔬 선택한 항목으로 심층분석</button></div>';
  }

  /* ① 조사 → ② 심층 → ③ 초안 → ④ 검수 → ⑤ 스튜디오 — 4탭 어디서나 지금 어느 단계인지 보이게 */
  var PIPE = [
    { k: 'research', no: '①', name: '조사' },
    { k: 'deep', no: '②', name: '심층' },
    { k: 'content', no: '③', name: '초안' },
    { k: 'verify', no: '④', name: '검수' }
  ];
  var PIPE_TABS = { research: 1, deep: 1, content: 1, verify: 1 };
  function pipeTopicText() {
    var di = state.deepInput, tp = state.topic;
    var title = (di && (di.keyword || di.topicLabel)) || (tp && (tp.keyword || tp.title)) || '';
    var cnt = (di && di.items) ? di.items.length : 0;
    if (!title && !cnt) return '';
    return '📌 진행 중: ' + (title ? short(title, 28) : '주제 미지정') + (cnt ? ' · ' + cnt + '건' : '');
  }
  function pipelineHtml(tab) {
    var idx = -1;
    PIPE.forEach(function (p, i) { if (p.k === tab) idx = i; });
    var h = '<div class="pipe" role="navigation" aria-label="콘텐츠 4단계 진행">';
    PIPE.forEach(function (p, i) {
      var done = i < idx, now = i === idx;
      h += '<button type="button" class="pipe-step' + (done ? ' done' : '') + (now ? ' now' : '') + '" data-act="tab" data-tab="' + p.k + '"' +
        (now ? ' aria-current="step"' : '') + ' title="' + esc(p.name) + ' 단계로 이동">' +
        '<span class="pn">' + (done ? '✓' : p.no) + '</span><span class="pt">' + esc(p.name) + '</span></button>' +
        '<span class="pipe-arw" aria-hidden="true">→</span>';
    });
    h += '<a class="pipe-step ext" href="./preview-content-v2.html" target="_blank" rel="noopener" title="스튜디오 v2 열기">' +
      '<span class="pn">⑤</span><span class="pt">스튜디오</span></a></div>';
    var t = pipeTopicText();
    if (t) h += '<div class="pipe-now">' + esc(t) + '</div>';
    return h;
  }

  function viewResearch() {
    var d = state.data || {}, r = d.research || {};
    var topics = (r.topics || []).map(function (t) { return { k: 't:' + t.key, label: t.label, icon: t.icon, sub: t.counts.news + '+' + t.counts.blogs }; });
    /* 🔥 실시간 핫이슈 · 💎 검색유입 돈되는 키워드는 맨 앞 — 오늘 바로 쓸 수 있는 칸 */
    var cats = [{ k: 'hotissue', label: '실시간 핫이슈', icon: '🔥' }, { k: 'moneykw', label: '검색유입 돈되는 키워드', icon: '💎' }]
      .concat(topics, REQ.filter(function (x) { return x.k === 'shop' || x.k === 'deals'; }));
    var cur = sel('research', 'cat', 't:economy');
    if (cur === 'revu' || cur === 'review') { cur = 't:economy'; setSel('research', 'cat', cur); }
    var cond = [{ k: '1', label: '오늘' }, { k: '3', label: '3일' }, { k: '7', label: '7일' }];
    var isReq = cur.indexOf('t:') !== 0;
    var isHot = cur === 'hotissue';
    var isMoney = cur === 'moneykw';
    var hotF = hotFieldOf(sel('research', 'field', 'all')) || HOT_FIELDS[0];
    var moneyF = moneyFieldOf(sel('research', 'moneyField', 'all'));
    var extra = '';
    if (isHot) extra = chipRow('분야 (세부 필터)', HOT_FIELDS, hotF.k, 'sel', ' data-dept="research" data-key="field"') + kwRow('research');
    if (isMoney) extra = chipRow('수익 분야', MONEY_FIELDS, moneyF.k, 'sel', ' data-dept="research" data-key="moneyField"');
    if (cur === 'shop') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="shopQ" placeholder="예) 가습기, 캠핑 의자" value="' + esc(state.shopQ) + '" /></div>';
    if (cur === 'deals') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="shopQ" placeholder="예) 동탄, 키즈, 호텔" value="' + esc(state.shopQ) + '" /></div>';
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🔎 트렌드 조사팀</b><span class="hint">' +
      (isHot
        ? '🔥 실시간 핫이슈 — 네이버 뉴스·블로그 실측에서 오늘 가장 겹치는 화제 Top 10 (기본: 분야 전체)'
        : (isMoney
          ? '💎 빈집 키워드 — 검색 수요(네이버 데이터랩) ÷ 경합(하루 발행 수 + 전체 결과)으로 \'검색은 있는데 새 글이 없는\' 자리를 찾습니다'
          : '기사 · 블로그 · 일반 웹문서 — 결과 10개에서 3~5개를 직접 골라 심층 분석으로')) +
      '</span></div>' +
      chipRow('카테고리', cats, cur, 'sel', ' data-dept="research" data-key="cat"') +
      (isReq ? extra
        : (isMoney ? extra
          : kwRow('research') +
            chipRow('수집 대상', MODES, modeOf('research'), 'sel', ' data-dept="research" data-key="mode"') +
            chipRow('기간', cond, sel('research', 'days', '3'), 'sel', ' data-dept="research" data-key="days"'))) +
      runFoot('research', isHot
        ? (hotF.icon + ' ' + hotF.label + ' · 8개 분야 + 구글 트렌드 급상승 검색어를 한 번에 훑어 겹치는 화제부터')
        : (isMoney
          ? (moneyF.icon + ' ' + moneyF.label + ' · 빈집 지수순 · 수요는 데이터랩(금리=100) · 경합은 최신 블로그 발행 밀도와 전체 결과')
          : ('이번 순번: ' + ((r.rotation || {}).label || '') + ' · ' + nextResearchText()))) +
      '</section>';
    return panel + cardsHtml('research') + keyHint();
  }


  /* 기간 필터 — 살아남는 게 3건 미만이면 기간을 풀고 그대로 보여준다(빈 화면 방지) */
  function inDays(item, days) {
    if (!days) return true;
    var t = Date.parse(item.published || '');
    if (!t) return true;
    return (Date.now() - t) / 86400000 <= Number(days);
  }
  function filterDays(list, days) {
    if (!days) return { items: list, relaxed: false };
    var out = list.filter(function (x) { return inDays(x, days); });
    if (out.length >= Math.min(3, list.length)) return { items: out, relaxed: false };
    return { items: list, relaxed: list.length > 0 };
  }
  function ageText(n) {
    if (n == null) return '';
    if (n === 0) return '오늘';
    if (n < 30) return n + '일 전';
    if (n < 365) return Math.round(n / 30) + '개월 전';
    return Math.round(n / 12) + '년 전';
  }
  /* 📈 주식·투자기법 도서 — 책·매매법 기사만 남기고 일반 시황(공매도·삼성E&A 등)은 뒤로 */
  var BOOK_RE = /(책|도서|서적|매매법|투자법|투자서|베스트셀러|서평|독후감|출간|저자|신간|기법|원칙|버핏)/;
  var NOISE_RE = /(공매도|상한가|하한가|급등|급락|시황|코스피|코스닥|삼성E&A|수주|실적\s?발표|주가|종목|매수|매도|차트|지수|증시|특징주|테마주)/;
  function bookFilter(key, list) {
    if (key !== 'stockbooks') return { items: list, dropped: 0 };
    var hit = function (x) { return BOOK_RE.test(x.title || ''); };
    var kept = list.filter(function (x) { return hit(x) || !NOISE_RE.test(x.title || ''); });
    kept.sort(function (a, b) { return (hit(b) ? 1 : 0) - (hit(a) ? 1 : 0); });
    return { items: kept, dropped: list.length - kept.length };
  }

  /* ── 실시간 수집 (기사 5 + 블로그 5 / 기사만 10 / 블로그만 10) ── */
  function fetchJson(url, ms, body) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 20000);
    var opt = { cache: 'no-store', signal: ctrl.signal };
    if (body) { opt.method = 'POST'; opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body); }
    return fetch(url, opt).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('요청 시간 초과(' + Math.round((ms || 20000) / 1000) + '초)');
      throw e;
    });
  }
  function normNews(x) {
    return { title: x.title || '', url: x.url || x.link || '', publisher: x.publisher || x.media || 'Google 뉴스',
      published: x.published || '', publishedDate: x.publishedDate || x.date || '', ageDays: x.ageDays != null ? x.ageDays : null };
  }
  function normBlog(x) {
    return { title: x.title || '', url: x.url || x.link || '', publisher: x.publisher || '네이버 블로그', blogger: x.blogger || x.blogName || '',
      published: x.published || '', publishedDate: x.publishedDate || '', ageDays: x.ageDays != null ? x.ageDays : null,
      summary: x.summary || x.whyNow || '' };
  }
  /* 실시간 수집 — 컴퍼니 수집 프록시(Cloudflare Worker)가 막히면 null 을 돌려주고 축적 실측으로 대체한다 */
  function normWeb(x) {
    return { title: x.title || '', url: x.url || x.link || '', publisher: x.publisher || x.site || '웹문서',
      published: x.published || '', publishedDate: x.publishedDate || '', ageDays: x.ageDays != null ? x.ageDays : null,
      summary: x.summary || x.description || '' };
  }
  function liveSearch(cat, kw, mode) {
    var u = NR_API + '/?cat=' + encodeURIComponent(cat) + '&mode=' + encodeURIComponent(mode || 'both') + '&q=' + encodeURIComponent(kw || '');
    return fetchJson(u, 22000).then(function (j) {
      if (!j || (!(j.news || []).length && !(j.blogs || []).length && !(j.web || []).length)) throw new Error((j && (j.notes || [])[0]) || '빈 응답');
      return { news: (j.news || []).map(normNews), blogs: (j.blogs || []).map(normBlog), web: (j.web || []).map(normWeb), notes: j.notes || [], at: j.generatedAtKst || '', source: 'proxy' };
    }).catch(function (e) {
      if (!/시간 초과/.test(String((e && e.message) || e))) failAdd(e);   /* 시간 초과는 축적 실측 대체로 처리(카드에 표기) */
      return null;
    });
  }

  /* ═══════════════ 📄 원문 본문 직접 읽기 (2026-12-07) ═══════════════
     문제: 검색 API 요약은 180자다. 블로그 4개를 참고해도 AI 에 들어가는 정보가 600자급이라 글이 빈약했다.
     해결: 고른 원문의 실제 페이지를 워커(?action=texts)가 읽어 본문을 돌려주고, srcBlock 이 그 본문을 넘긴다.
     · 링크별로 한 번만 읽어 localStorage 에 40건까지 둔다(다시 실행해도 재요청 없음)
     · 막힌 링크는 30분 동안 다시 부르지 않고, 그 원문만 180자 요약으로 폴백한다(전체 실패 금지) */
  var FULL_KEEP = 40, FULL_ONE_MAX = 1800, FULL_ASK = 6;
  function fullKey(u) { return String(u || '').split('#')[0].replace(/\s+$/, ''); }
  function fullRec(u) { return (state.fullTexts || {})[fullKey(u)] || null; }
  function fullOf(u) { var r = fullRec(u); return r && r.text ? String(r.text) : ''; }
  function saveFullTexts() {
    var arr = Object.keys(state.fullTexts || {}).map(function (k) { var v = state.fullTexts[k] || {}; v.url = k; return v; });
    arr.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    var keep = {};
    arr.slice(0, FULL_KEEP).forEach(function (v) {
      keep[v.url] = { text: v.text || '', chars: v.chars || 0, title: v.title || '', via: v.via || '', fail: v.fail || '', at: v.at || 0 };
    });
    state.fullTexts = keep;
    lsJsonSet(LS.fulltext, keep);
  }
  /* 본문이 없고, 최근에 실패한 것도 아닌 링크만 골라낸다 */
  function fullMissing(urls, limit) {
    var out = [], seen = {};
    (urls || []).forEach(function (u) {
      var k = fullKey(u);
      if (!k || seen[k] || !/^https?:\/\//i.test(k)) return;
      seen[k] = 1;
      var r = fullRec(k);
      if (r && r.text) return;
      if (r && r.fail && (Date.now() - (r.at || 0)) < 30 * 60e3) return;
      out.push(k);
    });
    return out.slice(0, limit || FULL_ASK);
  }
  function fullCount() { return Object.keys(state.fullTexts || {}).filter(function (k) { return (state.fullTexts[k] || {}).text; }).length; }
  function ensureFullTexts(urls, opt) {
    opt = opt || {};
    var list = fullMissing(urls, opt.limit || FULL_ASK);
    if (!list.length) return Promise.resolve(0);
    state.fullBusy = true;
    var t0 = Date.now();
    return fetchJson(NR_API + '/?action=texts&max=2400', 30000, { urls: list }).then(function (j) {
      var got = 0, fail = 0;
      ((j && j.items) || []).forEach(function (it) {
        var k = fullKey(it && it.url); if (!k) return;
        var txt = String((it && it.text) || '');
        if (it && it.ok && txt.length >= 80) {
          state.fullTexts[k] = { text: txt.slice(0, 2500), chars: it.chars || txt.length, title: it.title || '', via: it.via || '', fail: '', at: Date.now() };
          got++;
        } else {
          state.fullTexts[k] = { text: '', chars: 0, title: '', via: '', fail: String((it && (it.error || it.reason)) || 'fail').slice(0, 40), at: Date.now() };
          fail++;
        }
      });
      saveFullTexts();
      state.fullBusy = false;
      if (!got && fail) state.fullNote = '📄 원문 본문을 읽지 못해 검색 요약으로 씁니다 (' + fail + '건 차단·실패)';
      else if (got) state.fullNote = '📄 원문 본문 ' + got + '건 읽음' + (fail ? ' · ' + fail + '건은 요약으로 대체' : '') + ' · ' + (Math.round((Date.now() - t0) / 100) / 10) + '초';
      return got;
    }).catch(function (e) {
      state.fullBusy = false;
      state.fullNote = '📄 원문 본문 읽기 실패(' + shortErr(e) + ') — 검색 요약으로 씁니다.';
      return 0;
    });
  }
  /* 팩 항목에 읽은 본문을 붙여 둔 사본 — 넘길 때 함께 따라가게 */
  function withFull(it) {
    if (!it) return it;
    var t = it.fullText || fullOf(it.url);
    if (!t) return it;
    var o = {};
    Object.keys(it).forEach(function (k) { o[k] = it[k]; });
    o.fullText = String(t);
    return o;
  }

  function runResearch(cat, days) {
    var d = state.data || {}, r = d.research || {};
    if (cat === 'hotissue') return runHot();
    if (cat === 'moneykw') return runMoney();
    if (cat.indexOf('t:') === 0) return runResearchTopic(cat.slice(2), days);
    if (cat === 'revu') return runRevu();
    if (cat === 'review') return runReviewDraft();
    if (cat === 'shop') return runShop();
    if (cat === 'deals') return runDeals();
  }

  function runResearchTopic(key, days) {
    var t = (((state.data || {}).research || {}).topics || []).filter(function (x) { return x.key === key; })[0];
    var kw = kwInputOf('research'), mode = modeOf('research');
    var label = t ? t.label : key;
    state.runBusy = true; state.runMsg = label + (kw ? ' · ' + kw : '') + ' ' + modeCount(mode) + ' 찾는 중…'; render();
    liveSearch(key, kw, mode).then(function (live) {
      var news, blogs, web, src, notes = [], liveOk = !!(live && ((live.news || []).length || (live.blogs || []).length || (live.web || []).length));
      if (liveOk) {
        news = live.news || []; blogs = live.blogs || []; web = live.web || [];
        notes = (live.notes || []).slice();
        src = mode === 'news' ? '네이버 뉴스 · Google 뉴스 RSS' : (mode === 'blog' ? '네이버 블로그 검색' : (mode === 'web' ? '네이버 웹문서 검색' : '뉴스 RSS · 네이버 블로그'));
        var need = mode === 'blog' || mode === 'web' ? 0 : (mode === 'news' ? 10 : 5);
        if (t && news.length < need) {
          var have = {};
          news.forEach(function (x) { have[x.url] = 1; have[(x.title || '').slice(0, 30)] = 1; });
          var fill = bookFilter(key, (t.news || []).filter(function (x) { return !have[x.url] && !have[(x.title || '').slice(0, 30)]; })).items;
          var want = need - news.length;
          fill.slice(0, want).forEach(function (x) { x._stored = 1; news.push(x); });
          if (fill.length && want > 0) notes.push('수집이 잠시 비어 축적 실측 ' + Math.min(want, fill.length) + '건을 채웠습니다(📦).');
        }
      } else if (t) {
        news = (t.news || []).slice(); blogs = (t.blogs || []).slice(); web = [];
        src = '축적 실측(1시간 파이프라인)';
        if (kw) {
          var hit = function (x) { return (x.title || '').indexOf(kw) >= 0 || (x.summary || '').indexOf(kw) >= 0; };
          var n2 = news.filter(hit), b2 = blogs.filter(hit);
          if (n2.length || b2.length) { news = n2; blogs = b2; }
          else notes.push('키워드 「' + kw + '」는 아직 축적 자료에 없습니다 — 실서버 수집이 막혀 대표 자료로 보여줍니다.');
        }
      } else {
        state.runBusy = false; state.runMsg = '';
        actDone('research'); toast('그 카테고리의 실측이 아직 없습니다 — 다음 정기 실행(1시간)을 기다려 주세요.'); return;
      }
      var newsF = kw ? { items: news, relaxed: false } : filterDays(news, days);
      var blogsF = kw ? { items: blogs, relaxed: false } : filterDays(blogs, days);
      news = newsF.items; blogs = blogsF.items;
      if (newsF.relaxed || blogsF.relaxed) notes.push('기간 ' + days + '일 안에 ' + modeCount(mode) + '가 안 차서 기간을 풀었습니다.');
      if (kw && liveOk) notes.push('키워드 검색은 기간 제한 없이 「' + kw + '」 관련도·최신 순으로 모았습니다.');
      if (key === 'stockbooks') {
        var fn = bookFilter(key, news), fb = bookFilter(key, blogs);
        news = fn.items; blogs = fb.items;
        if (fn.dropped + fb.dropped) notes.push('책·매매법과 무관한 시황 기사 ' + (fn.dropped + fb.dropped) + '건은 뺐습니다.');
      }
      if (mode === 'news') blogs = [];
      if (mode === 'blog') news = [];
      if (mode === 'web') { news = []; blogs = []; }
      var ph = pubSeen();
      var mark = function (x) { x.dup = !!ph.urls[x.url]; return x; };
      news = news.map(mark); blogs = blogs.map(mark); web = (web || []).map(mark);
      var dup = news.concat(blogs, web).filter(function (x) { return x.dup; }).length;
      var deepKw = kw || label;
      state.runBusy = false; state.runMsg = '';
      state.lastRun.research = { cat: 't:' + key, days: days, kw: kw, mode: mode };
      /* 새 결과 카드 — 이전 선택은 비운다(카드가 바뀌면 체크도 새로) */
      state.picks = {}; state.pickItems = []; state.pickCard = ''; state.pickCat = key; state.pickKw = deepKw; state.pickLabel = label;
      lsJsonSet(LS.picks, state.picks);
      var body = '**' + label + (kw ? ' · 「' + kw + '」' : '') + ' — 기사 ' + news.length + '건 · 블로그 ' + blogs.length + '건' + (web.length ? ' · 웹문서 ' + web.length + '건' : '') + '**' +
        '\n\n- 수집: ' + src + (liveOk && live.at ? ' · ' + live.at : '') + ' · ' + modeLabel(mode) + (liveOk ? '' : ' · 대체 수집') +
        (notes.length ? '\n- ' + notes.join('\n- ') : '') +
        (dup ? '\n- 이미 다룬 링크 ' + dup + '건은 흐리게 표시했습니다.' : '') +
        '\n\n👉 **아래 10개 중 3~5개를 체크**하고 [🔬 선택한 항목으로 심층분석]을 누르면, 그 항목들로 같은 주제를 다시 깊게 모읍니다.' +
        (news.some(function (x) { return x._stored; }) ? '\n- 📦 표시는 축적 실측에서 채운 기사입니다.' : '') +
        '\n\n> 왜 링크를 그대로 두나: 제목만 보고 고르면 원문 링크·언론사·발행일을 직접 확인할 수 있습니다.';
      var rc = mkCard({
        dept: 'research',
        /* 새로고침 뒤에도 이 카드에서 심층분석을 이어 갈 수 있게 주제·키워드·분류를 카드에 남긴다 */
        topicLabel: label, keyword: kw || '', cat: key,
        title: '🔎 ' + label + (kw ? ' · ' + kw : '') + ' — 기사 ' + news.length + ' + 블로그 ' + blogs.length + (web.length ? ' + 웹 ' + web.length : ''),
        subtitle: (liveOk ? '실측 ' + (live.at || '') : '축적 실측') + ' · ' + modeLabel(mode),
        body: body, badge: liveOk ? '실측' : '축적', badgeTone: liveOk ? 'ok' : 'gold',
        imgKind: (key === 'stockbooks' || key === 'books') ? 'book' : '',
        pickbar: true,
        items: news.map(function (x) {
          return { title: x.title, url: x.url, pickUrl: x.url, kind: 'news', meta: [x._stored ? '📦' : '📰', x.publisher, mmdd(x.publishedDate), ageText(x.ageDays), x.dup ? '7일 내 다룸' : ''].filter(Boolean), dup: x.dup, action: approveBtn(x, deepKw) };
        }).concat(blogs.map(function (x) {
          return { title: x.title, url: x.url, pickUrl: x.url, kind: 'blog', meta: ['🟢', x.blogger || x.publisher, mmdd(x.publishedDate), ageText(x.ageDays), x.dup ? '7일 내 다룸' : ''].filter(Boolean), dup: x.dup, action: approveBtn(x, deepKw) };
        })).concat(web.map(function (x) {
          return { title: x.title, url: x.url, pickUrl: x.url, kind: 'web', meta: ['🌐', x.publisher || x.site || '웹문서', mmdd(x.publishedDate), x.dup ? '7일 내 다룸' : ''].filter(Boolean), dup: x.dup, action: approveBtn(x, deepKw) };
        })),
        sources: []
      });
      state.pickItems = (rc.items || []).map(function (it) {
        return { title: it.title, url: it.url, kind: it.kind, meta: it.meta };
      });
      if (key === 'stockbooks' || key === 'books') attachImages(rc.id, 'book', kw || (key === 'stockbooks' ? '주식 투자 기법' : '신간 도서'));
    });
  }

  /* 카드에 남은 주제·키워드·분류 — 새로고침 뒤에도 이 카드에서 이어 갈 수 있게 되살린다 */
  function catFromCard(card) {
    if (!card) return '';
    if (card.cat) return card.cat;
    var t = [card.title, card.topicLabel, (card.body || '').slice(0, 120)].join(' ');
    var hit = '';
    /* '주식도서'가 '도서'보다 먼저 걸리도록 NR_SHORT 순서를 그대로 쓴다 */
    Object.keys(NR_SHORT).forEach(function (k) { if (!hit && t.indexOf(NR_SHORT[k]) >= 0) hit = k; });
    return hit;
  }
  function toDeepSelected(cardId) {
    var card = (state.cards || []).filter(function (c) { return c.id === cardId; })[0] || null;
    var selUrls = Object.keys(state.picks).filter(function (k) { return state.picks[k]; });
    /* 1순위 카드에 저장된 items(새로고침해도 남는다) → 폴백은 방금 실행한 메모리 목록 */
    var src = (card && card.items && card.items.length) ? card.items : (state.pickItems || []);
    var items = [];
    selUrls.forEach(function (u) {
      var hit = src.filter(function (it) { return (it.pickUrl || it.url) === u; })[0];
      if (!hit) return;
      items.push({ title: hit.title, url: hit.url, kind: hit.kind, meta: hit.meta });
    });
    if (!items.length) { toast('먼저 결과에서 3~5개를 체크해 주세요.'); return; }
    if (items.length > 5) toast('3~5개를 권합니다 — 지금 ' + items.length + '개로 진행합니다.', 3000);
    /* 주제·키워드·분류도 메모리 → 카드 저장값 순으로 되살린다 */
    var kw = state.pickKw || (card && card.keyword) || '';
    var lab = state.pickLabel || (card && card.topicLabel) || '';
    var cat = state.pickCat || catFromCard(card) || 'economy';
    state.pickKw = kw; state.pickLabel = lab; state.pickCat = cat; state.pickCard = cardId;
    state.deepInput = { keyword: kw, topicLabel: lab, cat: cat, items: items, at: new Date().toISOString(), fromCard: cardId };
    lsJsonSet(LS.deepInput, state.deepInput);
    state.deepLive = null; state.deepBusy = true; state.deepPick = {}; state.deepSend = null; state.deepPack = null;
    state.tab = 'deep'; lsSet(LS.tab, 'deep'); render(); window.scrollTo({ top: 0 });
    deepCollect();
  }

  function deepCollect() {
    var di = state.deepInput;
    if (!di) return;
    state.deepBusy = true; render();
    liveSearch(di.cat, di.keyword, 'both').then(function (live) {
      state.deepLive = live ? { news: live.news || [], blogs: live.blogs || [], at: live.at || '', notes: live.notes || [] } : { news: [], blogs: [], error: '실시간 재수집이 막혀 선택 항목만으로 진행합니다.' };
      state.deepBusy = false; state.deepPick = {};   /* 다시 모은 자료는 번호가 바뀌므로 체크를 초기화 */
      if (state.tab === 'deep') render();
      /* 📄 모은 원문의 실제 본문을 읽어 둔다 — 내가 고른 항목 → 재수집 블로그 → 기사 순서로 최대 6건 */
      var urls = (di.items || []).map(function (x) { return x.url; })
        .concat(((state.deepLive || {}).blogs || []).map(function (x) { return x.url; }))
        .concat(((state.deepLive || {}).news || []).map(function (x) { return x.url; }));
      ensureFullTexts(urls, { limit: FULL_ASK }).then(function () {
        if (state.tab !== 'deep') return;
        var y = window.scrollY; render(); window.scrollTo(0, y);
      });
    });
  }

  /* 기사·블로그 공통 ⭐ 결재 — 그 제목/주제로 심층 분석 릴레이 (원문 링크는 제목에 걸려 있다) */
  function approveBtn(x, label) {
    return '<button type="button" class="btn sm" data-act="approve" data-url="' + esc(x.url || '') + '" data-kw="' + esc(label) + '" data-title="' + esc(x.title || '') + '">⭐ 결재</button>';
  }

  function revuFilter() {
    var r = (state.data || {}).research || {}, items = (r.revu || {}).items || [];
    var q = String(state.revuQ || '').trim();
    var cond = state.sel.revuCond || [];
    return items.filter(function (c) {
      if (q && [c.title, c.category, c.platform, c.offer].join(' ').indexOf(q) < 0) return false;
      if (cond.indexOf('AI 금지') >= 0 && !(c.flags || {}).aiBanned) return false;
      if (cond.indexOf('방문 필요') >= 0 && !(c.flags || {}).visitRequired) return false;
      if (cond.indexOf('배송형') >= 0 && String(c.type || '').indexOf('배송') < 0) return false;
      if (cond.indexOf('마감 임박') >= 0 && !(c.ddayNum != null && c.ddayNum <= 2)) return false;
      return true;
    });
  }

  function runRevu() {
    var r = (state.data || {}).research || {}, meta = (r.revu || {}).meta || {};
    var list = revuFilter();
    state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'revu' };
    var body = '**체험단 실측 ' + ((r.revu || {}).openCount || 0) + '건 중 조건에 맞는 ' + list.length + '건입니다.**' +
      (meta.updatedAt ? ' (수집 ' + timeAgo(meta.updatedAt) + ')' : '') +
      '\n\n- 필터: ' + (state.revuQ ? '키워드 「' + state.revuQ + '」' : '키워드 없음') + ((state.sel.revuCond || []).length ? ' · ' + state.sel.revuCond.join(' · ') : '') +
      '\n- 신청률은 신청/모집으로 계산했습니다 — 높을수록 경쟁이 셉니다.\n- 왜 마감·신청률을 같이 보나: 마감이 가까운데 신청률이 낮은 캠페인이 붙기 쉽습니다.';
    mkCard({
      dept: 'research', title: '🎁 체험단 필터 — ' + list.length + '건', subtitle: (meta.updatedAt ? '실측 ' + timeAgo(meta.updatedAt) : '실측'),
      body: body, badge: '실측', badgeTone: 'ok',
      items: list.slice(0, 12).map(function (c) {
        var rate = (c.applicants != null && c.capacity) ? (c.applicants / c.capacity).toFixed(1) + ':1' : '';
        return {
          title: c.title, url: c.url, meta: [c.platform, c.category, 'D-' + (c.ddayNum != null ? c.ddayNum : '?'), rate ? '경쟁 ' + rate : '', c.offer || ''].filter(Boolean),
          action: '<a class="btn sm" href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="noopener">신청</a>'
        };
      }),
      sources: [{ title: '레뷰·클라우드리뷰 실측 크롤(data/revu-campaigns.json)', publisher: '실측', url: '' }]
    });
  }

  function runShop() {
    var q = String(state.shopQ || '').trim();
    var r = (state.data || {}).research || {};
    var deals = (r.deals || []).filter(function (x) { return !q || [x.title, x.place, x.source].join(' ').indexOf(q) >= 0; });
    state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'shop' };
    fetch('./data/hot-items-latest.json', { cache: 'no-store' }).then(function (x) { return x.ok ? x.json() : null; }).catch(function () { return null; }).then(function (hot) {
      var rows = [];
      var hItems = (hot && (hot.items || hot.products)) || [];
      var ql = q.toLowerCase();
      var hUse = q ? hItems.filter(function (p) {
        var hay = [p.title, p.name, (p.tags || []).join(' '), (p.pros || []).join(' '), p.cat, p.store].join(' ').toLowerCase();
        return hay.indexOf(ql) >= 0;
      }) : hItems;
      /* 키워드를 넣었는데 핫템 실측에 없으면 다른 제품을 섮바꿔 놓지 않는다 — 특가만 보여 주고 본문에 밝힌다 */
      var hotMiss = (q && !hUse.length);
      hUse.slice(0, 6).forEach(function (p) {
        var nm = p.title || p.name || '';
        var img = p.img || p.image || p.thumbnail || '';
        var pr = ((p.compare || {}).domestic || {}).price || p.price;
        rows.push({ title: nm, url: (((p.compare || {}).domestic || {}).mallUrl) || p.url || p.link || (p.links && p.links.naver) || '',
          meta: ['핫템', pr ? String(pr).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원' : '', p.store || p.source || ''].filter(Boolean),
          img: /^https?:\/\//.test(String(img)) ? String(img) : '', imgTitle: nm });
      });
      deals.forEach(function (x) { rows.push({ title: x.title, url: x.url, meta: ['특가', x.price ? x.price + '원' : '', x.place || '', x.source || ''].filter(Boolean),
        img: /^https?:\/\//.test(String(x.img || x.image || '')) ? String(x.img || x.image) : '', imgTitle: x.title }); });
      var sc = mkCard({
        dept: 'research', title: '🛍️ 쇼핑 커넥트 — ' + (q || '오늘 핫템'), subtitle: rows.length + '개 후보',
        body: '**쿠팡·핫템·특가 실측에서 모은 후보입니다.**\n\n- 키워드: ' + (q || '전체') + (hotMiss ? ' — 핫템 실측에 아직 없어 특가만 보여 줍니다' : '') + '\n- 가격·판매처는 수집 시점 값입니다 — 결제 전에 다시 확인하세요.\n- 이미지 저장 버튼은 판매처가 제공한 실상품 썸네일을 내려받습니다(출처를 밝혀 주세요).\n- 왜 실측만 쓰나: 시세를 지어내면 비교가 무의미해집니다.',
        badge: '실측', badgeTone: 'ok', items: rows, imgKind: 'shop'
      });
      attachImages(sc.id, 'shop', '');
    });
  }

  function runDeals() {
    var q = String(state.shopQ || '').trim();
    var r = (state.data || {}).research || {};
    var list = (r.deals || []).filter(function (x) { return !q || [x.title, x.place, x.source].join(' ').indexOf(q) >= 0; });
    state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'deals' };
    mkCard({
      dept: 'research', title: '🏷️ 맞춤 특가 — ' + (q || '전체') + ' ' + list.length + '건', subtitle: '정기 스캔 실측',
      body: '**정기 스캔이 저장한 특가입니다.** ' + (q ? '「' + q + '」로 걸렀습니다.' : '') + '\n\n- 가격은 스캔 시점 기준입니다.\n- 왜 할인율과 가격을 같이 보나: 할인율만 높고 원가가 부풀려진 상품이 섞입니다.',
      badge: '실측', badgeTone: 'ok', items: list.slice(0, 12).map(function (x) {
        return { title: x.title, url: x.url, meta: [x.price != null ? x.price + '원' : '', x.discount != null ? x.discount + '%' : '', x.place || '', x.source || ''].filter(Boolean) };
      })
    });
  }

  function runReviewDraft() {
    var list = revuFilter().slice(0, 1);
    if (!list.length) { actDone('research'); toast('조건에 맞는 체험단이 없습니다 — 키워드를 비우거나 조건을 풀어 보세요.'); return; }
    var c = list[0];
    var body = '**' + c.title + '** — ' + c.platform + ' · 마감 ' + c.deadline + ' (D-' + c.ddayNum + ')\n\n' +
      '### 미션 조건\n- ' + (c.mission || '미션 정보 없음') + '\n- 제공: ' + (c.offer || '') + '\n\n' +
      '### 리뷰 초안 뼈대\n1) 첫 문단 — 어떤 상황에서 써 봤는지 한 줄\n2) 사용 전 기대 — 솔직하게\n3) 실제 사용 — 좋았던 점 2가지, 아쉬운 점 1가지\n4) 누구에게 맞는지 — 한 줄\n5) 마무리 — 다시 살지\n\n' +
      '### 체크\n- 사진 7장·동영상 첨부 같은 미션을 채웠는지 확인\n- 협찬 사실을 문구로 밝혔는지 확인\n- 왜 뼈대부터: 본문을 대신 써 주면 내 경험이 아니게 됩니다.';
    state.runBusy = false; state.runMsg = ''; state.lastRun.research = { cat: 'review' };
    mkCard({ dept: 'research', title: '✍️ 리뷰 작성 — ' + c.title.slice(0, 30), subtitle: c.platform + ' · 마감 ' + c.deadline, body: body, badge: '실측', badgeTone: 'ok', items: [{ title: c.title + ' (신청 페이지)', url: c.url, meta: [c.platform, c.offer || ''] }] });
  }

  /* ────────────────────────── 심층 분석팀 ────────────────────────── */
  function packOf(id) {
    var p = (state.data || {}).deep || {};
    return (p.packs || {})[id] || null;
  }
  function candOf(id) {
    var c = ((state.data || {}).research || {}).candidates || [];
    return c.filter(function (x) { return x.id === id; })[0] || null;
  }

  /* ══════════════════════ 🔬 심층 분석팀 v3 — 고른 3~5개 → 같은 주제 5+5 재수집 → 근거 팩 ══════════════════════ */
  function deepPackFromInput() {
    var di = state.deepInput; if (!di) return null;
    var live = state.deepLive || {};
    var pick = (di.items || []).map(function (x) { return { title: x.title, url: x.url, publisher: (x.meta || [])[1] || '선택 항목', publishedDate: '', ageDays: null, picked: 1 }; });
    var news = pick.filter(function (x, i) { return (di.items[i] || {}).kind !== 'blog' && (di.items[i] || {}).kind !== 'web'; });
    var others = pick.filter(function (x, i) { return (di.items[i] || {}).kind === 'blog' || (di.items[i] || {}).kind === 'web'; });
    var liveNews = (live.news || []).slice(0, 5), liveBlogs = (live.blogs || []).slice(0, 5);
    return {
      candidate: { title: (di.items[0] || {}).title || di.keyword, keyword: di.keyword, topicLabel: di.topicLabel, topicKey: di.cat || '' },
      keyword: di.keyword,
      news: news.concat(liveNews),
      blogs: others.concat(liveBlogs),
      counts: { news: news.length + liveNews.length, blogs: others.length + liveBlogs.length, collected: pick.length + liveNews.length + liveBlogs.length, skipped: 0 },
      numbers: [],
      changes: [],
      checklist: ['선택한 원문 ' + pick.length + '개를 직접 열어 제목과 본문이 맞는지 확인', '수치는 기준일과 함께 표기', '같은 주제를 7일 안에 또 쓰지 않기'],
      updatedAt: new Date().toISOString(),
      note: '선택 ' + pick.length + '건 + 같은 주제 재수집 ' + liveNews.length + '+' + liveBlogs.length + '건',
      picked: true
    };
  }

  /* 🧲 심층 자료 직접 고르기 — 기사·블로그에 체크해 그 자료만 미디어 기획팀으로 넘긴다.
     키는 화면 안에서만 쓰는 P1/N1/B1 — 자료를 다시 모으면(state.deepPick 초기화) 다초 비운다. */
  function deepRowsOf() {
    var rows = [], di = state.deepInput, pk;
    if (di) {
      var live = state.deepLive || {};
      (di.items || []).forEach(function (x, i) {
        rows.push({ k: 'P' + (i + 1), kind: (x.kind === 'blog' || x.kind === 'web') ? 'blog' : 'news',
          item: { title: x.title, url: x.url, publisher: (x.meta || [])[1] || '선택 항목', publishedDate: '', ageDays: null, picked: 1 } });
      });
      (live.news || []).forEach(function (x, i) { rows.push({ k: 'N' + (i + 1), kind: 'news', item: x }); });
      (live.blogs || []).forEach(function (x, i) { rows.push({ k: 'B' + (i + 1), kind: 'blog', item: x }); });
      return rows;
    }
    pk = packOf(state.deepSel) || {};
    (pk.news || []).forEach(function (x, i) { rows.push({ k: 'N' + (i + 1), kind: 'news', item: x }); });
    (pk.blogs || []).forEach(function (x, i) { rows.push({ k: 'B' + (i + 1), kind: 'blog', item: x }); });
    return rows;
  }
  function deepPickCount() {
    var p = state.deepPick || {};
    return Object.keys(p).filter(function (k) { return p[k]; }).length;
  }
  function deepRowHtml(r) {
    var x = r.item, u = safeUrl(x.url), on = !!((state.deepPick || {})[r.k]);
    return '<div class="item pkrow' + (on ? ' on' : '') + '">' +
      '<button type="button" class="pk" data-act="deepPickToggle" data-k="' + esc(r.k) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="이 자료를 미디어 기획팀 자료로 고르기"><span aria-hidden="true">' + (on ? '✓' : '') + '</span></button>' +
      '<div class="idx">' + esc(r.k) + '</div><div class="it">' +
      (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(x.title || u) + '</a>' : '<b>' + esc(x.title || '') + '</b>') +
      '<div class="im">' + [x.picked ? '✓ 내가 고름' : '재수집', x.publisher || x.blogger, mmdd(x.publishedDate), ageText(x.ageDays)].filter(Boolean).map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('<span aria-hidden="true">·</span>') + '</div></div></div>';
  }
  function deepListHtml(rows) {
    if (!rows || !rows.length) return '<div class="small muted">없음</div>';
    return '<div class="items" style="margin-top:4px">' + rows.map(deepRowHtml).join('') + '</div>';
  }
  function deepPickBar(total, plain) {
    var n = deepPickCount();
    return '<div class="pickbar' + (plain ? ' plain' : '') + '"><span class="pk-n"><b>' + n + '</b> / ' + total + ' 선택</span>' +
      '<span class="small muted">' + (n ? '고른 자료만 초안 근거로 씁니다' : '아무것도 안 고르면 전체 자료로 넘깁니다') + '</span><span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="deepPickAll">전체</button>' +
      '<button type="button" class="btn sm" data-act="deepPickClear">해제</button>' +
      '<button type="button" class="btn sm primary" data-act="deepToContent">✍️ 미디어 기획팀으로' + (n ? ' (' + n + '건)' : ' (전체)') + '</button></div>';
  }
  /* 고른 자료만 담은 팩 — 아무것도 안 골랐으면 원래 팩 그대로 */
  function deepSendPack() {
    var rows = deepRowsOf(), pick = state.deepPick || {};
    var chosen = rows.filter(function (r) { return pick[r.k]; });
    var base = state.deepInput ? (state.deepPack || deepPackFromInput()) : packOf(state.deepSel);
    if (!base) return null;
    if (!chosen.length) {
      var b0 = Object.assign({}, base);
      b0.news = (base.news || []).map(withFull); b0.blogs = (base.blogs || []).map(withFull);
      return { pack: b0, n: rows.length, all: true, total: rows.length };
    }
    var news = chosen.filter(function (r) { return r.kind === 'news'; }).map(function (r) { return r.item; });
    var blogs = chosen.filter(function (r) { return r.kind === 'blog'; }).map(function (r) { return r.item; });
    var p = Object.assign({}, base);
    p.news = news.map(withFull); p.blogs = blogs.map(withFull);
    p.counts = Object.assign({}, base.counts || {}, { news: news.length, blogs: blogs.length });
    p.picks = chosen.map(function (r) { return r.k; });
    p.note = '내가 고른 ' + chosen.length + '건만 사용 · 기사 ' + news.length + ' · 블로그 ' + blogs.length;
    p.pickedOnly = true;
    return { pack: p, n: chosen.length, all: false, total: rows.length };
  }
  function deepSelectedHtml() {
    var di = state.deepInput; if (!di) return '';
    var live = state.deepLive || {};
    var pack = state.deepPack || deepPackFromInput();
    var rows = deepRowsOf();
    var rowsP = rows.filter(function (r) { return r.k.charAt(0) === 'P'; });
    var rowsN = rows.filter(function (r) { return r.k.charAt(0) === 'N'; });
    var rowsB = rows.filter(function (r) { return r.k.charAt(0) === 'B'; });
    return '<section class="panel pad" style="margin-top:10px">' +
      '<div class="row" style="justify-content:space-between"><b>🔬 선택한 항목 ' + di.items.length + '건 → 심층 근거 팩</b>' +
      '<button type="button" class="btn sm" data-act="deepRecollect">🔄 다시 수집</button></div>' +
      '<div class="small muted" style="margin:4px 0 6px">「' + esc(di.keyword || di.topicLabel) + '」로 같은 주제를 기사·블로그 5+5로 다시 모읍니다. ' +
      (state.deepBusy ? '⏳ 수집 중…' : (live.at ? '실측 ' + esc(live.at) : (live.error ? esc(live.error) : ''))) + '</div>' +
      ((state.fullBusy || state.fullNote || fullCount()) ? '<div class="small ' + (state.fullBusy ? 'muted' : 'okline') + '" style="margin:-2px 0 7px">' +
        (state.fullBusy ? '📄 원문 본문 읽는 중… (180자 요약 대신 기사·블로그 본문)' : esc(state.fullNote || ('📄 원문 본문 ' + fullCount() + '건 준비됨 — 초안은 이 본문으로 씁니다'))) + '</div>' : '') +
      '<div class="kpis"><div class="kpi"><div class="k">내가 고른 항목</div><div class="v">' + di.items.length + '건</div><div class="s">체크</div></div>' +
      '<div class="kpi"><div class="k">기사</div><div class="v">' + (pack.counts.news) + '건</div><div class="s">선택+재수집</div></div>' +
      '<div class="kpi"><div class="k">블로그·웹</div><div class="v">' + (pack.counts.blogs) + '건</div><div class="s">선택+재수집</div></div></div>' +
      deepPickBar(rows.length) +
      '<h4 style="margin:10px 0 2px">내가 고른 항목</h4>' + deepListHtml(rowsP) +
      '<h4 style="margin:12px 0 2px">같은 주제 재수집 · 기사</h4>' + deepListHtml(rowsN) +
      '<h4 style="margin:12px 0 2px">같은 주제 재수집 · 블로그</h4>' + deepListHtml(rowsB) +
      '</section>';
  }

  function deepCandHtml(c) {
    return '<button type="button" class="cand" data-act="deepPick" data-id="' + esc(c.id) + '" aria-pressed="' + (state.deepSel === c.id) + '">' +
      '<div class="cm"><span>' + esc(c.icon || '') + ' ' + esc(c.topicLabel || '') + '</span><span>점수 ' + esc(c.score != null ? c.score : '-') + '</span>' +
      (c.ageDays != null ? '<span>' + (c.ageDays === 0 ? '오늘' : c.ageDays + '일 전') + '</span>' : '') + '</div>' +
      '<div class="ct">' + esc(c.title) + '</div>' +
      '<div class="kw">키워드 「' + esc(c.keyword) + '」' + ((pubSeen().kws[c.keyword] || c.done7d) ? ' <span class="badge warn">7일 내 다룸</span>' : '') + '</div>' +
      '<div class="cm"><span>' + esc(c.publisher || '') + '</span><span>' + esc(mmdd(c.publishedDate)) + '</span></div>' +
      '</button>';
  }
  function deepCandsBlock(cands) {
    var keys = {};
    cands.forEach(function (c) { keys[c.topicKey] = 1; });
    return '<div class="sec-title">오늘의 후보 ' + cands.length + '주제 <span class="hint">분야 ' + Object.keys(keys).length + '곳에서 골랐습니다 · 하나를 고르면 그 주제로 심층 수집합니다</span></div>' +
      '<div class="cands">' + cands.map(deepCandHtml).join('') + '</div>';
  }

  function viewDeep() {
    var d = state.data || {}, dp = d.deep || {}, cands = ((d.research || {}).candidates) || [];
    if (state.deepInput) {
      state.deepPack = deepPackFromInput();
      var di = state.deepInput;
      return '<section class="panel instr"><div class="instr-head"><b>🔬 심층 분석팀</b><span class="hint">내가 넘긴 주제가 맨 위 — 정기 후보는 아래에 접어 둡니다</span></div>' +
        '<div class="row" style="flex-wrap:wrap;gap:6px"><span class="small muted">받은 주제: 「' + esc(di.keyword || di.topicLabel) + '」 · ' + (di.items || []).length + '건' +
        (di.at ? ' · ' + timeAgo(di.at) : '') + (di.cat ? ' · ' + esc(NR_SHORT[di.cat] || di.cat) : '') + '</span><span class="spacer"></span>' +
        '<button type="button" class="btn sm" data-act="deepClear">↩ 정기 후보 보기</button>' +
        '<button type="button" class="btn sm bad" data-act="deepClear" title="내가 넘긴 주제를 비우고 정기 후보로 돌아갑니다">🗑 내 선택 비우기</button></div></section>' +
        deepSelectedHtml() + cardsHtml('deep') + keyHint() +
        (cands.length ? '<details class="tplbox" style="margin-top:12px"><summary>🗓 오늘의 후보 ' + cands.length + '주제 — 정기 파이프라인 (펼쳐서 다른 주제 고르기)</summary>' + deepCandsBlock(cands) + '</details>' : '');
    }
    if (!cands.length) return '<div class="panel pad empty"><span class="big">🔬</span>심층 분석 후보가 아직 없습니다 — 트렌드 조사팀에서 결과 10개 중 3~5개를 골라 넘기면 바로 시작합니다.</div>';
    if (!state.deepSel || !candOf(state.deepSel)) state.deepSel = cands[0].id;
    var pack = packOf(state.deepSel), cand = candOf(state.deepSel);
    var grid = deepCandsBlock(cands);

    var detail = '';
    if (!pack) {
      detail = '<div class="banner warn"><span aria-hidden="true">⏳</span><div>이 후보의 심층 팩이 아직 없습니다 — 다음 정기 실행(1시간)에서 키워드 「' + esc((cand || {}).keyword || '') + '」로 수집됩니다.</div></div>';
    } else {
      detail = '<section class="panel pad" style="margin-top:10px">' +
        '<div class="row" style="justify-content:space-between"><b>🔬 「' + esc(pack.keyword) + '」 심층 결과</b>' +
        '<span class="badge ' + (pack.counts.skipped ? 'warn' : 'ok') + '">스킵된 중복 ' + pack.counts.skipped + '건</span></div>' +
        '<div class="small muted" style="margin:4px 0 8px">' + esc(pack.note || '') + ' · ' + timeAgo(pack.updatedAt) + '</div>' +
        '<div class="kpis">' +
        '<div class="kpi"><div class="k">심층 뉴스</div><div class="v">' + pack.counts.news + '건</div><div class="s">재수집</div></div>' +
        '<div class="kpi"><div class="k">심층 블로그</div><div class="v">' + pack.counts.blogs + '건</div><div class="s">재수집</div></div>' +
        '<div class="kpi"><div class="k">수집 시도</div><div class="v">' + pack.counts.collected + '건</div><div class="s">중 ' + pack.counts.news + '+' + pack.counts.blogs + ' 채택</div></div>' +
        '</div>' +
        deepPickBar((pack.news || []).length + (pack.blogs || []).length) +
        deepListHtml(deepRowsOf()) +
        '<h4 style="margin:12px 0 4px">🔢 핵심 수치</h4>' + ((pack.numbers || []).length ?
          '<div class="tw"><table><tr><th>값</th><th>나온 문장</th><th>출처 · 기준일</th></tr>' +
          pack.numbers.map(function (n) { return '<tr><td class="num">' + esc(n.value) + '</td><td>' + esc(n.context || '') + '</td><td>' + esc([n.source, n.date].filter(Boolean).join(' · ')) + '</td></tr>'; }).join('') + '</table></div>'
          : '<div class="small muted">자료에 숫자가 적혀 있지 않습니다.</div>') +
        '<h4 style="margin:12px 0 4px">🔀 달라진 점</h4><ul>' + (pack.changes || []).map(function (c) { return '<li>' + esc(c.text) + (c.date ? ' <span class="muted">(' + esc(c.date) + ')</span>' : '') + '</li>'; }).join('') + '</ul>' +
        '<h4 style="margin:12px 0 4px">✅ 체크리스트</h4><ul>' + (pack.checklist || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>' +
        deepPickBar((pack.news || []).length + (pack.blogs || []).length, 1) +
        '</section>';
    }
    var hist = ((d.history || {}).recent || []).slice(-5).reverse();
    var histHtml = hist.length ? '<div class="sec-title" style="margin-top:16px">최근 7일 기록 <span class="hint">같은 주제·링크는 다시 쓰지 않습니다</span></div>' +
      '<div class="panel pad"><ul class="small" style="margin:0;padding-left:18px">' + hist.map(function (h) {
        return '<li>' + esc(h.date || '') + ' — ' + esc(h.keyword || '') + ' · ' + esc((h.title || '').slice(0, 60)) + '</li>';
      }).join('') + '</ul></div>' : '';
    return grid + detail + histHtml;
  }

  /* ────────────────────────── 미디어 기획팀 (+품질검증팀) ────────────────────────── */
  function topicPack() {
    /* 사용자가 심층팀에서 체크해 보낸 팩이 있으면 그것만 — 초안 프롬프트·근거도 그 자료만 쓴다 */
    if (state.deepSend && state.deepSend.pack) return state.deepSend.pack;
    if (state.deepPack) return state.deepPack;
    var t = state.topic;
    if (t && t.candidateId) {
      var p = packOf(t.candidateId);
      if (p) return p;
    }
    return packOf(state.deepSel) || null;
  }

  /* ══════════════════════ ✍️ 미디어 기획팀 v3 — 1차 초안 + 자가진단(100점) + 감점 목록까지만 ══════════════════════
     검수·수정은 품질검증팀 탭에서 한다. 초안 카드에는 수정본을 섞지 않는다(헷갈림 방지). */
  function viewContent() {
    var d = state.data || {}, c = d.content || {};
    var forms = Object.keys(FORMS).map(function (k) { return { k: k, label: FORMS[k].label, icon: FORMS[k].icon }; });
    var cur = sel('content', 'form', 'blog');
    var t = state.topic || {};
    var pack = topicPack();
    var tpl = tplCur(pack);
    var catCur = sel('content', 'cat', 'auto');
    var cats = [{ k: 'auto', label: '자동(주제 맞춤)', icon: '✨' }].concat(TPL_ORDER.map(function (k) {
      return { k: k, label: BLOG_TPL[k].label, icon: BLOG_TPL[k].icon };
    }));
    var di = state.deepInput;
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>✍️ 미디어 기획팀</b><span class="hint">1차 초안과 자가진단 점수·감점 문제점까지만 냅니다 — 수정은 품질검증팀에서</span></div>' +
      chipRow('결과 형태', forms, cur, 'sel', ' data-dept="content" data-key="form"') +
      chipRow('분야 양식', cats, catCur, 'sel', ' data-dept="content" data-key="cat"') +
      (cur === 'blog' ? bloggerChipsHtml(tpl.key, pack) : '') +
      '<details class="tplbox"' + (cur === 'blog' ? ' open' : '') + '><summary>' + tpl.icon + ' 「' + esc(tpl.label) + '」 블로그 양식 — ' + esc(tpl.short) + '</summary>' +
      '<ol class="tplblocks">' + tpl.blocks.map(function (b, i) {
        return '<li><b>' + (i + 1) + '. ' + esc(b.label) + '</b>' + (b.table ? ' <span class="pill">표 필수</span>' : '') + '</li>';
      }).join('') + '</ol>' +
      '<div class="small muted">이 순서를 초안 프롬프트·기본 템플릿에 그대로 넣고, 품질검증팀이 빠진 칸을 감점합니다. 100점 만점 · 85점 미만이거나 L규칙 위반이면 검수 단계에서 1회 보완합니다.</div></details>' +
      '<div class="row small muted" style="padding-left:2px">주제: <b style="color:var(--ink)">' + esc(t.title || (di && di.items[0] && di.items[0].title) || c.topic || '심층 분석에서 주제를 고르세요') + '</b>' +
      ((t.keyword || (di && di.keyword)) ? ' · 키워드 「' + esc(t.keyword || di.keyword) + '」' : '') +
      (di ? ' · 내가 고른 항목 ' + di.items.length + '건' : '') + '</div>' +
      runFoot('content', c.generatedBy ? ('축적 초안: ' + c.generatedBy + ' · ' + timeAgo(c.generatedAt)) : '') +
      '</section>';
    var stored = '';
    /* 축적 초안은 '같은 주제'일 때만 보여 준다 — 다른 주제(예: 생활정보) 초안이 도서 양식 점수와 함께 뜨면 오해가 생긴다 */
    if (c.variants && c.variants[cur]) {
      var sameTopic = !t.title || !c.topic || c.topic === t.title || (!!t.keyword && c.keyword === t.keyword);
      if (sameTopic) stored = previewHtml(c, cur, tpl, pack);
    }
    return panel + '<div class="sec-title">초안 미리보기 <span class="hint">▶ 실행을 누르면 결재함에 1차 초안 카드가 들어갑니다</span></div>' +
      '<div class="panel pad" id="previewBox">' + (stored || '<div class="empty"><span class="big">✍️</span>결과 형태를 고르고 [▶ 실행]을 누르면 초안이 만들어지고, 곧바로 100점 자가진단과 감점 문제점이 붙습니다.</div>') + '</div>' +
      cardsHtml('content') + keyHint();
  }


  function previewHtml(c, form, tpl, pack) {
    var v = (c.variants || {})[form] || {};
    var badge = c.generatedBy === 'gemini' ? '<span class="badge info">Gemini</span>' : '<span class="badge gold">규칙엔진</span>';
    var scoreTag = '';
    if (form === 'blog' && v.body && pack) {
      try {
        var dg = diagBlog(v.title || '', toCardBody({ variants: { blog: v }, generatedBy: c.generatedBy || 'gemini' }, 'blog'), pack, tpl || tplCur(pack));
        scoreTag = '<span class="badge ' + (dg.total >= DIAG_LINE ? 'ok' : 'warn') + '">🔍 ' + dg.total + '점</span>';
      } catch (e) {}
    }
    var body = '';
    if (form === 'blog') body = (v.title ? '<div class="row" style="margin-bottom:6px"><b>' + esc(v.title) + '</b></div>' : '') + md(v.body || '');
    else if (form === 'shorts') body = (v.title ? '<b>' + esc(v.title) + '</b> <span class="pill">' + esc(v.durationSec || '') + '초</span><br>' : '') +
      (v.scenes || []).map(function (s) { return '<div class="item" style="margin-top:5px"><div class="idx">' + esc(s.t || '') + '</div><div class="it"><b>' + esc(s.sub || '') + '</b><div class="im">' + esc(s.narr || '') + '</div></div></div>'; }).join('');
    else if (form === 'plan') body = (v.title ? '<b>' + esc(v.title) + '</b>' : '') + (v.body ? '<p class="small muted">' + esc(v.body) + '</p>' : '') +
      (v.games || []).map(function (g, i) { return '<div class="item" style="margin-top:5px"><div class="idx">' + (i + 1) + '</div><div class="it"><b>' + esc(g.name) + '</b><div class="im">' + esc(g.play) + '</div><div class="im">배우는 것: ' + esc(g.learn) + ' · ' + esc(g.level || '') + '</div></div></div>'; }).join('');
    else body = (v.title ? '<b>' + esc(v.title) + '</b><ul>' : '<ul>') + (v.bullets || []).map(function (b) { return '<li>' + inline(b) + '</li>'; }).join('') + '</ul>';
    return '<div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="small muted">' + esc(FORMS[form].label) +
      (form === 'blog' && tpl ? ' · ' + esc(tpl.icon + ' ' + tpl.label) : '') + '</span><span class="row" style="gap:4px">' + scoreTag + badge + '</span></div>' + body;
  }

  function contentTitle(form, v, pack, topicTitle) {
    var kw = (pack && pack.keyword) || '';
    if (form === 'blog') return '✍️ ' + ((v && v.title) || (topicTitle || '').slice(0, 60) || '블로그 초안');
    if (form === 'shorts') return '🎬 쇼츠 대본 — 「' + kw + '」';
    if (form === 'plan') return '🧩 학습 앱 기획안 — 「' + kw + '」';
    return '🧾 핵심 요약 — 「' + kw + '」';
  }

  function runContent(form) {
    var c = (state.data || {}).content || {};
    var pack = topicPack();
    var t = state.topic || {};
    state.runBusy = true; state.runMsg = '미디어 기획팀 초안 작성 중…'; render();
    if (!pack) {
      state.runBusy = false; state.runMsg = '⚠️ 주제 자료가 없습니다'; actDone('content'); render();
      toast('심층 분석팀에서 주제를 먼저 결재해 주세요.');
      return;
    }
    var tpl = tplCur(pack);
    var isStored = c.variants && c.variants[form] && t && (c.topic === t.title || !t.title);
    var blogCard = function (title, body, badge, tone, note) {
      finalizeContent({
        form: form, pack: pack, tpl: tpl, prefix: '✍️ ', title: String(title || '').trim() || (pkKw(pack) + ' 초안'),
        draftBody: body, body: body, badge: badge, badgeTone: tone, sources: (isStored ? (c.sources || []) : packSources(pack)), note: note || ''
      });
    };
    var otherCard = function (body, title, badge, tone, sources) {
      finalizeContent({ form: form, pack: pack, tpl: tpl, prefix: '', title: title, body: body, badge: badge, badgeTone: tone, sources: sources });
    };
    /* 📄 초안 전에 원문 본문부터 읽는다 — 180자 요약으로 쓰면 기사·블로그를 모아도 글이 빈약해진다(2026-12-07) */
    var ask = pkSrc(pack).slice(0, FULL_ASK).map(function (x) { return x.url; });
    var need = fullMissing(ask, FULL_ASK).length;
    if (need) { state.runMsg = '원문 본문 읽는 중… (' + need + '건 · 180자 요약 대신 실제 본문)'; render(); }
    ensureFullTexts(ask, { limit: FULL_ASK }).then(function () {
      state.runMsg = '미디어 기획팀 자료 보강 중… (실시간 검색·원문)';
      if (state.tab === 'content') render();
      if (form === 'blog') return deepDraftBlog(pack, tpl, t.keyword || pack.keyword);
      state.runMsg = '미디어 기획팀 초안 작성 중…';
      if (state.tab === 'content') render();
      return gemini(contentPrompt(pack, form, t.keyword || pack.keyword), 'draft').then(function (j) {
        return { variants: normalizeVariants(j) };
      });
    }).then(function (res) {
      if (form === 'blog') {
        var top = '> 🤖 Gemini가 실시간 검색·원문을 읽고 쓴 초안' + (res.brief ? ' (' + res.brief + ')' : '') + ' — 품질검증팀이 규칙 검사를 붙였습니다';
        blogCard(res.title, top + '\n\n' + res.body, res.engine === 'gemini' ? (hasUserKey() ? 'Gemini' : '🦊 서버 AI') : '규칙엔진',
          res.engine === 'gemini' ? 'info' : 'gold', res.note || '');
        return;
      }
      var v2 = res.variants || {};
      otherCard(toCardBody({ variants: v2, generatedBy: 'gemini' }, form), contentTitle(form, v2[form], pack, t.title), hasUserKey() ? 'Gemini' : '🦊 서버 AI', 'info', packSources(pack));
    }).catch(function (e) {
      var rb2 = ruleContent(pack, tpl);
      if (form === 'blog') {
        blogCard(rb2.blog.title, rb2.blog.body, '규칙엔진', 'gold', 'AI 실패(' + shortErr(e) + ') — 실측 「' + tpl.label + '」 양식으로 대체했습니다.');
      } else {
        otherCard(toCardBody({ variants: rb2, generatedBy: '규칙엔진' }, form), contentTitle(form, rb2 && rb2[form], pack, t.title), '규칙엔진', 'gold', packSources(pack));
        toast('AI 실패(' + shortErr(e) + ') — 축적 실측으로 대체했습니다.');
      }
    });
  }

  function packSources(pack) {
    return (pack.news || []).concat(pack.blogs || []).slice(0, 12).map(function (x) {
      return { title: x.title, publisher: x.publisher || x.blogger, publishedDate: x.publishedDate, url: x.url };
    });
  }

  function toCardBody(obj, form) {
    var v = ((obj.variants || {})[form]) || {};
    var top = obj.generatedBy === 'gemini' ? '> 🤖 Gemini가 자료만 근거로 쓴 초안 · 품질검증팀이 규칙 검사를 붙였습니다' : '> 🧾 축적된 실측으로 만든 초안 · 품질검증팀이 규칙 검사를 붙였습니다';
    var body = '';
    if (form === 'blog') body = (v.title ? '# ' + v.title + '\n\n' : '') + (v.body || '');
    else if (form === 'shorts') body = (v.title ? '**' + v.title + '** (' + (v.durationSec || '') + '초)\n\n' : '') +
      (v.scenes || []).map(function (s) { return '- `' + (s.t || '') + '` **' + (s.sub || '') + '** — ' + (s.narr || ''); }).join('\n');
    else if (form === 'plan') body = (v.title ? '**' + v.title + '**\n\n' : '') + (v.body || '') + '\n\n' +
      (v.games || []).map(function (g, i) { return '### 게임 ' + (i + 1) + '. ' + g.name + '\n- 놀이 방법: ' + g.play + '\n- 배우는 것: ' + g.learn + '\n- 난이도: ' + (g.level || '') + '\n- 붙이는 곳: ' + (g.howToAdd || ''); }).join('\n\n');
    else body = (v.title ? '**' + v.title + '**\n\n' : '') + (v.bullets || []).map(function (b) { return '- ' + b; }).join('\n');
    return top + '\n\n' + body;
  }

  /* 규칙 엔진(브라우저) — 키가 없어도 초안 4형태가 나온다. 블로그는 분야별 양식으로 조립한다 */
  function ruleContent(pack, tpl) {
    tpl = tpl || tplByKey(tplAuto(pack));
    var news = pack.news || [], blogs = pack.blogs || [], kw = pack.keyword || '';
    var nL = news.map(function (x, i) { return '- ' + x.title + ' — ' + (x.publisher || '') + ' · ' + (x.publishedDate || '발행일 미상') + ' [S' + (i + 1) + ']'; }).join('\n');
    var bL = blogs.map(function (x, i) { return '- ' + x.title + ' — ' + (x.blogger || x.publisher || '') + ' · ' + (x.publishedDate || '작성일 미상') + ' [S' + (i + 1 + news.length) + ']'; }).join('\n');
    var ds = new Date(); var today = (ds.getMonth() + 1) + '/' + pad2(ds.getDate());
    /* 분야별 양식 초안 — 흐름을 참고해 자료에 있는 내용으로 채운다(없는 수치는 그 항목을 뺀다) */
    var blogBody = introPara(pack, tpl) + '\n\n' + tpl.blocks.map(function (b) { return blkMake(b.make, pack, tpl); }).filter(Boolean).join('\n\n');
    blogBody = blogBody + '\n\n' + blkSources(pack) +
      (tpl && tpl.noDate ? '' : '\n\n> 기준일 ' + todayStr() + ' · 자료에 없는 수치는 쓰지 않았습니다.');
    var scenes = [
      { t: '0-8초', sub: kw + ' · ' + today, narr: '오늘 컴퍼니이 ' + kw + '로 모은 자료입니다.' },
      { t: '8-16초', sub: '뉴스 ' + news.length + '건', narr: '뉴스 ' + news.length + '건을 먼저 봤습니다.' },
      { t: '16-24초', sub: '블로그 ' + blogs.length + '건', narr: '블로그 ' + blogs.length + '건도 함께 봤습니다.' },
      { t: '24-32초', sub: '중복 ' + (pack.counts.skipped || 0) + '건 제외', narr: '7일 안에 다룬 링크 ' + (pack.counts.skipped || 0) + '건은 건너뛰었습니다.' },
      { t: '32-40초', sub: '원문 확인', narr: '제목만 믿지 말고 원문을 직접 열어 확인하세요.' },
      { t: '40-48초', sub: '기준일 함께', narr: '숫자는 꼭 기준일과 함께 읽으세요.' }
    ];
    var games = [
      { name: '낱말 짝맞추기', play: '「' + kw + '」 관련 낱말 카드 8장을 뒤집어 짝을 찾습니다.', learn: '낱말·기억력', level: '유아', howToAdd: '언어유치원 낱말 놀이에 3분 미니게임으로 추가' },
      { name: '숫자 비교', play: '자료에 나온 숫자 두 개를 보고 큰 쪽을 고릅니다.', learn: '수 비교·자릿수', level: '초등', howToAdd: '기초산수 비교 단원에 문제 은행으로 추가' },
      { name: '순서 맞추기', play: '뉴스 제목 4개를 최신순으로 배열합니다.', learn: '시간 순서·읽기', level: '초등', howToAdd: '언어유치원 읽기 탭에 코너 추가' }
    ];
    return {
      blog: { title: fixTitle(tpl, '', kw, today), body: blogBody },
      shorts: { title: kw + ' · 오늘의 컴퍼니', durationSec: 48, scenes: scenes },
      plan: { title: '「' + kw + '」 학습 미니게임 3종', body: today + ' 기준 실측 자료(뉴스 ' + news.length + '건·블로그 ' + blogs.length + '건)를 아이들 학습 앱에 붙일 미니게임으로 바꿨습니다. [S1]', games: games },
      sum: { title: '「' + kw + '」 한눈에', bullets: [short(String((pack.news[0] || {}).title || pack.candidate.title || kw), 70) + ' — 자료에서 확인된 핵심입니다. [S1]', '내 상황에 대입할 기준과 지금 확인할 일을 본문에 정리했습니다. [S1]', '숫자는 원문에 적힌 값만 옮겼습니다 — 시점이 필요한 값은 한 번만 밝혔습니다. [S2]'] }
    };
  }

  function normalizeVariants(j) {
    var v = {};
    v.blog = j.blog || {};
    v.shorts = j.shorts || {};
    v.plan = j.plan || {};
    v.sum = j.sum || {};
    /* 🧩 모델이 최상위 title·body 로 답한 경우도 살린다 — 그대로 두면 빈 카드가 된다 */
    if (!(v.blog.body || v.blog.title) && (j.body || j.title)) v.blog = { title: j.title || '', body: j.body || '' };
    if (!((v.shorts.scenes || []).length) && (j.scenes || []).length) v.shorts = { title: j.title || '', durationSec: j.durationSec || 0, scenes: j.scenes };
    if (!((v.plan.games || []).length) && (j.games || []).length) v.plan = { title: j.title || '', body: j.body || '', games: j.games };
    if (!((v.sum.bullets || []).length) && (j.bullets || []).length) v.sum = { title: j.title || '', bullets: j.bullets };
    if (v.shorts && v.shorts.scenes && v.shorts.scenes.length >= 2) {
      var dur = Number(v.shorts.durationSec) || Math.max(v.shorts.scenes.length * 8, 45);
      var step = dur / v.shorts.scenes.length;
      v.shorts.scenes.forEach(function (s, i) { s.t = Math.round(i * step) + '-' + Math.round((i + 1) * step) + '초'; });
      v.shorts.durationSec = Math.round(dur);
    }
    return v;
  }

  /* ══════════════════ 🔎 깊은 초안 — 실시간 검색 근거 + 2단계 에디터 (2026-12-10) ══════════════════
     문제: 원문 크롤링이 막히면 180자 요약만으로 글을 써서 빈약하고, 규칙 보완이 넣은 기계 문구가 글을 망쳤다.
     해결: ① Google 실시간 검색(그라운딩) 또는 워커 검색·원문 읽기로 근거를 보강 →
           ② 집필 모델(pro 우선 → flash 폴백)이 근거만으로 초안 → ③ 에디터 패스가 보고서 말투를 걷어낸다.
     · 그라운딩은 responseMimeType 없이 평문으로만 부른다(JSON 모드와 함께 보내면 400).
     · 모델 실측(2026-12-10): gemini-2.5-pro / gemini-2.5-flash 는 이 키에서 404
       ("no longer available to new users"). 그래서 최신 pro·flash 를 순서대로 시도한다. */
  var WRITE_MODELS = ['gemini-3.1-pro-preview', 'gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-flash-lite-latest'];
  var SEARCH_MODELS = ['gemini-3.5-flash', 'gemini-flash-lite-latest'];

  /* 평문 생성 — 응답 스키마 없이 텍스트만 받는다(도구 사용·긴 글 OK). 모델이 막히면 다음 모델로 넘어간다. */
  function geminiRaw(prompt, opt) {
    opt = opt || {};
    var key = '';
    try { key = localStorage.getItem(LS.key) || ''; } catch (e0) {}
    if (!key) return srvAIRaw(prompt, opt);
    var models = (opt.models || WRITE_MODELS).slice();
    var bodyBase = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: opt.temperature == null ? 0.6 : opt.temperature,
        topP: 0.92,
        maxOutputTokens: opt.maxTokens || 4096
      }
    };
    if (opt.tools) bodyBase.tools = [{ google_search: {} }];
    var i = 0;
    function next() {
      if (i >= models.length) return Promise.reject(new Error('모든 모델이 응답하지 않았습니다'));
      var model = models[i++];
      var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyBase) })
        .then(function (r) {
          return r.text().then(function (t) {
            if (!r.ok) {
              var e = new Error('HTTP ' + r.status + ' ' + t.slice(0, 100));
              e.status = r.status; throw e;
            }
            var j = null;
            try { j = JSON.parse(t); } catch (e1) { throw Object.assign(new Error('응답을 읽지 못했습니다'), { status: 500 }); }
            var cand = (j.candidates || [])[0] || {};
            var text = ((cand.content || {}).parts || []).map(function (p) { return p.text || ''; }).join('').trim();
            if (!text) throw Object.assign(new Error('빈 응답'), { status: 204, finish: cand.finishReason || '' });
            return { text: text, model: model, finish: cand.finishReason || '' };
          });
        })
        .catch(function (e) {
          /* 도구(검색 그라운딩)를 거절하면 도구를 빼고 다음 모델로 — 글은 반드시 남긴다 */
          if (opt.tools && (e.status === 400 || e.status === 404 || e.status === 429)) { bodyBase.tools = undefined; opt.tools = false; }
          return next();
        });
    }
    return next();
  }
  /* 개인 키가 없을 때 — 서버 AI(content-ai newsroom)로 같은 일을 한다(워커 30초 제한 안에서 한 번에 하나). */
  function srvAIRaw(prompt, opt) {
    opt = opt || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 40000);
    return fetch(SRV_AI, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'newsroom', op: opt.op || 'draft', prompt: String(prompt), ground: !!opt.tools, write: !!opt.write }),
      signal: ctrl && ctrl.signal
    }).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.reason)) || ('HTTP ' + r.status));
        var text = String((j && j.text) || '').trim();
        if (!text) throw new Error('서버 AI 빈 응답');
        return { text: text, model: (j && j.model) || '', finish: (j && j.finishReason) || '' };
      });
    }, function (e) { clearTimeout(timer); throw new Error('서버 AI 연결 실패'); });
  }

  /* ① 실시간 근거 — 그라운딩 우선, 막히면 워커 검색(뉴스·블로그·웹) + 원문 읽기로 채운다. */
  function researchBrief(pack, kw, tpl) {
    var parts = [];
    var q = [pkKw(pack), kw, (pack.candidate || {}).title || '', '최신 수치 조건'].join(' ').replace(/\s+/g, ' ').trim();
    var pGround = geminiRaw(
      '다음 주제로 글을 쓸 때 필요한 사실만 8줄 이내로 정리해라. 최신 수치·조건·일정·책 정보를 Google 검색으로 확인하고, 각 줄 끝에 출처 사이트 이름을 붙인다. 확인되지 않은 값은 쓰지 않는다.\n주제: ' + q,
      { tools: true, models: SEARCH_MODELS, maxTokens: 1400, temperature: 0.2 }
    ).then(function (r) { if (r && r.text && r.text.length > 60) parts.push('[Google 실시간 검색 근거]\n' + r.text.slice(0, 2200)); return true; })
      .catch(function () { return false; });
    return pGround.then(function () {
      var cat = (tpl && tpl.topics && tpl.topics[0]) ? (LIVE_CAT[tpl.topics[0]] || tpl.topics[0]) : 'economy';
      return liveSearch(cat, q.slice(0, 60), 'both').then(function (res) {
        if (!res) return 0;
        var list = (res.news || []).concat(res.blogs || []).concat(res.web || []).slice(0, 6);
        if (!list.length) return 0;
        var want = list.map(function (x) { return x.url; }).filter(Boolean).slice(0, 4);
        return ensureFullTexts(want, { limit: 4 }).then(function () { return list.length; });
      }, function () { return 0; });
    }).then(function (n) {
      /* 워커가 실제로 읽은 원문을 근거로 붙인다(짧은 요약만 있는 링크는 제목·요약만) */
      var src = pkSrc(pack).slice(0, FULL_ASK).concat((pack.web || []).slice(0, 4));
      var lines = [], got = 0;
      src.forEach(function (x) {
        if (!x || !x.url) return;
        var full = fullOf(x.url);
        if (full && full.length > 200) {
          got++;
          lines.push('· ' + (x.title || '') + ' — ' + full.replace(/\s*\n\s*/g, ' ').slice(0, 900));
        } else if (x.summary && x.summary.length > 40) {
          lines.push('· ' + (x.title || '') + ' — ' + String(x.summary).slice(0, 160));
        }
      });
      if (lines.length) parts.push('[원문에서 읽은 내용 ' + got + '건]\n' + lines.slice(0, 6).join('\n'));
      var brief = parts.join('\n\n').slice(0, 6000);
      state.searchBrief = { at: Date.now(), chars: brief.length, full: got, grounded: /Google 실시간 검색 근거/.test(brief) };
      return brief;
    });
  }

  /* ③ 에디터 패스 — 보고서 말투·날짜 메타·수집 자기 보고를 걷어낸다(내용·수치는 그대로). */
  function editorPrompt(title, body, tpl, brief) {
    return '너는 한국어 블로그 편집자다. 아래 초안의 사실·수치·출처 표기는 그대로 두고, 사람이 쓴 글처럼 다시 써라.\n' +
      '[걷어낼 것]\n' +
      '- "~확인되었습니다", "~로 판단됩니다", "~권고합니다", "~라고 볼 수 있습니다" 같은 보고서 말투\n' +
      '- "MM/DD 기준", "오늘 기준", "발표일·기준일" 같은 날짜 메타 문구' + (tpl && tpl.noDate ? '(이 글은 도서·기법 글이라 날짜 문구 자체를 쓰지 않는다)' : '') + '\n' +
      '- "뉴스 N건·블로그 M건", "핵심은 ~입니다", "최근 7일 자료 0건" 같은 수집 자기 보고\n' +
      '- [확인 필요] 남발 — 정말 모르는 값만 남기고, 일반 원칙을 설명하는 문장에서는 지운다\n' +
      '- "중요합니다", "다양한 측면", "결론적으로" 같은 상투어와 같은 문장 반복\n' +
      '[지킬 것]\n' +
      '- 결론을 먼저, 문단은 2~4문장, 소제목(##)은 유지하되 주제에 맞게 자연스럽게 다듬는다\n' +
      '- 말투는 담백한 구어체 하나로 통일(~입니다 또는 해요체)\n' +
      '- 분량은 초안의 80~115%, 문장은 25~45자 호흡\n' +
      '[출력] 본문 마크다운만. 제목·머리말·설명 없이.\n\n' +
      (brief ? '[참고한 근거 — 내용이 틀렸을 때만 고친다]\n' + brief.slice(0, 2500) + '\n\n' : '') +
      '[제목] ' + title + '\n[초안]\n' + body;
  }
  /* 기계 문구가 남아도 여기서 한 번 더 걷어낸다(모델이 못 지킨 경우의 안전망) */
  function editorClean(body, noDate) {
    var t = String(body || '');
    t = t.replace(/^#{1,3}\s*(?:결론부터|핵심부터)\s*[—\-–]?[^\n]*\n+/gm, '');
    t = t.replace(/[^\n.。]*\d{1,2}\s*\/\s*\d{1,2}\s*기준[^\n.。]*뉴스\s*\d+\s*건[^\n.。]*[.。]?/g, '');
    t = t.replace(/[^\n.。]*최근\s*7일[^\n.。]*자료가?\s*0건[^\n.。]*[.。]?/g, '');
    t = t.replace(/[^\n.。]*핵심은\s*\"[^\"]*\"입니다[.。]?/g, '');
    t = t.replace(/[^\n.。]*확인되었습니다[.。]?/g, '');
    if (noDate) t = dropDateColumns(t);
    return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  /* 표에서 '날짜 기준' 열을 통째로 뺀다 — 도서·기법 글의 "올해 12/09 기준" 열이 남지 않게 */
  function dropDateColumns(md) {
    var lines = String(md || '').split('\n'), out = [], block = [];
    function flush() {
      if (block.length < 2 || block[0].indexOf('|') < 0) { out = out.concat(block); block = []; return; }
      var head = block[0].replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (x) { return x.trim(); });
      var drop = {};
      head.forEach(function (h, i) { if (/(올해\s*)?\d{1,2}\s*\/\s*\d{1,2}\s*기준|기준일|오늘\s*날짜/.test(h)) drop[i] = 1; });
      if (!Object.keys(drop).length) { out = out.concat(block); block = []; return; }
      block.forEach(function (ln) {
        var cells = ln.replace(/^\|/, '').replace(/\|$/, '').split('|');
        out.push('|' + cells.filter(function (_c, i) { return !drop[i]; }).join('|') + '|');
      });
      block = [];
    }
    lines.forEach(function (ln) {
      if (ln.trim().charAt(0) === '|') { block.push(ln); return; }
      flush(); out.push(ln);
    });
    flush();
    return out.join('\n');
  }

  /* ② 집필 — 근거만으로 초안(평문 마크다운) → ③ 에디터 패스. 실패하면 기존 JSON 경로로 내려간다. */
  function deepDraftBlog(pack, tpl, keyword) {
    var kw = keyword || pkKw(pack);
    var brief = '';
    return researchBrief(pack, kw, tpl).catch(function () { return ''; }).then(function (b) {
      brief = b || '';
      var prompt = contentPrompt(pack, 'blog', kw, { plain: true, brief: brief });
      return geminiRaw(prompt, { models: WRITE_MODELS, maxTokens: 8192, temperature: 0.62, write: true });
    }).then(function (r) {
      var parsed = splitPlainDraft(r.text);
      if (!parsed.body || krLen(parsed.body) < 400) throw new Error('초안 본문이 짧습니다');
      var title = parsed.title || (state.topic && state.topic.title) || (pkKw(pack) + ' 정리');
      return geminiRaw(editorPrompt(title, parsed.body, tpl, brief), { models: WRITE_MODELS, maxTokens: 8192, temperature: 0.5, write: true })
        .then(function (ed) {
          var b2 = String(ed.text || '').trim();
          if (krLen(b2) < krLen(parsed.body) * 0.6) return parsed.body;   /* 리라이트가 많이 줄면 초안 유지 */
          return b2;
        }, function () { return parsed.body; })
        .then(function (body) {
          var clean = editorClean(body, !!(tpl && tpl.noDate));
          return {
            title: cleanTitle(title), body: clean, engine: 'gemini',
            brief: (state.searchBrief && state.searchBrief.full ? '원문 ' + state.searchBrief.full + '건' : '') + (state.searchBrief && state.searchBrief.grounded ? (state.searchBrief.full ? '·검색 근거' : '검색 근거') : ''),
            note: ''
          };
        });
    }).catch(function (e) {
      /* 평문 생성이 모두 막히면 기존 JSON 초안 → 그래도 안 되면 규칙 엔진 */
      return gemini(contentPrompt(pack, 'blog', kw), 'draft').then(function (j) {
        var v = (normalizeVariants(j).blog) || {};
        if (!v.body) throw new Error('빈 초안');
        return { title: v.title || '', body: editorClean(toCardBody({ variants: { blog: v }, generatedBy: 'gemini' }, 'blog'), !!(tpl && tpl.noDate)), engine: 'gemini', brief: '', note: '' };
      }).catch(function (e2) {
        var rb = ruleContent(pack, tpl).blog;
        return { title: rb.title, body: rb.body, engine: 'rule', brief: '', note: 'AI 실패(' + shortErr(e2) + ') — 실측 「' + tpl.label + '」 양식으로 대체했습니다.' };
      });
    });
  }
  /* 평문 초안 파싱 — ===TITLE=== / ===BODY=== 구분자, 없으면 첫 제목 줄을 제목으로 */
  function splitPlainDraft(txt) {
    var t = String(txt || '').replace(/\r/g, '').trim();
    var m = /===?\s*TITLE\s*===?([\s\S]*?)===?\s*BODY\s*===?([\s\S]*)$/i.exec(t);
    if (m) return { title: m[1].replace(/^[#\s]+/, '').replace(/\s+$/, '').trim(), body: m[2].trim() };
    var lines = t.split('\n');
    if (/^#{1,2}\s+/.test(lines[0] || '')) return { title: lines[0].replace(/^#+\s+/, '').trim(), body: lines.slice(1).join('\n').trim() };
    return { title: '', body: t };
  }

  function contentPrompt(pack, form, keyword, deep) {
    var tpl = tplCur(pack);
    var bg = form === 'blog' ? bloggerPick(tpl.key, pack) : null;
    var mode = { blog: '분야별 블로그 초안 (' + tpl.label + ')', shorts: '쇼츠 대본 6컷(자막+나레이션, 45~70초)', plan: '아이들(초등 8세·유아 6세) 학습 앱 미니게임 기획안 3개', sum: '핵심 요약 3줄(첫 줄에 기준일을 넣는다)' }[form];
    var noDate = !!(tpl && tpl.noDate);
    var modeSpec = form === 'blog'
      ? '1,600~2,400자, 소제목(##) 3개 이상(하나는 질문형), 첫 3줄 안에 결론+이유. "' + tpl.label + '" 흐름: ' + tpl.short +
        ' — 고정 칸 채우기가 목적이 아니다. 주제에 맞는 자연스러운 소제목을 지어라. ' +
        (noDate
          ? '도서·기법 글이다: 기준일·"MM/DD 기준"·"뉴스 N건·블로그 M건 집계" 같은 메타 문구를 쓰지 않고 표에 날짜 열을 만들지 않는다. '
          : '시점이 꼭 필요한 값만 한 번 밝히고 "MM/DD 기준"을 문장마다 붙이지 않는다. ') +
        '표는 자료에 비교할 숫자가 있을 때만 만들고, [확인 필요]는 정말 모르는 값에만 — 표·문단을 [확인 필요]로 도배하지 않는다. ' +
        '자료에 없는 수치·사건·업체명을 만들지 않는다.'
      : '요청한 형태 그대로.';
    var bgSpec = bg
      ? '🏆 인기 블로거 양식 ' + bg.no + '번 「' + bg.name + '」 — ' + bg.who + '\n' +
        '· 흐름(참고 — 주제에 맞게 자연스럽게, 소제목은 주제에 맞게 짓는다): ' + bg.structure.join(' → ') + '\n' +
        '· 문단 호흡: ' + bg.rhythm + '\n' +
        '· 필요할 때만 쓰는 기호·표기: ' + bg.symbols.join(' / ') + '\n' +
        '· 말투: ' + bg.voice + '\n' +
        '· 지킬 것: ' + bg.rules.join(' / ') + '\n'
      : '';
    /* 🧩 요청한 형태의 JSON 모양만 보낸다 — 4형태 빈 스켈레톤을 다 보내면 모델이 모든 키를
       채우느라 블로그 본문이 100~300자로 쪼그라들거나 비어 버린다(2026-12-07 실측). */
    var shape = form === 'blog'
      ? '{"blog":{"title":"","body":""}}'
      : form === 'shorts'
      ? '{"shorts":{"title":"","durationSec":0,"scenes":[{"t":"","sub":"","narr":""}]}}'
      : form === 'plan'
      ? '{"plan":{"title":"","body":"","games":[{"name":"","play":"","learn":"","level":"","howToAdd":""}]}}'
      : '{"sum":{"title":"","bullets":["","",""]}}';
    var briefBlock = (deep && deep.brief)
      ? '\n[실시간 검색·원문 근거 — 사실·수치의 근거로만 쓴다. 여기 없는 수치·사건은 만들지 않는다]\n' + String(deep.brief).slice(0, 5500) + '\n'
      : '';
    if (deep && deep.plain && form === 'blog') {
      return '너는 폭스 컴퍼니 미디어 기획팀 기자(폭스기자)다. 아래 자료와 실시간 근거만으로 ' + mode + '을 써라.\n' +
        '규칙: ① 모든 사실 뒤 [S1] 출처 번호 ② 자료·근거에 없는 수치·사건 금지 ③ 단정·매수권유 금지, 부드러운 권고형 ④ 초보자 눈높이·결론 먼저·이유 1줄 ⑤ 한국어, 과장 금지.\n' +
        '⑥ 메타 문구 금지: "뉴스 N건·블로그 M건", "핵심은 ~입니다", "최근 7일 자료 0건", "결론부터 — 「키워드」, MM/DD 기준으로 볼 것" 같은 수집 보고를 쓰지 않는다.\n' +
        '⑦ 인사말·자기소개 없이 첫 문장부터 결론으로 시작한다. 문단은 2~4문장.\n' +
        '⑧ 형식: ' + modeSpec + '\n' + bgSpec + briefBlock +
        manualBlock('content') +
        '\n주제: ' + (state.topic && state.topic.title ? state.topic.title : pack.candidate.title) + '\n키워드: ' + keyword + '\n\n[자료]\n' + srcBlock(pack.news.concat(pack.blogs || [])) +
        '\n\n[출력] 아래 형식 그대로 평문 마크다운. JSON 금지.\n===TITLE===\n(30자 이내 후킹 제목)\n===BODY===\n(마크다운 본문)';
    }
    return '너는 폭스 컴퍼니 미디어 기획팀 기자(폭스기자)다. 아래 실측 자료만 근거로 ' + mode + '을 써라.\n' +
      '규칙: ① 모든 사실 뒤 [S1] 출처 번호 ② 자료에 없는 수치·사건 금지 ③ 단정·매수권유 금지, 부드러운 권고형 ④ 초보자 눈높이·결론 먼저·이유 1줄 ⑤ 한국어, 과장 금지.\n' +
      '⑥ 메타 문구 금지: "뉴스 N건·블로그 M건을 모았습니다", "핵심은 ~입니다", "최근 7일 자료 0건", "결론부터 — 「키워드」, MM/DD 기준으로 볼 것" 같은 수집·집계 자기 보고를 본문에 쓰지 않는다. 독자에게 바로 쓸 내용으로 시작한다.\n' +
      '⑦ 인사말·자기소개("안녕하세요", "이번 포스팅에서는") 없이 첫 문장부터 결론·상황으로 시작한다. 문단은 2~4문장, 소제목마다 문단 2개 이상.\n' +
      '형식: ' + modeSpec + '\n' + bgSpec +
      briefBlock +
      manualBlock('content') +
      '\n주제: ' + (state.topic && state.topic.title ? state.topic.title : pack.candidate.title) + '\n키워드: ' + keyword + '\n\n[자료]\n' + srcBlock(pack.news.concat(pack.blogs)) +
      '\n\nJSON만 출력(아래 모양 그대로 · 다른 형태의 키는 넣지 않는다 · 빈칸 없이 끝까지 채운다): ' + shape;
  }

  /* 자료 블록 — 180자 요약 대신 읽어 둔 원문 본문(각 1,800자까지)을 넘긴다.
     앞 fullMax 건만 본문, 나머지는 요약 — 프롬프트가 너무 길어져 모델이 앞부분만 보는 것을 막는다. */
  function srcBlock(items, fullMax) {
    fullMax = fullMax == null ? 6 : fullMax;
    return (items || []).map(function (x, i) {
      var line = '[S' + (i + 1) + '] ' + (x.title || '') + ' / ' + (x.publisher || x.blogger || '') + ' / ' + (x.publishedDate || '') + ' / ' + (x.url || '');
      var full = (x && x.fullText) ? String(x.fullText) : fullOf(x && x.url);
      if (full && i < fullMax) return line + '\n   본문: ' + full.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').slice(0, FULL_ONE_MAX);
      return line + (x && x.summary ? '\n   요약: ' + String(x.summary).slice(0, 180) : '');
    }).join('\n');
  }

  /* 품질검증팀(검사관) — 브라우저 기계 검사 */
  function verifyLocal(body, pack, form, tpl) {
    var noDate = !!(tpl && tpl.noDate);
    var srcs = (pack.news || []).concat(pack.blogs || []);
    var srcText = srcs.map(function (x) { return (x.title || '') + ' ' + (x.summary || '') + ' ' + (x.fullText || fullOf(x.url) || ''); }).join(' ');
    var checks = [];
    var refs = body.match(/S(\d+)/g) || [];
    var okRef = form === 'blog' ? refs.length >= 3 : (refs.length >= 2 || srcs.length > 0);
    checks.push({ id: 'L01', label: '원문 출처 표기', ok: okRef,
      detail: refs.length ? '출처 표기 ' + refs.length + '회' : '카드에 출처 목록 ' + srcs.length + '건 첨부' });
    var hasDate = /\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}|\d+월\s*\d+일/.test(body);
    checks.push({ id: 'L02', label: noDate ? '날짜(해당 없음)' : '날짜 명시', ok: noDate || hasDate,
      detail: noDate ? '도서·기법 글은 기준일을 넣지 않습니다' : (hasDate ? '기준일 표기 있음' : '기준일이 없습니다') });
    var clean = body.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}/g, ' ')
      .replace(/\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{1,2}월\s*\d{1,2}일|\d{4}\.\d{1,2}\.\d{1,2}/g, ' ')
      .replace(/\d+\s*-\s*\d+\s*초/g, ' ').replace(/\(\s*\d+\s*초\s*\)/g, ' ')
      .replace(/S\d+/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/\b[a-z][a-z0-9_]*\d[a-z0-9_]*\b/g, ' ');
    var nums = (clean.match(/\d[\d,.]*/g) || []).filter(function (n) { return n.replace(/\D/g, '').length >= 2; });
    var unbacked = nums.filter(function (n) { return srcText.indexOf(n) < 0; });
    checks.push({ id: 'L03', label: '수치 원문 대조', ok: unbacked.length <= 2, detail: unbacked.length ? '자료에 없는 수치 ' + unbacked.slice(0, 4).join(', ') : '본문 수치가 자료 안에 있습니다' });
    var bad = ['무조건', '반드시 오른', '100%', '풀매수'].filter(function (w) {
      var i = body.indexOf(w);
      if (i < 0) return false;
      var a = Math.max(body.lastIndexOf('.', i), body.lastIndexOf('\n', i)) + 1;
      var b = body.indexOf('.', i + w.length);
      var sentence = body.slice(a, b > 0 ? b : body.length);
      var neg = ['없', '않', '금지', '말고', '마세요', '아니다'].some(function (k) { return sentence.indexOf(k) >= 0; });
      return !((w === '무조건' || w === '100%') && neg);
    });
    checks.push({ id: 'L04', label: '단정·권유 금지', ok: !bad.length, detail: bad.length ? '금지 표현: ' + bad.join(', ') : '단정 표현 없음' });
    var cuts = (body.match(/^- `[^`]+`/gm) || []).length;
    var games = (body.match(/^### 게임 /gm) || []).length;
    var okLen = form === 'shorts' ? cuts >= 5 : form === 'plan' ? games >= 3 : form === 'sum' ? body.length >= 120 : body.length >= 700;
    checks.push({ id: 'L05', label: '분량·형태', ok: okLen,
      detail: form === 'shorts' ? cuts + '컷' : form === 'plan' ? '게임 ' + games + '개' : body.length + '자' });
    checks.push({ id: 'L06', label: '7일 중복 금지', ok: true, detail: '중복 ' + ((pack.counts || {}).skipped || 0) + '건 제외' });
    var heads = (body.match(/^#{2,3}\s/gm) || []).length;
    var bullets = (body.match(/^- /gm) || []).length;
    checks.push({ id: 'L07', label: '초보자 눈높이', ok: form === 'blog' ? heads >= 2 : bullets >= 3,
      detail: form === 'blog' ? '소제목 ' + heads + '개' : '항목 ' + bullets + '개' });
    var failed = checks.filter(function (c) { return !c.ok; });
    return {
      status: failed.length ? 'warn' : 'pass', badge: failed.length ? '⚠️ 확인 필요' : '✅ 검수 통과',
      checks: checks, failed: failed.map(function (c) { return c.id; }),
      summary: (checks.length - failed.length) + '/' + checks.length + ' 통과' + (failed.length ? ' · 확인: ' + failed.map(function (c) { return c.id; }).join(', ') : ''),
      at: new Date().toISOString()
    };
  }

  /* ══════════════════════ 🔍 품질검증팀 100점 자가진단 ══════════════════════
     스튜디오 v2 자가진단(제목 후킹·첫 3줄 결론·소제목·표·금지어·분량)과
     매뉴얼 L01~L07을 한 장의 100점 표로 채점한다. 항목마다 어느 L규칙을 보는지 붙였다. */
  var DIAG_LINE = 85;   /* 85점 미만이거나 L규칙 위반이면 1회 자동 보완 */
  var DIAG_BASIS = [
    { id: 'T1', label: '제목 후킹력', max: 12, l: '', how: '30자 이하 4 · 숫자 3 · 질문·대비 3 · 키워드 앞배치 2' },
    { id: 'T2', label: '첫 3줄 결론·이유', max: 14, l: 'L07', how: '결론 6 + 이유 5 + 기준일 3 (첫 3줄 안)' },
    { id: 'T3', label: '소제목 구조', max: 13, l: 'L07', how: '소제목 3개↑ 6/2개 3 · 질문형 3 · 목록 3줄↑ 4' },
    { id: 'T4', label: '비교표·근거 수치', max: 15, l: 'L01·L03', how: '표 5 · 수치 원문 대조 5 · [S] 출처 3회↑ 5' },
    { id: 'T5', label: 'AI 투·금지어 배제', max: 14, l: 'L04', how: '금지어 0건 8 · 반복어 없음 3 · AI 상투어 없음 3' },
    { id: 'T6', label: '분량 적정성', max: 11, l: 'L05', how: '1,200~2,400자 만점 · 600자 미만 1점' },
    { id: 'T7', label: '기준일·키워드 배치', max: 10, l: 'L02', how: '기준일 6 · 첫 200자에 키워드 4' },
    { id: 'T8', label: '분야 양식 준수', max: 11, l: 'L06', how: '분야 양식 칸 8 · 7일 내 중복 인용 없음 3' }
  ];
  var AI_TONE = ['결론적으로', '다양한 측면', '주목할 만합니다', '라고 할 수 있습니다', '시사하는 바가 큽니다',
    '살펴보겠습니다', '알아보겠습니다', '라고 볼 수 있겠습니다', '매우 중요한 것은', '이처럼 '];
  var BAN_SOFT = [
    ['최고', '내 기준 1위'], ['최상', '상위권'], ['최강', '강한'], ['완벽', '빠짐없이'], ['유일', '거의 유일'],
    ['100%', '대부분'], ['무조건', '대체로'], ['절대', '쉽게'], ['대박', '큰 폭'], ['역대급', '이례적'], ['파격', '큰 폭'],
    ['전국 1위', '상위권'], ['특효', '도움'], ['만능', '두루 쓰는'], ['부작용 없음', '부작용은 확인되지 않음'],
    ['충격', '눈에 띄는'], ['경악', '놀라운'], ['소름', '인상적인'], ['결국 터졌다', '결국 드러났다'],
    ['수익 보장', '수익은 보장되지 않음'], ['원금 보장', '원금은 보장되지 않음']
  ];
  var RISK_STRONG = ['무조건', '반드시 오른', '100%', '풀매수', '수익 보장', '원금 보장', '리딩방'];
  function krLen(s) { return Array.from(String(s == null ? '' : s).replace(/\s/g, '')).length; }
  /* 이모지·장식만 걷어내고 대괄호 머리말([생생경제] 같은 언론사 표기)은 남긴다 */
  function cleanTitle(t) { return String(t == null ? '' : t).replace(/^[\u2000-\u2BFF\uD800-\uDFFF\s]+/, '').trim(); }
  function short(s, n) { s = String(s || ''); return Array.from(s).length > n ? Array.from(s).slice(0, n).join('') + '…' : s; }
  function pkKw(pack) { return String((pack && pack.keyword) || ((pack.candidate || {}).keyword) || ''); }
  function pkSrc(pack) { return ((pack || {}).news || []).concat((pack || {}).blogs || []); }
  function todayMMDD() { var d = new Date(); return (d.getMonth() + 1) + '/' + pad2(d.getDate()); }

  function diagPlain(body) {
    return String(body || '')
      .replace(/^>\s.*$/gm, ' ')
      .replace(/^\s*\|.*$/gm, ' ')
      .replace(/^#{1,6}\s+/gm, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/[*_>`#]/g, ' ')
      .replace(/\[S\d+\]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function diagHeads(body) {
    return (String(body || '').match(/^#{2,4}\s+.*$/gm) || []).map(function (s) { return s.replace(/^#{2,4}\s+/, '').trim(); });
  }
  function diagTables(body) { return (String(body || '').match(/^\s*\|[^\n]*\|[^\n]*$/gm) || []).length; }
  function diagBullets(body) { return (String(body || '').match(/^\s*([-*]|\d+[.)])\s+/gm) || []).length; }
  function diagFirst(body, n) {
    return String(body || '').split(/\n+/).map(function (x) { return x.trim(); })
      .filter(function (x) { return x && x.charAt(0) !== '>' && x.charAt(0) !== '|' && !/^#\s/.test(x); })
      .slice(0, n || 3);
  }
  function banHits(body) {
    var out = [];
    /* 출처 인용줄(원문 제목)은 작성자가 쓴 문장이 아니므로 금지어 검사에서 뺀다 */
    var text = String(body || '').split('\n').filter(function (ln) { return !/^\s*[-*]\s*\[S\d+\]/.test(ln) && !/^\s*↳/.test(ln); }).join('\n');
    RISK_STRONG.concat(BAN_SOFT.map(function (x) { return x[0]; })).forEach(function (w) {
      if (out.indexOf(w) >= 0) return;
      var i = text.indexOf(w);
      if (i < 0) return;
      var a = Math.max(text.lastIndexOf('.', i), text.lastIndexOf('\n', i)) + 1;
      var b = text.indexOf('.', i + w.length);
      var sent = text.slice(a, b > 0 ? b : text.length);
      var neg = ['없', '않', '금지', '말고', '마세요', '아니다', '보장되지'].some(function (k) { return sent.indexOf(k) >= 0; });
      if (!((w === '무조건' || w === '100%' || /보장/.test(w)) && neg)) out.push(w);
    });
    return out;
  }
  function repeatHits(plain) {
    var freq = {}, stop = { '그리고': 1, '하지만': 1, '그래서': 1, '때문에': 1, '합니다': 1, '있습니다': 1, '없습니다': 1, '정리': 1, '경우': 1, '정도': 1, '위해': 1, '대한': 1, '이번': 1, '오늘': 1, '기준': 1, '자료': 1 };
    String(plain).replace(/[^가-힣A-Za-z0-9]/g, ' ').split(/\s+/).forEach(function (w) {
      if (w.length >= 2 && !stop[w]) freq[w] = (freq[w] || 0) + 1;
    });
    var limit = Math.max(12, Math.round(krLen(plain) / 90));
    return Object.keys(freq).filter(function (w) { return freq[w] >= limit; });
  }
  function dateIn(s) { return /(\d{4}-\d{2}-\d{2}|\d{1,2}\s*\/\s*\d{1,2}|\d{4}년\s*\d{1,2}월|\d{1,2}월\s*\d{1,2}일)/.test(String(s || '')); }

  /* 100점 채점 — 항목마다 L규칙 연결 */
  function diagBlog(title, body, pack, tpl, bgOpt) {
    tpl = tpl || tplByKey(tplAuto(pack));
    var bg = (arguments.length >= 5) ? bgOpt : bloggerPick(tpl.key, pack);
    pack = pack || { news: [], blogs: [], counts: {} };
    var T = cleanTitle(title);
    var kw = pkKw(pack);
    var bodyS = String(body || '');
    var heads = diagHeads(bodyS), headsTxt = heads.join(' ');
    var first3 = diagFirst(bodyS, 3).join(' ');
    var plain = diagPlain(bodyS), len = krLen(plain);
    var tables = diagTables(bodyS), bullets = diagBullets(bodyS);
    var refs = (bodyS.match(/S\d+/g) || []).length;
    var srcText = pkSrc(pack).map(function (x) { return (x.title || '') + ' ' + (x.summary || ''); }).join(' ');
    var cleanNums = bodyS.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}/g, ' ')
      .replace(/\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{1,2}월\s*\d{1,2}일/g, ' ')
      .replace(/\d+\s*-\s*\d+\s*초/g, ' ').replace(/S\d+/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/\b[a-z][a-z0-9_]*\d[a-z0-9_]*\b/g, ' ');
    var numList = (cleanNums.match(/\d[\d,.]*/g) || []).filter(function (n) { return n.replace(/\D/g, '').length >= 2; });
    var unbacked = numList.filter(function (n) { return srcText.indexOf(n) < 0; });
    var lv = verifyLocal(bodyS, pack, 'blog', tpl);
    var lById = {};
    (lv.checks || []).forEach(function (c) { lById[c.id] = c; });
    var lOk = function (id) { return !!(lById[id] && lById[id].ok); };
    var items = [];
    var noDate = !!(tpl && tpl.noDate);   /* 도서·기법 글은 기준일을 요구하지 않는다(2026-12-10) */

    /* ① 제목 후킹력 (12) — 스튜디오 ② CTR */
    var tl = krLen(T), s1 = 0, n1 = [];
    if (tl > 0 && tl <= 30) s1 += 4; else if (tl > 0 && tl <= 34) s1 += 2;
    var hasNum = /\d/.test(T);
    var hasHook = /[?？]/.test(T) || /(까|나요|가요|죠)\s*$/.test(T) || /(vs\.?|VS|대신|반대로|차이|비교|아니라|왜|이유|방법|추천|가격|스펙|체크|정리|후기|장단점|달라질)/.test(T);
    if (hasNum) s1 += 3;
    if (hasHook) s1 += 3;
    var kwPos = kw ? T.indexOf(kw) : -1;
    if (kwPos >= 0 && kwPos <= 15) s1 += 2;
    n1.push('길이 ' + tl + '자' + (tl > 30 ? '(30자 초과)' : ''), hasNum ? '숫자 O' : '숫자 X', hasHook ? '질문·대비 O' : '질문·대비 X', (kwPos >= 0 && kwPos <= 15) ? '키워드 앞배치 O' : '키워드 앞배치 X');
    items.push({ id: 'T1', label: '제목 후킹력', max: 12, got: s1, note: n1.join(' · '), l: '' });

    /* ② 첫 3줄 결론·이유 (14) */
    var s2 = 0, n2 = [];
    if (/결론|핵심|요약|한 줄|정리하면|답은|먼저 말하면/.test(first3)) s2 += 6;
    if (/왜|이유|때문|배경|원인|근거/.test(first3)) s2 += 5;
    /* 도서·기법 글은 첫 3줄에 기준일이 아니라 책·자료 근거가 있으면 만점 */
    var firstBasis = noDate ? /책|저자|자료|원문|제목|기법/.test(first3) : dateIn(first3);
    if (firstBasis) s2 += 3;
    n2.push(/결론|핵심|요약|한 줄|정리하면|답은/.test(first3) ? '결론 O' : '결론 X', /왜|이유|때문|배경|원인|근거/.test(first3) ? '이유 O' : '이유 X', noDate ? (firstBasis ? '책·자료 근거 O' : '책·자료 근거 X') : (firstBasis ? '기준일 O' : '기준일 X'));
    items.push({ id: 'T2', label: '첫 3줄 결론·이유', max: 14, got: s2, note: n2.join(' · '), l: 'L07' });

    /* ③ 소제목 구조 (13) */
    var s3 = 0, n3 = [];
    s3 += heads.length >= 3 ? 6 : (heads.length === 2 ? 3 : (heads.length === 1 ? 1 : 0));
    var qHead = heads.some(function (h) { return /[?？]/.test(h) || /(까|나요|가요|죠|왜|어떻게|무엇|얼마|어디|언제)/.test(h); });
    if (qHead) s3 += 3;
    if (bullets >= 3) s3 += 4; else if (bullets >= 1) s3 += 2;
    n3.push('소제목 ' + heads.length + '개' + (qHead ? ' · 질문형 O' : ' · 질문형 X'), '목록 ' + bullets + '줄');
    items.push({ id: 'T3', label: '소제목 구조', max: 13, got: s3, note: n3.join(' · '), l: 'L07' });

    /* ④ 비교표·근거 수치 (15) — L01·L03 (표가 양식에 없는 분야는 근거 수치로 대신 센다) */
    var s4 = 0, n4 = [];
    var needTable = tpl.blocks.some(function (b) { return b.table; });
    if (needTable) s4 += (tables >= 1 ? 5 : 0);
    else s4 += (numList.length >= 2 || refs >= 3 ? 5 : 2);
    if (lOk('L03')) s4 += 5; else if (unbacked.length <= 4) s4 += 2;
    if (refs >= 3) s4 += 5; else if (refs >= 1) s4 += 3;
    n4.push(needTable ? ('표 ' + (tables ? 'O' : 'X')) : '표 생략 양식(근거 수치로 갈음)', '수치 ' + (unbacked.length ? '자료 밖 ' + unbacked.slice(0, 3).join(',') : '원문 대조 O'), '출처 [S] ' + refs + '회');
    items.push({ id: 'T4', label: '비교표·근거 수치', max: 15, got: s4, note: n4.join(' · '), l: 'L01·L03' });

    /* ⑤ AI 투·금지어 배제 (14) — L04 */
    var hits = banHits(bodyS), reps = repeatHits(diagPlain(String(bodyS).replace(/##\s*원문에서 확인한 것[\s\S]*$/, ' ')));
    var aiHits = AI_TONE.filter(function (w) { return bodyS.indexOf(w) >= 0; });
    var s5 = hits.length === 0 ? 8 : (hits.length === 1 ? 4 : 0);
    if (!reps.length) s5 += 3;
    s5 += aiHits.length === 0 ? 3 : (aiHits.length === 1 ? 1 : 0);
    var n5 = [];
    n5.push(hits.length ? '금지어: ' + hits.join(', ') : '금지어 0건', reps.length ? '반복어: ' + reps.slice(0, 3).join(', ') : '반복어 없음', aiHits.length ? 'AI 상투어: ' + aiHits.slice(0, 2).join(', ') : 'AI 상투어 없음');
    items.push({ id: 'T5', label: 'AI 투·금지어 배제', max: 14, got: s5, note: n5.join(' · '), l: 'L04' });

    /* ⑥ 분량 적정성 (11) — L05 */
    var s6;
    if (len >= 1200 && len <= 2400) s6 = 11; else if (len >= 1000 && len < 1200) s6 = 8; else if (len > 2400 && len <= 2800) s6 = 8;
    else if (len >= 800 && len < 1000) s6 = 5; else if (len >= 600 && len < 800) s6 = 3; else s6 = 1;
    items.push({ id: 'T6', label: '분량 적정성', max: 11, got: s6, note: len + '자 (목표 1,200~2,400자)', l: 'L05' });

    /* ⑦ 기준일·키워드 배치 (10) — L02 */
    var s7 = 0, n7 = [];
    var hasDate = dateIn(bodyS);
    var datePoint = noDate ? /책|저자|자료|원문/.test(plain) : hasDate;
    if (datePoint) s7 += 6;
    var kwFront = !!kw && plain.slice(0, 200).indexOf(kw) >= 0;
    if (kwFront) s7 += 4;
    n7.push(noDate ? (datePoint ? '책·자료 근거 O' : '책·자료 근거 X') : (datePoint ? '기준일 O' : '기준일 X'), kwFront ? '첫 200자에 키워드 O' : '첫 200자에 키워드 X');
    items.push({ id: 'T7', label: '기준일·키워드 배치', max: 10, got: s7, note: n7.join(' · '), l: 'L02' });

    /* ⑧ 분야 양식 준수 + 7일 중복 (11) — L06 */
    var matched = tpl.blocks.filter(function (b) {
      var hay = b.first ? (first3 + ' ' + headsTxt) : headsTxt;
      var ok = b.re.test(hay);
      if (ok && b.table && tables < 1) ok = false;
      return ok;
    });
    var tplRatio = tpl.blocks.length ? matched.length / tpl.blocks.length : 1;
    var bgc = bg ? bgCoverage(bodyS, bg) : null;
    /* 흐름은 참고 — 60% 이상 담겼으면 만점으로 본다(칸 채우기 강요로 감점하지 않는다) */
    var bgRatio = bgc ? (bgc.ratio >= 0.6 ? 1 : bgc.ratio) : 0;
    var s8 = bg ? Math.round((tplRatio * 0.5 + bgRatio * 0.5) * 8) : Math.round(tplRatio * 8);
    var dupCited = pkSrc(pack).filter(function (x) { return x.dup && plain.indexOf(String(x.title || '').slice(0, 16)) >= 0; }).length;
    if (!dupCited) s8 += 3;
    var missing = tpl.blocks.filter(function (b) { return matched.indexOf(b) < 0; }).map(function (b) { return b.label; });
    var bgNote = bg ? (' · 🏆 ' + bg.name + ' ' + bgc.hits.length + '/' + bg.structure.length + '단계' + (bgc.miss.length ? ' (빠짐: ' + bgc.miss.slice(0, 2).map(function (x) { return short(x, 16); }).join(', ') + ')' : '')) : '';
    items.push({ id: 'T8', label: '분야 양식 준수', max: 11, got: s8, note: tpl.label + ' — ' + (missing.length ? '빠진 칸: ' + missing.join(', ') : '칸 모두 있음') + bgNote + (dupCited ? ' · 7일 내 중복 인용' : ''), l: 'L06' });

    var total = items.reduce(function (a, x) { return a + x.got; }, 0);
    var lFails = (lv.checks || []).filter(function (c) { return !c.ok; });
    return {
      total: total, items: items, lFails: lFails.map(function (c) { return c.id; }),
      lChecks: lv.checks || [], len: len, kw: kw, tpl: tpl.key, tplLabel: tpl.label,
      bg: bg ? { group: bg.group, groupLabel: bg.groupLabel, no: bg.no, name: bg.name } : null,
      title: T, need: (total < DIAG_LINE || lFails.length > 0), at: new Date().toISOString()
    };
  }
  function diagIssues(d) {
    var out = [];
    (d.items || []).forEach(function (p) {
      if (p.got < p.max) out.push(p.label + ' ' + p.got + '/' + p.max + ' — ' + p.note);
    });
    (d.lFails || []).forEach(function (id) {
      var c = (d.lChecks || []).filter(function (x) { return x.id === id; })[0];
      if (c) out.push(id + ' ' + c.label + ' — ' + (c.detail || ''));
    });
    return out.slice(0, 12);
  }

  /* ── 규칙 기반 보완기 — 소제목·결론·금지어·표·출처를 보강한다 ── */
  function sanitizeDraft(body, fixes) {
    var t = String(body || '');
    /* 긴 활용형을 먼저 바꿔 «대체로적인» 같은 어색한 치환을 막는다 */
    var PAIRS = [
      ['무조건적인', '일률적인'], ['무조건적', '일률적'], ['무조건', '대체로'],
      ['완벽한', '빠짐없는'], ['완벽하게', '빠짐없이'], ['완벽', '빠짐없이'],
      ['최고의', '손꼽히는'], ['최고', '내 기준 1위'], ['최상의', '상위권의'], ['최상', '상위권'],
      ['절대적인', '강한'], ['절대적', '강한'], ['절대', '쉽게'],
      ['유일한', '거의 유일한'], ['유일', '거의 유일'], ['100%', '대부분'],
      ['대박', '큰 폭'], ['역대급', '이례적'], ['파격', '큰 폭'], ['전국 1위', '상위권'],
      ['특효', '도움'], ['만능', '두루 쓰는'], ['부작용 없음', '부작용은 확인되지 않음'],
      ['충격', '눈에 띄는'], ['경악', '놀라운'], ['소름', '인상적인'], ['결국 터졌다', '결국 드러났다'],
      ['수익 보장', '수익은 보장되지 않음'], ['원금 보장', '원금은 보장되지 않음']
    ];
    PAIRS.forEach(function (p) {
      if (t.indexOf(p[0]) >= 0) {
        var before = t;
        t = t.split(p[0]).join(p[1]);
        if (before !== t) fixes.push('금지어 「' + p[0] + '」 → 「' + p[1] + '」');
      }
    });
    [['결론적으로, ', ''], ['결론적으로 ', ''], ['살펴보겠습니다', '살펴봅니다'], ['알아보겠습니다', '확인합니다'],
      ['라고 할 수 있습니다', '입니다'], ['라고 볼 수 있겠습니다', '입니다'], ['시사하는 바가 큽니다', '영향이 큽니다'],
      ['주목할 만합니다', '눈여겨볼 만합니다'], ['다양한 측면에서 ', '여러 면에서 '], ['매우 중요한 것은 ', '중요한 것은 ']].forEach(function (p) {
        if (t.indexOf(p[0]) >= 0) { var b0 = t; t = t.split(p[0]).join(p[1]); if (b0 !== t) fixes.push('AI 상투어 「' + p[0].trim() + '」 정리'); }
      });
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return t;
  }
  /* 받침에 맞는 조사 — '투자 원칙를' 같은 어색한 문장을 줄인다 */
  function josa(w, withB, noB) {
    var s = String(w || ''); if (!s) return noB;
    var c = s.charCodeAt(s.length - 1);
    if (c < 0xAC00 || c > 0xD7A3) return noB;
    return ((c - 0xAC00) % 28) ? withB : noB;
  }
  function mdTable(rows) {
    if (!rows || rows.length < 2) return '';
    var out = ['| ' + rows[0].join(' | ') + ' |', '| ' + rows[0].map(function () { return '---'; }).join(' | ') + ' |'];
    rows.slice(1).forEach(function (r) { out.push('| ' + r.join(' | ') + ' |'); });
    return out.join('\n');
  }
  function blkCountTable(pack, tpl) {
    var c = pack.counts || {}, nums = (pack.numbers || []).slice(0, 4);
    var head = tpl.key === 'deal' ? ['상품', '가격', '핵심 스펙'] : (tpl.key === 'life' ? ['항목', '일정·비용', '기준'] : ['항목', '값', '기준']);
    var rows = [head];
    if (tpl.key === 'deal') {
      pkSrc(pack).slice(0, 3).forEach(function (x) { rows.push([short(x.title, 18), '확인 필요', x.publisher || x.blogger || '원문']); });
    } else if (tpl.key === 'life') {
      rows.push(['일정', '확인 필요', '원문 공지']);
      rows.push(['비용', '확인 필요', '원문 공지']);
      rows.push(['예약', '확인 필요', '원문 공지']);
    } else {
      rows.push(['뉴스', (pack.news || []).length + '건', '재수집']);
      rows.push(['블로그', (pack.blogs || []).length + '건', '재수집']);
      rows.push(['7일 중복 제외', (c.skipped || 0) + '건', '기록']);
    }
    nums.forEach(function (n) { rows.push([short(n.source || '원문', 14), String(n.value || ''), n.date || '']); });
    return mdTable(rows);
  }
  function blkSources(pack) {
    var src = pkSrc(pack).slice(0, 10);
    if (!src.length) return '';
    return '## 원문에서 확인한 것\n' + src.map(function (x, i) {
      var base = '- [S' + (i + 1) + '] ' + (x.title || '') + ' — ' + (x.publisher || x.blogger || '') + (x.publishedDate ? ' · ' + mmdd(x.publishedDate) : '');
      var sum = String(x.summary || '').replace(/\s+/g, ' ').trim();
      if (sum && sum.indexOf(String(x.title || '').slice(0, 12)) !== 0 && sum.length > 20) base += ' · 확인: ' + short(sum, 80);
      return base;
    }).join('\n');
  }
  /* 첫 3줄 도입 — '뉴스 N건·블로그 M건', 'MM/DD 기준' 같은 수집 보고가 아니라
     자료에서 확인된 내용으로 시작한다(2026-12-10 사용자 제보: 로봇 같은 문구가 글을 망친다). */
  function introPara(pack, tpl) {
    var kw = pkKw(pack), c = pack.candidate || {}, top = pkSrc(pack)[0] || {};
    var gist = short(String(top.summary || top.title || c.title || kw).replace(/\s+/g, ' ').trim(), 80);
    if (tpl && tpl.noDate) {
      return '「' + kw + '」에서 먼저 볼 것은 ' + gist + '입니다. [S1] 왜 이 기준이 중요한지, 내 계좌에 어떻게 적용할지 순서대로 정리합니다.';
    }
    return '핵심은 ' + gist + '입니다. [S1] 왜 지금 이 주제인지 — ' + (top.publisher || top.blogger || '원문') + '이 다룬 변화가 최근 자료에서 확인됐기 때문입니다. (' + todayMMDD() + ' 확인)';
  }
  function blkMake(kind, pack, tpl) {
    var kw = pkKw(pack), c = pack.candidate || {}, src = pkSrc(pack);
    var B = {
      conclusion: function () {
        var top = src[0] || {};
        var gist = short(String(top.summary || top.title || c.title || kw).replace(/\s+/g, ' ').trim(), 90);
        var src2 = (top.publisher || top.blogger || '원문');
        if (tpl && tpl.noDate) {
          return '## 이 글의 결론 — 「' + kw + '」에서 가져올 기준\n' + gist + ' [S1]\n' +
            '- 책·자료에 있는 기준만 옮기고, 자료에 없는 수치는 그 항목을 빼고 원칙으로 설명합니다.';
        }
        return '## 먼저 볼 결론 — 「' + kw + '」\n' + gist + ' [S1]\n' +
          '- 왜 지금인가: ' + src2 + '이 다룬 변화가 최근 자료에서 확인됐습니다. 숫자는 원문에 적힌 값만 옮깁니다.';
      },
      why: function () {
        return '## 왜? — 지금 이 주제인 이유\n' + src.slice(0, 3).map(function (x, i) {
          return '- ' + short(x.title || '', 70) + ' — ' + (x.publisher || x.blogger || '') + (x.publishedDate ? ' · ' + mmdd(x.publishedDate) : '') + ' [S' + (i + 1) + ']';
        }).join('\n');
      },
      table: function () { return '## 비교표로 보는 수치\n' + blkCountTable(pack, tpl); },
      apply: function () {
        return '## 계좌·생활 적용 3가지\n1) 통장·대출: 이번 주 금리·한도 공지를 한 번 확인하고 내 대출 금리와 비교해 적어 둡니다. [S1]\n' +
          '2) 생활비: 다음 달 고정지출(통신·보험·구독)을 3줄로 적어 줄일 항목을 하나 고릅니다.\n' +
          '3) 연금·청약: 공고의 기준일과 신청 기간을 캘린더에 넣어 마감을 놓치지 않습니다.';
      },
      book3: function () {
        return '## 책 핵심 3줄 요약\n' + src.slice(0, 3).map(function (x, i) {
          return (i + 1) + ') ' + short(x.title || '', 80) + (x.summary ? ' — ' + short(x.summary, 60) : '') + ' [S' + (i + 1) + ']';
        }).join('\n');
      },
      bookMine: function () {
        return '## 내 상황에 대입하면 왜 다를까?\n- 직장인·가계 입장에서 읽으면 "' + (c.title || kw) + '"가 지금 내 판단과 어떻게 연결되는지가 핵심입니다. [S1]\n- 이번 주 확인할 것: 원문에 나온 사례 중 내 계좌·생활과 겹치는 부분 한 가지.';
      },
      bookLine: function () {
        return '## 밑줄 문장·적용법\n- 원문 표현: "' + short((src[0] || {}).title || kw, 60) + '" [S1]\n- 적용법 1: 오늘 결정할 일 하나에 이 기준을 대 봅니다.\n- 적용법 2: 판단이 애매하면 하루 묵혀 두고 다시 봅니다.';
      },
      bookWho: function () {
        return '## 추천 대상\n- 이런 분께: ' + kw + josa(kw, '을', '를') + ' 처음 접하고 기본 순서를 잡고 싶은 분\n- 이런 분은: 단기 매매 신호만 원하는 분께는 맞지 않습니다.';
      },
      dealTable: function () { return '## 한눈에 비교표\n' + blkCountTable(pack, tpl); },
      dealPros: function () {
        return '## 실사용 관점 장단점 — 어디서 갈릴까?\n- 장점: 원문에서 확인된 조건(' + short((src[0] || {}).title || kw, 40) + ') 안에서 비교할 수 있습니다. [S1]\n- 아쉬운 점: 가격·재고는 시점에 따라 달라지므로 결제 전에 다시 확인해야 합니다.';
      },
      dealWho: function () {
        return '## 이런 분께 추천 / 비추천\n- 추천: ' + kw + josa(kw, '을', '를') + ' 이미 쓰고 있어 교체 시점인 분\n- 비추천: 추가 비용(배송·설치)까지 따져야 하는 분은 총액을 먼저 확인하세요.';
      },
      revuFirst: function () {
        return '## 첫인상·선정 이유\n- 선정 이유: 원문에서 "' + short((src[0] || {}).title || kw, 60) + '" 조건을 확인했습니다. [S1]\n- 첫인상: 사진·설명만으로 판단하지 않고 실제 사용 조건을 먼저 적었습니다.';
      },
      revuPoints: function () {
        return '## 핵심 포인트 3가지 — 뭐가 달랐나?\n1) 무엇에 쓰는지 한 줄로 정리했습니다. [S1]\n2) 좋았던 점: 원문에 나온 사용 조건에서 확인된 부분만 적었습니다. [S1]\n3) 다시 살지: 값과 사용 빈도를 함께 봤을 때 판단이 갈립니다.';
      },
      revuSorry: function () {
        return '## 솔직한 아쉬운 점·꿀팁\n- 아쉬운 점: 확인되지 않은 값은 [확인 필요]로 남겼습니다.\n- 꿀팁: 첫 사용 전에 설명서의 주의 문구를 한 번 읽어 두면 시행착오가 줄어듭니다.';
      },
      revuTotal: function () { return '## 한 줄 총평\n' + kw + josa(kw, '은', '는') + ' 조건을 확인하고 사면 만족도가 갈리는 편입니다 — 내 사용 목적과 맞는지 먼저 보세요.'; },
      lifeTable: function () { return '## 핵심 일정·비용 체크리스트\n' + blkCountTable(pack, tpl); },
      lifeRoute: function () {
        return '## 동선·준비물은 어떻게 챙길까?\n1) 오전에 출발하면 대기 시간을 줄일 수 있습니다.\n2) 준비물: 신분증·예약 내역·현금 소액·여분 마스크.\n3) 이동 전에 원문 공지의 운영 시간을 한 번 더 확인하세요. [S1]';
      },
      lifeCare: function () {
        return '## 주의할 점\n- 기간·대상·금액은 공고마다 다릅니다 — 신청 전 기준일을 확인하세요. [S1]\n- 현장 상황(날씨·휴무)에 따라 운영이 바뀔 수 있습니다.';
      },
      techChange: function () {
        return '## 핵심 변화 1줄\n"' + short((src[0] || {}).title || kw, 60) + '"가 눈에 띄는 변화입니다. [S1]';
      },
      techIdea: function () {
        return '## 아이·실생활에 어떻게 쓸까?\n- 초등: 오늘 배운 내용을 3문장으로 설명해 보게 합니다.\n- 유아: 같은 개념을 그림 카드로 짝지어 놀이로 바꿉니다.\n- 실생활: 반복 작업 하나를 이 도구로 바꿔 10분을 아껴 봅니다. [S1]';
      },
      techTip: function () {
        return '## 바로 써먹을 팁\n1) 오늘 한 번만 써 보고 걸린 시간을 적습니다.\n2) 잘 된 점 1개·아쉬운 점 1개를 메모합니다.\n3) 내일 같은 상황에서 그 메모를 먼저 봅니다.';
      }
    };
    return (B[kind] || function () { return ''; })();
  }

  function splitDraft(body) {
    var lines = String(body || '').replace(/^>\s.*$/gm, '').split(/\r?\n/);
    var lead = [], secs = [], cur = null;
    lines.forEach(function (ln) {
      var h = /^#{2,4}\s+(.*)$/.exec(ln.trim());
      if (h) { cur = { head: h[1], lines: [] }; secs.push(cur); return; }
      if (cur) cur.lines.push(ln); else if (!/^#\s+/.test(ln.trim())) lead.push(ln);
    });
    return {
      lead: lead.join('\n').trim(),
      secs: secs.map(function (s) { return { head: s.head, text: s.lines.join('\n').trim() }; })
    };
  }
  function fixTitle(tpl, T, kw, today) {
    if (krLen(T) <= 30 && /\d/.test(T) && (/[?？]/.test(T) || /(왜|비교|정리|추천|차이|체크|후기)/.test(T))) return T;
    var k = kw || short(T.replace(/[\[\]『』“”]/g, ''), 12) || '오늘의 주제';
    var cands = tpl.key === 'book' ? [k + ' 핵심 3줄 · 읽기 전 체크 3가지', '『' + k + '』 3줄 요약 — 내 상황에 맞을까?']
      : tpl.key === 'deal' ? [k + ' 비교표 · 살까 말까 3가지', k + ' 가격·스펙, 지금 살 때일까?']
      : tpl.key === 'revu' ? [k + ' 솔직 후기 — 좋은 점 3, 아쉬운 점 1', k + ' 써보고 남은 3가지']
      : tpl.key === 'life' ? [k + ' 준비물·비용 체크 3가지', k + ', 지금 가도 될까? 준비 3가지']
      : tpl.key === 'tech' ? [k + ' 핵심 변화 3가지 — 아이에게 어떻게 쓸까?', k + ' 바로 써먹는 팁 3가지']
      : [k + ', 왜 지금일까? 핵심 3가지', k + ' 3가지 — 초보자가 먼저 볼 것'];
    var pick = cands.filter(function (x) { return krLen(x) <= 30; })[0] || cands[0];
    return short(pick, 30);
  }
  function headFor(b, pack) {
    var kw = pkKw(pack), today = todayMMDD();
    var M = {
      conclusion: '먼저 볼 결론 — 「' + kw + '」', why: '왜? — 지금 이 주제인 이유',
      table: '비교표로 보는 수치', apply: '계좌·생활 적용 3가지',
      book3: '책 핵심 3줄 요약', bookMine: '내 상황에 대입하면 왜 다를까?', bookLine: '밑줄 문장·적용법', bookWho: '추천 대상',
      dealTable: '한눈에 비교표', dealPros: '실사용 관점 장단점 — 어디서 갈릴까?', dealWho: '이런 분께 추천 / 비추천',
      revuFirst: '첫인상·선정 이유', revuPoints: '핵심 포인트 3가지 — 뭐가 달랐나?', revuSorry: '솔직한 아쉬운 점·꿀팁', revuTotal: '한 줄 총평',
      lifeTable: '핵심 일정·비용 체크리스트', lifeRoute: '동선·준비물은 어떻게 챙길까?', lifeCare: '주의할 점',
      techChange: '핵심 변화 1줄', techIdea: '아이·실생활에 어떻게 쓸까?', techTip: '바로 써먹을 팁'
    };
    return M[b.make] || b.label;
  }
  function rebuildDraft(title, body, pack, tpl) {
    var fixes = [];
    var clean = sanitizeDraft(body, fixes);
    var sp = splitDraft(clean);
    var used = {}, out = [];
    tpl.blocks.forEach(function (b) {
      var found = null;
      for (var i = 0; i < sp.secs.length; i++) {
        if (used[i]) continue;
        var s = sp.secs[i];
        var hay = s.head;
        if (b.re.test(hay)) { found = { i: i, s: s }; break; }
      }
      if (found) {
        used[found.i] = 1;
        var txt = found.s.text;
        if (b.table && txt.indexOf('|') < 0 && diagTables(txt) < 1) {
          txt = (txt ? txt + '\n\n' : '') + blkCountTable(pack, tpl);
          fixes.push('「' + b.label + '」 표 보강');
        }
        var headOut = found.s.head;
        if (b.first) {
          var H = headFor(b, pack);
          if (H && headOut.indexOf(H) < 0) {
            headOut = H + (/[?？]\s*$/.test(headOut) ? ' — ' + headOut.replace(/[?？]+\s*$/, '') + '?' : '');
            fixes.push('「' + b.label + '」 소제목을 양식 이름으로 정리');
          }
        }
        out.push('## ' + headOut + '\n' + txt);
      } else {
        var mk = blkMake(b.make, pack, tpl);
        if (mk) { out.push(mk); fixes.push('「' + b.label + '」 칸 신설'); }
      }
    });
    var keep = [];
    sp.secs.forEach(function (s, i) {
      if (!used[i] && s.text && s.head) keep.push('## ' + s.head + '\n' + s.text);
    });
    if (sp.lead) out.splice(1, 0, sp.lead);
    var txtAll = out.concat(keep).join('\n\n');
    var f3 = diagFirst(txtAll, 3).join(' ');
    var noDate = !!(tpl && tpl.noDate);
    if (!/결론|핵심|요약|한 줄|정리하면|답은/.test(f3) || !/왜|이유|때문|배경|원인|근거/.test(f3) || (!noDate && !dateIn(f3))) {
      txtAll = introPara(pack, tpl) + '\n\n' + txtAll;
      fixes.push('첫 3줄에 결론·이유 보강');
    }
    /* 도서·기법 글은 기준일을 넣지 않는다 — 날짜가 뼈대가 아니라 책의 기준이 뼈대다 */
    if (!noDate && !dateIn(txtAll)) { txtAll += '\n\n> 기준일 ' + todayStr() + ' · 자료에 없는 수치는 쓰지 않았습니다.'; fixes.push('기준일 표기 추가'); }
    var refs = (txtAll.match(/S\d+/g) || []).length;
    if (refs < 3 || krLen(diagPlain(txtAll)) < 1200) {
      var blk = blkSources(pack);
      if (blk) { txtAll += '\n\n' + blk; fixes.push('출처 목록·분량 보강'); }
    }
    var baseT = cleanTitle(title);
    var newTitle = fixTitle(tpl, baseT, pkKw(pack), todayMMDD());
    if (newTitle !== baseT) fixes.push('제목 후킹 보강');
    return { title: newTitle, body: txtAll.trim(), fixes: fixes };
  }

  /* ── Gemini 보완 요청 — 감점 항목만 고치게 한다 ── */
  function repairPrompt(title, body, diag, pack, tpl) {
    var bg = (diag && diag.bg) || null;
    /* diag.bg 는 group·groupLabel·no·name 만 담은 요약이다 — 구성·기호·말투는 원본 프리셋에서 다시 가져온다.
       그대로 bg.structure.join 을 부르면 TypeError 로 검수 자체가 멈춘다(2026-12-07 실서버 재현). */
    if (bg && !bg.structure && bg.no != null) {
      var bgFull = bloggerByGroup(bg.group, bg.no);
      if (bgFull) bg = bgFull;
    }
    var bgSpec = bg && Array.isArray(bg.structure)
      ? '🏆 인기 블로거 양식 ' + bg.no + '번 「' + bg.name + '」 구성(이 순서 고정): ' + bg.structure.join(' → ') + '\n' +
        '문단 호흡: ' + (bg.rhythm || '') + ' · 기호: ' + (bg.symbols || []).join(' / ') + ' · 말투: ' + (bg.voice || '') + '\n' +
        '지킬 것: ' + (bg.rules || []).join(' / ') + '\n'
      : '';
    return '너는 폭스 컴퍼니 품질검증팀 편집자다. 아래 초안을 ' + tpl.label + ' 분야 양식으로 다시 써서 85점 이상으로 만들어라.\n' +
      '양식(순서 고정): ' + tpl.short + '\n' + bgSpec +
      '반드시: ① 첫 3줄 안에 결론+이유 ② 소제목(##) 3개 이상, 하나는 질문형 ③ 비교표 1개 ④ [S1] 같은 출처 3회 이상 ⑤ 기준일 표기 ⑥ 금지어(무조건·100%·완벽·최고·충격 등) 0건 ⑦ 1,200~2,400자\n' +
      '사실·수치는 초안과 [자료]에 있는 것만 쓴다. 없는 수치·사건을 만들지 말고, 확인되지 않은 값은 [확인 필요]로 적는다.\n' +
      '감점 항목: ' + diagIssues(diag).join(' / ') + '\n\n' +
      '[초안 제목] ' + title + '\n[초안]\n' + body + '\n\n[자료]\n' + srcBlock(pkSrc(pack).slice(0, 10)) +
      '\n\nJSON만 출력: {"title":"30자 이내 후킹 제목","body":"마크다운 본문"}';
  }
  function repairOnce(title, body, diag, pack, tpl, cb) {
    var local = function (by, err) {
      var rb = rebuildDraft(title, body, pack, tpl);
      cb(rb.title, rb.body, rb.fixes, by, err || '');
    };
    gemini(repairPrompt(title, body, diag, pack, tpl), 'repair').then(function (j) {
      var t2 = String((j && j.title) || '').trim();
      var b2 = String((j && j.body) || '').trim();
      if (!b2 || krLen(diagPlain(b2)) < Math.max(300, krLen(diagPlain(body)) * 0.5)) throw new Error('보완 본문이 짧습니다');
      cb(t2 || title, b2, ['AI가 감점 항목만 보완'], hasUserKey() ? 'Gemini' : '서버 AI', '');
    }).catch(function (e) { local('규칙', shortErr(e)); });
  }

  /* 초안 만들기 — 채점만 하고 고치지 않는다. 고치기는 [🔍 품질검증팀으로] 버튼에서. */
  function finalizeContent(o) {
    var pack = o.pack, tpl = o.tpl, form = o.form;
    var body = o.body || '';
    var verify = verifyLocal(body, pack, form, tpl);
    var score = null, deduct = [];
    if (form === 'blog' && o.draftBody) {
      var d0 = diagBlog(o.title, o.draftBody, pack, tpl);
      score = { before: d0.total, after: d0.total, items: d0.items, lFails: d0.lFails, tried: 0, stage: 'media', pass: !d0.need };
      deduct = diagIssues(d0);
      verify.score = d0.total; verify.scoreItems = d0.items;
    }
    state.runBusy = false; state.runMsg = '';
    state.lastRun.content = { form: form, cat: tpl.key };
    var bgNow = form === 'blog' ? bloggerPick(tpl.key, pack) : null;
    var sub = FORMS[form].label + ' · «' + pkKw(pack) + '»' +
      (form === 'blog' ? ' · ' + tpl.icon + ' ' + tpl.label : '') +
      (bgNow ? ' · 🏆 ' + bgNow.no + '번 ' + bgNow.name : '') +
      (o.badge ? ' · ' + o.badge : '') +
      (score ? ' · 🔍 ' + score.after + '점 · 감점 ' + deduct.length + '항목' : '');
    mkCard({
      dept: 'content',
      title: (o.prefix || '') + o.title,
      subtitle: sub,
      body: body,
      badge: o.badge, badgeTone: o.badgeTone,
      verify: verify,
      sources: o.sources,
      score: score, tplKey: tpl.key, bgGroup: bgNow ? bgNow.group : '', bgNo: bgNow ? bgNow.no : 0, stage: 'media', jobSent: false,
      raw: { title: o.title, body: o.draftBody || body, keyword: pkKw(pack) },
      note: o.note || ''
    });
    if (o.note) toast(o.note, 4200);
    else if (score) toast('✍️ 1차 초안 · 자가진단 ' + score.after + '점 — [🔍 품질검증팀으로 검수·수정 넘기기]를 누르면 2차 수정본이 나옵니다.', 4200);
  }

  /* ────────────────────────── 결재함 ────────────────────────── */
  function viewInbox() {
    var cur = sel('inbox', 'st', '대기');
    var tabs = ['대기', '보관', '발행완료', '폐기'];
    var list = state.cards.filter(function (c) { return c.status === cur; });
    var html = '<section class="panel instr"><div class="instr-head"><b>🗂 결재함</b><span class="hint">모든 카드에 [⭐ 보관] · [🗑 폐기] · [✍️ 스튜디오 v2로 보내기]</span></div>' +
      '<div class="seg">' + tabs.map(function (t) {
        var n = state.cards.filter(function (c) { return c.status === t; }).length;
        return '<button type="button" class="fchip" aria-pressed="' + (cur === t) + '" data-act="sel" data-dept="inbox" data-key="st" data-v="' + t + '">' + t + ' <span class="k">' + n + '</span></button>';
      }).join('') + '</div></section>';
    html += analyticsHtml() + errorsHtml();
    html += list.length ? '<div class="cards">' + list.map(function (c) { return cardHtml(c); }).join('') + '</div>'
      : '<div class="panel pad empty"><span class="big">🗂</span>' + cur + ' 상태의 카드가 없습니다.</div>';
    return html;
  }

  /* ────────────────────────── 매뉴얼 ────────────────────────── */
  function baseRules() { return ((state.data || {}).rules) || []; }
  function manualList(scope, dept) {
    var out = [];
    baseRules().forEach(function (r) {
      if (scope === 'company') out.push({ id: r.id, text: (state.manuals.overrides[r.id] || r.text), title: r.title, src: '기본', scope: 'company' });
    });
    if (scope === 'dept') {
      (state.manuals.company || []).forEach(function (r) { out.push(Object.assign({}, r, { src: r.src === 'retry' ? '🔁 다시' : '✏️ 직접', scope: 'company' })); });
      (state.manuals.dept[dept] || []).forEach(function (r) { out.push(Object.assign({}, r, { src: r.src === 'retry' ? '🔁 다시' : '✏️ 직접', scope: dept })); });
    } else {
      (state.manuals.company || []).forEach(function (r) { out.push(Object.assign({}, r, { src: r.src === 'retry' ? '🔁 다시' : '✏️ 직접', scope: 'company' })); });
    }
    return out;
  }

  /* 🧭 새 기능 사용법 — 2026-12-08 추가.
     규칙(L01~)과 달리 '어디를 눌러 무엇을 보는지'만 짧게 적는다. 화면을 가리지 않게 접어 두고 첫 항목만 펼친다. */
  var MGUIDE = [
    {
      icon: '🧠', tag: '금융분석팀', title: '4관점 찬반 토론 — 매수 논거 vs 반대 논거',
      where: '📈 금융분석팀 탭 → <b>🧠 찬반 토론</b> 칩',
      steps: [
        '입력창에 <b>종목명</b>(삼성전자) 또는 <b>6자리 코드</b>(005930)를 넣고 <b>🧠 찬반 토론 실행</b>을 누릅니다. 아래 <b>관심종목</b> 칩을 누르면 그 종목으로 바로 시작합니다.',
        '진행 4단계가 순서대로 켜집니다 — 실측 수집(시세·수급·52주·재무) → 재료 확인(뉴스·글로벌 이슈) → 4관점 토론 → 조건선 정리.',
        '결과는 <b>🟢 매수·긍정 논거</b> / <b>🔴 반대·리스크 논거</b> → <b>🗣 라운드 토론</b>(긍정·반대·판정) → <b>📏 진입 / 관망 / 무효화(손절)</b> 3줄 순서입니다. 논거마다 근거 수치가 붙고, 뉴스 원문은 아래 접이식 목록에서 엽니다.'
      ],
      notes: [
        '네 관점: ① 기업·공시·재료 ② 거시·글로벌·금리 ③ 수급·차트·거래대금 ④ 리스크·반대 논리.',
        '<b>숫자는 실측만</b> — fox-api에서 받은 값에 있는 수치만 쓰고, 없는 수치·공시·목표가는 AI가 지어내지 못하게 막았습니다(모르면 "확인 필요").',
        'AI가 막히면 제목 옆 <b>규칙엔진(실측)</b> 배지로 같은 형식의 정리가 나옵니다. 이때 조건선은 실측 숫자와 전일 종가로만 계산된 것이니 대금 지속 여부를 직접 확인하세요.',
        '리서치 정리이며 매수·매도 권유가 아닙니다.'
      ]
    },
    {
      icon: '🌍', tag: '금융분석팀', title: '글로벌 레이더 & 국내 테마 심층 분석',
      where: '📈 금융분석팀 탭 → <b>🌍 글로벌 레이더</b> 칩',
      steps: [
        '맨 위 <b>제목·출처·시각</b>은 무료 공개 RSS 5곳(BBC World·Business, OilPrice, 연합뉴스 국제·경제)에서 읽은 실측입니다. 오른쪽 작은 태그(반도체·정유·해운 등)는 표제어 키워드 규칙으로 붙인 <b>예상(가설)</b>입니다.',
        '자동으로 15분마다 다시 읽고, <b>🔄 새로 읽기</b>는 캐시를 무시하고 지금 바로 읽습니다. 못 읽으면 옛 헤드라인으로 채우지 않고 비워 두며, 아래 <b>소스 n/5 정상</b>으로 어디가 막혔는지 봅니다.',
        '<b>🧠 국내 테마 심층 분석</b>을 누르면 이슈마다 <b>수혜 예상 · 피해 예상 · 국내 테마 · 상승/하락 시나리오</b>와 <b>장전 브리핑 초안</b>을 만듭니다.',
        '<b>📥 결재함에 초안 올리기</b> → 🗂 결재함 <b>대기</b>에 카드로 쌓입니다. 그 카드의 <b>✍️ 스튜디오 v2로 보내기</b>를 누르면 브리핑·블로그 초안으로 이어집니다.'
      ],
      notes: [
        '<b>예상(가설)</b> = 헤드라인에 붙인 섹터 태그와 AI 시나리오. <b>팩트</b> = 장중 실제 거래대금·체결. 07:05 장전·20:05 마감 브리핑에서는 이 두 칸을 나눠 씁니다.',
        '헤드라인에 없는 종목명·수치는 쓰지 않고 "확인 필요"로 둡니다 — 예상이 실측처럼 보이지 않게 하려는 규칙입니다.'
      ]
    },
    {
      icon: '🧪', tag: '인재개발팀', title: '이차전지 검색 — 코드명 매칭 · 논문/웹 폴백',
      where: '🧪 인재개발팀 탭 → 검색창 <b>🔍 찾기</b> · <b>🤖 AI 종합 답변</b>',
      steps: [
        '질문을 넣고 <b>🔍 찾기</b> — 교과서 7권(마스터 v5.1 포함)과 실무 대백과 61항목을 브라우저에서 바로 찾아 관련도 순으로 보여 줍니다(0.1초, 서버 대기 없음).',
        '<b>영숫자 코드명</b>(bm720h·ncm89·lb126 등)을 넣으면 그 코드가 실제로 들어 있는 항목만 남깁니다 — 코드와 무관한 교과서를 끌어와 엉뚱하게 답하던 오매칭을 막는 규칙입니다.',
        '교과서에 없으면 <b>논문(arXiv·Semantic Scholar)</b> → <b>일반 웹(네이버 웹문서)</b> 순서로 폴백합니다. 논문은 초록·PDF 링크, 웹은 제목 링크로 원문을 확인하세요.',
        '<b>🤖 AI 종합 답변</b>은 위 발췌만 근거로 답하고 문장마다 <b>[교과서1]·[논문1]·[웹1]</b> 번호를 붙입니다. 발췌에 없는 제품명이면 "교재·발췌에 없음"을 먼저 밝히고 일반 지식으로만 보완합니다.'
      ],
      notes: [
        '잘 잡히는 검색어: 영어 약어(ORI·SEI·dQ/dV)와 영문 키워드(silicon anode swelling). 결과가 없으면 짧은 키워드로 다시 시도하세요.'
      ]
    },
    {
      icon: '💎', tag: '트렌드 조사팀', title: '빈집 키워드 vs 지금 터진 검색어',
      where: '🔎 트렌드 조사팀 탭 → 카테고리 칩 <b>🔥 실시간 핫이슈</b> · <b>💎 검색유입 돈되는 키워드</b>',
      steps: [
        '<b>🔥 실시간 핫이슈 = 지금 터진 것</b> — 네이버 뉴스·블로그 실측에서 오늘 가장 겹치는 화제 Top 10(+ 블로그 확산 표시). 8개 분야 필터와 키워드를 걸 수 있습니다.',
        '<b>💎 검색유입 돈되는 키워드 = 빈집</b> — <b>수요 ÷ 경합</b>으로 매깁니다. 수요는 네이버 데이터랩 상대지수(«금리»=100, 최근 13주), 경합은 하루 발행 수 + 전체 결과 2만 건당 1. 검색은 있는데 새 글이 없는 자리를 지수 순으로 보여 줍니다.',
        '결과 10개에서 <b>3~5개를 체크</b> → <b>🔬 선택한 항목으로 심층분석</b> → 심층 분석팀에서 초안·검수로 이어집니다.'
      ],
      notes: [
        '오늘 바로 쓸 화제는 🔥, 한 달 꾸준히 먹힐 글감은 💎입니다. 빈집 지수는 추정 검색량·경쟁률을 쓰지 않고 실제로 잰 값(데이터랩·블로그 발행 밀도·전체 결과 수)만 씁니다.'
      ]
    }
  ];
  function manualGuideHtml() {
    return '<section class="panel instr"><div class="instr-head"><b>🧭 새 기능 사용법</b><span class="hint">어디를 눌러 무엇을 보는지 — 필요한 항목만 펼쳐 보세요</span></div>' +
      '<div class="mguide">' + MGUIDE.map(function (g, i) {
        return '<details' + (i === 0 ? ' open' : '') + '><summary><span aria-hidden="true">' + g.icon + '</span><span class="mt">' + g.title + '</span>' +
          '<span class="tag">' + g.tag + '</span></summary>' +
          '<div class="mwhere">📍 ' + g.where + '</div>' +
          '<div class="mstep"><ol>' + g.steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol></div>' +
          (g.notes && g.notes.length ? '<div class="mnote">' + g.notes.map(function (n) { return '<div>' + n + '</div>'; }).join('') + '</div>' : '') +
          '</details>';
      }).join('') + '</div></section>';
  }

  function viewManual() {
    var scope = sel('manual', 'scope', 'company');
    var dept = sel('manual', 'dept', 'content');
    var list = manualList(scope, dept);
    var html = manualGuideHtml() +
      '<section class="panel instr" style="margin-top:10px"><div class="instr-head"><b>📒 업무 매뉴얼</b><span class="hint">초안 프롬프트와 품질검증팀 검사에 함께 쓰입니다</span></div>' +
      '<div class="irow"><span class="lab">범위</span><div class="chips">' +
      '<button type="button" class="fchip" aria-pressed="' + (scope === 'company') + '" data-act="sel" data-dept="manual" data-key="scope" data-v="company">전사 공통</button>' +
      '<button type="button" class="fchip" aria-pressed="' + (scope === 'dept') + '" data-act="sel" data-dept="manual" data-key="scope" data-v="dept">부서</button>' +
      '</div></div>' +
      (scope === 'dept' ? '<div class="irow"><span class="lab">부서</span><div class="chips">' +
        ['secretary', 'economy', 'tech', 'research', 'deep', 'content'].map(function (k) {
          return '<button type="button" class="fchip" aria-pressed="' + (dept === k) + '" data-act="sel" data-dept="manual" data-key="dept" data-v="' + k + '">' + DEPT_BY[k].icon + ' ' + DEPT_BY[k].name + '</button>';
        }).join('') + '</div></div>' : '') +
      '</section>';
    html += '<div class="cards" style="margin-top:10px">' + list.map(function (r) {
      return '<div class="mrule"><div class="id">' + esc(r.id) + '</div><div class="tx">' +
        (r.title ? '<b>' + esc(r.title) + '</b> · ' : '') + esc(r.text) +
        '<div class="src">출처: ' + esc(r.src) + (r.scope && r.scope !== 'company' ? ' · ' + esc(deptName(r.scope)) : '') + '</div></div>' +
        '<div class="row" style="gap:4px"><button type="button" class="btn sm" data-act="mEdit" data-id="' + esc(r.id) + '" data-scope="' + esc(r.scope) + '" data-dept="' + esc(dept) + '">✏️ 고치기</button>' +
        (r.src === '기본' ? '' : '<button type="button" class="btn sm bad" data-act="mDel" data-id="' + esc(r.id) + '" data-scope="' + esc(r.scope) + '" data-dept="' + esc(dept) + '">🗑 빼기</button>') +
        '</div></div>';
    }).join('') + '</div>';
    html += '<div class="row" style="margin-top:12px"><button type="button" class="btn" data-act="mAdd" data-scope="' + esc(scope) + '" data-dept="' + esc(dept) + '">➕ 규칙 추가</button>' +
      '<button type="button" class="btn bad" data-act="mReset">🧹 직접 추가·다시 규칙 전체 초기화</button>' +
      '<span class="small muted">기본 규칙(L01~L07)은 품질검증팀 검사와 1:1로 연결됩니다.</span></div>';
    return html;
  }

  function manualBlock(dept) {
    var lines = manualList('dept', dept).filter(function (r) {
      return state.manuals.disabled.indexOf(r.id) < 0;
    }).map(function (r) { return '- ' + r.id + ' ' + r.text; });
    return lines.length ? ('\n[매뉴얼 — 반드시 지킬 것]\n' + lines.join('\n') + '\n') : '';
  }

  /* ────────────────────────── 모달 · 설정 ────────────────────────── */
  function openModal(html) {
    var m = $('#modal'); $('#sheet').innerHTML = html; m.hidden = false;
    var f = $('#sheet [data-autofocus]'); if (f) setTimeout(function () { f.focus(); }, 30);
  }
  function closeModal() { $('#modal').hidden = true; }

  function openSettings() {
    var hasKey = hasUserKey();
    openModal('<h2 id="sheetTitle">⚙️ 설정</h2>' +
      '<div class="field"><span class="lab">Gemini API 키 (선택 — 이 브라우저에만 저장)</span>' +
      '<input type="password" id="keyInput" placeholder="' + (hasKey ? '저장되어 있습니다 — 바꾸려면 새 키를 붙여넣으세요' : '비우면 🦊 서버 AI · AIza… (선택)') + '" autocomplete="off" data-autofocus />' +
      '<div class="hint">localStorage <code>nr.gemini_key</code> 에만 저장하고, 화면·로그에 다시 표시하지 않습니다. 저장하면 브라우저가 generativelanguage.googleapis.com 을 직접 호출하고, 비우면 fox-api 서버 AI가 기본으로 쓰입니다(개인 키가 우선).</div></div>' +
      '<div class="field"><span class="lab">모델 (개인 키 사용 시)</span><select id="modelSel">' +
      ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.1-flash-lite'].map(function (m) {
        return '<option value="' + m + '"' + (state.model === m ? ' selected' : '') + '>' + m + '</option>';
      }).join('') + '</select><div class="hint">서버 AI는 모델을 서버가 정하고 한도·혼잡 시 자동으로 다음 모델로 넘어갑니다.</div></div>' +
      '<div class="banner ok">' + (hasKey ? '🔑 개인 키가 저장되어 있습니다 — 개인 키가 우선 적용됩니다' : '🦊 서버 AI 기본 연결 중 (개인 키를 넣으면 개인 키가 우선 적용됩니다)') + '</div>' +
      '<div class="modal-foot">' +
      (hasKey ? '<button type="button" class="btn bad" data-act="keyDel">키 삭제</button><button type="button" class="btn" data-act="keyTest">연결 확인</button>' : '<button type="button" class="btn" data-act="keyTest">🦊 서버 AI 연결 확인</button>') +
      '<button type="button" class="btn" data-act="refresh">🔄 자료 새로고침</button>' +
      '<button type="button" class="btn primary" data-act="keySave">저장</button></div>' +
      '<div class="small muted" style="margin-top:10px">개인 일정·할 일은 공개 JSON에 저장하지 않습니다. 인사팀 카드는 열 때마다 Supabase에서 직접 읽습니다.</div>');
  }

  function shortErr(e) {
    var s = String((e && e.message) || e || '');
    if (isLocBlocked(s)) return '일시적 Google 리전 차단 — 잠시 후 다시 눌러 주세요';
    if (/429/.test(s)) return '한도 초과(429)';
    if (/401|403/.test(s)) return '키 확인 필요(' + s.replace(/\D/g, '').slice(0, 3) + ')';
    if (/no-key/.test(s)) return '키 없음';
    return s.slice(0, 60);
  }

  /* 🦊 AI 연결 — 1순위 개인 키(브라우저 직접) · 2순위 fox-api 서버 AI · 3순위 호출부의 규칙/실측 폴백 */
  function hasUserKey() { return !!localStorage.getItem(LS.key); }
  function aiModeName() { return hasUserKey() ? 'Gemini(개인 키)' : '🦊 서버 AI'; }

  /* 일시적인 Google 리전 차단 — 같은 요청을 1초 뒤 다시 보내면 통하는 경우가 많다 */
  function isLocBlocked(e) {
    var s = String((e && e.message) || e || '');
    return /user location is not supported|location is not supported for the api use/i.test(s);
  }
  function srvAIFetch(prompt, op) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 70000);
    return fetch(SRV_AI, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'newsroom', op: op || 'draft', prompt: String(prompt) }),
      signal: ctrl && ctrl.signal
    }).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok || !j || j.ok === false) {
          var msg = (j && (j.reason === 'quota_exceeded' ? 'HTTP 429 서버 AI 한도' : (j.message || j.reason))) || ('HTTP ' + r.status);
          throw new Error(msg);
        }
        return j;
      });
    }, function (e) {
      clearTimeout(timer);
      throw new Error(e && e.name === 'AbortError' ? '서버 AI 응답 시간 초과' : '서버 AI 연결 실패');
    });
  }
  /* 모바일 화면 전환·순간 끊김으로 fetch 자체가 실패한 경우 — 같은 요청을 한 번 더 보내면 대개 통한다 */
  function isTransientNet(e) {
    var s = String((e && e.message) || e || '');
    return /서버 AI 연결 실패|Failed to fetch|NetworkError|Load failed|network error|ERR_NETWORK|ERR_INTERNET|offline/i.test(s) || /HTTP 5\d\d/.test(s);
  }
  function srvAI(prompt, op, _try) {
    _try = _try || 0;
    /* 리전 차단·일시 연결 끊김은 1회만 자동 재시도 — 성공하면 failAdd 에 아무것도 남기지 않는다 */
    return srvAIFetch(prompt, op).catch(function (e) {
      if (_try < 1 && isLocBlocked(e)) {
        toast('Google 리전이 잠깐 막혔습니다 — 1초 뒤 자동으로 다시 시도합니다.', 2600);
        return new Promise(function (res) { setTimeout(res, 1200); }).then(function () { return srvAI(prompt, op, _try + 1); });
      }
      if (_try < 1 && isTransientNet(e)) {
        toast('서버 AI 연결이 잠깐 끊겼습니다 — 1.2초 뒤 자동으로 다시 시도합니다.', 2600);
        return new Promise(function (res) { setTimeout(res, 1200); }).then(function () { return srvAI(prompt, op, _try + 1); });
      }
      failAdd(e);
      throw e;
    });
  }

  /* 🧩 JSON 앞뒤에 설명이 붙거나 코드펜스가 남아도 객체만 뽑아낸다 — 긴 초안이 잘려 '형식 오류'로
     통째로 버려지던 문제를 막는다(2026-12-10, 토큰 한도도 4096 → 8192). */
  function extractJson(txt) {
    var s0 = String(txt == null ? '' : txt).replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(s0); } catch (e0) {}
    var a = s0.search(/[\[{]/), b = Math.max(s0.lastIndexOf('}'), s0.lastIndexOf(']'));
    if (a >= 0 && b > a) { try { return JSON.parse(s0.slice(a, b + 1)); } catch (e1) {} }
    return null;
  }
  function parseAIJson(j) {
    var data = (j && j.data) || null;
    if (data) return data;
    var txt = String((j && j.text) || '').replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(txt); } catch (e) { return null; }
  }

  function gemini(prompt, op, _try) {
    _try = _try || 0;
    var key = localStorage.getItem(LS.key);
    if (!key) {
      return srvAI(prompt, op || 'draft').then(function (j) {
        var data = parseAIJson(j);
        if (!data || typeof data !== 'object') {
          /* 🧩 응답이 JSON 객체 하나로 읽히지 않으면 1초 뒤 한 번만 다시 묻는다 — 이 한 번으로
             '서버 AI 응답 형식 오류'로 초안을 잃는 경우를 거의 덮는다. */
          if (_try < 1) {
            toast('서버 AI 응답 형식이 어긋났습니다 — 1초 뒤 자동으로 한 번 더 시도합니다.', 2600);
            return retryAI(prompt, op, _try);
          }
          throw new Error('서버 AI 응답 형식 오류');
        }
        state.aiLast = { engine: 'server', model: (j && j.model) || '' };
        return data;
      });
    }
    var model = state.model || 'gemini-3.5-flash';
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    return fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.45, topP: 0.9, maxOutputTokens: 8192, responseMimeType: 'application/json' }
      })
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 120)); });
      return r.json();
    }).then(function (j) {
      var txt = ((j.candidates || [])[0] || {}).content;
      txt = txt && txt.parts ? txt.parts.map(function (p) { return p.text || ''; }).join('') : '';
      txt = String(txt).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      state.aiLast = { engine: 'key', model: model };
      var parsed = extractJson(txt);
      if (!parsed || typeof parsed !== 'object') {
        if (_try < 1) {
          toast('AI 응답 형식이 어긋났습니다 — 1초 뒤 자동으로 한 번 더 시도합니다.', 2600);
          return retryAI(prompt, op, _try);
        }
        throw new Error('AI 응답 형식 오류');
      }
      return parsed;
    }).catch(function (e) { failAdd(e); throw e; });
  }

  /* 🧩 형식이 어긋난 응답 1회 재시도 — 1초 뒤 같은 요청을 다시 보낸다(재시도 안에서 또 재시도하지 않는다) */
  function retryAI(prompt, op, _try) {
    return new Promise(function (res) { setTimeout(res, 1000); }).then(function () { return gemini(prompt, op, _try + 1); });
  }

  /* 사주비서·대화처럼 JSON이 아닌 평문 응답 */
  function geminiText(prompt, op) {
    var key = localStorage.getItem(LS.key);
    if (!key) {
      return srvAI(prompt, op || 'mind').then(function (j) {
        var out = String((j && j.text) || '').trim();
        if (!out) throw new Error('empty-response');
        state.aiLast = { engine: 'server', model: (j && j.model) || '' };
        return out;
      });
    }
    var model = state.model || 'gemini-3.5-flash';
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    return fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.6, topP: 0.9, maxOutputTokens: 1000 }
      })
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 120)); });
      return r.json();
    }).then(function (j) {
      var c = (j.candidates || [])[0] || {};
      var parts = (c.content && c.content.parts) || [];
      var out = parts.map(function (p) { return p.text || ''; }).join('').trim();
      if (!out) throw new Error('empty-response');
      state.aiLast = { engine: 'key', model: model };
      return out;
    }).catch(function (e) { failAdd(e); throw e; });
  }

  /* ────────────────────────── 실행 디스패치 ────────────────────────── */
  function rerun(dept) {
    var last = state.lastRun[dept];
    if (!last) { toast('다시 실행할 지시가 없습니다 — 먼저 [▶ 실행]을 눌러 주세요.'); return; }
    if (dept === 'secretary') return runSecretary(last.cat);
    if (dept === 'economy') return runEconomy(last.cat, last.form);
    if (dept === 'tech') return runTech(last.cat, last.form);
    if (dept === 'research') return runResearch(last.cat, last.days);
    if (dept === 'content') return runContent(last.form);
    toast('이 부서는 다시 실행할 지시가 없습니다.');
  }

  function doRun(dept) {
    var lab = actLabel(dept);
    state.curDept = dept;
    if (lab) actSet(dept, lab);
    var go = function () {
      if (dept === 'secretary') runSecretary(sel('secretary', 'cat', 'work'));
      else if (dept === 'economy') runEconomy(sel('economy', 'cat', 'all'), sel('economy', 'form', 'sum'));
      else if (dept === 'tech') runTech(sel('tech', 'cat', 'trend'), sel('tech', 'form', 'sum'));
      else if (dept === 'research') runResearch(sel('research', 'cat', 't:economy'), sel('research', 'days', '3'));
      else if (dept === 'content') runContent(sel('content', 'form', 'blog'));
      if (lab) setTimeout(function () { if (state.activity[dept]) actDone(dept); }, 14000);
    };
    if (lab) setTimeout(go, 320); else go();
  }

  /* ────────────────────────── 스튜디오 v2 전송 ────────────────────────── */
  /* 📊 거시경제·금리·정책 — 금리·연준(FOMC)·환율·물가·국채·관세 글은 생활금융(econ)으로 굳히지 않는다.
     스튜디오가 이 힌트를 읽어 📊 거시·금리 최적화 양식으로 자동 매칭한다(2026-12-07). */
  var MACRO_RE = /(연준|FOMC|금통위|기준금리|한국은행|한은|통화정책|국채|채권|CPI|소비자물가|생산자물가|인플레이션|인플레|관세|환율|물가|금리|파월|양적완화|양적긴축|경기침체|연착륙|고용지표|실업률|GDP|무역수지|달러인덱스)/i;
  function macroHint(text){ return MACRO_RE.test(String(text || '')); }
  function cardText(card) {
    return [card.title, card.subtitle, (card.body || '').slice(0, 400), JSON.stringify(card.params || {})].join(' ');
  }
  function catFor(card) {
    var s = cardText(card);
    if (/체험단|리뷰|후기/.test(s)) return 'revu';
    if (/쇼핑|핫템|상품|가격/.test(s)) return 'shopping';
    if (/도서|책|베스트셀러|서평/.test(s)) return 'book';
    /* 연준·금통위·국채·CPI·환율 같은 거시 낱말이 있으면 증시·경제 카드보다 먼저 거시로 보낸다 */
    if (/(연준|FOMC|금통위|기준금리|한국은행|한은|통화정책|국채|채권|CPI|소비자물가|생산자물가|인플레이션|관세|환율)/i.test(s)) return 'macro';
    if (/증시|코스피|코스닥|수급|주도테마|시황|주식/.test(s)) return 'econ';
    if (/여행|특가|호텔|캠핑/.test(s)) return 'travel';
    return 'life';
  }
  function sendStudio(card) {
    var cat = catFor(card);
    /* autoOptimize: 스튜디오가 제목·본문을 다시 읽어 글 성격에 맞는 구성을 설계한다.
       hint 'macro' 면 카테고리도 📊 거시·금리로 바로 잡는다. */
    var hint = (cat === 'macro' || macroHint(cardText(card))) ? 'macro' : '';
    var payload = {
      title: String(card.title || '').replace(/^[^\w가-힣]+/, '').slice(0, 80),
      headline: card.subtitle || '',
      body: card.body || '',
      cat: cat,
      autoOptimize: true,
      hint: hint,
      kind: 'newsroom',
      from: 'newsroom',
      at: new Date().toISOString(),
      report: { sections: [] }, products: [], books: []
    };
    lsJsonSet('fox_studio_handoff', payload);
    pubAdd({ keyword: (state.topic && state.topic.keyword) || '', title: payload.title,
             urls: (card.sources || []).map(function (x) { return x.url; }) });
    if (card.status === '대기') { card.status = '보관'; saveCards(); }
    var w = window.open('./preview-content-v2.html?handoff=1', '_blank');
    if (!w) { toast('팝업이 막혔습니다 — 새 탭에서 스튜디오를 열어 주세요.'); return; }
    var macroMsg = (hint === 'macro') ? ' 📊 거시·금리 양식으로 자동 최적화해 보냈습니다.' : ' ✨ 자동 최적화로 보냈습니다.';
    toast(card.score ? ('스튜디오 v2로 최종 수정본(' + card.score.after + '점)을 보냈습니다 — 제목·본문·카테고리가 채워집니다.' + macroMsg) : ('스튜디오 v2로 보냈습니다 — 제목·본문·카테고리가 채워집니다.' + macroMsg));
    render();
  }

  /* ══════════════════════ 테마 3종 (다크 · 라이트 · 폭스) ══════════════════════ */
  function themeOf(v) { v = String(v || ''); return v === 'light' ? 'light' : (v === 'fox' ? 'fox' : 'dark'); }
  function applyTheme() {
    var t = themeOf(state.theme);
    document.documentElement.className = t;
    $$('.tbtn').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === t)); });
    var mt = document.querySelector('meta[name="theme-color"]');
    if (mt) mt.setAttribute('content', t === 'fox' ? '#FAF6EE' : (t === 'light' ? '#F6F1E8' : '#0A0F1A'));
  }
  function setTheme(t) {
    state.theme = themeOf(t); lsSet(LS.theme, state.theme); lsSet('nr.v1.theme', state.theme);
    applyTheme(); renderMap();
  }

  /* ══════════════════════ 오류·한도 기록 ══════════════════════ */
  function failAdd(e) {
    var s = String((e && e.message) || e || '');
    if (/no-key/.test(s)) return;
    /* 일시적 Google 리전 차단 — 원인을 한글로 분명히 남긴다(재시도 뒤에도 막혔을 때) */
    if (isLocBlocked(e)) {
      var la = lsJson(LS.fail, []) || [];
      la.push({ at: new Date().toISOString(), kind: '일시적 Google 리전 차단', dept: state.curDept || '',
                msg: '잠시 후 다시 눌러 주세요 · ' + s.slice(0, 120) });
      la = la.filter(function (x) { return x && Date.parse(x.at) > Date.now() - 7 * 864e5; }).slice(-40);
      lsJsonSet(LS.fail, la); state.fails = la;
      try { renderHeader(); renderMap(); if (state.tab === 'inbox' && !state.loading) render(); } catch (err) {}
      return;
    }
    var kind = /429/.test(s) ? '429 한도' : (/401|403/.test(s) ? '키·권한' : (/HTTP 5\d\d/.test(s) ? '서버 오류' : shortErr(e)));
    var a = lsJson(LS.fail, []) || [];
    a.push({ at: new Date().toISOString(), kind: kind, dept: state.curDept || '', msg: s.slice(0, 140) });
    a = a.filter(function (x) { return x && Date.parse(x.at) > Date.now() - 7 * 864e5; }).slice(-40);
    lsJsonSet(LS.fail, a); state.fails = a;
    try { renderHeader(); renderMap(); if (state.tab === 'inbox' && !state.loading) render(); } catch (err) {}
  }
  function failsIn(ms) { var c = Date.now() - ms; return (state.fails || []).filter(function (e) { return e && Date.parse(e.at) > c; }); }
  /* ✅ 성공 기록 — 실패 뒤에 같은 부서가 성공하면 책상 빨간 불을 스스로 끈다 */
  function okMark(k) {
    if (!k) return;
    state.lastOkAt = state.lastOkAt || {};
    state.lastOkAt[k] = Date.now();
    lsJsonSet(LS.ok, state.lastOkAt);
  }
  /* 부서 k 의 마지막 성공 시각 — ① 성공 기록 ② 실패 뒤에 만들어진 정상 카드(규칙엔진 대체 제외) */
  function lastOkOf(k) {
    var t = ((state.lastOkAt || {})[k]) || 0;
    (state.cards || []).forEach(function (c) {
      if (!c || c.dept !== k) return;
      if (c.ruleFallback || c.badge === '규칙엔진' || c.generatedBy === '규칙엔진') return;
      var at = Date.parse(c.at) || 0;
      if (at > t) t = at;
    });
    return t;
  }
  function lastOkAny() {
    var m = 0, o = state.lastOkAt || {};
    for (var k in o) { if ((o[k] || 0) > m) m = o[k]; }
    return m;
  }
  /* 429 안내도 그 뒤에 성공한 호출이 있으면 끈다 */
  function has429() {
    var ok = lastOkAny();
    return failsIn(3600e3).some(function (e) { return /429/.test(e.kind || '') && (Date.parse(e.at) || 0) > ok; });
  }
  function pendingN() { return state.cards.filter(function (c) { return c.status === '대기'; }).length; }
  function doneN() { return state.cards.filter(function (c) { return c.status === '보관' || c.status === '발행완료'; }).length; }

  /* ══════════════════════ 카테고리·키워드 (성과 분석용) ══════════════════════ */
  function kwOf(card) {
    if (!card) return '기타';
    if (card.kw) return String(card.kw);
    var m = /「([^」]+)」/.exec(String(card.subtitle || ''));
    if (m) return m[1];
    var t = String(card.title || '');
    if (card.dept === 'research') {
      var mm = /^(?:🔎|🎁|🛍️|🏷️|✍️)\s*([^—-]+)/.exec(t);
      if (mm) return mm[1].trim().slice(0, 18);
    }
    if (card.dept === 'economy') return '증시·경제';
    if (card.dept === 'tech') return '인재개발';
    if (card.dept === 'secretary') return '비서·사주';
    if (card.dept === 'content') {
      var m2 = /「([^」]+)」|«([^»]+)»/.exec(t + ' ' + String(card.subtitle || ''));
      return m2 ? (m2[1] || m2[2]) : '콘텐츠 초안';
    }
    return '기타';
  }

  /* ══════════════════════ 🔮 사주비서 (1984-06-23 · 戊子일 · 시주 미상) ══════════════════════ */
  var SAJU_ME = { name: '이태수', birth: '1984-06-23', year: '甲子', month: '庚午', day: '戊子', ilgan: '戊' };
  var GAN10 = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
  var JI12 = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
  var OH = {
    甲: '목', 乙: '목', 丙: '화', 丁: '화', 戊: '토', 己: '토', 庚: '금', 辛: '금', 壬: '수', 癸: '수',
    子: '수', 丑: '토', 寅: '목', 卯: '목', 辰: '토', 巳: '화', 午: '화', 未: '토', 申: '금', 酉: '금', 戌: '토', 亥: '수'
  };
  var SHENG = { 목: '화', 화: '토', 토: '금', 금: '수', 수: '목' };
  var KE = { 목: '토', 토: '수', 수: '화', 화: '금', 금: '목' };
  var REL_PAIRS = {
    '합': ['子丑', '寅亥', '卯戌', '辰酉', '巳申', '午未'],
    '충': ['子午', '丑未', '寅申', '卯酉', '辰戌', '巳亥'],
    '형': ['子卯', '寅巳', '巳申', '寅申', '丑戌', '戌未', '丑未', '辰辰', '午午', '酉酉', '亥亥'],
    '해': ['子未', '丑午', '寅巳', '卯辰', '申亥', '酉戌'],
    '파': ['子酉', '丑辰', '寅亥', '卯午', '巳申', '未戌']
  };
  var IL_TEXT = {
    '정관': '보고·계약처럼 규칙이 있는 일이 잘 풀립니다. 미룬 결정을 오늘 문서로 남기세요.',
    '편관': '책임이 몰리는 날입니다. 새 일을 벌이기보다 마무리와 점검에 시간을 쓰세요.',
    '정재': '숫자를 맞추는 실무·결재가 손에 붙습니다. 오늘 치울 결재부터 먼저 처리하세요.',
    '편재': '바깥일·거래가 움직입니다. 다만 즉흥 지출은 하루 묵혀 두고 보세요.',
    '식신': '정리·기록이 술술 풀립니다. 떠오른 아이디어를 초안으로 남기기 좋은 날입니다.',
    '상관': '말과 표현이 세집니다. 발표엔 유리하지만 윗사람과의 언쟁은 한 박자 늦추세요.',
    '정인': '배움·검토·문서 읽기에 알맞습니다. 새로 벌이기보다 확인하는 날로 쓰세요.',
    '편인': '생각이 많아집니다. 혼자 결론 내리지 말고 자료를 한 번 더 확인하세요.',
    '비견': '내 페이스가 살아납니다. 혼자 밀어붙일 일에 힘이 붙는 날입니다.',
    '겁재': '경쟁과 분산이 생깁니다. 일정과 지출 모두 여유를 두고 잡으세요.'
  };
  function yangOf(g) { return '甲丙戊庚壬'.indexOf(g) >= 0; }
  function sipOf(dm, x) {
    var a = OH[dm], b = OH[x]; if (!a || !b) return '비견';
    var same = yangOf(dm) === yangOf(x);
    if (a === b) return same ? '비견' : '겁재';
    if (SHENG[a] === b) return same ? '식신' : '상관';
    if (KE[a] === b) return same ? '편재' : '정재';
    if (KE[b] === a) return same ? '편관' : '정관';
    if (SHENG[b] === a) return same ? '편인' : '정인';
    return '비견';
  }
  function relOf(a, b) {
    for (var k in REL_PAIRS) { if (REL_PAIRS[k].indexOf(a + b) >= 0 || REL_PAIRS[k].indexOf(b + a) >= 0) return k; }
    return '';
  }
  function ganziOf(d) {
    var t = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    var idx = Math.round((t - Date.UTC(2000, 0, 1)) / 86400000) + 54; /* 2000-01-01 = 戊午 */
    idx = ((idx % 60) + 60) % 60;
    return { g: GAN10[idx % 10], j: JI12[idx % 12], gz: GAN10[idx % 10] + JI12[idx % 12] };
  }
  function sajuToday() {
    var now = new Date(), gz = ganziOf(now);
    var pos = [['년', SAJU_ME.year.charAt(1)], ['월', SAJU_ME.month.charAt(1)], ['일', SAJU_ME.day.charAt(1)]];
    var rels = [];
    pos.forEach(function (p) { var r = relOf(p[1], gz.j); if (r) rels.push({ rel: r, pos: p[0], j: gz.j }); });
    return { date: todayStr(now), gz: gz.gz, g: gz.g, j: gz.j,
      stemSip: sipOf(SAJU_ME.ilgan, gz.g), jSip: sipOf(SAJU_ME.ilgan, gz.j), rels: rels };
  }
  function sajuLines(t) {
    var has = function (r) { return t.rels.some(function (x) { return x.rel === r; }); };
    var il = IL_TEXT[t.stemSip] || IL_TEXT['비견'];
    var stemJae = /재/.test(t.stemSip), jJae = /재/.test(t.jSip);
    var gyup = /겁재|비견/.test(t.stemSip) || /겁재|비견/.test(t.jSip);
    var jae;
    if ((stemJae || jJae) && gyup) jae = '들어올 돈과 새는 돈이 같이 있는 날입니다. 정산·수금은 챙기되 새 결제는 하루 묵혀 두세요.';
    else if (stemJae || jJae) jae = '재물 자리가 열렸습니다. 정산·수금·이미 정해진 결제를 정리하기 좋은 날입니다.';
    else if (gyup) jae = '지출이 새기 쉬운 날입니다. 큰 결제·충동구매는 하루 미루고, 경조사비도 정해 둔 만큼만 하세요.';
    else jae = '큰돈이 움직이는 날은 아닙니다. 고정비·구독 점검처럼 작은 정리만 하면 됩니다.';
    var cond;
    if (has('충')) cond = '충이 걸려 몸이 급하게 움직이는 날입니다. 이동·운전을 줄이고 잠을 30분 앞당기세요.';
    else if (has('형') || has('해')) cond = '예민해지기 쉬운 날입니다. 소화기와 잠을 챙기고, 말다툼은 한 박자 늦추세요.';
    else if (has('합')) cond = '기운이 묶여 안정되는 날입니다. 무리한 일정보다 정리와 짧은 휴식이 잘 맞습니다.';
    else cond = '특히 흔들리는 자리가 없습니다. 30분 걷기 정도의 가벼운 움직임이면 충분합니다.';
    if (OH[t.j] === '토') cond += ' 토가 겹치니 물을 자주 드세요.';
    return { il: il, jae: jae, cond: cond };
  }
  function sajuCache() {
    var c = state.saju || {}, t = sajuToday();
    if (c.date === t.date && c.lines) return c;
    return null;
  }
  function sajuEnsure() {
    var t = sajuToday(), cached = sajuCache();
    if (cached && cached.by !== '규칙') return;
    /* 오늘 규칙 풀이로 이미 캐시돼 있어도 AI 연결이 있으면 한 번은 다시 쓴다(실패 뒤 30분은 쉼) */
    if (cached && cached.aiTryAt && Date.now() - Date.parse(cached.aiTryAt) < 30 * 60e3) return;
    var local = sajuLines(t);
    state.saju = Object.assign({}, cached || {}, { date: t.date, lines: local, by: '규칙', at: new Date().toISOString(), aiTryAt: new Date().toISOString() });
    lsJsonSet(LS.saju, state.saju);
    var p = '너는 이태수 님의 사주비서다. 아래 [명식]·[오늘]은 앱이 60갑자·명리 규칙으로 계산한 값이다.\n' +
      '[명식] 1984-06-23 · 甲子년 庚午월 戊子일 (시주 미상) · 일간 戊(양토)\n' +
      '[오늘] ' + t.date + ' · 일진 ' + t.gz + ' · 천간 십성 ' + t.stemSip + ' · 지지 십성 ' + t.jSip +
      ' · 지지 관계 ' + (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') + '\n' +
      '규칙: 없는 글자·사건·날짜를 지어내지 마라. 단정·예언·매수매도 지시·질병 진단 금지. 쉬운 한국어 존댓말. 추상적 위로(\"흔들리지 마세요\") 금지.\n' +
      '세 줄을 써라 — 일(업무·결재), 재물(돈·지출), 컨디션(몸·잠). 각 줄 1~2문장, 근거가 되는 십성·지지 관계를 문장 안에 넣어라.\n' +
      'JSON만 출력: {"il":"","jae":"","cond":""}';
    geminiText(p, 'mind').then(function (txt) {
      var j = null;
      try { j = JSON.parse(String(txt).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()); } catch (e) { j = null; }
      if (!j) {
        state.saju = Object.assign({}, state.saju, { aiFail: '형식 오류' });
        lsJsonSet(LS.saju, state.saju);
        return;
      }
      state.saju = {
        date: t.date, at: new Date().toISOString(), by: hasUserKey() ? 'Gemini' : '서버 AI',
        lines: { il: j.il || local.il, jae: j.jae || local.jae, cond: j.cond || local.cond }
      };
      lsJsonSet(LS.saju, state.saju);
      if (state.tab === 'secretary') render(); else renderMap();
    }).catch(function (e) {
      /* 429·키 문제면 규칙 풀이 유지 — 사유를 카드에 남긴다 */
      state.saju = Object.assign({}, state.saju, { aiFail: shortErr(e) });
      lsJsonSet(LS.saju, state.saju);
      if (state.tab === 'secretary') render(); else renderMap();
    });
  }
  function sajuCard() {
    var t = sajuToday(), local = sajuLines(t), c = sajuCache();
    var live = c ? c.lines : local, by = c ? (c.by || '규칙') : '규칙';
    var relTxt = t.rels.length ? t.rels.map(function (r) { return r.rel + '(' + r.pos + ')'; }).join(' · ') : '없음';
    var chips = ['오늘 매매·결재 조심할 점은?', '오늘 컨디션·가족 일정 운은?', '이번 주에 미룰 일·당길 일은?'];
    return '<section class="panel saju" id="sajuCard">' +
      '<div class="sj-head"><b>🔮 사주비서</b><span class="hint">1984-06-23 戊子일 · 오늘 ' + esc(t.gz) + '일</span><span class="spacer"></span>' +
      '<a href="./saju.html" target="_blank" rel="noopener">🔮 사주웹 열기</a></div>' +
      '<div class="sj-lines">' +
      '<div class="sline p1"><span class="sl">일</span><p>' + esc(live.il) + '</p></div>' +
      '<div class="sline p2"><span class="sl">재물</span><p>' + esc(live.jae) + '</p></div>' +
      '<div class="sline p3"><span class="sl">컨디션</span><p>' + esc(live.cond) + '</p></div>' +
      '</div>' +
      '<div class="sj-meta">천간 ' + esc(t.stemSip) + ' · 지지 ' + esc(t.jSip) + ' · 지지 관계 ' + esc(relTxt) + ' · 풀이 ' + esc(by) +
      ' · 시주 미상(3주 기준)' + (by !== '규칙' ? '' : (c && c.aiFail ? ' · AI ' + c.aiFail + ' → 규칙 풀이' : ' · AI 준비 중')) + '</div>' +
      '<div class="sj-ask"><div class="chips">' +
      chips.map(function (q) { return '<button type="button" class="fchip" data-act="sajuQuick" data-q="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') +
      '</div><div class="sj-qrow"><input type="text" id="sajuQ" maxlength="120" placeholder="사주비서에게 물어보기 — 예) 이번 주 결재는 언제가 좋을까?" />' +
      '<button type="button" class="btn primary" data-act="sajuAsk">묻기</button></div>' +
      '<div class="sj-a" id="sajuAns"></div></div></section>';
  }
  function sajuAnswerLocal(q, t, L) {
    var s = String(q || ''), out = [], rels = t.rels.map(function (r) { return r.rel; }).join('');
    out.push('오늘은 ' + t.gz + '일, 일간 戊와 만나 천간이 ' + t.stemSip + '입니다.' +
      (t.rels.length ? ' 지지는 ' + t.rels.map(function (r) { return r.pos + '지 ' + r.j + '와 ' + r.rel; }).join(', ') + '입니다.' : ''));
    if (/언제|시기|미루|당기|이번 주|주말|이번달|다음 주/.test(s)) {
      out.push(L.il);
      out.push(L.jae);
      out.push('시기는 오늘 일진 기준으로만 말씀드립니다 — ' + (t.rels.some(function (r) { return r.rel === '합'; }) ? '합이 걸린 오늘 정리가 잘 풀리고, 남은 날은 확인 위주가 좋습니다.' : '큰 결정은 근거가 모인 날로 미루고 오늘은 점검에 쓰세요.'));
    } else if (/매매|투자|주식|결재|거래|계약|돈|매수|매도/.test(s)) {
      out.push(L.jae);
      out.push(/재/.test(t.stemSip) ? '돈은 정해진 것을 정리하는 쪽(정산·수금)으로 쓰고, 새로 넣는 판단은 근거가 확인된 것만 소액으로 보세요.' : '오늘은 새로 돈을 넣기보다 이미 잡은 일을 정리하는 쪽이 낫습니다.');
      if (/충|형|해/.test(rels)) out.push('충·형·해가 걸려 있어 즉흥 결정은 피하세요 — 결재는 오전에, 매매는 장 마감 뒤 복기로 미루는 편이 안전합니다.');
    } else if (/컨디션|건강|몸|잠|가족|일정|아이|아내|와이프/.test(s)) {
      out.push(L.cond);
      out.push('가족 일정은 사주와 직접 얽히지 않습니다 — 명식에 가족 일정 데이터는 없으니, 일정은 업무 대시보드에서 확인하는 게 정확합니다.');
    } else { out.push(L.il); out.push(L.jae); out.push(L.cond); }
    out.push('※ 사주 풀이는 참고용입니다. 투자·계약의 최종 판단은 실측 자료로 하세요.');
    return out.join('\n');
  }
  function sajuAsk(presetQ) {
    var t = sajuToday(), L = sajuLines(t), c = sajuCache();
    if (c && c.lines) L = c.lines;
    var el = $('#sajuQ');
    var q = String(presetQ || (el && el.value) || '').trim();
    if (!q) { toast('사주비서에게 물어볼 내용을 적어 주세요.'); return; }
    var box = $('#sajuAns');
    if (box) box.innerHTML = '<span class="q">Q. ' + esc(q) + '</span>생각 중…';
    var done = function (txt, src) {
      var b = $('#sajuAns');
      if (b) b.innerHTML = '<span class="q">Q. ' + esc(q) + ' · ' + esc(src) + '</span>' + esc(txt);
      var h = lsJson(LS.sajuQ, []) || [];
      h.push({ at: new Date().toISOString(), q: q, a: txt, by: src });
      lsJsonSet(LS.sajuQ, h.slice(-6));
    };
    var p = '너는 이태수 님의 사주비서다. [명식] 1984-06-23 · 甲子년 庚午월 戊子일(일간 戊) · 시주 미상.\n' +
      '[오늘] ' + t.date + ' · ' + t.gz + '일 · 천간 ' + t.stemSip + ' · 지지 ' + t.jSip +
      ' · 지지 관계 ' + (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') + '\n' +
      '[규칙 풀이] 일: ' + L.il + ' / 재물: ' + L.jae + ' / 컨디션: ' + L.cond + '\n\n' +
      '[질문] ' + q + '\n\n' +
      '규칙: 계산값 밖의 글자·사건을 지어내지 말 것. 단정·예언·매수매도 지시 금지. 쉬운 존댓말, 3~5문장, 추상적 위로 금지. 첫 문장에 결론. 마지막에 오늘 할 행동 1~2개.';
    geminiText(p, 'mind').then(function (txt) {
      if (txt) done(txt.trim(), hasUserKey() ? 'Gemini' : '서버 AI'); else done(sajuAnswerLocal(q, t, L), '규칙 계산');
    }).catch(function (e) { done(sajuAnswerLocal(q, t, L), '규칙 계산 · AI ' + shortErr(e)); });
  }

  /* ══════════════════════ 💚 마음건강센터 (1:1 대화 상담) ══════════════════════
     · 대화는 서버로 보내지 않는다 — 이 브라우저 localStorage['nr.v1.mind'] 에만 남긴다.
     · 상대 2명: 🧠 멘탈리스트 심리 코치 / 🔮 마음 상담 사주비서 (각자 대화 따로)
     · AI: 🦊 서버 AI(fox-api)가 기본 — 개인 Gemini 키를 넣었거나 429·네트워크 오류면
       실제 상담에 쓸 수 있는 규칙 응답으로 이어 간다(폴백은 부드럽게 표기).
  */
  var MIND_WHO = {
    coach: { k: 'coach', icon: '🧠', name: '멘탈리스트 심리 코치', sub: '회사 갈등 · 어려운 발표/보고 · 결정이 안 서는 고민' },
    saju: { k: 'saju', icon: '🔮', name: '마음 상담 사주비서', sub: '오늘 일진 흐름을 곁에 두고 위로·응원·마음가짐' }
  };
  var MIND_GREET = {
    coach: '안녕하세요. 여기는 마음건강센터예요.\n회사에서 있었던 일, 발표·보고 앞둔 마음, 결정이 안 서는 고민 — 어떤 이야기든 괜찮습니다. 편하게 적어 주시면 같이 정리해 볼게요.',
    saju: '안녕하세요. 오늘의 흐름을 곁에 두고 같이 이야기 나눠요.\n사주는 정답을 맞히는 도구가 아니라 마음을 조금 가볍게 놓는 거울이에요. 지금 마음을 한 줄 적어 주세요.'
  };
  var SIP_PLAIN = {
    '정관': '규칙과 약속이 힘을 주는 날', '편관': '책임이 몰려 어깨가 무거워지기 쉬운 날',
    '정재': '숫자와 정산이 잘 맞아떨어지는 날', '편재': '바깥일이 분주하고 지출이 새기 쉬운 날',
    '식신': '정리와 기록이 술술 풀리는 날', '상관': '말과 표현이 세지는 날',
    '정인': '배움과 검토가 잘 어울리는 날', '편인': '생각이 많아지는 날',
    '비견': '내 페이스가 살아나는 날', '겁재': '경쟁과 분산이 생기기 쉬운 날'
  };
  var MIND_TAGS = [
    { k: 'present', re: /발표|프레젠테이션|ppt|피피티|보고|보고서|면접|브리핑|회의\s?발언|마이크/ },
    { k: 'boss', re: /팀장|상사|부장|과장|차장|임원|사장|리더|보스|윗분|상사분|인사평가|평가/ },
    { k: 'colleague', re: /동료|팀원|선배|후배|옆자리|같이\s?일|협업|파트너/ },
    { k: 'burnout', re: /지쳐|지친|번아웃|무기력|우울|불면|잠이\s?안|힘들|막막|의욕/ },
    { k: 'family', re: /아내|와이프|남편|아이|아이들|딸|아들|애들|부모|엄마|아빠|가족|장인|장모/ },
    { k: 'mistake', re: /실수|잘못|망쳤|놓쳤|까먹|깜빡|사고|늦었|밀렸/ },
    { k: 'money', re: /돈|월급|지출|대출|카드값|적금|투자|주식|수입/ },
    { k: 'decision', re: /결정|선택|고민|어떡|어떻|갈림|망설|고를/ }
  ];
  var MIND_TONE = {
    present: {
      feel: '발표·보고를 앞두고 긴장이 올라오는 건 몸이 "중요한 일"이라고 표시하는 자연스러운 반응이에요. 이상한 게 아닙니다.',
      view: '긴장하면 말이 빨라지고, 준비한 것 중 앞부분만 기억납니다. 그래서 "전부 잘하기"보다 "이것 하나만 전한다"를 정하는 쪽이 훨씬 편해요.',
      line: '"지금부터 10분, 결정하실 것 세 가지만 말씀드리겠습니다."',
      step: '첫 문장은 외우지 말고 구조만 정해 두세요 — ① 무엇을 ② 왜 ③ 무엇을 정해 주시면 되는지.',
      ask: '보고·면접·회의 중 어느 자리인가요? 알려 주시면 그 자리에 맞는 첫 문장을 같이 잡아 드릴게요.',
      saju: '오늘은 말의 속도보다 호흡이 힘을 주는 날이에요. 준비한 순서를 한 번만 소리 내어 읽고 들어가면 훨씬 편안합니다.',
      aim: '완벽한 발표보다, 하고 싶은 말 한 가지를 끝까지 전하기',
      act: '발표 전, 첫 문장 구조(① 무엇을 ② 왜 ③ 무엇을 정할지)를 메모 한 줄로 적어 두기'
    },
    boss: {
      feel: '윗분과 부딪히면 "내가 틀렸나"부터 생각나기 쉬워요. 그 서운함은 관계를 놓고 싶지 않다는 마음에서 오는 경우가 많습니다.',
      view: '그분은 대개 결과와 책임을 함께 보고 있어서 말이 짧아지고 판단이 빨라진 상태예요. 무시가 아니라 "지금 결정해야 한다"는 모드인 경우가 많습니다. 다만 그 방식이 서운하게 닿는 건 사실이에요.',
      line: '"팀장님, 어제 회의에서 제 의견은 잠시 접어두고 결론만 다시 확인하고 싶습니다. 제가 이해한 바로는 ○○인데, 맞을까요?"',
      step: '말은 감정이 조금 가라앉은 뒤, 사람이 적은 시간(퇴근 전 15분)에 꺼내는 게 좋아요.',
      ask: '그때 그분이 정확히 어떤 말을 했는지 한 줄만 알려 주시면, 그 말에 맞는 대응 문장으로 바꿔 드릴게요.',
      saju: '오늘은 감정이 앞서기 쉬운 흐름이에요. 바로 말하기보다 한 시간 묵혔다가 꺼내면 같은 말도 훨씬 부드럽게 닿습니다.',
      aim: '이기려 하지 않고, 확인하려 하기',
      act: '오늘 안에 확인할 질문 한 줄을 메모로 남겨 두기'
    },
    colleague: {
      feel: '동료와 어긋나면 하루 종일 그 장면이 떠오르죠. 그만큼 일에 마음을 쓰고 있다는 뜻이에요.',
      view: '동료 갈등은 감정보다 역할이 겹칠 때 생깁니다. "누가 맞나"로 가면 끝이 안 나고, "누가 무엇을 맡나"로 가면 풀립니다.',
      line: '"이번 건은 내가 ○○까지 맡을게. 너는 ○○ 쪽 부탁해도 될까? 경계만 한 번 맞추자."',
      step: '오늘 안에 역할을 글로 한 줄 남겨 두세요 — 말로만 하면 다시 흐려집니다.',
      ask: '그 일에서 내 몫과 상대 몫이 어디서 겹쳤는지 한 줄로 적어 볼 수 있을까요?',
      saju: '오늘은 사람 사이의 선을 긋는 이야기가 잘 먹히는 날이에요. 짧게, 문서로 남기면 오해가 줄어듭니다.',
      aim: '사람을 이기지 않고, 역할을 정리하기',
      act: '내 몫과 상대 몫을 글로 한 줄씩 나눠 적어 두기'
    },
    decision: {
      feel: '결정이 안 서는 건 우유부단해서가 아니라 기준이 아직 없어서예요. 그래서 같은 자리에서 계속 맴돌게 됩니다.',
      view: '선택지가 나쁜 경우는 드물어요. 대개는 둘 다 괜찮은데 잃는 게 아까운 마음이 결정을 붙잡고 있습니다.',
      line: '두 가지만 정하면 빨라집니다 — ① 되돌릴 수 있는가 ② 6개월 뒤에도 중요할까.',
      step: '가장 되돌리기 쉬운 쪽을 3일만 해 보세요. 3일은 잃는 시간이 아니라 확인하는 시간입니다.',
      ask: '지금 고민 중인 선택지를 두 줄로만 적어 주시면 같이 비교해 드릴게요.',
      saju: '오늘은 판단보다 확인이 잘 맞는 흐름이에요. 큰 결정은 하루 묵히고, 오늘은 자료만 모아 두세요.',
      aim: '빨리 정하기보다, 후회를 줄이는 쪽으로 정하기',
      act: '비교할 선택지를 두 줄로 적어 놓고 하루 묵혀 보기'
    },
    burnout: {
      feel: '지금의 무기력은 게을러서가 아니라, 오래 긴장한 몸이 브레이크를 건 상태예요. 의지 문제가 아닙니다.',
      view: '이럴 때 "더 잘하기"를 목표로 잡으면 더 지칩니다. 목표를 "덜 소모하기"로 바꾸면 회복이 시작돼요.',
      line: '오늘은 딱 한 가지 일만 남기고 나머지는 내일로 넘기세요. 그게 오늘의 성과입니다.',
      step: '5분만 밖에 나가 걷고 물 한 잔. 잠들기 30분 전에는 화면을 내려놓으세요.',
      ask: '요즘 잠은 몇 시간쯤 주무시나요? 잠부터 보면 어디서 지치는지 보입니다.',
      saju: '오늘은 기운을 새로 채우기보다 지키는 쪽이 나은 날이에요. 일찍 눕는 것이 가장 좋은 처방입니다.',
      aim: '오늘 하루를 버티는 게 아니라, 회복하는 데 쓰기',
      act: '오늘 할 일을 하나만 남기고, 평소보다 30분 일찍 눕기'
    },
    family: {
      feel: '가까운 사람일수록 말이 짧아지고 서운함은 오래 남죠. 그 서운함은 관계를 아끼고 있다는 신호이기도 합니다.',
      view: '집에서의 갈등은 내용보다 "내 말이 들리지 않았다"는 느낌에서 커집니다. 설명을 늘리는 것보다 먼저 들려주는 게 효과적이에요.',
      line: '"오늘 내가 말이 좀 딱딱했어. 내가 서운했던 건 ○○이었어. 너는 어떻게 느꼈는지 말해 줄래?"',
      step: '아이 앞에서 이야기하지 말고, 둘만 있는 10분을 만드세요.',
      ask: '언제부터 그 마음이 쌓였는지, 기억나는 장면 하나만 알려 주실래요?',
      saju: '오늘은 가까운 사람과의 대화가 잘 풀리는 흐름이에요. 짧은 인사 한마디가 오래 쌓인 서운함을 풉니다.',
      aim: '맞는 말보다, 먼저 다가가는 말',
      act: '오늘 저녁, 둘만 있는 10분을 만들어 한마디 먼저 꺼내기'
    },
    mistake: {
      feel: '실수하고 나면 세상이 다 알 것 같은 기분이 들죠. 그런데 대개는 나만 그 장면을 계속 되감고 있습니다.',
      view: '지금 필요한 건 변명이 아니라 "다음에 어떻게 막는가"예요. 먼저 알리는 사람이 신뢰를 지킵니다.',
      line: '"제가 ○○을 놓쳤습니다. 지금 ○○까지 복구했습니다. 재발 방지로 ○○을 하겠습니다."',
      step: '오늘 안에 한 번만 보고하고, 복구한 것과 막을 것을 구분해서 말하세요.',
      ask: '지금 가장 걱정되는 건 혼나는 것과 일이 커지는 것 중 어느 쪽인가요?',
      saju: '오늘은 숨기면 커지고, 말하면 작아지는 흐름이에요. 먼저 말하는 쪽이 결국 편해집니다.',
      aim: '잘한 사람보다, 먼저 말하는 사람 되기',
      act: '복구한 것과 막을 것을 나눠 한 번만 보고하기'
    },
    money: {
      feel: '돈 걱정은 숫자보다 "언제까지 얼마"가 정해지지 않아서 커져요. 막연할수록 밤에 더 커집니다.',
      view: '그래서 확인할 수 있는 숫자 하나를 정확히 보는 것부터 시작하는 게 좋아요. 전체를 한 번에 보려 하면 더 불안해집니다.',
      line: '이번 달 고정지출만 종이에 한 번 적어 보세요. 줄일 수 있는 건 보통 두세 개로 좁혀집니다.',
      step: '구독·자동결제 목록을 오늘 한 번만 훑어보세요.',
      ask: '지금 가장 부담이 되는 지출 하나는 무엇인가요?',
      saju: '오늘은 새로 쓰기보다 정리하는 쪽이 편한 날이에요. 결제는 하루 묵혀 보고 결정하세요.',
      aim: '불안을 줄이기보다, 숫자를 정확히 알기',
      act: '이번 달 고정지출·구독 목록을 한 번 훑어보기'
    },
    generic: {
      feel: '말해 주셔서 고맙습니다. 마음이 무거운 데는 다 이유가 있을 거예요.',
      view: '지금은 결론을 내기보다 무엇이 가장 힘든지 한 가지로 좁히는 게 먼저예요. 좁히면 다음이 보입니다.',
      line: '그 상황에서 가장 힘들었던 순간을 한 문장으로 적어 보세요.',
      step: '적은 문장을 소리 내어 한 번 읽어 보면, 감정과 사실이 조금 갈라집니다.',
      ask: '지금 가장 바라는 건 무엇인가요 — 상황이 바뀌는 것, 아니면 누군가 알아주는 것?',
      saju: '오늘은 마음이 여러 곳으로 흩어지기 쉬운 날이에요. 한 가지만 붙잡아도 하루가 달라집니다.',
      aim: '한 가지에만 마음을 두기',
      act: '가장 힘들었던 순간을 한 문장으로 적어 소리 내어 읽어 보기'
    }
  };

  var brTimer = null;
  var BR_PHASES = [
    { k: 'in', n: '들이쉬세요', s: 4, tip: '코로 4초 — 배가 부풀어 오르게' },
    { k: 'hold', n: '잠시 참으세요', s: 4, tip: '4초 멈춤 — 어깨에 힘을 빼고' },
    { k: 'out', n: '내쉬세요', s: 6, tip: '입으로 6초 — 천천히 길게' }
  ];
  var brState = { on: false, done: false, round: 1, rounds: 4, phase: 0, left: 0 };

  function hhmm(iso) {
    var d = new Date(iso);
    if (!d || isNaN(d.getTime())) return '';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function mindStore() {
    if (state.mind) return state.mind;
    var m = lsJson(LS.mind, null) || {};
    var norm = function (o) {
      o = o && typeof o === 'object' ? o : {};
      return { msgs: Array.isArray(o.msgs) ? o.msgs.slice(-120) : [], flow: o.flow || null };
    };
    state.mind = {
      who: m.who === 'saju' ? 'saju' : 'coach',
      coach: norm(m.coach), saju: norm(m.saju)
    };
    return state.mind;
  }
  function mindSave() { try { lsJsonSet(LS.mind, state.mind); } catch (e) {} }
  function mindThread() { var m = mindStore(); return m[m.who] || m.coach; }
  function mindWho() { return MIND_WHO[mindStore().who] || MIND_WHO.coach; }

  function mindLogHtml() {
    var th = mindThread(), w = mindWho();
    var h = '';
    if (!th.msgs.length) {
      h += '<div class="mh-row co"><div class="mh-av" aria-hidden="true">' + w.icon + '</div>' +
        '<div><div class="mh-b">' + esc(MIND_GREET[mindStore().who] || MIND_GREET.coach) + '</div>' +
        '<div class="mh-meta">' + esc(w.name) + ' · 시작하기 전</div></div></div>';
    }
    th.msgs.forEach(function (m) {
      if (m.r === 'me') {
        h += '<div class="mh-row me"><div class="mh-b">' + esc(m.t) + '</div></div>';
      } else {
        var meta = (m.src === 'AI' ? '🤖 AI 코치' : (m.src === '가이드' ? '🧭 가이드' : '🪶 규칙으로 다듬은 답'));
        h += '<div class="mh-row co"><div class="mh-av" aria-hidden="true">' + w.icon + '</div>' +
          '<div><div class="mh-b">' + esc(m.t) + '</div><div class="mh-meta">' + esc(meta) +
          (m.at ? ' · ' + esc(hhmm(m.at)) : '') + '</div></div></div>';
      }
    });
    return h;
  }
  function mindLogPaint(scroll) {
    var box = $('#mindLog'); if (!box) return;
    box.innerHTML = mindLogHtml();
    if (scroll !== false) box.scrollTop = box.scrollHeight;
  }
  function mindTyping(on) {
    var box = $('#mindLog'); if (!box) return;
    var ex = $('#mindTyping');
    if (ex) ex.parentNode.removeChild(ex);
    if (!on) return;
    var w = mindWho();
    var d = document.createElement('div');
    d.id = 'mindTyping'; d.className = 'mh-row co';
    d.innerHTML = '<div class="mh-av" aria-hidden="true">' + w.icon + '</div><div class="mh-b"><span class="mh-typing"><i></i><i></i><i></i></span></div>';
    box.appendChild(d); box.scrollTop = box.scrollHeight;
  }
  function mindPush(r, t, src) {
    var th = mindThread();
    th.msgs.push({ r: r, t: String(t || '').slice(0, 4000), at: new Date().toISOString(), src: src || '' });
    if (th.msgs.length > 120) th.msgs = th.msgs.slice(-120);
    mindSave(); mindLogPaint();
  }

  function viewMind() {
    var m = mindStore(), who = m.who, w = MIND_WHO[who];
    var chips = [
      { a: 'mindBreath', ic: '🫁', t: '1분 호흡 진정' },
      { a: 'mindPitch', ic: '🎤', t: '발표 전 마인드셋' },
      { a: 'mind3q', ic: '🧩', t: '고민 정리 3질문' }
    ];
    return '<section class="panel mind" id="mindCard">' +
      '<div class="mh-head"><span class="mh-ic" aria-hidden="true">💚</span>' +
      '<div><b>마음건강센터</b><span class="hint">보고서가 아니라 1:1 대화입니다 · 상담 상대를 골라 편하게 이야기하세요</span></div>' +
      '<span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="mindClear">🗑 대화 비우기</button></div>' +
      '<div class="mh-priv">🔒 내 기기에만 보관 — 대화는 저장하지 않고 이 브라우저(localStorage)에만 남습니다 · 답변을 만들 때만 AI로 전달됩니다</div>' +
      '<div class="mh-who" role="tablist" aria-label="상담 상대">' +
      Object.keys(MIND_WHO).map(function (k) {
        var x = MIND_WHO[k];
        return '<button type="button" role="tab" aria-pressed="' + (who === k) + '" data-act="mindTo" data-v="' + k + '">' +
          '<span class="wi" aria-hidden="true">' + x.icon + '</span><span><span class="wt">' + esc(x.name) + '</span>' +
          '<span class="ws">' + esc(x.sub) + '</span></span></button>';
      }).join('') + '</div>' +
      '<div class="mh-chips">' + chips.map(function (c) {
        var on = (c.a === 'mindBreath' && brState.on);
        return '<button type="button" aria-pressed="' + !!on + '" data-act="' + c.a + '"><span aria-hidden="true">' + c.ic + '</span> ' + esc(c.t) + '</button>';
      }).join('') + '</div>' +
      '<div class="mh-stage" id="mindStage" hidden></div>' +
      '<div class="mh-log" id="mindLog" aria-live="polite">' + mindLogHtml() + '</div>' +
      '<div class="mh-input"><textarea id="mindInput" rows="2" maxlength="600" ' +
      'placeholder="' + esc(who === 'saju' ? '오늘 마음이 어떤지 한 줄 적어 주세요 (예: 요즘 회사 가는 게 무겁다)' : '편하게 적어 주세요 (예: 팀장님 앞에서 말할 때 자꾸 얼어요)') + '"></textarea>' +
      '<button type="button" class="btn primary" data-act="mindSend">보내기</button></div>' +
      '<div class="mh-foot"><span>Enter 전송 · Shift+Enter 줄바꿈</span><span>' +
      (hasUserKey() ? '🤖 개인 키로 AI 대화 연결됨' : '🦊 서버 AI 연결됨 · 개인 키를 넣으면 개인 키 우선') +
      '</span></div></section>';
  }
  function mindAfterRender() {
    var box = $('#mindLog'); if (box) box.scrollTop = box.scrollHeight;
    if (brState.on || brState.done) mindStagePaint();
  }

  /* ── 백엔드: 키가 있으면 Gemini 대화, 없거나 실패하면 규칙 상담 ── */
  function mindSajuPlain() {
    var t = sajuToday(), c = sajuCache();
    var L = (c && c.lines) || sajuLines(t);
    var rel = t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.rel; }).join(', ') : '특별히 걸린 자리 없음';
    return '날짜 ' + t.date + ' · 마음 ' + (SIP_PLAIN[t.stemSip] || '차분한 날') +
      ' · 몸 ' + (SIP_PLAIN[t.jSip] || '-') + ' · 지지 관계 ' + rel + '\n' +
      '일: ' + L.il + '\n재물: ' + L.jae + '\n컨디션: ' + L.cond;
  }
  function mindHistoryText(n) {
    var th = mindThread(), msgs = th.msgs.slice(-n);
    return msgs.map(function (m) { return (m.r === 'me' ? '나: ' : '코치: ') + String(m.t || '').replace(/\n/g, ' '); }).join('\n');
  }
  function mindPrompt(text) {
    var who = mindStore().who;
    var hist = mindHistoryText(8);
    if (who === 'saju') {
      return '너는 폭스 컴퍼니 마음건강센터의 "마음 상담 사주비서"다. 사용자(1984-06-23생, 40대 직장인, 초등 아이 둘 아빠)와 1:1 대화로 상담한다.\n' +
        '[오늘 흐름 — 앱이 계산한 값]\n' + mindSajuPlain() + '\n' +
        (hist ? '[최근 대화]\n' + hist + '\n' : '') +
        '[사용자]\n' + text + '\n\n' +
        '[규칙]\n' +
        '1) 한자·전문용어 없이 아주 쉬운 한국어 존댓말. 사주를 단정하거나 예언하지 않는다(점치기 금지).\n' +
        '2) ① 마음을 비추는 한 문장 ② 오늘 흐름을 위로로 바꾼 1~2문장 ③ 지금 해 볼 수 있는 마음가짐 한 줄 ④ 작은 행동 하나.\n' +
        '3) 질병 진단·투자 지시·단정 금지. 4~6문장. 마지막에 짧은 질문 하나.\n' +
        '4) 사용자가 말하지 않은 사건·사람·날짜를 지어내지 않는다.\n' +
        '평문으로만 답한다(JSON·목록 기호·이모지 남발 금지).';
    }
    return '너는 폭스 컴퍼니 마음건강센터의 "멘탈리스트 심리 코치"다. 40대 직장인(초등 아이 둘 아빠)과 1:1 대화로 상담한다.\n' +
      (hist ? '[최근 대화]\n' + hist + '\n' : '') +
      '[사용자]\n' + text + '\n\n' +
      '[규칙]\n' +
      '1) 먼저 감정을 한 문장으로 비춘다("~하셨군요" 같은 말로).\n' +
      '2) 상황과 상대 입장을 1~2문장으로 정리한다.\n' +
      '3) 실제로 쓸 수 있는 첫 마디를 큰따옴표로 하나 제안한다.\n' +
      '4) 마지막에 짧은 질문 하나 또는 24시간 안에 할 수 있는 작은 행동 하나.\n' +
      '5) 진단·병명·훈계·예언·투자 지시 금지. 5~7문장, 쉽고 따뜻한 존댓말. 한자·전문용어 금지.\n' +
      '6) 사용자가 말하지 않은 사실을 지어내지 않는다.\n' +
      '평문으로만 답한다(JSON·제목·목록 기호 금지).';
  }
  function mindQuote(text) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    if (s.length < 4 || s.length > 42) return '';
    return s.replace(/[.!?~ㅋㅎ]+$/, '');
  }
  function mindTagsOf(text) {
    var s = String(text || '');
    var out = [];
    MIND_TAGS.forEach(function (t) { if (t.re.test(s)) out.push(t.k); });
    return out;
  }
  function mindRulesCoach(text) {
    var tags = mindTagsOf(text), T = MIND_TONE[tags[0]] || MIND_TONE.generic;
    var q = mindQuote(text), out = [];
    out.push((q ? '「' + q + '」 — 그 말에 마음이 많이 담겨 있네요.\n' : '') + T.feel);
    out.push(T.view);
    out.push('이렇게 말해 보시면 어떨까요.\n' + T.line);
    out.push(T.step);
    out.push(T.ask);
    return out.join('\n\n');
  }
  function mindRulesSaju(text) {
    var tags = mindTagsOf(text), T = MIND_TONE[tags[0]] || MIND_TONE.generic;
    var t = sajuToday(), c = sajuCache(), L = (c && c.lines) || sajuLines(t);
    var q = mindQuote(text), out = [];
    out.push((q ? '「' + q + '」 — 오늘 흐름과 같이 놓고 보면 조금 가벼워질 수 있어요.' : '오늘 흐름과 같이 놓고 볼게요.'));
    var rels2 = t.rels.map(function (r) { return r.rel; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join('·');
    out.push('오늘의 결은 ' + (SIP_PLAIN[t.stemSip] || '차분한 날') + '입니다.' + (rels2 ? ' 관계에서는 ' + rels2 + ' 자리가 걸려 있어요.' : ''));
    out.push(L.cond);
    out.push('기운으로 보면 ' + T.saju.replace(/^오늘은\s*/, ''));
    out.push('오늘의 마음가짐 — ' + T.aim + '\n작은 행동 — ' + (T.act || T.step));
    out.push('사주는 정답을 맞히는 도구가 아니에요. 오늘 마음을 조금 가볍게 두는 참고로만 써 주세요.');
    return out.join('\n\n');
  }
  function mindRules(text) {
    return mindStore().who === 'saju' ? mindRulesSaju(text) : mindRulesCoach(text);
  }
  /* 🧠 상담 장면 — content-ai 의 mentalist_coach 에 넘길 최소 장면값 */
  var MIND_SCENE = {
    present: { title: '발표·보고를 앞둔 긴장', scene: '발표·보고 자리', them: '청중과 상사', goal: '하고 싶은 말을 끝까지 전하기' },
    boss: { title: '상사와의 갈등', scene: '회의·보고', them: '팀장·상사', goal: '내 의견을 확인받기' },
    colleague: { title: '동료와의 역할 갈등', scene: '협업 자리', them: '동료', goal: '역할 경계를 맞추기' },
    burnout: { title: '지침·무기력', scene: '일상', them: '나', goal: '덜 소모하며 회복하기' },
    family: { title: '가족과의 서운함', scene: '집', them: '배우자·가족', goal: '서운함을 전하고 듣기' },
    mistake: { title: '실수 보고', scene: '업무 보고', them: '상사', goal: '복구와 재발방지를 알리기' },
    money: { title: '돈 걱정', scene: '가계', them: '나·가족', goal: '숫자를 확인하기' },
    decision: { title: '결정이 안 서는 고민', scene: '선택의 자리', them: '나', goal: '기준을 세우기' },
    generic: { title: '마음 나누기', scene: '일상', them: '나', goal: '마음을 정리하기' }
  };
  function mindPostJson(url, body, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 22000);
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
      .then(function (r) {
        clearTimeout(timer);
        return r.json().then(function (j) {
          if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.reason)) || ('HTTP ' + r.status));
          return j;
        });
      }, function (e) {
        clearTimeout(timer);
        if (e && e.name === 'AbortError') throw new Error('요청 시간 초과(' + Math.round((ms || 22000) / 1000) + '초)');
        throw e;
      });
  }
  function mindSajuPrefix() {
    var t = sajuToday(), c = sajuCache(), L = (c && c.lines) || sajuLines(t);
    var rels = t.rels.map(function (r) { return r.rel; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join('·');
    return '오늘의 결은 ' + (SIP_PLAIN[t.stemSip] || '차분한 날') + '입니다.' +
      (rels ? ' 관계에서는 ' + rels + ' 자리가 걸려 있어요.' : '') +
      '\n' + L.cond;
  }
  function mindCoachFormat(d, text) {
    var who = mindStore().who, tags = mindTagsOf(text), T = MIND_TONE[tags[0]] || MIND_TONE.generic;
    var risky = (d.risky || [])[0] || null;
    var better = (d.better || []).filter(Boolean).slice(0, 2);
    var out = [];
    if (who === 'saju') {
      out.push(mindSajuPrefix());
      out.push('기운으로 보면 ' + T.saju.replace(/^오늘은\s*/, ''));
      if (better.length) out.push('한마디로 이렇게 말해 보세요.\n· ' + better[0]);
      if (d.tip) out.push('마음가짐 — ' + d.tip);
      out.push('사주는 정답을 맞히는 도구가 아니에요. 오늘 마음을 조금 가볍게 두는 참고로만 써 주세요.');
      return out.join('\n\n');
    }
    /* 상대가 있는 이야기(상사·동료·발표·가족·실수)에만 '그대로 전하면 이렇게 들립니다'를 붙인다.
       혼자 털어놓는 이야기(지침·결정·돈)에 붙이면 말이 이상해진다. */
    var hasCounterpart = tags.some(function (k) { return ['boss', 'colleague', 'present', 'family', 'mistake'].indexOf(k) >= 0; });
    out.push(T.feel);
    if (hasCounterpart && risky && risky.why) {
      var rq = String(risky.quote || '').replace(/^"|"$/g, '').slice(0, 60);
      out.push((rq ? '지금 하신 「' + rq + '」, 그대로 전하면 ' : '지금 하신 그 말, 그대로 전하면 ') + '상대에게는 이렇게 들릴 수 있어요 — ' + risky.why);
    }
    if (better.length) out.push((hasCounterpart ? '이렇게 말해 보시면 어떨까요.' : '오늘 이렇게 말해 보시면 어떨까요.') + '\n' + better.map(function (x) { return '· ' + x; }).join('\n'));
    if (!hasCounterpart && T.act) out.push('작은 행동 — ' + T.act);
    if (d.tip) out.push('코치 한마디 — ' + d.tip);
    if (hasCounterpart && d.next && String(d.next).length <= 240) out.push('이어질 대화 예시\n' + d.next);
    return out.join('\n\n');
  }
  function mindGemini(text) {
    return geminiText(mindPrompt(text), 'mind').then(function (t) {
      var s = String(t || '').trim().replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim();
      if (s.length < 20) throw new Error('empty-response');
      return { text: s, src: 'AI' };
    });
  }
  /* 1순위 content-ai(mentalist_coach) → 2순위 이 브라우저 Gemini 키 → 3순위 규칙 상담 */
  function mindAsk(text) {
    var tags = mindTagsOf(text), sc = MIND_SCENE[tags[0]] || MIND_SCENE.generic;
    var body = {
      action: 'mentalist_coach', level: '2',
      scenario: { title: sc.title, scene: sc.scene, them: sc.them, goal: sc.goal, hint: '', good: [] },
      line: String(text || '').slice(0, 300)
    };
    return mindPostJson('https://fox-api.hwen21c.workers.dev/api/content-ai', body, 24000).then(function (j) {
      var d = (j && (j.data || j)) || null;
      if (!d) throw new Error('empty-coach');
      var formatted = mindCoachFormat(d, text);
      if (!formatted || formatted.length < 20) throw new Error('empty-coach');
      return { text: formatted, src: 'AI' };
    }).catch(function (e1) {
      return mindGemini(text).catch(function (e2) {
        return { text: mindRules(text), src: '규칙', err: shortErr(e1) };
      });
    });
  }
  function mindRespond(text) {
    var flow = mindFlowStep(text);
    if (flow) {
      mindTyping(true);
      setTimeout(function () { mindTyping(false); mindPush('c', flow.text, '가이드'); }, 260);
      return;
    }
    mindTyping(true);
    mindAsk(text).then(function (r) {
      mindTyping(false);
      mindPush('c', r.text, r.src);
      if (r.err) toast('지금은 규칙으로 다듬은 답을 드렸어요 (' + r.err + ').', 3200);
    }).catch(function () {
      mindTyping(false);
      mindPush('c', mindRules(text), '규칙');
    });
  }
  function mindSend() {
    var ta = $('#mindInput'); if (!ta) return;
    var txt = String(ta.value || '').replace(/\s+$/, '');
    if (!txt.trim()) { toast('하고 싶은 이야기를 한 줄 적어 주세요.'); return; }
    ta.value = '';
    mindPush('me', txt.trim());
    mindRespond(txt.trim());
  }

  /* ── 고민 정리 3질문 (대화로 이어지는 3단계) ── */
  function mind3qStart() {
    var th = mindThread();
    th.flow = { k: '3q', step: 0, answers: [] };
    mindSave();
    mindPush('c', '복잡한 고민은 세 칸으로 나누면 정리가 됩니다. 한 번에 하나씩, 편하게 답해 주세요.\n\n' +
      '1) 사실 — 지금 실제로 일어난 일은 무엇인가요? (해석 말고 사실만)', '가이드');
    var ta = $('#mindInput'); if (ta) ta.focus();
  }
  function mindFlowStep(text) {
    var th = mindThread(), f = th.flow;
    if (!f || f.k !== '3q') return null;
    f.answers.push(String(text || '').slice(0, 160));
    f.step++;
    if (f.step === 1) {
      mindSave();
      return { text: '잘 적어 주셨어요. 사실과 내 해석을 갈라 두는 것만으로도 마음이 조금 가벼워집니다.\n\n' +
        '2) 내 몫 — 그중 내가 바꿀 수 있는 건 무엇인가요?' };
    }
    if (f.step === 2) {
      mindSave();
      return { text: '좋습니다. 바꿀 수 있는 것에 눈을 두면 힘이 덜 빠집니다.\n\n' +
        '3) 다음 한 걸음 — 24시간 안에 할 수 있는, 가장 작은 행동 하나는 무엇인가요?' };
    }
    th.flow = null; mindSave();
    var a = f.answers;
    return { text: '정리해 보면 이렇습니다.\n\n' +
      '· 사실 — ' + (a[0] || '') + '\n' +
      '· 내 몫 — ' + (a[1] || '') + '\n' +
      '· 다음 한 걸음 — ' + (a[2] || '') + '\n\n' +
      '가장 작은 것부터 오늘 안에 하나만 해 보세요. 해 보고 어땠는지 알려 주시면 같이 조정할게요.' };
  }

  /* ── 발표 전 마인드셋 ── */
  function mindPitchGuide() {
    mindPush('c', '지금부터 3분만 이렇게 해 보세요.\n\n' +
      '1) 몸 — 어깨를 한 번 올렸다가 툭 떨어뜨리고, 발바닥이 바닥에 닿는 감각을 5초 느껴 보세요.\n' +
      '2) 숨 — 코로 4초 들이쉬고 4초 참고 6초 내쉬기를 세 번. (위의 🫁 1분 호흡 진정 버튼으로 같이 할 수 있어요)\n' +
      '3) 첫 문장 — 인사부터 늘어놓지 말고 "오늘 정리해 드릴 것"으로 시작하세요. 외우지 말고 순서만 정해 두면 됩니다.\n\n' +
      '자리에 맞는 첫 마디 예시\n' +
      '· 보고: "지금부터 10분, 결정하실 것 세 가지만 말씀드리겠습니다."\n' +
      '· 면담: "오늘 말씀드리고 싶은 건 딱 하나입니다. ○○입니다."\n' +
      '· 회의: "제 의견은 결론부터 말씀드리면 ○○입니다. 이유는 두 가지입니다."\n\n' +
      '어떤 자리인지 알려 주시면 그 자리에 맞춰 첫 문장을 같이 잡아 드릴게요.', '가이드');
  }

  /* ── 1분 호흡 진정 타이머 (4초 들숨 → 4초 참기 → 6초 날숨 × 4바퀴) ── */
  function mindStagePaint() {
    var st = $('#mindStage'); if (!st) return;
    if (!brState.on && !brState.done) { st.hidden = true; st.innerHTML = ''; return; }
    st.hidden = false;
    var ph = BR_PHASES[brState.phase] || BR_PHASES[0];
    var total = ph.s, left = Math.max(0, brState.left);
    var pct = total ? (1 - left / total) : 0;
    var C = 2 * Math.PI * 34;
    st.innerHTML = '<div class="br-wrap ' + (brState.done ? 'in' : ph.k) + '">' +
      '<svg class="br-ring" viewBox="0 0 80 80" aria-hidden="true">' +
      '<circle class="br-bg" cx="40" cy="40" r="34"></circle>' +
      '<circle class="br-fg" cx="40" cy="40" r="34" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - (brState.done ? 1 : pct))).toFixed(1) + '"></circle>' +
      '</svg>' +
      '<div class="br-mid"><b>' + (brState.done ? '✓' : left) + '</b><span>' + esc(brState.done ? '마쳤어요' : ph.n) + '</span></div>' +
      '<div class="br-side"><div class="br-round">' + (brState.done ? '4바퀴 호흡 완료' : (brState.round + ' / ' + brState.rounds + ' 바퀴 · 남은 초')) + '</div>' +
      '<div class="br-tip">' + esc(brState.done ? '어깨에 힘을 한 번 풀고, 물 한 모금 드세요.' : ph.tip) + '</div>' +
      '<div><button type="button" class="btn sm" data-act="mindBreathStop">' + (brState.done ? '닫기' : '그만하기') + '</button></div></div></div>';
  }
  function breathStart() {
    brState = { on: true, done: false, round: 1, rounds: 4, phase: 0, left: BR_PHASES[0].s };
    clearInterval(brTimer);
    mindStagePaint();
    brTimer = setInterval(breathTick, 1000);
    var chips = $$('[data-act="mindBreath"]');
    chips.forEach(function (b) { b.setAttribute('aria-pressed', 'true'); });
  }
  function breathTick() {
    if (!brState.on) return;
    brState.left--;
    if (brState.left <= 0) {
      brState.phase++;
      if (brState.phase >= BR_PHASES.length) {
        brState.phase = 0; brState.round++;
        if (brState.round > brState.rounds) { breathDone(); return; }
      }
      brState.left = BR_PHASES[brState.phase].s;
    }
    mindStagePaint();
  }
  function breathDone() {
    clearInterval(brTimer); brTimer = null;
    brState.on = false; brState.done = true;
    mindStagePaint();
    $$('[data-act="mindBreath"]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
  }
  function breathStop() {
    clearInterval(brTimer); brTimer = null;
    brState.on = false; brState.done = false;
    var st = $('#mindStage'); if (st) { st.hidden = true; st.innerHTML = ''; }
    $$('[data-act="mindBreath"]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
  }

  function mindClear() {
    var who = mindStore().who;
    if (!window.confirm('이 기기에 저장된 ' + mindWho().name + ' 대화를 지울까요? 되돌릴 수 없습니다.')) return;
    state.mind[who] = { msgs: [], flow: null };
    mindSave(); render(); toast('대화를 이 기기에서 지웠습니다.');
  }

  /* ══════════════════════ 🖼 도서 표지 · 상품 이미지 ══════════════════════ */
  var IMG_CACHE = {};
  function fetchImg(kind, q, n) {
    var key = kind + '|' + n + '|' + q;
    if (IMG_CACHE[key]) return Promise.resolve(IMG_CACHE[key]);
    var u = NR_API + '/?action=img&kind=' + encodeURIComponent(kind) + '&n=' + (n || 1) + '&q=' + encodeURIComponent(q);
    return fetchJson(u, 14000).then(function (j) {
      var list = (j && j.items) || [];
      if (list.length) IMG_CACHE[key] = list;
      return list;
    }).catch(function (e) { failAdd(e); return []; });
  }
  /* 기사 제목에서 '책 제목'만 뽑아 본다 — 『』 “” ‘’ 안쪽 → 앞머리 괄호 제거 → 첫 절 */
  function bookQueryFromTitle(t) {
    var s = String(t || '');
    var m = /[『《]([^』》]{2,40})[』》]/.exec(s);
    if (m) return m[1].trim();
    m = /[“"]([^”"]{2,40})[”"]/.exec(s);
    if (m) return m[1].trim();
    m = /‘([^’]{2,40})’/.exec(s);
    if (m) return m[1].trim();
    s = s.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/^[\s\-–|]+/, '');
    s = s.split(/\s[|·]\s|\s-\s|…|\.\.\./)[0];
    s = s.replace(/(베스트셀러|신간|서평|추천도서|출간|1위|판매량|독후감|작가|저자)/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s.length >= 2 ? s.slice(0, 40) : '';
  }
  function thumbHtml(card, it, i) {
    if (!card.imgKind) return '';
    if (it.imgState === 'skip') return '';
    var cls = 'ithumb' + (card.imgKind === 'shop' ? ' sq' : '');
    var inner;
    if (it.img) inner = '<img src="' + esc(it.img) + '" alt="' + esc(it.imgTitle || it.title || '이미지') + '" loading="lazy" referrerpolicy="no-referrer" />';
    else if (it.imgState === 'none') { inner = '<span class="noimg">이미지 없음</span>'; cls += ' none'; }
    else inner = '<span class="skthumb"></span>';
    return '<div class="' + cls + '" id="th-' + esc(card.id) + '-' + i + '" title="' + esc(it.imgTitle || '') + '">' + inner + '</div>';
  }
  function dlBtn(it) {
    if (!it.img) return '';
    var nm = String(it.imgTitle || it.title || 'fox-image').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'fox-image';
    return '<button type="button" class="btn sm imgdl" data-act="imgdl" data-u="' + esc(it.img) + '" data-n="' + esc(nm) + '">⬇️ 이미지 저장</button>';
  }
  function mediaHtml(card) {
    if (!card.media || !card.media.length) return '';
    var sq = card.imgKind === 'shop';
    return '<div class="mstrip-head">' + (sq ? '🛍️' : '📚') + ' 이미지 미리보기 <span class="h">' +
      esc(card.mediaNote || (sq ? '에누리 실상품 썸네일' : '알라딘 실표지')) + '</span></div>' +
      '<div class="mstrip">' + card.media.map(function (m, i) {
        return '<div class="ms-item' + (sq ? ' sq' : '') + '">' +
          '<img src="' + esc(m.image) + '" alt="' + esc(m.title || '이미지') + '" loading="lazy" referrerpolicy="no-referrer" />' +
          '<div class="ms-t" title="' + esc(m.meta || '') + '">' + esc(m.title || '') + '</div>' +
          '<button type="button" class="btn sm" data-act="imgdl" data-u="' + esc(m.imageBig || m.image) + '" data-n="' +
          esc(String(m.title || '이미지').slice(0, 40)) + '">⬇️ 저장</button></div>';
      }).join('') + '</div>';
  }
  function patchCard(card) {
    var el = document.getElementById('card-' + card.id); if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = cardHtml(card);
    var neu = tmp.firstChild;
    if (neu) el.parentNode.replaceChild(neu, el);
  }
  /* 카드의 항목마다 실제 표지/상품 이미지를 붙인다 — 못 찾으면 '이미지 없음'으로 정직하게 둔다 */
  function attachImages(cardId, kind, stripQuery) {
    var card = state.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return;
    card.imgKind = kind;
    if (stripQuery) {
      fetchImg(kind, stripQuery, kind === 'shop' ? 6 : 6).then(function (list) {
        if (!list.length) return;
        card.media = list.slice(0, 6);
        card.mediaNote = (list[0].sourceName || (kind === 'shop' ? '에누리' : '알라딘')) + ' 실측';
        saveCards(); patchCard(card);
      });
    }
    var queue = [], BOOK_SIG = /[『《][^』》]{2,}[』》]|[“"‘][^”"’]{2,}[”"’]|책|도서|서적|서평|신간|저자|작가|출간|베스트셀러|독후감/;
    (card.items || []).forEach(function (it) {
      if (!it || it.img) return;
      var lookable = kind === 'shop' ? true : BOOK_SIG.test(String(it.title || ''));
      if (lookable && queue.length < 4) queue.push(it);
      else if (!it.imgState) it.imgState = 'skip';   /* 조회하지 않는 항목 — 썸네일 자리를 만들지 않는다 */
    });
    var run = function () {
      var it = queue.shift();
      if (!it) return;
      var q = kind === 'shop' ? String(it.title || '').slice(0, 40) : bookQueryFromTitle(it.title);
      if (!q || q.length < 2) { it.imgState = 'none'; return run(); }
      fetchImg(kind, q, 1).then(function (list) {
        if (list && list.length) {
          it.img = list[0].imageBig || list[0].image;
          it.imgTitle = list[0].title;
        } else { it.imgState = 'none'; }
        saveCards(); patchCard(card);
        setTimeout(run, 120);
      });
    };
    setTimeout(run, 200);
  }

  function imgDownload(u, name) {
    var url = safeUrl(u);
    if (!url) { toast('이미지 주소를 확인하지 못했습니다.'); return; }
    var base = String(name || 'fox-image').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'fox-image';
    var ext = (/\.(jpe?g|png|webp|gif)$/i.exec(url) || [])[1] || 'jpg';
    var purl = NR_API + '/?action=img-proxy&url=' + encodeURIComponent(url) + '&name=' + encodeURIComponent(base + '.' + ext);
    toast('이미지를 저장하는 중…', 1200);
    fetch(purl, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.blob();
    }).then(function (blob) {
      var obj = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = obj; a.download = base + '.' + ext;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(obj); }, 5000);
      toast('⬇️ 이미지를 저장했습니다 — ' + (base.length > 22 ? base.slice(0, 22) + '…' : base));
    }).catch(function (e) {
      toast('저장이 막혀 새 탭으로 엽니다 (' + shortErr(e) + ') — 길게 눌러 저장해 주세요.', 4000);
      try { window.open(url, '_blank', 'noopener'); } catch (err) {}
    });
  }

  /* 사무실 그림이 쓰는 상태 함수(방 상태·결재 대기) */
  var OFENV = {
    info: function (k) { return nodeInfo(k); },
    pending: function () { return pendingN(); }
  };

  /* ══════════════════════ 🏢 폭스 컴퍼니 사무실 (사무실 보기) ══════════════════════
     · 지브리풍(따뜻한 수채) 단면도 한 장(images/fox-office-bg.webp)을 배경으로 깔고,
       그 위에 방 클릭 영역·부서 이름표·말풍선·복도 여우를 얹는다. (그림은 글자 없는 일러스트)
     · 좌 4방 + 우 4방 + 가운데 복도 좌표는 그림(1254×1254)에서 실측한 비율(%)이다.
       그림을 갈아 끼우면 ROOM 좌표를 새 그림에 맞춰 다시 잰다.
     · 방 상태(작업/결재/완료)는 nodeInfo() 를 그대로 쓰고, 말풍선은 OF.tick() 이 3개 이하로 돌린다. */
  var OF = (function () {
    var BG = 'images/fox-office-bg.webp?v=1207ghibli1';
    var BGW = 1672, BGH = 941; /* 16:9 와이드 단면도 — 좌 4방 · 가운데 세로 복도 · 우 4방 */
    /* 그림 속 방 사각형 — %, 왼쪽 위 기준 (좌열 0.9~43.3% · 복도 44.2~56.0% · 우열 57.2~99.3%)
       각 방의 top 은 위충과의 경계선(벽) 한가운데라서, 명찰을 top:0 에 얹으면 경계선 위에 놓인다. */
    var ROOM = {
      secretary: { l: 0.9, t: 0.6, w: 42.4, h: 27.6, nt: 1 },  /* 좌1 인사팀 — 회의 테이블·서류함 */
      tech: { l: 0.9, t: 28.2, w: 42.4, h: 22.7 },             /* 좌2 인재개발팀 — 교육용 PC·화이트보드 */
      research: { l: 0.9, t: 50.9, w: 42.4, h: 21.5 },         /* 좌3 트렌드 조사팀 — 스크랩 보드·돋보기·차트 */
      content: { l: 0.9, t: 72.4, w: 42.4, h: 26.4 },          /* 좌4 미디어 기획팀 — 스토리보드·촬영·편집 */
      economy: { l: 57.2, t: 0.6, w: 42.1, h: 27.6, nt: 1 },   /* 우1 금융분석팀 — 캔들차트 벽·모니터 */
      sales: { l: 57.2, t: 28.2, w: 42.1, h: 22.7 },           /* 우2 영업부 — 응접·커피·휴게 코너 */
      deep: { l: 57.2, t: 50.9, w: 42.1, h: 21.5 },            /* 우3 심층 분석팀 — 서가·현미경·서류 더미 */
      verify: { l: 57.2, t: 72.4, w: 42.1, h: 26.4 }           /* 우4 품질검증팀 — 체크리스트 보드·도장 */
    };
    var R = {
      secretary: { name: '인사팀', icon: '📋' },
      economy: { name: '금융분석팀', icon: '📈' },
      tech: { name: '인재개발팀', icon: '🧪' },
      sales: { name: '영업부', icon: '🤝' },
      research: { name: '트렌드 조사팀', icon: '🔎' },
      deep: { name: '심층 분석팀', icon: '🔬' },
      content: { name: '미디어 기획팀', icon: '✍️' },
      verify: { name: '품질검증팀', icon: '🔍' }
    };

    /* ── 방 상태·말풍선 ─────────────────────────────────────── */
    function stOf(k) {
      try {
        var i = OFENV.info(k);
        var tx = String(i.tx || '').replace(/\s+/g, ' ').trim();
        return { st: i.st || 'idle', tx: tx, need: !!i.need };
      } catch (e) { return { st: 'idle', tx: '', need: false }; }
    }
    var FUN = {
      secretary: ['결재 서류 어디 갔지… 📄', '오늘도 화이팅! 💪', '커피 수혈 중 ☕', '집에 가고 싶다... 🌙'],
      economy: ['이거 대박인데? 🔥', '지수 보는 중 📈', '오늘 마감 화이팅! 💪', '숫자가 안 맞아… 🤔'],
      tech: ['새 교재 좋은데? 📚', '실습 또 실패… 😅', '집중! 집중! 🎯', '잠깐 스트레칭~ 🙆'],
      sales: ['영업은 발로 뛴다! 👟', '이번엔 될 거야 🤝', '커피 한 잔 더 ☕', '집에 가고 싶다... 🌙'],
      research: ['기사 하나 더 찾자 🔎', '이 키워드 뜬다! ✨', '스크랩 완료~ 📌', '눈이 침침해… 👓'],
      deep: ['근거가 부족해 🧐', '자료 다시 봐야지 📚', '집중 모드 ON 🔬', '숫자 다시 확인 🔢'],
      content: ['제목이 안 떠올라 ✍️', '이 얘기 좋다! 💡', '오늘 마감 화이팅! 🎬', '컷 다시 봐야겠다 🎞️'],
      verify: ['여기 틀렸어요! ❗', '100점 가자! ✅', '2차 보완 중~ 🔁', '이건 좀 아니지 않아? 🤨'],
      corridor: ['열심히 해야지~', '커피 수혈 중☕', '집에 가고 싶다...', '서류 전달하러~', '잠깐 스트레칭~', '오 이거 대박인데?'],
      mind: ['마음이 복잡하면 놀러 오세요', '차 한 잔 하고 가요~', '오늘도 수고했어요']
    };
    var ORDER = ['secretary', 'economy', 'tech', 'sales', 'research', 'deep', 'content', 'verify'];

    /* ── 복도 여우 — 픽셀 스프라이트를 지브리풍 수채 여우로 교체 ─────────
       · 배경 그림(따뜻한 수채 단면도)과 같은 톤: 부드러운 곡선, 크림/주황, 붓터치 음영
       · 그룹별 CSS 모션: 꼬리 살랑(ofx-tail) · 귀 쫑긋(ofx-ear) · 걷기 바운스(ofx-bob) · 눈 깜빡임 */
    var OFX_SEQ = 0;
    function foxSvg() {
      var id = 'ofx' + (++OFX_SEQ);
      return '<svg viewBox="0 0 36 46" aria-hidden="true" focusable="false">' +
        '<defs>' +
          '<radialGradient id="' + id + 'f" cx="44%" cy="28%" r="80%">' +
            '<stop offset="0%" stop-color="#FCC98B"/><stop offset="52%" stop-color="#EE9A4A"/><stop offset="100%" stop-color="#D3742C"/>' +
          '</radialGradient>' +
          '<linearGradient id="' + id + 'c" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0%" stop-color="#FFFBF0"/><stop offset="100%" stop-color="#F2DDBA"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<ellipse cx="18" cy="44.4" rx="9.8" ry="1.8" fill="#2B1B0E" opacity=".22"/>' +
        /* 꼬리 — 몸 뒤에서 살랑살랑 (끝은 크림색) */
        '<g class="ofx-tail">' +
          '<ellipse cx="27.6" cy="32.2" rx="7.7" ry="3.9" transform="rotate(-27 27.6 32.2)" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".55" stroke-opacity=".7"/>' +
          '<path d="M27.6 35.8c2.4-.2 4.5-1.7 5.5-3.9.7 1.6.3 3.5-1 4.7-1.2 1.2-3 1.4-4.5.8z" fill="url(#' + id + 'f)" opacity=".5"/>' +
          '<ellipse cx="33.0" cy="28.5" rx="2.3" ry="2.4" transform="rotate(-30 33 28.5)" fill="url(#' + id + 'c)"/>' +
        '</g>' +
        '<g class="ofx-bob">' +
          /* 다리 · 발 */
          '<rect x="13.9" y="33.4" width="3.9" height="9.4" rx="1.85" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".55" stroke-opacity=".6"/>' +
          '<rect x="18.2" y="33.4" width="3.9" height="9.4" rx="1.85" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".55" stroke-opacity=".6"/>' +
          '<ellipse cx="15.85" cy="42.9" rx="2.7" ry="1.6" fill="#4B2E19"/>' +
          '<ellipse cx="20.15" cy="42.9" rx="2.7" ry="1.6" fill="#4B2E19"/>' +
          /* 몸통 — 둥근 배 */
          '<path d="M11.4 24.9c0-3.2 2.9-5.2 6.6-5.2s6.6 2 6.6 5.2l-.3 8.8c-.1 2.4-2 4.2-4.4 4.2h-3.8c-2.4 0-4.3-1.8-4.4-4.2z" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".55" stroke-opacity=".6"/>' +
          '<ellipse cx="18" cy="31.4" rx="3.9" ry="4.7" fill="url(#' + id + 'c)"/>' +
          /* 팔 · 앞발 */
          '<ellipse cx="12.4" cy="27.4" rx="2" ry="2.7" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".5" stroke-opacity=".6"/>' +
          '<ellipse cx="23.6" cy="27.4" rx="2" ry="2.7" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".5" stroke-opacity=".6"/>' +
          '<ellipse cx="12.4" cy="29" rx="1.45" ry="1.25" fill="url(#' + id + 'c)"/>' +
          '<ellipse cx="23.6" cy="29" rx="1.45" ry="1.25" fill="url(#' + id + 'c)"/>' +
          /* 머리 */
          '<g class="ofx-head">' +
            '<g class="ofx-ear-l"><path d="M12.6 10.6 10.4 3.1 16.9 7.2z" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".6" stroke-linejoin="round"/>' +
              '<path d="M12.9 9.6 11.6 5.7 15 7.8z" fill="#F7CBA6"/></g>' +
            '<g class="ofx-ear-r"><path d="M23.4 10.6 25.6 3.1 19.1 7.2z" fill="url(#' + id + 'f)" stroke="#A24E19" stroke-width=".6" stroke-linejoin="round"/>' +
              '<path d="M23.1 9.6 24.4 5.7 21 7.8z" fill="#F7CBA6"/></g>' +
            '<path d="M18 8.2c4.7 0 7.9 3.4 7.9 7.5 0 1.8-.5 3.3-1.4 4.5l1.5 1.3-2.8-.3c-1.4 1-3.2 1.5-5.2 1.5s-3.8-.5-5.2-1.5l-2.8.3 1.5-1.3c-.9-1.2-1.4-2.7-1.4-4.5 0-4.1 3.2-7.5 7.9-7.5z" fill="url(#' + id + 'f)" stroke="#C1652A" stroke-width=".55" stroke-opacity=".55"/>' +
            '<path d="M18 20.6c-1.9 0-3.6-.5-4.8-1.4-1.1-.8-1.9-2-2.2-3.3l2.4 1.2 1.1-1.4 2.4 1.5 2.4-1.5 1.1 1.4 2.4-1.2c-.3 1.3-1.1 2.5-2.2 3.3-1.2.9-2.9 1.4-4.8 1.4z" fill="url(#' + id + 'c)" opacity=".95"/>' +
            '<ellipse cx="18" cy="18.3" rx="4.4" ry="3.1" fill="url(#' + id + 'c)"/>' +
            '<ellipse cx="18" cy="16.8" rx="1.1" ry=".85" fill="#4A2C1A"/>' +
            '<path d="M18 17.8v1.1" stroke="#7A4A2A" stroke-width=".55" stroke-linecap="round"/>' +
            '<path d="M18 18.9c-.5.6-1.2.6-1.7.2M18 18.9c.5.6 1.2.6 1.7.2" stroke="#7A4A2A" stroke-width=".55" fill="none" stroke-linecap="round"/>' +
            '<g class="ofx-eye-l"><ellipse cx="14.8" cy="14.1" rx="1.2" ry="1.4" fill="#3A2413"/><circle cx="14.5" cy="13.7" r=".42" fill="#FFF8EA"/></g>' +
            '<g class="ofx-eye-r"><ellipse cx="21.2" cy="14.1" rx="1.2" ry="1.4" fill="#3A2413"/><circle cx="20.9" cy="13.7" r=".42" fill="#FFF8EA"/></g>' +
            '<ellipse cx="12.4" cy="16.8" rx="1.6" ry=".95" fill="#EF7F55" opacity=".26"/>' +
            '<ellipse cx="23.6" cy="16.8" rx="1.6" ry=".95" fill="#EF7F55" opacity=".26"/>' +
          '</g>' +
        '</g>' +
        '</svg>';
    }

    /* ── 지브리풍 미니 직원 — 따뜻한 갈색·크림·네이비·올리브 옷차림 ──────
       a: 서류를 안은 막내 · b: 커피 머그 · c: 수첩에 메모하며 끄덕임 */
    var STAFF_C = {
      a: { hair: '#3E2A1A', coat: '#4E6A55', pants: '#3B342C', skin: '#F3C79C', shoe: '#2E261E', prop: 'papers' },
      b: { hair: '#7A4A2E', coat: '#7C4636', pants: '#33302B', skin: '#F6D2AC', shoe: '#2B241D', prop: 'mug' },
      c: { hair: '#2F2A25', coat: '#35506B', pants: '#3B3A36', skin: '#EFC195', shoe: '#2A251F', prop: 'pad' }
    };
    function staffSvg(v) {
      var c = STAFF_C[v] || STAFF_C.a, prop = '';
      if (c.prop === 'papers') {
        prop = '<g class="os-arm">' +
          '<path d="M20.2 25.4c1.8.6 2.6 1.7 2.4 3.1" stroke="' + c.coat + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
          '<g transform="rotate(-7 21 28.6)">' +
            '<rect x="16.9" y="26.1" width="8.4" height="5.2" rx=".8" fill="#FCF4E4" stroke="#C9B896" stroke-width=".5"/>' +
            '<rect x="17.5" y="25.6" width="7.4" height="4.4" rx=".7" fill="#FFFBF1" stroke="#C9B896" stroke-width=".5"/>' +
            '<path d="M18.6 27.1h4.6M18.6 28.5h3.8" stroke="#CBBBA0" stroke-width=".55" stroke-linecap="round"/>' +
          '</g>' +
          '<circle cx="24.2" cy="29.8" r="1.5" fill="' + c.skin + '"/>' +
        '</g>';
      } else if (c.prop === 'mug') {
        prop = '<g class="os-arm">' +
          '<path d="M20.3 25.6c1.9.4 2.9 1.4 2.9 2.9" stroke="' + c.coat + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
          '<path d="M21.4 27.6h4.6v3.6c0 .8-.7 1.5-1.5 1.5h-1.6c-.8 0-1.5-.7-1.5-1.5z" fill="#FFFCF3" stroke="#CDBB9C" stroke-width=".55"/>' +
          '<path d="M26 28.4h1.1c.7 0 1.2.5 1.2 1.2s-.5 1.2-1.2 1.2H26" fill="none" stroke="#CDBB9C" stroke-width=".6"/>' +
          '<path d="M22.1 29.2h3.2" stroke="#DCCBB0" stroke-width=".55"/>' +
          '<circle cx="25.9" cy="31.1" r="1.5" fill="' + c.skin + '"/>' +
        '</g>';
      } else {
        prop = '<g class="os-arm">' +
          '<path d="M20.2 25.6c1.9.5 2.7 1.6 2.6 3" stroke="' + c.coat + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
          '<g transform="rotate(8 21 29)">' +
            '<rect x="17.4" y="26.6" width="7.4" height="5.2" rx=".7" fill="#FBF3E2" stroke="#C9B896" stroke-width=".5"/>' +
            '<path d="M18.6 28.2h4.6M18.6 29.6h3.4" stroke="#BFAE92" stroke-width=".55" stroke-linecap="round"/>' +
          '</g>' +
          '<path d="M23.6 30.4l2.5-1.9" stroke="#C08B4E" stroke-width=".9" stroke-linecap="round"/>' +
          '<circle cx="23.4" cy="31.7" r="1.4" fill="' + c.skin + '"/>' +
        '</g>';
      }
      return '<svg viewBox="0 0 30 48" aria-hidden="true" focusable="false">' +
        '<ellipse cx="15" cy="46.6" rx="7.6" ry="1.6" fill="#2B1B0E" opacity=".22"/>' +
        '<g class="os-bob">' +
          '<rect x="11.4" y="32.4" width="3" height="11.2" rx="1.3" fill="' + c.pants + '"/>' +
          '<rect x="15.8" y="32.4" width="3" height="11.2" rx="1.3" fill="' + c.pants + '"/>' +
          '<ellipse cx="12.9" cy="44.2" rx="2.2" ry="1.5" fill="' + c.shoe + '"/>' +
          '<ellipse cx="17.4" cy="44.2" rx="2.2" ry="1.5" fill="' + c.shoe + '"/>' +
          '<path d="M9.4 23.2c0-1.9 2.5-3 5.6-3s5.6 1.1 5.6 3l1.1 8.6c.2 1.9-1.3 3.4-3.2 3.4h-6.9c-1.9 0-3.4-1.5-3.2-3.4z" fill="' + c.coat + '"/>' +
          '<path d="M13.1 20.4h3.8l.9 3.2-2.8 2.3-2.8-2.3z" fill="#FFF8EA" opacity=".95"/>' +
          '<path d="M15 23.9v9.6" stroke="#00000022" stroke-width=".7"/>' +
          '<ellipse cx="8.6" cy="29.4" rx="1.75" ry="3.1" fill="' + c.coat + '"/>' +
          '<circle cx="8.3" cy="32.2" r="1.3" fill="' + c.skin + '"/>' +
          prop +
          '<g class="os-head">' +
            '<path d="M14.9 20.2v2" stroke="' + c.skin + '" stroke-width="1.6"/>' +
            '<ellipse cx="15" cy="14.9" rx="6.4" ry="6.8" fill="' + c.skin + '"/>' +
            '<path d="M8.4 15.4c-.7-5.1 2.3-9.2 6.6-9.2s7.3 4.1 6.6 9.2c-.9-3.1-1.9-4.3-3-4.8-1 1.8-2.8 2.7-4.8 2.5-1.7-.2-2.9-1.1-3.5-2.5-1.2.7-1.8 2.4-1.9 4.8z" fill="' + c.hair + '"/>' +
            '<path d="M8.6 14.2c-.7 2.6-.5 4.5.5 5.9-.4-2.1-.2-4 .7-5.4zM21.4 14.2c.7 2.6.5 4.5-.5 5.9.4-2.1.2-4-.7-5.4z" fill="' + c.hair + '"/>' +
            '<circle cx="12.6" cy="15.4" r=".95" fill="#2A1D10"/><circle cx="17.4" cy="15.4" r=".95" fill="#2A1D10"/>' +
            '<circle cx="12.85" cy="15.1" r=".3" fill="#FFF"/><circle cx="17.65" cy="15.1" r=".3" fill="#FFF"/>' +
            '<path d="M14.3 18.6c.4.5 1 .5 1.4 0" stroke="#8A5A3A" stroke-width=".65" fill="none" stroke-linecap="round"/>' +
            '<ellipse cx="11.4" cy="17.4" rx="1.05" ry=".65" fill="#E58E75" opacity=".3"/>' +
            '<ellipse cx="18.6" cy="17.4" rx="1.05" ry=".65" fill="#E58E75" opacity=".3"/>' +
          '</g>' +
        '</g>' +
        '</svg>';
    }

    /* ── 방별 환경 모션 조각 ─────────────────────────────────── */
    function oam(kind, l, t, w, h, inner, cls) {
      return '<i class="oam oam-' + kind + (cls ? ' ' + cls : '') + '" style="left:' + l + '%;top:' + t + '%' +
        (w ? ';width:' + w + '%' : '') + (h ? ';height:' + h + '%' : '') + '">' + (inner || '') + '</i>';
    }
    var STEAM_SVG = '<svg viewBox="0 0 20 26" preserveAspectRatio="xMidYMax meet">' +
      '<path d="M6.5 25c-3-2.4 3.4-4.2 0-7.6s3.4-5.2 0-8.4"/>' +
      '<path d="M11 25c-3-2.4 3.4-4.2 0-7.6s3.4-5.2 0-8.4"/>' +
      '<path d="M15.4 24c-2.6-2 2.8-3.6 0-6.4s2.8-4.4 0-7.2"/></svg>';
    var SPARK_SVG = '<svg viewBox="0 0 20 20"><path d="M10 1.4c.9 4.6 2.4 6.1 7 7-4.6.9-6.1 2.4-7 7-.9-4.6-2.4-6.1-7-7 4.6-.9 6.1-2.4 7-7z"/></svg>';
    var TICK_SVG = '<svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet"><path d="M5 13.6l4.4 4.4L19 7.6"/></svg>';

    /* 방마다 앉히는 모션 — 배경 그림 속 실제 소품 위치(%)에 맞춰 두었다 */
    var DECOR = [
      ['secretary',
        oam('steam', 16.9, 14.9, 3.2, 5.7, STEAM_SVG) +
        oam('steam', 23.4, 15.2, 3.0, 5.3, STEAM_SVG)],
      ['economy',
        oam('scan', 63.0, 2.3, 25.8, 13.5, '<b></b>') +
        oam('dot', 65.4, 8.4, 0, 0, '', 'up') +
        oam('dot', 68.1, 6.1, 0, 0, '', 'dn') +
        oam('dot', 70.7, 9.6, 0, 0, '', 'up') +
        oam('dot', 73.5, 5.3, 0, 0, '', 'dn') +
        oam('dot', 76.3, 8.1, 0, 0, '', 'up') +
        oam('dot', 79.7, 10.2, 0, 0, '', 'dn') +
        oam('dot', 83.1, 6.7, 0, 0, '', 'up') +
        oam('dot', 85.9, 9.1, 0, 0, '', 'dn')],
      ['tech',
        oam('spark', 11.6, 30.6, 1.7, 3.0, SPARK_SVG) +
        oam('spark', 15.9, 33.9, 1.5, 2.7, SPARK_SVG)],
      ['sales',
        oam('steam', 88.4, 41.6, 3.0, 5.2, STEAM_SVG) +
        oam('spark', 80.9, 43.4, 1.9, 3.3, SPARK_SVG) +
        oam('spark', 82.4, 42.2, 1.5, 2.7, SPARK_SVG)],
      ['research',
        oam('spark', 23.9, 57.8, 1.9, 3.3, SPARK_SVG) +
        oam('spark', 28.7, 59.6, 1.6, 2.8, SPARK_SVG) +
        oam('spark', 26.2, 65.5, 1.5, 2.6, SPARK_SVG)],
      ['deep',
        oam('spark', 74.4, 62.9, 1.8, 3.1, SPARK_SVG) +
        oam('spark', 79.1, 66.2, 1.5, 2.6, SPARK_SVG)],
      ['content',
        oam('glow', -2.0, 74.8, 11.5, 10.4) +
        oam('glow', 28.8, 72.4, 11.5, 10.4) +
        '<span class="oam-rec" style="left:2.0%;top:73.3%"><i></i>REC</span>'],
      ['verify',
        oam('tick', 75.7, 79.4, 2.0, 3.3, TICK_SVG) +
        oam('spark', 77.2, 86.4, 1.7, 3.0, SPARK_SVG)]
    ];

    /* 미니 직원 3명 — 배경 인물이 없는 빈 자리(복도 왼쪽 레인·영업부 빈 바닥)에만 */
    var STAFF = [
      '<span class="ostaff os-a" aria-hidden="true">' + staffSvg('a') + '</span>',
      '<span class="ostaff os-b" aria-hidden="true">' + staffSvg('b') + '</span>',
      '<span class="ostaff os-c" aria-hidden="true">' + staffSvg('c') + '</span>'
    ].join('');

    function decorHtml() {
      return DECOR.map(function (d) { return '<span class="oamset" data-k="' + d[0] + '">' + d[1] + '</span>'; }).join('');
    }

    function roomHtml(k) {
      var r0 = R[k], g = ROOM[k], s = stOf(k);
      return '<button type="button" class="oroom" data-act="go" data-tab="' + k + '" data-k="' + k + '" data-st="' + s.st + '"' +
        ' style="left:' + g.l + '%;top:' + g.t + '%;width:' + g.w + '%;height:' + g.h + '%"' +
        ' aria-label="' + esc(r0.name) + ' 방 — 누르면 ' + esc(r0.name) + ' 탭으로 이동"' +
        ' title="' + esc(r0.name) + ' · ' + esc(s.tx || '대기') + '">' +
        '<b class="oambusy"></b>' +
        '<span class="oname' + (g.nt ? ' ntop' : '') + '"><i>' + r0.icon + '</i>' + esc(r0.name) + '<b class="odot"></b></span>' +
        '<span class="obub" data-bub="' + k + '"></span>' +
        '</button>';
    }

    function html() {
      var left = ['secretary', 'tech', 'research', 'content'], right = ['economy', 'sales', 'deep', 'verify'];
      var pend = 0; try { pend = OFENV.pending() || 0; } catch (e) { pend = 0; }
      return '<div class="ofwrap" id="foxOffice">' +
        '<div class="ofstage">' +
        '<img class="ofbg" src="' + BG + '" width="' + BGW + '" height="' + BGH + '" decoding="async" draggable="false"' +
        ' alt="폭스 컴퍼니 오피스 단면도 — 좌우 4층 여덟 개 부서 방과 가운데 복도" />' +
        '<div class="ofsign"><span><b>🦊 FOX COMPANY</b><i> · 24시간 AI 오피스</i></span></div>' +
        left.map(roomHtml).join('') + right.map(roomHtml).join('') +
        '<span class="olife" aria-hidden="true">' + decorHtml() + STAFF +
        '<span class="ofox">' + foxSvg() + '</span></span>' +
        '<span class="obub corr" data-bub="corridor"></span>' +
        '<span class="obub mind" data-bub="mind"></span>' +
        '</div>' +
        '<div class="ofbar">' +
        '<button type="button" class="ofbtn" data-act="go" data-tab="manual" aria-label="AI 비서 — 매뉴얼로 이동" title="AI 비서 · 매뉴얼">🦊<span>AI 비서</span></button>' +
        '<button type="button" class="ofbtn" data-act="go" data-tab="inbox" aria-label="결재함 — 대기 ' + pend + '건" title="결재함">📥<span>결재함</span>' +
        (pend ? '<b class="onum">' + pend + '</b>' : '<em class="ozero">0</em>') + '</button>' +
        '<button type="button" class="ofbtn" data-act="go" data-tab="mind" aria-label="마음건강센터로 이동" title="마음건강센터 · 1:1 상담 (내 기기에만)">💚<span>마음건강센터</span>' +
        '<em class="ozero">상담</em></button>' +
        '</div></div>';
    }

    /* ── 말풍선 — 한 번에 3개 이하로 돌린다 ─────────────────── */
    var tmr = null, step = 0, OF_BORN = Date.now();
    /* 화면을 다시 그려도 여우·직원이 처음 자리로 되돌아가지 않게 걸음 단계를 맞춘다 */
    function syncPhase() {
      var host = document.getElementById('foxOffice'); if (!host) return;
      var t = (Date.now() - OF_BORN) / 1000;
      var fx = host.querySelector('.ofox');
      var a = host.querySelector('.os-a');
      if (fx) fx.style.animationDelay = (-(t % 52)).toFixed(2) + 's';
      if (a) a.style.animationDelay = (-(t % 48)).toFixed(2) + 's';
    }
    function setBub(host, key, text) {
      var el = host.querySelector('[data-bub="' + key + '"]'); if (!el) return;
      if (!text) { el.classList.remove('on'); return; }
      el.textContent = text; el.classList.add('on');
    }
    function tick() {
      var host = document.getElementById('foxOffice'); if (!host) return;
      step++;
      /* 방 상태를 환경 모션에도 반영 — 실행 중이면 김·반짝임이 조금 더 바쁘게 움직인다 */
      var sets = host.querySelectorAll('.oamset[data-k]');
      for (var si = 0; si < sets.length; si++) {
        var sk = sets[si].getAttribute('data-k');
        var sst = stOf(sk).st;
        if (sets[si].getAttribute('data-st') !== sst) sets[si].setAttribute('data-st', sst);
      }
      /* 한 번에 3개만 — 지난 턴 말풍선을 모두 끄고 다시 고른다 */
      ORDER.concat(['corridor', 'mind']).forEach(function (k) { setBub(host, k, ''); });
      var i1 = (step * 2) % 8, i2 = (step * 2 + 1) % 8;
      var k1 = ORDER[i1], k2 = ORDER[i2];
      var s1 = stOf(k1);
      /* ① 방1 — 실제 상태(작업·결재면), 아니면 위트 ② 방2 — 위트 ③ 세 번째 칸은 복도/마음건강 순환 */
      setBub(host, k1, (s1.st === 'working' || s1.need) && s1.tx ? s1.tx : FUN[k1][step % FUN[k1].length]);
      setBub(host, k2, FUN[k2][(step + 1) % FUN[k2].length]);
      if (step % 3 === 0) setBub(host, 'mind', FUN.mind[step % FUN.mind.length]);
      else setBub(host, 'corridor', FUN.corridor[step % FUN.corridor.length]);
    }
    function start() {
      syncPhase();
      if (tmr) return;
      tmr = setInterval(function () { if (document.hidden) return; tick(); }, 3600);
      setTimeout(tick, 900);
      setTimeout(fit, 60);
    }
    function stop() { clearInterval(tmr); tmr = null; }

    /* ── 큰 화면 잘림 방지 ─────────────────────────────────────
       16:9 그림이 위아래로 잘리지 않도록, 그림 위쪽 여백과 아래 바 높이를 빼고
       화면 높이에 맞는 폭을 계산해 ofwrap 의 max-width 로 준다. (폰은 CSS 100% 그대로) */
    function fit() {
      var wrap = document.getElementById('foxOffice'); if (!wrap) return;
      var stage = wrap.querySelector('.ofstage'); if (!stage) return;
      var bar = wrap.querySelector('.ofbar');
      var vw = window.innerWidth || document.documentElement.clientWidth;
      if (vw <= 560) { wrap.style.maxWidth = ''; return; }
      var vh = window.innerHeight || document.documentElement.clientHeight;
      var topDoc = stage.getBoundingClientRect().top + (window.pageYOffset || 0);
      var reserve = (bar ? bar.offsetHeight : 40) + 26;
      var avail = vh - topDoc - reserve;
      if (!(avail > 0)) return;
      var w = Math.round(avail * BGW / BGH);
      w = Math.max(320, Math.min(980, w));
      wrap.style.maxWidth = w + 'px';
    }

    return { html: html, tick: tick, start: start, stop: stop, fit: fit, R: R, ROOM: ROOM };
  })();

  /* ══════════════════════ 🗺️ 파이프라인 맵 ══════════════════════ */
  var actTimer = {};
  function actSet(dept, text) {
    if (!dept) return;
    state.activity[dept] = text;
    delete state.activityDone[dept];
    clearTimeout(actTimer[dept]);
    actTimer[dept] = setTimeout(function () { delete state.activity[dept]; renderMap(); }, 20000);
    renderMap();
  }
  function actDone(dept) {
    if (!dept) return;
    clearTimeout(actTimer[dept]);
    delete state.activity[dept];
    state.activityDone[dept] = 1;
    renderMap();
  }
  function actLabel(dept) {
    var d = state.data || {};
    if (dept === 'secretary') {
      var cur = sel('secretary', 'cat', 'work');
      return cur === 'personal' ? '사주 3줄·질문 답변 준비 중…' : (cur === 'work' ? '업무 대시보드(Supabase) 읽는 중…' : '증시·리서치·사주 통합 브리핑 조립 중…');
    }
    if (dept === 'economy') {
      var c = sel('economy', 'cat', 'all');
      return ({ all: '증시 통합', market: '시황', theme: '주도테마', flow: '수급' }[c] || '증시') + ' 실측 정리 중…';
    }
    if (dept === 'tech') {
      var tk = kwInputOf('tech'), tc = sel('tech', 'cat', 'trend');
      var tlab = ({ trend: 'AI·기술 트렌드', idea: '교육게임 아이디어', plan: '학습 앱 기획안' })[tc] || '인재개발';
      return tlab + (tk ? ' · ' + tk : '') + ' ' + modeCount(modeOf('tech')) + ' 찾는 중…';
    }
    if (dept === 'research') {
      var cat = sel('research', 'cat', 't:economy');
      var rkw = kwInputOf('research'), rmd = modeOf('research');
      if (cat.indexOf('t:') === 0) {
        var key = cat.slice(2), t = (((d.research || {}).topics) || []).filter(function (x) { return x.key === key; })[0];
        if (t) return t.label + (rkw ? ' · ' + rkw : '') + ' ' + modeCount(rmd) + ' 찾는 중…';
        return '리서치 수집 중…';
      }
      return ({ revu: '체험단 조건으로 거르는 중…', shop: '쇼핑·핫템 모으는 중…', deals: '맞춤 특가 추리는 중…', review: '리뷰 뼈대 쓰는 중…', hotissue: '실시간 핫이슈 모으는 중…' }[cat] || '리서치 중…');
    }
    if (dept === 'content') return (FORMS[sel('content', 'form', 'blog')] || {}).label + ' 초안 쓰는 중…';
    if (dept === 'sales') return state.salesTab === 'review' ? '내 지원함·발표일 읽는 중…' : '체험단 조건으로 거르는 중…';
    return '';
  }
  function nodeInfo(k) {
    var d = state.data || {};
    var act = state.activity[k];
    if (act) return { st: 'working', tx: act, need: false };
    var rf = failsIn(1800e3).filter(function (e) { return e.dept === k; })[0];
    if (rf) {
      /* 실패 시각보다 나중에 그 부서가 성공했으면 빨간 불을 켜지 않는다 */
      var rfAt = Date.parse(rf.at) || 0;
      if (lastOkOf(k) <= rfAt) return { st: 'error', tx: '⚠️ ' + (rf.kind || '실패') + ' — 규칙엔진 대체', need: false };
    }
    if (k === 'secretary') {
      var sc = sajuCache(), gz = ((d.secretary || {}).ilsin || {}).ganzi || sajuToday().gz;
      return { st: 'done', tx: '사주 ' + gz + '일 · 3줄' + (sc && sc.by && sc.by !== '규칙' ? ' (AI)' : ''), need: false };
    }
    if (k === 'economy') {
      var eco = d.economy || {};
      return { st: (eco.indices || []).length ? 'done' : 'idle', tx: eco.asOf ? '기준 ' + eco.asOf : '저장 실측 대기', need: false };
    }
    if (k === 'tech') {
      var kb = state.batt || {};
      return { st: kb.count ? 'done' : 'idle', tx: kb.count ? ('교과서 ' + (((kb.books || []).filter(function (b) { return String(b).indexOf('대백과') < 0; })).length || 7) + '권 KB ' + kb.count + '항목 · 논문·웹') : '이차전지 KB·논문·웹 검색', need: false };
    }
    if (k === 'sales') {
      var sy = state.revuSync;
      var cn = sy ? (sy.cart || []).length : 0;
      return { st: cn ? 'done' : 'idle', tx: cn ? ('지원함 ' + cn + '건 · 발표 D-day') : '체험단 · 리뷰 분리 운영', need: false };
    }
    if (k === 'research') {
      return { st: ((d.research || {}).topics || []).length ? 'done' : 'idle', tx: nextResearchText(), need: false };
    }
    if (k === 'deep') {
      var packs = Object.keys(((d.deep || {}).packs) || {}).length;
      var cands = (((d.research || {}).candidates) || []).length;
      if (state.deepInput) return { st: 'done', tx: '내 주제 「' + short(state.deepInput.keyword || state.deepInput.topicLabel, 12) + '」 · 팩 ' + packs + '개', need: false };
      return { st: packs ? 'done' : 'idle', tx: '심층 팩 ' + packs + '/' + cands + ' 준비', need: false };
    }
    if (k === 'content') {
      var v = ((d.content || {}).variants) || {};
      var n = Object.keys(v).length;
      return { st: n ? 'done' : 'idle', tx: n ? ('초안 ' + n + '종 축적') : '주제 골라 실행', need: false };
    }
    if (k === 'verify') {
      var vf = d.verify || {};
      var bad = vf.status && vf.status !== 'pass';
      return { st: bad ? 'need' : (vf.checks ? 'done' : 'idle'), tx: vf.badge ? (vf.badge + ' · ' + (vf.summary || '')) : '검수 대기', need: bad };
    }
    if (k === 'inbox') {
      var p = pendingN();
      return { st: p ? 'need' : (doneN() ? 'done' : 'idle'), tx: p ? ('결재 ' + p + '건 대기') : (doneN() ? '처리 ' + doneN() + '건' : '대기 없음'), need: !!p };
    }
    if (k === 'mind') {
      var m = mindStore();
      var mn = ((m.coach || {}).msgs || []).length + ((m.saju || {}).msgs || []).length;
      return { st: mn ? 'done' : 'idle', tx: mn ? ('상담 ' + mn + '마디 · 내 기기에만') : '1:1 상담 · 서버 저장 없음', need: false };
    }
    return { st: 'idle', tx: '', need: false };
  }
  function hubInfo() {
    var d = state.data || {};
    var wk = Object.keys(state.activity)[0];
    if (wk) return { st: 'working', tx: '🔄 ' + deptName(wk) + ' 작업 중', hs: (DEPT_BY[wk] || {}).icon + ' ' + state.activity[wk] };
    if (pendingN()) return { st: 'need', tx: '⏳ 결재 ' + pendingN() + '건 대기', hs: '보관·발행 판단만 남았습니다' };
    if (has429()) return { st: 'need', tx: '⚠️ Gemini 한도(429)', hs: '규칙엔진으로 대체 실행 중' };
    return { st: 'done', tx: '✅ 유휴 — 정상', hs: nextResearchText() };
  }
  function nodeHtml(n) {
    var i = nodeInfo(n.k);
    var on = state.tab === n.k;
    return '<button type="button" class="pnode' + (on ? ' on' : '') + '" aria-current="' + (on ? 'true' : 'false') + '" data-status="' + i.st + '" data-act="go" data-tab="' + n.k + '" data-dept="' + n.k + '" title="' + esc(deptName(n.k) + ' 탭으로 이동') + '">' +
      (i.need ? '<span class="pbadge">결재</span>' : '') +
      '<span class="pi" aria-hidden="true">' + n.icon + '</span>' +
      '<span class="pt"><span class="pn">' + esc(n.name) + '</span><span class="pl">' + esc(i.tx) + '</span></span>' +
      '<span class="pdot" aria-hidden="true"></span></button>';
  }
  function railState() {
    var d = state.data || {};
    var packs = Object.keys(((d.deep || {}).packs) || {}).length;
    var vf = d.verify || {};
    return [
      { k: 'research', tab: 'research', label: '리서치', st: state.activity.research ? 'now' : (((d.research || {}).topics || []).length ? 'done' : '') },
      { k: 'deep', tab: 'deep', label: '심층 분석', st: state.activity.deep ? 'now' : (packs ? 'done' : '') },
      { k: 'content', tab: 'content', label: '초안', st: state.activity.content ? 'now' : (Object.keys(((d.content || {}).variants) || {}).length ? 'done' : '') },
      { k: 'verify', tab: 'verify', label: '검수', st: (vf.status && vf.status !== 'pass') ? 'need' : (vf.checks ? 'done' : '') },
      { k: 'inbox', tab: 'inbox', label: '결재', st: pendingN() ? 'need' : (doneN() ? 'done' : '') }
    ];
  }
  /* 🗺️ 허브(노드 맵) ↔ 🏢 사무실 전환 — 선택은 이 브라우저에 저장 */
  var LS_MAPMODE = 'nr.v1.mapmode';
  function mapMode() { return lsGet(LS_MAPMODE, 'hub') === 'office' ? 'office' : 'hub'; }
  function mapSegEls() { return $$('.seg [data-act="mapmode"]'); }
  function syncMapSeg() {
    var m = mapMode();
    mapSegEls().forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === m)); });
  }
  function setMapMode(m) {
    lsSet(LS_MAPMODE, m === 'office' ? 'office' : 'hub');
    if (m === 'office') { OF.start(); } else { OF.stop(); }
    renderMap();
    syncMapSeg();
  }
  function renderMap() {
    var host = $('#pipeMap'); if (!host) return;
    var hub = hubInfo(), mode = mapMode();
    var head = '<div class="map-top"><b>' + (mode === 'office' ? '🏢 폭스 컴퍼니 사무실' : '🗺️ AI 비서 허브') + '</b>' +
      '<span class="hint">' + (mode === 'office'
        ? '방을 누르면 그 부서 탭으로 · 복도에 여우가 오갑니다'
        : '부서를 누르면 그 탭으로 · 일을 시키면 선에 빛이 흐릅니다') + '</span>' +
      '<span class="spacer"></span>' +
      '<span class="chip ' + (hub.st === 'need' ? 'stale' : (hub.st === 'working' ? 'live' : '')) + '">' + esc(hub.tx) + '</span></div>';
    if (mode === 'office') {
      host.innerHTML = head + OF.html();
      OF.start(); OF.tick(); OF.fit(); syncMapSeg();
      return;
    }
    OF.stop();
    host.innerHTML = head +
      '<div class="map-body" id="mapBody">' +
      '<svg class="map-links" id="mapLinks" aria-hidden="true"></svg>' +
      '<div class="map-col left">' + MAP_L.map(nodeHtml).join('') + '</div>' +
      '<div class="map-hub ' + hub.st + '"><span class="hd" aria-hidden="true"></span><span class="fox" aria-hidden="true">🦊</span>' +
      '<div><div class="ht">AI 비서</div><div class="hs">' + esc(hub.hs) + '</div></div></div>' +
      '<div class="map-col right">' + MAP_R.map(nodeHtml).join('') + '</div>' +
      '</div>' +
      '<div class="prail"><span class="plab">진행</span>' +
      railState().map(function (s, i) {
        var mark = s.st === 'done' ? '✓' : s.st === 'now' ? '●' : s.st === 'need' ? '!' : '○';
        return (i ? '<span class="arrow" aria-hidden="true">→</span>' : '') +
          '<button type="button" class="rstep ' + s.st + '" data-act="go" data-tab="' + s.tab + '"><i>' + mark + '</i>' + esc(s.label) + '</button>';
      }).join('') + '</div>';
    requestAnimationFrame(drawLinks);
    syncMapSeg();
  }
  function drawLinks() {
    var svg = $('#mapLinks'), body = $('#mapBody'); if (!svg || !body) return;
    var br = body.getBoundingClientRect(); if (br.width < 20) return;
    var mobile = window.matchMedia && window.matchMedia('(max-width:760px)').matches;
    if (mobile) { svg.innerHTML = ''; return; }
    var hub = $('.map-hub', body); if (!hub) return;
    var hr = hub.getBoundingClientRect();
    svg.setAttribute('viewBox', '0 0 ' + Math.round(br.width) + ' ' + Math.round(br.height));
    var out = [], hx1 = hr.left - br.left, hx2 = hr.right - br.left, hy = hr.top - br.top + hr.height / 2;
    function curve(x1, y1, x2, y2, on) {
      var mx = (x1 + x2) / 2;
      return '<path class="' + (on ? 'on' : '') + '" d="M' + Math.round(x1) + ' ' + Math.round(y1) + ' C' + Math.round(mx) + ' ' + Math.round(y1) + ' ' + Math.round(mx) + ' ' + Math.round(y2) + ' ' + Math.round(x2) + ' ' + Math.round(y2) + '"/>';
    }
    $$('.map-col.left .pnode', body).forEach(function (n) {
      var r = n.getBoundingClientRect(), d = n.getAttribute('data-dept');
      out.push(curve(hx1, hy, r.right - br.left + 2, r.top - br.top + r.height / 2, !!state.activity[d]));
    });
    $$('.map-col.right .pnode', body).forEach(function (n) {
      var r = n.getBoundingClientRect(), d = n.getAttribute('data-dept');
      out.push(curve(hx2, hy, r.left - br.left - 2, r.top - br.top + r.height / 2, !!state.activity[d]));
    });
    svg.innerHTML = out.join('');
  }

  /* ══════════════════════ 📊 성과 분석 · ⚠️ 오류/한도 ══════════════════════ */
  function analytics() {
    var live = state.cards.filter(function (c) { return c.status !== '폐기'; });
    var by = {};
    live.forEach(function (c) {
      var k = kwOf(c);
      if (!by[k]) by[k] = { k: k, like: 0, keep: 0, pub: 0, n: 0 };
      by[k].n++;
      if (state.likes[c.id]) by[k].like++;
      if (c.status === '보관') by[k].keep++;
      if (c.status === '발행완료') by[k].pub++;
    });
    var list = Object.keys(by).map(function (k) {
      var o = by[k]; o.score = o.pub * 3 + o.keep * 2 + o.like; return o;
    }).sort(function (a, b) { return b.score - a.score || b.n - a.n; });
    var likes = Object.keys(state.likes).filter(function (k) { return state.likes[k]; }).length;
    return { list: list, likes: likes, keep: state.cards.filter(function (c) { return c.status === '보관'; }).length, pub: state.cards.filter(function (c) { return c.status === '발행완료'; }).length, n: live.length };
  }
  function recTopics() {
    var d = state.data || {}, r = d.research || {}, order = ((r.rotation || {}).order) || [];
    var topics = r.topics || [], seen = pubSeen().kws;
    var out = [];
    order.forEach(function (k) {
      var t = topics.filter(function (x) { return x.key === k; })[0];
      if (t && !seen[t.label]) out.push(t);
    });
    return out.slice(0, 3);
  }
  function analyticsHtml() {
    var a = analytics();
    var max = a.list.length ? Math.max.apply(null, a.list.map(function (o) { return o.score; })) : 1;
    var box = '<section class="panel pad anbox"><div class="sec-title" style="margin:0">📊 성과 분석 <span class="hint">👍 좋아요 · ⭐ 보관 · ✅ 발행완료가 쌓인 곳</span></div>' +
      '<div class="kpis">' +
      '<div class="kpi"><div class="k">👍 좋아요</div><div class="v">' + a.likes + '</div><div class="s">방향 기억</div></div>' +
      '<div class="kpi"><div class="k">⭐ 보관</div><div class="v">' + a.keep + '</div><div class="s">다시 쓸 카드</div></div>' +
      '<div class="kpi"><div class="k">✅ 발행완료</div><div class="v">' + a.pub + '</div><div class="s">실제로 나감</div></div>' +
      '</div>';
    if (a.list.length) {
      box += '<div class="an-list">' + a.list.slice(0, 5).map(function (o) {
        var w = Math.max(6, Math.round((o.score / (max || 1)) * 100));
        return '<div class="an-row"><span class="nm">' + esc(o.k) + '</span><span class="bar"><i style="width:' + w + '%"></i></span>' +
          '<span class="nv">👍' + o.like + ' ⭐' + o.keep + ' ✅' + o.pub + '</span></div>';
      }).join('') + '</div>';
    } else {
      box += '<div class="small muted" style="margin-top:8px">아직 쌓인 성과가 없습니다 — 카드에 👍·⭐·✅를 누르면 여기에 순위가 생깁니다.</div>';
    }
    var rec = recTopics();
    box += '<div class="row" style="margin-top:10px"><span class="small" style="font-weight:800">다음 리서치 추천</span>' +
      (rec.length ? rec.map(function (t) {
        return '<button type="button" class="fchip" data-act="recResearch" data-v="t:' + esc(t.key) + '">' + esc(t.icon || '') + ' ' + esc(t.label) + ' <span class="k">' + t.counts.news + '+' + t.counts.blogs + '</span></button>';
      }).join('') : '<span class="small muted">7일 안에 다 다뤘습니다 — 다음 순번을 기다리세요.</span>') + '</div></section>';
    return box;
  }
  function retryGroups() {
    var all = (state.manuals.company || []).slice();
    Object.keys((state.manuals.dept) || {}).forEach(function (k) { all = all.concat(state.manuals.dept[k] || []); });
    var g = {};
    all.filter(function (r) { return r && r.src === 'retry'; }).forEach(function (r) {
      var t = String(r.text || '').replace(/^\[[^\]]+\]\s*/, '').trim();
      if (!t) return; g[t] = (g[t] || 0) + 1;
    });
    return Object.keys(g).map(function (t) { return { text: t, n: g[t] }; }).filter(function (x) { return x.n >= 2; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4);
  }
  function errorsHtml() {
    var f = failsIn(86400e3), hot = has429(), hasKey = hasUserKey();
    var rep = retryGroups();
    var stale = dataStamp();
    var issues = f.length + rep.length + (stale && stale.stale ? 1 : 0);
    var head = '<div class="sec-title" style="margin:12px 0 6px">⚠️ 오류·한도 상태 <span class="hint">AI 429 · 최근 실패 · 반복 사유</span></div>';
    var rows = '';
    rows += '<div class="errrow"><span class="ei">' + (hasKey ? '🔑' : '🦊') + '</span><span class="et"><b>AI 연결</b> ' +
      (hasKey ? '개인 키 있음 · 이 브라우저에서 직접 호출' : '서버 AI(fox-api) 기본 · 개인 키 없음 (⚙️에서 넣으면 개인 키 우선)') + '</span></div>';
    rows += '<div class="errrow"><span class="ei">' + (hot ? '🔴' : (f.length ? '🟡' : '🟢')) + '</span><span class="et"><b>한도·실패</b> 최근 24시간 ' + f.length + '건' +
      (hot ? ' · <b>429 한도 초과(1시간 내)</b>' : '') + '</span></div>';
    if (f.length) {
      rows += f.slice(-3).reverse().map(function (e) {
        return '<div class="errrow"><span class="ei">·</span><span class="et">' + esc(e.kind || '') + ' <span class="em">' + esc(timeAgo(e.at)) + ' — ' + esc(String(e.msg || '').slice(0, 80)) + '</span></span></div>';
      }).join('');
    }
    if (stale && stale.stale) rows += '<div class="errrow"><span class="ei">⏳</span><span class="et">실측 자료가 ' + stale.ageMin + '분 전 값입니다 — 1시간 순번 파이프라인을 확인하세요.</span></div>';
    if (rep.length) {
      rows += '<div class="errrow"><span class="ei">🔁</span><span class="et"><b>같은 사유 반복</b><br>' +
        rep.map(function (r) { return '· ' + esc(r.text.slice(0, 70)) + ' <span class="em">×' + r.n + '</span>'; }).join('<br>') +
        '</span></div>';
    }
    var body = '<div class="errlist">' + rows + '</div>' + (issues ? '' : '<div class="small muted" style="margin-top:6px">✅ 오류·한도 경고 없음</div>');
    return head + '<section class="panel pad">' + body + '</section>';
  }
  function openErrors() {
    var f = failsIn(7 * 86400e3), rep = retryGroups();
    openModal('<h2 id="sheetTitle">⚠️ 오류·한도 상태</h2>' +
      '<div class="small muted">Gemini 호출 실패와 반복된 🔁 사유를 모았습니다. 실패는 이 브라우저에만 기록됩니다.</div>' +
      '<div class="errlist" style="margin-top:10px">' +
      (f.length ? f.slice(-8).reverse().map(function (e) {
        return '<div class="errrow"><span class="ei">·</span><span class="et">' + esc(e.kind || '') + ' <span class="em">' + esc(timeAgo(e.at)) + '</span><br><span class="em">' + esc(String(e.msg || '').slice(0, 120)) + '</span></span></div>';
      }).join('') : '<div class="errrow"><span class="ei">🟢</span><span class="et">최근 7일 실패 기록이 없습니다.</span></div>') +
      (rep.length ? rep.map(function (r) { return '<div class="errrow"><span class="ei">🔁</span><span class="et">' + esc(r.text) + ' <span class="em">×' + r.n + '</span></span></div>'; }).join('') : '') +
      '</div><div class="modal-foot"><button type="button" class="btn" data-act="failClear">기록 지우기</button>' +
      '<button type="button" class="btn primary" data-act="modalClose">닫기</button></div>');
  }

  /* ══════════════════════ 🔍 품질검증팀 탭 ══════════════════════ */
  /* ══════════════════════ 🔍 품질검증팀 v3 — 넘겨받은 초안을 고쳐 2차 수정본 + 점수 + 수정 내역 ══════════════════════ */
  function cardPackFor(card) {
    var kw = (card.raw && card.raw.keyword) || (card.subtitle || '').replace(/^.*«|».*$/g, '') || (state.topic && state.topic.keyword) || '';
    var src = (card.sources || []).map(function (s) {
      return { title: s.title, url: s.url, publisher: s.publisher, publishedDate: s.publishedDate, summary: '' };
    });
    return {
      keyword: kw, candidate: { title: (card.raw && card.raw.title) || card.title, keyword: kw },
      news: src, blogs: [], counts: { skipped: 0 }, numbers: []
    };
  }

  function runVerifyJob(cardId) {
    if (state.verifyBusy) { toast('이미 검수 중입니다 — 끝나면 새 2차 수정본으로 바로 내려갑니다.', 2400); return; }
    var card = state.cards.filter(function (x) { return x.id === cardId; })[0];
    if (!card || !card.raw) { toast('넘길 초안 정보가 없습니다 — 미디어 기획팀에서 초안을 다시 만들어 주세요.'); return; }
    var pack = cardPackFor(card);
    var tpl = tplByKey(card.tplKey || 'econ');
    var bgKeep = card.bgNo ? bloggerByGroup(card.bgGroup || bloggerGroupKey(tpl.key, pack), card.bgNo) : null;
    var d0 = diagBlog(card.raw.title, card.raw.body, pack, tpl, bgKeep);
    state.runBusy = true; state.verifyBusy = true; state.verifyBusyId = cardId; state.runMsg = '품질검증팀: ' + d0.total + '점 — 감점 항목만 고치는 중… (1회)';
    state.tab = 'verify'; lsSet(LS.tab, 'verify'); render();
    /* 누른 자리에서 바로 보이게 — 페이지 맨 위가 아니라 품질검증팀 머리(진행 배너)로 이동 */
    try {
      var top = document.querySelector('#main .instr') || document.getElementById('verifyBusy');
      if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo({ top: 0 });
    } catch (e0) { window.scrollTo({ top: 0 }); }
    var finished = false;
    /* 예외·응답 지연으로 진행 표시(⏳)와 잠금이 영구히 남지 않게 — 80초 안에 결과가 없으면 스스로 푼다 */
    var watchdog = setTimeout(function () {
      if (finished) return;
      finished = true;
      state.runBusy = false; state.verifyBusy = false; state.verifyBusyId = ''; state.runMsg = '';
      try { render(); } catch (eW) {}
      toast('검수 응답이 늦어 진행 표시를 풀었습니다 — 한 번 더 실행해 주세요.', 4200);
    }, 80000);
    var onRepaired = function (t1, b1, fixes, by, err) {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      var d1 = diagBlog(t1, b1, pack, tpl, bgKeep);
      /* 규칙 보완본도 함께 만들어 더 높은 쪽을 쓴다 — AI가 살짝 고쳐 점수가 안 오르는 경우를 막는다 */
      var rb = rebuildDraft(card.raw.title, card.raw.body, pack, tpl);
      var d2 = diagBlog(rb.title, rb.body, pack, tpl, bgKeep);
      var cands = [
        { t: t1, b: b1, d: d1, fixes: (fixes || []).slice(), by: by || 'AI', src: 'ai' },
        { t: rb.title, b: rb.body, d: d2, fixes: (rb.fixes || []).slice(), by: '규칙', src: 'rule' },
        { t: card.raw.title, b: card.raw.body, d: d0, fixes: [], by: '초안', src: 'orig' }
      ];
      cands.sort(function (a, b) { return b.d.total - a.d.total; });
      var pick = cands[0];
      var fixList = (pick.fixes || []).slice();
      if (pick.src === 'ai' && err) fixList.push('AI 실패(' + err + ') — 규칙 보완과 비교해 더 높은 쪽을 씀');
      if (!fixList.length) fixList.push('초안이 이미 기준을 넘어 큰 수정 없이 유지');
      var verify = verifyLocal(pick.b, pack, 'blog', tpl);
      verify.score = pick.d.total; verify.scoreItems = pick.d.items;
      state.runBusy = false; state.verifyBusy = false; state.verifyBusyId = ''; state.runMsg = '';
      var vc = mkCard({
        dept: 'verify',
        title: '2차 수정본 — ' + (String(pick.t || '').trim() || card.title),
        subtitle: '검수 전 ' + d0.total + '점 → 검수 후 ' + pick.d.total + '점 · ' + pick.by + ' · 고친 항목 ' + fixList.length + '개',
        body: pick.b,
        badge: pick.d.total >= DIAG_LINE ? '검수 통과' : '확인 필요', badgeTone: pick.d.total >= DIAG_LINE ? 'ok' : 'warn',
        verify: verify,
        sources: card.sources || [],
        score: { before: d0.total, after: pick.d.total, items: pick.d.items, beforeItems: d0.items, lFails: pick.d.lFails, beforeLFails: d0.lFails, tried: 1, fixes: fixList, by: pick.by, stage: 'verify' },
        tplKey: tpl.key, bgGroup: bgKeep ? bgKeep.group : '', bgNo: bgKeep ? bgKeep.no : 0, stage: 'verify', fromCard: card.id,
        ruleFallback: !!(pick.src === 'rule' && err),
        raw: { title: pick.t, body: pick.b, keyword: pkKw(pack) }
      });
      card.jobSent = true; card.status = '보관'; card.verifyCardId = vc.id; saveCards();
      toast('🔍 검수 완료 — ' + d0.total + '점 → ' + pick.d.total + '점. 결재함·스튜디오로 넘길 수 있습니다.', 4800);
      render();
      /* ✅ 끝나면 새 2차 수정본 카드로 바로 내려간다 — 모바일에서 화면 밖에 숨어 있지 않게 */
      try {
        var el = document.getElementById('card-' + vc.id);
        if (!el) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        el.classList.add('jump');
        setTimeout(function () {
          /* 그 사이 다른 갱신으로 카드가 다시 그려졌을 수 있으니 그때 id로 다시 찾는다 */
          var now = document.getElementById('card-' + vc.id) || el;
          try { now.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e2) { try { now.scrollIntoView(); } catch (e3) {} }
        }, 80);
        setTimeout(function () { try { el.classList.remove('jump'); } catch (e4) {} }, 3600);
      } catch (e5) {}
    };
    /* 📄 검수 전에 원문 본문을 먼저 확보한다 — 초안 카드의 출처 링크로 2차 수정본을 더 정확하게 고친다 */
    var askV = pkSrc(pack).slice(0, FULL_ASK).map(function (x) { return x.url; });
    if (fullMissing(askV, FULL_ASK).length) {
      state.runMsg = '원문 본문 읽는 중… (180자 요약 대신 실제 본문)';
      try { render(); } catch (eR1) {}
    }
    /* 프롬프트 조립 등에서 동기 예외가 나도 ⏳·잠금이 남지 않게 여기서 받아 푼다 (2026-12-07) */
    ensureFullTexts(askV, { limit: FULL_ASK }).then(function () {
      if (finished) return;
      state.runMsg = '품질검증팀: ' + d0.total + '점 — 감점 항목만 고치는 중… (1회)';
      try { render(); } catch (eR2) {}
      try {
        repairOnce(card.raw.title, card.raw.body, d0, pack, tpl, onRepaired);
      } catch (eStart) {
        if (!finished) {
          finished = true;
          clearTimeout(watchdog);
          state.runBusy = false; state.verifyBusy = false; state.verifyBusyId = ''; state.runMsg = '';
          try { render(); } catch (eR) {}
          toast('검수 실행 중 오류: ' + shortErr(eStart), 4200);
        }
      }
    });
  }

  function viewVerify() {
    var d = state.data || {}, v = d.verify || {}, checks = v.checks || [];
    var pass = checks.filter(function (c) { return c.ok; }).length;
    var vcards = state.cards.filter(function (c) { return c.dept === 'verify' && c.status !== '폐기'; });
    var queue = state.cards.filter(function (c) { return (c.dept === 'content' || c.dept === 'sales') && c.raw && !c.jobSent && c.status === '대기'; });
    var cards = state.cards.filter(function (c) { return c.score && c.dept === 'verify' && c.status !== '폐기'; });
    var avg = cards.length ? Math.round(cards.reduce(function (a, c) { return a + c.score.after; }, 0) / cards.length) : 0;
    var good = cards.filter(function (c) { return c.score.after >= DIAG_LINE; }).length;
    var up = cards.length ? Math.round(cards.reduce(function (a, c) { return a + (c.score.after - c.score.before); }, 0) / cards.length) : 0;
    var busy = state.verifyBusy
      ? '<div class="banner busy" id="verifyBusy" role="status" aria-live="polite"><span class="bspin" aria-hidden="true"></span>' +
        '<div><b>🔍 AI가 초안 감점 항목을 고치는 중…</b>' +
        '<div class="small">' + esc(state.runMsg || '감점 항목만 1회 보완합니다 — 보통 10~20초, 끝나면 2차 수정본으로 바로 내려갑니다.') + '</div></div></div>'
      : '';
    var head = '<section class="panel instr"><div class="instr-head"><b>🔍 품질검증팀</b><span class="hint">넘겨받은 초안을 고쳐 2차 수정본·점수·수정 내역을 냅니다 · ' + esc(v.at ? timeAgo(v.at) : '') + '</span></div>' +
      busy +
      '<div class="kpis">' +
      '<div class="kpi"><div class="k">검수 대기</div><div class="v">' + queue.length + '건</div><div class="s">미디어 기획팀 초안</div></div>' +
      '<div class="kpi"><div class="k">검수 완료</div><div class="v">' + vcards.length + '건</div><div class="s">2차 수정본</div></div>' +
      '<div class="kpi"><div class="k">평균 상승</div><div class="v">' + (cards.length ? '+' + up + '점' : '—') + '</div><div class="s">전 ' + avg + '점 → 후 평균</div></div>' +
      '<div class="kpi"><div class="k">85점 이상</div><div class="v">' + good + '/' + cards.length + '</div><div class="s">기준 ' + DIAG_LINE + '점</div></div>' +
      '</div></section>';
    var qbox = queue.length
      ? '<div class="sec-title">📥 검수 대기 ' + queue.length + '건 <span class="hint">[검수·수정 실행]을 누르면 2차 수정본이 생깁니다</span></div>' +
        '<div class="cards">' + queue.map(function (c) {
          return '<div class="mrule"><div class="id">' + (c.score ? c.score.after + '점' : '—') + '</div><div class="tx"><b>' + esc(c.title) + '</b>' +
            '<div class="src">' + esc(c.subtitle || '') + ' · ' + esc(timeAgo(c.at)) + (c.score ? ' · 감점 ' + ((c.score.items || []).filter(function (p) { return p.got < p.max; }).length) + '항목' : '') + '</div></div>' +
            '<button type="button" class="btn sm primary" data-act="toVerify" data-id="' + c.id + '"' + (state.verifyBusy ? ' disabled' : '') + '>' + (state.verifyBusy && state.verifyBusyId === c.id ? '⏳ 고치는 중…' : '검수·수정 실행') + '</button></div>';
        }).join('') + '</div>'
      : '<div class="panel pad empty"><span class="big">📥</span>검수 대기 중인 초안이 없습니다 — 미디어 기획팀에서 초안을 만들고 [🔍 품질검증팀으로 검수·수정 넘기기]를 누르면 여기로 옵니다.</div>';
    var basis = '<details class="tplbox" style="margin-top:10px"><summary>📏 채점 기준 100점 (L01~L07 + 스튜디오 자가진단)</summary>' +
      '<div class="cards" style="margin-top:6px">' + DIAG_BASIS.map(function (b) {
        return '<div class="mrule"><div class="id">' + esc(b.id) + '</div><div class="tx"><b>' + esc(b.label) + '</b> <span class="pill">' + b.max + '점</span>' +
          (b.l ? ' <span class="lpill">' + esc(b.l) + '</span>' : '') + '<div class="src">' + esc(b.how) + '</div></div></div>';
      }).join('') + '</div></details>';
    var result = vcards.length ? '<div class="sec-title">✅ 2차 수정본 ' + vcards.length + '건 <span class="hint">점수·수정 내역·본문이 한 카드에</span></div>' +
      '<div class="cards">' + vcards.map(function (c) { return cardHtml(c); }).join('') + '</div>'
      : '';
    var list = checks.length ? '<div class="sec-title">오늘 파이프라인 검사 <span class="hint">' + pass + '/' + checks.length + ' 통과</span></div><div class="cards">' + checks.map(function (c) {
      return '<div class="mrule"><div class="id">' + (c.ok ? '✅' : '⚠️') + '</div><div class="tx"><b>' + esc(c.id) + '</b> ' + esc(c.label) + '<div class="src">' + esc(c.detail || '') + '</div></div></div>';
    }).join('') + '</div>' : '';
    return head + qbox + result + basis + list;
  }

  /* ══════════════════════ 🤝 영업부 v3 — 🎁 체험단 + ✍️ 리뷰(내 지원함·당첨작성) ══════════════════════
     체험단·리뷰를 트렌드 조사에서 떼어 왼쪽 영업부로 옮겼다.
     · 체험단: 926건 실측 인덱스(data/revu-index.json) 필터 + 원문 링크 + 지원 한마디(3콘셉트+내 주제 4번째)
     · 리뷰: revu-studio 의 내 지원함(Supabase family_sync revu_studio_0623)을 그대로 읽어
             발표일 D-day 를 붙이고, 당첨 건은 리뷰 초안 → 품질검증팀까지 잇는다. */
  var REVU_URL = './data/revu-index.json';
  /* 🛍️ 쇼핑몰 체험단 — 대형 쇼핑몰 자사몰 공개 모집 목록(review-daily 가 매일 수집) */
  var MALL_URL = './data/mall-campaigns.json';
  var MALL_TYPES = [{ k: 'all', label: '전체 몰' }, { k: '11st', label: '11번가' }, { k: 'ssg', label: '쓱닷컴' },
    { k: 'amore', label: '아모레몰' }, { k: 'lotteon', label: '롯데온' }, { k: 'cjthemarket', label: 'CJ더마켓' }];
  var MALL_NAME = { '11st': '11번가', ssg: '쓱닷컴', amore: '아모레몰', lotteon: '롯데온', cjthemarket: 'CJ더마켓' };
  var REVU_SYNC = { code: 'revu_studio_0623' };
  var REVU_TYPES = [{ k: 'all', label: '전체' }, { k: '배송형', label: '📦 배송형' }, { k: '방문형', label: '🚗 방문형' }, { k: '페이백', label: '💰 페이백' }, { k: '기자단', label: '📰 기자단' }];

  function revuCampaigns() {
    if (state.revu) return state.revu.items || [];
    var r = ((state.data || {}).research || {}).revu || {};
    return (r.items || []).map(function (x) { return Object.assign({ platformName: x.platform, ddayNum: x.dday != null ? x.dday : null }, x); });
  }
  /* 🎁 같은 상품을 모집 채널만 바꿔(블로그·인스타그램·클립) 따로 등록한 건이 있다 —
     한 장으로 묶고, 대표는 사용자가 주로 쓰는 '블로그' 채널(없으면 마감이 빠른 쪽)로 둔다. */
  var REVU_CH_RE = /(블로그|인스타그램|인스타|클립|유튜브|틱톡|릴스)/;
  function revuChannelOf(c) {
    var m = REVU_CH_RE.exec(String((c && (c.media || c.channel)) || ''));
    if (!m) m = REVU_CH_RE.exec(String((c && (c.note || '')) || ''));
    if (!m) return '';
    return /인스타/.test(m[1]) ? '인스타' : m[1];
  }
  function revuTitleKey(t) {
    return String(t || '').toLowerCase()
      .replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
      .replace(/[^0-9a-z가-힣]+/g, '');
  }
  function revuDedupe(list) {
    var order = [], map = {};
    (list || []).forEach(function (c) {
      if (!c) return;
      var k = String(c.platform || c.platformName || '') + '|' + revuTitleKey(c.title);
      var g = map[k];
      if (!g) { g = map[k] = { items: [], channels: [] }; order.push(k); }
      g.items.push(c);
      var ch = revuChannelOf(c);
      if (ch && g.channels.indexOf(ch) < 0) g.channels.push(ch);
    });
    return order.map(function (k) {
      var g = map[k];
      var pick = g.items.filter(function (c) { return revuChannelOf(c) === '블로그'; })[0] || g.items.slice().sort(function (a, b) {
        return String(a.deadline || '9999').localeCompare(String(b.deadline || '9999'));
      })[0];
      var out = Object.assign({}, pick);
      out.channels = g.channels.slice().sort(function (a, b) { return (a === '블로그' ? 0 : 1) - (b === '블로그' ? 0 : 1); });
      if (!out.channels.length) { var ch0 = revuChannelOf(pick); if (ch0) out.channels = [ch0]; }
      out.dupCount = g.items.length;
      return out;
    });
  }
  function revuLoadIndex(force) {
    if (state.revu && !force) return;
    if (state.revuLoading) return;
    state.revuLoading = true;
    fetchJson(REVU_URL, 25000).then(function (j) {
      state.revu = { items: (j && j.items) || [], at: Date.now(), generatedAt: (j && j.generatedAt) || '' };
      state.revuErr = '';
      state.revuLoading = false;
      if (state.tab === 'sales') render();
    }).catch(function (e) {
      state.revuErr = shortErr(e); state.revuLoading = false;
      if (state.tab === 'sales') render();
    });
  }
  function revuById(id) {
    var list = revuCampaigns();
    var key = String(id == null ? '' : id);
    var bare = key.indexOf(':') >= 0 ? key.split(':').pop() : key;
    var hit = list.filter(function (c) { return String(c.id) === key || String(c.id) === bare; })[0];
    if (hit) return hit;
    /* 지난 캠페인은 지금 목록에 없을 수 있다 — 번호는 남기고 원문 링크로 열 수 있게 */
    if (!bare) return null;
    var plat = key.indexOf(':') >= 0 ? key.split(':')[0] : 'revu';
    return { id: bare, title: (plat === 'revu' ? '레뷰' : plat) + ' 캠페인 #' + bare, platform: plat, platformName: plat === 'revu' ? '레뷰' : plat, url: plat === 'revu' ? ('https://www.revu.net/campaign/' + bare) : '', archived: 1 };
  }
  function ddayOf(dateStr) {
    if (!dateStr) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr));
    if (!m) return null;
    var t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var now = new Date();
    var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((t - today) / 86400000);
  }
  function ddayBadge(n, label) {
    if (n == null) return '';
    var cls = n < 0 ? 'bad' : (n <= 1 ? 'bad' : (n <= 3 ? 'warn' : 'info'));
    var txt = n < 0 ? 'D+' + Math.abs(n) : (n === 0 ? 'D-DAY' : 'D-' + n);
    return '<span class="badge ' + cls + '">' + (label ? label + ' ' : '') + txt + '</span>';
  }
  function revuSyncLoad(force) {
    if (state.revuSync && !force) return;
    if (state.revuSyncLoading) return;
    state.revuSyncLoading = true;
    var u = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(REVU_SYNC.code) + '&select=code,data,updated_at';
    fetch(u, { headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('Supabase HTTP ' + r.status); return r.json(); })
      .then(function (rows) {
        var row = rows && rows[0];
        if (!row) throw new Error('아직 지원함 기록이 없습니다');
        var d = row.data || {};
        state.revuSync = { cart: d.cart || [], status: d.status || {}, savedAt: d.savedAt || null, updatedAt: row.updated_at };
        state.revuSyncErr = '';
      })
      .catch(function (e) { state.revuSyncErr = (e.message || String(e)); })
      .then(function () { state.revuSyncLoading = false; if (state.tab === 'sales') render(); });
  }

  /* ── 🗑 지원함 정리 — localStorage · Supabase(family_sync revu_studio_0623) 에서 함께 지운다 ──
     revu-studio 와 같은 행을 쓰므로, 지우기 전에 서버 최신 값을 먼저 읽어 지운 id 만 빼고
     나머지 필드(concepts·checks·msgs·presets …)는 그대로 되돌려 저장한다(다른 필드 손상 금지). */
  function revuRowUrl() {
    return SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(REVU_SYNC.code) + '&select=code,data,updated_at';
  }
  function revuApplyDelete(data, ids) {
    var out = {};
    Object.keys(data || {}).forEach(function (k) { out[k] = data[k]; });
    var drop = {};
    (ids || []).forEach(function (id) { drop[String(id)] = 1; });
    out.cart = (out.cart || []).filter(function (id) { return !drop[String(id)]; });
    ['status', 'concepts', 'checks'].forEach(function (k) {
      if (!out[k] || typeof out[k] !== 'object') return;
      var o = {};
      Object.keys(out[k]).forEach(function (key) { if (!drop[String(key)]) o[key] = out[k][key]; });
      out[k] = o;
    });
    out.savedAt = Date.now();
    if (!out.v) out.v = 1;
    return out;
  }
  function revuSaveData(data, cb) {
    fetch(SB.url + '/rest/v1/' + SB.table + '?on_conflict=code', {
      method: 'POST',
      headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ code: REVU_SYNC.code, data: data, updated_at: new Date().toISOString() }]),
      cache: 'no-store'
    }).then(function (r) { cb(r.ok ? '' : ('HTTP ' + r.status)); }).catch(function (e) { cb(shortErr(e)); });
  }
  /* 같은 브라우저의 revu-studio 저장본(revu_studio_v1)도 같이 맞춰 둔다 — 열려 있던 탭이 옛 목록을 되살리지 않게 */
  function revuLocalDelete(ids) {
    try {
      var k = 'revu_studio_v1', raw = localStorage.getItem(k);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      localStorage.setItem(k, JSON.stringify(revuApplyDelete(o, ids)));
    } catch (e) {}
  }
  function revuDelete(ids, label, cb) {
    ids = (ids || []).filter(Boolean);
    if (!ids.length) { toast('지울 항목이 없습니다.'); return; }
    state.revuBusy = true; render();
    fetch(revuRowUrl(), { headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('Supabase HTTP ' + r.status); return r.json(); })
      .then(function (rows) {
        var row = rows && rows[0];
        if (!row) throw new Error('지원함 행을 찾지 못했습니다');
        var next = revuApplyDelete(row.data || {}, ids);
        revuSaveData(next, function (err) {
          state.revuBusy = false;
          if (err) { render(); toast('지우지 못했습니다(' + err + ') — 지원함은 그대로입니다.', 5200); if (cb) cb(err); return; }
          revuLocalDelete(ids);
          if (state.revuSync) {
            state.revuSync.cart = next.cart;
            state.revuSync.status = next.status;
            state.revuSync.savedAt = next.savedAt;
            state.revuSync.updatedAt = new Date().toISOString();
          }
          render();
          toast('🗑 ' + label + ' ' + ids.length + '건을 지원함에서 지웠습니다 — revu-studio 와 같은 저장소에 반영했습니다.', 5200);
          if (cb) cb('');
        });
      })
      .catch(function (e) {
        state.revuBusy = false; render();
        toast('지원함을 읽지 못해 지우지 않았습니다: ' + shortErr(e), 5200);
        if (cb) cb(shortErr(e));
      });
  }
  /* 만료·미선정 일괄 — 당첨·리뷰완료는 남긴다 */
  function revuPurgeIds() {
    var sy = state.revuSync; if (!sy) return [];
    return (sy.cart || []).filter(function (id) {
      var st = (sy.status || {})[id] || '';
      if (st === 'selected' || st === 'reviewed') return false;
      if (st === 'dropped') return true;
      var c = revuById(id);
      if (c && c.archived) return true;
      var an = c ? ddayOf(c.announce) : null, rb = c ? ddayOf(c.registerBy) : null;
      return (an != null && an < -3) || (rb != null && rb < -7);
    });
  }
  function openRevuDelete(ids, label) {
    ids = (ids || []).filter(Boolean);
    if (!ids.length) { toast('지울 항목이 없습니다 — 지원함이 이미 깨끗합니다.'); return; }
    var names = ids.slice(0, 8).map(function (id) {
      var c = revuById(id); return '<li>' + esc(c ? short(c.title, 40) : id) + '</li>';
    }).join('');
    openModal('<h2 id="sheetTitle">🗑 지원함에서 지우기</h2>' +
      '<div class="banner warn"><span aria-hidden="true">⚠️</span><div><b>' + ids.length + '건</b>을 내 지원함에서 지웁니다. ' +
      'revu-studio 와 같은 저장소(family_sync · ' + esc(REVU_SYNC.code) + ')에서도 함께 빠지고, 되돌리기는 없습니다.</div></div>' +
      '<ul class="small" style="margin:6px 0 0;padding-left:18px">' + names + (ids.length > 8 ? '<li>외 ' + (ids.length - 8) + '건</li>' : '') + '</ul>' +
      (label === '만료·미선정' ? '<div class="small muted" style="margin-top:6px">기준: 미선정(dropped) · 원문 상세 만료 · 발표일이 3일 이상 지난 건. 당첨·리뷰완료는 남깁니다.</div>' : '') +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn bad" data-act="revuDelGo" data-ids="' + esc(ids.join(',')) + '" data-label="' + esc(label || '지원함') + '">🗑 ' + ids.length + '건 지우기</button></div>');
  }

  /* ── 지원 한마디 — 3콘셉트 + 내 주제(4번째) ── */
  function supportConcepts(c, custom) {
    var brand = c.brand || String(c.title || '').replace(/^\[[^\]]*\]\s*/, '').split(' ')[0];
    var offer = c.offer || (c.missionSummary ? short(c.missionSummary, 40) : '제공 제품');
    var cat = c.category || '제품';
    var base = brand && offer.indexOf(brand) < 0 ? brand + ' ' + offer : offer;
    var out = [
      { k: 'A', label: '실생활 공감형', text: '안녕하세요! ' + cat + ' 쪽은 늘 관심 있게 보고 있어 ' + base + ' 소식을 보고 신청합니다. 거창한 비교보다는 우리 집에서 실제로 며칠 써 보며 좋았던 점과 아쉬웠던 점을 솔직하게 적겠습니다. ' + (c.missionSummary ? String(c.missionSummary).split('·')[0].trim() + '도 꼼꼼히 챙기겠습니다. ' : '') + '잘 부탁드립니다!' },
      { k: 'B', label: '꼼꼼 테스트형', text: base + josa(base, '을', '를') + ' 조건별로 나눠 테스트해 보려고 신청합니다. ① 첫인상·구성 ② 일상 사용 3일 ③ 아쉬운 점 순으로 정리하고, 가능하면 사진도 장면마다 나눠 담겠습니다. 숫자와 사용 조건을 함께 적어 읽는 분이 바로 판단할 수 있게 쓰겠습니다.' },
      { k: 'C', label: '담백 진정성형', text: '과장 없이, 제가 직접 써 본 그대로를 적겠습니다. ' + base + josa(base, '을', '를') + ' 쓰면서 좋았던 점은 이유와 함께, 아쉬운 점은 대안과 함께 남기겠습니다. 협찬 사실은 글 첫머리에 분명히 밝히겠습니다.' }
    ];
    if (custom && String(custom).trim()) {
      out.push({ k: 'D', label: '🎯 내 주제: ' + short(String(custom).trim(), 24), text: '이번 리뷰는 「' + String(custom).trim() + '」 관점으로 쓰겠습니다. ' + base + josa(base, '을', '를') + ' 그 기준에 맞춰 비교하고, 실제 사용 장면을 사진과 함께 남기겠습니다. 필요하면 미리 구성과 사용 순서도 정리해 두겠습니다.' });
    }
    return out;
  }
  function openSupport(id) {
    var c = revuById(id); if (!c) return;
    var box = function (list) {
      return list.map(function (x) {
        return '<div class="supmsg"><div class="row" style="justify-content:space-between"><b>' + esc(x.label) + '</b>' +
          '<button type="button" class="btn sm" data-act="copyMsg" data-v="' + esc(x.text) + '">📋 복사</button></div>' +
          '<div class="sup-t">' + esc(x.text) + '</div></div>';
      }).join('');
    };
    openModal('<h2 id="sheetTitle">✍️ 지원 한마디 — ' + esc(short(c.title, 30)) + '</h2>' +
      '<div class="small muted">' + esc(c.platformName || c.platform || '') + ' · ' + esc(c.type || '') + ' · ' + esc(c.offer || '') +
      (c.flags && c.flags.aiBanned ? ' · <span class="badge warn">AI 작성 금지 캠페인 — 참고만 하고 직접 쓰세요</span>' : '') + '</div>' +
      '<div class="field"><span class="lab">내 주제 (4번째 콘셉트 · 선택)</span><input type="text" id="supCustom" placeholder="예) 아이와 함께 쓰는 아침 루틴" /></div>' +
      '<div class="row" style="margin:-4px 0 8px"><button type="button" class="btn sm primary" data-act="supCustomGo" data-id="' + esc(c.id) + '">➕ 내 주제로 한 편 더</button></div>' +
      '<div id="supList">' + box(supportConcepts(c, '')) + '</div>' +
      '<div class="modal-foot"><a class="btn" href="' + esc(safeUrl(c.applyUrl || c.url)) + '" target="_blank" rel="noopener">🔗 원문·신청 페이지</a>' +
      '<button type="button" class="btn primary" data-act="modalClose">닫기</button></div>');
  }
  /* ══════════ 📋 2차 수정본 본문 복사 (2026-12-07) — 네이버 스마트에디터·일반 붙여넣기용 ══════════
     제목·본문을 HTML 서식과 평문으로 동시에 클립보드에 싣는다.
     · 삼성 인터넷·네이버 모바일 에디터는 클립보드 HTML 의 4바이트 이모지(🦊·📌…)를 만나면
       그 뒤 본문을 통째로 버린다(12/4 스튜디오 실측) — 클립보드로 나가는 html·plain 에서만
       이모지를 글자 기호로 바꾼다(화면은 그대로).
     · 1순위 copy 이벤트의 clipboardData.setData(서식이 가장 정확) → ClipboardItem → 평문 폴백. */
  var CLIP_EMOJI = [
    ['🦊', '[폭스]'], ['💡', '[팁]'], ['📌', '[핵심]'], ['📸', '[사진]'], ['📷', '[사진]'],
    ['🖼️', '[이미지]'], ['🖼', '[이미지]'], ['✅', '[체크]'], ['❌', '[주의]'], ['⚠️', '[주의]'], ['⚠', '[주의]'],
    ['🏷️', '#'], ['🏷', '#'], ['▶️', '▶'], ['▶', '▶'],
    ['🟢', '●'], ['🟡', '●'], ['🔴', '●'], ['🟠', '●'],
    ['📊', '[지표]'], ['📺', '[영상]'], ['🎬', '[영상]'], ['📚', '[책]'], ['🎯', '[목표]'], ['💰', '[머니]'],
    ['🚦', '[신호]'], ['📅', '[일정]'], ['🧾', '[요약]'], ['🛡️', '[생존]'], ['🛡', '[생존]'], ['🔄', '[갱신]'],
    ['📥', '[받기]'], ['🔍', '[검색]'], ['🎨', '[그림]'], ['📝', '[메모]'], ['🔔', '[알림]'], ['🚀', '[발행]'],
    ['🔗', '[링크]'], ['📈', '[상승]'], ['📉', '[하락]'], ['⭐', '[중요]'], ['✨', '[반짝]'], ['💬', '[말]'],
    ['📢', '[공지]'], ['🤖', '[AI]'], ['🙂', ''], ['😀', '']
  ];
  function clipSur(s) { var m = String(s == null ? '' : s).match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g); return m ? m.length : 0; }
  function clipEmojiSafe(s) {
    var out = String(s == null ? '' : s);
    CLIP_EMOJI.forEach(function (p) { if (out.indexOf(p[0]) >= 0) out = out.split(p[0]).join(p[1]); });
    out = out.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '').replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, '');
    return out;
  }
  function copyViaEvent(html, plain) {
    var ok = false, fired = false, ta = null, back = null;
    function onCopy(e) {
      try {
        if (!e || !e.clipboardData) return;
        e.clipboardData.setData('text/html', html);
        e.clipboardData.setData('text/plain', plain);
        e.preventDefault(); fired = true;
      } catch (e0) {}
    }
    try {
      document.addEventListener('copy', onCopy, true);
      try { back = document.activeElement; } catch (eF) { back = null; }
      ta = document.createElement('textarea');
      ta.value = String(plain == null ? '' : plain);
      ta.setAttribute('readonly', '');
      ta.setAttribute('aria-hidden', 'true');
      ta.setAttribute('tabindex', '-1');
      ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;padding:0;border:0;margin:0;opacity:0.01;z-index:2147483647';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      try { ta.setSelectionRange(0, ta.value.length); } catch (e1) {}
      ok = document.execCommand('copy');
    } catch (e2) { ok = false; }
    try { document.removeEventListener('copy', onCopy, true); } catch (e3) {}
    try { if (ta && ta.parentNode) ta.parentNode.removeChild(ta); } catch (e4) {}
    try { if (back && back.focus) back.focus({ preventScroll: true }); } catch (e5) {}
    return !!(ok && fired);
  }
  function clipInline(s) {
    return esc(s)
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, function (_, t, u) { return '<a href="' + u + '" target="_blank" rel="noopener" style="color:#0b7a3b;text-decoration:underline">' + t + '</a>'; })
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code style="background-color:#f1f5f9;padding:1px 4px;border-radius:4px;font-size:13.5px">$1</code>');
  }
  /* 마크다운 → 붙여넣기용 HTML — 네이버 스마트에디터·티스토리 글쓰기가 살리는 인라인 style 만 쓴다(클래스 없음).
     flavor='tistory' 면 표에 border 속성·thead 를 붙이고, 제목은 초록 왼쪽 선 대신 단순 굵은 제목으로 낸다. */
  function clipBodyHtml(mdText, flavor) {
    var tis = String(flavor || '') === 'tistory';
    var lines = String(mdText || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [], ul = false, ol = false, tbl = [];
    function closeList() { if (ul) { out.push('</ul>'); ul = false; } if (ol) { out.push('</ol>'); ol = false; } }
    function closeTbl() {
      if (!tbl.length) return;
      var rows = tbl.slice(); tbl = [];
      var hasHead = rows.length > 1 && rows[0].every(function (c) { return !/^:?-{2,}:?$/.test(c); });
      out.push('<table' + (tis ? ' border="1" cellspacing="0" cellpadding="0"' : '') +
        ' style="border-collapse:collapse;width:100%;margin:6px 0 16px;font-size:14px;background-color:#ffffff">' +
        (tis && hasHead ? '<thead>' : '') + rows.map(function (r, i) {
        return '<tr>' + r.map(function (c) {
          var tag = i === 0 ? 'th' : 'td';
          return '<' + tag + (tis ? ' align="left"' : '') + ' style="border:1px solid #e2e8f0;padding:7px 9px;' + (i === 0 ? 'background-color:#f7f8fa;font-weight:700;' + (tis ? 'text-align:left' : 'text-align:center') : 'text-align:left;color:#1f2937') + '">' + clipInline(c) + '</' + tag + '>';
        }).join('') + '</tr>';
      }).join('') + (tis && hasHead ? '</thead>' : '') + '</table>');
    }
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) { closeList(); closeTbl(); continue; }
      if ((t.match(/\|/g) || []).length >= 2) {
        var cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (x) { return x.trim(); });
        if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) continue;
        closeList(); tbl.push(cells); continue;
      }
      closeTbl();
      var h = /^(#{1,4})\s+(.*)$/.exec(t);
      if (h) {
        closeList();
        out.push(tis
          ? '<h2 style="font-size:19px;font-weight:700;line-height:1.6;color:#111827;margin:26px 0 10px">' + clipInline(h[2]) + '</h2>'
          : '<h2 style="font-size:18px;font-weight:800;line-height:1.5;color:#0f172a;margin:24px 0 10px;padding:2px 0 2px 10px;border-left:4px solid #03c75a">' + clipInline(h[2]) + '</h2>');
        continue;
      }
      if (/^[-*]\s+/.test(t)) {
        if (!ul) { closeList(); out.push('<ul style="margin:8px 0 14px;padding-left:20px">'); ul = true; }
        out.push('<li style="margin:5px 0;line-height:1.85;font-size:15px;color:#1f2937">' + clipInline(t.replace(/^[-*]\s+/, '')) + '</li>'); continue;
      }
      if (/^\d+[.)]\s+/.test(t)) {
        if (!ol) { closeList(); out.push('<ol style="margin:8px 0 14px;padding-left:22px">'); ol = true; }
        out.push('<li style="margin:5px 0;line-height:1.8;font-size:15px;color:#1f2937">' + clipInline(t.replace(/^\d+[.)]\s+/, '')) + '</li>'); continue;
      }
      closeList();
      if (/^>\s?/.test(t)) {
        out.push(tis
          ? '<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #d1d5db;color:#374151;font-size:15px;line-height:1.85">' + clipInline(t.replace(/^>\s?/, '')) + '</blockquote>'
          : '<blockquote style="margin:14px 0;padding:10px 14px;background-color:#f7f8fa;border-left:3px solid #cbd5e1;color:#374151;font-size:14.5px;line-height:1.8">' + clipInline(t.replace(/^>\s?/, '')) + '</blockquote>');
        continue;
      }
      if (/^(-{3,}|\*{3,})$/.test(t)) { out.push('<hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0">'); continue; }
      out.push('<p style="margin:0 0 14px;line-height:1.85;font-size:15px;color:#1f2937">' + clipInline(t) + '</p>');
    }
    closeList(); closeTbl();
    return out.join('\n');
  }
  function clipPlain(mdText) {
    var lines = String(mdText || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) { if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
      if (/^\|?\s*:?-{2,}/.test(t)) continue;   /* 표 구분선 */
      if ((t.match(/\|/g) || []).length >= 2) t = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; }).join(' | ');
      t = t.replace(/^#{1,4}\s+/, '').replace(/^>\s?/, '').replace(/^[-*]\s+/, '· ').replace(/^\d+[.)]\s+/, function (m) { return m.trim() + ' '; });
      t = t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)');
      out.push(t);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  /* 2차 수정본 카드의 제목·본문 — 맨 앞의 '> 🤖 Gemini가 …' 안내 줄은 발행 본문이 아니라 걷어 낸다 */
  function cardTitleForCopy(card) {
    var t = String((card.raw && card.raw.title) || card.title || '');
    return t.replace(/^2차\s*수정본\s*[—\-]\s*/, '').trim();
  }
  function cardBodyForCopy(card) {
    var b = String(card.body || (card.raw && card.raw.body) || '');
    return b.replace(/^(?:\s*>\s*(?:🤖|🧾|🔍)[^\n]*\n+)+/, '').trim();
  }
  /* 네이버 / 티스토리 복사 — 카드 제목·본문을 서식 HTML + 평문으로 함께 싣는다. */
  function copyCardRich(cardId, flavor) {
    var card = (state.cards || []).filter(function (c) { return c.id === cardId; })[0];
    if (!card) { toast('복사할 카드를 찾지 못했습니다.'); return; }
    var body = cardBodyForCopy(card);
    if (!body) { toast('복사할 본문이 없습니다.'); return; }
    var title = cardTitleForCopy(card);
    var isTi = flavor === 'tistory';
    var mdAll = (title ? '# ' + title + '\n\n' : '') + body;
    var html = clipBodyHtml(mdAll, isTi ? 'tistory' : 'naver'), plain = clipPlain(mdAll);
    var cut = 0;
    if (!isTi) {
      /* 삼성 인터넷·네이버 모바일 에디터는 4바이트 이모지 뒤 본문을 버린다 — 클립보드로 나갈 때만 기호로 바꾼다 */
      cut = clipSur(html) + clipSur(plain);
      html = clipEmojiSafe(html); plain = clipEmojiSafe(plain);
      cut = Math.max(0, cut - (clipSur(html) + clipSur(plain)));
    }
    var size = plain.replace(/\s/g, '').length + '자';
    function done(method) {
      toast('📋 ' + (isTi ? '티스토리' : '네이버') + ' 복사 완료' + (title ? ' — 「' + short(title, 22) + '」' : '') +
        ' · ' + size + ' · ' + method + (cut ? ' · 이모지 ' + cut + '개 정리' : '') +
        (isTi ? ' — 티스토리 글쓰기 본문에 붙여넣으세요.' : ' — 스마트에디터에 붙여넣으세요.'), 4600);
    }
    function plainOnly() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(plain).then(function () { done('평문'); }, function () { fallbackCopy(plain); });
        return;
      }
      fallbackCopy(plain);
    }
    if (copyViaEvent(html, plain)) { done('서식'); return; }
    try {
      if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
        navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        })]).then(function () { done('서식'); }, plainOnly);
        return;
      }
    } catch (e) { /* 아래 평문 폴백 */ }
    plainOnly();
  }

  function copyCardBody(cardId) {
    var card = (state.cards || []).filter(function (c) { return c.id === cardId; })[0];
    if (!card) { toast('복사할 카드를 찾지 못했습니다.'); return; }
    var body = cardBodyForCopy(card);
    if (!body) { toast('복사할 본문이 없습니다.'); return; }
    var title = cardTitleForCopy(card);
    var mdAll = (title ? '# ' + title + '\n\n' : '') + body;
    var html = clipBodyHtml(mdAll), plain = clipPlain(mdAll);
    var cut = clipSur(html) + clipSur(plain);
    html = clipEmojiSafe(html); plain = clipEmojiSafe(plain);
    cut = Math.max(0, cut - (clipSur(html) + clipSur(plain)));
    var size = plain.replace(/\s/g, '').length + '자';
    function done(method) {
      toast('📋 ' + (title ? '「' + short(title, 22) + '」 ' : '') + '제목·본문을 복사했습니다 · ' + size + ' · ' + method +
        (cut ? ' · 이모지 ' + cut + '개 정리(네이버 호환)' : '') + ' — 스마트에디터에 붙여넣으세요.', 4600);
    }
    function plainOnly() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(plain).then(function () { done('평문'); }, function () { fallbackCopy(plain); });
        return;
      }
      fallbackCopy(plain);
    }
    if (copyViaEvent(html, plain)) { done('서식'); return; }
    try {
      if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
        navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        })]).then(function () { done('서식'); }, plainOnly);
        return;
      }
    } catch (e) { /* 아래 평문 폴백 */ }
    plainOnly();
  }

  function copyText(t) {
    var s = String(t || '');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(s).then(function () { toast('📋 복사했습니다.'); }, function () { fallbackCopy(s); });
    } else fallbackCopy(s);
  }
  function fallbackCopy(s) {
    try {
      var ta = document.createElement('textarea'); ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('📋 복사했습니다.');
    } catch (e) { toast('복사가 막혔습니다 — 길게 눌러 복사해 주세요.'); }
  }

  /* ── 체험단 탭 ── */
  function salesCampaignHtml() {
    var q = String(state.revuQ2 || '').trim().toLowerCase();
    var type = sel('sales', 'type', 'all');
    var list = revuDedupe(revuCampaigns()).filter(function (c) {
      var hay = [c.title, c.brand, c.category, c.offer, c.platformName, c.platform].join(' ').toLowerCase();
      if (q && hay.indexOf(q) < 0) return false;
      if (type !== 'all' && String(c.type || '').indexOf(type) < 0) return false;
      return true;
    });
    list = list.filter(function (c) { var d = ddayOf(c.deadline); return d == null || d >= 0; });
    list.sort(function (a, b) { return String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')); });
    var rows = list.slice(0, 30).map(function (c) {
      var n = ddayOf(c.deadline), rate = (c.applicants != null && c.capacity) ? (c.applicants / c.capacity).toFixed(1) + ':1' : '';
      return '<div class="item sales-item"><div class="it">' +
        '<a href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="noopener">' + esc(c.title) + '</a>' +
        '<div class="im"><span>' + esc(c.platformName || c.platform || '') + '</span>' +
        ((c.channels || []).length ? '<span class="ch">' + esc(c.channels.join(' · ')) + '</span>' : '') +
        '<span>' + esc(c.type || '') + '</span><span>' + esc(c.category || '') + '</span>' +
        (c.applicants != null ? '<span>신청 ' + nfmt(c.applicants) + (c.capacity ? '/' + c.capacity : '') + '</span>' : '') + (rate ? '<span>경쟁 ' + rate + '</span>' : '') + '</div>' +
        '<div class="im"><span>' + esc(short(c.offer || '', 44)) + '</span>' + (c.missionSummary ? '<span>' + esc(short(c.missionSummary, 50)) + '</span>' : '') + '</div></div>' +
        '<div class="sales-act">' + ddayBadge(n, '마감') + '<button type="button" class="btn sm primary" data-act="support" data-id="' + esc(c.id) + '">✍️ 지원 한마디</button>' +
        '<a class="btn sm" href="' + esc(safeUrl(c.applyUrl || c.url)) + '" target="_blank" rel="noopener">🔗 원문</a></div></div>';
    }).join('');
    return '<div class="row" style="margin-bottom:8px"><input type="text" id="revuQ2" placeholder="제품·브랜드·카테고리" value="' + esc(state.revuQ2 || '') + '" style="flex:1;min-width:150px;background:var(--panel3);border:1px solid var(--line2);border-radius:10px;padding:7px 9px;color:var(--ink)" />' +
      '<button type="button" class="btn" data-act="revuReload">🔄 새로고침</button></div>' +
      chipRow('유형', REVU_TYPES, type, 'sel', ' data-dept="sales" data-key="type"') +
      '<div class="small muted" style="margin:6px 0">마감이 지나지 않은 ' + list.length + '건 중 ' + Math.min(30, list.length) + '건 표시 · 원문 링크에서 조건을 다시 확인하세요.' +
      (state.revuErr ? ' <span class="badge warn">' + esc(state.revuErr) + '</span>' : (state.revuLoading ? ' 불러오는 중…' : '')) + '</div>' +
      (rows || '<div class="empty">조건에 맞는 캠페인이 없습니다 — 키워드를 비우거나 유형을 [전체]로 바꿔 보세요.</div>');
  }

  /* ── 리뷰 탭 ── */
  function mallLoad(force) {
    if (state.mall && !force) return;
    if (state.mallLoading) return;
    state.mallLoading = true;
    /* 06:50 수집기가 revu 데이터에 함께 실은 mallCampaigns 를 먼저 본다(매일 갱신).
       없으면 별도 사본(data/mall-campaigns.json)으로 넘어간다. */
    fetchJson('./data/revu-campaigns.json', 25000).then(function (j) {
      var m = j && j.mallCampaigns;
      if (m && (m.campaigns || []).length) return m;
      return fetchJson(MALL_URL, 25000);
    }).then(function (m) {
      state.mall = { items: (m && m.campaigns) || [], meta: (m && m.meta) || {}, at: Date.now() };
      state.mallErr = '';
      state.mallLoading = false;
      if (state.tab === 'sales') render();
    }).catch(function (e) {
      state.mallErr = shortErr(e); state.mallLoading = false;
      if (state.tab === 'sales') render();
    });
  }
  function mallFilter() {
    var q = String(state.mallQ || '').trim().toLowerCase();
    var typ = sel('sales', 'mallType', 'all');
    return ((state.mall || {}).items || []).filter(function (c) {
      if (typ !== 'all' && String(c.platform) !== typ) return false;
      if (!q) return true;
      var hay = [c.title, c.offer, c.category, c.platformName].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    }).filter(function (c) {
      var d = ddayOf(c.deadline);
      return d == null || d >= 0;
    }).sort(function (a, b) {
      return String(a.deadline || '9999').localeCompare(String(b.deadline || '9999'));
    });
  }
  function salesMallHtml() {
    mallLoad(false);
    var m = state.mall || {};
    var meta = m.meta || {};
    var list = mallFilter();
    var typ = sel('sales', 'mallType', 'all');
    var at = meta.collectedAt ? timeAgo(meta.collectedAt) : '';
    var head = '<div class="banner ' + (state.mallErr ? 'warn' : 'ok') + '" style="margin-bottom:8px"><span aria-hidden="true">🛍️</span><div>' +
      (state.mallErr ? '쇼핑몰 공고를 읽지 못했습니다: ' + esc(state.mallErr)
        : '대형 쇼핑몰이 자사몰에서 직접 모집하는 체험단입니다' + (at ? ' · ' + esc(at) + ' 집계' : '') +
          ' · 신청은 각 몰에서 본인 계정으로 합니다') +
      ' <button type="button" class="btn sm" data-act="mallReload">🔄 다시</button></div></div>';
    var counts = {};
    ((m.items || [])).forEach(function (c) { counts[c.platform] = (counts[c.platform] || 0) + 1; });
    var chips = chipRow('몰', MALL_TYPES.map(function (t) {
      return { k: t.k, label: t.label, sub: t.k === 'all' ? String((m.items || []).length) : String(counts[t.k] || 0) };
    }), typ, 'sel', ' data-dept="sales" data-key="mallType"');
    var rows = list.slice(0, 40).map(function (c) {
      var n = ddayOf(c.deadline);
      var rate = (c.applicants != null && c.capacity) ? (c.applicants / c.capacity) : null;
      return '<div class="item sales-item"><div class="it">' +
        '<a href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="noopener">' + esc(c.title) + '</a>' +
        '<div class="im"><span class="badge info">' + esc(MALL_NAME[c.platform] || c.platformName || '') + '</span>' +
          '<span>' + esc(c.category || '상품') + '</span>' +
          (c.applicants != null ? '<span>신청 ' + nfmt(c.applicants) + (c.capacity ? '/' + c.capacity : '') + '</span>' : '') +
          (rate != null ? '<span>경쟁 ' + (Math.round(rate * 10) / 10) + ':1</span>' : '') +
          (c.announce ? '<span>발표 ' + esc(c.announce) + '</span>' : '') + '</div>' +
        '<div class="im"><span>' + esc(short(c.offer || '제공내역은 원문에서 확인', 46)) + '</span></div></div>' +
        '<div class="sales-act">' + ddayBadge(n, '마감') +
        '<a class="btn sm" href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="noopener">🔗 원문</a></div></div>';
    }).join('');
    var ex = (meta.excluded || []).map(function (e) { return esc(e.name) + ' — ' + esc(e.reason); });
    return head +
      '<div class="row" style="margin-bottom:8px"><input type="text" id="mallQ" placeholder="제품·브랜드 검색" value="' + esc(state.mallQ || '') + '" style="flex:1;min-width:150px;background:var(--panel3);border:1px solid var(--line2);border-radius:10px;padding:7px 9px;color:var(--ink)" /></div>' +
      chips +
      '<div class="small muted" style="margin:6px 0">마감이 지나지 않은 ' + list.length + '건 중 ' + Math.min(40, list.length) + '건 표시 · 원문에서 조건을 다시 확인하세요.</div>' +
      (rows || '<div class="empty">조건에 맞는 쇼핑몰 공고가 없습니다.</div>') +
      (ex.length ? '<div class="small muted" style="margin-top:8px;line-height:1.7">제외 — ' + ex.join(' / ') + '</div>' : '');
  }

  function salesReviewHtml() {
    var sy = state.revuSync;
    if (!sy && !state.revuSyncErr && !state.revuSyncLoading) revuSyncLoad();
    var head = '<div class="banner ' + (state.revuSyncErr ? 'warn' : 'ok') + '" style="margin-bottom:8px"><span aria-hidden="true">☁️</span><div>' +
      (state.revuSyncLoading ? 'revu-studio 지원함을 읽는 중…' : (state.revuSyncErr ? '지원함을 읽지 못했습니다: ' + esc(state.revuSyncErr) : 'revu-studio 지원함과 같은 저장소를 읽었습니다 (' + esc((sy && sy.updatedAt) ? timeAgo(sy.updatedAt) : '') + ')')) +
      ' <button type="button" class="btn sm" data-act="revuSyncReload">🔄 다시</button></div></div>';
    if (!sy) return head + '<div class="empty"><span class="big">✍️</span>revu-studio 에서 지원함에 담으면 여기에 표시됩니다.</div>';
    var cart = (sy.cart || []);
    var rows = cart.map(function (id) {
      var c = revuById(id);
      if (!c) return null;
      var st = (sy.status || {})[id] || 'applied';
      return { c: c, st: st, key: id };
    }).filter(Boolean);
    if (!rows.length) return head + '<div class="empty"><span class="big">🗂</span>지원함이 비어 있습니다 — 체험단 탭에서 원문을 열어 신청한 뒤 revu-studio 에 담아 주세요.</div>';
    rows.sort(function (a, b) {
      var rank = function (r) { return r.st === 'selected' || r.st === 'reviewed' ? 0 : (r.st === 'applied' ? 1 : 2); };
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      var da = ddayOf(a.c.announce), db = ddayOf(b.c.announce);
      if (da == null && db == null) return 0; if (da == null) return 1; if (db == null) return -1; return da - db;
    });
    var won = rows.filter(function (r) { return r.st === 'selected' || r.st === 'reviewed'; });
    var L = '<div class="kpis" style="margin-bottom:8px"><div class="kpi"><div class="k">지원함</div><div class="v">' + rows.length + '건</div><div class="s">revu-studio</div></div>' +
      '<div class="kpi"><div class="k">발표 대기</div><div class="v">' + rows.filter(function (r) { return r.st === 'applied'; }).length + '건</div><div class="s">발표일 D-day</div></div>' +
      '<div class="kpi"><div class="k">당첨·작성</div><div class="v">' + won.length + '건</div><div class="s">리뷰 초안 만들기</div></div></div>';
    var purge = revuPurgeIds();
    L += '<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">' +
      '<button type="button" class="btn sm bad" data-act="revuPurge"' + (purge.length && !state.revuBusy ? '' : ' disabled') + '>🧹 만료·미선정 일괄 정리' + (purge.length ? ' (' + purge.length + '건)' : '') + '</button>' +
      '<span class="small muted">지우기 전에 확인 창이 뜹니다 · 당첨·리뷰완료는 남깁니다</span>' +
      (state.revuBusy ? '<span class="badge info">⏳ 저장 중…</span>' : '') + '</div>';
    L += '<div class="items">' + rows.map(function (r) {
      var c = r.c, an = ddayOf(c.announce), rb = ddayOf(c.registerBy);
      var stTxt = { applied: '신청완료', selected: '🎉 선정됨', reviewed: '✍️ 리뷰완료', dropped: '😢 미선정' }[r.st] || r.st;
      return '<div class="item sales-item"><div class="it"><a href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="noopener">' + esc(c.title) + '</a>' +
        '<div class="im"><span class="badge ' + (r.st === 'selected' || r.st === 'reviewed' ? 'ok' : (r.st === 'applied' ? 'info' : '')) + '">' + esc(stTxt) + '</span><span>' + esc(c.platformName || c.platform || '') + '</span>' +
        (c.announce ? '<span>발표 ' + esc(c.announce) + '</span>' : '') + (c.registerBy ? '<span>등록마감 ' + esc(c.registerBy) + '</span>' : '') + (c.archived && !c.offer ? '<span class="muted">상세 만료 — 번호 링크</span>' : '') + '</div></div>' +
        '<div class="sales-act">' + ddayBadge(an, '발표') + ddayBadge(rb, '등록') +
        '<button type="button" class="btn sm ' + (won.indexOf(r) >= 0 ? 'primary' : '') + '" data-act="revuDraft" data-id="' + esc(c.id) + '">✍️ 리뷰 초안</button>' +
        '<button type="button" class="btn sm bad" data-act="revuDel" data-id="' + esc(c.id) + '" title="이 캠페인을 내 지원함에서 지웁니다">🗑 삭제</button></div></div>';
    }).join('') + '</div>';
    L += '<div class="row" style="margin-top:10px"><span class="small muted">당첨되지 않아도 제품명을 직접 넣어 초안을 만들 수 있습니다.</span>' +
      '<button type="button" class="btn sm" data-act="revuDraft" data-id="">✍️ 직접 입력</button></div>';
    return head + L;
  }

  function viewSales() {
    var tab = state.salesTab || 'campaign';
    revuLoadIndex(false);
    if (tab === 'review') revuSyncLoad(false);
    var panel = '<section class="panel instr"><div class="instr-head"><b>🤝 영업부</b><span class="hint">체험단·리뷰를 한곳에서 — 신청 한마디부터 리뷰 초안·검수까지</span></div>' +
      chipRow('업무', [{ k: 'campaign', label: '🎁 체험단', icon: '' }, { k: 'mall', label: '🛍️ 쇼핑몰', icon: '' }, { k: 'review', label: '✍️ 리뷰 (내 지원함·당첨작성)', icon: '' }], tab, 'salesTab') +
      '</section>';
    return panel + '<div class="panel pad" style="margin-top:10px">' + (tab === 'review' ? salesReviewHtml() : (tab === 'mall' ? salesMallHtml() : salesCampaignHtml())) + '</div>' + cardsHtml('sales') + keyHint();
  }

  /* 리뷰 초안 — 제품/가이드/내 경험을 받아 카드로. AI 금지 캠페인은 개요·캡션만. */
  function openRevuDraft(id) {
    var c = id ? revuById(id) : null;
    var aiBan = !!(c && c.flags && c.flags.aiBanned);
    openModal('<h2 id="sheetTitle">✍️ 리뷰 초안' + (c ? ' — ' + esc(short(c.title, 22)) : '') + '</h2>' +
      (c ? '<div class="small muted">' + esc(c.platformName || '') + ' · ' + esc(c.offer || '') + (c.missionSummary ? ' · ' + esc(short(c.missionSummary, 70)) : '') + '</div>' : '') +
      (aiBan ? '<div class="banner warn" style="margin-top:8px"><span aria-hidden="true">⚠️</span><div>이 캠페인은 <b>생성형 AI 작성 금지</b> 조항이 있습니다 — 본문 전체 대신 개요·사진 캡션만 만듭니다.</div></div>' : '') +
      '<div class="field"><span class="lab">제품명</span><input type="text" id="rvName" value="' + esc(c ? (c.title || '') : '') + '" placeholder="예) 교동 단백국밥 2종" data-autofocus /></div>' +
      '<div class="field"><span class="lab">미션·가이드라인 (선택)</span><textarea id="rvGuide" rows="2" placeholder="본문 1000자 이상 · 사진 15장 · 키워드 포함 등">' + esc(c && c.missionSummary ? c.missionSummary : '') + '</textarea></div>' +
      '<div class="field"><span class="lab">내가 겪은 것 (한 줄씩)</span><textarea id="rvExp" rows="3" placeholder="예) 아침에 데워 먹기 편했음 / 국물이 짰음 / 아이도 잘 먹음"></textarea>' +
      '<div class="hint">내가 쓴 경험이 들어가야 AI 티가 나지 않습니다.</div></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn primary" data-act="revuDraftGo" data-id="' + esc(c ? c.id : '') + '">초안 만들기</button></div>');
  }
  function revuDraftGo(id) {
    var c = id ? revuById(id) : null;
    var name = (($('#rvName') || {}).value || '').trim();
    var guide = (($('#rvGuide') || {}).value || '').trim();
    var exp = (($('#rvExp') || {}).value || '').trim();
    if (!name) { toast('제품명을 넣어 주세요.'); return; }
    var aiBan = !!(c && c.flags && c.flags.aiBanned);
    closeModal();
    state.runBusy = true; state.runMsg = '리뷰 초안 준비 중…'; render();
    var mk = function (body, by, tone) {
      state.runBusy = false; state.runMsg = '';
      state.lastRun.sales = { id: id };
      var pack = { keyword: name, candidate: { title: name }, news: [], blogs: [], counts: { skipped: 0 }, numbers: [] };
      var card = mkCard({
        dept: 'sales', title: '✍️ 리뷰 초안 — ' + short(name, 30),
        subtitle: (c ? (c.platformName || '') + ' · ' + (c.offer || '') : '직접 입력') + ' · ' + by,
        body: body, badge: by, badgeTone: tone,
        sources: c ? [{ title: c.title, publisher: c.platformName || '체험단', url: c.url }] : [],
        raw: { title: '리뷰 초안 — ' + name, body: body, keyword: name }, tplKey: 'revu', stage: 'media', jobSent: false,
        score: null
      });
      toast('리뷰 초안을 만들었습니다 — 다듬은 뒤 품질검증팀으로 넘길 수 있습니다.');
      render();
      return card;
    };
    if (aiBan) {
      var outline = '## ' + name + ' 리뷰 개요 (직접 작성용)\n\n- 첫 문단: 어떤 상황에서 왜 골랐는지 한 줄\n- 구성품·첫인상: 사진 3장 (박스·구성·설치)\n- 실제 사용: 좋았던 점 2 + 아쉬운 점 1 (사진 6~8장)\n- 누구에게 맞는지: 한 줄\n- 마무리: 다시 살지\n\n### 사진 캡션 아이디어\n1. 도착한 모습 — 포장 상태\n2. 구성품 한 장\n3. 실제 사용 장면\n4. 장점 장면\n5. 아쉬웠던 장면\n\n> 이 캠페인은 생성형 AI 작성 금지 조항이 있습니다 — 위 개요만 참고하고 본문은 직접 쓰세요.';
      mk(outline, '개요(직접 작성)', 'gold');
      return;
    }
    var prompt = '너는 체험단 리뷰를 쓰는 블로거다. 아래 캠페인 조건과 내가 겪은 경험만 근거로 블로그 리뷰 초안을 써라.\n' +
      '조건: ① 첫인상·선정 이유 → 핵심 포인트 3가지 → 솔직한 아쉬운 점·꿀팁 → 한 줄 총평 순서 ② 장점만 늘어놓지 말 것 ③ 900~1,600자 ④ 협찬 사실을 첫머리에 한 줄로 밝힘 ⑤ 과장·최고/완벽 같은 단정 금지 ⑥ 내가 겪은 경험(' + (exp || '없음') + ')을 반드시 1곳 이상 인용.\n' +
      '캠페인: ' + (c ? (c.title + ' / ' + (c.offer || '') + ' / ' + (c.missionSummary || '')) : name) + '\n가이드: ' + (guide || '없음') + '\n\nJSON만 출력: {"title":"","body":"마크다운"}';
    gemini(prompt, 'draft').then(function (j) {
      var body = (j && j.body) || '';
      mk((j && j.title ? '# ' + j.title + '\n\n' : '') + body, hasUserKey() ? 'Gemini' : '🦊 서버 AI', 'info');
    }).catch(function (e) {
      var rule = '## ' + name + ' 리뷰 뼈대\n\n' + (exp ? exp.split('\n').filter(Boolean).map(function (x, i) { return (i + 1) + ') ' + x; }).join('\n') + '\n\n' : '') +
        '### 1) 첫인상·선정 이유\n- 어떤 상황에서 골랐는지 한 줄\n\n### 2) 핵심 포인트 3가지\n1) \n2) \n3) \n\n### 3) 솔직한 아쉬운 점·꿀팁\n- \n\n### 4) 한 줄 총평\n- \n\n> AI 실패(' + shortErr(e) + ') — 뼈대만 만들었습니다. 경험을 채워 주세요.';
      mk(rule, '규칙엔진', 'gold');
    });
  }

  /* ══════════════════════ 📡 상단 실시간 티커 ══════════════════════ */
  function tickerItems() {
    var b = ((state.ticker || {}).brief) || ((state.fin || {}).brief) || {};
    var out = [];
    (b.indices || []).forEach(function (i) {
      out.push({ n: i.name, v: nfmt(i.price), p: i.changePct, s: i.status === 'CLOSE' ? '종가' : '' });
    });
    (b.futures || []).forEach(function (i) {
      out.push({ n: i.name, v: nfmt(i.price), p: i.changePct, s: '선물' });
    });
    if (b.fx && b.fx.price != null) out.push({ n: b.fx.name || '원/달러', v: nfmt(b.fx.price) + '원', p: b.fx.changePct, s: '' });
    return out;
  }
  function renderTicker() {
    var host = $('#tickerIn'); if (!host) return;
    var b = ((state.ticker || {}).brief) || ((state.fin || {}).brief) || null;
    if (!b) {
      host.innerHTML = '<span class="tk-phase">📡 지수</span><span class="tick mut">' + (state.tickerErr ? ('불러오지 못했습니다 (' + esc(state.tickerErr) + ')') : '불러오는 중…') + '</span>';
      return;
    }
    var items = tickerItems();
    var one = '<span class="tk-phase" title="' + esc(b.generatedAtLabel || '') + '">' + esc(b.marketPhaseLabel || '시황') + '</span>' +
      items.map(function (x) {
        return '<span class="tick"><span class="tn">' + esc(x.n) + '</span><b class="' + dirCls(x.p) + '">' + esc(x.v) + '</b>' +
          '<span class="tp ' + dirCls(x.p) + '">' + esc(pctTxt(x.p)) + '</span>' + (x.s ? '<span class="ts">' + esc(x.s) + '</span>' : '') + '</span>';
      }).join('') +
      '<span class="tick tk-at">' + esc((b.generatedAtKst || '') + ' KST' + (b.partial ? ' · 일부 지연' : '')) + '</span>';
    host.innerHTML = '<div class="tk-run">' + one + '<span class="tk-gap" aria-hidden="true">·</span>' + one.replace(/<span class="tk-phase"[^>]*>[\s\S]*?<\/span>/, '') + '</div>';
  }
  function loadTicker(force) {
    if (!force && state.ticker && Date.now() - state.tickerAt < 60000) { renderTicker(); return; }
    fetchJson(FIN_API + '/api/live-briefing', 18000).then(function (j) {
      state.ticker = { brief: j, at: Date.now() }; state.tickerAt = Date.now(); state.tickerErr = '';
      if (j) { state.fin = state.fin || {}; if (!state.fin.brief) state.fin.brief = j; }
      renderTicker();
    }).catch(function (e) {
      state.tickerErr = shortErr(e); renderTicker();
    });
  }

  /* scripts/newsroom_routine.py 가 만든 결재함 대기 카드를 읽어 한 번만 넣는다 */
  function loadPending() {
    fetchJson('./data/newsroom_pending.json', 15000).then(function (j) {
      var items = (j && j.items) || [];
      if (!items.length) return;
      var seen = lsJson('nr.v2.pendingSeen', {}) || {};
      var added = 0;
      items.forEach(function (it) {
        if (!it || !it.id || seen[it.id]) return;
        if (state.cards.some(function (c) { return c.id === it.id; })) { seen[it.id] = 1; return; }
        seen[it.id] = 1;
        var card = Object.assign({ at: it.at || new Date().toISOString(), status: '대기', likes: 0, sys: 1 }, it);
        state.cards.unshift(card); added++;
      });
      lsJsonSet('nr.v2.pendingSeen', seen);
      if (added) {
        state.cards = state.cards.slice(0, 100); saveCards(); render();
        toast('⏰ 루틴이 만든 카드 ' + added + '건을 결재함에 넣었습니다.', 4000);
      }
    }).catch(function () {});
  }

  /* ══════════════════════ ⏰ 루틴 시간표 (localStorage + Supabase 공유) ══════════════════════ */
  function routineDefault() {
    return [{ t: '09:00', cat: 'books', note: '도서' }, { t: '10:00', cat: 'deals', note: '쇼핑·특가' }, { t: '11:00', cat: 'travel', note: '여행' }, { t: '16:00', cat: 'books', note: '도서' }];
  }
  function routineCat(k) { return ROUTINE_CATS.filter(function (c) { return c.k === k; })[0] || { k: k, label: k, icon: '•' }; }
  function routineNormalize(o) {
    var slots = (o && o.slots) || [];
    slots = slots.filter(function (s) { return s && /^\d{1,2}:\d{2}$/.test(String(s.t || '')); }).map(function (s) {
      return { t: ('0' + s.t).slice(-5), cat: s.cat || 'books', note: s.note || '' };
    });
    slots.sort(function (a, b) { return a.t.localeCompare(b.t); });
    return { slots: slots.slice(0, 16), savedAt: (o && o.savedAt) || 0 };
  }
  function routineLoad() {
    var local = lsJson(LS.routine, null);
    if (local && local.slots) { state.routine = routineNormalize(local); state.routineSavedAt = local.savedAt || 0; }
    else { state.routine = { slots: routineDefault(), savedAt: 0 }; }
    routinePull();
  }
  function routinePull() {
    var u = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(ROUTINE.code) + '&select=code,data,updated_at';
    fetch(u, { headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key }, cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rows) {
        var d = rows && rows[0] && rows[0].data;
        if (!d || !d.slots) return;
        var remote = routineNormalize(d);
        if ((remote.savedAt || 0) > (state.routineSavedAt || 0)) {
          state.routine = remote; state.routineSavedAt = remote.savedAt || 0;
          lsJsonSet(LS.routine, remote);
          state.routineMsg = '☁️ 다른 기기의 시간표를 불러왔습니다 (' + timeAgo(new Date(remote.savedAt).toISOString()) + ')';
          try { renderMap(); } catch (e) {}
          if (state.tab === 'secretary') render();
        }
      }).catch(function () {});
  }
  function routinePush(cb) {
    var payload = { slots: state.routine.slots, savedAt: state.routine.savedAt };
    fetch(SB.url + '/rest/v1/' + SB.table + '?on_conflict=code', {
      method: 'POST',
      headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ code: ROUTINE.code, data: payload, updated_at: new Date().toISOString() }])
    }).then(function (r) { cb(r.ok ? '' : ('HTTP ' + r.status)); }).catch(function (e) { cb(shortErr(e)); });
  }
  function routineSave() {
    if (!state.routine) state.routine = { slots: routineDefault(), savedAt: 0 };
    state.routine.savedAt = Date.now();
    lsJsonSet(LS.routine, { slots: state.routine.slots, savedAt: state.routine.savedAt });
    state.routineSavedAt = state.routine.savedAt;
    state.routineMsg = '💾 이 기기에 저장했습니다 — ☁️ 공유 중…';
    render();
    routinePush(function (err) {
      state.routineMsg = err ? ('☁️ 공유 실패(' + err + ') — 이 기기에는 저장됨') : '☁️ 이 기기 + Supabase 공유 저장 완료';
      toast(state.routineMsg);
      render();
    });
  }
  function routineNext() {
    var slots = (state.routine || {}).slots || [];
    if (!slots.length) return null;
    var now = new Date(), cur = now.getHours() * 60 + now.getMinutes();
    for (var i = 0; i < slots.length; i++) {
      var p = String(slots[i].t).split(':'), m = (+p[0]) * 60 + (+p[1]);
      if (m >= cur) return { s: slots[i], idx: i, inMin: m - cur };
    }
    var p0 = String(slots[0].t).split(':');
    return { s: slots[0], idx: 0, inMin: (24 * 60 - cur) + (+p0[0]) * 60 + (+p0[1]) };
  }
  function routinePanelHtml() {
    var slots = (state.routine || {}).slots || [];
    var nx = routineNext();
    var list = slots.length ? slots.map(function (s, i) {
      var c = routineCat(s.cat);
      return '<div class="rt-row"><b>' + esc(s.t) + '</b><span>' + (c.icon || '') + ' ' + esc(c.label) + '</span><span class="small muted">' + esc(s.note || '') + '</span>' +
        '<button type="button" class="btn sm" data-act="routineRun" data-i="' + i + '">지금 실행</button></div>';
    }).join('') : '<div class="small muted">시간표가 비어 있습니다 — [⏰ 루틴 편집]으로 09:00 도서처럼 칸을 채워 주세요.</div>';
    return '<section class="panel pad" style="margin-top:10px"><div class="row" style="justify-content:space-between">' +
      '<b>⏰ 루틴 시간표</b><span class="spacer"></span>' +
      '<button type="button" class="btn sm" data-act="routineEdit">⚙️ 편집</button><button type="button" class="btn sm" data-act="routineSync">☁️ 새로고침</button></div>' +
      (nx ? '<div class="small muted" style="margin:3px 0 6px">다음: <b>' + esc(nx.s.t) + ' ' + esc(routineCat(nx.s.cat).label) + '</b> · ' + (nx.inMin < 60 ? nx.inMin + '분 뒤' : Math.floor(nx.inMin / 60) + '시간 ' + (nx.inMin % 60) + '분 뒤') + '</div>' : '') +
      '<div class="rt-list">' + list + '</div>' +
      (state.routineMsg ? '<div class="small ' + (/실패|⚠️/.test(state.routineMsg) ? 'bad' : 'muted') + '" style="margin-top:5px">' + esc(state.routineMsg) + '</div>' : '') +
      '<div class="small muted" style="margin-top:5px">저장한 시간표는 scripts/newsroom_routine.py 가 읽어 자동 조사→초안→검수→결재함 대기까지 실행합니다.</div></section>';
  }

  /* ⏰ 시·분은 시계 다이얼(input[type=time]) 대신 드롭다운 2개로 — 폰에서 다이얼이 떠 시간을 고치기 불편하다는 지적(12/6) */
  var RT_MIN_STEP = 5;
  function rtSplit(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    var h = m ? Math.max(0, Math.min(23, +m[1])) : 9;
    var mi = m ? Math.max(0, Math.min(59, +m[2])) : 0;
    return { h: h, m: mi };
  }
  function rtHourOpts(cur) {
    var out = '';
    for (var i = 0; i < 24; i++) {
      var v = (i < 10 ? '0' : '') + i;
      out += '<option value="' + v + '"' + (i === cur ? ' selected' : '') + '>' + v + '</option>';
    }
    return out;
  }
  /* 5분 단위 + 이미 저장된 값이 5분 단위가 아니면(예: 17:34) 그 분도 넣는다 */
  function rtMinOpts(cur) {
    var vals = [];
    for (var i = 0; i < 60; i += RT_MIN_STEP) vals.push(i);
    if (vals.indexOf(cur) < 0) { vals.push(cur); vals.sort(function (a, b) { return a - b; }); }
    return vals.map(function (i) {
      var v = (i < 10 ? '0' : '') + i;
      return '<option value="' + v + '"' + (i === cur ? ' selected' : '') + '>' + v + '</option>';
    }).join('');
  }
  function rtTimeHtml(t, i) {
    var p = rtSplit(t);
    return '<span class="rt-time"><select data-rt="th" data-i="' + i + '" aria-label="시">' + rtHourOpts(p.h) + '</select>' +
      '<span class="rt-col" aria-hidden="true">:</span>' +
      '<select data-rt="tm" data-i="' + i + '" aria-label="분">' + rtMinOpts(p.m) + '</select></span>';
  }

  function openRoutine() {
    if (!state.routine) state.routine = { slots: routineDefault(), savedAt: 0 };
    var rows = state.routine.slots.map(function (s, i) {
      return '<div class="rt-edit">' + rtTimeHtml(s.t, i) +
        '<select data-rt="cat" data-i="' + i + '">' + ROUTINE_CATS.map(function (c) {
          return '<option value="' + esc(c.k) + '"' + (c.k === s.cat ? ' selected' : '') + '>' + c.icon + ' ' + esc(c.label) + '</option>';
        }).join('') + '</select>' +
        '<input type="text" value="' + esc(s.note || '') + '" data-rt="note" data-i="' + i + '" placeholder="메모(선택)" />' +
        '<button type="button" class="btn sm bad" data-act="routineDel" data-i="' + i + '">✕</button></div>';
    }).join('');
    openModal('<h2 id="sheetTitle">⏰ 루틴 시간표 편집</h2>' +
      '<div class="small muted">시간대별로 그때 다룰 카테고리를 정합니다. 저장하면 이 기기 + Supabase family_sync(' + esc(ROUTINE.code) + ')에 함께 보관합니다.</div>' +
      '<div id="rtRows" style="margin-top:10px">' + (rows || '<div class="small muted">칸이 없습니다 — [칸 추가]를 눌러 주세요.</div>') + '</div>' +
      '<div class="row" style="margin-top:8px"><button type="button" class="btn" data-act="routineAdd">➕ 칸 추가</button>' +
      '<span class="small muted">예) 09:00 도서 · 10:00 쇼핑 · 11:00 여행 · 16:00 도서</span></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn primary" data-act="routineSave">저장</button></div>');
  }
  function routineCollectModal() {
    var rows = $$('#rtRows .rt-edit');
    var slots = rows.map(function (r) {
      var h = ($('[data-rt="th"]', r) || {}).value || '';
      var mi = ($('[data-rt="tm"]', r) || {}).value || '';
      var t = (/^\d{1,2}$/.test(h) && /^\d{2}$/.test(mi)) ? (('0' + h).slice(-2) + ':' + mi) : '';
      var cat = ($('[data-rt="cat"]', r) || {}).value || 'books';
      var note = ($('[data-rt="note"]', r) || {}).value || '';
      return { t: t, cat: cat, note: note };
    }).filter(function (s) { return /^\d{2}:\d{2}$/.test(s.t); });
    state.routine = routineNormalize({ slots: slots, savedAt: state.routineSavedAt || 0 });
  }
  /* 메모 칸은 자유 입력이라 '쇼핑 커넥트' 같은 라벨이 들어올 수 있다 — 그런 말은 키워드로 쓰지 않는다 */
  function shopKwFromNote(n) {
    n = String(n || '').trim();
    if (!n || /쇼핑|커넥트|특가|핫템/.test(n)) return '';
    return n;
  }
  function routineRun(i) {
    var s = ((state.routine || {}).slots || [])[i]; if (!s) return;
    var c = routineCat(s.cat);
    if (s.cat === 'shopping') {
      state.shopQ = shopKwFromNote(s.note);
      setSel('research', 'cat', 'shop');
      state.tab = 'research'; lsSet(LS.tab, 'research'); render(); window.scrollTo({ top: 0 });
      toast('⏰ 루틴 — 🛍️ 쇼핑 커넥트' + (state.shopQ ? ' 「' + state.shopQ + '」' : '') + ' 후보를 모읍니다.');
      setTimeout(function () { runShop(); }, 300); return;
    }
    if (s.cat === 'stock') { state.tab = 'economy'; state.finOpen = 'brief'; lsSet(LS.tab, 'economy'); render(); toast('⏰ 루틴 — 금융분석팀 실시간 브리핑을 엽니다.'); finLoad(true); return; }
    if (s.cat === 'revu') { state.tab = 'sales'; state.salesTab = 'campaign'; lsSet(LS.tab, 'sales'); render(); toast('⏰ 루틴 — 영업부 체험단을 엽니다.'); return; }
    if (s.cat === 'deals') { setSel('research', 'cat', 'deals'); state.tab = 'research'; lsSet(LS.tab, 'research'); render(); setTimeout(function () { runResearch('deals', '3'); }, 300); return; }
    if (s.cat === 'moneykw') {
      setSel('research', 'cat', 'moneykw');
      state.tab = 'research'; lsSet(LS.tab, 'research'); render(); window.scrollTo({ top: 0 });
      toast('⏰ 루틴 — 💎 검색유입 돈되는 키워드를 모읍니다.');
      setTimeout(function () { runMoney(); }, 320); return;
    }
    setSel('research', 'cat', 't:' + s.cat);
    setKw('research', '');
    state.tab = 'research'; lsSet(LS.tab, 'research'); render(); window.scrollTo({ top: 0 });
    toast('⏰ 루틴 — ' + c.label + ' 조사를 시작합니다.');
    setTimeout(function () { runResearch('t:' + s.cat, sel('research', 'days', '3')); }, 320);
  }

  /* ────────────────────────── 렌더 ────────────────────────── */
  function render() {
    if (state.tab !== 'mind' && brTimer) breathStop();
    renderHeader(); renderTabs(); renderMap();
    var main = $('#main'); if (!main) return;
    if (state.loading) {
      main.innerHTML = '<div class="panel pad" style="margin-top:10px"><div class="sk" style="width:45%;margin-bottom:8px"></div><div class="sk" style="width:80%;margin-bottom:8px"></div><div class="sk" style="width:60%"></div></div>';
      return;
    }
    if (!state.data) {
      main.innerHTML = '<div class="banner warn"><span aria-hidden="true">⚠️</span><div><b>실측 자료를 읽지 못했습니다</b> (' + esc(state.dataError) + ')<br>' +
        'data/newsroom_latest.json 이 아직 배포되지 않았거나 네트워크가 막혔습니다.</div></div>' +
        '<div class="row" style="margin-top:8px"><button type="button" class="btn primary" data-act="refresh">🔄 다시 읽기</button>' +
        '<button type="button" class="btn" data-act="settings">⚙️ 설정</button></div>' +
        (state.cards.length ? '<div class="sec-title">이 브라우저에 남은 카드</div><div class="cards">' + state.cards.slice(0, 12).map(function (c) { return cardHtml(c); }).join('') + '</div>' : '');
      return;
    }
    var v = '';
    if (state.tab === 'secretary') v = viewSecretary();
    else if (state.tab === 'economy') v = viewEconomy();
    else if (state.tab === 'tech') v = viewTech();
    else if (state.tab === 'sales') v = viewSales();
    else if (state.tab === 'research') v = viewResearch();
    else if (state.tab === 'deep') v = viewDeep();
    else if (state.tab === 'content') v = viewContent();
    else if (state.tab === 'verify') v = viewVerify();
    else if (state.tab === 'mind') v = viewMind();
    else if (state.tab === 'inbox') v = viewInbox();
    else if (state.tab === 'manual') v = viewManual();
    main.innerHTML = (PIPE_TABS[state.tab] ? pipelineHtml(state.tab) : '') + v;
    main.style.overflowX = 'hidden';
    if (state.tab === 'secretary') { sajuEnsure(); wdEnsure(false); }
    if (state.tab === 'mind') mindAfterRender();
  }

  /* ────────────────────────── 이벤트 ────────────────────────── */
  function onChip(dept, key, v) {
    setSel(dept, key, v);
    if (dept === 'manual' && key === 'scope' && v === 'dept') { /* no-op */ }
    render();
  }

  function bind() {
    var mallQT = null;
    document.addEventListener('input', function (e) {
      var el = e.target;
      if (!el || !el.getAttribute) return;
      var d = el.getAttribute('data-kwdept');
      if (d) setKw(d, el.value);
      var sf = el.getAttribute('data-secf');
      if (sf) { state.secForm = state.secForm || {}; state.secForm[sf] = el.value; }
    });
    document.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.getAttribute) return;
      var sf = el.getAttribute('data-secf');
      if (sf) { state.secForm = state.secForm || {}; state.secForm[sf] = el.value; }
    });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var act = b.getAttribute('data-act');
      var id = b.getAttribute('data-id');
      if (act === 'mapmode') { setMapMode(b.getAttribute('data-v')); return; }
      else if (act === 'wdReload') { state.wd = null; wdPaint(); wdEnsure(true); toast('업무 대시보드를 다시 읽습니다…', 1500); }
      else if (act === 'wdSend') { wdSend(); }
      else if (act === 'tab') { state.tab = b.getAttribute('data-tab'); lsSet(LS.tab, state.tab); render(); window.scrollTo({ top: 0 }); }
      else if (act === 'sel') {
        if (b.getAttribute('data-dept') === 'manual') { setSel('manual', b.getAttribute('data-key'), b.getAttribute('data-v')); render(); return; }
        onChip(b.getAttribute('data-dept'), b.getAttribute('data-key'), b.getAttribute('data-v'));
      }
      else if (act === 'run') { doRun(b.getAttribute('data-dept')); }
      else if (act === 'kwq') { setKw(b.getAttribute('data-dept'), b.getAttribute('data-v')); render(); }
      else if (act === 'kwclear') { setKw(b.getAttribute('data-dept'), ''); render(); }
      else if (act === 'status') {
        var c = state.cards.filter(function (x) { return x.id === id; })[0]; if (!c) return;
        c.status = b.getAttribute('data-status'); saveCards(); render();
        toast('카드를 「' + c.status + '」으로 옮겼습니다.');
      }
      else if (act === 'studio') {
        var c2 = state.cards.filter(function (x) { return x.id === id; })[0]; if (c2) sendStudio(c2);
      }
      else if (act === 'cardView') {
        state.cardView[id] = state.cardView[id] === 'draft' ? 'final' : 'draft';
        render();
        var el = document.getElementById('card-' + id); if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'center' }); } catch (e2) {} }
      }
      else if (act === 'like') {
        state.likes[id] = !state.likes[id];
        var c3 = state.cards.filter(function (x) { return x.id === id; })[0];
        if (c3) { c3.likes = Object.keys(state.likes).filter(function (k) { return state.likes[k]; }).length; }
        lsJsonSet(LS.likes, state.likes); saveCards(); render();
        toast(state.likes[id] ? '👍 좋아요 — 이 방향을 기억합니다.' : '좋아요를 취소했습니다.');
      }
      else if (act === 'retry') { openRetry(id); }
      else if (act === 'deepPick') {
        state.deepSel = id; lsSet(LS.deepSel, id);
        state.deepPick = {}; state.deepSend = null;   /* 다른 주제로 바뀌면 체크·보낸 팩을 비운다 */
        if (state.deepInput) { state.deepInput = null; state.deepPack = null; state.deepLive = null; lsJsonSet(LS.deepInput, null); }
        render(); window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      else if (act === 'approve') {
        var url = b.getAttribute('data-url'), kw = b.getAttribute('data-kw'), title = b.getAttribute('data-title');
        var cand = (((state.data || {}).research || {}).candidates || []).filter(function (x) { return x.url === url; })[0];
        state.topic = { title: title, keyword: cand ? cand.keyword : (kw || state.pickKw || ''), candidateId: cand ? cand.id : null };
        lsJsonSet(LS.topic, state.topic);
        pubAdd({ keyword: state.topic.keyword, title: title, urls: [url] });
        if (cand) {
          /* 정기 후보에 있는 주제 — 그 팩을 연다 */
          state.deepSel = cand.id; lsSet(LS.deepSel, cand.id);
          state.deepInput = null; state.deepPack = null; state.deepLive = null; lsJsonSet(LS.deepInput, null);
        } else {
          /* 검색 결과에서 바로 결재한 주제 — 정적 후보(도서 5개) 대신 이 항목으로 심층 팩을 만든다 */
          var it = (state.pickItems || []).filter(function (x) { return x.url === url; })[0] ||
            { title: title, url: url, kind: 'news', meta: [] };
          state.deepInput = {
            keyword: kw || state.pickKw || '', topicLabel: state.pickLabel || '', cat: state.pickCat || 'economy',
            items: [it], at: new Date().toISOString(), fromCard: state.pickCard || ''
          };
          lsJsonSet(LS.deepInput, state.deepInput);
          state.deepLive = null; state.deepBusy = true; deepCollect();
        }
        state.tab = 'deep'; lsSet(LS.tab, 'deep'); render(); window.scrollTo({ top: 0 });
        toast('⭐ 결재 — 이 주제로 심층 결과를 폅니다.');
      }
      else if (act === 'toContent') {
        state.deepSend = null; state.deepPick = {};
        var cand2 = candOf(id); var p = packOf(id);
        if (cand2) { state.topic = { title: cand2.title, keyword: cand2.keyword, candidateId: cand2.id }; lsJsonSet(LS.topic, state.topic); }
        state.tab = 'content'; lsSet(LS.tab, 'content'); render(); window.scrollTo({ top: 0 });
        toast('미디어 기획팀로 주제를 넘겼습니다 — 결과 형태를 고르고 [▶ 실행]을 누르세요.');
      }
      else if (act === 'settings') { openSettings(); }
      else if (act === 'theme') { setTheme(b.getAttribute('data-v')); }
      else if (act === 'go') {
        var tb = b.getAttribute('data-tab');
        if (tb && DEPT_BY[tb]) { state.tab = tb; lsSet(LS.tab, tb); }
        var stt = b.getAttribute('data-st');
        if (stt) setSel('inbox', 'st', stt);
        render(); window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      else if (act === 'errors') { openErrors(); }
      else if (act === 'failClear') {
        state.fails = []; lsJsonSet(LS.fail, []); closeModal(); renderHeader(); renderMap();
        toast('오류 기록을 지웠습니다.');
      }
      else if (act === 'sajuAsk') { sajuAsk(); }
      else if (act === 'sajuQuick') { sajuAsk(b.getAttribute('data-q')); }
      /* 💚 마음건강센터 */
      else if (act === 'mindTo') {
        var mw = b.getAttribute('data-v');
        mindStore().who = (mw === 'saju' ? 'saju' : 'coach'); mindSave();
        state.tab = 'mind'; lsSet(LS.tab, 'mind'); render();
      }
      else if (act === 'mindSend') { mindSend(); }
      else if (act === 'mindBreath') {
        if (brState.on) breathStop(); else breathStart();
        $$('[data-act="mindBreath"]').forEach(function (x) { x.setAttribute('aria-pressed', String(brState.on)); });
      }
      else if (act === 'mindBreathStop') { breathStop(); $$('[data-act="mindBreath"]').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); }); }
      else if (act === 'mindPitch') { mindPitchGuide(); var tp = $('#mindInput'); if (tp) tp.focus(); }
      else if (act === 'mind3q') { mind3qStart(); }
      else if (act === 'mindClear') { mindClear(); }
      else if (act === 'imgdl') { imgDownload(b.getAttribute('data-u'), b.getAttribute('data-n')); }
      else if (act === 'recResearch') {
        setSel('research', 'cat', b.getAttribute('data-v'));
        state.tab = 'research'; lsSet(LS.tab, 'research'); render(); window.scrollTo({ top: 0 });
        toast('트렌드 조사팀로 이동했습니다 — [▶ 실행]을 누르면 그 주제로 수집합니다.');
      }
      else if (act === 'refresh') { closeModal(); toast('자료를 다시 읽습니다…', 1200); loadData(true).then(function (d) { if (d) toast('실측 ' + d.generatedAtKst + ' 기준으로 갱신했습니다.'); }); }
      else if (act === 'keySave') {
        var v2 = ($('#keyInput') || {}).value || '';
        if (!v2.trim()) {
          state.model = ($('#modelSel') || {}).value || state.model; lsSet(LS.model, state.model);
          closeModal(); render(); toast('저장할 개인 키가 없습니다 — 🦊 서버 AI로 실행합니다.');
          return;
        }
        if (v2.trim().length < 10) { toast('키가 너무 짧습니다 — 다시 확인해 주세요.'); return; }
        lsSet(LS.key, v2.trim());
        state.model = ($('#modelSel') || {}).value || state.model; lsSet(LS.model, state.model);
        closeModal(); render(); toast('개인 키를 이 브라우저에만 저장했습니다 — 다음 호출부터 개인 키가 우선입니다.');
      }
      else if (act === 'keyDel') { localStorage.removeItem(LS.key); closeModal(); render(); toast('개인 키를 지웠습니다 — 이제 🦊 서버 AI로 실행합니다.'); }
      else if (act === 'keyTest') {
        var k = ($('#keyInput') || {}).value || localStorage.getItem(LS.key) || '';
        if (k.trim().length >= 10) {
          lsSet(LS.key, k.trim()); state.model = ($('#modelSel') || {}).value || state.model; lsSet(LS.model, state.model);
          toast('개인 키 연결 확인 중…', 1500);
          gemini('한국어로 {"ok":"연결 확인"} 만 출력', 'check').then(function (j) {
            toast('✅ 개인 키 연결 확인됨 — ' + (j.ok || '응답 정상'));
          }).catch(function (err) { toast('⚠️ ' + shortErr(err) + ' — 키·한도·모델을 확인해 주세요.', 4200); });
          return;
        }
        toast('🦊 서버 AI 연결 확인 중…', 1500);
        srvAI('한국어로 {"ok":"연결 확인"} 만 출력', 'check').then(function (j) {
          toast('✅ 🦊 서버 AI 연결됨 — ' + ((j && j.model) || 'Gemini') + ' (개인 키를 넣으면 개인 키 우선)', 4500);
        }).catch(function (err) { toast('⚠️ 서버 AI 연결 실패 — ' + shortErr(err), 4500); });
      }
      else if (act === 'mEdit') { openEditRule(b.getAttribute('data-id'), b.getAttribute('data-scope'), b.getAttribute('data-dept')); }
      else if (act === 'mDel') {
        var rid = b.getAttribute('data-id'), scope = b.getAttribute('data-scope'), dp = b.getAttribute('data-dept');
        if (scope === 'company') state.manuals.company = (state.manuals.company || []).filter(function (r) { return r.id !== rid; });
        else state.manuals.dept[dp] = (state.manuals.dept[dp] || []).filter(function (r) { return r.id !== rid; });
        saveManuals(); render(); toast(rid + ' 규칙을 뺐습니다.');
      }
      else if (act === 'mAdd') { openAddRule(b.getAttribute('data-scope'), b.getAttribute('data-dept')); }
      else if (act === 'mReset') {
        state.manuals.company = []; state.manuals.dept = {}; state.manuals.overrides = {}; state.manuals.next = 8;
        saveManuals(); render(); toast('직접 추가·다시 규칙을 모두 지웠습니다.');
      }
      else if (act === 'revuCond') {
        var t = b.getAttribute('data-v'); state.sel.revuCond = state.sel.revuCond || [];
        var i = state.sel.revuCond.indexOf(t);
        if (i >= 0) state.sel.revuCond.splice(i, 1); else state.sel.revuCond.push(t);
        lsJsonSet(LS.sel, state.sel); render();
      }
      else if (act === 'finTab') { state.finOpen = b.getAttribute('data-v'); lsSet('nr.v2.fintab', state.finOpen); render(); if (state.finOpen === 'watch') loadQuotes(); }
      else if (act === 'finRefresh') { toast('금융 실시간을 다시 읽습니다…', 1200); finLoad(true); if (state.finOpen === 'watch') loadQuotes(true); }
      else if (act === 'watchAdd') {
        var wv = b.getAttribute('data-v') || (($('#watchIn') || {}).value || '');
        var mm = /(\d{6})/.exec(String(wv)); if (!mm) { toast('종목코드 6자리를 넣어 주세요 — 예) 005930'); return; }
        var arr = watchCodes(); if (arr.indexOf(mm[1]) < 0) arr.push(mm[1]); setWatchCodes(arr);
        state.quotesAt = 0; loadQuotes(true); render(); toast('⭐ 관심종목에 ' + mm[1] + '을(를) 넣었습니다.');
      }
      else if (act === 'watchDel') { setWatchCodes(watchCodes().filter(function (c) { return c !== b.getAttribute('data-v'); })); state.quotesAt = 0; loadQuotes(true); render(); }
      else if (act === 'watchNow') { loadQuotes(true); toast('시세를 다시 읽습니다…', 1000); }
      else if (act === 'debStart') { debStart(); }
      else if (act === 'debPick') {
        var dq = b.getAttribute('data-v') || '';
        state.debate.q = dq;
        var di = $('#debIn'); if (di) di.value = dq;
        debStart();
      }
      else if (act === 'grLoad') { grLoad(true); }
      else if (act === 'grAnalyze') { grAnalyze(); }
      else if (act === 'grToCard') { grToCard(); }
      else if (act === 'battQuick') { state.battQ = b.getAttribute('data-v'); battAsk(false); }
      else if (act === 'battAsk') { battAsk(false); }
      else if (act === 'battAskAI') { battAsk(true); }
      else if (act === 'pickAll') {
        (state.pickItems || []).forEach(function (it) { state.picks[it.url] = true; });
        var ca = (state.cards || []).filter(function (c) { return c.id === state.pickCard; })[0];
        if (ca) (ca.items || []).forEach(function (it) { if (it.pickUrl) state.picks[it.pickUrl] = true; });
        lsJsonSet(LS.picks, state.picks);
        var y0 = window.scrollY; render(); window.scrollTo(0, y0);
      }
      else if (act === 'pickClear') { state.picks = {}; lsJsonSet(LS.picks, state.picks); var y1 = window.scrollY; render(); window.scrollTo(0, y1); }
      else if (act === 'toDeepSelected') { toDeepSelected(id); }
      else if (act === 'deepRecollect') { state.deepPick = {}; state.deepSend = null; deepCollect(); }
      else if (act === 'deepPickToggle') {
        var pk0 = b.getAttribute('data-k');
        if (!state.deepPick) state.deepPick = {};
        state.deepPick[pk0] = !state.deepPick[pk0];
        var yp = window.scrollY; render(); window.scrollTo(0, yp);
      }
      else if (act === 'deepPickAll') {
        state.deepPick = {};
        deepRowsOf().forEach(function (r) { state.deepPick[r.k] = true; });
        var ya = window.scrollY; render(); window.scrollTo(0, ya);
      }
      else if (act === 'deepPickClear') {
        state.deepPick = {};
        var yc = window.scrollY; render(); window.scrollTo(0, yc);
      }
      else if (act === 'deepClear') {
        var hadInput = !!state.deepInput;
        state.deepInput = null; state.deepPack = null; state.deepLive = null; state.deepPick = {}; state.deepSend = null;
        lsJsonSet(LS.deepInput, null);
        render(); toast(hadInput ? '내가 넘긴 주제를 비웠습니다 — 정기 후보로 돌아왔습니다.' : '정기 후보로 돌아왔습니다.');
      }
      else if (act === 'deepToContent') {
        var send = deepSendPack();
        if (!send || !send.pack) { toast('넘길 자료가 없습니다 — 먼저 기사·블로그를 모아 주세요.'); return; }
        state.deepSend = { pack: send.pack, n: send.n, all: send.all, at: Date.now() };
        state.deepPack = send.pack;
        var di0 = state.deepInput || { items: [] };
        state.topic = { title: (di0.items[0] || {}).title || send.pack.keyword || ((send.pack.candidate || {}).title || ''),
          keyword: send.pack.keyword || ((send.pack.candidate || {}).keyword || ''),
          candidateId: state.deepInput ? null : state.deepSel };
        lsJsonSet(LS.topic, state.topic);
        state.tab = 'content'; lsSet(LS.tab, 'content'); render(); window.scrollTo({ top: 0 });
        toast(send.all
          ? ('✍️ 전체 자료 ' + send.total + '건으로 넘겼습니다 — 결과 형태를 고르고 [▶ 실행]을 누르세요.')
          : ('✍️ 고른 ' + send.n + '건(기사 ' + (send.pack.news || []).length + ' · 블로그 ' + (send.pack.blogs || []).length + ')만 담아 넘겼습니다.'), 4200);
      }
      else if (act === 'toVerify') { runVerifyJob(id); }
      else if (act === 'salesTab') { var st = b.getAttribute('data-v'); state.salesTab = (st === 'review' || st === 'mall') ? st : 'campaign'; render(); if (state.salesTab === 'review') revuSyncLoad(); if (state.salesTab === 'mall') mallLoad(false); }
      else if (act === 'support') { openSupport(id); }
      else if (act === 'supCustomGo') {
        var cc = revuById(b.getAttribute('data-id'));
        var cu = (($('#supCustom') || {}).value || '').trim();
        if (!cc) return;
        if (!cu) { toast('내 주제를 한 줄 적어 주세요.'); return; }
        var host = $('#supList');
        if (host) host.innerHTML = supportConcepts(cc, cu).map(function (x) {
          return '<div class="supmsg"><div class="row" style="justify-content:space-between"><b>' + esc(x.label) + '</b>' +
            '<button type="button" class="btn sm" data-act="copyMsg" data-v="' + esc(x.text) + '">📋 복사</button></div><div class="sup-t">' + esc(x.text) + '</div></div>';
        }).join('');
      }
      else if (act === 'copyMsg') { copyText(b.getAttribute('data-v')); }
      else if (act === 'copyBody') { copyCardBody(id); }
      else if (act === 'copyNaver') { copyCardRich(id, 'naver'); }
      else if (act === 'copyTistory') { copyCardRich(id, 'tistory'); }
      else if (act === 'revuDraft') { openRevuDraft(b.getAttribute('data-id')); }
      else if (act === 'revuDraftGo') { revuDraftGo(b.getAttribute('data-id')); }
      else if (act === 'revuReload') { revuLoadIndex(true); toast('체험단 목록을 다시 읽습니다…', 1200); }
      else if (act === 'mallReload') { mallLoad(true); toast('쇼핑몰 체험단을 다시 읽습니다…', 1200); }
      else if (act === 'revuSyncReload') { revuSyncLoad(true); toast('지원함을 다시 읽습니다…', 1000); }
      else if (act === 'revuDel') { openRevuDelete([id], '선택'); }
      else if (act === 'revuPurge') { openRevuDelete(revuPurgeIds(), '만료·미선정'); }
      else if (act === 'revuDelGo') {
        var delIds = String(b.getAttribute('data-ids') || '').split(',').filter(Boolean);
        var delLabel = b.getAttribute('data-label') || '지원함';
        b.disabled = true;
        revuDelete(delIds, delLabel, function (err) { if (!err) closeModal(); });
      }
      else if (act === 'routineEdit') { openRoutine(); }
      else if (act === 'routineAdd') {
        routineCollectModal();
        state.routine.slots.push({ t: '12:00', cat: 'books', note: '' });
        openRoutine();
      }
      else if (act === 'routineDel') {
        routineCollectModal();
        state.routine.slots.splice(+b.getAttribute('data-i'), 1);
        openRoutine();
      }
      else if (act === 'routineSave') { routineCollectModal(); closeModal(); routineSave(); }
      else if (act === 'routineRun') { routineRun(+b.getAttribute('data-i')); }
      else if (act === 'routineSync') { routinePull(); toast('☁️ 공유 시간표를 확인합니다…', 1200); }
      else if (act === 'modalClose') { closeModal(); }
      else if (act === 'mSave') { saveRuleFromModal(); }
      else if (act === 'retryGo') { doRetry(); }
    });
    document.addEventListener('input', function (e) {
      if (e.target.id === 'revuQ') { state.revuQ = e.target.value; }
      if (e.target.id === 'shopQ') { state.shopQ = e.target.value; }
      if (e.target.id === 'revuQ2') { state.revuQ2 = e.target.value; }
      if (e.target.id === 'mallQ') {
        state.mallQ = e.target.value;
        clearTimeout(mallQT);
        mallQT = setTimeout(function () {
          render();
          var mi = document.getElementById('mallQ');
          if (mi) { mi.focus(); try { mi.setSelectionRange(mi.value.length, mi.value.length); } catch (err) {} }
        }, 350);
      }
      if (e.target.id === 'mallQ') { state.mallQ = e.target.value; }
      if (e.target.getAttribute && e.target.getAttribute('data-battq')) { state.battQ = e.target.value; }
    });
    document.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.classList || !el.classList.contains('pickbox')) return;
      var u = el.getAttribute('data-url');
      if (!u) return;
      var cid = el.getAttribute('data-card') || '';
      var switching = !!(state.pickCard && cid && state.pickCard !== cid);
      state.pickCard = cid;
      if (switching) state.picks = {};
      state.picks[u] = !!el.checked;
      lsJsonSet(LS.picks, state.picks);
      var card = state.cards.filter(function (c) { return c.id === cid; })[0];
      if (switching) { render(); return; }
      var bar = document.querySelector('#card-' + cid + ' .pickbar');
      if (card && bar) { bar.outerHTML = pickBarHtml(card); }
    });
    $('#btnSettings').addEventListener('click', openSettings);
    var br = $('#btnRoutine'); if (br) br.addEventListener('click', openRoutine);
    $('#btnManual').addEventListener('click', function () { state.tab = 'manual'; lsSet(LS.tab, 'manual'); render(); window.scrollTo({ top: 0 }); });
    var rz = null;
    window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { drawLinks(); try { OF.fit(); } catch (e) {} }, 160); });
    var modal = $('#modal');
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
      /* 키워드 칸에서 Enter → 바로 실행 (폰 키보드의 '검색' 버튼) */
      if (e.key === 'Enter' && e.target && e.target.getAttribute && e.target.getAttribute('data-kwdept')) {
        e.preventDefault(); setKw(e.target.getAttribute('data-kwdept'), e.target.value); doRun(e.target.getAttribute('data-kwdept'));
      }
      if (e.key === 'Enter' && e.target && e.target.id === 'sajuQ') { e.preventDefault(); sajuAsk(); }
      if (e.key === 'Enter' && e.target && e.target.id === 'watchIn') { e.preventDefault(); var wb = document.querySelector('[data-act="watchAdd"]'); if (wb) wb.click(); }
      /* 💚 상담 입력: Enter 전송 · Shift+Enter 줄바꼄 */
      if (e.key === 'Enter' && !e.shiftKey && e.target && e.target.id === 'mindInput') { e.preventDefault(); mindSend(); }
    });
    window.addEventListener('hashchange', function () {
      state.tab = (location.hash || '').replace('#', '') || 'secretary'; render();
    });
  }

  function openRetry(cardId) {
    var c = state.cards.filter(function (x) { return x.id === cardId; })[0]; if (!c) return;
    openModal('<h2 id="sheetTitle">🔁 다시 — 무엇이 아쉬웠나요?</h2>' +
      '<div class="small muted">사유를 적으면 그 부서 매뉴얼에 규칙으로 쌓이고, 같은 지시를 바로 다시 실행합니다.</div>' +
      '<div class="field"><span class="lab">사유 (한 줄)</span><textarea id="retryWhy" rows="3" placeholder="예) 숫자만 나열돼서 초보자가 이해하기 어렵다. 예시를 하나 넣어라." data-autofocus></textarea></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn primary" data-act="retryGo" data-id="' + esc(cardId) + '">매뉴얼에 쌓고 다시 실행</button></div>');
  }
  function doRetry() {
    var c = state.cards.filter(function (x) { return x.id === document.querySelector('[data-act="retryGo"]').getAttribute('data-id'); })[0];
    var why = (($('#retryWhy') || {}).value || '').trim();
    if (!c) { closeModal(); return; }
    if (!why) { toast('사유를 한 줄 적어 주세요 — 그 문장이 규칙이 됩니다.'); return; }
    var rid = nextRuleId();
    var rule = { id: rid, text: '[' + deptName(c.dept) + '] ' + why, src: 'retry', at: new Date().toISOString() };
    if (c.dept === 'secretary') { state.manuals.company = state.manuals.company || []; state.manuals.company.push(rule); }
    else { state.manuals.dept[c.dept] = state.manuals.dept[c.dept] || []; state.manuals.dept[c.dept].push(rule); }
    saveManuals(); closeModal(); toast(rid + ' 규칙을 매뉴얼에 쌓았습니다 — 다시 실행합니다.');
    c.status = '폐기'; saveCards();
    if (c.dept === 'content' && !state.lastRun.content) { state.lastRun.content = { form: sel('content', 'form', 'blog') }; }
    rerun(c.dept);
  }

  function openEditRule(id, scope, dept) {
    var cur = '';
    if (scope === 'company') {
      var base = baseRules().filter(function (r) { return r.id === id; })[0];
      if (base) cur = state.manuals.overrides[id] || base.text;
      else { var r = (state.manuals.company || []).filter(function (x) { return x.id === id; })[0]; cur = r ? r.text : ''; }
    } else {
      var r2 = (state.manuals.dept[dept] || []).filter(function (x) { return x.id === id; })[0]; cur = r2 ? r2.text : '';
    }
    openModal('<h2 id="sheetTitle">✏️ ' + esc(id) + ' 고치기</h2>' +
      '<div class="field"><span class="lab">규칙 문장</span><textarea id="ruleText" rows="4" data-autofocus>' + esc(cur) + '</textarea>' +
      '<div class="hint">' + (scope === 'company' ? '전사 공통 — 모든 부서에 적용' : deptName(dept) + ' 부서에만 적용') + '</div></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn primary" data-act="mSave" data-id="' + esc(id) + '" data-scope="' + esc(scope) + '" data-dept="' + esc(dept) + '">저장</button></div>');
  }
  function openAddRule(scope, dept) {
    openModal('<h2 id="sheetTitle">➕ 규칙 추가</h2>' +
      '<div class="small muted">' + (scope === 'company' ? '전사 공통(모든 부서)' : deptName(dept) + ' 부서') + '에 규칙을 더합니다.</div>' +
      '<div class="field"><span class="lab">규칙 문장</span><textarea id="ruleText" rows="4" placeholder="예) 표는 3행 이하로 줄이고, 숫자 뒤에 기준일을 붙인다." data-autofocus></textarea></div>' +
      '<div class="modal-foot"><button type="button" class="btn" data-act="modalClose">취소</button>' +
      '<button type="button" class="btn primary" data-act="mSave" data-id="" data-scope="' + esc(scope) + '" data-dept="' + esc(dept) + '">추가</button></div>');
  }
  function saveRuleFromModal() {
    var btn = document.querySelector('[data-act="mSave"]');
    var id = btn.getAttribute('data-id'), scope = btn.getAttribute('data-scope'), dept = btn.getAttribute('data-dept');
    var txt = (($('#ruleText') || {}).value || '').trim();
    if (!txt) { toast('규칙 문장을 적어 주세요.'); return; }
    if (!id) { id = nextRuleId(); }
    if (scope === 'company') {
      var isBase = baseRules().some(function (r) { return r.id === id; });
      if (isBase) state.manuals.overrides[id] = txt;
      else {
        state.manuals.company = state.manuals.company || [];
        var ex = state.manuals.company.filter(function (r) { return r.id === id; })[0];
        if (ex) ex.text = txt; else state.manuals.company.push({ id: id, text: txt, src: 'manual', at: new Date().toISOString() });
      }
    } else {
      state.manuals.dept[dept] = state.manuals.dept[dept] || [];
      var ex2 = state.manuals.dept[dept].filter(function (r) { return r.id === id; })[0];
      if (ex2) ex2.text = txt; else state.manuals.dept[dept].push({ id: id, text: txt, src: 'manual', at: new Date().toISOString() });
    }
    saveManuals(); closeModal(); render(); toast(id + ' 규칙을 저장했습니다.');
  }

  /* ────────────────────────── 부트 ────────────────────────── */
  function boot() {
    loadLocal();
    try { routineLoad(); } catch (e) {}
    applyTheme();
    var h = (location.hash || '').replace('#', '');
    state.tab = DEPT_BY[h] ? h : (lsGet(LS.tab, 'secretary') || 'secretary');
    if (!DEPT_BY[state.tab]) state.tab = 'secretary';
    bind(); render();
    loadTicker();
    setTimeout(loadPending, 2500);
    setInterval(function () { if (!document.hidden) loadTicker(); }, 90000);
    loadData(false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* 테스트 훅(콘솔·E2E에서 상태 확인용, 화면에는 영향 없음) */
  window.__NR = {
    state: state, loadData: loadData, render: render, renderMap: renderMap, drawLinks: drawLinks,
    theme: function (v) { if (v) setTheme(v); return state.theme; },
    run: function (dept) { doRun(dept); },
    content: function (form) { runContent(form || 'blog'); },
    prompt: function (form) { return contentPrompt(topicPack(), form || 'blog', ''); },
    tpl: function () { var p = topicPack(); return { key: tplCur(p).key, label: tplCur(p).label, short: tplCur(p).short, auto: tplAuto(p) }; },
    diag: function (title, body) {
      var p = topicPack(); var t = tplCur(p);
      return diagBlog(title == null ? '' : title, body == null ? '' : body, p, t);
    },
    fix: function (title, body) {
      var p = topicPack(); var t = tplCur(p);
      var d0 = diagBlog(title || '', body || '', p, t);
      var rb = rebuildDraft(title || '', body || '', p, t);
      var d1 = diagBlog(rb.title, rb.body, p, t);
      return { before: d0.total, after: d1.total, title: rb.title, body: rb.body, fixes: rb.fixes, need: d0.need };
    },
    saju: function () {
      var t = sajuToday();
      return { today: t, lines: sajuLines(t), cached: state.saju, hasCard: !!document.getElementById('sajuCard') };
    },
    ask: function (q) { sajuAsk(q); },
    analytics: function () { return analytics(); },
    errors: function () { return { fails: state.fails, groups: retryGroups(), hot429: has429() }; },
    failTest: function (dept, kind) { state.curDept = dept || 'content'; failAdd({ message: kind || 'HTTP 429 quota' }); state.curDept = ''; return nodeInfo(dept || 'content'); },
    node: function (k) { return nodeInfo(k || 'content'); },
    okAt: function (k) { return k ? lastOkOf(k) : lastOkAny(); },
    revuDeleteDryRun: function (ids, data) { return revuApplyDelete(data || (state.revuSync || {}), ids || []); },
    revuPurgeIds: function () { return revuPurgeIds(); },
    blogger: function () {
      var p = topicPack(), t = tplCur(p), bg = bloggerPick(t.key, p);
      return { tpl: t.key, group: bloggerGroupKey(t.key, p), no: bg ? bg.no : 0, name: bg ? bg.name : '', pick: bg };
    },
    nextSlot: nextResearchText,
    office: function (v) { setMapMode(v === 'hub' ? 'hub' : 'office'); return mapMode(); },
    officeTick: function () { OF.tick(); return true; },
    wd: function () { return state.wd ? { ev: (state.wd.ev || []).length, td: (state.wd.td || []).length, err: state.wd.err || '' } : null; },
    wdSend: function (o) { state.secForm = Object.assign({}, state.secForm, o || {}); wdSend(); },
    /* 📄 원문 본문·복사 검증용 (2026-12-07) */
    texts: function (urls) { return ensureFullTexts(urls, { limit: FULL_ASK }); },
    full: function () {
      var m = state.fullTexts || {};
      return Object.keys(m).map(function (k) { var v = m[k] || {}; return { url: k, chars: v.chars || 0, fail: v.fail || '', via: v.via || '' }; });
    },
    srcOf: function (list) { return srcBlock(list || [], FULL_ASK); },
    copyBody: copyCardBody, copyCardRich: copyCardRich,
    /* 검증용 — 에디터 안전망·평문 초안 파서·깊은 초안 상태를 테스트에서 직접 확인한다(2026-12-10) */
    clean: function (t, noDate) { return editorClean(t, !!noDate); },
    parsePlain: splitPlainDraft,
    brief: function () { return state.searchBrief || null; },
    models: { write: WRITE_MODELS, search: SEARCH_MODELS },
    version: '2026-12-10.1',
    mind: function () {
      var m = mindStore();
      return { who: m.who, coach: (m.coach.msgs || []).length, saju: (m.saju.msgs || []).length,
        breath: { on: brState.on, round: brState.round, phase: brState.phase, left: brState.left },
        hasKey: hasUserKey() };
    },
    selfTest: function () { try { return JSON.stringify({ cards: state.cards.length, tab: state.tab, data: !!state.data, theme: state.theme, map: !!document.getElementById('mapBody') }); } catch (e) { return String(e); } }
  };
})();
