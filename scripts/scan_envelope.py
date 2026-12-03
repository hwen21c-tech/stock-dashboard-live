#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📉 성경호 엔벨로프(20, 20) 하단선 스윙 — 코스피200 전 종목 스캔 (scan_envelope.py)

  · 대상 유니버스: 코스피200 실제 구성종목
      네이버 증권 '코스피 200 구성종목' API
      (m.stock.naver.com/front-api/stock/domestic/index/enrollStock/list?code=KPI200)
  · 지표: 20일 단순이동평균(MA20) 기준 엔벨로프 하단선 = MA20 × 0.80
  · 진입 후보: 현재가가 하단선 +3% 이내 근접 또는 하단선 이하 이탈
  · 종목별 일봉은 네이버 fchart 일봉(정규장)을 쓰고, 20봉 이상이 없으면 계산하지 않는다
    (추정·가짜 값 금지 — 계산 불가 종목은 errors/excluded 에 이유를 남긴다).
  · 제외: 관리종목 · 투자경고/투자위험 · 거래정지 · 거래불가(tradableStatus) · ETF/ETN/스팩/우선주/리츠
  · 지수 필터: 코스피 지수 종가 vs 60일선(60거래일 단순이동평균)

출력: public/data/envelope-latest.json
    python3 scripts/scan_envelope.py               # 1회 스캔 (캐시 사용)
    python3 scripts/scan_envelope.py --refresh     # 일봉 캐시 무시하고 다시 받기
    python3 scripts/scan_envelope.py --limit 20    # 앞 20종목만(점검용)
    python3 scripts/scan_envelope.py --dry         # 파일 쓰지 않고 결과만 출력

종료 코드: 0 정상 · 1 오류
"""
import argparse
import gzip
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PUB = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(PUB, "data")
CACHE_DIR = os.path.join(HERE, ".cache")
CANDLE_CACHE = os.path.join(CACHE_DIR, "envelope_candles.json.gz")
OUT_PATH = os.path.join(DATA_DIR, "envelope-latest.json")
WARN_PATH = os.path.join(DATA_DIR, "krx-warn-latest.json")
STATIC_OUT = os.path.join(os.path.dirname(ROOT), "deploy_repo", "data", "envelope-latest.json")

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36"}

MA_PERIOD = 20
BAND_PCT = 0.20          # 엔벨로프 하단 = MA20 × (1 - 0.20)
NEAR_PCT = 3.0           # 하단선 +3% 이내 = 진입 후보
NEAR_SHOW = 5            # 후보가 없을 때 보여 줄 근접 관심 후보 수
WATCH_MAX = 34           # 프런트 실시간 감시 종목 수(/api/stock-live 최대 40)

FUND_BRANDS = ("KODEX", "TIGER", "ARIRANG", "KBSTAR", "HANARO", "ACE ", "RISE ", "PLUS ",
               "TIMEFOLIO", "KTOP", "FOCUS", "SOL ")
PREF_PAT = re.compile(r"(우B?|우C|1우|2우B?|3우B?)$")


def is_fund_like(name):
    """ETF/ETN/스팩/리츠 — 코스피200 구성종목에는 원래 없지만 방어적으로 거른다.
       (2026-12-04) '메리츠금융지주'가 '리츠' 부분일치로, 'BNK금융지주'가 브랜드 'BNK'로
       잘못 제외됐다 → 브랜드는 이름 앞에서만, '리츠'는 메리츠 예외로 판정한다."""
    n = (name or "").strip()
    up = n.upper()
    if any(up.startswith(b) for b in FUND_BRANDS):
        return True
    if "ETN" in up or "레버리지" in n or "인버스" in n or "스팩" in n:
        return True
    if "리츠" in n and not n.startswith("메리츠"):
        return True
    return False
WD = "월화수목금토일"


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def now_kst():
    return datetime.now(KST)


def get(url, timeout=20, retries=2):
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:            # noqa: BLE001
            last = e
            time.sleep(0.3 + i * 0.6)
    raise last


def get_json(url, timeout=20):
    return json.loads(get(url, timeout).decode("utf-8", "ignore"))


def num(v):
    if v is None:
        return None
    s = str(v).replace(",", "").replace("%", "").strip()
    if s in ("", "N/A", "-"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def dlong(d):
    try:
        w = WD[datetime(int(d[:4]), int(d[4:6]), int(d[6:8])).weekday()]
    except Exception:                     # noqa: BLE001
        w = ""
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}({w})"


# ------------------------------------------------------------------ 1) 유니버스
def fetch_kospi200():
    """코스피200 구성종목 — 페이지를 끝까지 넘겨 실제 200종목을 받는다."""
    out, page, has_next = [], 1, True
    while has_next and page <= 10:
        q = urllib.parse.urlencode({
            "code": "KPI200",
            "domesticStockExchangeType": "KRX",
            "page": page,
            "pageSize": 50,
        })
        url = f"https://m.stock.naver.com/front-api/stock/domestic/index/enrollStock/list?{q}"
        data = get_json(url)
        res = (data or {}).get("result") or {}
        rows = res.get("stocks") or []
        if not rows:
            break
        for r in rows:
            code = str(r.get("itemCode") or r.get("id") or "").strip()
            if not code or code in {x["code"] for x in out}:
                continue
            integ = r.get("krxNxtIntegratedPriceInfo") or {}
            out.append({
                "code": code,
                "name": r.get("name") or code,
                "market": r.get("marketType") or "KOSPI",
                "tradableStatus": r.get("tradableStatus"),
                "newlyListed": bool(r.get("newlyListed")),
                "price": num(r.get("currentPrice")),
                "changePct": num(r.get("fluctuationsRatio")),
                "valueEok": round((num(r.get("accumulatedTradingValue")) or 0) / 1e8, 1) or None,
                "valueIntegEok": round((num(integ.get("accumulatedTradingValue")) or 0) / 1e8, 1) or None,
                "marketCapEok": round((num(r.get("marketValue")) or 0) / 1e8, 1) or None,
            })
        has_next = bool(res.get("hasNext"))
        page += 1
    return out


def load_warn():
    try:
        d = json.load(open(WARN_PATH, encoding="utf-8"))
        return {str(r.get("code")): r for r in (d.get("rows") or []) if r.get("code")}
    except Exception:                     # noqa: BLE001
        log("  krx-warn-latest.json 없음 — 관리/경고 제외는 tradableStatus 만으로 판정")
        return {}


# ------------------------------------------------------------------ 2) 일봉
def parse_fchart(raw):
    """fchart XML item data=\"YYYYMMDD|시|고|저|종|거래량\" → [{d,o,h,l,c,v}]"""
    txt = raw.decode("euc-kr", "ignore")
    bars = []
    for m in re.finditer(r'<item data="([^"]+)"', txt):
        p = m.group(1).split("|")
        if len(p) < 6:
            continue
        try:
            bars.append({
                "d": p[0],
                "o": float(p[1]), "h": float(p[2]), "l": float(p[3]),
                "c": float(p[4]), "v": float(p[5]),
            })
        except ValueError:
            continue
    bars.sort(key=lambda b: b["d"])
    return bars


def fetch_candles(code, count=80):
    url = f"https://fchart.stock.naver.com/sise.nhn?symbol={code}&requestType=0&timeframe=day&count={count}"
    return parse_fchart(get(url, timeout=15, retries=1))


def load_cache():
    try:
        with gzip.open(CANDLE_CACHE, "rt", encoding="utf-8") as f:
            return json.load(f)
    except Exception:                     # noqa: BLE001
        return {}


def save_cache(cache):
    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp = CANDLE_CACHE + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)
    os.replace(tmp, CANDLE_CACHE)


def basis_rule(now):
    """장중(15:30 전)이면 오늘 봉을 빼고 '직전 확정 종가'까지로 20일선을 계산한다."""
    today = now.strftime("%Y%m%d")
    closed = (now.hour, now.minute) >= (15, 30)
    return today, closed


def closes_until(bars, today, closed):
    out = []
    for b in bars:
        if b["d"] < today or (b["d"] == today and closed):
            out.append(b)
    return out


def sma(vals, n):
    if len(vals) < n:
        return None
    return sum(vals[-n:]) / n


# ------------------------------------------------------------------ 3) 지수 필터
def fetch_index():
    """코스피 지수 일봉(최근 1년) → 종가·60일선."""
    now = now_kst()
    end = now.strftime("%Y%m%d")
    start = (now - timedelta(days=400)).strftime("%Y%m%d")
    url = ("https://api.finance.naver.com/siseJson.naver?symbol=KOSPI"
           f"&requestType=1&startTime={start}&endTime={end}&timeframe=day")
    raw = get(url, timeout=20).decode("utf-8", "ignore")
    rows = []
    for m in re.finditer(r'\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)', raw):
        rows.append({"d": m.group(1), "o": float(m.group(2)), "h": float(m.group(3)),
                     "l": float(m.group(4)), "c": float(m.group(5))})
    rows.sort(key=lambda r: r["d"])
    today, closed = basis_rule(now)
    bars = [r for r in rows if r["d"] < today or (r["d"] == today and closed)]
    if not bars:
        return None
    ma60 = sma([b["c"] for b in bars], 60)
    ma20 = sma([b["c"] for b in bars], 20)
    last = bars[-1]
    gap = (last["c"] / ma60 - 1) * 100 if ma60 else None
    return {
        "key": "kospi",
        "name": "코스피",
        "date": last["d"],
        "dateLabel": dlong(last["d"]),
        "close": round(last["c"], 2),
        "ma20": round(ma20, 2) if ma20 else None,
        "ma60": round(ma60, 2) if ma60 else None,
        "above60": bool(ma60 and last["c"] >= ma60),
        "gapTo60Pct": round(gap, 2) if gap is not None else None,
        "source": "네이버 지수 일봉(siseJson)",
    }


# ------------------------------------------------------------------ 4) 메인
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="일봉 캐시 무시")
    ap.add_argument("--limit", type=int, default=0, help="앞 N종목만(점검용)")
    ap.add_argument("--dry", action="store_true", help="파일 쓰지 않기")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()

    t0 = time.time()
    now = now_kst()
    today, closed = basis_rule(now)
    log(f"📉 엔벨로프 스캔 {now.strftime('%Y-%m-%d %H:%M')} KST · 기준봉 {'오늘 포함' if closed else '오늘 제외'}")

    errors = []
    try:
        universe = fetch_kospi200()
    except Exception as e:                # noqa: BLE001
        log(f"! 코스피200 구성종목 수집 실패: {e}")
        return 1
    if args.limit:
        universe = universe[: args.limit]
    log(f"  코스피200 구성종목 {len(universe)}종목")

    warn = load_warn()
    excluded = []
    targets = []
    for s in universe:
        name, code = s["name"], s["code"]
        reason = None
        if is_fund_like(name):
            reason = "ETF/ETN/스팩/리츠 등 지수상품"
        elif PREF_PAT.search((name or "").strip()):
            reason = "우선주"
        elif (s.get("tradableStatus") or "tradable") != "tradable":
            reason = f"거래불가({s.get('tradableStatus')})"
        else:
            w = warn.get(code) or {}
            label = str(w.get("warnLabel") or "")
            if w.get("halt"):
                reason = "거래정지(KRX)"
            elif w.get("managed"):
                reason = "관리종목(KRX)"
            elif label in ("투자경고", "투자위험"):
                reason = f"{label}(KRX)"
        if reason:
            excluded.append({"code": code, "name": name, "reason": reason})
            continue
        targets.append(s)

    # 일봉 (캐시 → 없는 종목만 수집)
    cache = {} if args.refresh else load_cache()
    need = [s for s in targets if not (cache.get(s["code"]) and len(cache[s["code"]]) >= MA_PERIOD + 3
                                      and cache[s["code"]][-1]["d"] >= _last_weekday(now))]
    log(f"  일봉 캐시 {len(targets) - len(need)}/{len(targets)} · 새로 받을 {len(need)}종목")

    done = 0
    lock_err = []

    def job(s):
        try:
            return s["code"], fetch_candles(s["code"])
        except Exception as e:            # noqa: BLE001
            lock_err.append(f"{s['code']}:{e}")
            return s["code"], None

    if need:
        with ThreadPoolExecutor(max_workers=max(2, args.workers)) as ex:
            for code, bars in ex.map(job, need):
                done += 1
                if bars:
                    cache[code] = bars
                if done % 40 == 0:
                    log(f"    {done}/{len(need)} ({time.time() - t0:.0f}s)")
    if not args.dry:
        save_cache(cache)
    errors.extend(lock_err[:10])

    # 계산
    rows, bad = [], []
    for s in targets:
        bars = cache.get(s["code"]) or []
        use = closes_until(bars, today, closed)
        if len(use) < MA_PERIOD:
            bad.append({"code": s["code"], "name": s["name"], "reason": f"일봉 {len(use)}봉(<20)"})
            continue
        last = use[-1]
        closes = [b["c"] for b in use]
        ma20 = sma(closes, MA_PERIOD)
        band = ma20 * (1 - BAND_PCT)
        price = s.get("price") if s.get("price") not in (None, 0) else last["c"]
        gap = (price / band - 1) * 100 if band else None
        pct = s.get("changePct")
        if pct is None and len(use) >= 2 and use[-2]["c"]:
            pct = (last["c"] / use[-2]["c"] - 1) * 100
        rows.append({
            "code": s["code"],
            "name": s["name"],
            "price": price,
            "changePct": round(pct, 2) if pct is not None else None,
            "valueEok": s.get("valueIntegEok") or s.get("valueEok"),
            "marketCapEok": s.get("marketCapEok"),
            "ma20": round(ma20, 1),
            "band": round(band, 1),
            "gapPct": round(gap, 2) if gap is not None else None,
            "basisDate": last["d"],
            "belowMa20": bool(price < ma20),
            "candles20": [[b["d"], round(b["c"], 1)] for b in use[-MA_PERIOD:]],
        })

    ok_rows = [r for r in rows if r["gapPct"] is not None]
    ok_rows.sort(key=lambda r: r["gapPct"])
    candidates = [r for r in ok_rows if r["gapPct"] <= NEAR_PCT]
    rest = [r for r in ok_rows if r["gapPct"] > NEAR_PCT]
    near5 = sorted(rest, key=lambda r: abs(r["gapPct"]))[:NEAR_SHOW]

    # 프런트 실시간 감시 목록 — 후보 + 가까운 순(최대 34종목, /api/stock-live 40 상한)
    watch = []
    for r in candidates + sorted(rest, key=lambda r: abs(r["gapPct"])):
        if len(watch) >= WATCH_MAX:
            break
        watch.append(r["code"])

    idx = None
    try:
        idx = fetch_index()
    except Exception as e:                # noqa: BLE001
        errors.append(f"index:{e}")

    basis_dates = [r["basisDate"] for r in rows]
    basis = max(basis_dates) if basis_dates else today
    out = {
        "generatedAt": now.strftime("%Y-%m-%d %H:%M:%S"),
        "generatedAtLabel": now.strftime("%Y-%m-%d %H:%M") + " KST",
        "basisDate": basis,
        "basisLabel": dlong(basis),
        "universe": {
            "name": "코스피200",
            "source": "네이버 증권 코스피200 구성종목(실측)",
            "total": len(universe),
            "excluded": len(excluded),
            "scanned": len(rows),
            "noData": len(bad),
        },
        "rule": {
            "ma": MA_PERIOD,
            "bandPct": BAND_PCT,
            "nearPct": NEAR_PCT,
            "note": "엔벨로프 하단 = 20일 단순이동평균 × 0.80 · 진입 후보 = 현재가가 하단선 +3% 이내 또는 하단선 이하",
        },
        "index": idx,
        "counts": {
            "candidates": len(candidates),
            "belowBand": len([r for r in candidates if r["gapPct"] < 0]),
            "near": len(near5),
            "watch": len(watch),
            "scanned": len(rows),
        },
        "candidates": candidates,
        "near5": near5,
        "watch": watch,
        "excluded": excluded,
        "noData": bad,
        "errors": errors,
        "stocks": ok_rows,
    }

    log(f"  후보 {len(candidates)} · 하단 이탈 {out['counts']['belowBand']} · 근접5 {len(near5)} · 지수 "
        f"{'60일선 위' if idx and idx.get('above60') else '60일선 아래/미확인'} ({time.time() - t0:.0f}s)")
    if candidates:
        for r in candidates[:10]:
            log(f"    · {r['name']}({r['code']}) 현재 {r['price']:,.0f} · MA20 {r['ma20']:,.0f} · 하단 {r['band']:,.0f} · {r['gapPct']:+.2f}%")

    if args.dry:
        print(json.dumps({k: out[k] for k in ("generatedAt", "basisLabel", "index", "counts")}, ensure_ascii=False, indent=1))
        return 0

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    log(f"  저장 {OUT_PATH} ({os.path.getsize(OUT_PATH) / 1024:.0f}KB)")
    # 정적 미러(deploy_repo)도 같은 파일을 갖게 한다 — GitHub Pages 가 그대로 서빙
    try:
        os.makedirs(os.path.dirname(STATIC_OUT), exist_ok=True)
        with open(STATIC_OUT, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        log(f"  저장 {STATIC_OUT}")
    except Exception as e:                # noqa: BLE001
        log(f"  ! 정적 미러 저장 실패(계속): {e}")
    return 0


def _last_weekday(now):
    """캐시 신선도 판정용 — 가장 가까운 평일(공휴일은 모른다)."""
    d = now
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.strftime("%Y%m%d")


if __name__ == "__main__":
    sys.exit(main())
