/* ============================================================================
   📈 유목민 바닥권(224일선 · 10%↑ · 150억 기준봉) 전략 탭 — live-yumokmin.js  (2026-12-11 신설)
   ----------------------------------------------------------------------------
   사용자 요청: "유목민 기법을 관제탑에 추가 — 기법 설명 + 오늘 조건(어제 기준봉 + 오늘 갭상승·
   긴 윗꼬리·전일 종가 위)에 맞는 종목만 실시간으로, 매일 리셋"
   원전: 부자회사원 × 유목민 4편 (work/yt_yumokmin/유목민_4편_기법분석.md)
         · 기준봉 거래대금은 사용자 지정 **150억 이상** (원전 500억 → 300억 → 150억, 2026-12-11 변경)
         · 기준봉(D-1) = **224일선을 당일 새로 돌파**(직전 종가·당일 시가가 224일선 이하 → 당일 종가 위)
                   + **등락률 +10% 이상**
                   + 거래대금 150억 이상. 이미 224일선 위에서 놀던 종목은 후보에서 빼다.
   · 오늘(D) ① 시가 갭상승  ② 윗꼬리 긴 캔들 **또는** 큰 갭상승(+3%↑) 음봉  ③ 전일 종가 위
         · 1차 타점 = 기준봉 다음날 갭상승 + 긴 윗꼬리(또는 큰 갭 +3%↑ 음봉) 캔들의 '종가'
         · 2차 타점 = 분출 뒤 8일선 눌림(거래량 감소 + 음봉) · 손절 −3% · 익절은 즉시

   · 데이터 : data/yumokmin-latest.json (scripts/scan_yumokmin.py · 매일 15:40 재스캔)
              + /api/stock-live?codes=… 20초 → 오늘 ①②③ 조건을 현재가로 다시 계산
   · 리셋   : 기준봉은 '오늘의 직전 거래일'뿐 — 날짜가 다르면 목록을 비우고 그 사실을 표시한다.
              (어제 종목을 오늘 목록에 남기지 않는다)
   · 양식   : 다른 전략 탭과 같은 [원칙 → 설명 카드 → 2분할(좌 차트 / 우 목록) → 원칙·한계]
   ========================================================================== */
(function () {
  'use strict';
  if (window.YumokminTab && window.YumokminTab.version) return;

  var VERSION = '1.0.1';
  var DATA_URL = (function () {
    try { return new URL('data/yumokmin-latest.json', document.baseURI).toString(); }
    catch (e) { return 'data/yumokmin-latest.json'; }
  })();
  var LIVE_URL = '/api/stock-live';
  var LIVE_MS = 20000;
  var LS_FOLD = 'ym.tab.fold.v1';

  /* 기준값 — 데이터 파일(rule)이 있으면 그 값을 우선한다(화면과 스캔이 갈라지지 않게) */
  var RULE = { valueEok: 150, maDays: 224, minPct: 10, tailMinPct: 0.5, gapBigPct: 3 };

  var COL = {
    ma5: '#22c55e', ma20: '#a78bfa', ma224: '#fb923c',
    entry: '#facc15', stop: '#ef4444', gap: '#f43f5e', tail: '#38bdf8', hold: '#4ade80',
    muted: '#94a3b8'
  };

  var S = {
    data: null, on: false, mounted: false,
    sel: null, prices: {}, liveAt: 0, lastLoad: 0,
    msg: '', loading: false, liveBusy: false, timer: null,
    chart: null, chartSeq: 0, chartCode: null,
    fold: { rule: false, fail: false, cand: false }
  };

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function nf(v) { var n = num(v); return n === null ? '—' : Math.round(n).toLocaleString('ko-KR'); }
  function pct(v, d) {
    var n = num(v);
    if (n === null) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(d == null ? 2 : d) + '%';
  }
  function eok(v) {
    var n = num(v);
    if (n === null) return '—';
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(1) + '조';
    return Math.round(n).toLocaleString('ko-KR') + '억';
  }
  function upDown(v) { var n = num(v); return n === null ? '#94a3b8' : (n > 0 ? '#f43f5e' : (n < 0 ? '#38bdf8' : '#94a3b8')); }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(ts) {
    try {
      var d = new Date(ts + 9 * 3600 * 1000);
      return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
    } catch (e) { return ''; }
  }

  /* ---------------------------------------------------------------- 날짜(KST) */
  function kstNowMs() { return Date.now() + 9 * 3600 * 1000; }
  function ymdFromMs(ms) {
    var d = new Date(ms);
    return '' + d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
  }
  function ymdToMs(ymd) {
    return Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
  }
  function weekdayOf(ymd) { return new Date(ymdToMs(ymd)).getUTCDay(); }
  function prevWeekday(ymd) {
    var ms = ymdToMs(ymd);
    for (var i = 0; i < 10; i += 1) {
      ms -= 86400000;
      var wd = new Date(ms).getUTCDay();
      if (wd >= 1 && wd <= 5) return ymdFromMs(ms);
    }
    return '';
  }
  function mdLabel(ymd) {
    if (!ymd || ymd.length < 8) return '';
    var wd = '일월화수목금토'[weekdayOf(ymd)];
    return Number(ymd.slice(4, 6)) + '/' + Number(ymd.slice(6, 8)) + '(' + wd + ')';
  }
  /* 기준봉 = 오늘의 '직전 거래일'. 그래서 매일 저절로 리셋된다. */
  function expected() {
    var today = ymdFromMs(kstNowMs());
    var wd = weekdayOf(today);
    var trading = (wd >= 1 && wd <= 5);
    return { today: today, base: prevWeekday(today), trading: trading };
  }

  /* ---------------------------------------------------------------- CSS */
  function injectCss() {
    if ($('ymTabCss')) return;
    var st = document.createElement('style');
    st.id = 'ymTabCss';
    st.textContent = [
      '#tabYumokmin{padding-top:10px}',
      '#tabYumokmin *{box-sizing:border-box}',
      '#tabYumokmin .ym-rule{background:linear-gradient(135deg,rgba(56,120,60,0.30) 0%,rgba(15,23,42,0.96) 68%);',
      ' border:1px solid rgba(132,204,22,0.45);border-radius:12px;padding:10px 12px;margin-bottom:10px}',
      '#tabYumokmin .ym-rule-h{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:900;color:#ecfccb}',
      '#tabYumokmin .ym-rule-h .tag{font-size:10px;font-weight:800;color:#bef264}',
      '#tabYumokmin .ym-rule-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}',
      '#tabYumokmin .ym-rule-chip{background:#0b1220;border:1px solid #1e293b;border-radius:6px;padding:3px 7px;',
      ' font-size:10.5px;font-weight:800;color:#e2e8f0;white-space:nowrap}',
      '#tabYumokmin .ym-rule-chip b{color:#a3e635}',
      '#tabYumokmin .ym-rule-chip.no b{color:#f87171}',
      '#tabYumokmin .ym-hero{background:linear-gradient(135deg,rgba(63,98,18,0.34) 0%,rgba(15,23,42,0.96) 70%);',
      ' border:1px solid rgba(132,204,22,0.36);border-radius:12px;padding:11px 12px;margin-bottom:10px}',
      '#tabYumokmin .ym-h1{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14.5px;font-weight:900;color:#e0f2fe}',
      '#tabYumokmin .ym-tag{font-size:10px;font-weight:700;color:#bef264}',
      '#tabYumokmin .ym-sub{margin-top:4px;font-size:10.5px;color:#94a3b8;line-height:1.5}',
      '#tabYumokmin .ym-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px}',
      '#tabYumokmin .ym-kpi{background:#0b1220;border:1px solid #1e293b;border-radius:9px;padding:6px 8px;min-width:0}',
      '#tabYumokmin .ym-kpi .l{font-size:9.5px;color:#94a3b8;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabYumokmin .ym-kpi .v{font-size:15px;font-weight:900;color:#e2e8f0;margin-top:1px;white-space:nowrap}',
      '#tabYumokmin .ym-kpi .s{font-size:9px;color:#64748b;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabYumokmin .ym-bar{display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:10.5px;color:#cbd5e1}',
      '#tabYumokmin .ym-btn{background:#1a2a12;border:1px solid rgba(132,204,22,0.5);color:#bef264;border-radius:7px;',
      ' padding:4px 9px;font-size:11px;font-weight:800;cursor:pointer}',
      '#tabYumokmin .ym-btn:active{transform:scale(.97)}',
      '#tabYumokmin .ym-bar .stamp{margin-left:auto;font-size:9.5px;color:#64748b}',
      /* 기법 설명 카드 */
      '#tabYumokmin .ym-explain{display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:8px;margin-bottom:10px}',
      '#tabYumokmin .ym-ex{background:#0b0f17;border:1px solid #1f2b3d;border-radius:10px;padding:9px 10px;min-width:0}',
      '#tabYumokmin .ym-ex-h{display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:900;color:#f1f5f9;margin-bottom:4px}',
      '#tabYumokmin .ym-ex-h .n{font-size:9.5px;font-weight:800;color:#0b0f17;background:#a3e635;border-radius:4px;padding:1px 5px}',
      '#tabYumokmin .ym-ex-b{font-size:10.5px;color:#cbd5e1;line-height:1.6}',
      '#tabYumokmin .ym-ex-b b{color:#f8fafc}',
      '#tabYumokmin .ym-ex-b .k{color:#fde68a;font-weight:800}',
      '#tabYumokmin .ym-ex-b .r{color:#fda4af;font-weight:800}',
      /* 2단 그리드 — 다른 전략 탭과 같은 규격 */
      '#tabYumokmin .dashboard-grid{display:flex;flex-direction:column;gap:12px}',
      '#tabYumokmin .dashboard-grid>.stocks-section{order:1}',
      '#tabYumokmin .dashboard-grid>.chart-section{order:2}',
      '@media (min-width:1000px){#tabYumokmin .dashboard-grid{display:grid;grid-template-columns:1.35fr 1fr;align-items:start}',
      ' #tabYumokmin .dashboard-grid>.stocks-section{order:2}#tabYumokmin .dashboard-grid>.chart-section{order:1}}',
      '#tabYumokmin .chart-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;display:flex;flex-direction:column;min-width:0}',
      '#tabYumokmin .stocks-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;min-width:0}',
      '#tabYumokmin .chart-header{display:flex;justify-content:space-between;align-items:flex-start;gap:6px;flex-wrap:wrap;margin-bottom:7px}',
      '#tabYumokmin .stock-info-main{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;min-width:0}',
      '#tabYumokmin .stock-name-large{font-size:18px;font-weight:900;color:#fff}',
      '#tabYumokmin .stock-code{font-size:11px;color:#94a3b8;font-weight:700}',
      '#tabYumokmin .stock-price-box{font-size:15px;font-weight:900}',
      '#tabYumokmin .ym-badge{font-size:10px;padding:2px 6px;border-radius:4px;font-weight:800;white-space:nowrap}',
      '#tabYumokmin .ym-badge.ok{background:rgba(132,204,22,0.16);color:#bef264;border:1px solid rgba(132,204,22,0.45)}',
      '#tabYumokmin .ym-badge.wait{background:rgba(148,163,184,0.14);color:#cbd5e1;border:1px solid rgba(148,163,184,0.4)}',
      '#tabYumokmin .ym-badge.no{background:rgba(244,63,94,0.13);color:#fda4af;border:1px solid rgba(244,63,94,0.4)}',
      '#tabYumokmin .ym-status-bar{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}',
      '#tabYumokmin .status-chip{background:#0b0f17;border:1px solid #1a2336;border-radius:6px;padding:3px 7px;font-size:10.5px;color:#94a3b8;font-weight:700;white-space:nowrap}',
      '#tabYumokmin .status-chip span:last-child{font-weight:800;color:#f1f5f9}',
      '#tabYumokmin .su-sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;margin:2px 0 4px}',
      '#tabYumokmin .su-sec-t{font-size:12px;font-weight:900;color:#e2e8f0}',
      '#tabYumokmin .su-sec-s{font-size:10px;color:#94a3b8}',
      '#tabYumokmin .su-chart-legend{display:flex;flex-wrap:wrap;gap:7px;font-size:9.5px;font-weight:700;margin-bottom:6px}',
      '#tabYumokmin .su-chart-legend .dash{display:inline-block;width:11px;height:0;border-top:2px dashed currentColor;vertical-align:middle;margin-right:3px}',
      '#tabYumokmin .ym-chart-host{width:100%;min-height:300px}',
      '#tabYumokmin .section-title{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:900;color:#e2e8f0;margin-bottom:7px}',
      '#tabYumokmin .ym-note{font-size:10.5px;color:#94a3b8;line-height:1.55;margin-bottom:8px}',
      '#tabYumokmin .stock-list-grid{display:grid;grid-template-columns:1fr;gap:8px}',
      '@media (min-width:560px){#tabYumokmin .stock-list-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
      '#tabYumokmin .stock-card{background:#0b0f17;border:1px solid #1a2336;border-radius:10px;padding:9px 10px;cursor:pointer;position:relative;transition:background .2s,border-color .2s}',
      '#tabYumokmin .stock-card:hover{border-color:#84cc16;background:#131a29}',
      '#tabYumokmin .stock-card.active{border-color:#84cc16;background:#162033;box-shadow:0 0 0 1px #84cc16}',
      '#tabYumokmin .card-top{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;flex-wrap:wrap}',
      '#tabYumokmin .card-name{font-weight:900;font-size:13.5px;color:#fff;display:flex;align-items:center;gap:5px;min-width:0}',
      '#tabYumokmin .card-name .cd{font-size:10px;color:#64748b;font-weight:700}',
      '#tabYumokmin .card-price-row{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:5px;flex-wrap:wrap}',
      '#tabYumokmin .card-price{font-size:14px;font-weight:900;color:#f1f5f9}',
      '#tabYumokmin .card-chg{font-size:11.5px;font-weight:800;margin-left:4px}',
      '#tabYumokmin .card-val{font-size:10.5px;color:#94a3b8;font-weight:700}',
      '#tabYumokmin .card-tags{display:flex;flex-wrap:wrap;gap:3px;margin-bottom:4px}',
      '#tabYumokmin .c-tag{font-size:9px;font-weight:800;border-radius:4px;padding:1px 5px;border:1px solid #334155;color:#cbd5e1;background:rgba(148,163,184,0.1)}',
      '#tabYumokmin .c-tag.on{border-color:rgba(132,204,22,0.45);color:#bef264;background:rgba(132,204,22,0.12)}',
      '#tabYumokmin .c-tag.off{border-color:rgba(244,63,94,0.4);color:#fda4af;background:rgba(244,63,94,0.1)}',
      '#tabYumokmin .card-metrics{display:grid;grid-template-columns:1fr 1fr;gap:3px 6px;font-size:10.5px;padding-top:5px;border-top:1px dashed #1a2336}',
      '#tabYumokmin .metric-row{display:flex;justify-content:space-between;gap:4px;min-width:0}',
      '#tabYumokmin .metric-lbl{color:#94a3b8;white-space:nowrap}',
      '#tabYumokmin .metric-val{font-weight:800;color:#e2e8f0;white-space:nowrap}',
      '#tabYumokmin .card-guide{margin-top:5px;font-size:10px;line-height:1.5;color:#cbd5e1;background:rgba(132,204,22,0.06);border:1px dashed rgba(132,204,22,0.25);border-radius:6px;padding:4px 6px}',
      '#tabYumokmin .card-guide b{color:#e2e8f0}',
      '#tabYumokmin .ym-empty{background:rgba(30,41,59,0.6);border:1px dashed #475569;border-radius:10px;padding:13px 12px;font-size:11.5px;color:#cbd5e1;line-height:1.7}',
      '#tabYumokmin .ym-empty b{color:#fde68a}',
      '#tabYumokmin .principles-box{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:11px 12px;margin-top:12px}',
      '#tabYumokmin .ym-fold-h{display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;font-size:12px;font-weight:900;color:#bef264;padding:2px 0}',
      '#tabYumokmin .ym-fold-h .hint{font-size:9.5px;color:#64748b;font-weight:700}',
      '#tabYumokmin .ym-fold-b{margin-top:8px}',
      '#tabYumokmin .ym-fold-b[hidden]{display:none}',
      '#tabYumokmin .principles-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:7px}',
      '#tabYumokmin .principle-item{background:#0b0f17;border:1px solid #1a2336;border-radius:8px;padding:7px 9px}',
      '#tabYumokmin .principle-tag{font-size:11px;font-weight:900;color:#bef264;margin-bottom:3px}',
      '#tabYumokmin .principle-desc{font-size:10.5px;color:#cbd5e1;line-height:1.55}',
      '#tabYumokmin .highlight{color:#f8fafc;font-weight:800}',
      '#tabYumokmin .ym-table{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:6px}',
      '#tabYumokmin .ym-table th,#tabYumokmin .ym-table td{border-bottom:1px dashed rgba(148,163,184,0.2);padding:4px 5px;text-align:left;color:#cbd5e1}',
      '#tabYumokmin .ym-table th{color:#94a3b8;font-weight:800;white-space:nowrap}',
      '@media (max-width:430px){#tabYumokmin .ym-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ---------------------------------------------------------------- 기준값 */
  function rule() {
    var r = (S.data && S.data.rule) || {};
    return {
      valueEok: num(r.valueEok) || RULE.valueEok,
      maDays: num(r.maDays) || RULE.maDays,
      minPct: num(r.minPct) != null ? num(r.minPct) : RULE.minPct,
      tailMinPct: num(r.tailMinPct) != null ? num(r.tailMinPct) : RULE.tailMinPct,
      gapBigPct: num(r.gapBigPct) != null ? num(r.gapBigPct) : RULE.gapBigPct
    };
  }

  /* ---------------------------------------------------------------- 데이터 */
  function fetchData() {
    if (!window.fetch) return Promise.resolve(null);
    S.loading = true;
    return fetch(DATA_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        S.loading = false;
        if (!j || !Array.isArray(j.bases)) {
          S.msg = '유목민 스캔 데이터를 받지 못했습니다 — 잠시 뒤 새로고침해 주세요.';
          return null;
        }
        S.data = j;
        S.lastLoad = Date.now();
        S.msg = '';
        pollPrices(true);
        return j;
      })
      .catch(function () {
        S.loading = false;
        S.msg = '유목민 스캔 데이터를 받지 못했습니다(네트워크). 이전 값을 유지합니다.';
        return null;
      });
  }

  function candidates() {
    if (!S.data) return [];
    var e = expected();
    var rows = (S.data.bases || []).filter(function (b) { return b && b.date === e.base; });
    return rows;
  }

  function pollPrices(force) {
    var list = candidates();
    if (!list.length) { renderLiveParts(); return Promise.resolve(null); }
    if (S.liveBusy) return Promise.resolve(null);
    S.liveBusy = true;
    /* /api/stock-live 는 한 번에 40종목까지 — 기준봉 후보가 그보다 많으면 40개씩 나눠 순서대로 부른다 */
    var codes = list.slice(0, 120).map(function (b) { return b.code; });
    var groups = [];
    for (var i = 0; i < codes.length; i += 40) groups.push(codes.slice(i, i + 40));
    var seq = Promise.resolve();
    var got = 0;
    groups.forEach(function (g) {
      seq = seq.then(function () {
        var url = LIVE_URL + '?codes=' + encodeURIComponent(g.join(',')) + (force ? '&fresh=1' : '');
        return fetch(url, { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) {
            if (!j || !j.ok || !Array.isArray(j.stocks)) return null;
            j.stocks.forEach(function (s) { if (s && s.code) { S.prices[s.code] = s; got += 1; } });
            return j;
          })
          .catch(function () { return null; });
      });
    });
    return seq.then(function () {
      S.liveBusy = false;
      if (got) { S.liveAt = Date.now(); renderLiveParts(); }
      return null;
    });
  }

  /* 오늘 캔들 판정 — 스캔(Python)과 같은 식. 기준봉 종가는 스캔 값을 그대로 쓴다. */
  function judge(prevClose, open, high, close) {
    var r = rule();
    var prev = num(prevClose), o = num(open), h = num(high), c = num(close);
    if (!prev || !o || !h || !c) return null;
    var upper = h - Math.max(o, c);
    var body = Math.abs(c - o);
    var gapPct = (o / prev - 1) * 100;
    var tailOk = (upper >= body) && (upper >= c * r.tailMinPct / 100);
    /* ② 는 '긴 윗꼬리' 또는 '큰 갭상승(+3%↑) + 음봉' 둘 다 허용 — 파이썬 스캔과 같은 식 */
    var gapNegOk = (gapPct >= r.gapBigPct) && (c < o);
    var c1 = o > prev;
    var c2 = tailOk || gapNegOk;
    var c3 = c > prev;
    return {
      open: o, high: h, close: c,
      gapPct: Math.round(gapPct * 100) / 100,
      upperPct: Math.round(upper / c * 10000) / 100,
      bodyPct: Math.round(body / c * 10000) / 100,
      holdPct: Math.round((c / prev - 1) * 10000) / 100,
      tailOk: tailOk, gapNegOk: gapNegOk,
      c1: c1, c2: c2, c3: c3, pass: (c1 && c2 && c3)
    };
  }

  function scanJudge(code) {
    var t = (S.data || {}).todayDate;
    if (!t || !S.data || !Array.isArray(S.data.judged)) return null;
    var e = expected();
    if (t !== e.today) return null;
    for (var i = 0; i < S.data.judged.length; i += 1) {
      if (S.data.judged[i].code === code) return S.data.judged[i].day || null;
    }
    return null;
  }

  /* 기준봉 후보 → 오늘 판정을 붙인 행 */
  function rows() {
    var e = expected();
    var out = [];
    candidates().forEach(function (b) {
      var q = S.prices[b.code];
      var ev = null, src = null;
      if (e.trading && q && isNum(q.open) && q.open > 0 && isNum(q.price) && q.price > 0) {
        ev = judge(b.close, q.open, (isNum(q.high) && q.high > 0 ? q.high : q.price), q.price);
        src = 'live';
      } else if (e.trading) {
        var sj = scanJudge(b.code);
        if (sj) { ev = sj; src = 'scan'; }
      }
      var price = (q && isNum(q.price) && q.price > 0) ? q.price : b.close;
      var pctv = (q && isNum(q.changePct)) ? q.changePct : b.pct;
      var d224 = (isNum(price) && isNum(b.ma224) && b.ma224 > 0) ? (price / b.ma224 - 1) * 100 : b.distMa224;
      out.push({
        code: b.code, name: b.name, market: b.market,
        baseDate: b.date, close: b.close, valueEok: b.valueEok,
        ma224: b.ma224, distMa224: d224, ma5: b.ma5, ma20: b.ma20,
        breakType: b.breakType, breakDays: b.breakDays, basePct: b.pct,
        price: price, changePct: pctv,
        ev: ev, src: src,
        state: !ev ? 'wait' : (ev.pass ? 'pass' : 'fail'),
        entry: b.close, stop3: b.stop3 || Math.round(b.close * 0.97)
      });
    });
    return out;
  }

  function byCode(code) {
    var list = rows();
    for (var i = 0; i < list.length; i += 1) if (list[i].code === code) return list[i];
    return null;
  }

  function counts() {
    var list = rows();
    var c = { base: list.length, pass: 0, c1: 0, c2: 0, c3: 0, wait: 0, live: 0 };
    list.forEach(function (r) {
      if (!r.ev) { c.wait += 1; return; }
      if (r.src === 'live') c.live += 1;
      if (r.ev.c1) c.c1 += 1;
      if (r.ev.c2) c.c2 += 1;
      if (r.ev.c3) c.c3 += 1;
      if (r.ev.pass) c.pass += 1;
    });
    return c;
  }

  /* ---------------------------------------------------------------- HTML */
  function ruleChips() {
    var r = rule();
    return [
      '<span class="ym-rule-chip">📈 기준봉 = <b>' + r.maDays + '일선 당일 돌파</b></span>',
      '<span class="ym-rule-chip">💰 기준봉 <b>' + r.valueEok + '억↑</b> 거래대금</span>',
      '<span class="ym-rule-chip">🚀 기준봉 <b>등락률 +' + r.minPct + '%↑</b></span>',
      '<span class="ym-rule-chip no">🚫 이미 ' + r.maDays + '선 위에서 놀던 종목 제외</span>',
      '<span class="ym-rule-chip">① <b>시가 갭상승</b></span>',
      '<span class="ym-rule-chip">② <b>긴 윗꼬리</b> 또는 <b>큰 갭(' + r.gapBigPct + '%↑) 음봉</b></span>',
      '<span class="ym-rule-chip">③ <b>전일 종가 위</b> 마감</span>',
      '<span class="ym-rule-chip">🎯 매수 = <b>그 캔들 종가</b></span>',
      '<span class="ym-rule-chip no">✂️ <b>−3%</b> 기계적 손절</span>',
      '<span class="ym-rule-chip">💸 수익 줄 때 <b>즉시 익절</b></span>',
      '<span class="ym-rule-chip">🧩 차트 <b>5%</b> · 재료·시황 <b>95%</b></span>'
    ].join('');
  }

  function explainCards() {
    return [
      '<div class="ym-ex">',
      '  <div class="ym-ex-h"><span class="n">1차</span><span>기준봉 다음날 — 갭상승 + 긴 윗꼬리(또는 큰 갭 음봉)</span></div>',
      '  <div class="ym-ex-b">바닥권에서 <b>' + rule().maDays + '일선을 당일 새로 돌파</b>하면서 <b>+' + rule().minPct + '% 이상 급등</b>하고 <b>' + rule().valueEok + '억</b> 거래대금이 터진 종목이 기준봉입니다. ',
      '  이미 ' + rule().maDays + '일선 위에서 놀던 종목은 <span class="r">기준봉이 아닙니다</span>(새로 올라탄 자리만). ',
      '  그 다음날 <span class="k">시가가 갭상승</span>하고 <span class="k">윗꼬리가 긴 캔들</span>(양봉·음봉 무관) ',
      '  또는 <span class="k">갭이 +' + rule().gapBigPct + '% 이상 크게 뜬 음봉</span>이 나오면 ',
      '  <b>그 캔들의 종가</b>가 매수 타점입니다. 갭이 크면 클수록, 윗꼬리가 길수록 좋고 ',
      '  종가가 <b>전일 기준봉 종가 위</b>에 있어야 합니다.</div>',
      '</div>',
      '<div class="ym-ex">',
      '  <div class="ym-ex-h"><span class="n">2차</span><span>8일선 눌림 — 두 번째 타점</span></div>',
      '  <div class="ym-ex-b">1차에서 <b>수익 실현하고 빠져나온 뒤</b> 노리는 자리. 시세 분출 뒤 대부분 <span class="k">엔벨로프 상단</span>을 터치하고, ',
      '  그 뒤 적정 눌림은 <span class="k">8일선</span>인 경우가 많습니다. 조건은 <b>거래량이 줄어든 음봉</b> · ',
      '  <b>5·10일선 밀집</b>에서 3~4일 지지. <span class="r">20일선까지 밀리면 조정 과대</span>로 봅니다. ',
      '  손절선은 그 눌림의 저점에 긋기 좋습니다.</div>',
      '</div>',
      '<div class="ym-ex">',
      '  <div class="ym-ex-h"><span class="n">매도</span><span>수익 줄 때 튀어라 · 손실도 즉시</span></div>',
      '  <div class="ym-ex-b">목표가를 기다리지 않습니다. <b>장대 양봉 +20%도 다음날 손실로 전환</b>될 수 있습니다(급등주 = 급락주). ',
      '  다음날 시가에 수익이 나면 <b>익절</b>, 목표 미달로 하락하면 <span class="r">−3% 초과는 기계적 손절</span>. ',
      '  장중 <b>+5%</b>면 분할 익절. 손절했어도 <b>재료가 살아 있고 지지가 확인되면 재진입</b>합니다. 분할매수(3분할)가 이 기법에 맞습니다.</div>',
      '</div>',
      '<div class="ym-ex">',
      '  <div class="ym-ex-h"><span class="n">4대</span><span>재료 · 차트 · 거래량 · 시황</span></div>',
      '  <div class="ym-ex-b">차트는 판단의 <b>5%</b>, 나머지 <b>95%는 재료와 시황</b>입니다. 시황이 좋다 = ',
      '  <span class="k">주도주가 생겨 테마가 형성</span>됐다(재료로 관련주가 다 같이 오른다). 이 화면은 그중 ',
      '  <b>차트·거래대금 조건만</b> 자동으로 걸러 줍니다 — 재료·시황은 직접 확인해야 합니다.</div>',
      '</div>'
    ].join('');
  }

  function shellHtml() {
    var r = rule();
    return [
      '<div class="ym-rule">',
      '  <div class="ym-rule-h"><span>📈 유목민 원칙 — 바닥권 당일 돌파 다음날 사고, 수익 줄 때 튄다</span>',
      '    <span class="tag">부자회사원 × 유목민 4편 · 기준봉 거래대금·등락률은 사용자 지정 ' + r.valueEok + '억 · +' + r.minPct + '%</span></div>',
      '  <div class="ym-rule-chips">' + ruleChips() + '</div>',
      '</div>',
      '<div class="ym-hero">',
      '  <div class="ym-h1"><span>📈 유목민 바닥권 — ' + r.maDays + '일선 · +' + r.minPct + '% · ' + r.valueEok + '억 기준봉</span>',
      '    <span class="ym-tag">기준봉 = ' + r.maDays + '일선 당일 돌파 + 등락률 +' + r.minPct + '%↑ + ' + r.valueEok + '억 · 오늘 ①갭상승 ②긴 윗꼬리/큰 갭 음봉 ③전일 종가 위</span></div>',
      '  <div class="ym-sub" id="ymBasisLine">기준봉 데이터를 불러오는 중입니다…</div>',
      '  <div class="ym-kpis">',
      '    <div class="ym-kpi"><div class="l">기준봉 후보</div><div class="v" id="ymKpiBase">—</div><div class="s" id="ymKpiBaseS">' + r.valueEok + '억↑ · +' + r.minPct + '%↑ · ' + r.maDays + '선 당일 돌파</div></div>',
      '    <div class="ym-kpi"><div class="l">오늘 3조건 통과</div><div class="v" id="ymKpiPass" style="color:#a3e635">—</div><div class="s">오늘 목록</div></div>',
      '    <div class="ym-kpi"><div class="l">① 갭상승</div><div class="v" id="ymKpiC1" style="color:#fb7185">—</div><div class="s">시가 &gt; 기준봉 종가</div></div>',
      '    <div class="ym-kpi"><div class="l">② 윗꼬리/갭음봉</div><div class="v" id="ymKpiC2" style="color:#7dd3fc">—</div><div class="s">윗꼬리 ≥ 몸통·' + rule().tailMinPct + '% or 갭 ' + rule().gapBigPct + '%↑ 음봉</div></div>',
      '  </div>',
      '  <div class="ym-bar"><span id="ymLiveStat">⚡ 실시간 연결 대기</span>',
      '    <button type="button" class="ym-btn" id="ymRefreshBtn">🔄 새로고침</button>',
      '    <span class="stamp" id="ymStamp">—</span></div>',
      '</div>',
      '<div class="ym-explain">' + explainCards() + '</div>',
      '<div class="dashboard-grid">',
      '  <div class="chart-section">',
      '    <div class="chart-header"><div class="stock-info-main">',
      '      <span class="stock-name-large" id="ymSelName">—</span><span class="stock-code" id="ymSelCode">—</span>',
      '      <span class="stock-price-box" id="ymSelPrice">—</span></div>',
      '      <div id="ymSelBadge"></div></div>',
      '    <div class="ym-status-bar" id="ymStatusBar"></div>',
      '    <div class="su-sec-h"><span class="su-sec-t">📈 선택 종목 실전 차트</span>',
      '      <span class="su-sec-s">카드를 누르면 이 차트가 그 종목으로 바뀝니다</span></div>',
      '    <div class="su-chart-legend">',
      '      <span class="it" style="color:' + COL.ma5 + '">■ 5일선</span>',
      '      <span class="it" style="color:' + COL.ma20 + '">■ 20일선</span>',
      '      <span class="it" style="color:' + COL.ma224 + '">■ ' + rule().maDays + '일선(바닥권)</span>',
      '      <span class="it" style="color:' + COL.entry + '"><span class="dash"></span>매수 타점(기준봉 종가)</span>',
      '      <span class="it" style="color:' + COL.stop + '"><span class="dash"></span>손절 −3%</span>',
      '    </div>',
      '    <div class="chart-wrapper ym-chart-host" id="ymChartHost"></div>',
      '    <div id="ymChartMsg" style="font-size:10px;color:#94a3b8;line-height:1.5;margin-top:4px">종목을 선택하면 일봉을 받아 차트를 그립니다.</div>',
      '  </div>',
      '  <div class="stocks-section">',
      '    <div class="section-title"><span>📋 오늘 조건 충족 종목</span><span id="ymListCount" style="font-size:11px;color:#bef264">—</span></div>',
      '    <div class="ym-note" id="ymListNote"></div>',
      '    <div class="ym-empty" id="ymEmpty" hidden></div>',
      '    <div class="stock-list-grid" id="ymListGrid"></div>',
      '  </div>',
      '</div>',
      '<div class="principles-box">',
      '  <div class="ym-fold-h" data-ymfold="fail"><span id="ymFailTitle">🔍 오늘 조건 미달 후보 (왜 떨어졌는지)</span><span class="hint">눌러서 펼치기</span></div>',
      '  <div class="ym-fold-b" id="ymFailBody" hidden><div class="stock-list-grid" id="ymFailGrid"></div></div>',
      '</div>',
      '<div class="principles-box">',
      '  <div class="ym-fold-h" data-ymfold="cand"><span id="ymCandTitle">📚 기준봉 후보 전체 (오늘 판정 무관)</span><span class="hint">눌러서 펼치기</span></div>',
      '  <div class="ym-fold-b" id="ymCandBody" hidden><table class="ym-table" id="ymCandTable"></table></div>',
      '</div>',
      '<div class="principles-box">',
      '  <div class="ym-fold-h" data-ymfold="rule"><span>📋 이 화면의 기준 · 계산식 · 한계 (정직하게)</span><span class="hint">눌러서 펼치기</span></div>',
      '  <div class="ym-fold-b" id="ymRuleBody" hidden>',
      '    <div class="principles-grid">',
      '      <div class="principle-item"><div class="principle-tag">① 기준봉 (어제)</div><div class="principle-desc">' + rule().valueEok + '억 이상 거래대금(<span class="highlight">종가 × 거래량</span>) &amp; <span class="highlight">등락률 +' + rule().minPct + '% 이상</span> &amp; <span class="highlight">' + rule().maDays + '일선을 당일 새로 돌파</span>. 즉 <b>직전 종가(또는 당일 시가)가 ' + rule().maDays + '일선 이하 → 당일 종가 ' + rule().maDays + '일선 위</b>인 종목만. 이미 ' + rule().maDays + '일선 위에서 놀던 종목(5일 내 돌파·' + rule().maDays + '일선 위)은 <span class="r">기준봉 후보에서 제외</span>합니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">② 오늘 ①갭상승</div><div class="principle-desc"><span class="highlight">시가 &gt; 기준봉 종가</span> (갭 크면 클수록 좋음).</div></div>',
      '      <div class="principle-item"><div class="principle-tag">③ 오늘 ②윗꼬리 또는 갭음봉</div><div class="principle-desc"><span class="highlight">윗꼬리 ≥ 몸통</span> 이고 <span class="highlight">윗꼬리 ≥ 종가의 ' + rule().tailMinPct + '%</span> <b>또는</b> <span class="highlight">시가 갭 ≥ +' + rule().gapBigPct + '% 이고 음봉(종가 &lt; 시가)</span>. 윗꼬리 = 고가 − max(시가, 종가), 몸통 = |종가 − 시가|. 양봉·음봉 무관한 것은 윗꼬리 쪽이며, 음봉은 <b>갭이 클 때만</b> 인정합니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">④ 오늘 ③전일 종가 위</div><div class="principle-desc"><span class="highlight">현재가(종가) &gt; 기준봉 종가</span> — 갭 후에도 전일 종가를 지킨 종목만.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">⑤ 리셋</div><div class="principle-desc">기준봉은 <span class="highlight">오늘의 직전 거래일</span> 하나뿐입니다. 날짜가 바뀌면 어제 종목은 목록에서 사라지고, 새 기준봉으로 다시 계산합니다. 조건 충족이 없으면 <b>없다고 표시</b>합니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">⑥ 제외</div><div class="principle-desc">ETF·ETN·스팩·리츠·우선주, 그리고 224일선을 계산할 수 없는 종목(' + rule().maDays + '봉 미만). <span class="highlight">투자경고·관리종목은 빼지 않습니다</span>(원전에 없는 제외라 임의로 넣지 않음).</div></div>',
      '    </div>',
      '    <div style="font-size:10px;color:#94a3b8;line-height:1.65;margin-top:8px">',
      '      <b style="color:#fbbf24">한계(정직하게)</b>: 기준봉·224일선은 <b>직전 확정 일봉</b>으로 계산하고(스캔 scripts/scan_yumokmin.py), ',
      '      오늘 ①②③만 <b>20초 실시간 현재가</b>로 다시 계산합니다. 장전(09:00 이전)에는 시가가 없어 <b>“시가 대기”</b>로 표시합니다. ',
      '      휴장일에는 오늘 캔들이 없으므로 목록을 비웁니다. 거래대금은 <b>종가×거래량</b> 근사값이라 KRX 확정 대금과 소수점 차이가 있을 수 있습니다. ',
      '      이 화면은 <b>차트·거래대금 조건만</b> 거릅니다 — 재료·시황(95%)은 직접 확인해야 하고, 원전도 “기법은 100%가 아니다”라고 말합니다. ',
      '      매수·손절 판단의 최종 책임은 본인에게 있습니다.',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('\n');
  }

  function ensureShell() {
    var root = $('tabYumokmin');
    if (!root) return false;
    injectCss();
    if (!S.mounted || !$('ymListGrid')) {
      root.innerHTML = shellHtml();
      S.mounted = true;
      bindEvents(root);
      applyFold();
    }
    return true;
  }

  function applyFold() {
    [['fail', 'ymFailBody'], ['cand', 'ymCandBody'], ['rule', 'ymRuleBody']].forEach(function (p) {
      var b = $(p[1]);
      if (b) b.hidden = !S.fold[p[0]];
    });
  }

  function bindEvents(root) {
    var btn = $('ymRefreshBtn');
    if (btn) btn.addEventListener('click', function () { refresh(true); });
    root.addEventListener('click', function (e) {
      var fh = e.target.closest('[data-ymfold]');
      if (fh) {
        var k = fh.getAttribute('data-ymfold');
        S.fold[k] = !S.fold[k];
        lsSet(LS_FOLD, JSON.stringify(S.fold));
        applyFold();
        return;
      }
      var card = e.target.closest('.stock-card[data-code]');
      if (!card) return;
      if (e.target.closest('button, a, input')) return;
      select(card.getAttribute('data-code'));
    });
  }

  /* ---------------------------------------------------------------- 렌더 */
  function renderAll() {
    renderHead();
    renderStatus();
    renderSelHead();
    renderList();
    renderFails();
    renderCands();
    renderChart();
  }

  function renderLiveParts() {
    renderHead();
    renderStatus();
    renderSelHead();
    renderList();
    renderFails();
  }

  function renderHead() {
    var line = $('ymBasisLine');
    var e = expected();
    var d = S.data;
    var r = rule();
    if (line) {
      if (!d) {
        line.textContent = S.msg || '기준봉 데이터를 불러오는 중입니다…';
      } else {
        var bd = d.baseDates || [];
        var has = bd.some(function (x) { return x.date === e.base; });
        var txt = '기준봉 <b>' + mdLabel(e.base) + '</b> 종가 확정 · 오늘 <b>' + (e.trading ? mdLabel(e.today) : '휴장일') + '</b> — ' +
          r.valueEok + '억↑ + 등락률 +' + r.minPct + '%↑ + ' + r.maDays + '일선 당일 돌파 후보 중 오늘 ①②③을 실시간으로 판정합니다.';
        if (!has) {
          txt = '⚠️ 스캔 데이터에 <b>' + mdLabel(e.base) + '</b> 기준봉이 없습니다 (스캔: ' + ((d.baseDates || []).map(function (x) { return mdLabel(x.date); }).join(' · ') || '—') + '). ' +
            '재스캔(평일 15:40) 전이거나 휴장일입니다 — 옛 종목을 오늘 목록으로 쓰지 않습니다.';
        }
        line.innerHTML = txt + ' <span style="color:#64748b">스캔 ' + esc(d.generatedAt || '') + ' · 전 종목 ' + nf(d.scanned) + '개 중 대금 ' + r.valueEok + '억↑ ' + nf((d.counts || {}).valueEok) + '개</span>';
      }
    }
    var c = counts();
    var e2 = $('ymKpiBase'); if (e2) e2.textContent = S.data ? nf(c.base) : '—';
    var e3 = $('ymKpiBaseS');
    if (e3) e3.textContent = e.trading ? (r.valueEok + '억↑ · +' + r.minPct + '%↑ · ' + mdLabel(e.base) + ' 기준') : '휴장일';
    var e4 = $('ymKpiPass'); if (e4) e4.textContent = S.data ? nf(c.pass) : '—';
    var e5 = $('ymKpiC1'); if (e5) e5.textContent = S.data ? nf(c.c1) : '—';
    var e6 = $('ymKpiC2'); if (e6) e6.textContent = S.data ? nf(c.c2) : '—';
  }

  function renderStatus() {
    var bar = $('ymStatusBar');
    var st = $('ymLiveStat');
    var stamp = $('ymStamp');
    var e = expected();
    if (st) {
      if (!S.data) st.textContent = '⏳ 기준봉 데이터 대기';
      else if (!e.trading) st.textContent = '🌙 휴장일 — 다음 거래일 시가부터 판정';
      else if (S.liveAt) st.textContent = '⚡ 실시간 ' + hhmm(S.liveAt) + ' 기준 · 20초마다 갱신';
      else if (counts().base > 0 && counts().wait === counts().base) st.textContent = '🕘 시가 대기 — 개장 후 자동 계산';
      else st.textContent = '⚡ 실시간 연결 대기';
    }
    if (stamp) stamp.textContent = S.lastLoad ? ('스캔 ' + hhmm(S.lastLoad) + ' 로드') : '—';
    if (!bar) return;
    var c = counts();
    bar.innerHTML = [
      '<span class="status-chip">기준봉 <span>' + nf(c.base) + '</span></span>',
      '<span class="status-chip">① 갭상승 <span style="color:#fb7185">' + nf(c.c1) + '</span></span>',
      '<span class="status-chip">② 윗꼬리/갭음봉 <span style="color:#7dd3fc">' + nf(c.c2) + '</span></span>',
      '<span class="status-chip">③ 기준봉 종가 위 <span style="color:#4ade80">' + nf(c.c3) + '</span></span>',
      '<span class="status-chip">통과 <span style="color:#a3e635">' + nf(c.pass) + '</span></span>',
      c.wait ? '<span class="status-chip">대기 <span>' + nf(c.wait) + '</span></span>' : '',
      c.live ? '<span class="status-chip">실시간 <span>' + nf(c.live) + '</span></span>' : ''
    ].join('');
  }

  function stateBadge(r) {
    if (r.state === 'pass') return '<span class="ym-badge ok">✓ 3조건 충족</span>';
    if (r.state === 'wait') return '<span class="ym-badge wait">⏸ ' + (r.src === 'scan' ? '스캔 판정' : '시가 대기') + '</span>';
    return '<span class="ym-badge no">✕ 조건 미달</span>';
  }

  function condTags(r, forceShow) {
    var ev = r.ev;
    if (!ev) {
      return '<span class="c-tag">① 시가 대기</span><span class="c-tag">② 대기</span><span class="c-tag">③ 대기</span>';
    }
    function t(on, label, title) {
      return '<span class="c-tag ' + (on ? 'on' : 'off') + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + (on ? '✓ ' : '✕ ') + label + '</span>';
    }
    var c2label = ev.tailOk ? ('② 윗꼬리 ' + pct(ev.upperPct, 1))
      : (ev.gapNegOk ? ('② 큰 갭 음봉 ' + pct(ev.gapPct, 1)) : ('② 윗꼬리 ' + pct(ev.upperPct, 1)));
    var out = [
      t(ev.c1, '① 갭 ' + pct(ev.gapPct), '시가 ' + nf(ev.open) + '원 — 기준봉 종가 ' + nf(r.close) + '원 대비'),
      t(ev.c2, c2label,
        '고가 ' + nf(ev.high) + '원 · 몸통 ' + pct(ev.bodyPct, 1) + ' — 윗꼬리 ≥ 몸통 이고 ≥ 종가의 ' + rule().tailMinPct +
        '%  또는  시가 갭 ≥ +' + rule().gapBigPct + '% 이고 음봉(종가 < 시가)'),
      t(ev.c3, '③ 기준봉 종가 위 ' + pct(ev.holdPct), '현재가 ' + nf(ev.close) + '원 vs 기준봉(' + mdLabel(r.baseDate) + ') 종가 ' + nf(r.close) + '원')
    ];
    if (forceShow) out.push('<span class="c-tag">몸통 ' + pct(ev.bodyPct, 1) + '</span>');
    return out.join('');
  }

  function cardHtml(r) {
    var ev = r.ev;
    return [
      '<div class="stock-card' + (S.sel === r.code ? ' active' : '') + '" data-code="' + esc(r.code) + '" data-name="' + esc(r.name) + '">',
      '  <div class="card-top"><div class="card-name">' + esc(r.name) + ' <span class="cd">' + esc(r.code) + '</span></div>' + stateBadge(r) + '</div>',
      '  <div class="card-price-row"><div><span class="card-price">' + nf(r.price) + '원</span>' +
        '<span class="card-chg" style="color:' + upDown(r.changePct) + '">' + pct(r.changePct) + '</span></div>' +
        '<div class="card-val">기준봉 ' + eok(r.valueEok) + '</div></div>',
      '  <div class="card-tags">' + condTags(r, r.state === 'fail') + '</div>',
      '  <div class="card-metrics">',
      '    <div class="metric-row"><span class="metric-lbl">' + rule().maDays + '일선</span><span class="metric-val" style="color:' + COL.ma224 + '">' + nf(r.ma224) + ' (' + pct(r.distMa224, 1) + ')</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">기준봉 종가</span><span class="metric-val" style="color:' + COL.entry + '">' + nf(r.close) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">돌파</span><span class="metric-val">' + esc(r.breakType || '—') + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">손절 −3%</span><span class="metric-val" style="color:' + COL.stop + '">' + nf(r.stop3) + '</span></div>',
      '  </div>',
      '  <div class="card-guide">매수 타점 <b style="color:' + COL.entry + '">' + nf(r.entry) + '원</b> (기준봉 종가 = 종가배팅)' +
        (ev ? '<br>오늘 ' + (ev.pass ? '<b style="color:#a3e635">①②③ 충족</b>' : '<b style="color:#fda4af">' + failText(ev) + '</b>') : '<br>시가가 잡히면 자동으로 판정합니다') + '</div>',
      '  <div style="margin-top:4px;font-size:9px;color:#64748b">' +
        (r.src === 'live' ? '실시간 현재가' : (r.src === 'scan' ? '스캔 스냅샷(15:40)' : '시가 대기')) +
        ' · 기준봉 ' + mdLabel(r.baseDate) + ' ' + pct(r.basePct) + '</div>',
      '</div>'
    ].join('');
  }

  function failText(ev) {
    var f = [];
    if (!ev.c1) f.push('① 갭 미달');
    if (!ev.c2) f.push('② 윗꼬리·갭음봉 미달');
    if (!ev.c3) f.push('③ 기준봉 종가 이하');
    return f.join(' · ');
  }

  function renderList() {
    var grid = $('ymListGrid');
    if (!grid) return;
    var note = $('ymListNote');
    var count = $('ymListCount');
    var empty = $('ymEmpty');
    var e = expected();
    if (note) {
      note.innerHTML = '기준봉 <b style="color:#e2e8f0">' + mdLabel(e.base) + '</b> 종가 + <b style="color:#fb7185">① 시가 갭상승</b> + ' +
        '<b style="color:#7dd3fc">② 윗꼬리 ≥ 몸통·' + rule().tailMinPct + '% 또는 갭 +' + rule().gapBigPct + '%↑ 음봉</b> + ' +
        '<b style="color:#4ade80">③ 현재가 &gt; 기준봉 종가</b> — 3개를 모두 넘은 종목만.<br>' +
        '<span style="color:#64748b">기준봉은 ' + rule().maDays + '일선을 <b>당일 새로 돌파</b>하고 <b>등락률 +' + rule().minPct + '%↑</b>인 종목만 — 이미 위에서 놀던 종목은 목록에 올리지 않습니다. ' +
        '현재가 옆 등락률은 증권사 전일 종가 기준이라 ③(기준봉 종가 대비)과 숫자가 다를 수 있습니다.</span>';
    }
    if (!S.data) {
      grid.innerHTML = '';
      if (count) count.textContent = '—';
      if (empty) { empty.hidden = false; empty.innerHTML = '⏳ 유목민 스캔 데이터를 불러오는 중입니다…'; }
      return;
    }
    var list = rows();
    var show = list.filter(function (r) { return r.state === 'pass'; });
    if (count) count.textContent = e.trading ? (show.length + '종목 / 기준봉 ' + list.length + '종목') : '휴장일';
    grid.innerHTML = show.map(cardHtml).join('');
    if (empty) {
      if (show.length) { empty.hidden = true; empty.innerHTML = ''; }
      else {
        empty.hidden = false;
        if (!e.trading) {
          empty.innerHTML = '🌙 <b>휴장일</b> — 오늘 캔들이 없어 조건을 판정하지 않습니다. 다음 거래일 <b>09:00 시가</b>가 잡히면 ' +
            '기준봉 <b>' + esc(mdLabel(e.base)) + '</b> 종가 기준으로 자동 계산합니다.';
        } else if (list.length && counts().wait === list.length) {
          empty.innerHTML = '🕘 <b>시가 대기</b> — 기준봉 <b>' + esc(mdLabel(e.base)) + '</b> 후보 ' + list.length + '종목이 있습니다. ' +
            '오늘 시가가 잡히면 ①갭상승·②긴 윗꼬리(또는 큰 갭 음봉)·③전일 종가 위를 20초마다 다시 계산해 여기에 표시합니다.';
        } else if (!list.length) {
          var hasDate = (S.data.baseDates || []).some(function (x) { return x.date === e.base; });
          if (!hasDate) {
            empty.innerHTML = '⏳ <b>' + esc(mdLabel(e.base)) + ' 기준봉 스캔이 아직 없습니다</b> — 재스캔(평일 15:40) 전이거나 휴장일입니다. ' +
              '옛 기준봉 종목을 오늘 목록으로 쓰지 않습니다(매일 리셋).';
          } else {
            empty.innerHTML = '✅ <b>오늘 조건 충족 종목이 없습니다</b> — 기준봉 <b>' + esc(mdLabel(e.base)) + '</b>에서 ' +
              rule().valueEok + '억↑ + 등락률 +' + rule().minPct + '%↑ + ' + rule().maDays + '일선 당일 돌파 후보가 없습니다. 가짜 종목을 만들지 않고 <b>없다고 그대로 표시</b>합니다.';
          }
        } else {
          empty.innerHTML = '✅ <b>오늘 3조건을 모두 넘은 종목이 없습니다</b> — 기준봉 후보 ' + list.length + '종목 중 ' +
            '①갭상승 ' + counts().c1 + ' · ②윗꼬리 ' + counts().c2 + ' · ③전일가 위 ' + counts().c3 + '. ' +
            '어제 종목을 오늘 목록으로 남기지 않습니다. 아래 <b>“조건 미달 후보”</b>에서 왜 떨어졌는지 볼 수 있습니다.';
        }
      }
    }
  }

  function renderFails() {
    var grid = $('ymFailGrid');
    var ttl = $('ymFailTitle');
    if (!grid) return;
    var fail = rows().filter(function (r) { return r.state === 'fail'; });
    if (ttl) ttl.textContent = '🔍 오늘 조건 미달 후보 (' + fail.length + '종목 · 왜 떨어졌는지)';
    grid.innerHTML = fail.map(cardHtml).join('');
    if (!fail.length) grid.innerHTML = '<div class="ym-empty" style="grid-column:1/-1">미달 후보가 없습니다.</div>';
  }

  function renderCands() {
    var tbl = $('ymCandTable');
    var ttl = $('ymCandTitle');
    if (!tbl) return;
    var list = candidates();
    if (ttl) ttl.textContent = '📚 기준봉 후보 전체 (' + list.length + '종목 · ' + mdLabel(expected().base) + ' 종가 기준)';
    if (!list.length) { tbl.innerHTML = '<tr><td>기준봉 후보가 없습니다.</td></tr>'; return; }
    var head = '<tr><th>종목</th><th>기준봉 대금</th><th>기준봉 등락</th><th>기준봉 종가</th><th>' + rule().maDays + '일선</th><th>이격</th><th>돌파</th></tr>';
    tbl.innerHTML = head + list.map(function (b) {
      return '<tr><td>' + esc(b.name) + ' <span style="color:#64748b">' + esc(b.code) + '</span></td>' +
        '<td>' + eok(b.valueEok) + '</td><td style="color:' + upDown(b.pct) + '">' + pct(b.pct) + '</td>' +
        '<td>' + nf(b.close) + '</td><td>' + nf(b.ma224) + '</td>' +
        '<td>' + pct(b.distMa224, 1) + '</td><td>' + esc(b.breakType || '—') +
        (b.breakVia ? ' <span style="color:#64748b;font-size:9px">' + esc(b.breakVia) + '</span>' : '') +
        '</td></tr>';
    }).join('');
  }

  /* ---------------------------------------------------------------- 차트 */
  function chartLevels() {
    var r = S.sel ? byCode(S.sel) : null;
    if (!r) return [];
    var out = [];
    function add(v, label, short, color, dash) {
      if (!isNum(v) || v <= 0) return;
      out.push({ v: v, label: label, short: short, color: color, dash: dash || null, alpha: 0.9 });
    }
    add(r.ma224, '224일선(' + mdLabel(r.baseDate) + ' 바닥권)', '224선', COL.ma224, [6, 4]);
    add(r.entry, '매수 타점(기준봉 종가)', '타점', COL.entry, [5, 3]);
    add(r.stop3, '손절 −3%', '−3%', COL.stop, [3, 2]);
    return out;
  }

  function renderChart(force) {
    var host = $('ymChartHost');
    if (!host) return;
    var msg = $('ymChartMsg');
    if (!window.UCX || typeof window.UCX.mount !== 'function') {
      host.innerHTML = '<div style="font-size:11px;color:#fbbf24;padding:10px 2px">차트 엔진(UCX)을 불러오지 못했습니다 — 페이지를 새로고침해 주세요.</div>';
      return;
    }
    var code = S.sel;
    if (!code) {
      host.innerHTML = '<div style="font-size:11.5px;color:#94a3b8;padding:16px 4px;line-height:1.7">' +
        '오늘 조건을 충족한 종목 카드를 누르면 ' + rule().maDays + '일선(바닥권)·매수 타점·손절선이 표시된 일봉 차트가 열립니다.</div>';
      if (msg) msg.textContent = '종목을 선택하면 일봉을 받아 차트를 그립니다.';
      S.chart = null; S.chartCode = null;
      return;
    }
    if (!S.chart || S.chartCode !== code || force) {
      host.innerHTML = '';
      S.chart = window.UCX.mount(host, {
        id: 'ymtab',
        title: '📊 실시간 캔들 & 유목민 타점',
        sub: '(5·20·' + rule().maDays + '일선 · 기준봉 종가 = 매수 타점 · 손절 −3%)',
        height: 320,
        def: 250,
        mas: [5, 20, [rule().maDays, COL.ma224]],
        fibSide: 'left',
        hideHandles: true,
        levels: function () { return chartLevels(); },
        key: function () { return code; },
        getCandles: function () { return []; }
      });
      S.chartCode = code;
      S.chartSeq += 1;
      var my = S.chartSeq;
      if (msg) msg.textContent = '일봉 불러오는 중… (실측 /api/stock-chart)';
      if (window.UCX.fetchDaily) {
        window.UCX.fetchDaily(code, 500).then(function (arr) {
          if (my !== S.chartSeq || !S.chart || S.sel !== code) return;
          if (!arr || !arr.length) {
            if (msg) msg.textContent = '일봉을 불러오지 못했습니다 — 종목을 다시 누르거나 잠시 뒤 새로고침해 주세요.';
            return;
          }
          try {
            S.chart.setData(arr);
            S.chart.setPeriod(250);
            if (msg) msg.textContent = '일봉 ' + arr.length + '봉 · 마지막 봉 ' + (arr[arr.length - 1].d || '') +
              ' · 실선 = 5·20·' + rule().maDays + '일선 / 점선 = 매수 타점·손절';
          } catch (e) { /* 내장 봉 유지 */ }
        });
      }
    } else {
      try { S.chart.setLevels(function () { return chartLevels(); }); } catch (e) { /* */ }
    }
  }

  function renderSelHead() {
    var r = S.sel ? byCode(S.sel) : null;
    var n = $('ymSelName'), c = $('ymSelCode'), p = $('ymSelPrice'), b = $('ymSelBadge');
    if (!r) {
      if (n) n.textContent = '—';
      if (c) c.textContent = '—';
      if (p) p.textContent = '—';
      if (b) b.innerHTML = '';
      return;
    }
    if (n) n.textContent = r.name;
    if (c) c.textContent = r.code + (r.market ? ' · ' + r.market : '');
    if (p) {
      p.textContent = nf(r.price) + '원 ' + pct(r.changePct);
      p.style.color = upDown(r.changePct);
    }
    if (b) b.innerHTML = stateBadge(r);
  }

  function select(code) {
    if (!code) return false;
    S.sel = String(code);
    renderSelHead();
    renderChart(true);
    renderList();
    return true;
  }

  /* ---------------------------------------------------------------- 수명주기 */
  function refresh(force) {
    return fetchData().then(function () {
      var list = rows();
      if (!S.sel || !byCode(S.sel)) {
        var pass = list.filter(function (r) { return r.state === 'pass'; });
        if (pass.length) S.sel = pass[0].code;
      }
      renderAll();
      renderSelHead();
      if (force) pollPrices(true);
      return S.data;
    });
  }

  function onShow() {
    S.on = true;
    if (!ensureShell()) return;
    S.chart = null; S.chartCode = null;
    if (!S.data) {
      refresh(false);
    } else {
      renderAll();
      renderSelHead();
      pollPrices(false);
    }
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      pollPrices(false);
      if (Date.now() - S.lastLoad > 600000) refresh(false);
    }, LIVE_MS);
  }

  function onHide() {
    S.on = false;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
  }

  function boot() {
    try { S.fold = JSON.parse(lsGet(LS_FOLD, '') || '{}') || {}; } catch (e) { S.fold = {}; }
    if ($('tabYumokmin')) {
      ensureShell();
      if (document.visibilityState === 'visible') {
        fetchData().then(function () {
          var list = rows();
          var pass = list.filter(function (r) { return r.state === 'pass'; });
          if (!S.sel && pass.length) S.sel = pass[0].code;
          renderAll();
          renderSelHead();
        });
      }
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.on) { renderAll(); pollPrices(false); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('load', function () {
    if (!S.mounted && $('tabYumokmin')) { ensureShell(); renderAll(); }
  });

  window.YumokminTab = {
    version: VERSION,
    onShow: onShow,
    onHide: onHide,
    refresh: refresh,
    render: renderAll,
    selectStock: select,
    getStocks: rows,
    judge: judge,
    state: function () {
      return {
        on: S.on, loaded: !!S.data, sel: S.sel, rows: rows().length, counts: counts(),
        liveAt: S.liveAt, basis: S.data ? S.data.baseDate : null,
        today: expected().today, base: expected().base, msg: S.msg
      };
    }
  };
})();
