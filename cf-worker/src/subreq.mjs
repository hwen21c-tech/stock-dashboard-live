/* 🔋 subrequest 계량 — '호출 1회' 단위로 정확히 세기 (2026-12-07)
   ---------------------------------------------------------------------------
   문제: 예전에는 모듈 전역 SUBREQ_TOTAL 만 있어서, 핸들러가 읽는 값이
         '이 워커 인스턴스가 지금까지 보낸 전체 요청 수' 였다.
         같은 인스턴스에서 요청이 겹치면 그 값은 계속 불어나기만 하고,
         tabs-live 의 예산 게이트(budgetLeft)는 항상 0 이 되어
         침착해 0465 프로그램 조회·전략 일봉이 **영구히** 건너뛰어졌다
         ('KIS 0465 · 미수신' / '전략: 일봉 조회 예산 초과 36종목').

   해결: AsyncLocalStorage 로 호출(invocation)마다 카운터를 따로 둔다.
         · runWithCounter(fn)  — 워커가 요청 처리를 시작할 때 감싼다
         · count()             — fetch 브리지가 요청을 보낼 때마다 +1
         · used()              — 지금 이 호출이 지금까지 보낸 수(밖이면 null)

   실측(2026-12-07, fox-api 무료 플랜): 한 호출에서 48건까지 성공하고
   49번째에 'Too many subrequests by single Worker invocation' → 실제 한도 50.
*/
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function runWithCounter(fn) {
  return als.run({ n: 0 }, fn);
}

export function count() {
  const store = als.getStore();
  if (store) store.n += 1;
}

export function used() {
  const store = als.getStore();
  return store ? store.n : null;
}

export default { runWithCounter, count, used };
