/* ============================================================================
 * 🕐 1시간 간격 시장 한줄 요약 (HourlyPulse) — 2026-12-02
 * ----------------------------------------------------------------------------
 *  1초 체커 · 폭스 증시노트 · 관제탑이 **같은 배너**를 쓴다.
 *  · 값: /api/stock-live?mode=hourly_pulse (서버가 KST 정시 슬롯을 골라 문장까지 만든다)
 *        실패하면 같은 배포의 data/hourly_pulse.json (GitHub Actions 가 매시간 커밋) 으로 폴백
 *  · 화면은 계산하지 않는다 — 서버가 준 title·facts·line 만 그린다(세 화면이 같은 문장).
 *  · 60초마다 새로 읽고, 정시(HH:00)가 지나면 슬롯이 바뀌므로 그때 다시 읽는다.
 *  · 없는 값을 0 이나 추측 문장으로 채우지 않는다(서버가 빼고 보내면 그대로 빼고 그린다).
 *
 *  사용: <div id="hourlyPulse" data-hpb="checker|note|dash"></div>
 *        <script src="hourly-pulse.js" defer></script>
 *        HourlyPulse.mount({ mount:'hourlyPulse' })
 * ========================================================================== */
(function () {
  'use strict';

  var LIVE_BASE = 'https://stock-dashboard-live-bice.vercel.app';
  var TTL_MS = 60 * 1000;

  var state = {
    el: null,
    theme: 'note',
    data: null,          /* {pulse, savedAt, source} */
    at: 0,
    pending: null,
    apiBase: '',
  };

  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 같은 도메인(Vercel·로컬)이면 상대경로, 아니면 실측 API 도메인 */
  function detectBase() {
    var host = '';
    try { host = String(location.hostname || ''); } catch (e) { host = ''; }
    var liveHost = LIVE_BASE.replace(/^https?:\/\//, '');
    if (!host || host === liveHost || host === 'localhost' || host === '127.0.0.1') return '';
    return LIVE_BASE;
  }

  function kst() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return {
      date: d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()),
      hhmm: p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()),
      hour: d.getUTCHours(),
      minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    };
  }

  function jsonFetch(url, ms) {
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 9000) : null;
    return fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (timer) clearTimeout(timer);
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      }, function (e) {
        if (timer) clearTimeout(timer);
        throw e;
      });
  }

  /* ------------------------------ 수집 ------------------------------ */
  function loadApi() {
    return jsonFetch(state.apiBase + '/api/stock-live?mode=hourly_pulse', 12000).then(function (j) {
      if (!j || !j.hourlyPulse || !j.hourlyPulse.ok) throw new Error('pulse_empty');
      return { pulse: j.hourlyPulse, savedAt: j.generatedAtKst || '', source: 'api' };
    });
  }

  function loadStatic() {
    return jsonFetch(state.apiBase + '/data/hourly_pulse.json?t=' + Date.now(), 8000).then(function (j) {
      var pulse = (j && j.hourlyPulse) || null;
      if (!pulse || !pulse.ok) throw new Error('pulse_static_empty');
      return { pulse: pulse, savedAt: j.savedAt || j.generatedAtKst || '', source: 'static' };
    });
  }

  function refresh() {
    if (state.pending) return state.pending;
    state.apiBase = state.apiBase || detectBase();
    state.pending = loadApi()
      .catch(function () { return loadStatic(); })
      .then(function (res) {
        state.pending = null;
        state.data = res;
        state.at = Date.now();
        render();
        return res;
      }, function () {
        state.pending = null;
        renderEmpty();
        return null;
      });
    return state.pending;
  }

  /* ------------------------------ 그리기 ------------------------------ */
  function toneColor(t) {
    if (t === 'up') return 'var(--hpb-up)';
    if (t === 'down') return 'var(--hpb-down)';
    return 'var(--hpb-ink)';
  }

  function render() {
    var el = state.el;
    if (!el) return;
    var d = state.data;
    var pulse = d && d.pulse;
    if (!pulse) { renderEmpty(); return; }
    var now = kst();
    var otherDay = pulse.date && pulse.date !== now.date;
    var stale = otherDay || d.source === 'static';

    var facts = (pulse.facts || []).map(function (f) {
      if (!f || !f.value) return '';
      return '<span class="hpb-f">' +
        '<b>' + esc(f.label || '') + '</b>' +
        '<span class="hpb-fv" style="color:' + toneColor(f.tone) + '">' + esc(f.value) + '</span>' +
        (f.sub ? '<em>' + esc(f.sub) + '</em>' : '') +
        '</span>';
    }).join('');

    var dateTag = otherDay ? ' <i class="hpb-day">' + esc(String(pulse.date).slice(5).replace('-', '/')) + ' 기준</i>' : '';
    var tag = stale ? '<span class="hpb-badge hpb-badge-static">저장값</span>'
      : '<span class="hpb-badge hpb-badge-live"><span class="hpb-dot"></span>실시간</span>';

    el.innerHTML =
      '<div class="hpb-in">' +
        '<div class="hpb-head">' +
          '<span class="hpb-title">' + esc(pulse.title || ('🕐 ' + (pulse.slot || '') + ' 시장 한줄 요약')) + dateTag + '</span>' +
          '<span class="hpb-right">' + tag +
            '<span class="hpb-at">' + esc(pulse.updatedAt || now.hhmm) + ' 갱신</span>' +
          '</span>' +
        '</div>' +
        (facts ? '<div class="hpb-facts">' + facts + '</div>' : '') +
        '<div class="hpb-line">' + esc(pulse.line || '') + '</div>' +
        '<div class="hpb-foot">' +
          (pulse.nextSlot ? '다음 요약 ' + esc(pulse.nextSlot) + ' · ' : '') +
          esc(pulse.note || '지수·수급 실측 기준 · 투자 판단과 책임은 본인에게 있습니다') +
        '</div>' +
      '</div>';
    el.hidden = false;
  }

  function renderEmpty() {
    var el = state.el;
    if (!el) return;
    var now = kst();
    var msg = now.minutes < 8 * 60
      ? '08:00 프리마켓부터 1시간 간격으로 올라갑니다'
      : '지금 시간대 실측값을 받지 못했어요 · 잠시 뒤 자동으로 다시 시도합니다';
    el.innerHTML = '<div class="hpb-in hpb-empty"><span class="hpb-title">🕐 시장 한줄 요약</span><span class="hpb-muted">' + esc(msg) + '</span></div>';
    el.hidden = false;
  }

  /* ------------------------------ 스타일 ------------------------------ */
  function injectCss() {
    if (document.getElementById('hpb-style')) return;
    var css = '' +
      '.hpb{--hpb-bg:var(--card,#fff);--hpb-line:var(--line,#e4e9f3);--hpb-ink:var(--ink,#111c36);' +
      '--hpb-sub:var(--sub,#5d6c8b);--hpb-accent:var(--navy,#0f1c3f);--hpb-up:#dc2626;--hpb-down:#2563eb;' +
      '--hpb-chip:var(--card3,#f4f6fb);display:block;margin:10px 0 12px;border:1px solid var(--hpb-line);' +
      'border-radius:14px;background:var(--hpb-bg);box-shadow:0 1px 2px rgba(16,26,51,.04);overflow:hidden}' +
      '.hpb[data-hpb="checker"]{--hpb-bg:#FFFDF7;--hpb-line:#E3DAC8;--hpb-ink:#20180F;--hpb-sub:#6B5E4C;' +
      '--hpb-accent:#781B33;--hpb-up:#B3261E;--hpb-down:#1E3A8A;--hpb-chip:#F2EADB}' +
      '.hpb[data-hpb="dash"]{--hpb-bg:rgba(15,23,42,.72);--hpb-line:#1e3a8a;--hpb-ink:#e2e8f0;--hpb-sub:#94a3b8;' +
      '--hpb-accent:#38bdf8;--hpb-up:#f43f5e;--hpb-down:#38bdf8;--hpb-chip:rgba(30,58,138,.35);' +
      'box-shadow:none;border-radius:10px}' +
      '.hpb .hpb-in{padding:10px 12px 11px}' +
      '.hpb .hpb-head{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap}' +
      '.hpb .hpb-title{font-size:13px;font-weight:900;color:var(--hpb-accent);letter-spacing:-.02em}' +
      '.hpb .hpb-day{font-style:normal;font-size:10.5px;font-weight:800;color:var(--hpb-sub)}' +
      '.hpb .hpb-right{display:flex;align-items:center;gap:5px;margin-left:auto}' +
      '.hpb .hpb-badge{font-size:9.5px;font-weight:900;border-radius:999px;padding:2px 7px;letter-spacing:-.01em}' +
      '.hpb .hpb-badge-live{background:rgba(220,38,38,.10);color:var(--hpb-up);border:1px solid rgba(220,38,38,.28)}' +
      '.hpb .hpb-badge-static{background:var(--hpb-chip);color:var(--hpb-sub);border:1px solid var(--hpb-line)}' +
      '.hpb .hpb-dot{display:inline-block;width:5px;height:5px;border-radius:50%;background:currentColor;margin-right:3px;vertical-align:1px}' +
      '.hpb .hpb-at{font-size:10px;font-weight:700;color:var(--hpb-sub)}' +
      '.hpb .hpb-facts{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:6px}' +
      '.hpb .hpb-f{font-size:11.5px;color:var(--hpb-ink);display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:4px;' +
      'background:var(--hpb-chip);border-radius:7px;padding:3px 7px}' +
      '.hpb .hpb-f b{font-size:9.5px;font-weight:900;color:var(--hpb-sub);letter-spacing:-.01em}' +
      '.hpb .hpb-fv{font-weight:900;font-feature-settings:"tnum"}' +
      '.hpb .hpb-f em{font-style:normal;font-size:9.5px;font-weight:700;color:var(--hpb-sub)}' +
      '.hpb .hpb-line{margin-top:8px;font-size:12.5px;line-height:1.55;font-weight:750;color:var(--hpb-ink);letter-spacing:-.015em}' +
      '.hpb .hpb-foot{margin-top:6px;font-size:9.5px;font-weight:700;color:var(--hpb-sub);line-height:1.45}' +
      '.hpb .hpb-empty{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
      '.hpb .hpb-muted{font-size:11.5px;font-weight:750;color:var(--hpb-sub)}' +
      '@media (max-width:430px){' +
      '.hpb .hpb-in{padding:9px 10px 10px}' +
      '.hpb .hpb-title{font-size:12.5px}' +
      '.hpb .hpb-f{font-size:11px;padding:2px 6px}' +
      '.hpb .hpb-line{font-size:12px;line-height:1.5}' +
      '}';
    var st = document.createElement('style');
    st.id = 'hpb-style';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ------------------------------ 공개 ------------------------------ */
  function mount(opts) {
    var o = opts || {};
    var id = o.mount || 'hourlyPulse';
    var el = $(id);
    if (!el) return null;
    state.el = el;
    state.theme = el.getAttribute('data-hpb') || o.theme || 'note';
    el.className = (el.className ? el.className + ' ' : '') + 'hpb';
    el.setAttribute('data-hpb', state.theme);
    if (o.apiBase !== undefined) state.apiBase = o.apiBase;
    injectCss();
    refresh();

    /* 60초마다 — 정시가 지나 슬롯이 바뀌면 즉시, 그 밖에는 5분에 한 번만 다시 읽는다 */
    var lastSlot = '';
    setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      var now = kst();
      var slotKey = Math.floor(now.minutes / 60) + ':' + now.date;
      var hourChanged = slotKey !== lastSlot;
      lastSlot = slotKey;
      if (hourChanged || Date.now() - state.at > 5 * 60 * 1000) refresh();
    }, TTL_MS);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Date.now() - state.at > TTL_MS) refresh();
    });
    return state;
  }

  window.HourlyPulse = { mount: mount, refresh: refresh, _state: state };
})();
