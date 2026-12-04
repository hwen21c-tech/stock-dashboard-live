#!/usr/bin/env node
/* 🧪 📘 주식·투자(기법·도서) 전용 양식 회귀 검사 — 2026-12-04
 *   ① 제목에 '기법'이 없는 주식 책(진보를 위한 주식투자)도 양식을 고르면 기법 구조로 쓰는가
 *   ② 전용 양식을 고르지 않은 책 글은 예전 그대로인가(증시 금지·도서 구성)
 *   ③ 제목 기반 기법 글(기존 기능)은 그대로 동작하는가
 *   ④ 📌 도서·출처 박스가 두 번 붙지 않는가(officialBoxBlock 비활성)
 *   ⑤ 폭스 컴퍼니 도서 리서치 → 스튜디오 핸드오프가 stockbook 양식을 기본 선택하는가
 *   실행: node scripts/check_stockbook.cjs
 */
'use strict';
const assert = require('assert');
const ai = require('../api/content-ai.js');
const fc = require('../lib/fox-company-v3.js');
const { __promptBlog, __catBlock, __officialBoxBlock, __isStockbookForm } = ai;

let pass = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('❌ ' + name + (extra ? ' — ' + extra : '')); process.exitCode = 1; return; }
  pass++; console.log('✅ ' + name);
}
function has(text, s) { return String(text || '').includes(s); }

const BOOK_FORM = {
  name: '주식·투자(기법·도서)', tone: '전문 분석형',
  sections: ['책·대가의 핵심 주장 한 줄', '실전 기법과 진입 기준 — 조건·수치', '손절·익절·리스크 관리 원칙',
    '비중 조절과 실전 예시', '초보가 흔히 틀리는 지점과 자료의 한계', '📌 도서·출처 기본 정보'],
  highlight: '책·자료에 있는 수치·조건만 쓴다.',
};
const STYLE = {
  id: 'stockbook', name: '기법 해설', prose: false,
  structure: BOOK_FORM.sections, rhythm: '주장 1문장 → 근거 2~3문장', voice: '해설체', symbols: [], rules: [],
};
const base = {
  topic: '진보를 위한 주식투자 3줄 정리', theme: 'stockbook', category: '', lengthMode: 'base',
  form: BOOK_FORM, stylePreset: STYLE,
  sourceMaterial: '책 요약: 진입은 전일 고점 돌파, 손절 -4%, 한 종목 20% 비중. 저자는 주도주 매매를 말한다.',
};

/* ① 전용 양식 — 제목에 '기법' 없음 */
const p1 = __promptBlog(base).user;
ok('① 전용 양식 블록이 프롬프트에 들어간다', has(p1, '📘 주식·투자(기법·도서) 전용 양식'));
['① 책·대가의 핵심 주장', '② 실전 투자·매매 기법과 진입 기준', '③ 손절·익절·리스크 관리',
  '④ 비중 조절과 실전 예시', '⑤ 초보가 흔히 틀리는', '📌 도서·출처 기본 정보'].forEach((k) => {
  ok('① 구성 단계 — ' + k, has(p1, k));
});
ok('① 분량 계약 2,400~3,200자', has(p1, '2,400~3,200자') && !has(p1, '900~1300자'));
ok('① 생활 글 [증시 금지]를 붙이지 않는다', !has(p1, '[🚫 증시 금지'));
ok('① 매수·매도 권유 금지를 명시', has(p1, '매수/매도 권유'));
ok('① 주식 용어 허용(주도주)', has(p1, '주도주'));
ok('① 금지표현 블록은 유지(수익 보장·리딩방)', has(p1, '수익 보장') && has(p1, '리딩방'));
ok('① 카테고리 블록이 기법 글로 전환', has(__catBlock(base), '기법·전문 분석 글') && !has(__catBlock(base), '주식 시황 용어'));
ok('① 📌 박스는 전용 양식 하나만(officialBox 비활성)', __officialBoxBlock(base) === '');

/* ② 전용 양식을 고르지 않은 책 글 — 기존 동작 유지 */
const p2 = __promptBlog(Object.assign({}, base, {
  theme: 'economy', form: { name: '도서 · 경제', tone: '전문 분석형', sections: ['책 주제·저자 한 줄'], highlight: '' },
  stylePreset: { id: 'economy', name: '별하늘', structure: ['책 한 줄 소개'], rhythm: '', voice: '', symbols: [], rules: [] },
})).user;
ok('② 일반 경제·도서 글에는 전용 양식 블록이 없다', !has(p2, '📘 주식·투자(기법·도서) 전용 양식'));
ok('② 일반 생활·수익 글은 [증시 금지]가 그대로', has(p2, '[🚫 증시 금지'));

/* ③ 제목 기반 기법 글 — 기존 기능 회귀 */
const p3 = __promptBlog(Object.assign({}, base, {
  topic: '서희파더 빅트레이더 주도주 매매법 분석', theme: 'econ', category: '',
  form: { name: '경제·재테크', tone: '전문 분석형', sections: ['한 줄 결론'], highlight: '' }, stylePreset: null,
})).user;
ok('③ 제목 기반 기법 글은 techniqueBlock 유지', has(p3, '[🎯 전문 분석 글') && !has(p3, '📘 주식·투자(기법·도서) 전용 양식'));

/* ④ 양식 판별 */
ok('④ stylePreset.id 로 판별', __isStockbookForm({ stylePreset: { id: 'stockbook2' } }) === true);
ok('④ form.name 으로 판별', __isStockbookForm({ form: { name: '주식·투자(기법·도서)' } }) === true);
ok('④ 다른 책 양식은 아니다', __isStockbookForm({ form: { name: '도서 · 소설' }, stylePreset: { id: 'novel' } }) === false);

/* ⑤ 폭스 컴퍼니 → 스튜디오 핸드오프 */
const sb = fc.stockBookStudioOf('주식 관련 서적 인기순으로 5개 골라줘',
  [{ title: '진보를 위한 주식투자', authors: '홍길동' }, { title: '주도주 매매법', authors: '김작가' }], '주식');
ok('⑤ 주식 책 리서치 → stockbook 핸드오프', !!sb && sb.theme === 'stockbook');
ok('⑤ 핸드오프 URL 이 ?go=blog&theme=stockbook', !!sb && /[?&]theme=stockbook/.test(sb.url) && /[?&]go=blog/.test(sb.url));
ok('⑤ 핸드오프 주제는 첫 책 제목', !!sb && sb.topic.indexOf('진보를 위한 주식투자') === 0);
ok('⑤ 소설·비투자 책은 핸드오프 없음', fc.stockBookStudioOf('이번 주 소설 5권 추천', [{ title: '불편한 편의점' }], '소설') === null);
ok('⑤ 연말정산 책은 핸드오프 없음', fc.stockBookStudioOf('연말정산 책 3권', [{ title: '연말정산 완전정복' }], '연말정산') === null);

console.log('\n' + (process.exitCode ? '❌ 실패' : '🎉 통과') + ' — ' + pass + '개 검사');

/* ⑥ 양식 1·2·3번이 생성 프롬프트에서 서로 다른 뼈대를 쓴다 — 사용자 "양식 3개" 요청(2026-12-04 저녁) */
function withPreset(id, name) {
  return __promptBlog(Object.assign({}, base, { stylePreset: Object.assign({}, STYLE, { id, name }) })).user;
}
const p6a = withPreset('stockbook', '기법 해설');
const p6b = withPreset('stockbook2', '도서 심층 분석');
const p6c = withPreset('stockbook3', '대가 비교');
ok('⑥ 1번 기법 해설 — 진입 기준·손절 뼈대', has(p6a, '「1번 · 기법 해설」') && has(p6a, '실전 투자·매매 기법과 진입 기준'));
ok('⑥ 2번 도서 심층 분석 — 논리 3단 뼈대', has(p6b, '「2번 · 도서 심층 분석」') && has(p6b, '핵심 논리 3단') && !has(p6b, '「1번 · 기법 해설」'));
ok('⑥ 3번 대가 비교 — 대가별 비교표 뼈대', has(p6c, '「3번 · 대가 비교」') && has(p6c, '대가별 진입 기준 비교표') && !has(p6c, '「2번 · 도서 심층 분석」'));
ok('⑥ 세 양식 모두 금지·분량 계약 유지', [p6a, p6b, p6c].every((t) => has(t, '매수/매도 권유') && has(t, '2,400~3,200자') && has(t, '📌 도서·출처 기본 정보')));
