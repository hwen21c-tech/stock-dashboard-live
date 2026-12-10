#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""💰 수급주도주(외인·기관 확정) 아침 갱신 — refresh_supply.py

왜 (2026-12-04 원인 규명)
    수급 탭의 확정 수급은 `build_supply()` 가 네이버 종목별 투자자별 매매동향의
    '가장 최근 확정일'을 그대로 basisDate 로 쓴다. 그 확정치는 **다음 거래일 아침에야
    공개**되므로, 장 마감 뒤 15:40 재스캔(📊-전략-재스캔)에서 만들어지는 수급 JSON 은
    항상 **전일 기준**이다. 그런데 아침에 다시 돌리는 실행이 없어서,
    12/04 08:58 현재 파일이 12/02(수) — 다른 전략 탭(12/03)보다 하루 더 뒤처져 있었다.
    (12/03 15:01까지 정적 동기화가 15분마다 돌던 시절에는 그 실행이 아침에 재스캔을
     따라잡아 줬다. 그 액션이 11/25 paused 되면서 수급만 하루 늦게 굳었다.)

무엇을 하는가
    1. 기준일 = 마지막 확정 거래일(장중·장전이면 직전 거래일)
    2. 유니버스 = `rescan_strategies.build_universe()` (네이버 전 종목 명단)
       · 장전에는 랭킹 API 가 비어 거래대금이 0으로 온다 → **KRX 오픈API 일별매매정보
         (stk_bydd_trd·ksq_bydd_trd) 확정치로 그 기준일의 종가·등락률·거래대금을 채운다.**
         (수급 후보 선정이 '거래대금 상위 220 + 시총 상위 130'이라 대금이 0이면 후보가 틀어진다)
    3. `build_supply()` 를 그대로 호출 — 선정 규칙·임계치는 건드리지 않는다(원전·사용자 확정 기준).
    4. `public/data/supply-latest.json` + `public/live-supply.js` 의 `const SUPPLY` 한 줄을 같은 값으로 교체.

사용
    python3 scripts/refresh_supply.py --dry             # 쓰지 않고 결과만 확인
    python3 scripts/refresh_supply.py                   # JSON·모듈 반영
    python3 scripts/refresh_supply.py --basis 20261203  # 기준일 강제

종료 코드
    0 갱신(또는 이미 최신) / 2 확정 수급이 아직 공개되지 않음(파일 유지) / 1 실패
"""
import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rescan_strategies as R  # noqa: E402

KST = timezone(timedelta(hours=9))
KRX_KEY = "/workspace/.krx_api_key"
KRX_CACHE_DIRS = ("/workspace/data", os.path.join(os.path.dirname(os.path.dirname(HERE)), "data"))


def log(msg):
    print(msg, flush=True)


def krx_daily(basis):
    """KRX 일별매매정보 확정치 {code: {close, chg, valueEok}} — 캐시 파일 우선, 없으면 API."""
    for d in KRX_CACHE_DIRS:
        p = os.path.join(d, f"krx_daily_{basis}.json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                data = json.load(f)
            # '종가만(closes)' 담는 같은 이름 파일은 확정치가 아니므로 건너뛴다(2026-12-10 스키마 충돌).
            if str(data.get("basDd")) == basis and data.get("stocks"):
                log(f"  KRX 확정치 캐시 사용 {p} ({len(data.get('stocks') or {})}종목)")
                return data.get("stocks") or {}
    if not os.path.exists(KRX_KEY):
        return {}
    key = open(KRX_KEY).read().strip()
    import urllib.request

    def get(ep):
        url = "https://data-dbg.krx.co.kr/svc/apis/sto/%s?basDd=%s" % (ep, basis)
        req = urllib.request.Request(url, data=json.dumps({"basDd": basis}).encode(),
                                     headers={"AUTH_KEY": key, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode("utf-8", "replace")).get("OutBlock_1") or []

    def num(x):
        try:
            return float(str(x).replace(",", ""))
        except Exception:  # noqa: BLE001
            return 0.0

    rows = get("stk_bydd_trd") + get("ksq_bydd_trd")
    out = {}
    for r in rows:
        out[r.get("ISU_CD")] = {"close": num(r.get("TDD_CLSPRC")), "chg": round(num(r.get("FLUC_RT")), 2),
                                "valueEok": round(num(r.get("ACC_TRDVAL")) / 1e8, 1)}
    log(f"  KRX 확정치 API 조회 — {len(out)}종목")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--basis", default="", help="기준일 강제(YYYYMMDD)")
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--force", action="store_true", help="이미 기준일이 같아도 다시 만든다")
    ap.add_argument("--pages", type=int, default=30)
    args = ap.parse_args()

    days_all = R.trading_days(40)
    if not days_all:
        log("거래일 확인 실패 — 중단")
        return 1
    if args.basis:
        basis = args.basis
    else:
        basis = days_all[-1]
        now = R.now_kst()
        if basis == now.strftime("%Y%m%d") and now.hour * 60 + now.minute < 15 * 60 + 35:
            basis = days_all[-2]
    log(f"기준일 {R.dlong(basis)}")

    cur = {}
    path = os.path.join(R.DATA_DIR, "supply-latest.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            cur = json.load(f)
    if cur.get("basisDate") == basis and not args.force:
        log(f"이미 최신입니다(수급 기준일 {cur['basisDate']} · 생성 {cur.get('generatedAt')}) — 그대로 둡니다.")
        print(json.dumps({"ok": True, "already": True, "basisDate": basis}, ensure_ascii=False))
        return 0

    uni, _totals = R.build_universe(args.pages)
    if not uni:
        log("유니버스 0종목 — 중단(기존 수급 유지)")
        return 1
    krx = krx_daily(basis)
    filled = 0
    for u in uni:
        k = krx.get(u["code"])
        if not k or not k.get("valueEok"):
            continue
        # uni 는 'value_eok'(표시·정렬) 키를 쓴다. build_supply 는 후보 정렬에 'valueEok' 를 읽으므로
        # (키 이름이 다른 잔재 — uni 가 이미 대금 내림차순이라 결과는 같다) 두 키를 같이 채워 둔다.
        u["value_eok"] = k["valueEok"]
        u["valueEok"] = k["valueEok"]
        filled += 1
    log(f"유니버스 {len(uni)}종목 · KRX 확정 거래대금 주입 {filled}종목")

    cache = R.load_cache()
    per = {}
    for u in uni:
        cs = cache.get(u["code"])
        if cs and len(cs) >= 130:
            per[u["code"]] = True
    sup = R.build_supply(uni, per, cache, [])
    if not sup:
        log("확정 수급 항목 0건 — 기존 수급 유지")
        return 1
    if sup.get("basisDate") != basis:
        # 네이버 투자자별 확정치가 아직 그 기준일까지 공개되지 않았다 — 옛 값을 오늘처럼 쓰지 않는다.
        log(f"! 확정 수급 최신일이 {sup.get('basisDate')} — {basis} 확정치 미공개. 파일을 유지합니다.")
        print(json.dumps({"ok": False, "pending": True, "basisDate": basis,
                          "sourceLatest": sup.get("basisDate")}, ensure_ascii=False))
        return 2

    log("  " + json.dumps({k: len(v) for k, v in (sup.get("groups") or {}).items()}, ensure_ascii=False))
    if args.dry:
        print(json.dumps({"ok": True, "dry": True, "basisDate": sup["basisDate"],
                          "candidates": sup.get("candidates"),
                          "groups": {k: [x["name"] for x in v] for k, v in sup["groups"].items()}},
                         ensure_ascii=False, indent=1))
        return 0

    with open(path, "w", encoding="utf-8") as f:
        json.dump(sup, f, ensure_ascii=False, separators=(",", ":"))
    ok_js = R.patch_js_const(os.path.join(R.PUB, "live-supply.js"), "SUPPLY", sup)
    log(f"  반영 — supply-latest.json · live-supply.js const {ok_js}")
    print(json.dumps({"ok": True, "basisDate": sup["basisDate"], "candidates": sup.get("candidates"),
                      "js": ok_js}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
