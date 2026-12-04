#!/usr/bin/env node
/* 🦊 폭스 컴퍼니 단위 검증 케이스 (네트워크 0 — 전역 fetch 를 스텁으로 바꾼다)
 *
 *   node scripts/fox_unit_cases.cjs research   → 리서치 '동일 상품 블로그 N개'
 *   node scripts/fox_unit_cases.cjs review     → 체험단 '배송형 10개 · 얼굴노출 없음'
 *
 * verify_fox_company.py 가 이 출력(JSON)을 읽어 PASS/FAIL 을 판단한다.
 */
const path = require('path');
const MOD = path.join(__dirname, '..', 'lib', 'fox-company-v3.js');

/* ── 공통 유틸 ─────────────────────────────────────────── */
const makeRes = () => ({
  statusCode: 0, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  end(b) { try { this.body = JSON.parse(b); } catch (e) { this.body = { raw: String(b).slice(0, 200) }; } },
});
function req() { return { url: '/api/company-task', headers: { host: 'localhost:8787' }, socket: {} }; }

function jsonRes(obj) {
  return { ok: true, status: 200, text: async () => JSON.stringify(obj), json: async () => obj };
}
function htmlRes(html) {
  return { ok: true, status: 200, text: async () => html, json: async () => ({}) };
}
function notFound() {
  return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
}

async function runWrite(mod, body, keyConfigured) {
  const res = makeRes();
  await mod.handle(req(), res, body, !!keyConfigured);
  return res.body;
}

/* ── 1) 리서치: 실측 상품 1개 → 같은 상품 블로그만 ───────── */
const PRODUCT_NAME = '빅토리아 나눔접시 중 3P 세트';
const BLOG_MATCH = [
  '빅토리아 나눔접시 중 후기', '빅토리아 나눔접시 3P 세트 사용기', '나눔접시 빅토리아 대접 비교',
  '빅토리아 나눔접시 중 실제 사용 2주', '나눔접시 빅토리아 중 사이즈 리뷰',
];
const BLOG_OTHER = ['실리콘 이유식 그릇 후기', '아기 젖소독기 사용기', '육아템 수납함 추천'];

function naverItem(i, title, blog) {
  return '<div data-template-id="ugcItem"><a href="https://blog.naver.com/' + blog + '/' + (1000 + i) + '">' +
    '<span class="sds-comps-text text-type-headline1">' + title + '</span>' +
    '<span class="sds-comps-text text-type-body1">' + title + ' 후기 요약입니다</span>' +
    '<span class="sds-comps-text profile-info-title-text">' + blog + '</span></a></div>';
}

async function caseResearch() {
  let matchCount = 5;
  const calls = { enuri: [], naver: [] };
  global.fetch = async (url) => {
    const u = String(url);
    if (u.indexOf('price.enuri.com/search') >= 0) {
      calls.enuri.push(decodeURIComponent((u.match(/keyword=([^&]*)/) || [])[1] || ''));
      const body = 'self.__next_f.push([1,"' + JSON.stringify({
        initProductList: {
          items: [{ id: '778899', name: PRODUCT_NAME, priceInfo: { price: 24900 }, link: '/catalog/778899', mallCount: 14,
            thumbnail: { imageUrl: 'https://img.test/p.jpg' }, rating: { ratingValue: 4.7, reviewCount: 152 }, condiName: '새상품' }],
          listCount: { total: 1 },
        },
      }).replace(/"/g, '\\"') + '"]);';
      return htmlRes(body);
    }
    if (u.indexOf('price.enuri.com/catalog') >= 0) return htmlRes('');
    if (u.indexOf('search.naver.com') >= 0) {
      const q = decodeURIComponent((u.match(/query=([^&]*)/) || [])[1] || '');
      calls.naver.push(q);
      const same = /빅토리아|나눔접시/.test(q);
      const titles = same ? BLOG_MATCH.slice(0, matchCount) : BLOG_OTHER;
      return htmlRes(titles.map((t, i) => naverItem(i, t, 'blog' + i)).join(''));
    }
    if (u.indexOf('m.blog.naver.com') >= 0) {
      const long = '본문 내용입니다. '.repeat(60);
      return htmlRes('<html><head><title>테스트 블로그 글 : 네이버 블로그</title></head><body><div class="se-main-container"><p>' + long + '</p></div></body></html>');
    }
    return notFound();
  };
  const mod = require(MOD);
  const out = {};
  out.full = await runWrite(mod, { action: 'write', dept: 'research', task: '인기 주방템 1개 고르고 동일 제품 블로그 5개 딥서치' }, false);
  out.fullCalls = JSON.parse(JSON.stringify(calls));
  matchCount = 2;
  calls.naver.length = 0;
  out.short = await runWrite(mod, { action: 'write', dept: 'research', task: '빅토리아 나눔접시 상품 1개 고르고 그 제품 블로그 4개 정리' }, false);
  out.shortCalls = JSON.parse(JSON.stringify(calls));
  const pick = (r) => {
    const rep = (r && r.report) || {};
    const secs = rep.sections || [];
    const prod = secs.filter((x) => /실측 상품 1개/.test(x.heading))[0] || null;
    const blog = secs.filter((x) => /블로그/.test(x.heading))[0] || null;
    return {
      ok: !!r && r.ok, cat: r && r.artifact && r.artifact.cat,
      prodHeading: prod ? prod.heading : '', prodBullets: prod ? prod.bullets : [],
      blogHeading: blog ? blog.heading : '', blogBullets: blog ? blog.bullets : [],
      cautions: rep.cautions || [], title: rep.title,
    };
  };
  /* 🎯 'N건 중 M건' 개수 파서 — 뒤 숫자(M)가 목표. 검색 풀은 N*3(최소 15) */
  const counts = {
    mid3: mod.researchBlogCount('동일 제품 블로그 5건 중 3건'),
    mid5: mod.researchBlogCount('동일 제품 블로그 5건 중 5건'),
    midE3: mod.researchBlogCount('동일 제품 블로그 5개 중에 3개'),
    plain3: mod.researchBlogCount('블로그 3개 정리'),
    poolMid3: mod.researchBlogPool('동일 제품 블로그 5건 중 3건'),
    poolMid5: mod.researchBlogPool('동일 제품 블로그 5건 중 5건'),
  };
  console.log(JSON.stringify({ full: pick(out.full), fullCalls: out.fullCalls, short: pick(out.short), shortCalls: out.shortCalls, counts }));
}

/* ── 2) 체험단: 배송형 10건 · 얼굴노출 없음 → 동탄 없음 ───── */
function reviewCampaigns() {
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const day = (n) => {
    const d = new Date(Date.now() + 9 * 3600 * 1000 + n * 86400000);
    return d.toISOString().slice(0, 10);
  };
  const items = [];
  let id = 0;
  const push = (o) => { id += 1; items.push(Object.assign({ id: String(9000 + id), platformName: '테스트플랫폼', category: '기타', categoryRaw: '기타',
    media: '블로그', applicants: 100, capacity: 10, deadline: day(5), announce: day(7), dday: '5 일 남음', city: null,
    offer: '제공내역', applyUrl: 'https://example.com/a' + id, url: 'https://example.com/a' + id,
    flags: { aiBanned: null, extraCost: null, visitRequired: false, faceRequired: null } }, o)); };
  for (let i = 0; i < 12; i++) push({ title: '배송형 캠페인 ' + (i + 1), type: '배송형' });
  for (let i = 0; i < 3; i++) push({ title: '배송형 얼굴노출 캠페인 ' + (i + 1), type: '배송형', flags: { aiBanned: null, extraCost: null, visitRequired: false, faceRequired: true } });
  push({ title: '동탄 방문형 눈썹 1', type: '방문형', flags: { aiBanned: null, extraCost: null, visitRequired: true, faceRequired: null } });
  push({ title: '동탄 방문형 음악학원', type: '방문형', flags: { aiBanned: null, extraCost: null, visitRequired: true, faceRequired: null } });
  push({ title: '동탄 4인 가족 카페 체험', type: '방문형', flags: { aiBanned: null, extraCost: null, visitRequired: true, faceRequired: null } });
  push({ title: '동탄 다이빙 체험단', type: '방문형', flags: { aiBanned: null, extraCost: null, visitRequired: true, faceRequired: null } });
  push({ title: '배송형 자부담 캠페인', type: '배송형', flags: { aiBanned: null, extraCost: true, visitRequired: false, faceRequired: null } });
  return { meta: { collectedAt: new Date().toISOString(), date: today }, campaigns: items };
}

async function caseReview() {
  const data = reviewCampaigns();
  global.fetch = async (url) => {
    const u = String(url);
    if (u.indexOf('revu-campaigns.json') >= 0) return jsonRes(data);
    if (u.indexOf('company-task') >= 0) return jsonRes({ ok: true });
    return notFound();
  };
  const mod = require(MOD);
  const task = '체험단 리스트 10개, 배송형이고 얼굴노출 안되는 조건으로 뽑아줘';
  const r = await runWrite(mod, { action: 'write', dept: 'review', task }, false);
  const rep = (r && r.report) || {};
  const picks = (r && r.picks) || [];
  const text = JSON.stringify({ report: rep, picks: picks.map((p) => ({ title: p.title, type: p.type, why: p.why, applyLine: p.applyLine, face: p.flags && p.flags.faceRequired })) });
  console.log(JSON.stringify({
    ok: !!(r && r.ok),
    count: picks.length,
    types: Array.from(new Set(picks.map((p) => p.type || ''))),
    faceRequired: picks.filter((p) => p.flags && p.flags.faceRequired === true).length,
    hasDongtan: /동탄/.test(text),
    hasFamilyPhrase: /4인 가족|초등·유아|초등학생|유아를 키우/.test(text),
    title: rep.title,
    headings: (rep.sections || []).map((x) => x.heading),
    summary: rep.summary || [],
    applyLines: picks.slice(0, 2).map((p) => p.applyLine),
  }));
}

/* ── 2-b) 체험단 키워드: '한우 배송형 체험단 찾아줘' → 한우만 · 디젤 클리너 0 · 없으면 솔직히 0건 ── */
function reviewKwCampaigns() {
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const day = (n) => new Date(Date.now() + 9 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
  const items = [];
  let id = 0;
  const push = (o) => { id += 1; items.push(Object.assign({ id: String(8000 + id), platformName: '테스트플랫폼', category: '기타', categoryRaw: '기타',
    media: '블로그', applicants: 100, capacity: 10, deadline: day(5), announce: day(7), dday: '5 일 남음', city: null,
    offer: '제공내역', applyUrl: 'https://example.com/k' + id, url: 'https://example.com/k' + id, keywords: [],
    flags: { aiBanned: null, extraCost: null, visitRequired: false, faceRequired: null } }, o)); };
  /* 마감이 가장 급한 '디젤 클리너' — 키워드가 없으면 1등으로 뽑히던 함정 */
  push({ title: '디젤 클리너 1개', type: '배송형', deadline: day(2), dday: '2 일 남음', offer: '디젤 클리너 1개' });
  push({ title: '[ 우마음 나인 ] 한우 투뿔 골드프라임 선물세트', type: '배송형', deadline: day(4), dday: '4 일 남음',
    offer: '[우마음 나인] 한우 투뿔 골드프라임 선물세트', keywords: ['한우', '선물세트'] });
  push({ title: '한우사골곰탕 1kg 1개', type: '배송형', deadline: day(3), dday: '3 일 남음', offer: '한우사골곰탕 1kg' });
  push({ title: '[ 바른한상 ] 1등급 한우 골라담기', type: '배송형', deadline: day(5), dday: '5 일 남음',
    offer: '1등급 한우 골라담기', keywords: ['한우'] });
  push({ title: '한우 파인다이닝 코스 요리 2인', type: '방문형', deadline: day(6), dday: '6 일 남음',
    flags: { aiBanned: null, extraCost: null, visitRequired: true, faceRequired: null } });
  /* 제목에는 '캠핑'이 없고 필수 키워드에만 있는 캠페인 — keywords 필드 매칭 검사 */
  push({ title: '벤딕트 선풍기', type: '배송형', deadline: day(4), dday: '4 일 남음', offer: '선풍기 1개', keywords: ['캠핑'] });
  for (let i = 0; i < 8; i++) push({ title: '배송형 캠페인 ' + (i + 1), type: '배송형', deadline: day(6), dday: '6 일 남음' });
  return { meta: { collectedAt: new Date().toISOString(), date: today }, campaigns: items };
}

async function caseReviewKeywords() {
  const data = reviewKwCampaigns();
  global.fetch = async (url) => {
    const u = String(url);
    if (u.indexOf('revu-campaigns.json') >= 0) return jsonRes(data);
    return notFound();
  };
  const mod = require(MOD);
  const T_HANWOO = '한우 배송형 체험단 찾아줘';
  const T_PLAIN = '배송형 체험단 찾아줘';
  const picksOf = (r) => ((r && r.picks) || []).map((p) => ({ title: p.title, type: p.type, url: p.url }));
  const rep = (r) => (r && r.report) || {};
  /* ① 규칙 파서 키워드 */
  const riHanwoo = mod.reviewIntent(T_HANWOO);
  const riConds = mod.reviewIntent('체험단 리스트 10개, 배송형이고 얼굴노출 안되는 조건으로 뽑아줘');
  /* ② 규칙 경로 — AI 없이도 한우만 */
  const r1 = await runWrite(mod, { action: 'write', dept: 'review', task: T_HANWOO }, false);
  /* ③ AI 경로 — 지시문에 키워드가 없어도 AI 가 읽은 키워드로 거른다(캐시에 stub 주입) */
  const aiStub = await mod.extractIntentWithAI('review', T_PLAIN, {
    fresh: true,
    stub: { ok: true, text: JSON.stringify({ type: '배송형', count: 5, keywords: ['한우'], noFaceExposure: false }), model: 'stub' },
  });
  const r2 = await runWrite(mod, { action: 'write', dept: 'review', task: T_PLAIN }, false);
  /* ④ 키워드 0건 — 엉뚱한 상품으로 채우지 않고 솔직히 0건 */
  const r3 = await runWrite(mod, { action: 'write', dept: 'review', task: '골프 배송형 체험단 찾아줘' }, false);
  /* ⑤ 유형 조건이 키워드와 겹쳐 0건일 때 — 키워드만 보면 몇 건인지 밝힌다 */
  const r4 = await runWrite(mod, { action: 'write', dept: 'review', task: '캠핑 방문형 2개 체험단' }, false);
  const norm = mod.normalizeAIIntent('review', { type: '배송형', count: 3, keywords: ['한우', ' 선물세트 ', ''] });
  console.log(JSON.stringify({
    riHanwoo: { keywords: riHanwoo.keywords, type: riHanwoo.type, explicit: riHanwoo.explicit },
    riConds: { keywords: riConds.keywords, type: riConds.type, wantN: riConds.wantN },
    aiOk: { ok: aiStub.ok, keywords: (aiStub.intent || {}).keywords, type: (aiStub.intent || {}).type },
    norm: norm.keywords,
    r1: { ok: !!r1.ok, picks: picksOf(r1), headline: rep(r1).headline, kw: ((r1.data || {}).filters || {}).keywords },
    r2: { ok: !!r2.ok, picks: picksOf(r2), headline: rep(r2).headline, kw: ((r2.data || {}).filters || {}).keywords },
    r3: { ok: !!r3.ok, picks: picksOf(r3), headline: rep(r3).headline, summary: rep(r3).summary || [], sections: (rep(r3).sections || []).map((x) => ({ heading: x.heading, bullets: x.bullets })), total: (r3.data || {}).total, liveAll: (r3.data || {}).liveAll, aiReason: r3.aiReason },
    r4: { ok: !!r4.ok, picks: picksOf(r4), headline: rep(r4).headline, keywordLive: (r4.data || {}).keywordLive, sections: (rep(r4).sections || []).map((x) => ({ heading: x.heading, bullets: x.bullets })) },
  }));
}

/* ── 3) 리서치: '경제·재테크 아이템 3개, 각 블로그 5개' — 쇼핑 안 감 · 무관한 글 0 ── */
async function caseTopics() {
  const TOPIC_TASK = '경제, 재테크 아이템으로 쓸만한 아이템 3개, 그리고 각 아이템에 대해 블로그 5개 선정해줘';
  const NEWS = [
    '연말정산 환급 늘리는 절세 전략 - 한경',
    '청약 통장 금리 비교 2026 - 매경',
    'ETF 배당 투자 시작 방법 - 서울경제',
  ];
  const UNRELATED = ['필라테스 스트레칭 루틴 공유', '아기 카시트 설치 후기'];
  const calls = { enuri: [], naver: [] };
  global.fetch = async (url) => {
    const u = String(url);
    if (u.indexOf('news.google.com/rss') >= 0) {
      const items = NEWS.map((t, i) => '<item><title>' + t + '</title><link>https://news.test/' + i +
        '</link><pubDate>Wed, 03 Dec 2026 10:00:00 GMT</pubDate><source>테스트뉴스</source></item>').join('');
      return htmlRes('<rss><channel>' + items + '</channel></rss>');
    }
    if (u.indexOf('price.enuri.com') >= 0) { calls.enuri.push(u); return htmlRes(''); }
    if (u.indexOf('search.naver.com') >= 0) {
      const q = decodeURIComponent((u.match(/query=([^&]*)/) || [])[1] || '');
      calls.naver.push(q);
      const tok = q.split(' ').filter(Boolean);
      const tag = 'q' + Math.abs(Array.from(q).reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 100000;
      const rel = [0, 1, 2, 3, 4].map((i) => (tok[0] || q) + ' ' + (tok[1] || '') + ' 활용 후기 ' + (i + 1));
      return htmlRes(rel.concat(UNRELATED).map((t, i) => naverItem(i, t, 'blog-' + tag + '-' + i)).join(''));
    }
    if (u.indexOf('blog.naver.com') >= 0) {
      const long = '본문 내용입니다. '.repeat(60);
      return htmlRes('<html><head><title>테스트 블로그 글 : 네이버 블로그</title></head><body><div class="se-main-container"><p>' + long + '</p></div></body></html>');
    }
    return notFound();
  };
  const mod = require(MOD);
  const r = await runWrite(mod, { action: 'write', dept: 'research', task: TOPIC_TASK }, false);
  /* 에누리 실측 URL — 목록 응답 link 가 이미 절대주소여도 접두어를 또 붙이지 않는다 */
  const SHOP = require(path.join(__dirname, '..', 'lib', 'shop-search.js'));
  global.fetch = async (url) => {
    const u = String(url);
    if (u.indexOf('price.enuri.com/search') >= 0) {
      const body = 'self.__next_f.push([1,"' + JSON.stringify({
        initProductList: {
          items: [{ id: '123', name: '테스트 상품', priceInfo: { price: 9900 },
            link: 'https://www.enuri.com/move/Redirect.jsp?type=ex&cmd=move_30757401164&pl_no=30757401164', mallCount: 3 }],
          listCount: { total: 1 },
        },
      }).replace(/"/g, '\\"') + '"]);';
      return htmlRes(body);
    }
    return notFound();
  };
  const en = await SHOP.searchEnuri('테스트 상품', 1, false);
  const enUrl = ((en && en.items && en.items[0] && en.items[0].url) || '');
  /* 같은 상품 블로그 필터 — '유튜브'·'된다' 같은 일반어 하나로는 통과하지 않는다 */
  const dive = { items: [
    { title: '한국경제신문사 친절한 성 기자의 유튜브 재테크 서평', snippet: '', blogName: 'a' },
    { title: '필라테스 스트레칭 유튜브 추천', snippet: '된다 있다', blogName: 'b' },
    { title: '아기 카시트 유튜브 후기', snippet: '', blogName: 'c' },
    { title: '유튜브 재테크 채널 고르는 법', snippet: '', blogName: 'd' },
  ] };
  const kept = mod.sameProductBlogs(dive, '한국경제신문사 친절한 성 기자의 유튜브 재테크').map((x) => x.title);
  /* 상품명 전체로 판정 — 스펙 말(무타공·클립형)만 겹치는 다른 제품은 빠진다 */
  const leak = { items: [
    { title: '책상 가방걸이, 무타공 클립형 설치 후기', snippet: '', blogName: 'x' },
    { title: '홈캠 무타공 천장 설치 꿀팁(더블클릭 활용)', snippet: '', blogName: 'y' },
    { title: '코지템 디베르 행주 거치대 실사용 후기', snippet: '키친타월 걸이', blogName: 'z' },
  ] };
  const kept2 = mod.sameProductBlogs(leak, '코지템 디베르 행주 키친타월 거치대 무타공 클립형').map((x) => x.title);
  const rep = (r && r.report) || {};
  const secs = rep.sections || [];
  const topicSecs = secs.filter((s) => /소재 \d/.test(s.heading || ''));
  const blogLines = (s) => (s.bullets || []).filter((b) => /^\d+\)/.test(b));
  console.log(JSON.stringify({
    ok: !!(r && r.ok),
    wantsProduct: mod.wantsProductResearch(TOPIC_TASK),
    plan: mod.topicBlogPlan(TOPIC_TASK),
    enuriCalls: calls.enuri.length,
    naverQueries: calls.naver,
    title: rep.title, headline: rep.headline,
    summary: rep.summary || [],
    topicCount: topicSecs.length,
    perTopic: topicSecs.map((s) => ({ heading: s.heading, n: blogLines(s).length, bullets: s.bullets })),
    hasUnrelated: /필라테스|카시트/.test(JSON.stringify(rep)),
    artText: (r && r.artifact) ? '' : '',
    deliverable: (rep.deliverable && rep.deliverable.text) || '',
    enUrl,
    enDoublePrefix: /enuri\.comhttps?:\/\//i.test(enUrl),
    kept,
    kept2,
  }));
}

/* ── 4) 비서: '매주 목요일 오전 10시 주간회의 넣어줘' — 미리보기 8주치 안내 → 실쓰기 8건 → 재시도 중복 ── */
const WORK_ROW = () => ({
  code: 'work_dashboard_v3',
  data: { j: JSON.stringify({ v: 4, nid: 400, ev: [], td: [] }) },
  updated_at: '2026-12-04T00:00:00.000Z',
});

async function caseSecretary() {
  const store = WORK_ROW();
  let puts = 0, gets = 0;
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.indexOf('/rest/v1/family_sync') >= 0) {
      if (opts && opts.method === 'POST' && typeof opts.body === 'string' && opts.body.indexOf('[') === 0) {
        const row = JSON.parse(opts.body)[0];
        /* 업무 대시보드 행만 반영 — 산출물함 같은 다른 행은 그대로 둔다 */
        if (row.code === 'work_dashboard_v3' && row.data && typeof row.data === 'object' && row.data.j) {
          puts += 1;
          store.code = row.code; store.data = row.data; store.updated_at = row.updated_at;
        }
        return jsonRes([]);
      }
      gets += 1;
      return jsonRes([store]);
    }
    return notFound();
  };
  const mod = require(MOD);
  const TASK = '매주 목요일 오전 10시 주간회의 넣어줘';
  /* ① 미리보기 — 0건 쓰기, 8주치 안내 */
  const dry = await runWrite(mod, { action: 'dept_add', text: TASK }, false);
  const dryPuts = puts;
  /* ② 실제 쓰기 (confirm:true) */
  const real = await runWrite(mod, { action: 'dept_add', text: TASK, confirm: true }, false);
  const doc = JSON.parse(store.data.j || JSON.stringify({ v: 4, nid: 400, ev: [], td: [] }));
  const evAfter = doc.ev.map((e) => ({ id: e.id, date: e.date, time: e.time, title: e.title, src: e.src }));
  /* ③ 다시 넣기 — 8회 모두 중복(확인 게이트 통과) */
  const again = await runWrite(mod, { action: 'dept_add', text: TASK, confirm: true }, false);
  /* ④ 규칙 파서 직접 — '목욜' 축약 · 요일 계산 */
  const parse = mod.parseWhen('매주 목욜 2시 주간회의 잡아줘');
  const today = new Date(Date.now() + 9 * 3600 * 1000);
  const thuDiff = (4 - today.getUTCDay() + 7) % 7;
  const expectFirst = new Date(today.getTime() + thuDiff * 86400000).toISOString().slice(0, 10);
  /* ⑤ AI 의도 — 실패 폴백 / 성공 주입 */
  const aiFail = await mod.extractIntentWithAI('secretary', '매주 목욜 2시 주간회의 잡아줘', { stub: { ok: false, reason: 'stub_fail' }, fresh: true });
  const aiOk = await mod.extractIntentWithAI('secretary', '매주 목욜 2시 주간회의 잡아줘', {
    fresh: true,
    stub: { ok: true, text: JSON.stringify({ action: 'add_event', title: '주간회의', time: '14:00', repeatWeekly: true, weekday: 4 }), model: 'stub' },
  });
  const withAi = await mod.secretaryAdd('매주 목욜 2시 주간회의 잡아줘', { dry: true, intent: aiOk.intent });
  console.error('DBG withAi ' + JSON.stringify(withAi).slice(0, 200));
  /* ⑥ AI 의도 → 부서 파서 우선 적용 */
  const planAi = mod.topicBlogPlan('경제 쪽으로 뭐 좀 찾아줘', { intent: 'topic_blog', itemCount: 3, blogCount: 3 });
  const newsAi = mod.newsListPlan('요즘 경제 기사 좀 모아줘', { intent: 'news', itemCount: 5, keyword: '경제 재테크' });
  const riAi = mod.reviewIntent('배송형이고 얼굴 안나오는 거 8개만');
  console.log(JSON.stringify({
    dry: { ok: dry.ok, dry: !!dry.dry, repeatWeekly: !!dry.repeatWeekly, weekday: dry.weekday, count: dry.count,
           message: dry.message, needsConfirm: !!dry.needsConfirm, first: dry.dates && dry.dates[0], last: dry.dates && dry.dates[dry.dates.length - 1], title: dry.title, time: dry.time },
    dryPuts, real: { ok: real.ok, inserted: real.inserted, count: real.count, message: real.message, ids: (real.items || []).map((x) => x.id) },
    evAfter, docNid: doc.nid,
    again: { ok: again.ok, dup: !!again.dup, message: again.message },
    parse: { date: parse.date, time: parse.time, repeatWeekly: parse.repeatWeekly, weekday: parse.weekday },
    expectFirst,
    aiFail: { ok: aiFail.ok, reason: aiFail.reason },
    aiOk: { ok: aiOk.ok, intent: aiOk.intent, model: aiOk.model },
    withAi: { time: withAi.time, repeatWeekly: !!withAi.repeatWeekly, count: withAi.count, message: withAi.message },
    planAi, newsAi, riAi: { wantN: riAi.wantN, type: riAi.type, faceFree: riAi.faceFree },
  }));
}

/* ── 5) ⏳ 일정 등록 대기 → 원클릭 실제 등록(apply_pending) ──
 *   · 예전 산출물(pendingPayload 없음)을 request 문장에서 되살려 대시보드 8건 + 구글 캘린더 8건으로 넣는다.
 *   · 같은 버튼을 다시 눌러도 중복으로 넣지 않는다(already).
 *   · dry 미리보기는 pendingPayload 를 산출물에 통째로 남긴다.
 */
async function caseApply() {
  const LEGACY = {
    id: 'amx8c6ze95n6z', dept: 'secretary', kind: '비서 브리핑', status: 'approved',
    title: '중점과제 보고 회의 일정 등록 요청 결과', headline: '매주 목요일 중점과제 보고 회의 등록 대기 중입니다.',
    at: '2026-12-04T02:00:37.809Z', cat: 'secretary', catLabel: '🗓️ 비서',
    request: '매주 목요일 14:00~16:00 중점과제 보고 회의 넣어줘\n회의내용은 14:00 최고 성능 셀 과제 점검, 15:00 저원가 셀 점검 이야',
  };
  const OTHER = {
    id: 'other1', dept: 'content', kind: '블로그 원고 1편', status: 'pending', at: '2026-12-04T01:00:00.000Z',
    title: '블로그 초안', headline: '테스트', request: '블로그 써줘',
  };
  const store = {
    fox_company_artifacts_v1: { code: 'fox_company_artifacts_v1', data: { v: 1, items: [LEGACY, OTHER] }, updated_at: '2026-12-04T02:00:00.000Z' },
    work_dashboard_v3: WORK_ROW(),
  };
  const puts = [];
  const bridgeBodies = [];
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.indexOf('/rest/v1/family_sync') >= 0) {
      if (opts && opts.method === 'POST' && typeof opts.body === 'string') {
        const row = JSON.parse(opts.body)[0];
        store[row.code] = { code: row.code, data: row.data, updated_at: row.updated_at };
        puts.push(row.code);
        return jsonRes([]);
      }
      const code = decodeURIComponent((u.match(/code=eq\.([^&]*)/) || [])[1] || '');
      return jsonRes(store[code] ? [store[code]] : []);
    }
    if (u.indexOf('bridge.test') >= 0) {
      bridgeBodies.push(JSON.parse(opts.body));
      return jsonRes({ ok: true, id: 'g' + bridgeBodies.length });
    }
    return notFound();
  };
  const mod = require(MOD);
  const derived = mod.derivePendingPayload(LEGACY);
  const viewBefore = mod.artifactViewOf(LEGACY);
  const noPayloadArt = mod.derivePendingPayload(OTHER);
  const dryAdded = { ok: true, dry: true, kind: 'event', repeatWeekly: true, weekday: 4, count: 8,
    dates: derived.dates, time: '14:00', time2: '16:00', title: '중점과제 보고 회의', memo: '회의내용',
    item: { date: '2026-12-10', time: '14:00', time2: '16:00', title: '중점과제 보고 회의', memo: '회의내용' } };
  const pl = mod.pendingPayloadOf(dryAdded, LEGACY.request, { action: 'add_event', title: '중점과제 보고 회의', time: '14:00' });
  /* ① 실제 등록 — 대시보드 8건 + 구글 캘린더 8건 */
  const r1 = await runWrite(mod, { action: 'apply_pending', id: 'amx8c6ze95n6z',
    googleBridgeUrl: 'https://bridge.test/exec', googleBridgeKey: 'k' }, false);
  const doc1 = JSON.parse(store.work_dashboard_v3.data.j || '{}');
  const art1 = (store.fox_company_artifacts_v1.data.items || []).filter((x) => x.id === 'amx8c6ze95n6z')[0] || {};
  const puts1 = puts.slice();
  /* ② 같은 버튼 다시 — 중복으로 넣지 않는다 */
  const r2 = await runWrite(mod, { action: 'apply_pending', id: 'amx8c6ze95n6z',
    googleBridgeUrl: 'https://bridge.test/exec', googleBridgeKey: 'k' }, false);
  const doc2 = JSON.parse(store.work_dashboard_v3.data.j || '{}');
  /* ③ 등록 값이 없는 일반 산출물 — 정직하게 거절 */
  const r3 = await runWrite(mod, { action: 'apply_pending', id: 'other1' }, false);
  console.log(JSON.stringify({
    derived: derived, viewBefore: { canApply: !!viewBefore.canApply, hasPayload: !!viewBefore.pendingPayload },
    noPayloadArt: noPayloadArt, payloadOf: pl,
    r1: { ok: r1.ok, applied: !!r1.applied, message: r1.message, google: r1.google, count: r1.inserted && r1.inserted.inserted },
    ev: doc1.ev.map((e) => ({ date: e.date, time: e.time, time2: e.time2, title: e.title, memo: e.memo, src: e.src })),
    art1: { status: art1.status, kind: art1.kind, appliedAt: !!art1.appliedAt, dates: (art1.pendingPayload || {}).dates || [] },
    artStatus: art1.status, artKind: art1.kind, artDates: (art1.pendingPayload || {}).dates || [],
    puts1: puts1, r2: { ok: r2.ok, already: !!r2.already, message: r2.message }, evAfter: doc2.ev.length,
    r3: { ok: r3.ok, error: r3.error },
    bridgeBodies: bridgeBodies.map((b) => ({ title: b.title, start: b.start, end: b.end })),
  }));
}

/* ── 7) 📚 도서·서적: "주식 관련 서적 인기순으로 5개" → 소재 5개×블로그 3개가 아니라 책 5권(판매지수순) ── */
const BOOKS = [
  { id: '101', title: '주식 공부는 처음이라', authors: '신현욱', publisher: '다산북스', year: '2026년 10월', price: '18,800', sp: '3,465', rating: '9.9 (31)' },
  { id: '102', title: '주식 투자의 기쁨', authors: '후지모토 시게루', publisher: '다산북스', year: '2025년 8월', price: '19,800', sp: '18,561', rating: '7.6 (18)' },
  { id: '103', title: '주식투자 무작정 따라하기', authors: '윤재수', publisher: '길벗', year: '2026년 1월', price: '22,500', sp: '19,215', rating: '9 (8)' },
  { id: '104', title: '최고의 주식 최적의 타이밍', authors: '윌리엄 J. 오닐', publisher: '굿모닝북스', year: '2012년 6월', price: '17,820', sp: '15,630', rating: '8.6 (27)' },
  { id: '105', title: '진보를 위한 주식투자', authors: '이광수', publisher: '21세기북스', year: '2025년 12월', price: '19,800', sp: '57,361', rating: '7.2 (32)' },
];
function aladinBox(b) {
  return '<div class="ss_book_box" itemId="' + b.id + '">' +
    '<img class="front_cover" src="//image.aladin.co.kr/product/' + b.id + '.jpg">' +
    '<a class="bo3" href="https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=' + b.id + '">' + b.title + '</a>' +
    '<li><a href="/shop/wsearchresult.aspx?AuthorSearch=\%28' + encodeURIComponent(b.authors) + '\%29">' + b.authors +
    '</a> (지은이) | ' + b.publisher + ' | ' + b.year + '</li>' +
    '<li><em>' + b.price + '원</em></li>' +
    '<li><span class="star_score">' + b.rating + '</span> | 세일즈포인트 :<span class="sales_point"> ' + b.sp + '</span></li>' +
    '</div>';
}

async function caseBooks() {
  const TASK = '주식 관련 서적 인기순으로 5개 골라줘';
  /* 가짜 키 — 실제 Gemini 대신 아래 fetch 스텁이 답한다(네트워크 0) */
  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'unit-test-key';
  const calls = { intent: 0, topics: 0, summary: 0, aladin: 0 };
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.indexOf('generativelanguage.googleapis.com') >= 0) {
      let body = {};
      try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
      const props = ((body.generationConfig || {}).responseSchema || {}).properties || {};
      let out = {};
      if (props.intent) {
        /* 😈 AI가 '주식'만 보고 topic_blog 로 잘못 읽는 상황을 그대로 재현한다 */
        calls.intent++;
        out = { intent: 'topic_blog', itemCount: 5, blogCount: 3 };
      } else if (props.topics) {
        calls.topics++;
        out = { topics: [{ title: '소재', keyword: '주식', angle: 'a', why: 'b' }] };
      } else if (props.books) {
        calls.summary++;
        out = { intro: '기초부터 실전까지 균형 있게 고릅니다.',
          books: BOOKS.map((b, i) => ({ n: i + 1, summary: b.title + ' 한 줄 요약', why: '판매지수가 높습니다' })),
          pick: '진보를 위한 주식투자' };
      }
      return jsonRes({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] });
    }
    if (u.indexOf('aladin.co.kr/search/wsearchresult.aspx') >= 0) {
      calls.aladin++;
      /* page=2 는 같은 책을 다시 준다 — 중복 제거도 함께 확인 */
      return htmlRes('<html><body>' + BOOKS.map(aladinBox).join('') + '</body></html>');
    }
    return notFound();
  };
  const mod = require(MOD);
  const t0 = Date.now();
  const r = await runWrite(mod, { action: 'write', dept: 'research', task: TASK, natural: true }, true);
  const rep = (r && r.report) || {};
  const secs = rep.sections || [];
  const books = r.books || [];
  console.log(JSON.stringify({
    ok: !!(r && r.ok), ms: Date.now() - t0, elapsedMs: r.elapsedMs,
    title: rep.title, headline: rep.headline, kind: (rep.deliverable || {}).kind, cat: (r.artifact || {}).cat,
    catLabel: (r.artifact || {}).catLabel, bookQuery: r.bookQuery, bookVia: r.bookVia, bookIntent: r.bookIntent,
    bookCount: books.length,
    order: books.map((b) => b.salesPoint),
    firstTitle: (books[0] || {}).title || '',
    authors: books.map((b) => b.authors),
    headings: secs.map((s) => s.heading),
    hasTopicSection: secs.some((s) => /소재 \d|블로그 \d/.test(s.heading || '')),
    summaryLines: ((secs.filter((s) => /한 줄 요약/.test(s.heading || ''))[0] || {}).bullets || []).length,
    topicCalls: calls.topics, intentCalls: calls.intent, summaryCalls: calls.summary, aladinCalls: calls.aladin,
    relay: (r.relay || []).map((x) => x.label),
    aiIntentRule: mod.researchBookPlan(TASK, null),
    aiIntentBad: mod.researchBookPlan(TASK, { intent: 'topic_blog', itemCount: 5, blogCount: 3 }),
    aiIntentBooks: mod.researchBookPlan(TASK, { intent: 'books', itemCount: 5, keyword: '주식' }),
    topicPlanBlocked: mod.topicBlogPlan(TASK, { intent: 'topic_blog', itemCount: 5, blogCount: 3 }),
    bookQ: mod.bookQueryOf(TASK),
    budget: mod.RESEARCH_SAFE_MS,
  }));
}

(async () => {
  const which = process.argv[2] || 'research';
  try {
    if (which === 'research') await caseResearch();
    else if (which === 'review') await caseReview();
    else if (which === 'reviewkw') await caseReviewKeywords();
    else if (which === 'topics') await caseTopics();
    else if (which === 'secretary') await caseSecretary();
    else if (which === 'apply') await caseApply();
    else if (which === 'books') await caseBooks();
    else { console.error('unknown case: ' + which); process.exit(2); }
  } catch (e) {
    console.error('CASE_ERROR ' + (e && e.stack ? e.stack : e));
    process.exit(3);
  }
})();
