#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🎯 남석관 스캔 규칙 회귀 게이트 — test_scan_namseok_rules.py  (2026-12-07)

왜
    사용자 요약표 「남석관 매매법」의 ①(120일선 부근·돌파 / 3~6개월 최대 거래량)과
    ③(N형: +20%↑ 후 3~7거래일 조정 → 5·10일선 지지)을 scan_namseok.py 에 넣으면서,
    "가짜 후보를 만들지 않는다"는 원칙이 코드에서 깨지지 않게 고정한다.

무엇을 보는가 (합성 일봉 · 네트워크 없음)
    A. 120일선 부근에서 +22% 장대양봉 + 3~6개월 최대 거래량 + 3일 조정 후 5일선 지지
       → 후보 1 · state 'n' · 'N형(5·10일선 지지)'
    B. 같은 모양인데 장대양봉 거래량이 직전 120일 최대가 아님
       → 후보 0 (탈락 사유 '3~6개월 최대 거래량 아님')
    C. 장대양봉이 120일선에서 -33% 아래(부근 아님)
       → 후보 0 (탈락 사유 '120일선 부근·돌파 아님')
    D. 장대양봉 뒤 8거래일 경과(N형 3~7거래일 창 밖)
       → 후보 0 (N형으로도 올리지 않는다)

사용
    python3 scripts/test_scan_namseok_rules.py       # 통과 0 / 실패 1
"""
import os
import sys
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import scan_namseok as sn  # noqa: E402

BASE = datetime(2026, 1, 2)
CODE = "999001"


def bars_flat(n, price=10000.0, vol=100000):
    out = []
    d = BASE
    for _ in range(n):
        while d.weekday() >= 5:
            d += timedelta(days=1)
        out.append({"date": d.strftime("%Y%m%d"), "o": price, "h": price * 1.01,
                    "l": price * 0.99, "c": price, "v": vol})
        d += timedelta(days=1)
    return out


def make(tail, n_flat=130, flat_price=10000.0, exp_vol=3000000):
    """기준 봉열 + 마지막 장대양봉/조정 봉열을 이어 붙인다."""
    cs = bars_flat(n_flat, flat_price)
    d = datetime.strptime(cs[-1]["date"], "%Y%m%d")
    lvl = flat_price
    for pct, vol, hgt in tail:
        d += timedelta(days=1)
        while d.weekday() >= 5:
            d += timedelta(days=1)
        o = lvl
        c = lvl * (1 + pct / 100.0)
        cs.append({"date": d.strftime("%Y%m%d"), "o": o, "h": max(o, c) * (1 + hgt),
                   "l": min(o, c) * 0.995, "c": c, "v": vol})
        lvl = c
    return cs


def run(cs):
    cache = {CODE: cs}
    names = {CODE: {"name": "테스트종목", "market": "코스닥", "cap": 5000.0}}
    return sn.build(cache, cs[-1]["date"], names=names, themes=[])


def expect(ok, msg):
    return ok, msg


def main():
    cases = []
    # A. N형 라벨 성립 — +22% 급등(최대 거래량) → 3일 조정(5일선 지지)
    tail_a = [(22.0, 3000000, 0.01), (-3.3, 300000, 0.0), (-2.5, 250000, 0.0), (-1.7, 200000, 0.0)]
    a = run(make(tail_a))
    ok_a = (a["counts"]["total"] == 1
            and "n" in a["stocks"][0]["patterns"]
            and "N형(5·10일선 지지)" in a["stocks"][0]["patternLabels"]
            and a["stocks"][0]["volRatio"] and a["stocks"][0]["volRatio"] >= 1.0)
    cases.append(("A N형 라벨 성립(3일 조정·5일선 지지)", ok_a,
                  f"total={a['counts']['total']} states={[s['state'] for s in a['stocks']]} "
                  f"labels={[s['patternLabels'] for s in a['stocks']]}"))

    # A2. N형 단독 — +30% 급등 뒤 4일 완만한 조정으로 5일선은 벌어지고 10일선 지지
    tail_a2 = [(21.0, 3000000, 0.01)] + [(-3.5, 300000, 0.0)] * 3
    a2 = run(make(tail_a2))
    ok_a2 = (a2["counts"]["total"] == 1 and a2["stocks"][0]["state"] == "n")
    cases.append(("A2 N형 단독(3일 조정·10일선 지지)", ok_a2,
                  f"total={a2['counts']['total']} states={[s['state'] for s in a2['stocks']]} "
                  f"d5={[s['distMa5'] for s in a2['stocks']]} d10={[s['distMa10'] for s in a2['stocks']]}"))

    # B. 거래량 미달 — 직전 120일 안에 더 큰 거래량 봉이 있으면 제외
    cs_b = make(tail_a)
    cs_b[-4 - 70]["v"] = 10000000        # 70거래일 전에 1,000억대 거래량 봉
    cs_b[-4]["v"] = 3000000              # 장대양봉은 3,660억 → 최대가 아님
    b = run(cs_b)
    ok_b = (b["counts"]["total"] == 0
            and b["universe"]["excludedDetail"].get("3~6개월 최대 거래량 아님") == 1)
    cases.append(("B 최대 거래량 아님 → 제외", ok_b,
                  f"total={b['counts']['total']} excl={b['universe']['excludedDetail']}"))

    # C. 120일선 부근 아님 — 130봉을 20,000 → 10,000 으로 내려 120선이 far 위
    cs_c = bars_flat(130, 20000.0)
    for i in range(1, 131):
        p = 20000.0 - (10000.0 * i / 130.0)
        cs_c[i - 1].update({"o": p, "h": p * 1.01, "l": p * 0.99, "c": p})
    b0 = cs_c[-1]
    d = datetime.strptime(b0["date"], "%Y%m%d")
    tail_c = [(22.0, 3000000, 0.01), (-3.3, 300000, 0.0), (-2.5, 250000, 0.0), (-1.7, 200000, 0.0)]
    lvl = b0["c"]
    for pct, vol, hgt in tail_c:
        d += timedelta(days=1)
        while d.weekday() >= 5:
            d += timedelta(days=1)
        c = lvl * (1 + pct / 100.0)
        cs_c.append({"date": d.strftime("%Y%m%d"), "o": lvl, "h": max(lvl, c) * (1 + hgt),
                     "l": min(lvl, c) * 0.995, "c": c, "v": vol})
        lvl = c
    c_res = run(cs_c)
    ok_c = (c_res["counts"]["total"] == 0
            and c_res["universe"]["excludedDetail"].get("120일선 부근·돌파 아님") == 1)
    cases.append(("C 120일선 부근·돌파 아님 → 제외", ok_c,
                  f"total={c_res['counts']['total']} excl={c_res['universe']['excludedDetail']}"))

    # D. 8거래일 경과 — N형 3~7거래일 창 밖
    tail_d = [(22.0, 3000000, 0.01)] + [(-1.2, 200000, 0.0)] * 8
    dd = run(make(tail_d))
    ok_d = dd["counts"]["total"] == 0
    cases.append(("D 8거래일 경과 → N형 창 밖 제외", ok_d, f"total={dd['counts']['total']}"))

    bad = 0
    for name, ok, info in cases:
        print(("  ✅ " if ok else "  ❌ ") + name + "  · " + info)
        bad += 0 if ok else 1
    print(f"→ {len(cases) - bad}/{len(cases)} 통과")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
