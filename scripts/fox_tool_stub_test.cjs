/* 🛠️ Tool Calling 2턴 루프 스텁 테스트 — 네트워크 0
 *   turn1: Gemini → functionCall search_naver_blog
 *   실행: 네이버 블로그 검색 HTML 스텁 → 실측 2건
 *   turn2: Gemini → 최종 JSON 보고서
 *   기대: payload.route='tool-calling', trace=[search_naver_blog], 보고서 제목 = 모델 JSON
 */
'use strict';
process.env.GEMINI_API_KEY = 'stub-key';
const path = require('path');
const MOD = process.argv[2] || path.join(__dirname, '..', 'lib', 'fox-company-v3.js');

const HTML = '<html><body>' +
  ['1', '2'].map((n) => '<div data-template-id="ugcItem">' +
    '<a href="https://blog.naver.com/fox/' + n + '">link</a>' +
    '<span class="sds-comps-text text-type-headline1">한우 블로그 ' + n + '</span>' +
    '<span class="sds-comps-text text-type-body1">한우 실사용 후기 ' + n + '</span>' +
    '<span class="sds-comps-text profile-info-title-text">폭스블로그</span>' +
    '</div>').join('') + '</body></html>';

const REPORT = JSON.stringify({
  title: '한우 블로그 보고서', headline: '실측 2건', summary: [],
  sections: [{ heading: '요약', bullets: ['실측 2건'] }],
  deliverable: { kind: '리서치 보고서', text: '실측 목록으로 쓴 보고서' }, actions: [],
});

const calls = [];
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.indexOf('generativelanguage') >= 0) {
    const body = JSON.parse((opts && opts.body) || '{}');
    calls.push(body);
    const hasResp = (body.contents || []).some((c) => (c.parts || []).some((p) => p.functionResponse));
    if (!hasResp) {
      return {
        ok: true, status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ functionCall: { name: 'search_naver_blog', args: { query: '한우', count: 2 }, id: 'c1' } }], role: 'model' } }] }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: REPORT }], role: 'model' } }] }) };
  }
  if (u.indexOf('search.naver.com') >= 0) {
    return { ok: true, status: 200, text: async () => HTML };
  }
  return { ok: false, status: 404, text: async () => 'no' };
};

(async () => {
  const m = require(MOD);
  const dept = { key: 'research', name: '리서치팀', staff: '리서처 여우', deliverable: '리서치 보고서', sections: [] };
  const r = await m.runToolRouter({
    dept, task: '한우 블로그 2개 찾아줘', body: {}, base: 'http://127.0.0.1:9', started: Date.now(),
    keyConfigured: true, prevCtx: null, rules: '', memo: '', selectedItem: null, trace: [],
  });
  const p = (r && r.payload) || {};
  console.log(JSON.stringify({
    payload: !!r && !!r.payload,
    tools: (r && r.trace || []).map((t) => t.name),
    turns: calls.length,
    hasFnResp: calls.some((b) => (b.contents || []).some((c) => (c.parts || []).some((x) => x.functionResponse))),
    route: p.route,
    title: (p.report || {}).title,
    blogs: (p.blogs || []).length,
    deliverable: ((p.report || {}).deliverable || {}).text,
    listSection: ((p.report || {}).sections || [])[0] && ((p.report || {}).sections || [])[0].heading,
  }));
  process.exit(0);
})().catch((e) => { console.error('STUB_ERROR', e); process.exit(1); });
