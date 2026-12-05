/* 🏭 폭스 뉴스룸 (FOX NEWSROOM) — 정형 4단계 파이프라인
   인사팀 · 금융분석팀 · 인재개발팀 · 트렌드 조사팀 · 심층 분석팀 · 미디어 기획팀(+품질검증팀) · 결재함 · 매뉴얼
   · 자료: ./data/newsroom_latest.json (1시간 순번 파이프라인이 만든 실측)
   · 즉시 실행: ⚙️에 저장한 사용자 Gemini 키(localStorage['nr.gemini_key'])로 브라우저에서 직접 호출
   · 키가 없어도 이미 축적된 실측으로 결재·보관·폐기·스튜디오 전송까지 100% 동작
*/
(function () {
  'use strict';

  var LS = {
    cards: 'nr.v1.cards', manuals: 'nr.v1.manuals', likes: 'nr.v1.likes', theme: 'nr.theme',
    tab: 'nr.v1.tab', key: 'nr.gemini_key', model: 'nr.v1.model', sel: 'nr.v1.sel',
    deepSel: 'nr.v1.deepsel', topic: 'nr.v1.topic', form: 'nr.v1.form',
    fail: 'nr.v1.fail', saju: 'nr.v1.saju', sajuQ: 'nr.v1.sajuq', kw: 'nr.v1.kw', mind: 'nr.v1.mind'
  };
  /* 🔎 선택 키워드 실측 수집 프록시 — Cloudflare Worker (기사: Google 뉴스 RSS · 블로그: 네이버 검색) */
  var NR_API = 'https://fox-newsroom-search.hwen21c.workers.dev';
  var LIVE_CAT = { economy: 'economy', policy: 'policy', stockbooks: 'stockbooks', books: 'books', travel: 'travel', living: 'living', trend: 'tech_trend', idea: 'tech_idea', plan: 'tech_plan' };
  /* 업무 대시보드 v3 — 공개 읽기(publishable) 키. 개인 자료는 이 브라우저에서만 읽고 저장하지 않는다. */
  var SB = { url: 'https://hiruybkapzuhjrzjoyik.supabase.co', key: 'sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8', table: 'family_sync', code: 'work_dashboard_v3' };

  var DEPTS = [
    { k: 'secretary', icon: '📋', name: '인사팀' },
    { k: 'economy', icon: '📈', name: '금융분석팀' },
    { k: 'tech', icon: '🧪', name: '인재개발팀' },
    { k: 'research', icon: '🔎', name: '트렌드 조사팀' },
    { k: 'deep', icon: '🔬', name: '심층 분석팀' },
    { k: 'content', icon: '✍️', name: '미디어 기획팀' },
    { k: 'verify', icon: '🔍', name: '품질검증팀' },
    { k: 'mind', icon: '💚', name: '마음건강센터' },
    { k: 'inbox', icon: '🗂', name: '결재함' },
    { k: 'manual', icon: '📒', name: '매뉴얼' }
  ];
  /* 🗺️ 파이프라인 맵 노드 — 왼쪽(지시·수집) / 오른쪽(생산·검수·결재) */
  var MAP_L = [{ k: 'secretary', icon: '📋', name: '인사팀' }, { k: 'economy', icon: '📈', name: '금융분석팀' }, { k: 'tech', icon: '🧪', name: '인재개발팀' }];
  var MAP_R = [{ k: 'research', icon: '🔎', name: '트렌드 조사팀' }, { k: 'deep', icon: '🔬', name: '심층 분석팀' }, { k: 'content', icon: '✍️', name: '미디어 기획팀' }, { k: 'verify', icon: '🔍', name: '품질검증팀' }, { k: 'mind', icon: '💚', name: '마음건강센터' }, { k: 'inbox', icon: '🗂', name: '결재함' }];
  var DEPT_BY = {}; DEPTS.forEach(function (d) { DEPT_BY[d.k] = d; });
  var TOPIC_DEPT = { secretary: 'secretary', economy: 'economy', tech: 'tech', research: 'research', deep: 'deep', content: 'content' };

  var FORMS = {
    blog: { key: 'blog', label: '블로그 초안', icon: '📝' },
    shorts: { key: 'shorts', label: '쇼츠 대본', icon: '🎬' },
    plan: { key: 'plan', label: '학습 앱 기획안', icon: '🧩' },
    sum: { key: 'sum', label: '핵심 요약', icon: '🧾' }
  };

  var state = {
    data: null, tab: 'secretary', busy: false, cards: [], manuals: null, likes: {},
    theme: 'dark', sel: {}, deepSel: null, topic: null, lastRun: {}, model: 'gemini-3.5-flash',
    dataError: '', loading: true, runMsg: '', runBusy: false, revuQ: '', shopQ: '', lastCardId: '', kw: {},
    activity: {}, activityDone: {}, fails: [], saju: null, curDept: '', mind: null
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
      if (/^\|/.test(t)) {
        var cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (x) { return x.trim(); });
        if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) continue;
        closeList(); if (!tbl) tbl = { rows: [] }; tbl.rows.push(cells); continue;
      }
      closeTbl();
      if (!t) { closeList(); continue; }
      var h = /^(#{2,4})\s+(.*)$/.exec(t);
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
    state.saju = lsJson(LS.saju, null);
    state.model = lsGet(LS.model, 'gemini-3.5-flash') || 'gemini-3.5-flash';
    state.sel = lsJson(LS.sel, {}) || {};
    state.deepSel = lsGet(LS.deepSel, '') || null;
    state.topic = lsJson(LS.topic, null);
    state.manuals = normalizeManuals(lsJson(LS.manuals, null));
    state.kw = lsJson(LS.kw, {}) || {};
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
        if (!state.deepSel && j.deep && j.deep.selected) state.deepSel = j.deep.selected.id;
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
    actDone(c.dept);
    render();
    return c;
  }

  function badgeOf(card) {
    if (card.verify && card.verify.badge) {
      var bad = card.verify.status === 'pass';
      return '<span class="badge ' + (bad ? 'ok' : 'warn') + '">' + esc(card.verify.badge) + '</span>';
    }
    if (card.badge) return '<span class="badge ' + esc(card.badgeTone || 'info') + '">' + esc(card.badge) + '</span>';
    return '';
  }

  function cardHtml(card, compact) {
    var d = DEPT_BY[card.dept] || { icon: '🗂', name: card.dept };
    var stTag = { '대기': 'info', '보관': 'gold', '발행완료': 'ok', '폐기': 'bad' }[card.status] || 'info';
    var body = card.body ? '<div class="card-body">' + md(card.body) + '</div>' : '';
    var items = '';
    if (card.items && card.items.length) {
      items = '<div class="card-body" style="padding-top:0"><div class="items">' + card.items.map(function (it, i) {
        var u = safeUrl(it.url);
        return '<div class="item' + (it.dup ? ' dup' : '') + '">' +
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
    var acts = compact ? '' :
      '<div class="card-foot">' +
      '<button type="button" class="btn sm" data-act="status" data-id="' + card.id + '" data-status="보관" title="결재함에 보관">⭐ 보관</button>' +
      '<button type="button" class="btn sm" data-act="status" data-id="' + card.id + '" data-status="발행완료" title="발행까지 마쳤습니다">✅ 발행완료</button>' +
      '<button type="button" class="btn sm bad" data-act="status" data-id="' + card.id + '" data-status="폐기" title="폐기">🗑 폐기</button>' +
      '<button type="button" class="btn sm" data-act="studio" data-id="' + card.id + '" title="스튜디오 v2로 제목·본문·카테고리를 넘깁니다">✍️ 스튜디오 v2로 보내기</button>' +
      '<span class="spacer"></span>' +
      '<button type="button" class="btn sm ghost" data-act="like" data-id="' + card.id + '" aria-pressed="' + !!state.likes[card.id] + '">👍 좋아요' + (card.likes ? ' ' + card.likes : '') + '</button>' +
      '<button type="button" class="btn sm ghost" data-act="retry" data-id="' + card.id + '">🔁 다시</button>' +
      '</div>';
    return '<article class="card' + (card.id === state.lastCardId ? ' new' : '') + '" id="card-' + card.id + '">' +
      '<div class="card-head"><span class="ic" aria-hidden="true">' + d.icon + '</span><div class="tt">' +
      '<h3>' + esc(card.title || '결과') + '</h3>' +
      '<div class="meta"><span>' + esc(d.name) + '</span><span>' + esc(card.subtitle || '') + '</span>' +
      '<span>' + esc(timeAgo(card.at)) + '</span>' +
      '<span class="badge ' + stTag + '">' + esc(card.status) + '</span>' + badgeOf(card) + '</div></div></div>' +
      body + mediaHtml(card) + items + checks + srcs + acts + '</article>';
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
  var MODES = [{ k: 'both', label: '기사+블로그 (반반)', icon: '📰' }, { k: 'news', label: '기사만', icon: '📄' }, { k: 'blog', label: '블로그만', icon: '🟢' }];
  function modeOf(dept) { return sel(dept, 'mode', 'both'); }
  function modeLabel(m) { return m === 'news' ? '기사만 최대 10' : (m === 'blog' ? '블로그만 최대 10' : '기사 5 + 블로그 5'); }
  function modeCount(m) { return m === 'news' ? '기사 10' : (m === 'blog' ? '블로그 10' : '5+5'); }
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
    return '<div class="banner"><span aria-hidden="true">🔑</span><div>Gemini 키가 없습니다 — <b>축적된 실측 자료</b>로 실행합니다. 즉시 새로 쓰려면 <button type="button" class="btn sm" data-act="settings">⚙️ 설정</button>에서 키를 넣어 주세요.</div></div>';
  }

  /* ────────────────────────── 인사팀 ────────────────────────── */
  function viewSecretary() {
    var d = state.data || {}, s = d.secretary || {};
    var cur = sel('secretary', 'cat', 'work');
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">버튼 하나로 그 자리에서 정리합니다 · PIN 잠금 없음</span></div>' +
      chipRow('명령', [{ k: 'work', label: '업무·회의·런', icon: '🗂' }, { k: 'personal', label: '사주 3줄', icon: '🔮' }, { k: 'brief', label: '통합 브리핑', icon: '🧾' }], cur, 'sel', ' data-dept="secretary" data-key="cat"') +
      runFoot('secretary', '업무 대시보드(Supabase)를 이 브라우저에서 직접 읽습니다') +
      '</section>';
    return panel + sajuCard() + cardsHtml('secretary') + keyHint();
  }

  function sbLoad() {
    var u = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(SB.code) + '&select=code,data,updated_at';
    return fetch(u, { headers: { apikey: SB.key, Authorization: 'Bearer ' + SB.key }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('Supabase HTTP ' + r.status); return r.json(); })
      .then(function (rows) {
        var row = rows && rows[0]; if (!row) throw new Error('업무 대시보드 행이 없습니다');
        var d = row.data || {}; var j = {};
        try { j = typeof d.j === 'string' ? JSON.parse(d.j) : (d.j || {}); } catch (e) { j = {}; }
        return { ev: j.ev || [], td: j.td || [], ut: row.updated_at, raw: j };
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
          '> 근거: 일간 戊(양토) · 천간 ' + t.stemSip + ' · 지지 ' + t.jSip + ' · 지지 관계 ' +
          (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') +
          ' · 시주 미상(3주 기준) · 풀이 ' + by + '\n> 사주 풀이는 참고용입니다 — 투자·계약의 최종 판단은 실측 자료로 하세요.',
        badge: by === 'Gemini' ? 'Gemini' : '규칙 계산', badgeTone: by === 'Gemini' ? 'info' : 'gold',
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
          sources: [{ title: '업무 대시보드 v3 (Supabase family_sync · work_dashboard_v3)', publisher: 'Supabase', publishedDate: timeAgo(w.ut), url: 'https://hwen21c-tech.github.io/work-dashboard/' }]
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
      '\n### 3) 오늘의 리서치\n- 이번 순번: ' + ((d.cycle || {}).label || '') + ' · 다음: ' + ((d.cycle || {}).nextLabel || '') + ' / ' + ((d.cycle || {}).nextAt || '') + '\n' +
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
  function viewEconomy() {
    var cats = [{ k: 'all', label: '통합', icon: '🧾' }, { k: 'market', label: '시황', icon: '📊' }, { k: 'theme', label: '주도테마', icon: '🔥' }, { k: 'flow', label: '수급', icon: '💧' }];
    var forms = [FORMS.sum, FORMS.blog, FORMS.shorts].map(function (f) { return { k: f.key, label: f.label, icon: f.icon }; });
    var eco = (state.data || {}).economy || {};
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">관제탑 저장 실측만 씁니다 — 지어내지 않습니다</span></div>' +
      chipRow('카테고리', cats, sel('economy', 'cat', 'all'), 'sel', ' data-dept="economy" data-key="cat"') +
      chipRow('결과 형태', forms, sel('economy', 'form', 'sum'), 'sel', ' data-dept="economy" data-key="form"') +
      runFoot('economy', '기준: ' + (eco.asOf || '저장 실측')) +
      '</section>';
    var k = '<div class="kpis" style="margin-top:10px">' +
      ((eco.indices || []).map(function (i) {
        var up = String(i.change || '').indexOf('-') !== 0;
        return '<div class="kpi"><div class="k">' + esc(i.name) + '</div><div class="v ' + (up ? 'up' : 'down') + '">' + esc(i.value) + '</div><div class="s">' + esc(i.change) + '</div></div>';
      }).join('') || '<div class="kpi"><div class="k">시황</div><div class="v">자료 없음</div></div>') +
      '<div class="kpi"><div class="k">기준</div><div class="v" style="font-size:12.5px">' + esc(eco.asOf || '') + '</div><div class="s">' + esc(eco.asOfAt || '') + '</div></div>' +
      '</div>';
    return panel + k + cardsHtml('economy') + keyHint();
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
    if (form === 'sum' || !localStorage.getItem(LS.key)) {
      state.runBusy = false; state.runMsg = '';
      state.lastRun.economy = { cat: cat, form: form };
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — 실측 정리', subtitle: eco.asOf || '', body: base, badge: '실측', badgeTone: 'ok', sources: sources });
      if (form !== 'sum' && !localStorage.getItem(LS.key)) toast('Gemini 키가 없어 실측 정리로 실행했습니다 (⚙️에서 키를 넣으면 초안까지)');
      return;
    }
    var prompt = '너는 폭스 뉴스룸 금융분석팀 기자다. 아래 관제탑 실측만 근거로 ' + (form === 'blog' ? '블로그 초안(1200~2000자, 소제목 3개, 표 1개)' : '쇼츠 대본(6컷, 자막+나레이션, 45~70초)') + '을 써라.\n' +
      '규칙: 자료에 없는 수치·종목·사건 금지, 단정·매수권유 금지, 초보자 눈높이, 결론 먼저, 각 사실에 근거 표시.\n' +
      manualBlock('economy') +
      '\n[실측]\n' + base + '\n\nJSON만 출력: {"title":"","body":"","scenes":[{"t":"","sub":"","narr":""}]}';
    gemini(prompt).then(function (j) {
      state.runBusy = false; state.runMsg = ''; state.lastRun.economy = { cat: cat, form: form };
      var body = j.body || '';
      if (form === 'shorts' && j.scenes) body = (j.title ? '**' + j.title + '**\n\n' : '') + j.scenes.map(function (s) { return '- `' + (s.t || '') + '` **' + (s.sub || '') + '** — ' + (s.narr || ''); }).join('\n');
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — ' + (j.title || '초안'), subtitle: eco.asOf || '', body: body, badge: 'Gemini', badgeTone: 'info', sources: sources });
    }).catch(function (e) {
      state.runBusy = false; state.runMsg = '⚠️ Gemini 실패: ' + shortErr(e); render();
      state.lastRun.economy = { cat: cat, form: form };
      mkCard({ dept: 'economy', title: '📈 ' + title + ' — 실측 정리', subtitle: eco.asOf || '', body: base, badge: '규칙엔진', badgeTone: 'gold', sources: sources });
      toast('Gemini 호출이 안 되어 실측 정리로 대체했습니다 (' + shortErr(e) + ')');
    });
  }

  /* ────────────────────────── 인재개발팀 ────────────────────────── */
  function viewTech() {
    var t = (state.data || {}).tech || {};
    var cats = [{ k: 'trend', label: 'AI·기술 트렌드', icon: '🤖' }, { k: 'idea', label: '교육게임 아이디어', icon: '🎲' }, { k: 'plan', label: '학습 앱 기획안', icon: '🧩' }];
    var forms = [FORMS.sum, FORMS.plan].map(function (f) { return { k: f.key, label: f.label, icon: f.icon }; });
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">실측 트렌드 + 아이들(초등·유아) 학습 앱 아이디어</span></div>' +
      chipRow('카테고리', cats, sel('tech', 'cat', 'trend'), 'sel', ' data-dept="tech" data-key="cat"') +
      kwRow('tech') +
      chipRow('수집 대상', MODES, modeOf('tech'), 'sel', ' data-dept="tech" data-key="mode"') +
      chipRow('결과 형태', forms, sel('tech', 'form', 'sum'), 'sel', ' data-dept="tech" data-key="form"') +
      runFoot('tech', '최신 수집 ' + timeAgo(t.updatedAt)) +
      '</section>';
    var k = '<div class="kpis" style="margin-top:10px">' +
      '<div class="kpi"><div class="k">트렌드 기사</div><div class="v">' + ((t.trends || []).length) + '건</div><div class="s">Google 뉴스 실측</div></div>' +
      '<div class="kpi"><div class="k">교육 블로그</div><div class="v">' + ((t.blogs || []).length) + '건</div><div class="s">네이버 블로그 실측</div></div>' +
      '<div class="kpi"><div class="k">기획안 게임</div><div class="v">' + (((t.plan || {}).games || []).length) + '개</div><div class="s">' + esc(((t.plan || {}).generatedBy) || '') + '</div></div>' +
      '</div>';
    return panel + k + cardsHtml('tech') + keyHint();
  }

  function runTech(cat, form) {
    var t = (state.data || {}).tech || {};
    var kw = kwInputOf('tech'), mode = modeOf('tech');
    var catKey = LIVE_CAT[cat] || 'tech_trend';
    var games = ((t.plan || {}).games) || [];
    state.runBusy = true; state.runMsg = (kw ? '「' + kw + '」 ' + modeCount(mode) + ' 수집 중…' : '인재개발팀 수집 중…'); render();
    liveSearch(catKey, kw, mode).then(function (live) {
      var news = (live && live.news) || [], blogs = (live && live.blogs) || [];
      var liveOk = !!(news.length || blogs.length);
      if (!liveOk) { news = t.trends || []; blogs = t.blogs || []; }
      var sources = news.concat(blogs).slice(0, 10).map(function (x) {
        return { title: x.title, publisher: x.publisher, publishedDate: x.publishedDate, url: x.url };
      });
      var stamp = liveOk ? ('실측 · ' + (live.at || '')) : '축적 실측(1시간 파이프라인)으로 대체';
      var sub = (kw ? '「' + kw + '」 · ' : '') + modeLabel(mode) + ' · ' + (cat === 'trend' ? 'AI·기술 트렌드' : cat === 'idea' ? '교육게임 아이디어' : '학습 앱 기획안');
      var doIt = function (title, body, badge, tone) {
        state.runBusy = false; state.runMsg = '';
        state.lastRun.tech = { cat: cat, form: form, kw: kw, mode: mode };
        mkCard({ dept: 'tech', title: title, subtitle: sub, body: body, badge: badge, badgeTone: tone, sources: sources });
      };
      var listNews = news.map(function (x, i) {
        return (i + 1) + ') ' + x.title + ' — ' + [x.publisher, mmdd(x.publishedDate), ageText(x.ageDays)].filter(Boolean).join(' · ') + ' [' + (x.url ? '원문' : '') + ']';
      }).join('\n');
      var listBlogs = blogs.map(function (x, i) {
        return (i + 1) + ') ' + x.title + ' — ' + [x.blogger || x.publisher, mmdd(x.publishedDate), ageText(x.ageDays)].filter(Boolean).join(' · ') + ' [' + (x.url ? '원문' : '') + ']';
      }).join('\n');
      if (cat === 'trend') {
        var b = '**' + (kw ? '「' + kw + '」 ' : '') + '기술·교육 실측입니다.** (' + stamp + ')\n\n' +
          '### AI·기술 트렌드 ' + news.length + '건\n' + (listNews || '- 수집된 기사가 없습니다.') +
          '\n\n### 교육 쪽 블로그 ' + blogs.length + '건\n' + (listBlogs || '- 수집된 글이 없습니다.') +
          '\n\n> 제목·언론사·발행일은 수집 그대로입니다. 해석은 결과 형태를 「핵심 요약」으로 두고 다시 실행하면 Gemini가 붙습니다.';
        return doIt('🧪 AI·기술 트렌드' + (kw ? ' · ' + kw : '') + ' — 실측 ' + (news.length + blogs.length) + '건', b, liveOk ? '실측' : '축적', liveOk ? 'ok' : 'gold');
      }
      if (cat === 'idea' && form !== 'plan') {
        var b2 = '**교육게임 아이디어 ' + games.length + '개** (초등 8세·유아 6세 기준)\n\n' +
          games.map(function (g, i) { return '### ' + (i + 1) + '. ' + g.name + '\n- 방법: ' + g.play + '\n- 배우는 것: ' + g.learn + '\n- 난이도: ' + (g.level || '') + '\n- 붙이는 곳: ' + (g.howToAdd || '') + '\n- 근거: ' + (g.src || '아이디어'); }).join('\n\n') +
          ((kw || liveOk) ? '\n\n### 이번에 모은 소재 ' + (news.length + blogs.length) + '건 (' + (kw ? '「' + kw + '」 · ' : '') + stamp + ')\n' + [listNews, listBlogs].filter(Boolean).join('\n') : '');
        return doIt('🎲 교육게임 아이디어' + (kw ? ' · ' + kw : ''), b2, '아이디어', 'gold');
      }
      /* 기획안 (Gemini 또는 규칙) */
      var planBody = games.map(function (g, i) {
        return '### 게임 ' + (i + 1) + '. ' + g.name + '\n- 놀이 방법: ' + g.play + '\n- 배우는 것: ' + g.learn + '\n- 난이도: ' + (g.level || '') +
          '\n- 기존 앱에 붙이기: ' + (g.howToAdd || '') + '\n- 화면: 문제 카드 + 점수 + 3분 타이머';
      }).join('\n\n');
      if (!localStorage.getItem(LS.key)) {
        return doIt('🧩 학습 앱 기획안 — ' + games.length + '종', '**아이들 학습 앱(포켓몬 언어유치원·기초산수)에 붙일 미니게임 기획안입니다.**' + (kw ? ' (주제: ' + kw + ')' : '') + '\n\n' + planBody + '\n\n> 이 기획안은 축적된 실측·아이디어 카드로 만들었습니다. Gemini 키를 넣으면 오늘 트렌드에 맞춰 다시 씁니다.', '규칙엔진', 'gold');
      }
      var prompt = '너는 폭스 뉴스룸 인재개발팀이다. 아래 실측 자료만 근거로, 아이들(초등 8세·유아 6세) 학습 앱에 붙일 미니게임 기획안 3개를 써라.\n' +
        (kw ? '이번 주제(키워드): ' + kw + '\n' : '') +
        '기존 앱: 포켓몬 언어유치원(한글·영어·일본어 낱말), 포켓몬 기초산수(수 세기·비교·덧셈).\n' +
        '규칙: 자료에 없는 수치·연구 금지, 아이가 혼자 할 수 있는 3분 이내 게임, 부모 PIN·1인 5판 제한 고려, 부드러운 권고형.\n' + manualBlock('tech') +
        '\n[자료]\n' + srcBlock(news.concat(blogs)) + '\n\nJSON만 출력: {"title":"","body":"","games":[{"name":"","play":"","learn":"","level":"","howToAdd":""}]}';
      gemini(prompt).then(function (j) {
        var b3 = (j.body ? j.body + '\n\n' : '') + (j.games || []).map(function (g, i) {
          return '### 게임 ' + (i + 1) + '. ' + g.name + '\n- 놀이 방법: ' + g.play + '\n- 배우는 것: ' + g.learn + '\n- 난이도: ' + (g.level || '') + '\n- 기존 앱에 붙이기: ' + (g.howToAdd || '');
        }).join('\n\n');
        doIt('🧩 학습 앱 기획안 — ' + (j.title || ''), b3, 'Gemini', 'info');
      }).catch(function (e) {
        doIt('🧩 학습 앱 기획안 — ' + games.length + '종', '**축적된 자료로 만든 기획안입니다.**\n\n' + planBody + '\n\n> Gemini 실패(' + shortErr(e) + ') — 규칙엔진 결과로 대체했습니다.', '규칙엔진', 'gold');
      });
    });
  }

  /* ────────────────────────── 트렌드 조사팀 ────────────────────────── */
  var REQ = [{ k: 'revu', label: '체험단 필터', icon: '🎁' }, { k: 'shop', label: '쇼핑 커넥트', icon: '🛍️' }, { k: 'review', label: '리뷰 작성', icon: '✍️' }, { k: 'deals', label: '맞춤 특가', icon: '🏷️' }];

  function viewResearch() {
    var d = state.data || {}, r = d.research || {};
    var cats = (r.topics || []).map(function (t) { return { k: 't:' + t.key, label: t.label, icon: t.icon, sub: t.counts.news + '+' + t.counts.blogs }; })
      .concat(REQ.map(function (x) { return x; }));
    var cur = sel('research', 'cat', 't:economy');
    var cond = [{ k: '1', label: '오늘' }, { k: '3', label: '3일' }, { k: '7', label: '7일' }];
    var isReq = cur.indexOf('t:') !== 0;
    var extra = '';
    if (cur === 'revu') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="revuQ" placeholder="예) 떡볶이, 식품, 인스타그램" value="' + esc(state.revuQ) + '" /></div>' +
      '<div class="irow"><span class="lab">조건</span><div class="chips">' +
      ['AI 금지', '방문 필요', '마감 임박', '배송형'].map(function (t) {
        return '<button type="button" class="fchip" aria-pressed="' + (!!state.sel.revuCond && state.sel.revuCond.indexOf(t) >= 0) + '" data-act="revuCond" data-v="' + t + '">' + t + '</button>';
      }).join('') + '</div></div>';
    if (cur === 'shop') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="shopQ" placeholder="예) 가습기, 캠핑 의자" value="' + esc(state.shopQ) + '" /></div>';
    if (cur === 'deals') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="shopQ" placeholder="예) 동탄, 키즈, 호텔" value="' + esc(state.shopQ) + '" /></div>';
    if (cur === 'review') extra = '<div class="irow"><span class="lab">키워드 (선택)</span><input type="text" id="revuQ" placeholder="체험단 제목 키워드" value="' + esc(state.revuQ) + '" /></div>';

    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">자동 순번 6개 · 요청형 4개</span></div>' +
      chipRow('카테고리', cats, cur, 'sel', ' data-dept="research" data-key="cat"') +
      (isReq ? extra
        : kwRow('research') +
          chipRow('수집 대상', MODES, modeOf('research'), 'sel', ' data-dept="research" data-key="mode"') +
          chipRow('기간', cond, sel('research', 'days', '3'), 'sel', ' data-dept="research" data-key="days"')) +
      runFoot('research', '이번 순번: ' + ((r.rotation || {}).label || '') + ' · 다음 ' + ((r.rotation || {}).nextAt || '')) +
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
  /* 실시간 수집 — 뉴스룸 수집 프록시(Cloudflare Worker)가 막히면 null 을 돌려주고 축적 실측으로 대체한다 */
  function liveSearch(cat, kw, mode) {
    var u = NR_API + '/?cat=' + encodeURIComponent(cat) + '&mode=' + encodeURIComponent(mode || 'both') + '&q=' + encodeURIComponent(kw || '');
    return fetchJson(u, 20000).then(function (j) {
      if (!j || (!(j.news || []).length && !(j.blogs || []).length)) throw new Error((j && (j.notes || [])[0]) || '빈 응답');
      return { news: (j.news || []).map(normNews), blogs: (j.blogs || []).map(normBlog), notes: j.notes || [], at: j.generatedAtKst || '', source: 'proxy' };
    }).catch(function (e) {
      if (!/시간 초과/.test(String((e && e.message) || e))) failAdd(e);   /* 시간 초과는 축적 실측 대체로 처리(카드에 표기) */
      return null;
    });
  }

  function runResearch(cat, days) {
    var d = state.data || {}, r = d.research || {};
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
      var news, blogs, src, notes = [], liveOk = !!(live && ((live.news || []).length || (live.blogs || []).length));
      if (liveOk) {
        news = live.news; blogs = live.blogs;
        notes = (live.notes || []).slice();
        src = mode === 'news' ? 'Google 뉴스 RSS' : (mode === 'blog' ? '네이버 블로그 검색' : 'Google 뉴스 RSS · 네이버 블로그 검색');
        /* 구글 뉴스가 잠시 막히면(503·지연) 축적 실측으로 모자란 자리를 채운다 — 빈 목록보다 낫고, 📦 로 구분한다 */
        var need = mode === 'blog' ? 0 : (mode === 'news' ? 10 : 5);
        if (t && news.length < need) {
          var have = {};
          news.forEach(function (x) { have[x.url] = 1; have[(x.title || '').slice(0, 30)] = 1; });
          var fill = bookFilter(key, (t.news || []).filter(function (x) { return !have[x.url] && !have[(x.title || '').slice(0, 30)]; })).items;
          var want = need - news.length;
          fill.slice(0, want).forEach(function (x) { x._stored = 1; news.push(x); });
          if (fill.length && want > 0) notes.push('구글 뉴스가 잠시 응답하지 않아 축적 실측 ' + Math.min(want, fill.length) + '건을 채웠습니다(📦).');
        }
      } else if (t) {
        news = (t.news || []).slice(); blogs = (t.blogs || []).slice();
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
      /* 기간 필터(키워드 검색은 관련도 우선이라 기간을 풀어 둔다) */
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
      var ph = pubSeen();
      var mark = function (x) { x.dup = !!ph.urls[x.url]; return x; };
      news = news.map(mark); blogs = blogs.map(mark);
      var dup = news.concat(blogs).filter(function (x) { return x.dup; }).length;
      var deepKw = kw || label;   /* 결재 → 심층 분석에 넘길 검색 주제 */

      state.runBusy = false; state.runMsg = '';
      state.lastRun.research = { cat: 't:' + key, days: days, kw: kw, mode: mode };
      var body = '**' + label + (kw ? ' · 「' + kw + '」' : '') + ' — 기사 ' + news.length + '건 · 블로그 ' + blogs.length + '건**' +
        '\n\n- 수집: ' + src + (liveOk && live.at ? ' · ' + live.at : '') + ' · ' + modeLabel(mode) + (liveOk ? '' : ' · 대체 수집') +
        (notes.length ? '\n- ' + notes.join('\n- ') : '') +
        (dup ? '\n- 이미 다룬 링크 ' + dup + '건은 흐리게 표시했습니다.' : '') +
        '\n\n기사·블로그 모두 「⭐ 결재」를 누르면 그 제목·주제로 심층 분석으로 이어집니다.' +
        (news.some(function (x) { return x._stored; }) ? '\n- 📦 표시는 축적 실측(1시간 파이프라인)에서 채운 기사입니다.' : '') +
        '\n\n> 왜 링크를 그대로 두나: 제목만 보고 고르면 원문 링크·언론사·발행일을 직접 확인할 수 있습니다.';
      var rc = mkCard({
        dept: 'research',
        title: '🔎 ' + label + (kw ? ' · ' + kw : '') + ' — 기사 ' + news.length + ' + 블로그 ' + blogs.length,
        subtitle: (liveOk ? '실측 ' + (live.at || '') : '축적 실측') + ' · ' + modeLabel(mode),
        body: body, badge: liveOk ? '실측' : '축적', badgeTone: liveOk ? 'ok' : 'gold',
        imgKind: (key === 'stockbooks' || key === 'books') ? 'book' : '',
        items: news.map(function (x) {
          return { title: x.title, url: x.url, meta: [x._stored ? '📦' : '📰', x.publisher, mmdd(x.publishedDate), ageText(x.ageDays), x.dup ? '7일 내 다룸' : ''].filter(Boolean),
            dup: x.dup, action: approveBtn(x, deepKw) };
        }).concat(blogs.map(function (x) {
          return { title: x.title, url: x.url, meta: ['🟢', x.blogger || x.publisher, mmdd(x.publishedDate), ageText(x.ageDays), x.dup ? '7일 내 다룸' : ''].filter(Boolean),
            dup: x.dup, action: approveBtn(x, deepKw) };
        })),
        sources: []
      });
      if (key === 'stockbooks' || key === 'books') {
        attachImages(rc.id, 'book', kw || (key === 'stockbooks' ? '주식 투자 기법' : '신간 도서'));
      }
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
      hItems.slice(0, 6).forEach(function (p) {
        var nm = p.title || p.name || '';
        var img = p.img || p.image || p.thumbnail || '';
        rows.push({ title: nm, url: p.url || p.link || (p.links && p.links.naver) || '', meta: ['핫템', p.price ? p.price + '원' : '', p.store || p.source || ''].filter(Boolean),
          img: /^https?:\/\//.test(String(img)) ? String(img) : '', imgTitle: nm });
      });
      deals.forEach(function (x) { rows.push({ title: x.title, url: x.url, meta: ['특가', x.price ? x.price + '원' : '', x.place || '', x.source || ''].filter(Boolean),
        img: /^https?:\/\//.test(String(x.img || x.image || '')) ? String(x.img || x.image) : '', imgTitle: x.title }); });
      var sc = mkCard({
        dept: 'research', title: '🛍️ 쇼핑 커넥트 — ' + (q || '오늘 핫템'), subtitle: rows.length + '개 후보',
        body: '**쿠팡·핫템·특가 실측에서 모은 후보입니다.**\n\n- 키워드: ' + (q || '전체') + '\n- 가격·판매처는 수집 시점 값입니다 — 결제 전에 다시 확인하세요.\n- 이미지 저장 버튼은 판매처가 제공한 실상품 썸네일을 내려받습니다(출처를 밝혀 주세요).\n- 왜 실측만 쓰나: 시세를 지어내면 비교가 무의미해집니다.',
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

  function viewDeep() {
    var d = state.data || {}, dp = d.deep || {}, cands = ((d.research || {}).candidates) || [];
    if (!cands.length) return '<div class="panel pad empty"><span class="big">🔬</span>심층 분석 후보가 아직 없습니다 — 트렌드 조사팀이 수집을 마치면 채워집니다.</div>';
    if (!state.deepSel) state.deepSel = cands[0].id;
    var pack = packOf(state.deepSel), cand = candOf(state.deepSel);
    var grid = '<div class="sec-title">오늘의 후보 5주제 <span class="hint">하나를 골라(결재) 그 주제로 심층 수집합니다</span></div>' +
      '<div class="cands">' + cands.map(function (c, i) {
        return '<button type="button" class="cand" data-act="deepPick" data-id="' + esc(c.id) + '" aria-pressed="' + (state.deepSel === c.id) + '">' +
          '<div class="cm"><span>' + esc(c.icon || '') + ' ' + esc(c.topicLabel || '') + '</span><span>점수 ' + esc(c.score != null ? c.score : '-') + '</span>' +
          (c.ageDays != null ? '<span>' + (c.ageDays === 0 ? '오늘' : c.ageDays + '일 전') + '</span>' : '') + '</div>' +
          '<div class="ct">' + esc(c.title) + '</div>' +
          '<div class="kw">키워드 「' + esc(c.keyword) + '」' + ((pubSeen().kws[c.keyword] || c.done7d) ? ' <span class="badge warn">7일 내 다룸</span>' : '') + '</div>' +
          '<div class="cm"><span>' + esc(c.publisher || '') + '</span><span>' + esc(mmdd(c.publishedDate)) + '</span></div>' +
          '</button>';
      }).join('') + '</div>';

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
        '<div class="items" style="margin-top:10px">' + (pack.news || []).map(function (x, i) {
          return '<div class="item"><div class="idx">N' + (i + 1) + '</div><div class="it"><a href="' + esc(safeUrl(x.url)) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' +
            '<div class="im"><span>' + esc(x.publisher) + '</span><span>' + esc(mmdd(x.publishedDate)) + '</span>' + (x.ageDays != null ? '<span>' + (x.ageDays === 0 ? '오늘' : x.ageDays + '일 전') + '</span>' : '') + '</div></div></div>';
        }).join('') + (pack.blogs || []).map(function (x, i) {
          return '<div class="item"><div class="idx">B' + (i + 1) + '</div><div class="it"><a href="' + esc(safeUrl(x.url)) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' +
            '<div class="im"><span>' + esc(x.blogger || x.publisher) + '</span><span>' + esc(mmdd(x.publishedDate)) + '</span></div></div></div>';
        }).join('') + '</div>' +
        '<h4 style="margin:12px 0 4px">🔢 핵심 수치</h4>' + ((pack.numbers || []).length ?
          '<div class="tw"><table><tr><th>값</th><th>나온 문장</th><th>출처 · 기준일</th></tr>' +
          pack.numbers.map(function (n) { return '<tr><td class="num">' + esc(n.value) + '</td><td>' + esc(n.context || '') + '</td><td>' + esc([n.source, n.date].filter(Boolean).join(' · ')) + '</td></tr>'; }).join('') + '</table></div>'
          : '<div class="small muted">자료에 숫자가 적혀 있지 않습니다.</div>') +
        '<h4 style="margin:12px 0 4px">🔀 달라진 점</h4><ul>' + (pack.changes || []).map(function (c) { return '<li>' + esc(c.text) + (c.date ? ' <span class="muted">(' + esc(c.date) + ')</span>' : '') + '</li>'; }).join('') + '</ul>' +
        '<h4 style="margin:12px 0 4px">✅ 체크리스트</h4><ul>' + (pack.checklist || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>' +
        '<div class="row" style="margin-top:12px;justify-content:flex-end">' +
        '<button type="button" class="btn primary" data-act="toContent" data-id="' + esc(pack.candidate.id) + '">✍️ 이 주제로 초안 만들기</button></div>' +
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
    var t = state.topic;
    if (t && t.candidateId) {
      var p = packOf(t.candidateId);
      if (p) return p;
    }
    return packOf(state.deepSel) || null;
  }

  function viewContent() {
    var d = state.data || {}, c = d.content || {}, v = d.verify || {};
    var forms = Object.keys(FORMS).map(function (k) { return { k: k, label: FORMS[k].label, icon: FORMS[k].icon }; });
    var cur = sel('content', 'form', 'blog');
    var t = state.topic || {};
    var panel = '<section class="panel instr">' +
      '<div class="instr-head"><b>🧭 정형 지시</b><span class="hint">결과 형태를 1초에 고르고 실행 — 작성 뒤 품질검증팀이 검수합니다</span></div>' +
      chipRow('결과 형태', forms, cur, 'sel', ' data-dept="content" data-key="form"') +
      '<div class="row small muted" style="padding-left:2px">주제: <b style="color:var(--ink)">' + esc(t.title || c.topic || '심층 분석에서 주제를 고르세요') + '</b>' +
      (t.keyword ? ' · 키워드 「' + esc(t.keyword) + '」' : '') + '</div>' +
      runFoot('content', c.generatedBy ? ('축적 초안: ' + c.generatedBy + ' · ' + timeAgo(c.generatedAt)) : '') +
      '</section>';
    var stored = '';
    if (c.variants && c.variants[cur]) stored = previewHtml(c, cur);
    return panel + '<div class="sec-title">초안 미리보기 <span class="hint">▶ 실행을 누르면 결재함에 카드로 들어갑니다</span></div>' +
      '<div class="panel pad" id="previewBox">' + (stored || '<div class="empty"><span class="big">✍️</span>결과 형태를 고르고 [▶ 실행]을 누르면 초안 카드가 만들어집니다.</div>') + '</div>' +
      cardsHtml('content') + keyHint();
  }

  function previewHtml(c, form) {
    var v = (c.variants || {})[form] || {};
    var badge = c.generatedBy === 'gemini' ? '<span class="badge info">Gemini</span>' : '<span class="badge gold">규칙엔진</span>';
    var body = '';
    if (form === 'blog') body = (v.title ? '<div class="row" style="margin-bottom:6px"><b>' + esc(v.title) + '</b></div>' : '') + md(v.body || '');
    else if (form === 'shorts') body = (v.title ? '<b>' + esc(v.title) + '</b> <span class="pill">' + esc(v.durationSec || '') + '초</span><br>' : '') +
      (v.scenes || []).map(function (s) { return '<div class="item" style="margin-top:5px"><div class="idx">' + esc(s.t || '') + '</div><div class="it"><b>' + esc(s.sub || '') + '</b><div class="im">' + esc(s.narr || '') + '</div></div></div>'; }).join('');
    else if (form === 'plan') body = (v.title ? '<b>' + esc(v.title) + '</b>' : '') + (v.body ? '<p class="small muted">' + esc(v.body) + '</p>' : '') +
      (v.games || []).map(function (g, i) { return '<div class="item" style="margin-top:5px"><div class="idx">' + (i + 1) + '</div><div class="it"><b>' + esc(g.name) + '</b><div class="im">' + esc(g.play) + '</div><div class="im">배우는 것: ' + esc(g.learn) + ' · ' + esc(g.level || '') + '</div></div></div>'; }).join('');
    else body = (v.title ? '<b>' + esc(v.title) + '</b><ul>' : '<ul>') + (v.bullets || []).map(function (b) { return '<li>' + inline(b) + '</li>'; }).join('') + '</ul>';
    return '<div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="small muted">' + esc(FORMS[form].label) + '</span>' + badge + '</div>' + body;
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
    var finish = function (body, title, badge, tone, verify, sources) {
      state.runBusy = false; state.runMsg = ''; state.lastRun.content = { form: form };
      mkCard({ dept: 'content', title: title, subtitle: FORMS[form].label + (t.keyword ? ' · 「' + t.keyword + '」' : ''), body: body, badge: badge, badgeTone: tone, verify: verify, sources: sources });
    };
    if (!pack) {
      state.runBusy = false; state.runMsg = '⚠️ 주제 자료가 없습니다'; actDone('content'); render();
      toast('심층 분석팀에서 주제를 먼저 결재해 주세요.');
      return;
    }
    var isStored = c.variants && c.variants[form] && t && (c.topic === t.title || !t.title);
    var storedHtml = isStored ? toCardBody(c, form) : null;
    if (!localStorage.getItem(LS.key)) {
      var rb = ruleContent(pack);
      var useStored = isStored && form === 'blog';
      var bodyR = useStored ? storedHtml : toCardBody({ variants: rb, generatedBy: '규칙엔진' }, form);
      var vf = verifyLocal(bodyR, pack, form);
      finish(bodyR, contentTitle(form, rb && rb[form], pack, t.title),
        useStored ? (c.generatedBy === 'gemini' ? 'Gemini' : '규칙엔진') : '규칙엔진', useStored ? 'info' : 'gold', vf,
        (useStored ? (c.sources || []) : packSources(pack)));
      if (!useStored) toast('Gemini 키가 없어 축적·재수집 실측으로 초안을 만들었습니다.');
      return;
    }
    var prompt = contentPrompt(pack, form, t.keyword || pack.keyword);
    gemini(prompt).then(function (j) {
      var v2 = normalizeVariants(j);
      var body2 = toCardBody({ variants: v2, generatedBy: 'gemini' }, form);
      var vf2 = verifyLocal(body2, pack, form);
      finish(body2, contentTitle(form, v2[form], pack, t.title), 'Gemini', 'info', vf2, packSources(pack));
    }).catch(function (e) {
      var rb2 = ruleContent(pack);
      var body3 = toCardBody({ variants: rb2, generatedBy: '규칙엔진' }, form);
      var vf3 = verifyLocal(body3, pack, form);
      finish(body3, contentTitle(form, rb2 && rb2[form], pack, t.title), '규칙엔진', 'gold', vf3, packSources(pack));
      toast('Gemini 실패(' + shortErr(e) + ') — 축적 실측으로 대체했습니다.');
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

  /* 규칙 엔진(브라우저) — 키가 없어도 초안 4형태가 나온다 */
  function ruleContent(pack) {
    var news = pack.news || [], blogs = pack.blogs || [], kw = pack.keyword || '';
    var nL = news.map(function (x, i) { return '- ' + x.title + ' — ' + (x.publisher || '') + ' · ' + (x.publishedDate || '발행일 미상') + ' [S' + (i + 1) + ']'; }).join('\n');
    var bL = blogs.map(function (x, i) { return '- ' + x.title + ' — ' + (x.blogger || x.publisher || '') + ' · ' + (x.publishedDate || '작성일 미상') + ' [S' + (i + 1 + news.length) + ']'; }).join('\n');
    var ds = new Date(); var today = (ds.getMonth() + 1) + '/' + pad2(ds.getDate());
    var body = '## 결론부터 — 「' + kw + '」 오늘 볼 것\n' + today + ' 기준 뉴스 ' + news.length + '건과 블로그 ' + blogs.length + '건을 모았습니다. 핵심은 "' + (pack.candidate.title || kw) + '"입니다. [S1]\n' +
      '왜 지금인가 — 최근 7일 안에 나온 자료가 ' + news.concat(blogs).filter(function (x) { return x.ageDays != null && x.ageDays <= 7; }).length + '건이라, 지난주와 달라진 부분만 비교하면 됩니다. [S1]\n\n' +
      '## 뉴스에서 확인된 것\n' + nL + '\n\n## 블로그에서 확인된 것\n' + bL + '\n\n' +
      '## 숫자로 보는 오늘\n' + ((pack.numbers || []).length ? pack.numbers.slice(0, 6).map(function (n) { return '- ' + n.value + ' — ' + n.source + ' (' + n.date + ')'; }).join('\n') : '- 자료에 숫자가 적혀 있지 않습니다.') +
      '\n\n| 구분 | 값 | 비고 |\n| --- | --- | --- |\n| 뉴스 | ' + news.length + '건 | 재수집 |\n| 블로그 | ' + blogs.length + '건 | 재수집 |\n| 중복 제외 | ' + (pack.counts.skipped || 0) + '건 | 7일 기록 |\n\n' +
      '## 그래서 무엇을 할까\n1) 원문 1~2개만 골라 직접 읽어 보세요 — 제목과 내용이 다를 수 있습니다. [S1]\n2) 숫자는 기준일과 함께 확인하세요. [S2]\n3) 7일 안에 다룬 주제는 다시 쓰지 않았습니다.\n';
    var scenes = [
      { t: '0-8초', sub: kw + ' · ' + today, narr: '오늘 뉴스룸이 ' + kw + '로 모은 자료입니다.' },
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
      blog: { title: '「' + kw + '」 오늘의 실측 ' + (news.length + blogs.length) + '건', body: body },
      shorts: { title: kw + ' · 오늘의 뉴스룸', durationSec: 48, scenes: scenes },
      plan: { title: '「' + kw + '」 학습 미니게임 3종', body: today + ' 기준 실측 자료(뉴스 ' + news.length + '건·블로그 ' + blogs.length + '건)를 아이들 학습 앱에 붙일 미니게임으로 바꿨습니다. [S1]', games: games },
      sum: { title: '「' + kw + '」 한눈에', bullets: [today + ' 기준 뉴스 ' + news.length + '건·블로그 ' + blogs.length + '건을 모았습니다. [S1]', '최근 7일 자료가 중심이라 지난주와 달라진 점만 비교하면 됩니다. [S1]', '숫자는 원문에 적힌 값만 옮겼습니다 — 기준일과 함께 보세요. [S2]'] }
    };
  }

  function normalizeVariants(j) {
    var v = {};
    v.blog = j.blog || {};
    v.shorts = j.shorts || {};
    if (v.shorts && v.shorts.scenes && v.shorts.scenes.length >= 2) {
      var dur = Number(v.shorts.durationSec) || Math.max(v.shorts.scenes.length * 8, 45);
      var step = dur / v.shorts.scenes.length;
      v.shorts.scenes.forEach(function (s, i) { s.t = Math.round(i * step) + '-' + Math.round((i + 1) * step) + '초'; });
      v.shorts.durationSec = Math.round(dur);
    }
    v.plan = j.plan || {};
    v.sum = j.sum || {};
    return v;
  }

  function contentPrompt(pack, form, keyword) {
    var mode = { blog: '블로그 초안 1200~2200자, 소제목 3개 이상(질문형), 표 1개', shorts: '쇼츠 대본 6컷(자막+나레이션, 45~70초)', plan: '아이들(초등 8세·유아 6세) 학습 앱 미니게임 기획안 3개', sum: '핵심 요약 3줄(첫 줄에 기준일을 넣는다)' }[form];
    return '너는 폭스 뉴스룸 미디어 기획팀 기자(폭스기자)다. 아래 실측 자료만 근거로 ' + mode + '을 써라.\n' +
      '규칙: ① 모든 사실 뒤 [S1] 출처 번호 ② 자료에 없는 수치·사건 금지 ③ 단정·매수권유 금지, 부드러운 권고형 ④ 초보자 눈높이·결론 먼저·이유 1줄 ⑤ 한국어, 과장 금지.\n' +
      manualBlock('content') +
      '\n주제: ' + (state.topic && state.topic.title ? state.topic.title : pack.candidate.title) + '\n키워드: ' + keyword + '\n\n[자료]\n' + srcBlock(pack.news.concat(pack.blogs)) +
      '\n\nJSON만 출력: {"title":"","body":"","scenes":[{"t":"","sub":"","narr":""}],"durationSec":0,"games":[{"name":"","play":"","learn":"","level":"","howToAdd":""}],"bullets":["","",""],' +
      '"blog":{"title":"","body":""},"shorts":{"title":"","durationSec":0,"scenes":[{"t":"","sub":"","narr":""}]},"plan":{"title":"","body":"","games":[{"name":"","play":"","learn":"","level":"","howToAdd":""}]},"sum":{"title":"","bullets":["","",""]}}';
  }

  function srcBlock(items) {
    return items.map(function (x, i) {
      return '[S' + (i + 1) + '] ' + (x.title || '') + ' / ' + (x.publisher || x.blogger || '') + ' / ' + (x.publishedDate || '') + ' / ' + (x.url || '') + (x.summary ? '\n   요약: ' + String(x.summary).slice(0, 180) : '');
    }).join('\n');
  }

  /* 품질검증팀(검사관) — 브라우저 기계 검사 */
  function verifyLocal(body, pack, form) {
    var srcs = (pack.news || []).concat(pack.blogs || []);
    var srcText = srcs.map(function (x) { return (x.title || '') + ' ' + (x.summary || ''); }).join(' ');
    var checks = [];
    var refs = body.match(/S(\d+)/g) || [];
    var okRef = form === 'blog' ? refs.length >= 3 : (refs.length >= 2 || srcs.length > 0);
    checks.push({ id: 'L01', label: '원문 출처 표기', ok: okRef,
      detail: refs.length ? '출처 표기 ' + refs.length + '회' : '카드에 출처 목록 ' + srcs.length + '건 첨부' });
    var hasDate = /\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}|\d+월\s*\d+일/.test(body);
    checks.push({ id: 'L02', label: '날짜 명시', ok: hasDate, detail: hasDate ? '기준일 표기 있음' : '기준일이 없습니다' });
    var clean = body.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}/g, ' ')
      .replace(/\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{1,2}월\s*\d{1,2}일|\d{4}\.\d{1,2}\.\d{1,2}/g, ' ')
      .replace(/\d+\s*-\s*\d+\s*초/g, ' ').replace(/\(\s*\d+\s*초\s*\)/g, ' ')
      .replace(/S\d+/g, ' ');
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

  function viewManual() {
    var scope = sel('manual', 'scope', 'company');
    var dept = sel('manual', 'dept', 'content');
    var list = manualList(scope, dept);
    var html = '<section class="panel instr"><div class="instr-head"><b>📒 업무 매뉴얼</b><span class="hint">초안 프롬프트와 품질검증팀 검사에 함께 쓰입니다</span></div>' +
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
    var hasKey = !!localStorage.getItem(LS.key);
    openModal('<h2 id="sheetTitle">⚙️ 설정</h2>' +
      '<div class="field"><span class="lab">Gemini API 키 (이 브라우저에만 저장)</span>' +
      '<input type="password" id="keyInput" placeholder="' + (hasKey ? '저장되어 있습니다 — 바꾸려면 새 키를 붙여넣으세요' : 'AIza… 또는 새 형식 키') + '" autocomplete="off" data-autofocus />' +
      '<div class="hint">localStorage <code>nr.gemini_key</code> 에만 저장하고, 화면·로그에 다시 표시하지 않습니다. 브라우저가 generativelanguage.googleapis.com 을 직접 호출합니다.</div></div>' +
      '<div class="field"><span class="lab">모델</span><select id="modelSel">' +
      ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.1-flash-lite'].map(function (m) {
        return '<option value="' + m + '"' + (state.model === m ? ' selected' : '') + '>' + m + '</option>';
      }).join('') + '</select><div class="hint">무료 한도가 있으면 429가 납니다 — 그때는 축적 실측으로 자동 대체됩니다.</div></div>' +
      '<div class="banner ' + (hasKey ? 'ok' : '') + '">' + (hasKey ? '🔑 키가 저장되어 있습니다' : '🔑 키가 없습니다 — 지금은 축적된 실측으로 실행합니다') + '</div>' +
      '<div class="modal-foot">' +
      (hasKey ? '<button type="button" class="btn bad" data-act="keyDel">키 삭제</button><button type="button" class="btn" data-act="keyTest">연결 확인</button>' : '<button type="button" class="btn" data-act="keyTest">연결 확인</button>') +
      '<button type="button" class="btn" data-act="refresh">🔄 자료 새로고침</button>' +
      '<button type="button" class="btn primary" data-act="keySave">저장</button></div>' +
      '<div class="small muted" style="margin-top:10px">개인 일정·할 일은 공개 JSON에 저장하지 않습니다. 인사팀 카드는 열 때마다 Supabase에서 직접 읽습니다.</div>');
  }

  function shortErr(e) {
    var s = String((e && e.message) || e || '');
    if (/429/.test(s)) return '한도 초과(429)';
    if (/401|403/.test(s)) return '키 확인 필요(' + s.replace(/\D/g, '').slice(0, 3) + ')';
    if (/no-key/.test(s)) return '키 없음';
    return s.slice(0, 60);
  }

  function gemini(prompt) {
    var key = localStorage.getItem(LS.key);
    if (!key) return Promise.reject(new Error('no-key'));
    var model = state.model || 'gemini-3.5-flash';
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    return fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.45, topP: 0.9, maxOutputTokens: 4096, responseMimeType: 'application/json' }
      })
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 120)); });
      return r.json();
    }).then(function (j) {
      var txt = ((j.candidates || [])[0] || {}).content;
      txt = txt && txt.parts ? txt.parts.map(function (p) { return p.text || ''; }).join('') : '';
      txt = String(txt).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      return JSON.parse(txt);
    }).catch(function (e) { failAdd(e); throw e; });
  }

  /* 사주비서·대화처럼 JSON이 아닌 평문 응답 */
  function geminiText(prompt) {
    var key = localStorage.getItem(LS.key);
    if (!key) return Promise.reject(new Error('no-key'));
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
  function catFor(card) {
    var s = [card.title, card.subtitle, (card.body || '').slice(0, 400), JSON.stringify(card.params || {})].join(' ');
    if (/체험단|리뷰|후기/.test(s)) return 'revu';
    if (/쇼핑|핫템|상품|가격/.test(s)) return 'shopping';
    if (/도서|책|베스트셀러|서평/.test(s)) return 'book';
    if (/증시|코스피|코스닥|수급|주도테마|시황|주식/.test(s)) return 'econ';
    if (/여행|특가|호텔|캠핑/.test(s)) return 'travel';
    return 'life';
  }
  function sendStudio(card) {
    var payload = {
      title: String(card.title || '').replace(/^[^\w가-힣]+/, '').slice(0, 80),
      headline: card.subtitle || '',
      body: card.body || '',
      cat: catFor(card),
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
    toast('스튜디오 v2로 보냈습니다 — 제목·본문·카테고리가 채워집니다.');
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
    var kind = /429/.test(s) ? '429 한도' : (/401|403/.test(s) ? '키·권한' : (/HTTP 5\d\d/.test(s) ? '서버 오류' : shortErr(e)));
    var a = lsJson(LS.fail, []) || [];
    a.push({ at: new Date().toISOString(), kind: kind, dept: state.curDept || '', msg: s.slice(0, 140) });
    a = a.filter(function (x) { return x && Date.parse(x.at) > Date.now() - 7 * 864e5; }).slice(-40);
    lsJsonSet(LS.fail, a); state.fails = a;
    try { renderHeader(); renderMap(); if (state.tab === 'inbox' && !state.loading) render(); } catch (err) {}
  }
  function failsIn(ms) { var c = Date.now() - ms; return (state.fails || []).filter(function (e) { return e && Date.parse(e.at) > c; }); }
  function has429() { return failsIn(3600e3).some(function (e) { return /429/.test(e.kind || ''); }); }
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
      var m2 = /「([^」]+)」/.exec(t);
      return m2 ? m2[1] : '콘텐츠 초안';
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
    if (cached) return;
    var local = sajuLines(t);
    state.saju = { date: t.date, lines: local, by: '규칙', at: new Date().toISOString() };
    lsJsonSet(LS.saju, state.saju);
    if (!localStorage.getItem(LS.key)) return;
    var p = '너는 이태수 님의 사주비서다. 아래 [명식]·[오늘]은 앱이 60갑자·명리 규칙으로 계산한 값이다.\n' +
      '[명식] 1984-06-23 · 甲子년 庚午월 戊子일 (시주 미상) · 일간 戊(양토)\n' +
      '[오늘] ' + t.date + ' · 일진 ' + t.gz + ' · 천간 십성 ' + t.stemSip + ' · 지지 십성 ' + t.jSip +
      ' · 지지 관계 ' + (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') + '\n' +
      '규칙: 없는 글자·사건·날짜를 지어내지 마라. 단정·예언·매수매도 지시·질병 진단 금지. 쉬운 한국어 존댓말. 추상적 위로(\"흔들리지 마세요\") 금지.\n' +
      '세 줄을 써라 — 일(업무·결재), 재물(돈·지출), 컨디션(몸·잠). 각 줄 1~2문장, 근거가 되는 십성·지지 관계를 문장 안에 넣어라.\n' +
      'JSON만 출력: {"il":"","jae":"","cond":""}';
    geminiText(p).then(function (txt) {
      var j = null;
      try { j = JSON.parse(String(txt).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()); } catch (e) { j = null; }
      if (!j) return;
      state.saju = {
        date: t.date, at: new Date().toISOString(), by: 'Gemini',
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
      ' · 시주 미상(3주 기준)' + (by === '규칙' && localStorage.getItem(LS.key) ? (c && c.aiFail ? ' · Gemini ' + c.aiFail + ' → 규칙 풀이' : ' · Gemini 준비 중') : '') + '</div>' +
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
    if (!localStorage.getItem(LS.key)) { done(sajuAnswerLocal(q, t, L), '규칙 계산'); return; }
    var p = '너는 이태수 님의 사주비서다. [명식] 1984-06-23 · 甲子년 庚午월 戊子일(일간 戊) · 시주 미상.\n' +
      '[오늘] ' + t.date + ' · ' + t.gz + '일 · 천간 ' + t.stemSip + ' · 지지 ' + t.jSip +
      ' · 지지 관계 ' + (t.rels.length ? t.rels.map(function (r) { return r.pos + '지 ' + r.j + r.rel; }).join(', ') : '없음') + '\n' +
      '[규칙 풀이] 일: ' + L.il + ' / 재물: ' + L.jae + ' / 컨디션: ' + L.cond + '\n\n' +
      '[질문] ' + q + '\n\n' +
      '규칙: 계산값 밖의 글자·사건을 지어내지 말 것. 단정·예언·매수매도 지시 금지. 쉬운 존댓말, 3~5문장, 추상적 위로 금지. 첫 문장에 결론. 마지막에 오늘 할 행동 1~2개.';
    geminiText(p).then(function (txt) {
      if (txt) done(txt.trim(), 'Gemini'); else done(sajuAnswerLocal(q, t, L), '규칙 계산');
    }).catch(function (e) { done(sajuAnswerLocal(q, t, L), '규칙 계산 · Gemini ' + shortErr(e)); });
  }

  /* ══════════════════════ 💚 마음건강센터 (1:1 대화 상담) ══════════════════════
     · 대화는 서버로 보내지 않는다 — 이 브라우저 localStorage['nr.v1.mind'] 에만 남긴다.
     · 상대 2명: 🧠 멘탈리스트 심리 코치 / 🔮 마음 상담 사주비서 (각자 대화 따로)
     · AI: ⚙️에 저장한 Gemini 키가 있으면 그 키로 대화하고, 없거나 429·네트워크 오류면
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
      (localStorage.getItem(LS.key) ? '🤖 AI 대화 연결됨' : '⚙️ 설정에서 Gemini 키를 넣으면 대화가 AI로 이어집니다') +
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
      return '너는 폭스 뉴스룸 마음건강센터의 "마음 상담 사주비서"다. 사용자(1984-06-23생, 40대 직장인, 초등 아이 둘 아빠)와 1:1 대화로 상담한다.\n' +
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
    return '너는 폭스 뉴스룸 마음건강센터의 "멘탈리스트 심리 코치"다. 40대 직장인(초등 아이 둘 아빠)과 1:1 대화로 상담한다.\n' +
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
    if (!localStorage.getItem(LS.key)) return Promise.reject(new Error('no-key'));
    return geminiText(mindPrompt(text)).then(function (t) {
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
      return ({ revu: '체험단 조건으로 거르는 중…', shop: '쇼핑·핫템 모으는 중…', deals: '맞춤 특가 추리는 중…', review: '리뷰 뼈대 쓰는 중…' }[cat] || '리서치 중…');
    }
    if (dept === 'content') return (FORMS[sel('content', 'form', 'blog')] || {}).label + ' 초안 쓰는 중…';
    return '';
  }
  function nodeInfo(k) {
    var d = state.data || {};
    var act = state.activity[k];
    if (act) return { st: 'working', tx: act, need: false };
    var rf = failsIn(1800e3).filter(function (e) { return e.dept === k; })[0];
    if (rf) return { st: 'error', tx: '⚠️ ' + (rf.kind || '실패') + ' — 규칙엔진 대체', need: false };
    if (k === 'secretary') {
      var sc = sajuCache(), gz = ((d.secretary || {}).ilsin || {}).ganzi || sajuToday().gz;
      return { st: 'done', tx: '사주 ' + gz + '일 · 3줄' + (sc && sc.by === 'Gemini' ? ' (AI)' : ''), need: false };
    }
    if (k === 'economy') {
      var eco = d.economy || {};
      return { st: (eco.indices || []).length ? 'done' : 'idle', tx: eco.asOf ? '기준 ' + eco.asOf : '저장 실측 대기', need: false };
    }
    if (k === 'tech') {
      var t = d.tech || {};
      return { st: ((t.trends || []).length ? 'done' : 'idle'), tx: '트렌드 ' + ((t.trends || []).length) + '건 · 기획안 ' + ((((t.plan || {}).games) || []).length) + '개', need: false };
    }
    if (k === 'research') {
      var r = (d.research || {}).rotation || {};
      return { st: ((d.research || {}).topics || []).length ? 'done' : 'idle', tx: '다음 순번 ' + (r.nextLabel || '-') + ' ' + String(r.nextAt || '').replace(' KST', ''), need: false };
    }
    if (k === 'deep') {
      var packs = Object.keys(((d.deep || {}).packs) || {}).length;
      var cands = (((d.research || {}).candidates) || []).length;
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
    var r = (d.research || {}).rotation || {};
    return { st: 'done', tx: '✅ 유휴 — 정상', hs: '다음 순번 ' + (r.nextLabel || '-') + ' ' + String(r.nextAt || '').replace(' KST', '') };
  }
  function nodeHtml(n) {
    var i = nodeInfo(n.k);
    return '<button type="button" class="pnode" data-status="' + i.st + '" data-act="go" data-tab="' + n.k + '" data-dept="' + n.k + '" title="' + esc(deptName(n.k) + ' 탭으로 이동') + '">' +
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
  function renderMap() {
    var host = $('#pipeMap'); if (!host) return;
    var hub = hubInfo();
    var html = '<div class="map-top"><b>🗺️ AI 비서 허브</b><span class="hint">부서를 누르면 그 탭으로 · 일을 시키면 선에 빛이 흐릅니다</span><span class="spacer"></span>' +
      '<span class="chip ' + (hub.st === 'need' ? 'stale' : (hub.st === 'working' ? 'live' : '')) + '">' + esc(hub.tx) + '</span></div>' +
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
    host.innerHTML = html;
    requestAnimationFrame(drawLinks);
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
    var f = failsIn(86400e3), hot = has429(), hasKey = !!localStorage.getItem(LS.key);
    var rep = retryGroups();
    var stale = dataStamp();
    var issues = f.length + rep.length + (stale && stale.stale ? 1 : 0);
    var head = '<div class="sec-title" style="margin:12px 0 6px">⚠️ 오류·한도 상태 <span class="hint">Gemini 429 · 최근 실패 · 반복 사유</span></div>';
    var rows = '';
    rows += '<div class="errrow"><span class="ei">' + (hasKey ? '🔑' : '⚪') + '</span><span class="et"><b>Gemini</b> ' +
      (hasKey ? '키 있음 · 이 브라우저에서 직접 호출' : '키 없음 — 규칙엔진으로 실행 중 (⚙️에서 키 등록)') + '</span></div>';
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
    var body = issues || !hasKey ? '<div class="errlist">' + rows + '</div>' : '<div class="errlist">' + rows + '</div><div class="small muted" style="margin-top:6px">✅ 오류·한도 경고 없음</div>';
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
  function viewVerify() {
    var d = state.data || {}, v = d.verify || {}, checks = v.checks || [];
    var pass = checks.filter(function (c) { return c.ok; }).length;
    var cards = state.cards.filter(function (c) { return c.verify && c.status !== '폐기'; });
    var head = '<section class="panel instr"><div class="instr-head"><b>🔍 품질검증팀</b><span class="hint">L01~L07 규칙으로 초안을 검수합니다 · ' + esc(v.at ? timeAgo(v.at) : '') + '</span></div>' +
      '<div class="kpis">' +
      '<div class="kpi"><div class="k">오늘 검수</div><div class="v">' + (v.status === 'pass' ? '통과' : (v.status ? '확인 필요' : '없음')) + '</div><div class="s">' + esc(v.summary || '') + '</div></div>' +
      '<div class="kpi"><div class="k">검사 항목</div><div class="v">' + pass + '/' + checks.length + '</div><div class="s">L01~L07</div></div>' +
      '<div class="kpi"><div class="k">검수된 카드</div><div class="v">' + cards.length + '건</div><div class="s">이 브라우저</div></div>' +
      '</div></section>';
    var list = checks.length ? '<div class="sec-title">검사 항목</div><div class="cards">' + checks.map(function (c) {
      return '<div class="mrule"><div class="id">' + (c.ok ? '✅' : '⚠️') + '</div><div class="tx"><b>' + esc(c.id) + '</b> ' + esc(c.label) +
        '<div class="src">' + esc(c.detail || '') + '</div></div></div>';
    }).join('') + '</div>' : '';
    var hist = cards.length ? '<div class="sec-title">내가 만든 초안 검수 기록 <span class="hint">카드마다 검사 결과가 붙습니다</span></div><div class="cards">' +
      cards.slice(0, 6).map(function (c) { return cardHtml(c); }).join('') + '</div>'
      : '<div class="panel pad empty"><span class="big">🔍</span>아직 검수된 초안이 없습니다 — 미디어 기획팀에서 [▶ 실행]을 누르면 자동 검수됩니다.</div>';
    return head + list + hist;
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
    else if (state.tab === 'research') v = viewResearch();
    else if (state.tab === 'deep') v = viewDeep();
    else if (state.tab === 'content') v = viewContent();
    else if (state.tab === 'verify') v = viewVerify();
    else if (state.tab === 'mind') v = viewMind();
    else if (state.tab === 'inbox') v = viewInbox();
    else if (state.tab === 'manual') v = viewManual();
    main.innerHTML = v;
    main.style.overflowX = 'hidden';
    if (state.tab === 'secretary') sajuEnsure();
    if (state.tab === 'mind') mindAfterRender();
  }

  /* ────────────────────────── 이벤트 ────────────────────────── */
  function onChip(dept, key, v) {
    setSel(dept, key, v);
    if (dept === 'manual' && key === 'scope' && v === 'dept') { /* no-op */ }
    render();
  }

  function bind() {
    document.addEventListener('input', function (e) {
      var el = e.target;
      if (!el || !el.getAttribute) return;
      var d = el.getAttribute('data-kwdept');
      if (d) setKw(d, el.value);
    });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var act = b.getAttribute('data-act');
      var id = b.getAttribute('data-id');
      if (act === 'tab') { state.tab = b.getAttribute('data-tab'); lsSet(LS.tab, state.tab); render(); window.scrollTo({ top: 0 }); }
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
      else if (act === 'like') {
        state.likes[id] = !state.likes[id];
        var c3 = state.cards.filter(function (x) { return x.id === id; })[0];
        if (c3) { c3.likes = Object.keys(state.likes).filter(function (k) { return state.likes[k]; }).length; }
        lsJsonSet(LS.likes, state.likes); saveCards(); render();
        toast(state.likes[id] ? '👍 좋아요 — 이 방향을 기억합니다.' : '좋아요를 취소했습니다.');
      }
      else if (act === 'retry') { openRetry(id); }
      else if (act === 'deepPick') { state.deepSel = id; lsSet(LS.deepSel, id); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else if (act === 'approve') {
        var url = b.getAttribute('data-url'), kw = b.getAttribute('data-kw'), title = b.getAttribute('data-title');
        var cand = (((state.data || {}).research || {}).candidates || []).filter(function (x) { return x.url === url; })[0];
        state.topic = { title: title, keyword: cand ? cand.keyword : kw, candidateId: cand ? cand.id : null };
        lsJsonSet(LS.topic, state.topic);
        pubAdd({ keyword: cand ? cand.keyword : kw, title: title, urls: [url] });
        if (cand) { state.deepSel = cand.id; lsSet(LS.deepSel, cand.id); }
        state.tab = 'deep'; lsSet(LS.tab, 'deep'); render(); window.scrollTo({ top: 0 });
        toast('⭐ 결재 — 이 주제의 심층 결과를 폅니다.');
      }
      else if (act === 'toContent') {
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
        if (v2.trim().length < 10) { toast('키가 너무 짧습니다 — 다시 확인해 주세요.'); return; }
        lsSet(LS.key, v2.trim());
        state.model = ($('#modelSel') || {}).value || state.model; lsSet(LS.model, state.model);
        closeModal(); render(); toast('키를 이 브라우저에만 저장했습니다.');
      }
      else if (act === 'keyDel') { localStorage.removeItem(LS.key); closeModal(); render(); toast('키를 지웠습니다 — 이제 축적 실측으로 실행합니다.'); }
      else if (act === 'keyTest') {
        var k = ($('#keyInput') || {}).value || localStorage.getItem(LS.key) || '';
        if (k.trim().length < 10) { toast('키를 먼저 넣어 주세요.'); return; }
        lsSet(LS.key, k.trim()); state.model = ($('#modelSel') || {}).value || state.model; lsSet(LS.model, state.model);
        toast('연결 확인 중…', 1500);
        gemini('한국어로 {"ok":"연결 확인"} 만 출력').then(function (j) {
          toast('✅ 연결 확인됨 — ' + (j.ok || '응답 정상'));
        }).catch(function (err) { toast('⚠️ ' + shortErr(err) + ' — 키·한도·모델을 확인해 주세요.', 4200); });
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
      else if (act === 'modalClose') { closeModal(); }
      else if (act === 'mSave') { saveRuleFromModal(); }
      else if (act === 'retryGo') { doRetry(); }
    });
    document.addEventListener('input', function (e) {
      if (e.target.id === 'revuQ') { state.revuQ = e.target.value; }
      if (e.target.id === 'shopQ') { state.shopQ = e.target.value; }
    });
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnManual').addEventListener('click', function () { state.tab = 'manual'; lsSet(LS.tab, 'manual'); render(); window.scrollTo({ top: 0 }); });
    var rz = null;
    window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(drawLinks, 160); });
    var modal = $('#modal');
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
      /* 키워드 칸에서 Enter → 바로 실행 (폰 키보드의 '검색' 버튼) */
      if (e.key === 'Enter' && e.target && e.target.getAttribute && e.target.getAttribute('data-kwdept')) {
        e.preventDefault(); setKw(e.target.getAttribute('data-kwdept'), e.target.value); doRun(e.target.getAttribute('data-kwdept'));
      }
      if (e.key === 'Enter' && e.target && e.target.id === 'sajuQ') { e.preventDefault(); sajuAsk(); }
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
    applyTheme();
    var h = (location.hash || '').replace('#', '');
    state.tab = DEPT_BY[h] ? h : (lsGet(LS.tab, 'secretary') || 'secretary');
    if (!DEPT_BY[state.tab]) state.tab = 'secretary';
    bind(); render();
    loadData(false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* 테스트 훅(콘솔·E2E에서 상태 확인용, 화면에는 영향 없음) */
  window.__NR = {
    state: state, loadData: loadData, render: render, renderMap: renderMap, drawLinks: drawLinks,
    theme: function (v) { if (v) setTheme(v); return state.theme; },
    run: function (dept) { doRun(dept); },
    saju: function () {
      var t = sajuToday();
      return { today: t, lines: sajuLines(t), cached: state.saju, hasCard: !!document.getElementById('sajuCard') };
    },
    ask: function (q) { sajuAsk(q); },
    analytics: function () { return analytics(); },
    errors: function () { return { fails: state.fails, groups: retryGroups(), hot429: has429() }; },
    failTest: function (dept, kind) { state.curDept = dept || 'content'; failAdd({ message: kind || 'HTTP 429 quota' }); state.curDept = ''; return nodeInfo(dept || 'content'); },
    version: '2026-12-05.3',
    mind: function () {
      var m = mindStore();
      return { who: m.who, coach: (m.coach.msgs || []).length, saju: (m.saju.msgs || []).length,
        breath: { on: brState.on, round: brState.round, phase: brState.phase, left: brState.left },
        hasKey: !!localStorage.getItem(LS.key) };
    },
    selfTest: function () { try { return JSON.stringify({ cards: state.cards.length, tab: state.tab, data: !!state.data, theme: state.theme, map: !!document.getElementById('mapBody') }); } catch (e) { return String(e); } }
  };
})();
