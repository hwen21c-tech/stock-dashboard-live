#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🔥 주도주 시초가 공략 후보 — 전일 KRX 확정치 전 종목 스캔

`update_opening_picks.py` 와 **같은 세 상수**(LP_MIN_CHG·LP_MIN_VALUE·LP_MAX_UPPER)를 그대로 쓴다.
기준은 사용자 확정(2026-11-20·11-23)이라 이 파일에서 따로 정하지 않는다 — 바꾸려면 사용자 확인 후
`update_opening_picks.py` 와 `scheduled-actions/주식-시황-브리핑/action.md` 를 함께 고친다.

    python3 scripts/leader_picks_scan.py 20261208            # 표로 보기(통과 + 탈락 사유)
    python3 scripts/leader_picks_scan.py 20261208 --json      # 기계용(JSON) — 후보 JSON 작성에 사용
    python3 scripts/leader_picks_scan.py --date 20261208 --top 5

기준: ① 등락률 +10%↑ ② 거래대금 500억↑ ③ 윗꼬리 5% 이내 ④ ETF·ETN·스팩 제외 (수급은 참고치)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)

import update_opening_picks as U          # noqa: E402  (3대 기준 상수 단일 출처)
import rebuild_last_dynamic_themes as R   # noqa: E402  (KRX 확정치 로더 공유)

EXCLUDE = re.compile(r"(스팩|SPAC|ETF|ETN|레버리지|인버스|리츠)", re.I)
PREF = re.compile(r"우(B)?$")


def scan(bas_dd: str, top: int = 5) -> dict:
    day = R.load_krx_day(bas_dd)
    if not day:
        return {"ok": False, "reason": f"KRX {bas_dd} 확정치 없음"}
    qualified, rejected = [], []
    for code, q in day.items():
        name = q.get("name") or ""
        chg, val, high, close = q.get("chg"), q.get("valueEok"), q.get("high"), q.get("close")
        if not isinstance(chg, (int, float)) or not close:
            continue
        wick = round((high - close) / high * 100, 2) if high else None
        row = {"code": code, "name": name, "market": q.get("mkt"), "close": close,
               "chg": round(float(chg), 2), "valueEok": round(float(val or 0), 1),
               "high": high, "wickPct": wick}
        reasons = []
        if EXCLUDE.search(name) or PREF.search(name):
            reasons.append("ETF·ETN·스팩·우선주 제외")
        if float(chg) < U.LP_MIN_CHG:
            reasons.append(f"등락률 {float(chg):.2f}% < +{U.LP_MIN_CHG:.0f}%")
        if float(val or 0) < U.LP_MIN_VALUE:
            reasons.append(f"거래대금 {float(val or 0):.0f}억 < {U.LP_MIN_VALUE:.0f}억")
        if wick is None:
            reasons.append("고가 없음 — 윗꼬리 판정 불가")
        elif wick > U.LP_MAX_UPPER:
            reasons.append(f"윗꼬리 {wick:.2f}% > {U.LP_MAX_UPPER:.0f}%")
        if reasons:
            if float(chg) >= U.LP_MIN_CHG or float(val or 0) >= U.LP_MIN_VALUE:
                row["reasons"] = reasons
                rejected.append(row)
            continue
        qualified.append(row)
    # 정렬: 등락률 내림차순(동률이면 거래대금) — 사용자 확정 표시 순서
    qualified.sort(key=lambda r: (-r["chg"], -r["valueEok"]))
    rejected.sort(key=lambda r: -r["chg"])
    for i, r in enumerate(qualified, 1):
        r["rankCandidate"] = i
    return {"ok": True, "date": bas_dd, "scanned": len(day),
            "criteria": {"minChg": U.LP_MIN_CHG, "minValueEok": U.LP_MIN_VALUE, "maxUpperPct": U.LP_MAX_UPPER},
            "qualified": qualified, "qualifiedTop": qualified[:top],
            "rejected": rejected[:60], "qualifiedCount": len(qualified)}


def main() -> int:
    ap = argparse.ArgumentParser(description="주도주 시초가 공략 후보 스캔(전일 KRX 확정치)")
    ap.add_argument("date", nargs="?", help="기준일 YYYYMMDD (전일 정규장)")
    ap.add_argument("--date", dest="date_opt", help="기준일 YYYYMMDD")
    ap.add_argument("--top", type=int, default=5)
    ap.add_argument("--json", action="store_true", help="JSON 으로 출력")
    args = ap.parse_args()
    bas = args.date or args.date_opt or R.last_trading_day()
    res = scan(bas, top=args.top)
    if not res.get("ok"):
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return 1
    if args.json:
        print(json.dumps(res, ensure_ascii=False))
        return 0
    print(f"기준일 {bas} · 전 종목 {res['scanned']:,} · 3대 기준 통과 {res['qualifiedCount']}종"
          f" (+{U.LP_MIN_CHG:.0f}%↑ · {U.LP_MIN_VALUE:.0f}억↑ · 윗꼬리 {U.LP_MAX_UPPER:.0f}% 이내)")
    print(f"{'chg':>7} {'대금(억)':>9} {'윗꼬리':>6}  {'종목명':<20} {'코드':<8} 시장")
    for r in res["qualified"]:
        print(f"{r['chg']:>7.2f} {r['valueEok']:>9.0f} {r['wickPct']:>6.2f}  {r['name']:<20} {r['code']:<8} {r['market']}")
    if res["qualifiedCount"] == 0:
        print("조건 충족 종목 없음 — 기준을 낮춰 채우지 않습니다.")
    print("\n— 근접 탈락(참고)")
    for r in res["rejected"][:10]:
        print(f"{r['chg']:>7.2f} {r['valueEok']:>9.0f} {(r['wickPct'] if r['wickPct'] is not None else 0):>6.2f}  "
              f"{r['name']:<20} {r['code']:<8} ← {', '.join(r['reasons'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
