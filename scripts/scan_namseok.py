#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🎯 남석관(5일선·N형) 전략 스캔 — scan_namseok.py  (2026-12-07 신설)

  부자회사원 × 남석관 6편 원전 기준만 구현한다(추론 금지 · 실측 일봉만 사용).

  ① 후보 추출 (사용자 요약표 「남석관 매매법」 종목 선정 기준 — 2026-12-07 반영)
     · 최근 5거래일 안에 **첫 장대양봉** — 하루 +15% 이상 && 거래대금 300억 이상
     · **120일선 부근 횡보 또는 120일선 돌파** — 장대양봉 당일 종가가 120일선을 상향 돌파했거나,
       당일·직전 20일 종가가 120일선 ±15% 안(부근 횡보)에 있어야 한다. 120봉 미만(상장 120일 미만)은 제외.
     · **3~6개월 대비 최대 거래량** — 장대양봉 당일 거래량이 직전 60~120거래일 중 최대여야 한다.
     · 그 장대양봉 직전 20거래일이 횡보/박스권(range 작음)이면 우대
     · 직전 60거래일 안에 +12% 이상 급등이 2번 이상이면 '고점주'로 제외
  ② 패턴 태그(실측 일봉)
     · `5일선 1차 눌림` : 첫 장대양봉 뒤 1~5일, 종가가 5일선 ±2.5% 이내이며 그 사이 첫 근접
     · `N형(5·10일선 지지)` : +20% 이상 상승 발생 후 3~7거래일 조정(이격 축소)하며
                             5일선 또는 10일선 부근에서 지지(이탈 없음)
     · `양음양`         : 5·10일선 위에서 양봉 → 음봉 → 양봉
  ③ 카드 수치(직장인 자동매수 참고)
     · 현재가 · 등락률 · 거래대금 · 5일선 · 10일선 · 손절 −3% / −5%(타점 기준)

  데이터: scripts/.cache/candles.json.gz (rescan_strategies.py 가 매일 장마감 뒤 갱신하는
          전 종목 fchart 일봉 260봉 캐시) — 별도 네트워크 일봉 수집 없음.
  출력  : public/data/namseok-latest.json + 정적 미러(deploy_repo/data/namseok-latest.json)

    python3 scripts/scan_namseok.py              # 1회 스캔(이름·시총은 네이버 랭킹에서 보충)
    python3 scripts/scan_namseok.py --dry        # 파일 쓰지 않고 요약만
    python3 scripts/scan_namseok.py --limit 50   # 점검용

종료 코드: 0 정상 · 1 오류(캐시 없음 등)
"""
import argparse
import gzip
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PUB = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(PUB, "data")
CACHE_DIR = os.path.join(HERE, ".cache")
CANDLE_CACHE = os.path.join(CACHE_DIR, "candles.json.gz")
THEME_CACHE = os.path.join(CACHE_DIR, "themes.json")
NAME_CACHE = os.path.join(CACHE_DIR, "namseok_names.json")
OUT_PATH = os.path.join(DATA_DIR, "namseok-latest.json")
REPO_ROOT = os.path.dirname(ROOT)
STATIC_OUT = os.path.join(REPO_ROOT, "deploy_repo", "data", "namseok-latest.json")
WARN_PATHS = [os.path.join(DATA_DIR, "krx-warn-latest.json"),
              os.path.join(REPO_ROOT, "deploy_repo", "data", "krx-warn-latest.json")]

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36"}

EXPLODE_PCT = 15.0        # 첫 장대양봉: 하루 +15% 이상
EXPLODE_VALUE_EOK = 300   # 그날 거래대금 300억 이상
LOOKBACK = 5              # 최근 5거래일 안의 장대양봉
N_LOOKBACK = 7            # N형 전용 — 대량거래 뒤 3~7거래일 조정을 보려면 장대양봉이 7거래일 전까지일 수 있다
PRIOR_BIG_PCT = 12.0      # 직전 60거래일 '+12% 이상' 급등 횟수
PRIOR_BIG_MAX = 1         # 2회 이상이면 고점주로 제외
NEAR_MA5 = 2.5            # 5일선 ±2.5%
NEAR_MA10 = 3.0
NEAR_MA20 = 3.0
MA120_TOL = 15.0          # 120일선 '부근' — 당일/직전 20일 종가가 120일선 ±15% 안
MA120_BAND_SHARE = 0.6    # 직전 20일 중 이 밴드 안에 머문 비율(횡보 판정)
VOL_WIN_MIN = 60          # 최대 거래량 비교 최소 3개월(60거래일)
VOL_WIN_MAX = 120         # 최대 거래량 비교 최대 6개월(120거래일)
N_MIN_PCT = 20.0          # N형: 장대양봉 +20% 이상 상승
N_DAYS_MIN = 3            # N형: 대량거래 뒤 3~7거래일 조정
N_DAYS_MAX = 7
N_NEAR = 3.0              # N형: 5일선·10일선 부근 ±3% 지지
WATCH_MAX = 40            # 프런트 /api/stock-live 감시 종목 수(최대 40)

ETF_PAT = re.compile(r"(KODEX|TIGER|ARIRANG|KBSTAR|HANARO|ACE |RISE |PLUS |TIMEFOLIO|KTOP|FOCUS|SOL |ETN|레버리지|인버스|스팩)")
PREF_PAT = re.compile(r"(우B?|우C|1우|2우B?|3우B?)$")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def now_kst():
    return datetime.now(KST)


def getj(url, timeout=10):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def num(v):
    try:
        n = float(v)
        return n if n == n and abs(n) != float("inf") else None
    except Exception:      # noqa: BLE001
        return None


def _pnum(v):
    try:
        return float(str(v).replace(",", ""))
    except Exception:      # noqa: BLE001
        return None


def pct(a, b):
    return (a / b - 1.0) * 100.0 if b else 0.0


def sma(vals, p):
    if len(vals) < p:
        return None
    return sum(vals[-p:]) / p


def tick(price):
    """호가단위 반올림 — 카드 숫자가 실제 주문 가능한 가격이 되게."""
    p = abs(price)
    if p < 2000:
        u = 1
    elif p < 5000:
        u = 5
    elif p < 20000:
        u = 10
    elif p < 50000:
        u = 50
    elif p < 200000:
        u = 100
    elif p < 500000:
        u = 500
    else:
        u = 1000
    return int(round(price / u) * u)


def dlong(ymd):
    try:
        d = datetime.strptime(str(ymd), "%Y%m%d")
        return d.strftime("%Y-%m-%d") + "(" + "월화수목금토일"[d.weekday()] + ")"
    except Exception:      # noqa: BLE001
        return str(ymd or "")


def load_names(force=False):
    """이름·시총 — 네이버 시가총액 랭킹(KOSPI·KOSDAQ). 하루 1회 캐시."""
    today = now_kst().strftime("%Y%m%d")
    if not force and os.path.exists(NAME_CACHE):
        try:
            d = json.load(open(NAME_CACHE, encoding="utf-8"))
            if d.get("date") == today and d.get("v") == 2 and d.get("stocks"):
                log(f"  이름 캐시 {len(d['stocks'])}종목 재사용({d['date']})")
                return d["stocks"]
        except Exception:      # noqa: BLE001
            pass
    out = {}
    for market in ("KOSPI", "KOSDAQ"):
        for p in range(1, 40):
            try:
                d = getj(f"https://m.stock.naver.com/api/stocks/marketValue/{market}?page={p}&pageSize=100")
            except Exception as e:   # noqa: BLE001
                log(f"  ! 이름 랭킹 {market} p{p}: {e}")
                break
            rows = d.get("stocks") or []
            if not rows:
                break
            for r in rows:
                code = str(r.get("itemCode") or "")
                if not re.match(r"^\d{6}$", code):
                    continue
                out[code] = {
                    "name": r.get("stockName") or code,
                    "market": "코스피" if market == "KOSPI" else "코스닥",
                    "cap": round(num(r.get("marketValue")) or 0, 1),
                    # 🕒 장마감 직후 스캔은 fchart 당일 봉이 미완성(15:00 전후 값)일 수 있어
                    #    랭킹의 '오늘 종가·거래량'으로 당일 봉을 보정한다(2026-12-07).
                    "close": _pnum(r.get("closePrice")),
                    "volume": _pnum(r.get("accumulatedTradingVolume")),
                }
            total = num(d.get("totalCount"))
            if total and p * 100 >= total:
                break
            time.sleep(0.03)
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        json.dump({"v": 2, "date": today, "stocks": out}, open(NAME_CACHE, "w", encoding="utf-8"),
                  ensure_ascii=False, separators=(",", ":"))
    except Exception:      # noqa: BLE001
        pass
    log(f"  이름·시총 {len(out)}종목 확보")
    return out


def load_blocked():
    """관리종목·거래정지·투자경고/위험 — KRX 공식 플래그가 있는 종목은 후보에서 뺀다."""
    blocked = {}
    for p in WARN_PATHS:
        if not os.path.exists(p):
            continue
        try:
            d = json.load(open(p, encoding="utf-8"))
            for r in d.get("rows") or []:
                code = str(r.get("code") or "")
                if not code:
                    continue
                lab = r.get("warnLabel") or ""
                if r.get("managed") or r.get("halt") or lab in ("투자경고", "투자위험"):
                    blocked[code] = lab or ("관리종목" if r.get("managed") else "거래정지")
        except Exception:      # noqa: BLE001
            continue
    return blocked


def load_themes():
    try:
        d = json.load(open(THEME_CACHE, encoding="utf-8"))
        return d.get("groups") or []
    except Exception:      # noqa: BLE001
        return []


def build(cache, basis, uni=None, themes=None, names=None, limit=0):
    """남석관 스캔 본체 — rescan_strategies.py 도 이 함수를 그대로 부른다.

    uni: [{'code','name','market','cap'}] (없으면 names/코드로 대체)
    반환: 남석관 JSON(dict)
    """
    names = dict(names or {})
    if uni:
        for u in uni:
            c = u.get("code")
            if c:
                close = u.get("close") or names.get(c, {}).get("close")
                vol = u.get("volume")
                if not vol and close and u.get("value_eok"):
                    vol = float(u["value_eok"]) * 1e8 / float(close)   # 억원 → 주식수
                names[c] = {"name": u.get("name") or names.get(c, {}).get("name") or c,
                            "market": u.get("market") or names.get(c, {}).get("market"),
                            "cap": u.get("cap") or names.get(c, {}).get("cap"),
                            "close": close, "volume": vol}
    themes = themes if themes is not None else load_themes()
    blocked = load_blocked()
    # 랭킹의 '현재 종가·거래량'으로 캐시의 미완성 당일 봉을 덮는다.
    #   · 장마감(15:30) 뒤 basis==오늘  → 랭킹 종가 = 오늘 확정 종가
    #   · 휴장일·장전(basis<오늘, 09:00 전) → 랭킹 종가 = 직전 거래일(=basis) 종가
    #   · 장중(basis=직전 거래일, 09:00~15:30)에는 덮지 않는다 — 오늘 실시간가로 어제 봉을 바꾸면 안 된다.
    now_ = now_kst()
    today_ymd = now_.strftime("%Y%m%d")
    minutes = now_.hour * 60 + now_.minute
    fix_today = {}
    if basis == today_ymd:
        fix_today = {c: inf for c, inf in names.items() if inf.get("close")}
    elif basis < today_ymd:
        try:
            wd = datetime.strptime(today_ymd, "%Y%m%d").weekday()
            trading_today = wd < 5 and not (minutes < 9 * 60)
        except Exception:      # noqa: BLE001
            trading_today = True
        if not trading_today:
            fix_today = {c: inf for c, inf in names.items() if inf.get("close")}

    # 테마 구성종목 맵(코드 → 테마 목록) — 섹터 동반 상승 판정용
    code_themes = {}
    for g in themes:
        members = [m.get("code") for m in (g.get("members") or []) if m.get("code")]
        if len(members) < 2:
            continue
        for c in members:
            code_themes.setdefault(c, []).append({"name": g.get("name"), "members": members})

    # 날짜별 등락률(급등일 섹터 동반 판정) — 필요한 날짜만 계산해 캐시
    date_pct = {}

    def pct_on(date):
        if date in date_pct:
            return date_pct[date]
        m = {}
        for c, cs in cache.items():
            for i in range(len(cs) - 1, 0, -1):
                if cs[i]["date"] == date:
                    m[c] = pct(cs[i]["c"], cs[i - 1]["c"])
                    break
                if cs[i]["date"] < date:
                    break
        date_pct[date] = m
        return m

    stocks = []
    excluded = {}
    scanned = 0
    codes = list(cache.keys())
    if limit:
        codes = codes[:limit]

    def excl(reason):
        excluded[reason] = excluded.get(reason, 0) + 1

    for code in codes:
        cs = cache.get(code) or []
        # 기준일까지만 — 장중 스캔이면 다음 봉이 섞이지 않게
        bars = [b for b in cs if b["date"] <= basis]
        if len(bars) < 40:
            continue
        info = names.get(code) or {}
        name = info.get("name") or code
        if ETF_PAT.search(name) or PREF_PAT.search(name) or "리츠" in str(name)[:2]:
            continue
        if code in blocked:
            excl("관리·경고·정지")
            continue
        scanned += 1
        fx = fix_today.get(code)
        if fx and bars[-1]["date"] == basis:
            c0 = fx.get("close")
            # 우선주·권리 조정 등으로 크게 다르면 손대지 않는다(실측 우선, 10% 상한)
            if c0 and c0 > 0 and bars[-1]["c"] and abs(c0 / bars[-1]["c"] - 1) <= 0.10:
                last = dict(bars[-1])
                last["c"] = c0
                last["h"] = max(last["h"] or c0, c0)
                last["l"] = min(last["l"] or c0, c0)
                if fx.get("volume"):
                    last["v"] = fx["volume"]
                bars[-1] = last
        n = len(bars)
        closes = [b["c"] for b in bars]

        # ① 최근 5거래일 안 첫 장대양봉
        cand = None
        for j in range(max(1, n - LOOKBACK), n):
            p = pct(closes[j], closes[j - 1])
            v = bars[j]["v"] * closes[j] / 1e8
            if p >= EXPLODE_PCT and v >= EXPLODE_VALUE_EOK:
                cand = (j, p, v)
                break
        # N형 보조 통과 — 장대양봉이 6~7거래일 전이어도 3~7거래일 조정 뒤
        #   5·10일선 지지가 성립하면 N형 후보로만 올린다(기본 후보 목록은 늘리지 않는다).
        n_only = False
        if not cand:
            for j in range(max(1, n - N_LOOKBACK), n):
                p = pct(closes[j], closes[j - 1])
                v = bars[j]["v"] * closes[j] / 1e8
                if p >= EXPLODE_PCT and v >= EXPLODE_VALUE_EOK:
                    cand = (j, p, v)
                    n_only = True
                    break
        if not cand:
            continue
        j, pj, vj = cand

        prior = [pct(closes[k], closes[k - 1]) for k in range(max(1, j - 60), j)]
        prior_big = sum(1 for x in prior if x >= PRIOR_BIG_PCT)
        if prior_big > PRIOR_BIG_MAX:
            if not n_only:
                excl("고점주(급등 반복)")
            continue

        # ①-1 120일선 — 장대양봉 당일 기준.
        #   · 돌파: 직전일 종가 < 120일선 <= 당일 종가
        #   · 부근: 당일/직전일 종가가 ±15% 안, 또는 직전 20일 종가의 60% 이상이 밴드 안(횡보)
        if j + 1 < 120:
            excl("120일선 미달(상장 120일 미만)")
            continue
        ma120_j = sma(closes[:j + 1], 120)
        if not ma120_j or ma120_j <= 0:
            excl("120일선 미달(상장 120일 미만)")
            continue
        dist120_j = pct(closes[j], ma120_j)          # 당일 종가 vs 120일선
        dist120_prev = pct(closes[j - 1], ma120_j)   # 직전일 종가 vs 120일선
        break120 = closes[j - 1] < ma120_j <= closes[j]
        near120 = min(abs(dist120_j), abs(dist120_prev)) <= MA120_TOL
        win20p = closes[max(0, j - 20):j]
        inband = sum(1 for c in win20p if abs(pct(c, ma120_j)) <= MA120_TOL) if win20p else 0
        if not near120 and win20p:
            near120 = inband >= max(1, int(round(len(win20p) * MA120_BAND_SHARE)))
        if not (break120 or near120):
            if not n_only:
                excl("120일선 부근·돌파 아님")
            continue

        # ①-2 3~6개월(60~120거래일) 대비 최대 거래량 — 장대양봉 당일이 그 구간 최대여야 한다
        vwin = bars[max(0, j - VOL_WIN_MAX):j]
        if len(vwin) < VOL_WIN_MIN:
            excl("거래량 비교 구간 부족")
            continue
        vmax = max((b.get("v") or 0) for b in vwin)
        vj_raw = bars[j].get("v") or 0
        if vmax <= 0 or vj_raw < vmax:
            if not n_only:
                excl("3~6개월 최대 거래량 아님")
            continue

        ma5, ma10, ma20 = sma(closes, 5), sma(closes, 10), sma(closes, 20)
        if not ma5 or not ma10 or not ma20:
            continue
        price = closes[-1]
        dist5 = pct(price, ma5)
        dist10 = pct(price, ma10)
        dist20 = pct(price, ma20)
        days = n - 1 - j

        # 직전 20일 박스권 폭
        box = closes[max(0, j - 20):j]
        box_range = pct(max(box), min(box)) if box else None

        # 5일선 '첫' 근접 여부 — 장대양봉 다음날부터 오늘 전까지 5일선 ±2.5% 안에 든 적이 없어야
        low = bars[-1]["l"]
        first_touch = True
        for k in range(j + 1, n - 1):
            m5k = sma(closes[:k + 1], 5)
            if m5k and (abs(pct(closes[k], m5k)) <= NEAR_MA5 or bars[k]["l"] <= m5k * 1.005):
                first_touch = False
                break

        # 양음양 — 5·10일선 위 양봉 → 음봉 → 양봉
        yyy = False
        if n >= 4:
            b1, b2, b3 = bars[-3], bars[-2], bars[-1]
            yyy = (b1["c"] > b1["o"] and b2["c"] < b2["o"] and b3["c"] > b3["o"]
                   and closes[-2] > ma5 and closes[-2] > ma10 and price > ma5 and price > ma10)

        # N형 — 요약표 원전: "장기간 횡보 중 +20% 이상 상승 발생 후, 대량 거래 이후
        #        3~7거래일간 하락(이격 축소) → 5일선 또는 10일선 지지 시 매수"
        #   · +20% 이상 상승(pj) · 3~7거래일 경과(days) · 장대양봉 종가보다 아래로 이격 축소
        #   · 5일선 또는 10일선 ±3% 부근에서 지지(그 선을 깨지 않음)
        sup5 = abs(dist5) <= N_NEAR and price >= ma5 * 0.97
        sup10 = abs(dist10) <= N_NEAR and price >= ma10 * 0.97
        n_ok = (pj >= N_MIN_PCT - 1e-9
                and N_DAYS_MIN <= days <= N_DAYS_MAX
                and price < closes[j]
                and (sup5 or sup10))
        # 6~7거래일 전 장대양봉은 N형이 성립할 때만 카드로 올린다.
        if n_only and not n_ok:
            continue

        patterns = []
        near5 = days >= 1 and (abs(dist5) <= NEAR_MA5 or low <= ma5 * 1.005)
        second_touch = bool(near5 and not first_touch)
        # 1차 눌림은 '5일선 위/±2.5%'까지만 — 5일선을 -3% 넘게 깬 종목은 눌림이 아니라 이탈이다.
        if near5 and first_touch and price >= ma5 * 0.97:
            patterns.append("ma5")
        if n_ok:
            patterns.append("n")
        if yyy:
            patterns.append("yyy")

        if "ma5" in patterns:
            state = "ma5"
        elif "n" in patterns:
            state = "n"
        elif "yyy" in patterns:
            state = "yyy"
        elif price < ma20 * 0.95 or price < ma10 * 0.95:
            state = "broken"
        elif dist5 > 5:
            state = "wait"        # 눌림 대기 — 추격 매수 금지
        else:
            state = "far"

        if state == "broken":
            excl("10·20일선 이탈")
            continue

        entry = ma5 if state == "ma5" else (ma10 if state == "n" else ma10)
        # 손절은 '타점과 현재가 중 낮은 쪽' 기준 — 현재가가 이미 타점 아래면 손절가가 위로 뜨지 않게.
        stop_base = min(entry, price)
        stop3 = tick(stop_base * 0.97)
        stop5 = tick(stop_base * 0.95)

        # 섹터 동반 상승 — 장대양봉 당일 같은 테마에서 +5% 이상 종목 수
        pm = pct_on(bars[j]["date"])
        theme = None
        best = 0
        for t in code_themes.get(code, []):
            up, tot = 0, 0
            for m in t["members"]:
                if m == code:
                    continue
                if m in pm:
                    tot += 1
                    if pm[m] >= 5.0:
                        up += 1
            if up > best:
                best = up
                theme = {"name": t["name"], "up": up, "members": len(t["members"])}

        tags = []
        if "ma5" in patterns:
            tags.append("5일선 1차 눌림")
        if "n" in patterns:
            tags.append("N형(5·10일선 지지)")
        if "yyy" in patterns:
            tags.append("양음양")
        if not tags:
            tags.append("5일선 재접근(첫 터치 아님)" if second_touch else
                        ("장대양봉 후 눌림 대기" if state == "wait" else "눌림 미충족"))
        vol_ratio = (vj_raw / vmax) if vmax else None
        if break120:
            r120 = "120일선 돌파"
        elif min(abs(dist120_j), abs(dist120_prev)) <= MA120_TOL:
            # 당일·직전일 종가가 120일선 부근 — 실제 이격을 그대로 적는다
            r120 = f"120일선 부근 횡보({dist120_prev if abs(dist120_prev) < abs(dist120_j) else dist120_j:+.1f}%)"
        else:
            r120 = f"120일선 부근 횡보(직전 20일 중 {inband}일 ±{MA120_TOL:.0f}% 안)"
        reason = (f"{dlong(bars[j]['date'])} 첫 장대양봉 +{pj:.1f}% · 대금 {vj:,.0f}억"
                  + f" · {r120}"
                  + (f" · 3~6개월 최대 거래량 ×{vol_ratio:.1f}" if vol_ratio else "")
                  + (f" · 직전 20일 박스 {box_range:.1f}%" if box_range is not None else "")
                  + (f" · {theme['name']} 동반 {theme['up']}종목↑" if theme and theme["up"] >= 2 else ""))

        stocks.append({
            "code": code, "name": name,
            "market": info.get("market") or None,
            "price": int(price), "changePct": round(pct(price, closes[-2]) if n >= 2 else 0, 2),
            "valueEok": round(bars[-1]["v"] * price / 1e8, 1),
            "marketCapEok": info.get("cap") or None,
            "ma5": round(ma5, 2), "ma10": round(ma10, 2), "ma20": round(ma20, 2),
            "ma120": round(ma120_j, 2), "distMa120": round(dist120_j, 2),
            "distMa120Prev": round(dist120_prev, 2),
            "ma120BandDays": inband, "ma120BandTotal": len(win20p),
            "break120": bool(break120), "near120": bool(near120),
            "volMaxEok": round(vmax * closes[j] / 1e8, 1), "volRatio": round(vol_ratio, 2) if vol_ratio else None,
            "volWinDays": len(vwin),
            "distMa5": round(dist5, 2), "distMa10": round(dist10, 2), "distMa20": round(dist20, 2),
            "entry": int(entry), "entryLabel": "5일선" if state == "ma5" else "10일선",
            "stop3": stop3, "stop5": stop5,
            "explodeDate": bars[j]["date"], "explodePct": round(pj, 2),
            "explodeValueEok": round(vj, 1), "explodeDays": days,
            "priorBig60": prior_big, "boxRangePct": round(box_range, 1) if box_range is not None else None,
            "firstBox": bool(box_range is not None and box_range <= 25.0),
            "patterns": patterns, "patternLabels": tags,
            "secondTouch": second_touch,
            "state": state, "reason": reason,
            "theme": theme, "basisDate": basis
        })

    order = {"ma5": 0, "n": 1, "yyy": 2, "wait": 3, "far": 4}
    stocks.sort(key=lambda s: (order.get(s["state"], 9),
                               abs(s["distMa5"]) if s["state"] == "ma5"
                               else (abs(s["distMa10"]) if s["state"] in ("n", "far") else s["explodeDays"])))

    counts = {}
    for s in stocks:
        counts[s["state"]] = counts.get(s["state"], 0) + 1

    watch = [s["code"] for s in stocks][:WATCH_MAX]
    return {
        "schema": "fox-namseok/v1",
        "generatedAt": now_kst().strftime("%Y-%m-%d %H:%M:%S"),
        "generatedAtLabel": now_kst().strftime("%m/%d(%a) %H:%M").replace("Mon", "월").replace("Tue", "화")
                              .replace("Wed", "수").replace("Thu", "목").replace("Fri", "금")
                              .replace("Sat", "토").replace("Sun", "일"),
        "basisDate": basis,
        "basisLabel": dlong(basis),
        "source": "남석관 매매법 요약표 — 120일선 부근·돌파 + 3~6개월 최대 거래량 + 첫 장대양봉 → 5일선/10일선 1차 눌림",
        "sourceRef": "사용자 제공 「남석관 매매법」 요약표(종목선정 ①, N형 ③) — 거래대금 300억 기준은 사용자 기존 기준 유지",
        "ruleSummary": "① 120일선 부근 횡보 또는 120일선 돌파 · 3~6개월 대비 최대 거래량 · 첫 장대양봉(+15%↑·300억↑) → ② 5일선 1차 눌림 / N형(+20%↑ 후 3~7거래일 조정·5·10일선 지지) / 양음양",
        "rule": {
            "explodePct": EXPLODE_PCT, "explodeValueEok": EXPLODE_VALUE_EOK,
            "lookback": LOOKBACK, "nearMa5": NEAR_MA5, "nearMa10": NEAR_MA10,
            "nearMa20": NEAR_MA20, "priorBigPct": PRIOR_BIG_PCT, "priorBigMax": PRIOR_BIG_MAX,
            "boxPct": 25.0,
            "ma120Tol": MA120_TOL, "ma120BandShare": MA120_BAND_SHARE,
            "volWinMin": VOL_WIN_MIN, "volWinMax": VOL_WIN_MAX,
            "nMinPct": N_MIN_PCT, "nDaysMin": N_DAYS_MIN, "nDaysMax": N_DAYS_MAX, "nNear": N_NEAR
        },
        "universe": {"scanned": scanned, "excludedDetail": excluded},
        "counts": {"total": len(stocks), "ma5": counts.get("ma5", 0), "n": counts.get("n", 0),
                   "yyy": counts.get("yyy", 0), "wait": counts.get("wait", 0), "far": counts.get("far", 0)},
        "watch": watch,
        "stocks": stocks
    }


def save(payload, dry=False):
    js = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    # API(strategyLive)가 읽는 작은 요약 — 큰 목록과 분리해 워커 번들 의존을 줄인다.
    summary = {
        "basisDate": payload.get("basisDate"), "basisLabel": payload.get("basisLabel"),
        "generatedAt": payload.get("generatedAt"), "counts": payload.get("counts"),
        "total": len(payload.get("stocks") or []),
    }
    sj = json.dumps(summary, ensure_ascii=False, separators=(",", ":"))
    for pth in (os.path.join(DATA_DIR, "namseok-summary.json"),
                os.path.join(REPO_ROOT, "deploy_repo", "data", "namseok-summary.json")):
        try:
            if os.path.isdir(os.path.dirname(pth)):
                open(pth, "w", encoding="utf-8").write(sj)
        except Exception:      # noqa: BLE001
            pass
    paths = [OUT_PATH, STATIC_OUT]
    if dry:
        return paths
    for p in paths:
        if os.path.dirname(p) and not os.path.exists(os.path.dirname(p)):
            continue
        with open(p, "w", encoding="utf-8") as f:
            f.write(js)
    return paths


def main():
    ap = argparse.ArgumentParser(description="남석관(5일선·N형) 전략 스캔")
    ap.add_argument("--basis", help="기준일 강제(YYYYMMDD)")
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--no-names", action="store_true", help="이름 랭킹 조회 없이 캐시/코드만")
    args = ap.parse_args()

    if not os.path.exists(CANDLE_CACHE):
        log(f"! 일봉 캐시가 없습니다: {CANDLE_CACHE} — rescan_strategies.py 를 먼저 실행하세요")
        return 1
    cache = json.load(gzip.open(CANDLE_CACHE, "rt", encoding="utf-8"))
    if not cache:
        log("! 일봉 캐시가 비어 있습니다")
        return 1

    last_dates = [cs[-1]["date"] for cs in cache.values() if cs]
    basis = args.basis or max(last_dates)
    names = {} if args.no_names else load_names()
    t0 = time.time()
    payload = build(cache, basis, names=names, limit=args.limit)
    paths = save(payload, dry=args.dry)
    print(json.dumps({
        "ok": True, "basisDate": payload["basisDate"], "basisLabel": payload["basisLabel"],
        "scanned": payload["universe"]["scanned"], "counts": payload["counts"],
        "excluded": payload["universe"]["excludedDetail"],
        "top": [f"{s['name']}({s['code']}) {s['state']} 5일선 {s['ma5']:.0f} 10일선 {s['ma10']:.0f}" for s in payload["stocks"][:8]],
        "tookSec": round(time.time() - t0, 1),
        "wrote": [] if args.dry else paths
    }, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
