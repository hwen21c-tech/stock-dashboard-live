'use strict';

/**
 * GET /api/global-radar  🌍 글로벌 이슈 레이더 (이슈 기반 예상)
 * ---------------------------------------------------------------------------
 *  World Monitor(app) 방식의 '지구촌 이슈 → 국내 주식 섹터' 레이더를
 *  유료 Pro 키 없이 **무료 공개 RSS** 만으로 구현한다(0원).
 *
 *  · 캐시: public, s-maxage=900 (15분) — 워커 엣지 캐시가 함께 받는다.
 *  · 원칙(사용자 규칙):
 *      ① 헤드라인·링크·시각은 **실제 피드에서 긁은 값만** 내려준다(하드코딩·가짜 뉴스 금지).
 *      ② 섹터 태그는 표제어 키워드 규칙으로 붙인 **예상(가설)** 이며,
 *         실제 장중 거래대금·체결(팩트)과 섞이지 않게 kind:'issue_hypothesis' 로 구분한다.
 *      ③ 피드를 못 읽으면 ok:false + sources[].ok=false 로 정직하게 알리고 값을 만들지 않는다.
 *
 *  ?n=3~5   이슈 개수(기본 4)
 *  ?debug=1 피드별 수집 통계까지 반환
 */

const { fetchBuffer, sendJson, getQuery } = require('../lib/http');

const CACHE_CONTROL = 'public, s-maxage=900, stale-while-revalidate=1800';

/* ── 무료 공개 피드 (2026-12-08 curl 실측: 전부 HTTP 200 · item 존재) ───────── */
const FEEDS = [
  {
    id: 'bbc-world', name: 'BBC World', lang: 'en', weight: 3,
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
  },
  {
    id: 'bbc-business', name: 'BBC Business', lang: 'en', weight: 3,
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
  },
  {
    id: 'oilprice', name: 'OilPrice', lang: 'en', weight: 3,
    url: 'https://oilprice.com/rss/main',
  },
  {
    id: 'yna-intl', name: '연합뉴스 국제', lang: 'ko', weight: 2,
    url: 'https://www.yna.co.kr/rss/international.xml',
  },
  {
    id: 'yna-economy', name: '연합뉴스 경제', lang: 'ko', weight: 2, globalOnly: true,
    url: 'https://www.yna.co.kr/rss/economy.xml',
  },
];

/* 연합뉴스 경제는 국내 기사가 많다 — '세계 이슈'로 볼 수 있는 말이 있는 기사만 받는다. */
const GLOBAL_HINT_RE = /(글로벌|세계|국제|해외|미국|중국|일본|유럽|\bEU\b|러시아|우크라이나|중동|이란|이스라엘|인도|대만|호르무즈|홍해|수에즈|오펙|\bOPEC\b|연준|\bFOMC\b|관세|수출\s?규제|트럼프|백악관|\bG7\b|\bNATO\b|신흥국|원유|유가|환율|global|world|U\.S\.|China|Europe|Russia|Ukraine|Iran|Israel|Taiwan|India|OPEC|Fed\b|White\s?House|tariff|sanction)/i;
/* 보도자료·게시판·인사 같은 '이슈 아닌' 기사는 섹터 점수가 아주 높을 때만 남긴다. */
const LOW_VALUE_RE = /(\[게시판\]|\[포토\]|\[표\]|\[일지\]|\[부고\]|인사말|인사\s?발표|채용|공모|수상|협약|출시\s?행사|간담회|세미나|설명회|박람회|전시회)/;

/* ── 표제어 → 국내 섹터 태그 (규칙 기반 예상) ───────────────────────────────── */
const SECTOR_RULES = [
  { tag: '해운·물류', w: 9,
    re: /(해운|운임|선박|항만|물류|홍해|수에즈|호르무즈|파나마\s?운하|shipping|freight|vessel|cargo|red\s?sea|suez|hormuz|panama\s?canal|port\s?(?:closure|strike))/i },
  { tag: '정유·에너지', w: 9,
    re: /(원유|유가|정유|오펙|\bOPEC\b|천연가스|\bLNG\b|에너지\s?안보|oil\s?price|crude|refiner|petroleum|natural\s?gas)/i },
  { tag: '반도체·소부장', w: 9,
    re: /(반도체|메모리|디램|\bD램\b|\bHBM\b|파운드리|엔비디아|TSMC|마이크론|semiconductor|chip\s?(?:export|ban|war|shortage)|nvidia|micron|foundry)/i },
  { tag: '방산', w: 8,
    re: /(방산|무기\s?수출|미사일|전쟁|분쟁|군사\s?충돌|긴장\s?고조|북한|우크라이나|이스라엘|중동\s?확전|defen[cs]e\s?(?:deal|contract|export)|missile|airstrike|war(?:fare)?|military)/i },
  { tag: '금리·환율', w: 8,
    re: /(금리|연준|FOMC|국채|달러\s?인덱스|환율|인플레이션|물가\s?상승|긴축|완화|rate\s?(?:cut|hike)|federal\s?reserve|treasury\s?yield|dollar|inflation)/i },
  { tag: '관세·통상', w: 8,
    re: /(관세|무역\s?협상|수출\s?규제|수입\s?규제|제재|보복\s?관세|통상\s?마찰|tariff|trade\s?(?:war|deal|talks)|sanction|export\s?control)/i },
  { tag: '2차전지', w: 7,
    re: /(2차전지|배터리|리튬|전기차|양극재|음극재|battery|lithium|electric\s?vehicle|\bEV\b)/i },
  { tag: '자동차', w: 6,
    re: /(자동차|완성차|현대차|기아|부품사|automaker|car\s?maker|auto\s?sales)/i },
  { tag: '바이오', w: 6,
    re: /(백신|감염병|조류독감|바이오|제약|임상|신약|vaccine|outbreak|bird\s?flu|pharma)/i },
  { tag: 'AI·전력', w: 7,
    re: /(인공지능|\bAI\b|데이터센터|전력\s?수요|변압기|data\s?cent(?:er|re)|power\s?(?:demand|grid)|electricity)/i },
  { tag: '원자재·비철', w: 6,
    re: /(구리|알루미늄|니켈|철광석|원자재|광산|copper|aluminium|aluminum|nickel|iron\s?ore|commodit)/i },
  { tag: '식품·곡물', w: 5,
    re: /(밀\s?가격|옥수수|대두|곡물|식량\s?안보|wheat|corn|soybean|grain|food\s?(?:price|crisis))/i },
  { tag: '친환경·태양광', w: 5,
    re: /(태양광|풍력|재생에너지|탄소\s?중립|solar|wind\s?power|renewable|carbon)/i },
  { tag: '보안·사이버', w: 5,
    re: /(해킹|사이버|랜섬웨어|개인정보\s?유출|cyber|ransomware|data\s?breach)/i },
  { tag: '가상자산', w: 4,
    re: /(비트코인|암호화폐|가상자산|bitcoin|crypto)/i },
  { tag: '공급망·중국', w: 6,
    re: /(공급망|수출\s?통제|중국\s?경제|대만\s?해협|supply\s?chain|china\s?(?:economy|stimulus)|taiwan\s?strait)/i },
  { tag: '여행·소비', w: 3,
    re: /(관광|면세|카지노|여행\s?수요|tourism|duty\s?free|travel\s?demand)/i },
];

const ENTITY_RE = /(&lt;|&gt;|&quot;|&#39;|&nbsp;|&amp;|<!\[CDATA\[|\]\]>)/g;
const TAG_RE = /<[^>]+>/g;

function strip(s) {
  return String(s == null ? '' : s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(TAG_RE, ' ')
    .replace(ENTITY_RE, (m) => ({
      '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&amp;': '&', '<![CDATA[': '', ']]>': '',
    }[m] || ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function field(item, tag) {
  const m = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i').exec(item);
  return m ? strip(m[1]) : '';
}

/* KST 표기 — 워커 런타임에 로캘 포맷터가 없어도 되게 직접 계산한다. */
function kstParts(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, '0');
  return {
    label: p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()),
    date: d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()),
    hhmm: p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()),
  };
}

function sectorsFor(text) {
  const out = [];
  for (const r of SECTOR_RULES) {
    if (r.re.test(text) && out.indexOf(r.tag) < 0) out.push(r.tag);
    if (out.length >= 3) break;
  }
  return out;
}

function scoreFor(text) {
  let w = 0;
  for (const r of SECTOR_RULES) if (r.re.test(text)) w = Math.max(w, r.w);
  return w;
}

/* 표제어 앞부분 24자로 중복 기사(같은 사건 여러 매체)를 묶는다. */
function dedupeKey(title) {
  return String(title).replace(/[^0-9A-Za-z가-힣]/g, '').slice(0, 24);
}

async function readFeed(feed) {
  const started = Date.now();
  try {
    const buf = await fetchBuffer(feed.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FoxRadar/1.0; +https://foxsignal-app.pages.dev)',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
      timeout: 8000,
    });
    const xml = buf.toString('utf8').slice(0, 160000);
    const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    const items = [];
    for (const b of blocks.slice(0, 40)) {
      let title = field(b, 'title');
      let link = field(b, 'link');
      if (!link) {
        const g = /<guid[^>]*>([\s\S]*?)<\/guid>/i.exec(b);
        link = g ? strip(g[1]) : '';
      }
      const pub = field(b, 'pubDate') || field(b, 'dc:date') || field(b, 'updated');
      const src = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(b);
      let publisher = src ? strip(src[1]) : '';
      /* Google 뉴스 제목은 "제목 - 언론사" 꼴이다 — 언론사를 떼어 출처로 옮긴다. */
      const dash = /^([\s\S]+) - ([^-]{2,20})$/.exec(title);
      if (dash) {
        if (!publisher) publisher = dash[2].trim();
        if (!publisher || dash[2].trim() === publisher) title = dash[1].trim();
      }
      const desc = field(b, 'description').slice(0, 240);
      const t = pub ? Date.parse(pub) : NaN;
      items.push({
        title,
        link,
        desc,
        ts: Number.isFinite(t) ? t : null,
        publishedRaw: pub,
        publisher: publisher || feed.name,
        feedId: feed.id,
        feedName: feed.name,
        lang: feed.lang,
      });
    }
    return { feed: feed.id, name: feed.name, ok: items.length > 0, count: items.length, ms: Date.now() - started, items };
  } catch (e) {
    return { feed: feed.id, name: feed.name, ok: false, count: 0, ms: Date.now() - started, error: String((e && e.message) || e).slice(0, 120), items: [] };
  }
}

module.exports = async function globalRadar(req, res) {
  const q = getQuery(req) || {};
  const want = Math.min(5, Math.max(3, Number(q.n) || 4));
  const now = Date.now();

  const results = await Promise.all(FEEDS.map(readFeed));
  const all = [];
  for (const r of results) {
    const feed = FEEDS.find((f) => f.id === r.feed) || {};
    for (const it of r.items) {
      if (!it.title || !it.link) continue;
      if (!/^https?:\/\//i.test(it.link)) continue;
      const ageMin = it.ts ? Math.max(0, Math.round((now - it.ts) / 60000)) : null;
      /* 3일(4,320분)보다 오래된 기사는 '오늘의 이슈'가 아니다. */
      if (ageMin != null && ageMin > 4320) continue;
      /* 국내 피드는 세계 이슈로 볼 수 있는 말이 있을 때만 받는다. */
      if (feed.globalOnly && !GLOBAL_HINT_RE.test(it.title + ' ' + it.desc)) continue;
      /* 섹터 태그는 표제어 기준이 우선 — 설명문에만 걸린 키워드는 약하게(4점) 본다. */
      let sectors = sectorsFor(it.title);
      let kw = sectors.length ? scoreFor(it.title) : 0;
      if (!sectors.length) {
        sectors = sectorsFor(it.desc);
        if (sectors.length) kw = 4;
      }
      /* 보도자료·게시판 꼴은 강한 섹터 신호(9점)일 때만 통과 */
      if (LOW_VALUE_RE.test(it.title) && kw < 9) continue;
      const recency = ageMin == null ? 0 : (ageMin <= 180 ? 8 : ageMin <= 720 ? 5 : ageMin <= 1440 ? 2 : 0);
      all.push({ ...it, ageMin, sectors, kw, score: kw + recency, feedWeight: feed.weight || 1 });
    }
  }

  /* 섹터 태그가 안 붙은 기사는 '국내 주식 연관' 근거가 없으므로 뒤로 밀린다. */
  all.sort((a, b) => (b.score - a.score) || ((a.ageMin == null ? 9999 : a.ageMin) - (b.ageMin == null ? 9999 : b.ageMin)));

  const picked = [];
  const seen = new Set();
  const perTag = new Map();
  const perFeed = new Map();
  const pick = (it) => {
    const key = dedupeKey(it.title);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    const primary = it.sectors[0] || '';
    if (primary) perTag.set(primary, (perTag.get(primary) || 0) + 1);
    perFeed.set(it.feedId, (perFeed.get(it.feedId) || 0) + 1);
    picked.push(it);
    return true;
  };
  for (const it of all) {
    if (picked.length >= want) break;
    if (it.kw < 6) continue;                                    /* 약한 신호는 1차에서 뺌 */
    const primary = it.sectors[0] || '';
    if (primary && (perTag.get(primary) || 0) >= 2) continue;    /* 같은 섹터 3건 독점 방지 */
    if ((perFeed.get(it.feedId) || 0) >= 2) continue;            /* 한 피드 독점 방지 */
    pick(it);
  }
  /* 3건을 못 채우면 약한 신호·피드 중복 허용으로 보충한다(빈 박스보다는 낫다). */
  if (picked.length < Math.min(3, want)) {
    for (const it of all) {
      if (picked.length >= Math.min(3, want)) break;
      pick(it);
    }
  }

  const items = picked.map((it, i) => {
    const k = it.ts ? kstParts(it.ts) : null;
    return {
      rank: i + 1,
      title: it.title,
      link: it.link,
      source: it.publisher || it.feedName,
      feed: it.feedName,
      publishedKst: k ? k.label : '',
      publishedDate: k ? k.date : '',
      publishedAt: it.ts ? new Date(it.ts).toISOString() : null,
      ageMin: it.ageMin,
      ageText: it.ageMin == null ? '' : (it.ageMin < 60 ? it.ageMin + '분 전' : Math.round(it.ageMin / 60) + '시간 전'),
      sectors: it.sectors,
      sectorTags: it.sectors.map((s) => '[' + s + ']').join(' '),
      // 예상(가설) 문구 — 수치·등락을 만들지 않는다.
      hypothesis: it.sectors.length
        ? '국내 ' + it.sectors.slice(0, 2).join('·') + ' 관련주에 관심이 붙을 수 있다는 예상(가설) — 실제 체결·거래대금과 다름'
        : '섹터 연결이 약한 일반 뉴스 — 오늘 테마 판단에는 참고만',
    };
  });

  const ok = items.length > 0;
  const nowK = kstParts(now);
  const body = {
    ok,
    kind: 'issue_hypothesis',
    label: '🌍 글로벌 레이더 (이슈 기반 예상)',
    badge: '이슈 기반 예상(가설) · 실제 체결 아님',
    generatedAt: new Date(now).toISOString(),
    generatedAtKst: nowK.label,
    cacheSec: 900,
    count: items.length,
    items,
    sources: results.map((r) => ({ id: r.feed, name: r.name, ok: r.ok, count: r.count, ms: r.ms, error: r.error })),
    note:
      '헤드라인·링크·시각은 무료 공개 RSS에서 실제로 긁은 값입니다. 섹터 태그와 영향 문구는 표제어 키워드 규칙으로 붙인 "이슈 기반 예상(가설)"이며 ' +
      '실제 장중 거래대금·체결·수급(팩트)과 섞이지 않습니다. 투자 판단의 근거로 쓰지 마세요.',
  };
  if (!ok) {
    body.reason = 'feeds_empty';
    body.message = '글로벌 피드를 읽지 못했습니다 — 잠시 뒤 다시 시도해 주세요(값을 만들어 채우지 않습니다).';
  }
  if (q.debug === '1') {
    body.debug = { feedsTried: FEEDS.length, candidates: all.length };
  }
  return sendJson(res, 200, body, ok ? CACHE_CONTROL : 'no-store');
};

module.exports.FEEDS = FEEDS;
module.exports.SECTOR_RULES = SECTOR_RULES;
module.exports.sectorsFor = sectorsFor;
