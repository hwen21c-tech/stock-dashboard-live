'use strict';

/**
 * GET /api/og-card  🖼️ 폭스 썸네일·공유카드 (SVG)
 * ---------------------------------------------------------------------------
 * 사용자 요청(2026-12-09): 1번 workers-og 방식의 **추가** 구현.
 *   · 기존 인포그래픽·preview-content-v2 기능은 건드리지 않고 새 엔드포인트만 더한다.
 *
 * 두 가지 디자인
 *   type=blog  (기본) 740×486  — 네이버·티스토리 글 대표 이미지
 *        크림(#F7F3E9) · 버건디(#B6443F) · 공식 여우 아이콘 · [폭스기자] 배지 · 제목 자동 줄바꿈
 *   type=share        1200×630 — 폭스시그널 공유 카드 (코스피 · 코스닥 · 주도테마 요약)
 *
 * 파라미터: type, title, subtitle, kospi, kosdaq, theme, date, badge, wm
 *
 * 왜 PNG 가 아니라 SVG 인가 (실측 근거)
 *   · fox-api 는 무료 플랜(호출당 CPU 10ms) 워커다. satori/yoga + resvg-wasm + 한글 폰트
 *     (NotoSansKR 6MB)를 얹으면 번들이 3MB(gzip) 상한을 넘고, 한글 렌더 CPU 도 100ms 를 넘어
 *     요청이 1102(CPU 초과)로 죽는다 — 실제로 동작하지 않는 기능이 된다.
 *   · 그래서 서버는 **글자·도형만 있는 SVG**(문자열 조립, CPU 1ms 미만)를 돌려주고,
 *     래스터(PNG) 변환은 브라우저 캔버스가 맡는다(스튜디오 버튼이 그 일을 한다).
 *     SVG 는 브라우저에서 바로 열리므로 '공유 링크'로도 그대로 쓴다.
 *   · og:image 처럼 크롤러용 래스터가 꼭 필요한 자리는 미리 구운 정적 PNG 를 쓴다
 *     (deploy_repo/assets/og/*.png — 이 SVG 를 그대로 렌더해 만든 것).
 *
 * 값 원칙: 받지 못한 지수는 지어내지 않고 '—' 로 남긴다(사용자 규칙).
 */

const { getQuery } = require('./http');

const CREAM = '#F7F3E9';
const CREAM_SOFT = '#FFFDF7';
const BURGUNDY = '#B6443F';
const BURGUNDY_DEEP = '#8E322E';
const INK = '#241F1C';
const MUTED = '#6E6359';
const LINE = '#E6D9C4';
const FOX = require('./og-fox-asset');

const FONT = "Pretendard,'Pretendard Variable','Noto Sans KR','Noto Sans CJK KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif";
const MAX_TITLE = 120;

/* ── 문자 폭 추정 (서버에는 폰트 계량기가 없다 — 한글은 정사각, 라틴은 절반 남짓) ── */
function charEm(ch) {
  const c = ch.codePointAt(0);
  if (c === 0x20) return 0.3;
  if ('.,:;!\'"·…()[]{}/-+~'.indexOf(ch) >= 0) return 0.34;
  if (c >= 0x1100 && c <= 0x11ff) return 1.0;
  if (c >= 0x3130 && c <= 0x318f) return 1.0;
  if (c >= 0xac00 && c <= 0xd7a3) return 1.0;
  if (c >= 0x4e00 && c <= 0x9fff) return 1.0;
  if (c >= 0x3000 && c <= 0x303f) return 1.0;
  if (c >= 0xff00 && c <= 0xff60) return 1.0;
  if (c >= 0x1f000) return 1.18;
  if (c >= 0x2190 && c <= 0x21ff) return 0.9;
  if (c >= 0x2000 && c <= 0x2bff) return 0.95;
  if (ch >= '0' && ch <= '9') return 0.56;
  if (ch >= 'A' && ch <= 'Z') return 0.66;
  return 0.54;
}

function textEm(text, bold) {
  let w = 0;
  for (const ch of String(text)) w += charEm(ch);
  return w * (bold ? 1.04 : 1);
}

/** maxW(px) 안에 들어가도록 줄바꿈. 띄어쓰기 우선, 없으면 글자 단위. */
function wrapText(text, maxW, fontSize, bold, maxLines) {
  const src = clean(text);
  if (!src) return [];
  const limit = Math.max(2, Math.round(maxW / fontSize));
  const out = [];
  let line = '';
  for (const ch of src) {
    if (ch === '\n') {
      out.push(line.trim());
      line = '';
      continue;
    }
    if (textEm(line + ch, bold) <= limit) {
      line += ch;
      continue;
    }
    /* 넘친다 — 마지막 띄어쓰기 뒤에서 자른다. 없으면 괄호·가운데점 앞에서 */
    const sp = line.lastIndexOf(' ');
    if (sp > 0 && textEm(line.slice(0, sp), bold) <= limit) {
      out.push(line.slice(0, sp).trim());
      line = line.slice(sp + 1) + ch;
    } else {
      let cut = -1;
      for (let k = line.length - 1; k > 0; k -= 1) {
        if ('(·:—/'.indexOf(line[k]) >= 0) { cut = k; break; }
      }
      if (cut > 0) {
        out.push(line.slice(0, cut).trim());
        line = line.slice(cut) + ch;
      } else {
        out.push(line.trim());
        line = ch;
      }
    }
  }
  if (line.trim()) out.push(line.trim());
  if (out.length > maxLines) {
    const keep = out.slice(0, maxLines);
    let last = keep[maxLines - 1];
    while (last.length > 1 && textEm(last + '…', bold) > limit) last = last.slice(0, -1);
    keep[maxLines - 1] = last.trim() + '…';
    return keep;
  }
  return out;
}

function clean(v) {
  return String(v == null ? '' : v)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function today() {
  /* 한국 시간 기준 YYYY.MM.DD */
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.getUTCFullYear() + '.' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '.' + ('0' + d.getUTCDate()).slice(-2);
}

/** 지수 문자열 정리 — '2,503.12' 처럼 자릿수만, 비면 '—' */
function idxValue(v) {
  const s = clean(v).replace(/\s+/g, '');
  if (!s || s === '-' || s === '—') return '—';
  const n = Number(s.replace(/[^0-9.\-+]/g, ''));
  if (!isFinite(n) || s.replace(/[^0-9]/g, '') === '') return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function text(x, y, s, o) {
  const opt = o || {};
  const attrs = [
    'x="' + x + '"', 'y="' + y + '"',
    'font-family="' + FONT + '"',
    'font-size="' + (opt.size || 20) + '"',
    'font-weight="' + (opt.weight || 400) + '"',
    'fill="' + (opt.fill || INK) + '"',
  ];
  if (opt.anchor) attrs.push('text-anchor="' + opt.anchor + '"');
  if (opt.spacing) attrs.push('letter-spacing="' + opt.spacing + '"');
  if (opt.opacity != null) attrs.push('opacity="' + opt.opacity + '"');
  return '<text ' + attrs.join(' ') + '>' + esc(s) + '</text>';
}

/* ────────────────────────────── blog 740×486 ────────────────────────────── */
function buildBlog(p) {
  const W = 740, H = 486;
  const pad = 44;
  const panelW = 196;              /* 오른쪽 버건디 패널 */
  const colW = W - panelW - pad * 2; /* 제목 영역 폭 */
  const badge = p.badge || '폭스기자';

  /* 배지 폭 (18px 기준 추정) */
  const badgeLabel = '[' + badge + ']';
  const badgeW = Math.round(textEm(badgeLabel, true) * 18 * 1.04) + 30;

  /* 제목·부제를 함께 보고 크기를 고른다 — ① 둘 다 잘리지 않는 가장 큰 크기
     ② 제목만 온전한 크기 ③ 그래도 없으면 가장 작은 크기(제목을 줄임표로 자름) */
  const sizes = [52, 48, 44, 40, 36, 32];
  const cands = sizes.map((sz) => {
    const maxL = sz >= 46 ? 3 : 4;
    const ls = wrapText(p.title, colW, sz, true, maxL);
    const titleNoEll = !/…$/.test(ls[ls.length - 1] || '');
    const top = ls.length > 3 ? 120 : 132;
    const th = ls.length * Math.round(sz * 1.24);
    const room = (H - 96) - (top + th + 22);
    const subMax = Math.max(0, Math.min(2, Math.floor(room / 27)));
    const subs = subMax ? wrapText(p.subtitle, colW, 20, false, subMax) : [];
    const subNoEll = !subs.length || !/…$/.test(subs[subs.length - 1]);
    return { sz, ls, tops: top, subs, titleNoEll, subNoEll };
  });
  let pick = cands.find((c) => c.titleNoEll && c.subNoEll);
  if (!pick) pick = cands.find((c) => c.titleNoEll && c.subs.length);
  if (!pick) pick = cands[cands.length - 1];
  const size = pick.sz, lines = pick.ls, titleTop = pick.tops, sub = pick.subs;
  const lh = Math.round(size * 1.24);
  const titleH = lines.length * lh;
  const subTop = titleTop + titleH + 14;

  let s = '';
  s += '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(p.title || '폭스 썸네일') + '">';
  s += '<title>' + esc(p.title || '폭스 썸네일 카드') + '</title>';
  s += '<rect width="' + W + '" height="' + H + '" fill="' + CREAM + '"/>';

  /* 은은한 점 격자 */
  s += '<g fill="' + BURGUNDY + '" opacity="0.085">';
  for (let x = 22; x < W - panelW; x += 26) {
    for (let y = 22; y < H; y += 26) s += '<circle cx="' + x + '" cy="' + y + '" r="1.1"/>';
  }
  s += '</g>';

  /* 오른쪽 버건디 패널 + 여우 */
  s += '<path d="M' + (W - panelW) + ' 0 H' + W + ' V' + H + ' H' + (W - panelW) + ' Z" fill="' + BURGUNDY + '"/>';
  s += '<rect x="' + (W - panelW) + '" y="0" width="3" height="' + H + '" fill="' + BURGUNDY_DEEP + '" opacity="0.45"/>';
  s += '<circle cx="' + (W - panelW / 2) + '" cy="196" r="82" fill="#FFF6E9" opacity="0.14"/>';
  s += '<image x="' + (W - panelW / 2 - 82) + '" y="114" width="164" height="125" xlink:href="' + FOX + '"/>';
  s += text(W - panelW / 2, 282, '폭스시그널', { size: 21, weight: 800, fill: '#FFF6E9', anchor: 'middle' });
  s += text(W - panelW / 2, 310, 'FOX SIGNAL', { size: 12.5, weight: 700, fill: '#FFF6E9', anchor: 'middle', spacing: '1.6', opacity: 0.72 });

  /* 배지 [폭스기자] */
  s += '<rect x="' + pad + '" y="44" width="' + badgeW + '" height="36" rx="18" fill="' + BURGUNDY + '"/>';
  s += text(pad + badgeW / 2, 68, badgeLabel, { size: 18, weight: 800, fill: '#FFF8EC', anchor: 'middle' });
  s += text(pad + badgeW + 14, 68, p.date || today(), { size: 15, weight: 700, fill: MUTED });

  /* 제목 + 버건디 밑줄 */
  s += '<rect x="' + pad + '" y="' + (titleTop - 26) + '" width="54" height="7" rx="3.5" fill="' + BURGUNDY + '"/>';
  lines.forEach((ln, i) => {
    s += text(pad, titleTop + size * 0.86 + i * lh, ln, { size: size, weight: 800, fill: INK, spacing: '-0.8' });
  });

  /* 부제 */
  sub.forEach((ln, i) => {
    s += text(pad, subTop + 20 + i * 27, ln, { size: 20, weight: 600, fill: MUTED });
  });

  /* 바닥 워터마크 */
  s += '<line x1="' + pad + '" y1="' + (H - 58) + '" x2="' + (W - panelW - pad) + '" y2="' + (H - 58) + '" stroke="' + LINE + '" stroke-width="1.4"/>';
  s += text(pad, H - 26, p.wm || '폭스로그 (FOX LOG) · foxsignal.tistory.com', { size: 14.5, weight: 700, fill: MUTED });
  s += text(W - panelW - pad, H - 26, '네이버 ‘폭스 생활정보’', { size: 14.5, weight: 700, fill: MUTED, anchor: 'end' });

  s += '</svg>';
  return s;
}

/* ───────────────────────────── share 1200×630 ───────────────────────────── */
function buildShare(p) {
  const W = 1200, H = 630;
  const pad = 64;
  const kospi = idxValue(p.kospi);
  const kosdaq = idxValue(p.kosdaq);
  const theme = clean(p.theme) || '—';

  const colW = W - pad * 2 - 250;
  const boxY = 420, boxH = 136, gap = 20;

  /* 제목: 큰 글씨부터 2줄에 들어가는 크기를 고른다(그래도 안 되면 44px·3줄) */
  const tSizes = [62, 56, 50, 44];
  let titleSize = 44, lines = [], titleMaxL = 2;
  for (let i = 0; i < tSizes.length; i++) {
    titleSize = tSizes[i];
    lines = wrapText(p.title, colW, titleSize, true, 2);
    if (!/…$/.test(lines[lines.length - 1] || '')) break;
  }
  if (/…$/.test(lines[lines.length - 1] || '')) {
    const more = wrapText(p.title, colW, 44, true, 3);
    if (!/…$/.test(more[more.length - 1] || '')) { titleSize = 44; lines = more; titleMaxL = 3; }
  }

  /* 부제는 3칸 실측 위까지만 */
  const tLh = Math.round(titleSize * 1.18);
  const lastBaseline = 208 + (lines.length - 1) * tLh;
  const accentY = lastBaseline + 24;
  const subStart = accentY + 44;
  const subRoom = (boxY - 18) - subStart;
  const subMax = Math.max(0, Math.min(2, Math.floor(subRoom / 34) + 1));
  const sub = subMax ? wrapText(p.subtitle, colW, 26, false, subMax) : [];

  let s = '';
  s += '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(p.title || '폭스시그널 공유카드') + '">';
  s += '<title>' + esc(p.title || '폭스시그널 공유카드') + '</title>';
  s += '<rect width="' + W + '" height="' + H + '" fill="' + CREAM + '"/>';
  s += '<g fill="' + BURGUNDY + '" opacity="0.07">';
  for (let x = 26; x < W; x += 30) {
    for (let y = 26; y < H; y += 30) s += '<circle cx="' + x + '" cy="' + y + '" r="1.2"/>';
  }
  s += '</g>';
  s += '<rect x="0" y="0" width="' + W + '" height="10" fill="' + BURGUNDY + '"/>';

  /* 상단 브랜드 행 */
  s += '<circle cx="' + (pad + 26) + '" cy="72" r="30" fill="' + CREAM_SOFT + '" stroke="' + LINE + '" stroke-width="2"/>';
  s += '<image x="' + (pad + 4) + '" y="52" width="52" height="40" xlink:href="' + FOX + '"/>';
  s += text(pad + 78, 66, '폭스시그널', { size: 28, weight: 900, fill: BURGUNDY_DEEP });
  s += text(pad + 78, 92, 'FOX SIGNAL · 3분 시황', { size: 15, weight: 700, fill: MUTED, spacing: '0.6' });
  const badgeLabel = '[' + (p.badge || '폭스기자') + ']';
  const badgeW = Math.round(textEm(badgeLabel, true) * 17) + 28;
  s += '<rect x="' + (W - pad - badgeW) + '" y="52" width="' + badgeW + '" height="34" rx="17" fill="' + BURGUNDY + '"/>';
  s += text(W - pad - badgeW / 2, 75, badgeLabel, { size: 17, weight: 800, fill: '#FFF8EC', anchor: 'middle' });
  s += text(W - pad, 108, p.date || today(), { size: 14, weight: 700, fill: MUTED, anchor: 'end' });

  /* 오른쪽 여우 */
  s += '<image x="' + (W - pad - 232) + '" y="132" width="232" height="177" xlink:href="' + FOX + '"/>';

  /* 제목 */
  lines.forEach((ln, i) => {
    s += text(pad, 208 + i * tLh, ln, { size: titleSize, weight: 900, fill: INK, spacing: '-1.2' });
  });
  s += '<rect x="' + pad + '" y="' + accentY + '" width="86" height="8" rx="4" fill="' + BURGUNDY + '"/>';
  sub.forEach((ln, i) => {
    s += text(pad, subStart + i * 34, ln, { size: 26, weight: 600, fill: MUTED });
  });

  /* 하단 3칸 실측 */
  const boxW = Math.round((W - pad * 2 - gap * 2) / 3);
  const cells = [
    { k: '코스피', v: kospi },
    { k: '코스닥', v: kosdaq },
    { k: '주도테마', v: theme, small: true },
  ];
  cells.forEach((c, i) => {
    const x = pad + i * (boxW + gap);
    s += '<rect x="' + x + '" y="' + boxY + '" width="' + boxW + '" height="' + boxH + '" rx="18" fill="' + CREAM_SOFT + '" stroke="' + LINE + '" stroke-width="2"/>';
    s += text(x + 26, boxY + 44, c.k, { size: 20, weight: 800, fill: MUTED, spacing: '0.4' });
    if (c.small) {
      const tl = wrapText(c.v, boxW - 52, 34, true, 2).map((x, j) => (j ? x.replace(/^[·•\-\s]+/, '') : x));
      tl.forEach((ln, j) => {
        s += text(x + 26, boxY + 92 + j * 38, ln, { size: 34, weight: 900, fill: BURGUNDY_DEEP });
      });
    } else {
      s += text(x + 26, boxY + 104, c.v, { size: 44, weight: 900, fill: BURGUNDY_DEEP });
    }
  });

  s += text(pad, H - 22, p.wm || '폭스로그 (FOX LOG) · foxsignal.tistory.com', { size: 15, weight: 700, fill: MUTED });
  s += '</svg>';
  return s;
}

function buildCard(q) {
  /* 제목 앞에 붙은 [폭스기자] 는 배지가 이미 달고 있다 — 중복되지 않게 뗀다 */
  const stripName = (t) => String(t || '').replace(/^\s*[\[【(]?\s*폭스\s*기자\s*[\]】)]?\s*/, '').trim();
  const p = {
    title: stripName(clean(q.title)).slice(0, MAX_TITLE),
    subtitle: clean(q.subtitle).slice(0, 160),
    kospi: q.kospi, kosdaq: q.kosdaq,
    theme: clean(q.theme).slice(0, 40),
    date: clean(q.date).slice(0, 20) || today(),
    badge: clean(q.badge).slice(0, 16) || '폭스기자',
    wm: clean(q.wm).slice(0, 60),
  };
  const type = String(q.type || 'blog').toLowerCase();
  if (type === 'share') {
    if (!p.title) p.title = '오늘의 시장, 3분이면 충분합니다';
    if (!p.subtitle) p.subtitle = '코스피·코스닥 실측과 오늘의 주도테마를 한 장으로';
    return { type: 'share', width: 1200, height: 630, svg: buildShare(p) };
  }
  if (!p.title) p.title = '오늘의 시황 정리';
  return { type: 'blog', width: 740, height: 486, svg: buildBlog(p) };
}

module.exports = async function handler(req, res) {
  const q = req.query && Object.keys(req.query).length ? req.query : getQuery(req);
  const card = buildCard(q || {});
  const body = card.svg;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=86400');
  res.setHeader('X-Og-Card', card.type + ' ' + card.width + 'x' + card.height);
  res.end(body);
};

module.exports.buildCard = buildCard;
module.exports.wrapText = wrapText;
module.exports.textEm = textEm;
