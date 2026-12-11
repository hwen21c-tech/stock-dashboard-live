#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📈 유목민 바닥권 스캔 — scan_yumokmin.py  (2026-12-11 신설)

  부자회사원 × 유목민 4편 원전(work/yt_yumokmin/유목민_4편_기법분석.md)에 사용자가 지정한
  '기준봉 거래대금 150억 · 등락률 +10% 이상'만 적용한다(원전 500억 → 사용자 지정 150억·10%).

  ① 기준봉 후보 (전일 = D-1) — '어제 기준봉'
     · 거래대금 150억 이상 (종가 × 거래량, 억원)  (2026-12-11 사용자 변경: 300억 → 150억)
     · 등락률 +10% 이상 ((D-1 종가 − D-2 종가) / D-2 종가 ≥ 0.10)  (2026-12-11 사용자 지정)
     · **D-1에 224일선을 당일 새로 돌파**한 종목만 (사용자 확정 2026-12-11)
         · D-2 종가 ≤ D-2 224일선   또는   D-1 시가 ≤ D-1 224일선   (직전에는 224일선 아래)
         · 그리고 D-1 종가 > D-1 224일선                              (당일 위로 마감)
       이미 224일선 위에서 놀던 종목(`5일 내 돌파`·`224일선 위`)은 기준봉 후보에서 제외한다.
  ② 오늘(D) 조건 — 기준봉 다음날 캔들
     · ① 시가 갭상승  : 시가 > 기준봉 종가
     · ② 윗꼬리·갭음봉 : 긴 윗꼬리((고가 − max(시가, 종가)) ≥ 몸통  그리고 ≥ 종가의 0.5%)
                        **또는** 큰 갭상승(시가 갭 ≥ +3.0%) + 음봉(종가 < 시가) — 사용자 확정 2026-12-11
     · ③ 전일 종가 위 : 종가 > 기준봉 종가
  ③ 두 날짜의 기준봉 후보를 함께 저장한다 — 오늘·내일 아침 모두 '직전 거래일 기준봉'으로 쓸 수 있게.
     · bases[] 는 (기준봉일, 종목) 단위이고, 프런트가 '오늘의 직전 거래일'과 같은 날짜만 골라 쓴다.
     · 그러므로 매일 저절로 리셋된다(어제 종목이 오늘 목록에 남지 않는다).

  데이터: scripts/.cache/candles.json.gz (rescan_strategies.py 가 장마감 뒤 갱신하는 전 종목 일봉)
  출력  : public/data/yumokmin-latest.json + 정적 미러(deploy_repo/data/yumokmin-latest.json)
          (+ 선택: public/index.html · deploy_repo/index.html 내장 스냅샷 교체 — 스캔 시각 표기용)

    python3 scripts/scan_yumokmin.py            # 1회 스캔
    python3 scripts/scan_yumokmin.py --dry      # 파일 쓰지 않고 요약만
    python3 scripts/scan_yumokmin.py --basis 20261210   # 과거 기준일 검증

종료 코드: 0 정상 · 1 오류(캐시 없음 등) · 2 기준봉 후보 0(휴장·데이터 이상 — 기존 파일 유지)
"""
import argparse
import gzip
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PUB = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(PUB, "data")
CACHE_DIR = os.path.join(HERE, ".cache")
CANDLE_CACHE = os.path.join(CACHE_DIR, "candles.json.gz")
OUT_PATH = os.path.join(DATA_DIR, "yumokmin-latest.json")
REPO_ROOT = os.path.dirname(ROOT)
STATIC_OUT = os.path.join(REPO_ROOT, "deploy_repo", "data", "yumokmin-latest.json")

WD = "월화수목금토일"

# ── 사용자 지정·원전 기준 ───────────────────────────────────────────────────
VALUE_EOK = 150.0        # 기준봉 거래대금 (사용자 지정 2026-12-11 — 300억 → 150억, 원전은 500억/150억)
MIN_PCT = 10.0           # 기준봉 등락률 하한 % (사용자 지정 2026-12-11 — +10% 이상)
MA_DAYS = 224            # 유목민이 정의한 바닥권 이동평균
TAIL_MIN_PCT = 0.5       # 긴 윗꼬리 최소 길이 = 종가의 0.5%
GAP_BIG_PCT = 3.0        # '큰 갭상승' 인정 기준 — 시가 갭 +3.0% 이상 (음봉이면 ② 허용, 사용자 확정)
MIN_BARS = MA_DAYS + 1   # 224일선 계산에 필요한 최소 봉 수

ETF_PAT = re.compile(r"(KODEX|TIGER|ARIRANG|KBSTAR|HANARO|SOL |ACE |RISE |PLUS |TIMEFOLIO|BNK|ETN|레버리지|인버스|스팩|리츠|KTOP|KRX|FOCUS|히어로즈|마이다스|우리 |WON |파워|합성)", re.I)
PREF_PAT = re.compile(r"(우B?|우C|1우|2우B?|3우B?)$")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def now_kst():
    return datetime.now(KST)


def dlong(ymd):
    try:
        d = datetime.strptime(str(ymd), "%Y%m%d")
        return d.strftime("%Y-%m-%d") + "(" + WD[d.weekday()] + ")"
    except Exception:      # noqa: BLE001
        return str(ymd or "")


def dshort(ymd):
    try:
        d = datetime.strptime(str(ymd), "%Y%m%d")
        return d.strftime("%m/%d") + "(" + WD[d.weekday()] + ")"
    except Exception:      # noqa: BLE001
        return str(ymd or "")


def sma(vals, n):
    if len(vals) < n:
        return None
    return sum(vals[-n:]) / n


def load_cache():
    if not os.path.exists(CANDLE_CACHE):
        return {}
    with gzip.open(CANDLE_CACHE, "rt", encoding="utf-8") as f:
        return json.load(f)


def load_names():
    """이름·시장 — rescan 이 쓰는 캐시(scan_namseok.load_names)를 그대로 재사용."""
    try:
        import scan_namseok
        return scan_namseok.load_names()
    except Exception as e:      # noqa: BLE001
        log(f"  ! 이름 캐시 실패: {e}")
        return {}


def trading_dates(cache):
    """캐시에 실제로 있는 거래일 목록(오름차순) — 공휴일이 자동으로 빠진다."""
    ds = set()
    for cs in cache.values():
        for c in cs[-4:]:
            ds.add(str(c.get("date") or ""))
    ds.discard("")
    return sorted(ds)


def prev_of(dates, day, back=1):
    """day 보다 엄격히 이전인 거래일 back번째 (없으면 None)."""
    prev = [d for d in dates if d < day]
    if len(prev) < back:
        return None
    return prev[-back]


def base_of(code, cs, dates, day, names):
    """기준봉 판정 — {dict} 또는 None."""
    idx = {str(c.get("date")): i for i, c in enumerate(cs)}
    i = idx.get(day)
    if i is None or i + 1 < MIN_BARS:
        return None
    closes = [float(c.get("c") or 0) for c in cs]
    bar = cs[i]
    close = float(bar.get("c") or 0)
    vol = float(bar.get("v") or 0)
    if close <= 0 or vol <= 0:
        return None
    value_eok = vol * close / 1e8
    if value_eok < VALUE_EOK:
        return None
    p_close = closes[i - 1]
    if p_close <= 0:
        return None
    pct = (close / p_close - 1) * 100
    # 기준봉은 'D-1 등락률 +10% 이상'만 — 사용자 지정 2026-12-11
    if pct < MIN_PCT:
        return None
    o = float(bar.get("o") or 0)
    ma224 = sum(closes[i - MA_DAYS + 1:i + 1]) / MA_DAYS
    # 기준봉 = '당일(D-1) 224일선 신규 돌파'만 — 사용자 확정 2026-12-11
    #   · 이미 224일선 위에서 놀던 종목(5일 내 돌파·224일선 위)은 후보에서 뺀다
    p_ma = sum(closes[i - MA_DAYS:i]) / MA_DAYS
    if close <= ma224:
        return None           # 당일 종가가 224일선 위여야 돌파 성립
    via = []
    if p_close <= p_ma:
        via.append("전일 종가")
    if o > 0 and o <= ma224:
        via.append("당일 시가")
    if not via:
        return None           # 직전에도 224일선 위 = 새 돌파 아님
    break_type, break_days, break_via = "당일 돌파", 0, "·".join(via)
    h = float(bar.get("h") or 0)
    upper = (h - max(o, close)) / close * 100 if close else 0.0
    body = abs(close - o) / close * 100 if close else 0.0
    n = names.get(code) or {}
    return {
        "date": day, "code": code,
        "name": n.get("name") or code, "market": n.get("market") or "",
        "close": int(round(close)), "valueEok": round(value_eok, 1),
        "ma224": int(round(ma224)), "distMa224": round((close / ma224 - 1) * 100, 2),
        "breakType": break_type, "breakDays": break_days, "breakVia": break_via,
        "pct": round(pct, 2), "upperPct": round(upper, 2), "bodyPct": round(body, 2),
        "prevClose": int(round(p_close)),
        "ma5": int(round(sma(closes[:i + 1], 5) or 0)) or None,
        "ma10": int(round(sma(closes[:i + 1], 10) or 0)) or None,
        "ma20": int(round(sma(closes[:i + 1], 20) or 0)) or None,
        "bars": i + 1,
    }


def day_judge(cs, day, base_close):
    """오늘(D) 캔들로 ①②③ 판정. 봉이 없으면 None."""
    idx = {str(c.get("date")): i for i, c in enumerate(cs)}
    j = idx.get(day)
    if j is None:
        return None
    bar = cs[j]
    o = float(bar.get("o") or 0)
    h = float(bar.get("h") or 0)
    low = float(bar.get("l") or 0)
    c = float(bar.get("c") or 0)
    if o <= 0 or c <= 0 or h <= 0:
        return None
    prev = float(base_close)
    upper = h - max(o, c)
    body = abs(c - o)
    gap_pct = (o / prev - 1) * 100 if prev else 0.0
    tail_ok = (upper >= body) and (upper >= c * TAIL_MIN_PCT / 100.0)
    # ② 는 '긴 윗꼬리' 또는 '큰 갭상승(+3%↑) + 음봉' 둘 다 허용 (사용자 확정 2026-12-11)
    gap_neg_ok = (gap_pct >= GAP_BIG_PCT) and (c < o)
    c1 = o > prev
    c2 = tail_ok or gap_neg_ok
    c3 = c > prev
    upper_pct = upper / c * 100
    body_pct = body / c * 100
    pct = (c / prev - 1) * 100 if prev else 0.0
    return {
        "date": day, "open": int(round(o)), "high": int(round(h)), "low": int(round(low)),
        "close": int(round(c)),
        "gapPct": round(gap_pct, 2),
        "upperPct": round(upper_pct, 2), "bodyPct": round(body_pct, 2),
        "holdPct": round(pct, 2), "pct": round(pct, 2),
        "tailOk": bool(tail_ok), "gapNegOk": bool(gap_neg_ok),
        "c1": bool(c1), "c2": bool(c2), "c3": bool(c3),
        "pass": bool(c1 and c2 and c3),
    }


def build(cache, basis, uni=None, names=None, dates=None, themes=None):
    """유목민 스캔 본체 — rescan_strategies.py 도 이 함수를 그대로 부른다.

    basis: 최신 확정 거래일(YYYYMMDD). 이 날이 '오늘(D)'이고 기준봉은 그 전 거래일.
    """
    names = dict(names or {})
    if uni:
        for u in uni:
            c = u.get("code")
            if c:
                names[c] = {"name": u.get("name") or names.get(c, {}).get("name") or c,
                            "market": u.get("market") or names.get(c, {}).get("market") or ""}
    dates = dates or trading_dates(cache)
    if not dates:
        dates = [basis]
    basis = str(basis)
    if basis not in dates:
        dates = sorted(set(dates + [basis]))
    today = basis
    base_day = prev_of(dates, today)                    # 어제 기준봉
    older = prev_of(dates, today, 2)                    # 내일 아침용(오늘 종가 기준봉)
    base_days = [d for d in (today, base_day) if d]     # 두 날짜 모두 저장
    today_prev = base_day

    universe = len(cache)
    scanned = 0
    val_pass = 0
    bases = []
    codes_used = []
    for code, cs in cache.items():
        if not cs or len(cs) < MIN_BARS:
            continue
        n = names.get(code) or {}
        nm = n.get("name") or code
        if ETF_PAT.search(nm) or PREF_PAT.search(nm):
            continue
        scanned += 1
        # 거래대금 게이트를 먼저 통과한 종목만 224일선을 계산(속도)
        hit = False
        for day in base_days:
            idx = {str(c.get("date")): i for i, c in enumerate(cs)}
            i = idx.get(day)
            if i is None or i + 1 < MIN_BARS:
                continue
            b = cs[i]
            if float(b.get("c") or 0) <= 0 or float(b.get("v") or 0) <= 0:
                continue
            if float(b.get("v")) * float(b.get("c")) / 1e8 < VALUE_EOK:
                continue
            hit = True
            r = base_of(code, cs, dates, day, names)
            if r:
                bases.append(r)
        if hit:
            val_pass += 1
            codes_used.append(code)

    # 오늘 조건 판정(스캔 시점 D = 기준일)
    counts = {"c1": 0, "c2": 0, "c2tail": 0, "c2gap": 0, "c3": 0, "all": 0}
    matches = []
    judged = []
    if today_prev:
        for r in bases:
            if r["date"] != today_prev:
                continue
            cs = cache.get(r["code"]) or []
            d = day_judge(cs, today, r["close"])
            if not d:
                continue
            row = dict(r)
            row["day"] = d
            row["entry"] = r["close"]
            row["stop3"] = int(round(r["close"] * 0.97))
            judged.append(row)
            counts["c1"] += 1 if d["c1"] else 0
            counts["c2"] += 1 if d["c2"] else 0
            counts["c2tail"] += 1 if d.get("tailOk") else 0
            counts["c2gap"] += 1 if d.get("gapNegOk") else 0
            counts["c3"] += 1 if d["c3"] else 0
            if d["pass"]:
                counts["all"] += 1
                matches.append(row)

    by_date = {}
    for r in bases:
        by_date[r["date"]] = by_date.get(r["date"], 0) + 1
    matches.sort(key=lambda x: -x["valueEok"])
    bases.sort(key=lambda x: (x["date"], -x["valueEok"]))

    now = now_kst()
    out = {
        "ok": True,
        "generatedAt": now.strftime("%Y-%m-%d %H:%M:%S"),
        "generatedAtIso": now.isoformat(timespec="seconds"),
        "todayDate": today, "todayLabel": dshort(today),
        "baseDate": today_prev, "baseLabel": dshort(today_prev) if today_prev else "",
        "olderDate": older, "olderLabel": dshort(older) if older else "",
        "baseDates": [{"date": d, "label": dshort(d), "count": by_date.get(d, 0)} for d in base_days],
        "universe": universe, "scanned": scanned,
        "counts": {
            "valueEok": val_pass,
            "base": by_date.get(today_prev, 0) if today_prev else 0,
            "byDate": by_date,
            "today": counts,
        },
        "rule": {
            "valueEok": VALUE_EOK, "maDays": MA_DAYS, "minPct": MIN_PCT,
            "tailMinPct": TAIL_MIN_PCT, "gapBigPct": GAP_BIG_PCT, "minBars": MIN_BARS,
            "valueText": "기준봉 거래대금 {:,}억 이상 · 등락률 +{:.0f}% 이상".format(int(VALUE_EOK), MIN_PCT),
            "pctText": "기준봉(D-1) 등락률 +{:.0f}% 이상 — (D-1 종가 − D-2 종가) / D-2 종가 ≥ {:.2f}".format(
                MIN_PCT, MIN_PCT / 100),
            "maText": "기준봉(D-1)이 {}일선을 당일 새로 돌파 — 직전 종가(또는 당일 시가)가 {}일선 이하 → 당일 종가 {}일선 위".format(
                MA_DAYS, MA_DAYS, MA_DAYS),
            "baseText": "기준봉 = {}일선 당일 돌파 + 등락률 +{:.0f}% 이상 + 거래대금 {:,}억 이상 (이미 {}일선 위에서 놀던 종목은 제외)".format(
                MA_DAYS, MIN_PCT, int(VALUE_EOK), MA_DAYS),
            "c1Text": "① 시가 갭상승 — 시가 > 기준봉 종가",
            "c2Text": "② 윗꼬리 ≥ 몸통 이고 ≥ 종가의 {:.1f}%  또는  큰 갭상승(시가 갭 ≥ +{:.1f}%) 음봉".format(
                TAIL_MIN_PCT, GAP_BIG_PCT),
            "c3Text": "③ 전일 종가 위 — 종가 > 기준봉 종가",
            "filterText": "ETF·ETN·스팩·리츠·우선주 제외 · {}봉 미만(224일선 계산 불가) 제외".format(MIN_BARS),
        },
        "bases": bases,
        "matches": matches,
        "judged": sorted(judged, key=lambda x: -x["valueEok"]),
    }
    return out


def save(obj, dry=False):
    txt = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if dry:
        log("  --dry — 파일을 쓰지 않습니다")
        return None
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write(txt)
    try:
        os.makedirs(os.path.dirname(STATIC_OUT), exist_ok=True)
        with open(STATIC_OUT, "w", encoding="utf-8") as f:
            f.write(txt)
    except Exception as e:      # noqa: BLE001
        log(f"  ! 정적 미러 쓰기 실패: {e}")
    return OUT_PATH


def main():
    ap = argparse.ArgumentParser(description="유목민 바닥권(224일선 당일 돌파·등락률 +10%·150억·다음날 갭상승 긴윗꼬리) 스캔")
    ap.add_argument("--basis", help="기준일 강제(YYYYMMDD) — 과거 검증용")
    ap.add_argument("--dry", action="store_true", help="파일 쓰지 않고 요약만")
    ap.add_argument("--limit", type=int, default=0, help="테스트용 종목 수 제한")
    args = ap.parse_args()

    cache = load_cache()
    if not cache:
        log("일봉 캐시가 없습니다 — scripts/rescan_strategies.py 를 먼저 실행하세요")
        return 1
    dates = trading_dates(cache)
    if args.basis:
        basis = args.basis
    else:
        basis = dates[-1]
        now = now_kst()
        # 15:35 이전이면 오늘 봉이 미완성 → 직전 거래일 기준
        if basis == now.strftime("%Y%m%d") and now.hour * 60 + now.minute < 15 * 60 + 35:
            basis = prev_of(dates, basis) or basis
    if args.limit:
        keep = list(cache)[:args.limit]
        cache = {k: cache[k] for k in keep}
    log(f"기준일 {dlong(basis)} · 캐시 {len(cache)}종목")
    names = load_names()
    obj = build(cache, basis, names=names, dates=dates)
    log(f"  후보 기준봉 {obj['counts']['base']}종목 (오늘 {obj['todayLabel']} 기준) · "
        f"오늘 3조건 통과 {obj['counts']['today']['all']}종목")
    for m in obj["matches"][:10]:
        d = m["day"] or {}
        log(f"   · {m['name']}({m['code']}) 기준봉 {m['valueEok']:,.0f}억 · 갭 {d.get('gapPct')}% · "
            f"윗꼬리 {d.get('upperPct')}% · 보합 {d.get('holdPct')}%"
            f"{' (갭음봉)' if d.get('gapNegOk') and not d.get('tailOk') else ''}")
    if obj["counts"]["base"] == 0:
        log("기준봉 후보 0종목 — 휴장·데이터 이상으로 보고 파일을 쓰지 않습니다")
        return 2
    save(obj, dry=args.dry)
    print(json.dumps({"ok": True, "basis": basis, "base": obj["counts"]["base"],
                      "pass": obj["counts"]["today"]["all"],
                      "valueEok": obj["counts"]["valueEok"], "scanned": obj["scanned"]},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
