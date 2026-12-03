'use strict';

/**
 * 🛍️🖼️ 쇼핑·표지 실측 검색 라이브러리 (2026-12-03)
 *
 *  · searchEnuri(q, limit, withLowest) — 에누리 가격비교(price.enuri.com) 실상품.
 *      상품명·최저가·판매처·공식 썸네일·상품 링크. (picks-search.js 와 같은 파서, 검증된 헤더 그대로)
 *  · searchAladin(q, limit)        — 알라딘 통합검색 실도서(표지 이미지·저자·출판사·정가·상품 링크).
 *  · searchOpenLibrary(q, limit)   — 알라딘이 0건일 때만 쓰는 키 없는 표지 소스(해외 도서 위주).
 *
 *  원칙: 없는 상품·가격을 만들지 않는다. 소스가 막히면 ok:false 로 솔직하게 알린다.
 */

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const ENURI_HEADERS = {
  'User-Agent': DEFAULT_UA,
  Accept: 'text/x-component, text/html, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8',
  RSC: '1',
};
const ENURI_SEARCH_URL = (q) => `https://price.enuri.com/search?keyword=${encodeURIComponent(q)}&_rsc=1`;
const ENURI_CATALOG_URL = (id) => `https://price.enuri.com/catalog/${encodeURIComponent(id)}?_rsc=1`;
const ENURI_EXCLUDE_CONDI = /(중고|렌탈|임대|반납|해외구매|전시|리퍼)/;

/** 에누리 상품 링크 — 목록 응답의 link 가 이미 절대주소(https://www.enuri.com/…)인 경우가 있다.
 *  앞에 https://price.enuri.com 을 또 붙이면 'https://price.enuri.comhttps://www.enuri.com/…' 로 깨진다(2026-12-03). */
function absEnuriUrl(link, id) {
  const t = String(link == null ? '' : link).trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^\/\//.test(t)) return 'https:' + t;
  if (/^\//.test(t)) return 'https://price.enuri.com' + t;
  if (t) return 'https://price.enuri.com/' + t.replace(/^\/+/, '');
  return 'https://price.enuri.com/catalog/' + encodeURIComponent(String(id || ''));
}

function cleanText(v) {
  return String(v == null ? '' : v)
    .replace(/\\u0026/g, '&')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function unescapeFlight(s) {
  return String(s || '')
    .replace(/\\"/g, '"')
    .replace(/\\u0026/g, '&');
}

/** start 위치의 '{'부터 짝이 맞는 '}'까지 잘라낸다(문자열 내부 중괄호 무시). */
function extractObject(s, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function jsonAfterKey(text, key) {
  const i = text.indexOf(key);
  if (i < 0) return null;
  const j = text.indexOf('{', i + key.length);
  if (j < 0) return null;
  const blob = extractObject(text, j);
  if (!blob) return null;
  try {
    return JSON.parse(blob);
  } catch (_) {
    return null;
  }
}

async function fetchText(url, headers, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 11000);
  try {
    const res = await fetch(url, { headers: headers || { 'User-Agent': DEFAULT_UA }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ 에누리 */

function parseEnuriList(html, limit) {
  const text = unescapeFlight(html);
  const data = jsonAfterKey(text, '"initProductList":');
  if (!data || !Array.isArray(data.items)) return { items: [], total: 0 };
  const items = [];
  for (const it of data.items) {
    if (!it || it.type === 'ad') continue;
    const name = cleanText(it.name);
    const price = it.priceInfo && Number(it.priceInfo.price);
    const id = String(it.id || '').trim();
    if (!id || !name || !price || price <= 0) continue;
    if (it.isSoldOut || it.isRental) continue;
    if (ENURI_EXCLUDE_CONDI.test(String(it.condiName || ''))) continue;
    const thumb = it.thumbnail || {};
    const rt = it.rating || {};
    items.push({
      id,
      name,
      condi: cleanText(it.condiName),
      listPrice: price,
      image: thumb.imageUrl || thumb.fallbackImageUrl || '',
      url: absEnuriUrl(it.link, id),
      mallCount: Number(it.mallCount) || 0,
      rating: Number(rt.ratingValue) || null,
      reviewCount: Number(rt.reviewCount) || null,
    });
    if (items.length >= limit) break;
  }
  const total = data.listCount && Number(data.listCount.total);
  return { items, total: total || 0 };
}

function parseEnuriLowest(html) {
  const text = unescapeFlight(html);
  const sticky = jsonAfterKey(text, '"initStickyTabsInfo":');
  if (!sticky) return null;
  const price = Number(sticky.price);
  const mall = cleanText(sticky.mallName);
  if (!price || price <= 0) return null;
  return {
    price,
    mall,
    delivery: cleanText(sticky.deliveryText),
    buyUrl: /^https?:\/\//.test(String(sticky.purchaseLink || '')) ? sticky.purchaseLink : '',
  };
}

/**
 * 에누리 실상품 검색.
 * @param {string} q 검색어
 * @param {number} limit 1~10
 * @param {boolean} withLowest 상품 상세까지 읽어 '최저가 판매처'를 붙일지(느려짐)
 */
async function searchEnuri(q, limit, withLowest) {
  const n = Math.min(Math.max(Number(limit) || 6, 1), 10);
  let html;
  try {
    html = await fetchText(ENURI_SEARCH_URL(q), ENURI_HEADERS, 11000);
  } catch (err) {
    return {
      ok: false,
      reason: 'source_unreachable',
      q,
      items: [],
      source: 'enuri',
      sourceName: '에누리 가격비교',
      message: `에누리 가격비교 응답 실패(${err.status || 'network'}). 잠시 뒤 다시 시도해 주세요.`,
    };
  }
  const { items: found, total } = parseEnuriList(html, n);
  if (!found.length) {
    return {
      ok: true,
      q,
      items: [],
      total: total || 0,
      reason: 'no_result',
      source: 'enuri',
      sourceName: '에누리 가격비교',
      message: '실제 판매 중인 상품을 찾지 못했습니다. 상품명을 조금 바꿔 보세요.',
    };
  }
  let details = found.map(() => null);
  if (withLowest) {
    details = await Promise.all(
      found.map(async (it) => {
        try {
          const cat = await fetchText(ENURI_CATALOG_URL(it.id), ENURI_HEADERS, 8000);
          return parseEnuriLowest(cat);
        } catch (_) {
          return null;
        }
      })
    );
  }
  const items = found.map((it, idx) => {
    const d = details[idx];
    const price = d && d.price ? d.price : it.listPrice;
    return {
      name: it.name,
      condi: it.condi,
      price,
      listPrice: it.listPrice,
      seller: (d && d.mall) || (it.mallCount ? `에누리 최저가 (${it.mallCount}개 몰)` : '에누리 최저가'),
      delivery: (d && d.delivery) || '',
      image: it.image,
      url: it.url,
      buyUrl: (d && d.buyUrl) || '',
      mallCount: it.mallCount,
      rating: it.rating,
      reviewCount: it.reviewCount,
      priceVerified: !!(d && d.price),
    };
  });
  return {
    ok: true,
    q,
    items,
    total,
    source: 'enuri',
    sourceName: '에누리 가격비교',
    note: '가격은 에누리 실시간 최저가입니다. 옵션·배송비·쿠폰에 따라 결제 총액이 달라질 수 있습니다.',
  };
}

/* ------------------------------------------------------------------ 알라딘 */

const ALADIN_HEADERS = {
  'User-Agent': DEFAULT_UA,
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'ko-KR,ko;q=0.9',
};

function aladinCover(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.indexOf('//') === 0) return 'https:' + s;
  if (/^https?:\/\//i.test(s)) return s.replace(/^http:/i, 'https:');
  return '';
}

function parseAladin(html, limit) {
  const src = String(html || '');
  const parts = src.split('<div class="ss_book_box"').slice(1);
  const items = [];
  for (const raw of parts) {
    const itemId = (raw.match(/itemId="(\d+)"/) || [])[1] || '';
    /* 표지 마크업이 두 가지다 — 일반 도서(front_cover) · 중고/기타(cover_area_other → i_cover). */
    const coverRaw =
      (raw.match(/<img[^>]*class="front_cover"[^>]*src="([^"]+)"/) || [])[1] ||
      (raw.match(/<img[^>]*src="([^"]+)"[^>]*class="front_cover"/) || [])[1] ||
      (raw.match(/<img[^>]*class="i_cover"[^>]*src="([^"]+)"/) || [])[1] ||
      (raw.match(/<img[^>]*src="([^"]+)"[^>]*class="i_cover"/) || [])[1] ||
      (raw.match(/class="cover_area[^"]*"[\s\S]{0,600}?<img[^>]*src="([^"]+)"/) || [])[1] ||
      '';
    const cover = aladinCover(cleanText(coverRaw).split(' ')[0]);
    const title = cleanText((raw.match(/class="bo3"[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '');
    const sub = cleanText((raw.match(/class="ss_f_g2"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '');
    if (!itemId || !title || !cover) continue;
    const metaLine = (raw.match(/<li>([\s\S]*?\(지은이\)[\s\S]*?)<\/li>/) || [])[1] || '';
    const authors = [];
    const authorRe = /AuthorSearch=[^"]*"[^>]*>([^<]+)<\/a>/g;
    let m;
    while ((m = authorRe.exec(metaLine))) {
      const a = cleanText(m[1]);
      if (a && authors.indexOf(a) < 0) authors.push(a);
    }
    const publisher = cleanText((raw.match(/PublisherSearch=[^>]*>([^<]+)<\/a>/) || [])[1] || '');
    const ym = raw.match(/(\d{4})년\s*(\d{1,2})월/);
    const priceM = raw.match(/<em>([\d,]+)원<\/em>/) || raw.match(/class="ss_p2"[^>]*>([\d,]+)원/);
    items.push({
      id: itemId,
      title: sub ? title + ' · ' + sub.replace(/^[-–]\s*/, '') : title,
      authors: authors.join(', ') || '저자 미상',
      publisher,
      published: ym ? ym[1] + '-' + String(ym[2]).padStart(2, '0') : '',
      price: priceM ? Number(String(priceM[1]).replace(/[^\d]/g, '')) : null,
      image: cover,
      page: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=' + itemId,
      source: '알라딘',
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function searchAladin(q, limit) {
  const n = Math.min(Math.max(Number(limit) || 8, 1), 12);
  const url =
    'https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=' +
    encodeURIComponent(q) +
    '&ViewType=List';
  const html = await fetchText(url, ALADIN_HEADERS, 11000);
  return parseAladin(html, n);
}

/* ------------------------------------------------ Open Library (키 없음 · 해외) */

async function searchOpenLibrary(q, limit) {
  const n = Math.min(Math.max(Number(limit) || 8, 1), 12);
  const url =
    'https://openlibrary.org/search.json?q=' +
    encodeURIComponent(q) +
    '&limit=' +
    n +
    '&fields=title,author_name,cover_i,first_publish_year,publisher';
  const raw = await fetchText(url, { 'User-Agent': DEFAULT_UA, Accept: 'application/json' }, 10000);
  let j = null;
  try {
    j = JSON.parse(raw);
  } catch (_) {
    j = null;
  }
  const docs = (j && Array.isArray(j.docs)) ? j.docs : [];
  return docs
    .filter((d) => d && d.cover_i)
    .map((d) => ({
      id: 'ol' + d.cover_i,
      title: cleanText(d.title || ''),
      authors: (d.author_name || []).join(', ') || '저자 미상',
      publisher: (d.publisher || [])[0] || '',
      published: d.first_publish_year ? String(d.first_publish_year) : '',
      price: null,
      image: 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg',
      page: 'https://openlibrary.org' + String(d.key || ''),
      source: 'Open Library',
    }))
    .slice(0, n);
}

module.exports = {
  searchEnuri,
  searchAladin,
  searchOpenLibrary,
  parseEnuriList,
  parseEnuriLowest,
  parseAladin,
  cleanText,
};
