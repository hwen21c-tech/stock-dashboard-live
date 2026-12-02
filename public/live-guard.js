/*!
 * 🛡️ live-guard.js — 관제탑 전 탭 공통 안전장치 (2026-11-27)
 * ---------------------------------------------------------------------------
 * 왜: 한 종목의 이상 수치나 한 API 의 실패가 탭 전체를 깨뜨리는 일을 막는다.
 *     11/26 테마맵 +36.87% 같은 '존재할 수 없는 값'이 화면에 그대로 뜨는 걸
 *     사용자가 직접 잡았다. 원인(기준가 괴리)은 데이터·API 단에서 고쳤고,
 *     이 파일은 화면에서 마지막으로 한 번 더 막는 안전망이다.
 *
 * 하는 일 3가지
 *   ① 문장 가드  — 화면에 'NaN' · 'undefined' · 'Invalid Date' · '[object Object]' 가
 *                  글자로 나가면 '—' 로 바꾼다. (값을 만들지 않고, 모른다고 표시)
 *   ② 렌더 격리  — SD.run('이름', fn) 으로 감싼 렌더는 실패해도 다른 탭을 멈추지 않는다.
 *   ③ 오류 기록  — window.SD.logs 에 최근 30건을 남긴다. 사용자 화면에는 아무것도 띄우지 않는다.
 *
 * 원칙: 값을 새로 만들어 넣지 않는다. 모르면 '—'. 콘솔에는 warn 만 남긴다(에러 0 유지).
 * ---------------------------------------------------------------------------
 */
(function () {
  'use strict';
  if (window.SD && window.SD.__guard) return;

  var MAX_LOGS = 30;
  var logs = [];
  var samples = [];
  var scrubbed = 0;

  function stamp() {
    try { return new Date().toISOString(); } catch (e) { return ''; }
  }

  function note(kind, err) {
    var msg = (err && (err.stack || err.message)) || err || '';
    var line = String(msg).split('\n')[0].slice(0, 300);
    logs.push({ at: stamp(), kind: kind, msg: String(msg).slice(0, 600) });
    if (logs.length > MAX_LOGS) logs.shift();
    try { console.warn('[SD guard] ' + kind + ' — ' + line); } catch (e) { /* noop */ }
  }

  /** 렌더 함수 격리 — 예외가 나도 다른 탭·다음 폴링을 막지 않는다 */
  function run(label, fn, fallback) {
    try {
      return fn();
    } catch (e) {
      note('render:' + label, e);
      return fallback;
    }
  }

  /* ---------------------------- ① 문장 가드 ---------------------------- */
  var BAD = /(^|[^0-9A-Za-z_])(NaN|undefined|Infinity|-Infinity|Invalid Date|\[object Object\])(?![0-9A-Za-z_])/g;
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, PRE: 1, CODE: 1, TEMPLATE: 1, NOSCRIPT: 1, INPUT: 1, SELECT: 1, OPTION: 1 };

  function badness(s) {
    BAD.lastIndex = 0;
    return BAD.test(s);
  }

  function fixText(node) {
    var s = node.data;
    if (!s || s.length > 4000) return;
    var out = null;
    var trimmed = s.trim();
    if (trimmed === 'null' || trimmed === 'null%' || trimmed === 'NaN%') {
      out = '—';
    } else if (badness(s)) {
      BAD.lastIndex = 0;
      out = s.replace(BAD, function (all, pre) { return pre + '—'; });
    }
    if (out !== null && out !== s) {
      if (samples.length < 20) samples.push({ before: s.slice(0, 120), after: out.slice(0, 120), at: stamp() });
      node.data = out;
      scrubbed += 1;
    }
  }

  /* [2026-12-02 성능] 텍스트 노드마다 closest() 로 조상을 훑던 방식은 카드 수천 개를 다시 그릴 때
   *  메인 스레드를 수 초씩 잡아먹었다(실측: 유휴 10초 중 closest 1.9초/4배속).
   *  이제 TreeWalker 필터가 SKIP 태그 서브트리를 통째로 REJECT 하므로 조상 조회가 필요 없다. */
  var SKIP_SEL = 'script,style,pre,code,textarea,template,noscript,[data-raw-text]';
  var NF = (typeof NodeFilter !== 'undefined') ? NodeFilter : null;
  var TXT_FILTER = NF ? {
    acceptNode: function (n) {
      if (n.nodeType === 1) {
        if (SKIP_TAGS[n.tagName]) return NF.FILTER_REJECT;              /* 이 서브트리 전체를 건너뛴다 */
        if (n.hasAttribute && n.hasAttribute('data-raw-text')) return NF.FILTER_REJECT;
        return NF.FILTER_SKIP;                                          /* 자식은 계속 본다 */
      }
      return NF.FILTER_ACCEPT;
    }
  } : null;

  function walk(root, budget) {
    if (!root || budget <= 0) return budget;
    if (root.nodeType === 3) {
      var pe = root.parentElement;
      if (!pe || SKIP_TAGS[pe.tagName]) return budget;
      if (pe.closest && pe.closest(SKIP_SEL)) return budget;   /* 텍스트 노드 1개 검사 = 조상 조회 1회 */
      fixText(root);
      return budget - 1;
    }
    var walker;
    try {
      walker = document.createTreeWalker(root, NF ? (NF.SHOW_ELEMENT | NF.SHOW_TEXT) : 5, TXT_FILTER, false);
    } catch (e) {
      return budget;
    }
    var n;
    while ((n = walker.nextNode())) {
      budget -= 1;
      if (budget <= 0) break;
      fixText(n);
    }
    return budget;
  }

  var pending = [];
  var scheduled = false;

  function flush() {
    scheduled = false;
    var nodes = pending;
    pending = [];
    var budget = 4000;
    for (var i = 0; i < nodes.length && budget > 0; i += 1) {
      budget = walk(nodes[i], budget);
    }
    /* [2026-12-02 성능] 예산이 바닥나면 document.body 전체를 다시 걸어 무한 재순회했다
     *  (관제탑 DOM 은 텍스트 노드가 4천 개가 넘어 매번 예산을 넘겼다 → 유휴 시간에도 CPU 100%).
     *  놓친 노드는 다음 실제 렌더(폴링·탭 전환)가 다시 스케줄하므로 재순회를 두지 않는다. */
  }

  var PENDING_MAX = 60;
  function schedule(root) {
    if (root && root.nodeType === 1 && pending.length < PENDING_MAX) pending.push(root);
    if (scheduled) return;
    scheduled = true;
    if (window.requestIdleCallback) {
      window.requestIdleCallback(flush, { timeout: 1500 });
    } else {
      setTimeout(flush, 200);
    }
  }

  function startSweep() {
    run('initial-sweep', function () { walk(document.body, 6000); });
    if (!window.MutationObserver) return;
    try {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i += 1) {
          var m = muts[i];
          if (m.type === 'characterData') {
            /* 글자 하나만 바뀐 경우: 부모 서브트리를 다시 걷지 않고 그 텍스트 노드만 검사한다
             *  (15초마다 갱신되는 관제탑에서 폰 CPU·배터리를 아끼기 위한 2026-11-27 조정) */
            var tn = m.target;
            var pe = tn && tn.parentElement;
            if (tn && pe && !SKIP_TAGS[pe.tagName] && !(pe.closest && pe.closest('script,style,pre,code,textarea,template,noscript,[data-raw-text]'))) {
              fixText(tn);
            }
            continue;
          }
          var added = m.addedNodes || [];
          for (var j = 0; j < added.length; j += 1) {
            var a = added[j];
            if (!a) continue;
            if (a.nodeType === 1) schedule(a);
            else if (a.nodeType === 3 && a.parentElement && !SKIP_TAGS[a.parentElement.tagName]) schedule(a.parentElement);
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch (e) {
      note('observer', e);
    }
  }

  /* ------------------------ ② 안전한 표시 포맷터 ------------------------ */
  function finite(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'string' && v.trim() !== '') {
      var n = Number(String(v).replace(/[,\s%원]/g, ''));
      return isFinite(n) ? n : null;
    }
    return null;
  }

  var fmt = {
    /** 등락률 — 없으면 '—' (0.00% 와 구분) */
    pct: function (v, digits) {
      var n = finite(v);
      if (n === null) return '—';
      var d = typeof digits === 'number' ? digits : 2;
      return (n > 0 ? '+' : '') + n.toFixed(d) + '%';
    },
    /** 숫자 + 단위 — 없으면 '—' */
    num: function (v) {
      var n = finite(v);
      if (n === null) return '—';
      try { return n.toLocaleString('ko-KR'); } catch (e) { return String(n); }
    },
    /** 원 단위 금액 — 음수·NaN 은 '—' */
    won: function (v) {
      var n = finite(v);
      if (n === null || n < 0) return '—';
      try { return n.toLocaleString('ko-KR') + '원'; } catch (e) { return '—'; }
    },
    /** 날짜 — Invalid Date 는 '—' */
    date: function (v) {
      if (!v) return '—';
      var d = v instanceof Date ? v : new Date(v);
      if (!d || isNaN(d.getTime())) return '—';
      try {
        return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      } catch (e) { return '—'; }
    },
  };

  /* ----------------------------- 공개 API ----------------------------- */
  window.SD = {
    __guard: true,
    version: '2026-11-27',
    run: run,
    note: note,
    fmt: fmt,
    toNumber: finite,
    flushNow: function () { run('manual-flush', function () { walk(document.body, 8000); }); },
    get logs() { return logs.slice(); },
    get scrubbed() { return scrubbed; },
    get samples() { return samples.slice(); },
  };

  /* ------------------------- ③ 전역 오류 수집 ------------------------- */
  try {
    window.addEventListener('error', function (e) {
      if (e && e.target && e.target.tagName && e.target !== window) {
        // 리소스 로드 실패(img/script) — 화면 오류가 아니므로 참고만 남긴다
        note('resource', (e.target.src || e.target.href || e.target.tagName || '') + '');
        return;
      }
      note('js-error', (e && (e.message || (e.error && e.error.message))) || 'unknown');
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
      var r = e && e.reason;
      note('promise', (r && (r.message || r)) || 'unknown');
    });
  } catch (e) { /* noop */ }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startSweep, { once: true });
  } else {
    startSweep();
  }
})();
