'use strict';
/* 이차전지 교과서 6권 + 대백과(battery-bible) → lib/battery_kb.json 인덱스 생성 */
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');            // sd_live
const OUT = path.join(REPO, 'lib', 'battery_kb.json');
/* 교과서 6권 HTML 은 저장소 밖(작업 폴더 attachments)에 있다 — 필요하면 환경변수로 지정한다. */
const BOOK_DIR = process.env.BATTERY_BOOK_DIR || path.resolve(REPO, '..', 'attachments', '2026-12-03');

const BOOK_FILES = [
  ['이차전지 데이터 해석 마스터 교과서 v4', '이차전지 데이터 해석 마스터 교과서 v4-74fe84c655f7431e890ec4726dedf2f3.html'],
  ['이차전지 셀·극판 설계 마스터 교과서 v4', '이차전지 셀·극판 설계 마스터 교과서 v4-3b82e7f365064f73bfea36623700f1d9.html'],
  ['이차전지 정밀 분석 마스터 교과서 v4', '이차전지 정밀 분석 마스터 교과서 v4-726b8034aae94f44b9466ee74904456d.html'],
  ['이차전지 제조 공정 마스터 교과서 v4', '이차전지 제조 공정 마스터 교과서 v4-c8b6c37552564086aa38759b2ff2198d.html'],
  ['이차전지 평가·전기화학 마스터 교과서 v4', '이차전지 평가·전기화학 마스터 교과서 v4-5892208ac33040ba9499f34c1c740227.html'],
  ['이차전지 해석·원인분석 마스터 교과서 v4', '이차전지 해석·원인분석 마스터 교과서 v4-4d241c13992146e4aa8ba0b2a88cce61.html'],
];
const BIBLE = process.env.BATTERY_BIBLE || path.resolve(REPO, '..', 'deploy_repo', 'battery-bible.html');

/* ── 1. 문자열 리터럴을 건너뛰며 짝이 맞는 괄호 끝을 찾는다 ── */
function findLiteralEnd(src, start) {
  let depth = 0, i = start, quote = null, tpl = false;
  for (; i < src.length; i++) {
    const c = src[i], p = src[i - 1];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (tpl) {
      if (c === '\\') { i++; continue; }
      if (c === '`') tpl = false;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '`') { tpl = true; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) return -1; i++; continue; }
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
    if (p === undefined) continue;
  }
  return -1;
}

function evalLiteral(lit) {
  // 데이터 리터럴만 평가한다(함수 본문은 실행되지 않는다).
  return new Function('return (' + lit + ');')();
}

/* ── 2. HTML/엔티티 정리 ── */
function plain(html) {
  return String(html == null ? '' : html)
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, '·').replace(/&hellip;/g, '…')
    .replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n')
    .trim();
}

const SKIP_KEY = /(svg|Svg|calc|handler|onclick|color|icon|emoji|fig|css|class|style|href|url|link|html|Html|Headers|Quiz|quiz)/;
const MAX_TEXT = 1400;

function collect(node, out) {
  if (out.length > 60) return;
  if (typeof node === 'string') {
    const t = plain(node);
    if (t.length > 1 && !/^(https?:)?\/\//.test(t)) out.push(t);
    return;
  }
  if (typeof node === 'number' || typeof node === 'boolean') { out.push(String(node)); return; }
  if (Array.isArray(node)) { node.forEach((x) => collect(x, out)); return; }
  if (node && typeof node === 'object') {
    Object.keys(node).forEach((k) => {
      if (SKIP_KEY.test(k)) return;
      collect(node[k], out);
    });
  }
}

function textOf(node, max) {
  const out = [];
  collect(node, out);
  let t = out.join(' · ').replace(/(?: · ){2,}/g, ' · ').replace(/\s+/g, ' ').trim();
  const cap = max || MAX_TEXT;
  if (t.length > cap) t = t.slice(0, cap - 1) + '…';
  return t;
}

/* 한국어 조사·일반어를 걷어낸 검색 토큰 */
const STOP = new Set(['그리고', '그러나', '때문에', '대한', '대해', '관련', '정리', '알려줘', '해줘', '좀', '것', '수', '등', '및', '더', '왜', '어떻게', '원인', '이유', '분석', '보고서', '자료', '최신', '동향', '트렌드', '뉴스', '논문', '리서치', '조사', '검색']);
function tokens(text) {
  const raw = String(text || '').toLowerCase()
    .replace(/[^\w가-힣\s%+\-./]/g, ' ')
    .split(/\s+/);
  const out = [];
  raw.forEach((w) => {
    let t = w.replace(/^[^가-힣a-z0-9]+|[^가-힣a-z0-9%]+$/g, '');
    if (t.length < 2) return;
    t = t.replace(/(은|는|이|가|을|를|의|에|에서|에게|로|으로|와|과|도|만|보다|처럼|까지|부터|라고|라는|이며|하고)$/u, '');
    if (t.length < 2 || STOP.has(t)) return;
    out.push(t.slice(0, 24));
  });
  return [...new Set(out)];
}

/* ── 3. 교과서 6권 ── */
const sections = [];
function pushSection(sec) {
  const text = String(sec.text || '').trim();
  if (text.length < 40) return;
  const kw = tokens([sec.title, sec.chapter, sec.subtitle, sec.keywords || '', text.slice(0, 300)].join(' ')).slice(0, 40);
  sections.push({
    id: sec.id,
    src: sec.src,
    book: sec.book,
    chapter: sec.chapter || '',
    title: sec.title || '',
    tag: sec.tag || '',
    keywords: [...new Set((sec.keywords ? String(sec.keywords).split(/[,\s·]+/) : []).concat(kw))].filter((x) => x && x.length > 1).slice(0, 60),
    text,
  });
}

const LABELS = {
  s0: '1분 비유', step0: '1분 비유',
  s1: '핵심 용어', step1: '핵심 용어',
  s2: '원리·메커니즘', step2: '원리·메커니즘', s2Desc: '원리·메커니즘', step2Desc: '원리·메커니즘',
  s3: '옵션·비교', step3: '옵션·비교',
  s4: 'CTQ·수치 기준', step4: 'CTQ·수치 기준',
  s5: '트레이드오프', step5: '트레이드오프',
  s6: '시뮬레이터 조건', step6: '시뮬레이터 조건',
  s7: '연쇄 파급', step7: '연쇄 파급',
  s8: '양산 레시피·스펙', step8: '양산 레시피·스펙',
  s8Recipe: '양산 레시피', step8Recipe: '양산 레시피',
  s9: '트러블슈팅', step9: '트러블슈팅',
  sTroubles: '트러블슈팅', s9Troubles: '트러블슈팅', step9Troubles: '트러블슈팅',
};

BOOK_FILES.forEach(([bookName, file]) => {
  const p = path.join(BOOK_DIR, file);
  let src;
  try { src = fs.readFileSync(p, 'utf8'); } catch (e) { console.log('MISS', file); return; }
  const at = src.indexOf('BOOKS');
  if (at < 0) { console.log('NO BOOKS', file); return; }
  let start = at;
  while (start < src.length && src[start] !== '{' && src[start] !== '[') start++;
  const end = findLiteralEnd(src, start);
  if (end < 0) { console.log('BAD LITERAL', file); return; }
  let books;
  try { books = evalLiteral(src.slice(start, end)); } catch (e) { console.log('EVAL FAIL', file, e.message); return; }
  const list = Array.isArray(books) ? books : Object.keys(books).map((k) => books[k]);
  list.forEach((b, bi) => {
    if (!b || typeof b !== 'object') return;
    const chapter = String(b.num || b.tab || ('BOOK ' + (bi + 1))).trim() + ' · ' + String(b.title || '').trim();
    let n = 0;
    Object.keys(b).forEach((k) => {
      if (SKIP_KEY.test(k)) return;
      if (!/^(s\d+|step\d+|s\d+[A-Za-z]+)/.test(k)) return;
      const text = textOf(b[k], 1500);
      if (!text) return;
      n++;
      const label = LABELS[k] || (k.replace(/^(s|step)/, '섹션 '));
      pushSection({
        id: 'bk:' + bi + ':' + k,
        src: 'book',
        book: bookName,
        chapter,
        title: String(b.title || '').trim() + ' — ' + label,
        tag: label,
        keywords: [b.title, b.subtitle, chapter, label].filter(Boolean).join(' '),
        text,
      });
    });
    if (n === 0) {
      pushSection({
        id: 'bk:' + bi + ':all', src: 'book', book: bookName, chapter,
        title: String(b.title || '').trim(), tag: '본문',
        keywords: [b.title, b.subtitle, chapter].filter(Boolean).join(' '),
        text: textOf(b, 2400),
      });
    }
  });
  console.log('book', bookName, 'entries', list.length);
});

/* ── 4. 대백과(battery-bible) ── */
(function () {
  let src;
  try { src = fs.readFileSync(BIBLE, 'utf8'); } catch (e) { console.log('MISS bible'); return; }
  const re = /window\.__BAT\.push\(/g;
  let m, parts = 0, cards = 0;
  while ((m = re.exec(src))) {
    const start = src.indexOf('{', m.index + m[0].length);
    const end = findLiteralEnd(src, start);
    if (end < 0) continue;
    let part;
    try { part = evalLiteral(src.slice(start, end)); } catch (e) { continue; }
    parts++;
    (part.groups || []).forEach((g) => {
      (g.cards || []).forEach((c, ci) => {
        const text = [
          c.why ? textOf(c.why, 700) : '',
          c.how ? textOf(c.how, 600) : '',
          c.see ? textOf(c.see, 500) : '',
          c.ex ? textOf(c.ex, 500) : '',
        ].filter(Boolean).join('\n').slice(0, 2200);
        cards++;
        pushSection({
          id: 'bb:' + part.id + ':' + g.id + ':' + (c.id || ci),
          src: 'bible',
          book: '이차전지 실무 대백과',
          chapter: String(part.num || '') + ' · ' + String(part.title || ''),
          title: String(c.t || '').trim(),
          tag: String(c.tag || '').trim(),
          keywords: (c.k || []).join(' '),
          text,
        });
      });
    });
  }
  console.log('bible parts', parts, 'cards', cards);
})();

/* ── 5. 저장 ── */
const out = {
  v: 1,
  builtAt: new Date().toISOString(),
  sources: [
    'deploy_repo/battery-bible.html (이차전지 실무 대백과 — 6 PART 카드)',
    ...BOOK_FILES.map(([n]) => n + ' (교과서 HTML)'),
  ],
  count: sections.length,
  sections,
};
const json = JSON.stringify(out);
fs.writeFileSync(OUT, json);
console.log('sections', sections.length, 'bytes', Buffer.byteLength(json));
const byBook = {};
sections.forEach((s) => { byBook[s.book] = (byBook[s.book] || 0) + 1; });
console.log(byBook);
