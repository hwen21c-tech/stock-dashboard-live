#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📊 관제탑 전략 백테스트 실측 빌더 (build_backtest.py)

관제탑(전략 탭)이 **실제로 그날 포착했던 종목**과, 그 뒤 **실제 일봉**을 맞붙여
전략별 표본 수(N)·승률·평균 수익률·손익비를 계산한다.

    ── 원칙 ─────────────────────────────────────────────────────────────
    1) 수치는 절대 만들지 않는다. 포착 기록에 없던 종목은 넣지 않고,
       일봉이 없는 종목은 'no_bar' 로 표시해 표본에서 뺀다(0% 로 채우지 않는다).
    2) 포착 시점 이후의 데이터만 결과로 쓴다(포인트-인-타임).
       · 포착 = 기준일(basisDate) 정규장 종가 시점의 스캔 결과
       · 진입가 = 그 스냅샷에 기록된 가격(화면에 떴던 값) — 실측 확정 종가와의
         편차는 integrity 항목으로 따로 보고한다(2% 넘게 벌어진 건도 숨기지 않는다).
       · 결과 = 기준일 **다음 거래일부터**의 시가·고가·저가·종가
    3) 장중에 아직 끝나지 않은 봉은 쓰지 않는다(오늘 15:30 이전 = 미완성).

    ── 포착 기록의 출처 ────────────────────────────────────────────────
    · data/backtest_picks.json  : 누적 포착 원장(이 파일이 1차 기준)
    · public/data/{전략}-latest.json : 지금 화면에 떠 있는 최신 스캔(자동 추가)
    · public/data/archives/*.json    : 그날 자정 아카이브(만쥬 종가베팅·주도테마 대장)
    · --git-history : sd_live git 히스토리의 옛 스냅샷을 훑어 원장을 **처음부터** 채운다
      (CI 는 fetch-depth 1 이라 히스토리가 없으므로, 커밋된 원장을 그대로 쓴다)

    ── 2026-12-11 보강 (awesome-claude-trading 적용) ───────────────────
    · (A) 실제 거래비용: 왕복 수수료 0.015%×2 + 증권거래세 0.15%(매도) +
          슬리피지 0.05%×2 = 왕복 0.28%p 를 모든 건에서 빼고 '순수익률'로 채점한다.
          총수익률(비용 전)은 gross 로 함께 남긴다 — 차이를 숨기지 않는다.
    · (A) 리스크 지표: 진입~청산을 일별로 평가(mark-to-market)한 동일비중 곡선에서
          MDD·샤프·소르티노·일별 t값을 낸다. 청산 손익만 이어 붙이면 보유 중 낙폭이
          사라지므로 일별 평가 방식을 쓴다. 표본 신뢰도 등급도 함께 낸다.
    · (B) 12대 함정 무결성 진단: awesome-claude-trading/backtesting/pitfalls.md 의
          12개 항목을 우리 엔진의 실측값으로 pass/warn/fail 판정해 화면에 그대로 노출한다.
    · (C) awesome-claude-trading 44개 전략 중 국내 일봉으로 검증 가능한 3개를
          같은 KRX 기간·같은 비용으로 스캔 백테스트해 한 표에서 비교한다.
          (52주 신고가 모멘텀 · 단기 평균회귀 · 시계열 모멘텀)

    ── 출력 ────────────────────────────────────────────────────────────
    · deploy_repo/data/backtest_stats.json   (+ sd_live/public/data/ 사본)
    · deploy_repo/data/backtest_picks.json   (+ sd_live/public/data/ 사본)

    사용:
      python3 scripts/build_backtest.py                     # 원장 갱신 + 통계 산출
      python3 scripts/build_backtest.py --git-history        # 원장을 git 히스토리로 시드
      python3 scripts/build_backtest.py --refresh-bars       # 일봉을 네이버에서 다시 받기
      python3 scripts/build_backtest.py --dry                # 파일 쓰지 않고 요약만
"""

import argparse
import gzip
import json
import math
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                     # sd_live
PUB = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(PUB, "data")
CACHE_DIR = os.path.join(HERE, ".cache")
BARS_CACHE = os.path.join(CACHE_DIR, "backtest_bars.json")
SCAN_CACHE = os.path.join(CACHE_DIR, "candles.json.gz")
WORK = os.path.dirname(ROOT)                     # /workspace
DEPLOY = os.path.join(WORK, "deploy_repo")

PICKS_NAME = "backtest_picks.json"
STATS_NAME = "backtest_stats.json"

UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36"}
FCHART = "https://fchart.stock.naver.com/sise.nhn?symbol={code}&timeframe=day&count={count}&requestType=0"

# ---------------------------------------------------------------------------
# 전략 정의 — 기준(rule)은 그 전략 원전의 진입·청산 방식에 맞춘다.
#   open : 기준일 종가 매수 → 익일 시가 매도 (종가베팅 계열 원전 그대로)
#   d1o  : 익일 시가 매수 → 익일 종가 매도 (포착 뒤 다음날 진입하는 계열의 1일 보유)
#   d3o  : 익일 시가 매수 → 3거래일 뒤 종가 매도
# ---------------------------------------------------------------------------
STRATEGIES = [
    {
        "key": "manju", "name": "만쥬 종가베팅", "short": "만쥬", "emoji": "🎯", "color": "#10b981",
        "origin": "만쥬 4대기준 · 테마주도주/수급주도주 2트랙 — 17:30 탐색 → 대체거래소(NXT) 애프터마켓 19:30~19:50 매수 → 익일 09:00 시가 매도",
        "rule": "nxt",
        "ruleWhy": "원전 타임라인대로 대체거래소(NXT) 애프터마켓 19:30~19:50 매수 → 익일 09:00 시가 매도이므로 'NXT 애프터마켓 픽가 → 익일 시가'가 실제 손익이다(정규장 15:20 종가 매수가 아니다).",
        "source": "data/archives/*.json · manjuPicks(fox-api closingPicks — NXT 픽가 우선)",
    },
    {
        "key": "jongbe", "name": "신정재 종가베팅", "short": "신정재", "emoji": "🏆", "color": "#f59e0b",
        "origin": "신정재 원전 ①~④ 패턴 · 6대 팁",
        "rule": "open",
        "ruleWhy": "15:18~15:20 종가 매수 → 익일 09:05 전 전량 청산. 종가→익일 시가가 원전 손익이다.",
        "source": "data/jongbe-latest.json · stocks(track p1~p4·shin)",
    },
    {
        "key": "honginki", "name": "홍인기 D+0 기준봉", "short": "홍인기", "emoji": "🎯", "color": "#a855f7",
        "origin": "전고점 돌파 장대양봉 기준봉 → D+1 눌림 매수",
        "rule": "d1o",
        "ruleWhy": "기준봉은 장 마감 뒤 확정되므로 실제 매수는 다음 거래일. 익일 시가 진입 → 익일 종가 1일 보유로 채점한다.",
        "source": "data/honginki-latest.json · cards(kind=D0)",
    },
    {
        "key": "bijoong", "name": "비중법사 기준봉", "short": "비중법사", "emoji": "📊", "color": "#34d399",
        "origin": "몸통 +10%·거래대금 300억 기준봉 → 1일차 4분할",
        "rule": "d1o",
        "ruleWhy": "기준봉 다음 거래일 1일차 분할 진입이 원전이므로 익일 시가 → 익일 종가로 채점한다.",
        "source": "data/bijoong-latest.json · cards(기준봉)",
    },
    {
        "key": "kkangto", "name": "깡토 추세추종", "short": "깡토", "emoji": "📈", "color": "#8b5cf6",
        "origin": "120일 전고점 돌파 · 2%룰 5유닛 추세 보유",
        "rule": "d3o",
        "ruleWhy": "추세추종은 하루 청산이 아니라 5유닛 보유가 원전이므로 익일 시가 → 3거래일 뒤 종가로 채점한다.",
        "source": "data/kkangto-latest.json · cards(section=break)",
    },
    {
        "key": "namseok", "name": "남석관 5일선·N형", "short": "남석관", "emoji": "🎯", "color": "#22c55e",
        "origin": "첫 장대양봉 뒤 5·10일선 1차 눌림 매수",
        "rule": "d1o",
        "ruleWhy": "눌림 자동매수는 다음 거래일 시가 진입이 현실적이므로 익일 시가 → 익일 종가(1일)로 채점한다.",
        "source": "data/namseok-latest.json · stocks(state=ma5·n·yyy)",
    },
    {
        "key": "theme", "name": "주도테마 대장", "short": "주도테마", "emoji": "🔥", "color": "#38bdf8",
        "origin": "아카이브에 기록된 그날 주도테마 1~3위 대장주",
        "rule": "d1o",
        "ruleWhy": "대장주는 상한가(종가=고가) 마감이 많아 그 종가에 사는 건 체결되지 않는다. 다음 거래일 시가 진입 → 같은 날 종가로 채점한다(체결 가능한 기준).",
        "source": "data/archives/*.json · themes[].leader",
    },
]
# ---------------------------------------------------------------------------
# 어디까지나 '실전 손익' 기준 — 왕복 비용 0.28%p (awesome-claude-trading 3번 함정 대응)
#   위탁수수료 0.015% 편도(온라인) · 증권거래세 0.15%(매도 시, 농특세 포함) · 슬리피지 0.05% 편도
# ---------------------------------------------------------------------------
COST = {"commissionPct": 0.015, "taxPct": 0.15, "slippagePct": 0.05}
COST_RT = round(COST["commissionPct"] * 2 + COST["taxPct"] + COST["slippagePct"] * 2, 3)

# ---------------------------------------------------------------------------
# 📚 awesome-claude-trading (RitOnchain) — 44개 전략 중 국내 일봉으로 검증 가능한 3개
#   원전은 '월/주 리밸런스 포트폴리오'라서 그대로는 개인 계좌에서 체결되지 않는다.
#   우리 표의 다른 전략과 같은 잣대로 비교하려면 진입·청산을 일봉 규칙으로 옮겨야 하므로,
#   아래 adapt 에 '원전 → 우리 적용'을 한 줄씩 남긴다(임의 변경을 숨기지 않는다).
# ---------------------------------------------------------------------------
ACT_STRATEGIES = [
    {
        "key": "acc52", "name": "52주 신고가 모멘텀", "short": "52주신고가", "emoji": "🏔️", "color": "#f472b6",
        "kind": "quant", "src": "awesome-claude-trading",
        "paper": "George & Hwang (2004), 《The 52-Week High and Momentum Investing》, Journal of Finance 59(5)",
        "origin": "52주 최고가에 가까운 종목이 이후에도 초과수익을 낸다(앵커링으로 호재가 천천히 반영).",
        "rule": "d3o",
        "ruleWhy": "원전은 월간 리밸런스지만, 우리 표의 3일 보유 규칙(O→C3)으로 맞춰 같은 잣대로 채점한다.",
        "source": "전 종목 일봉 스캔(유동성 상위 400) · 종가/52주 최고 종가 ≥ 98%",
        "adapt": "원전 '상위 30% 롱·월 리밸런스' → 국내 개인 계좌 기준 신호 상위 5종목·익일 시가 진입·3거래일 뒤 종가 청산",
    },
    {
        "key": "acc_trev", "name": "단기 평균회귀", "short": "평균회귀", "emoji": "🔄", "color": "#fb7185",
        "kind": "quant", "src": "awesome-claude-trading",
        "paper": "Jegadeesh (1990), 《Evidence of Predictable Behavior of Security Returns》, Journal of Finance 45(3)",
        "origin": "직전 5일 가장 많이 빠진 종목이 되돌림으로 반등한다(과잉반응 수정).",
        "rule": "d1o",
        "ruleWhy": "원전은 1주 보유지만, 우리 표의 1일 보유 규칙(O→C1)으로 맞춰 채점한다 — 비용에 가장 취약한 전략이라 순수익률을 먼저 본다.",
        "source": "전 종목 일봉 스캔(유동성 상위 400) · 5일 수익률 하위 5종목",
        "adapt": "원전 '하위 20% 롱·1주 보유' → 국내 개인 계좌 기준 하위 5종목·익일 시가 진입·당일 종가 청산",
    },
    {
        "key": "acc_tsm", "name": "시계열 모멘텀(추세)", "short": "추세", "emoji": "🚀", "color": "#22d3ee",
        "kind": "quant", "src": "awesome-claude-trading",
        "paper": "Moskowitz, Ooi & Pedersen (2012), 《Time Series Momentum》, Journal of Financial Economics 104(2)",
        "origin": "각 종목이 자기 과거 대비 오르는 추세면 계속 오른다 — 60일 수익률 양수 + 60일선 위.",
        "rule": "d3o",
        "ruleWhy": "원전은 월 리밸런스·변동성 타깃이지만, 우리 표의 3일 보유 규칙(O→C3)으로 맞춰 채점한다.",
        "source": "전 종목 일봉 스캔(유동성 상위 400) · 60일 수익률 상위 5종목(60일선 위·양수)",
        "adapt": "원전 '12개월 수익률 부호·월 리밸런스·변동성 타깃' → 국내 개인 계좌 기준 60일 수익률(≈3개월) 상위 5종목·익일 시가 진입·3거래일 뒤 종가 청산",
    },
]
STRATEGIES = STRATEGIES + ACT_STRATEGIES
SKEYS = [s["key"] for s in STRATEGIES]
LIVE_KEYS = [s["key"] for s in STRATEGIES if s.get("kind") != "quant"]
ACT_KEYS = [s["key"] for s in STRATEGIES if s.get("kind") == "quant"]
ACT_PER_DAY = 5          # 하루 신호 상위 5종목(개인 계좌가 실제로 담을 수 있는 수)
ACT_LIQ_TOP = 400        # 유동성 유니버스: 그날 거래대금 상위 400종목
RULES = [
    {"key": "open", "label": "종가 → 익일 시가", "short": "C→O", "desc": "기준일 종가 매수 · 다음 거래일 시가 매도"},
    {"key": "nxt", "label": "NXT 야간 → 익일 시가", "short": "NXT→O",
     "desc": "NXT 애프터마켓(19:30~19:50) 매수 · 다음 거래일 09:00 시가 매도"},
    {"key": "d1", "label": "종가 → 익일 종가", "short": "C→C", "desc": "기준일 종가 매수 · 다음 거래일 종가 매도"},
    {"key": "d1o", "label": "익일 시가 → 익일 종가", "short": "O→C", "desc": "다음 거래일 시가 매수 · 같은 날 종가 매도"},
    {"key": "d3", "label": "종가 → 3일 종가", "short": "C→C3", "desc": "기준일 종가 매수 · 3거래일 뒤 종가 매도"},
    {"key": "d3o", "label": "익일 시가 → 3일 종가", "short": "O→C3", "desc": "다음 거래일 시가 매수 · 3거래일 뒤 종가 매도"},
]


# ------------------------------------------------------------------ 공통 유틸
def log(msg):
    print(msg, file=sys.stderr, flush=True)


def now_kst():
    return datetime.now(KST)


def get(url, timeout=15, retries=2):
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:                      # noqa: BLE001
            last = e
            time.sleep(0.4 + i * 0.8)
    raise last


def jload(path, default=None):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:                               # noqa: BLE001
        return default


def jdump(path, obj, compact=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if compact:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def fnum(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        m = re.search(r"[-+]?\d[\d,]*\.?\d*", v)
        if m:
            try:
                return float(m.group(0).replace(",", ""))
            except ValueError:
                return None
    return None


def price_from_text(s):
    """아카이브 만쥬 픽의 가격 문자열 → 숫자. 애매하면 None(실측 종가로 채점).
    예) '4,810' → 4810 · '+8.31% (100,400원)' → 100400 · '종가 +9.26% (885,000)' → 885000"""
    if isinstance(s, (int, float)):
        return float(s)
    if not isinstance(s, str):
        return None
    m = re.findall(r"([\d,]{3,})(?=\s*원|\s*\)|\s*$)", s.strip())
    if m:
        try:
            return float(m[0].replace(",", ""))
        except ValueError:
            return None
    return None


def nxt_price_from_text(s):
    """아카이브 만쥬 픽 문자열에서 **NXT 애프터마켓 체결가**만 집어낸다.
    예) '종가 +9.26% (885,000) / NXT 883,000 (-0.23%)' → 883000 · 'NXT 46,250 (+1.65%)' → 46250
    NXT 표기가 없으면 None — 그때는 픽가(정규장 종가 기록)로 폴백한다."""
    if not isinstance(s, str):
        return None
    m = re.search(r"NXT\s*[:：]?\s*([\d,]{3,})", s)
    if not m:
        return None
    try:
        return float(m.group(1).replace(",", ""))
    except ValueError:
        return None


# 만쥬 진입가의 출처 — 화면·무결성에 그대로 적는다(숨기지 않는다)
ENTRY_SRC_LABEL = {
    "nxt": "NXT 애프터마켓 픽가",
    "pick": "아카이브 픽가(정규장 종가 기록)",
    "close": "정규장 확정 종가(폴백)",
}


def manju_entry(p):
    """만쥬 픽 한 건의 진입가와 출처.

    원전은 NXT 애프터마켓(19:30~19:50) 매수이므로, ① NXT 체결가가 기록돼 있으면 그 값,
    ② 없으면 아카이브에 남은 픽 가격(정규장 종가 기록), ③ 둘 다 없으면 None(정규장 확정 종가로 폴백).
    """
    px = p.get("price")
    v = nxt_price_from_text(px)
    if v:
        return v, "nxt"
    v = price_from_text(px)
    if v:
        return v, "pick"
    return None, "close"


def today_kst_str():
    return now_kst().strftime("%Y%m%d")


def market_closed_for(datestr):
    """그 날짜의 정규장이 끝났는가(오늘 봉을 확정값으로 써도 되는가)."""
    today = today_kst_str()
    if datestr < today:
        return True
    if datestr > today:
        return False
    n = now_kst()
    return (n.hour, n.minute) >= (15, 35)


# ------------------------------------------------------------------ 일봉
def fetch_bars_one(code, count=130):
    try:
        raw = get(FCHART.format(code=code, count=count))
    except Exception:                               # noqa: BLE001
        return code, None
    xml = raw.decode("euc-kr", "ignore")
    out = []
    for m in re.finditer(r'<item data="([^"]+)"\s*/>', xml):
        p = m.group(1).split("|")
        if len(p) < 6:
            continue
        try:
            out.append({"d": p[0], "o": float(p[1]), "h": float(p[2]),
                        "l": float(p[3]), "c": float(p[4]), "v": float(p[5])})
        except ValueError:
            continue
    out.sort(key=lambda x: x["d"])
    return code, out


def load_bars(codes, refresh=False, workers=6):
    """일봉 사전 {code: [bars]} — 로컬 스캔 캐시 → 백테스트 캐시 → 네이버 순으로 채운다."""
    bars = {}
    # 1) 재스캔 캐시(전 종목 276봉)가 있으면 그대로 얹는다
    if os.path.exists(SCAN_CACHE):
        try:
            with gzip.open(SCAN_CACHE, "rt", encoding="utf-8") as f:
                scan = json.load(f)
            for c, rows in scan.items():
                bars[c] = [{"d": r["date"], "o": r["o"], "h": r["h"], "l": r["l"], "c": r["c"], "v": r["v"]}
                           for r in rows]
            log(f"  스캔 일봉 캐시 {len(bars)}종목 사용")
        except Exception as e:                      # noqa: BLE001
            log(f"  ! 스캔 캐시를 읽지 못함: {e}")
    # 2) 이전 백테스트 캐시
    prev = {} if refresh else (jload(BARS_CACHE, {}) or {})
    for c, rows in prev.items():
        bars.setdefault(c, rows)
    # 3) 필요한 종목 중 '최근 봉'이 없거나 오래된 것만 네이버에서 받는다
    need = []
    for c in codes:
        rows = bars.get(c) or []
        if not rows or rows[-1]["d"] < today_kst_str():
            need.append(c)
    if need:
        log(f"  일봉 갱신 {len(need)}종목(네이버 fchart)")
        t0 = time.time()
        got = 0

        def job(c):
            return fetch_bars_one(c)

        with ThreadPoolExecutor(max_workers=workers) as ex:
            for code, rows in ex.map(job, need):
                if rows:
                    old = {b["d"]: b for b in (bars.get(code) or [])}
                    for b in rows:
                        old[b["d"]] = b
                    bars[code] = [old[k] for k in sorted(old)]
                    got += 1
        log(f"  일봉 확보 {got}/{len(need)}종목 ({time.time() - t0:.0f}s)")
    used = {c: bars[c] for c in codes if bars.get(c)}
    os.makedirs(CACHE_DIR, exist_ok=True)
    jdump(BARS_CACHE, used, compact=True)
    return used


# ------------------------------------------------------------------ 포착 수집
def pick(date, strategy, code, name, entry, extra=None):
    return {
        "date": str(date), "s": strategy, "code": str(code), "name": str(name or code),
        "entry": float(entry) if entry else None,
        "extra": extra or {},
    }


def collect_snapshot(strategy, d):
    """latest.json 한 장에서 '그날 살 수 있었던' 포착만 뽑는다."""
    out = []
    if not isinstance(d, dict):
        return out
    date = d.get("basisDate")
    if not date:
        return out
    if strategy == "honginki":
        for c in d.get("cards") or []:
            if c.get("kind") != "D0":
                continue
            out.append(pick(date, strategy, c.get("code"), c.get("name"),
                            c.get("close"), {"kind": "D0", "pct": c.get("pct"), "tier": c.get("tier")}))
    elif strategy == "bijoong":
        for c in d.get("cards") or []:
            out.append(pick(date, strategy, c.get("code"), c.get("name"),
                            c.get("c"), {"chg": c.get("chg"), "valueEok": c.get("valueEok")}))
    elif strategy == "jongbe":
        for s in d.get("stocks") or []:
            tr = s.get("track")
            if tr not in ("p1", "p2", "p3", "p4", "shin"):
                continue
            out.append(pick(date, strategy, s.get("code"), s.get("name"),
                            s.get("price") or s.get("basePrice"),
                            {"track": tr, "pattern": s.get("patternLabel") or s.get("badge")}))
    elif strategy == "kkangto":
        for c in d.get("cards") or []:
            if c.get("section") not in ("break", "breakout"):
                continue
            out.append(pick(date, strategy, c.get("code"), c.get("name"),
                            c.get("close"), {"pct": c.get("pct"), "gapPct": c.get("gapPct")}))
    elif strategy == "namseok":
        for s in d.get("stocks") or []:
            if s.get("state") not in ("ma5", "n", "yyy"):
                continue
            out.append(pick(date, strategy, s.get("code"), s.get("name"),
                            s.get("price"), {"state": s.get("state"),
                                             "patterns": s.get("patternLabels") or []}))
    return out


def name_code_map(extra_pairs=None):
    """테마 대장 이름 → 종목코드 (아카이브에는 이름만 남는다).
    stock_name_codes.json 은 시가총액 상위만 담아 소형주가 빠지므로, 전략 스냅샷·원장에서
    확인된 (이름, 코드) 쌍을 함께 쓴다."""
    m = {}
    for path in (os.path.join(DATA_DIR, "stock_name_codes.json"),
                 os.path.join(DEPLOY, "data", "stock_name_codes.json")):
        d = jload(path, {}) or {}
        for row in (d.get("items") or []):
            if isinstance(row, (list, tuple)) and len(row) >= 2:
                m[str(row[1]).strip()] = str(row[0]).strip()
    for name, code in (extra_pairs or {}).items():
        if name and code:
            m.setdefault(str(name).strip(), str(code).strip())
    return m


def collect_archives(strategy, ncmap):
    """아카이브(그날 자정 저장분)에서 만쥬 픽·주도테마 대장을 뽑는다.
    돌려주는 값: (포착 리스트, 이름→코드 미확인 리스트)"""
    out, unresolved = [], []
    dirs = [os.path.join(DATA_DIR, "archives"), os.path.join(DEPLOY, "data", "archives")]
    seen_files = {}
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if not re.match(r"^\d{4}-\d{2}-\d{2}\.json$", fn):
                continue
            j = jload(os.path.join(d, fn), None)
            if not j:
                continue
            key = j.get("date") or fn[:10]
            if key in seen_files:
                continue                        # deploy_repo 쪽이 먼저면 그걸 쓴다
            seen_files[key] = j
    for day in sorted(seen_files):
        j = seen_files[day]
        # 기준일 = 아카이브 날짜. themeBasis(예: '12/7(월) 정규장 마감')가 이 날짜와 같고,
        # closeDate 는 '지수' 종가가 직전장에 머문 값이라 기준일로 쓰면 안 된다.
        basis = str(j.get("date") or day).replace("-", "")
        if strategy == "manju":
            for p in j.get("manjuPicks") or []:
                code = p.get("code")
                if not code:
                    continue
                entry, src = manju_entry(p)
                out.append(pick(basis, strategy, code, p.get("name"), entry,
                                {"rank": p.get("rank"), "plan": (p.get("plan") or "")[:80],
                                 "entrySrc": src, "pxText": str(p.get("price") or "")[:60]}))
        elif strategy == "theme":
            for t in j.get("themes") or []:
                if t.get("rank") not in (1, 2, 3):
                    continue
                nm = (t.get("leader") or "").strip()
                code = ncmap.get(nm)
                if not code:
                    unresolved.append({"date": basis, "s": strategy, "name": nm,
                                       "theme": t.get("name"), "rank": t.get("rank")})
                    continue
                out.append(pick(basis, strategy, code, nm, None,
                                {"rank": t.get("rank"), "theme": t.get("name"),
                                 "leaderPct": t.get("leaderPct")}))
    return out, unresolved


def collect_git_history():
    """sd_live git 히스토리의 옛 스냅샷으로 원장을 처음부터 채운다."""
    import subprocess
    files = {
        "honginki": "public/data/honginki-latest.json",
        "bijoong": "public/data/bijoong-latest.json",
        "jongbe": "public/data/jongbe-latest.json",
        "kkangto": "public/data/kkangto-latest.json",
        "namseok": "public/data/namseok-latest.json",
    }

    def git(*a):
        return subprocess.run(["git"] + list(a), cwd=ROOT, capture_output=True, text=True, timeout=180)

    out = []
    for key, path in files.items():
        r = git("log", "--format=%H", "--", path)
        revs = [x for x in (r.stdout or "").strip().split("\n") if x]
        got = {}
        for rev in reversed(revs):                 # 오래된 커밋부터 → '처음 기록'이 이긴다
            r2 = git("show", f"{rev}:{path}")
            if r2.returncode != 0:
                continue
            try:
                d = json.loads(r2.stdout)
            except Exception:                       # noqa: BLE001
                continue
            bd = d.get("basisDate")
            if bd and bd not in got:
                got[bd] = d
        for bd in sorted(got):
            for p in collect_snapshot(key, got[bd]):
                p["extra"]["backfilled"] = "git"
                out.append(p)
        log(f"  git 히스토리 {key}: {len(got)}일 · {sum(1 for x in out if x['s'] == key)}건")
    return out


def refresh_manju_entries(ledger, arch_picks):
    """만쥬 원장의 진입가를 아카이브 픽가(NXT 우선)로 **정정**한다.

    원장은 '첫 기록이 이긴다'라서 옛 실행이 정규장 종가를 넣어 둔 건이 그대로 남는다.
    기준 자체가 틀렸던 값이라, 아카이브에 더 정확한 픽가(NXT 체결가)가 있으면 그 값으로 맞춘다.
    (기록을 지우는 게 아니라 진입 기준만 바로잡는 것 — 다른 필드는 건드리지 않는다)
    """
    src = {(a["date"], str(a["code"])): a for a in arch_picks if a["s"] == "manju"}
    fixed = 0
    for p in ledger:
        if p.get("s") != "manju":
            continue
        a = src.get((p["date"], str(p["code"])))
        if not a:
            continue
        want, wsrc = a.get("entry"), (a.get("extra") or {}).get("entrySrc")
        if want and (p.get("entry") != want or (p.get("extra") or {}).get("entrySrc") != wsrc):
            p["entry"] = want
            ex = p.setdefault("extra", {})
            ex["entrySrc"] = wsrc
            if (a.get("extra") or {}).get("pxText"):
                ex["pxText"] = a["extra"]["pxText"]
            fixed += 1
    return fixed


def merge_ledger(ledger, new_picks):
    """원장 병합 — (날짜·전략·종목) 첫 기록이 이긴다(나중 보정으로 과거를 덮지 않는다)."""
    have = {(p["date"], p["s"], str(p["code"])): p for p in ledger}
    added = 0
    for p in new_picks:
        if not p.get("code"):
            continue
        k = (p["date"], p["s"], str(p["code"]))
        if k in have:
            # 가격이 비어 있던 기록은 채워 준다
            if have[k].get("entry") is None and p.get("entry"):
                have[k]["entry"] = p["entry"]
                added += 1
            continue
        have[k] = p
        added += 1
    out = sorted(have.values(), key=lambda x: (x["date"], x["s"], str(x["code"])))
    return out, added


# ------------------------------------------------------------------ 채점
def answers(bars, date):
    """기준일 봉 index + 앞으로의 봉들(미완성·무효봉 제외)."""
    idx = None
    for i, b in enumerate(bars):
        if b["d"] == date:
            idx = i
            break
    if idx is None:
        return None
    fwd = [b for b in bars[idx + 1:] if market_closed_for(b["d"]) and valid_bar(b)]
    return bars[idx], fwd


def valid_bar(b):
    """거래정지·데이터 결손봉(시·고·저가 0)은 체결이 없으므로 결과 계산에서 뺀다."""
    return (b.get("o") or 0) > 0 and (b.get("h") or 0) > 0 and (b.get("c") or 0) > 0


def score_pick(p, bars):
    """한 건의 실측 결과 — 기준일 이후 봉이 모자라면 status 로 정직하게 표시.

    진입가는 전략 원전이 실제로 체결되는 가격을 쓴다.
      · 만쥬      : 아카이브에 기록된 픽가 — NXT 애프터마켓(19:30~19:50) 체결가가 있으면 그 값,
                    없으면 그날 기록된 픽 가격(정규장 종가 기록), 둘 다 없으면 정규장 확정 종가로 폴백(표에 표기)
      · 그 외 전략 : 포착일 정규장 확정 종가(기존과 같음 — 화면 기록가는 rec 로 남겨 편차만 본다)
    """
    row = {
        "date": p["date"], "s": p["s"], "code": p["code"], "name": p["name"],
        "entry": p.get("entry"), "rec": p.get("entry"), "entrySrc": "기록가",
        "extra": p.get("extra") or {},
        "status": "pending", "bars": {},
    }
    bars = bars or []
    ab = answers(bars, p["date"])
    if ab is None:
        row["status"] = "no_bar"
        return row
    base, fwd = ab
    if not valid_bar(base):
        row["status"] = "no_bar"
        return row
    close_c = float(base["c"])
    # 진입가 — 만쥬는 원전(NXT 애프터마켓) 체결가를 그대로 쓴다
    src = "close"
    if p.get("s") == "manju" and p.get("entry"):
        src = (p.get("extra") or {}).get("entrySrc") or "pick"
    c0 = float(p["entry"]) if src != "close" else close_c
    row["entry"] = round(c0, 2)
    row["entrySrc"] = ENTRY_SRC_LABEL.get(src, "기록가")
    row["entryBasis"] = src
    row["closeReg"] = round(close_c, 2)
    row["c0bar"] = {"o": base["o"], "h": base["h"], "l": base["l"], "c": base["c"]}
    # 진입가가 정규장 확정 종가와 얼마나 벌어졌는지(NXT는 야간에 더 움직인다) — 숨기지 않고 보인다
    row["dev"] = round((c0 / close_c - 1) * 100, 2) if close_c else None
    if p.get("s") == "manju" and src == "close":
        row["entryNote"] = "NXT·픽가 미기록 — 정규장 확정 종가로 채점"
    if not fwd:
        row["status"] = "pending"
        return row
    o1 = fwd[0]
    row["bars"] = {
        "d1": o1["d"],
        "o1": o1["o"], "h1": o1["h"], "l1": o1["l"], "c1": o1["c"],
    }
    if len(fwd) >= 2:
        row["bars"]["d2"] = fwd[1]["d"]
        row["bars"]["c2"] = fwd[1]["c"]
    if len(fwd) >= 3:
        row["bars"]["d3"] = fwd[2]["d"]
        row["bars"]["c3"] = fwd[2]["c"]
    w3 = fwd[:3]
    row["hi3"] = max(b["h"] for b in w3)
    row["lo3"] = min(b["l"] for b in w3)
    row["limitUp"] = bool(base["c"] >= base["h"] - 1e-9 and (base["c"] / base["o"] - 1) * 100 >= 25) if base["o"] else False
    rets = {}
    if c0:
        rets["open"] = (o1["o"] / c0 - 1) * 100
        rets["d1"] = (o1["c"] / c0 - 1) * 100
        rets["hi3"] = (row["hi3"] / c0 - 1) * 100
        rets["lo3"] = (row["lo3"] / c0 - 1) * 100
        if len(fwd) >= 3 and w3[2]["c"]:
            rets["d3"] = (w3[2]["c"] / c0 - 1) * 100
    if o1["o"]:
        rets["d1o"] = (o1["c"] / o1["o"] - 1) * 100
        if len(fwd) >= 3 and w3[2]["c"]:
            rets["d3o"] = (w3[2]["c"] / o1["o"] - 1) * 100
    row["rets"] = {k: round(v, 2) for k, v in rets.items()}
    # 만쥬는 'NXT 진입 → 익일 시가'가 원전 기준 — 규칙 키 nxt 로도 같은 값을 읽게 한다
    if p.get("s") == "manju" and "open" in row["rets"]:
        row["rets"]["nxt"] = row["rets"]["open"]
    row["status"] = "done" if "d1" in rets else "pending"
    return row


def stat_block(rows, key, cost=0.0):
    """규칙 하나의 분포 — cost 를 주면 '비용 차감 후(순)'로 계산한다."""
    vals = [r["rets"][key] - cost for r in rows if r.get("rets") and key in r["rets"]]
    n = len(vals)
    if not n:
        return {"n": 0}
    wins = [v for v in vals if v > 0]
    losses = [v for v in vals if v < 0]
    flats = n - len(wins) - len(losses)
    avg = sum(vals) / n
    avg_w = (sum(wins) / len(wins)) if wins else 0.0
    avg_l = (sum(losses) / len(losses)) if losses else 0.0
    pf = (avg_w * len(wins)) / abs(avg_l * len(losses)) if losses and avg_l else (None if not losses else 0.0)
    srt = sorted(vals)
    med = srt[n // 2] if n % 2 else (srt[n // 2 - 1] + srt[n // 2]) / 2
    return {
        "n": n, "wins": len(wins), "losses": len(losses), "flats": flats,
        "winRate": round(len(wins) / n * 100, 1),
        "avg": round(avg, 2), "med": round(med, 2),
        "avgWin": round(avg_w, 2), "avgLoss": round(avg_l, 2),
        "pf": round(pf, 2) if pf is not None else None,
        "best": round(srt[-1], 2), "worst": round(srt[0], 2),
        "sum": round(sum(vals), 2),
    }


# ------------------------------------------------------------------ 리스크·곡선
# 한 건의 손익을 '청산일에 몰아 넣는' 대신 보유 기간을 일별로 평가한다.
# (청산 손익만 이으면 보유 중에 얼마나 빠졌는지 — MDD — 가 아예 사라진다)
def legs_of(row, rule):
    b = row.get("bars") or {}
    c0 = row.get("entry")
    if not c0 or not b.get("d1"):
        return []
    o1, c1 = b.get("o1"), b.get("c1")
    if rule == "open":
        return [(b["d1"], (o1 / c0 - 1) * 100)] if o1 else []
    if rule == "nxt":
        # 만쥬 — NXT 애프터마켓 체결가로 진입해 익일 09:00 시가에 나간다
        return [(b["d1"], (o1 / c0 - 1) * 100)] if o1 else []
    if rule == "d1":
        return [(b["d1"], (c1 / c0 - 1) * 100)] if c1 else []
    if rule == "d1o":
        return [(b["d1"], (c1 / o1 - 1) * 100)] if (o1 and c1) else []
    if rule in ("d3", "d3o"):
        c2, c3 = b.get("c2"), b.get("c3")
        if not (c1 and c2 and c3):
            return []
        first = ((c1 / o1 - 1) * 100) if rule == "d3o" else ((c1 / c0 - 1) * 100)
        if rule == "d3o" and not o1:
            return []
        return [(b["d1"], first), (b["d2"], (c2 / c1 - 1) * 100), (b["d3"], (c3 / c2 - 1) * 100)]
    return []


def curve_metrics(rows, rule, cost=COST_RT):
    """일별 동일비중 곡선 → MDD·샤프·소르티노·일별 t값·누적(순)수익률.

    · 그날 보유 중인 건들의 '그날 하루 손익'을 평균해 포트폴리오 일수익으로 본다.
    · 비용은 진입일·청산일에 절반씩 나눠 반영한다(왕복 cost 한 번).
    """
    days = {}
    for r in rows:
        legs = legs_of(r, rule)
        if not legs:
            continue
        for i, (d, ret) in enumerate(legs):
            adj = ret - (cost / 2 if i == 0 else 0.0) - (cost / 2 if i == len(legs) - 1 else 0.0)
            days.setdefault(d, []).append(adj)
    if not days:
        return {"days": 0}
    # 종목 한 자리 = 1/슬롯, 가장 많이 보유한 날의 종목 수를 100%로 나눈 동일비중(남는 몫은 현금).
    # 그날 종목이 적다고 한 종목에 100% 싣는 식으로 계산하면 곡선이 운에 휘둘린다.
    slots = max(len(v) for v in days.values())
    series = [(d, sum(v) / slots) for d, v in sorted(days.items())]
    vals = [r for _d, r in series]
    n = len(vals)
    eq, peak, mdd = 1.0, 1.0, 0.0
    for r in vals:
        eq *= (1 + r / 100)
        peak = max(peak, eq)
        mdd = min(mdd, eq / peak - 1)
    mean = sum(vals) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / n) if n else 0.0
    dd = math.sqrt(sum(min(v, 0.0) ** 2 for v in vals) / n) if n else 0.0
    return {
        "days": n, "slots": slots,
        "cumPct": round((eq - 1) * 100, 2),
        "mddPct": round(mdd * 100, 2),
        "sharpe": round(mean / sd * math.sqrt(252), 2) if sd > 0 else None,
        "sortino": round(mean / dd * math.sqrt(252), 2) if dd > 0 else None,
        "tstat": round(mean / sd * math.sqrt(n), 2) if sd > 0 else None,
        "meanDailyPct": round(mean, 3),
        "worstDayPct": round(min(vals), 2),
        "bestDayPct": round(max(vals), 2),
    }


def split_stats(rows, rule, cost=COST_RT):
    """전반 60% / 후반 40% 분할 — 표본 밖 검증의 가장 소박한 형태."""
    dates = sorted({r["date"] for r in rows if r.get("rets") and rule in r["rets"]})
    if len(dates) < 5:
        return None
    cut = dates[max(0, int(len(dates) * 0.6) - 1)]

    def blk(sub):
        vals = [r["rets"][rule] - cost for r in sub if r.get("rets") and rule in r["rets"]]
        if not vals:
            return {"n": 0}
        w = len([v for v in vals if v > 0])
        return {"n": len(vals), "winRate": round(w / len(vals) * 100, 1), "avg": round(sum(vals) / len(vals), 2)}

    a = blk([r for r in rows if r.get("date") and r["date"] <= cut])
    b = blk([r for r in rows if r.get("date") and r["date"] > cut])
    return {"cut": cut, "in": a, "out": b}


def grade_of(net, risk):
    """표본 신뢰도 — 20건 미만은 참고용, 일별 t값으로 우연 여부를 가른다."""
    n = (net or {}).get("n") or 0
    t = (risk or {}).get("tstat")
    if n == 0:
        return {"k": "표본 없음", "why": "채점된 건이 없습니다.", "tone": "warn"}
    if n < 20:
        return {"k": "참고용", "why": f"표본 {n}건 — 승률이 우연과 구분되지 않습니다.", "tone": "warn"}
    if t is None:
        return {"k": "판정 불가", "why": "일별 변동이 없어 t값을 낼 수 없습니다.", "tone": "warn"}
    at = abs(t)
    if at >= 2.5:
        return {"k": "유효", "why": f"일별 t값 {t:+.1f} — 표본 변동 대비 신호가 큽니다.", "tone": "good"}
    if at >= 1.5:
        return {"k": "약함", "why": f"일별 t값 {t:+.1f} — 방향은 있으나 우연을 완전히 배제 못 합니다.", "tone": "mid"}
    return {"k": "우연 가능", "why": f"일별 t값 {t:+.1f} — 승률·손익비가 우연 범위입니다.", "tone": "bad"}


# ------------------------------------------------------------------ 📚 ACT 스캔
def load_universe():
    """전 종목 일봉 캐시(rescan_strategies.py 가 만드는 276봉) — 정량 전략의 유니버스."""
    if not os.path.exists(SCAN_CACHE):
        return {}
    try:
        with gzip.open(SCAN_CACHE, "rt", encoding="utf-8") as f:
            raw = json.load(f)
    except Exception as e:                          # noqa: BLE001
        log(f"  ! 유니버스 캐시를 읽지 못함: {e}")
        return {}
    uni = {}
    for c, rows in raw.items():
        if not re.match(r"^\d{6}$", c) or not rows:
            continue
        bs = []
        for r in rows:
            try:
                bs.append({"d": str(r["date"]), "o": float(r["o"]), "h": float(r["h"]),
                           "l": float(r["l"]), "c": float(r["c"]), "v": float(r.get("v") or 0)})
            except (KeyError, TypeError, ValueError):
                continue
        bs = [b for b in bs if valid_bar(b)]
        bs.sort(key=lambda x: x["d"])
        if len(bs) >= 70:
            uni[c] = bs
    return uni


def universe_names():
    m = {}
    for path in (os.path.join(CACHE_DIR, "namseok_names.json"),
                 os.path.join(DATA_DIR, "stock_name_codes.json"),
                 os.path.join(DEPLOY, "data", "stock_name_codes.json")):
        d = jload(path, {}) or {}
        if isinstance(d.get("stocks"), dict):
            for c, v in d["stocks"].items():
                if (v or {}).get("name"):
                    m[str(c)] = v["name"]
        for row in (d.get("items") or []):            # [code, name]
            if isinstance(row, (list, tuple)) and len(row) >= 2:
                m.setdefault(str(row[0]).strip(), str(row[1]).strip())
    return m


def liquidity_top(uni, pos, dt, n=ACT_LIQ_TOP):
    """그날 거래대금(종가×거래량) 상위 n — 기준일 종가에 알 수 있는 값만 쓴다."""
    rows = []
    for c, bs in uni.items():
        p = pos[c].get(dt)
        if p is None:
            continue
        b = bs[p]
        v = (b["c"] or 0) * (b["v"] or 0)
        if v > 0:
            rows.append((v, c))
    rows.sort(reverse=True)
    return [c for _v, c in rows[:n]]


def act_picks(key, uni, pos, dates_win, nm, perday=ACT_PER_DAY):
    """정량 전략 3종의 신호 → 포착 (기준일 종가 시점 정보만 사용, 진입은 다음 거래일 시가)."""
    out = []
    for dt in dates_win:
        cands = []
        for c in liquidity_top(uni, pos, dt):
            p = pos[c].get(dt)
            if p is None or p < 1:
                continue
            bs = uni[c]
            b = bs[p]
            prev = bs[p - 1]["c"]
            if not prev:
                continue
            chg = (b["c"] / prev - 1) * 100
            # 상·하한가 마감(±29% 이상)은 다음 날 시가 체결을 보장할 수 없어 표본에서 뺀다
            if abs(chg) >= 29.0:
                continue
            if key == "acc52":
                if p < 251:
                    continue
                hi = max(x["c"] for x in bs[p - 251:p + 1])
                if not hi:
                    continue
                sc = b["c"] / hi
                if sc < 0.98:
                    continue
                cands.append((sc, c, {"score": round(sc, 3), "chg": round(chg, 2),
                                      "high252": round(hi)}))
            elif key == "acc_trev":
                if p < 5:
                    continue
                r5 = (b["c"] / bs[p - 5]["c"] - 1) * 100
                cands.append((r5, c, {"r5": round(r5, 2), "chg": round(chg, 2)}))
            elif key == "acc_tsm":
                if p < 60:
                    continue
                r60 = (b["c"] / bs[p - 60]["c"] - 1) * 100
                sma = sum(x["c"] for x in bs[p - 59:p + 1]) / 60
                if r60 <= 0 or b["c"] <= sma:
                    continue
                cands.append((r60, c, {"r60": round(r60, 1), "chg": round(chg, 2)}))
        # 평균회귀는 '가장 많이 빠진' 순, 나머지는 '가장 강한' 순 (동점이면 거래대금 순서 유지)
        cands.sort(key=lambda x: (x[0] if key == "acc_trev" else -x[0]))
        for _s, c, extra in cands[:perday]:
            out.append(pick(dt, key, c, nm.get(c) or c,
                            uni[c][pos[c][dt]]["c"], extra))
    return out


def benchmark_series(uni, pos, dates_win, n=ACT_LIQ_TOP):
    """시장 참고선 — '전일' 유동성 상위 n 동일가중(오늘 대금으로 오늘을 고르면 순환논리)."""
    alldates = sorted({b["d"] for bs in uni.values() for b in bs})
    prev_of = {}
    for i, d in enumerate(alldates):
        if i:
            prev_of[d] = alldates[i - 1]
    per = []
    for dt in dates_win:
        pd = prev_of.get(dt)
        if not pd:
            continue
        rs = []
        for c in liquidity_top(uni, pos, pd, n):
            p = pos[c].get(dt)
            if p is None or p < 1:
                continue
            bs = uni[c]
            o = bs[p]["o"]
            if o > 0:
                rs.append(bs[p]["c"] / o - 1)
        if rs:
            per.append((dt, sum(rs) / len(rs) * 100))
    if not per:
        return None
    eq = 1.0
    for _d, r in per:
        eq *= (1 + r / 100)
    return {"days": len(per), "cumPct": round((eq - 1) * 100, 2),
            "meanDailyPct": round(sum(r for _d, r in per) / len(per), 3)}


def kospi_window(lo, hi):
    try:
        raw = get("https://fchart.stock.naver.com/sise.nhn?symbol=KOSPI&timeframe=day&count=80&requestType=0")
        xml = raw.decode("euc-kr", "ignore")
        rows = []
        for m in re.finditer(r'<item data="([^"]+)"\s*/>', xml):
            p = m.group(1).split("|")
            if len(p) >= 5:
                rows.append((p[0], float(p[4])))
        rows.sort(key=lambda x: x[0])
        idx = next((i for i, r in enumerate(rows) if r[0] >= lo), None)
        if idx is None or len(rows) - 1 <= idx:
            return None
        base = rows[idx - 1][1] if idx else rows[idx][1]
        last = rows[-1][1]
        if not base:
            return None
        return {"from": rows[idx][0], "to": rows[-1][0], "pct": round((last / base - 1) * 100, 2)}
    except Exception as e:                          # noqa: BLE001
        log(f"  ! KOSPI 기준선 실패: {e}")
        return None


def data_sanity(rows):
    """채점에 실제로 쓰인 봉에서 ±30% 급변(권리락·무상증자·분할 미조정·거래재개) 점검.

    한국 정규시장은 상·하한가가 ±30%라 하루 사이 ±30%를 넘는 움직임은 가격 조정 이벤트다.
    그런 봉이 낀 종목은 승률·평균이 실제와 달라지므로 건수를 숨기지 않고 적는다.
    """
    barsN, jumps, hit = 0, 0, []
    for r in rows:
        b = r.get("bars") or {}
        c0 = r.get("entry")
        o1, c1, c2, c3 = b.get("o1"), b.get("c1"), b.get("c2"), b.get("c3")
        seq = []
        if c0 and o1:
            seq.append((o1 / c0 - 1) * 100)
        if o1 and c1:
            seq.append((c1 / o1 - 1) * 100)
        if c1 and c2:
            seq.append((c2 / c1 - 1) * 100)
        if c2 and c3:
            seq.append((c3 / c2 - 1) * 100)
        if not seq:
            continue
        barsN += 1
        mx = max(abs(x) for x in seq)
        if mx > 30:
            jumps += 1
            tag = "%s(%s %d%%)" % (r["name"], str(r["date"])[4:6] + "/" + str(r["date"])[6:8], round(mx))
            if tag not in hit and len(hit) < 5:
                hit.append(tag)
    return {"rows": barsN, "jumps": jumps, "hit": hit}


def build_pitfalls(ctx):
    """awesome-claude-trading backtesting/pitfalls.md 12개 — 우리 엔진의 실측값으로 판정."""
    c = ctx
    pit = []
    pit.append({"no": 1, "k": "미래정보 사용", "en": "Look-ahead bias", "st": "pass",
                "v": f"신호 {c['days']}거래일 · 진입 다음 봉",
                "note": "신호는 기준일 종가까지의 봉만 쓰고, 매수는 만쥬는 NXT 애프터마켓(19:30~19:50) 체결가, "
                        "그 외 전략은 기준일 종가(15:30 스캔) 또는 다음 거래일 시가입니다. 결과는 그 다음 봉부터 계산합니다."})
    if c["actN"]:
        pit.append({"no": 2, "k": "생존편향", "en": "Survivorship bias", "st": "warn",
                    "v": f"정량 3종은 현재 상장 {c['uniN']}종목 스캔",
                    "note": "포착 7종은 그날 실제로 화면에 띄운 기록이라 해당 없음. 다만 새로 넣은 정량 3종은 오늘 상장된 종목으로 과거를 스캔하므로 그 사이 상장폐지·합병된 종목이 빠져 있습니다(결과가 다소 낙관적)."})
    else:
        pit.append({"no": 2, "k": "생존편향", "en": "Survivorship bias", "st": "pass",
                    "v": "포착 기록 기반", "note": "그날 실제로 화면에 띄운 종목만 세므로 사라진 종목이 빠지지 않습니다."})
    pit.append({"no": 3, "k": "거래비용 무시", "en": "Transaction costs", "st": "pass",
                "v": f"왕복 {COST_RT}%p 차감",
                "note": "수수료 0.015%×2 + 증권거래세 0.15%(매도) + 슬리피지 0.05%×2. 모든 승률·손익비는 비용 후(순) 값이고 비용 전(총) 값도 함께 남깁니다."})
    pit.append({"no": 4, "k": "체결·유동성 무시", "en": "Unrealistic fills", "st": "warn",
                "v": f"상한가 마감 {c['limitUp']}건 · 호가잔량 미반영",
                "note": "시가·종가 체결을 가정하고 주문 수량·호가잔량은 모델링하지 않습니다. 만쥬는 NXT 애프터마켓 호가 체결을 그대로 손익으로 보므로 정규장보다 호가가 얇을 수 있습니다. "
                        "정량 3종은 상·하한가 마감 종목을 표본에서 빼고, 주도테마 대장은 상한가(종가=고가) 대신 다음 날 시가 진입으로 채점합니다."})
    pit.append({"no": 5, "k": "데이터 스누핑", "en": "Data snooping", "st": "warn",
                "v": f"청산규칙 5 × 전략 {c['stratN']} = {5 * c['stratN']}조합 동시 열람",
                "note": "여러 규칙·전략을 한 화면에서 비교하므로 가장 좋아 보이는 칸을 고르면 우연이 섞입니다. 그래서 전략마다 '원전 기준'을 고정해 1차 판단을 하고, 규칙 칩은 참고용으로만 보세요."})
    pit.append({"no": 6, "k": "과최적화", "en": "Overfitting", "st": "pass",
                "v": "튜닝 파라미터 0개",
                "note": "임계값은 각 원전(만쥬·신정재·홍인기·비중법사·깡토·남석관)과 ACT 원전 파라미터(252일·5일·60일)를 그대로 씁니다. 결과를 보고 기준을 고쳐 돌리지 않습니다."})
    if c["split"]:
        s = c["split"]
        pit.append({"no": 7, "k": "표본 밖 검증 없음", "en": "No out-of-sample", "st": "warn",
                    "v": f"전반 {s['in'].get('n', 0)}건 {s['in'].get('winRate', '—')}% → 후반 {s['out'].get('n', 0)}건 {s['out'].get('winRate', '—')}%",
                    "note": f"기준일 {str(s['cut'])[4:6]}/{str(s['cut'])[6:8]} 이전(전반 60%)과 이후(후반 40%)를 나눠 비교했습니다. 두 구간이 크게 다르면 과최적화 신호입니다. 기간이 짧아 어느 한쪽도 표본이 충분치 않습니다."})
    else:
        pit.append({"no": 7, "k": "표본 밖 검증 없음", "en": "No out-of-sample", "st": "warn",
                    "v": "구간이 짧아 분할 불가", "note": "표본 기간이 짧아 전·후반 분할 결과를 낼 수 없습니다."})
    pit.append({"no": 8, "k": "짧은 표본·단일 국면", "en": "Short / one-regime sample", "st": "fail",
                "v": f"{c['days']}거래일({c['from']}~{c['to']})",
                "note": "한 달 남짓, 상승·하락 한 국면만 담았습니다. 급락·횡보 국면 성적은 이 표에 없습니다(샤프의 연환산도 참고용)."})
    sn = c["sanity"]
    pit.append({"no": 9, "k": "데이터 품질", "en": "Bad data", "st": "pass" if sn["jumps"] == 0 else "warn",
                "v": f"±30% 급변 {c['sanity']['jumps']}/{c['sanity']['rows']}건 · 결손봉 {c['noBar']}건 제외",
                "note": "네이버 일봉(±30% 상·하한가가 있는 시장)이고 시·고·저가 0인 결손봉·거래정지 봉은 표본에서 뺍니다. "
                        f"채점 {sn['rows']:,}건 중 하루 ±30%를 넘는 봉이 낀 건이 {sn['jumps']}건입니다"
                        + (" (" + ", ".join(sn["hit"]) + " — 권리락·무상증자·거래재개로 가격이 조정된 건)" if sn["hit"] else "")
                        + " — 이 건들은 실제 손익과 다를 수 있습니다."})
    pit.append({"no": 10, "k": "리스크 무시", "en": "Ignoring risk", "st": "pass",
                "v": f"MDD {c['mdd']}% · 샤프 {c['sharpe']}",
                "note": "총수익률만 보지 않도록 일별 동일비중 곡선 기준 MDD·샤프·소르티노·최악의 하루를 카드에 함께 표시합니다."})
    pit.append({"no": 11, "k": "숨은 레버리지·베타", "en": "Hidden leverage & beta", "st": "warn",
                "v": f"시장 {c['bench']} 대비",
                "note": "레버리지·공매도는 쓰지 않지만, 팩터 회귀(알파·베타)까지 하지는 않았습니다. 같은 기간 시장 참고선만 나란히 보여 초과분을 눈으로 확인하도록 했습니다."})
    pit.append({"no": 12, "k": "과거가 반복된다는 가정", "en": "Assuming the past repeats", "st": "note",
                "v": "킬스위치 사전 설정",
                "note": "공개된 엣지는 사라집니다. 실전에서는 MDD −15~20%에서 멈추고 재검토하는 규칙을 먼저 정하고, 백테스트보다 낮은 성과를 기본으로 가정하세요."})
    return pit


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--git-history", action="store_true", help="sd_live git 히스토리로 원장 시드")
    ap.add_argument("--refresh-bars", action="store_true", help="일봉을 네이버에서 다시 받기")
    ap.add_argument("--dry", action="store_true", help="파일 쓰지 않고 요약만")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    t0 = time.time()

    ledger_paths = []
    if os.path.isdir(DEPLOY):
        ledger_paths.append(os.path.join(DEPLOY, "data", PICKS_NAME))
    ledger_paths.append(os.path.join(DATA_DIR, PICKS_NAME))
    ledger = []
    for p in ledger_paths:
        got = jload(p, None)
        if got and got.get("picks"):
            log(f"  포착 원장 {p} — {len(got['picks'])}건")
            ledger, _ = merge_ledger(ledger, got["picks"])      # 두 저장소 원장을 합집합으로

    new = []
    if args.git_history:
        new += collect_git_history()
    for key in SKEYS:
        if key in ("manju", "theme"):
            continue
        snap = jload(os.path.join(DATA_DIR, f"{key}-latest.json"), None)
        if snap:
            new += collect_snapshot(key, snap)
    ncmap = {}
    for p in ledger:
        if p.get("code") and p.get("name"):
            ncmap[p["name"]] = p["code"]
    ncmap = name_code_map(ncmap)
    unresolved = []
    for key in ("manju", "theme"):
        ps, un = collect_archives(key, ncmap)
        new += ps
        unresolved += un
    ledger, added = merge_ledger(ledger, new)
    fixed = refresh_manju_entries(ledger, new)
    if fixed:
        log(f"  만쥬 진입가 정정 {fixed}건 → 아카이브 픽가(NXT 우선)")
    log(f"  포착 원장 {len(ledger)}건 (신규 {added})")
    if unresolved:
        log(f"  이름→코드 미확인(표본 제외) {len(unresolved)}건: "
            + ", ".join(sorted({u['name'] for u in unresolved}))[:160])

    codes = sorted({p["code"] for p in ledger if p.get("code")})
    bars = load_bars(codes, refresh=args.refresh_bars)

    scored = [score_pick(p, bars.get(p["code"])) for p in ledger]

    # ── 📚 awesome-claude-trading 정량 3종 — 같은 기간·같은 비용으로 전 종목 스캔 ──
    days_live = sorted({p["date"] for p in ledger})
    uni = load_universe()
    act_scored, act_counts, pos, win = [], {}, {}, []
    if uni and days_live:
        nm = universe_names()
        pos = {c: {b["d"]: i for i, b in enumerate(bs)} for c, bs in uni.items()}
        allu = sorted({b["d"] for bs in uni.values() for b in bs})
        win = [d for d in allu if days_live[0] <= d <= days_live[-1]]
        for key in ACT_KEYS:
            ps = act_picks(key, uni, pos, win, nm)
            got = [score_pick(p, uni.get(p["code"])) for p in ps]
            act_scored += got
            act_counts[key] = {"picks": len(ps), "signals": len({p["date"] for p in ps}),
                               "unique": len({p["code"] for p in ps})}
            log(f'  📚 {key} 신호 {len(ps)}건 · {len({p["date"] for p in ps})}거래일 · 고유종목 {act_counts[key]["unique"]}')
    days = sorted({p["date"] for p in (ledger + []) } | {r["date"] for r in act_scored})

    # 정량 3종은 전 종목 일봉 캐시(작업공간 전용, git 미포함)가 있어야 계산된다.
    # CI(GitHub Actions)에는 그 캐시가 없으므로, 그때는 **이전 산출물의 정량 결과를 그대로 이어 쓴다**
    # (조용히 사라지는 것보다 '언제 기준'인지 밝히는 편이 정직하다).
    prev_path = os.path.join(DEPLOY, "data", STATS_NAME) if os.path.isdir(DEPLOY) else os.path.join(DATA_DIR, STATS_NAME)
    prev_payload = jload(prev_path, {}) or {}
    prev_quant = {s.get("key"): s for s in (prev_payload.get("strategies") or []) if s.get("kind") == "quant"}
    quant_carried = False

    strategies = []
    for meta in STRATEGIES:
        if meta.get("kind") == "quant" and not act_scored and prev_quant.get(meta["key"]):
            old = dict(prev_quant[meta["key"]])
            old["carried"] = True
            old["carriedFrom"] = prev_payload.get("generatedAt")
            strategies.append(old)
            quant_carried = True
            continue
        pool = act_scored if meta.get("kind") == "quant" else scored
        rows = [r for r in pool if r["s"] == meta["key"]]
        done = [r for r in rows if r["status"] == "done"]
        block = {r["key"]: stat_block(done, r["key"]) for r in RULES}
        net = {r["key"]: stat_block(done, r["key"], COST_RT) for r in RULES}
        risk = {r["key"]: curve_metrics(rows, r["key"]) for r in RULES}
        latest = sorted(rows, key=lambda x: (x["date"], x["code"]), reverse=True)[:40]
        shown = latest[:60] if meta.get("kind") == "quant" else rows
        split = split_stats(rows, meta["rule"])
        grade = grade_of(net.get(meta["rule"]) or {}, risk.get(meta["rule"]) or {})
        strategies.append({
            "key": meta["key"], "name": meta["name"], "short": meta.get("short") or meta["name"],
            "emoji": meta["emoji"], "color": meta["color"],
            "kind": meta.get("kind") or "live", "src": meta.get("src") or "",
            "paper": meta.get("paper") or "", "adapt": meta.get("adapt") or "",
            "origin": meta["origin"], "rule": meta["rule"], "ruleWhy": meta["ruleWhy"],
            "source": meta["source"],
            "days": sorted({r["date"] for r in rows}),
            "picks": shown,
            "recent": latest,
            "stats": block,
            "net": net,
            "risk": risk,
            "split": split,
            "grade": grade,
            "unique": len({r["code"] for r in rows}),
            "counts": {
                "total": len(rows), "done": len(done),
                "pending": sum(1 for r in rows if r["status"] == "pending"),
                "no_bar": sum(1 for r in rows if r["status"] == "no_bar"),
                "unresolved": len([u for u in unresolved if u["s"] == meta["key"]]),
            },
        })

    # 손익비·승률로 정렬한 요약(표본 20건 미만은 참고용으로 따로) — 비용 후(순) 값 기준
    def primary(s):
        return (s.get("net") or {}).get(s["rule"]) or {"n": 0}

    ranked = sorted(
        [s for s in strategies if primary(s).get("n", 0) >= 20],
        key=lambda s: (primary(s).get("pf") or 0, primary(s).get("winRate") or 0), reverse=True)
    small = [s for s in strategies if 0 < primary(s).get("n", 0) < 20]

    # 데이터 정합성 점검 — 화면에 그대로 노출한다
    manju_rows = [r for r in scored if r["s"] == "manju"]
    nxt_n = sum(1 for r in manju_rows if r.get("entryBasis") == "nxt")
    pick_n = sum(1 for r in manju_rows if r.get("entryBasis") == "pick")
    close_n = sum(1 for r in manju_rows if r.get("entryBasis") == "close")
    mdevs = sorted(abs(r["dev"]) for r in manju_rows if r.get("dev") is not None)
    big_dev = [r for r in manju_rows if r.get("dev") is not None and abs(r["dev"]) > 2]
    with_bar = sum(1 for r in scored if r["status"] in ("done", "pending"))
    integrity = [
        {"k": "기준일 봉 매칭", "ok": with_bar == len([r for r in scored if r.get('code')]),
         "v": f"{with_bar}/{len([r for r in scored if r.get('code')])}건",
         "note": "포착일 일봉을 찾은 비율(거래정지·결손봉은 표본에서 제외)"},
        {"k": "만쥬 진입가(NXT 기준)", "ok": close_n == 0,
         "v": f"NXT 픽가 {nxt_n} · 아카이브 픽가 {pick_n} · 정규장 폴백 {close_n}건",
         "note": "만쥬 원전은 대체거래소(NXT) 애프터마켓 19:30~19:50 매수 → 익일 09:00 시가 매도입니다. "
                 "아카이브 manjuPicks에 NXT 체결가가 있으면 그 값을 진입가로, 없으면 그날 기록된 픽 가격으로 채점하고, "
                 "둘 다 없는 건만 정규장 확정 종가로 폴백해 표에 표기합니다."},
        {"k": "진입가 vs 정규장 종가", "ok": True,
         "v": "만쥬 중앙 편차 " + (f"{mdevs[len(mdevs)//2]:.2f}%p" if mdevs else "—") + f" · 2% 초과 {len(big_dev)}건",
         "note": "NXT 애프터마켓은 정규장 종가 뒤에 움직이므로 그만큼 벌어집니다(방향은 양·음 모두). "
                 "그 외 전략은 포착일 확정 종가를 그대로 진입가로 씁니다."},
        {"k": "미완성 봉 제외", "ok": True,
         "v": now_kst().strftime("%m/%d %H:%M") + " 기준",
         "note": "오늘 15:30 이전 봉은 결과 계산에서 뺀다(장중 값으로 승률을 만들지 않음)"},
    ]
    if unresolved:
        integrity.append({"k": "이름→코드 미확인", "ok": False,
                          "v": f"{len(unresolved)}건 제외",
                          "note": "아카이브에 이름만 남은 테마 대장 — "
                                  + ", ".join(sorted({u['name'] for u in unresolved})[:6])})

    # ── 시장 참고선 · 데이터 품질 · 비교표 · 12대 함정 ──
    bench = benchmark_series(uni, pos, win) if (uni and win) else None
    kospi = kospi_window(days[0], days[-1]) if days else None
    sanity = data_sanity(scored + act_scored)

    compare = []
    for s in strategies:
        rk = s["rule"]
        st = (s.get("net") or {}).get(rk) or {}
        rs = (s.get("risk") or {}).get(rk) or {}
        compare.append({
            "key": s["key"], "name": s["name"], "emoji": s["emoji"], "color": s["color"],
            "kind": s.get("kind") or "live", "src": s.get("src") or "",
            "rule": rk, "ruleShort": next((r["short"] for r in RULES if r["key"] == rk), rk),
            "n": st.get("n") or 0, "winRate": st.get("winRate"), "pf": st.get("pf"),
            "avg": st.get("avg"), "cum": rs.get("cumPct"), "mdd": rs.get("mddPct"),
            "sharpe": rs.get("sharpe"), "tstat": rs.get("tstat"),
            "grade": (s.get("grade") or {}).get("k"), "tone": (s.get("grade") or {}).get("tone"),
            "unique": s.get("unique"), "total": (s.get("counts") or {}).get("total"),
        })
    compare.sort(key=lambda x: (x["pf"] if x["pf"] is not None else -9, x["winRate"] or 0), reverse=True)

    def md(dateStr):
        s = str(dateStr or "")
        return f"{s[4:6]}/{s[6:8]}" if len(s) == 8 else s

    mdds = [c["mdd"] for c in compare if c["mdd"] is not None and (c["n"] or 0) >= 5]
    sharpes = [c["sharpe"] for c in compare if c["sharpe"] is not None]
    split_ref = next((s for s in ranked if s.get("split")), None) or next((s for s in strategies if s.get("split")), None)
    bench_txt = "—"
    if bench:
        bench_txt = f"동일가중 {bench['cumPct']:+.2f}%" + (f" · KOSPI {kospi['pct']:+.2f}%" if kospi else "")
    limit_up = sum(1 for r in scored if r.get("limitUp"))
    quant_rows = len(act_scored) or sum(int((s.get("counts") or {}).get("total") or 0) for s in strategies if s.get("kind") == "quant")
    quant_done = len([r for r in act_scored if r["status"] == "done"]) or sum(int((s.get("counts") or {}).get("done") or 0) for s in strategies if s.get("kind") == "quant")
    no_bar = sum(1 for s in strategies for r in (s.get("picks") or []) if r.get("status") == "no_bar")
    pitfalls = build_pitfalls({
        "days": len(days), "from": md(days[0]) if days else "—", "to": md(days[-1]) if days else "—",
        "stratN": len(strategies), "actN": quant_rows, "uniN": len(uni) or (prev_payload.get("act") or {}).get("universe") or 0,
        "limitUp": limit_up, "noBar": no_bar, "sanity": sanity,
        "mdd": f"{min(mdds):.1f}" if mdds else "—",
        "sharpe": f"{max(sharpes):.2f}" if sharpes else "—",
        "bench": bench_txt, "split": (split_ref or {}).get("split"),
    })
    pit_counts = {k: len([p for p in pitfalls if p["st"] == k]) for k in ("pass", "warn", "fail", "note")}

    payload = {
        "schema": 2,
        "generatedAt": now_kst().strftime("%Y-%m-%d %H:%M:%S"),
        "generatedAtLabel": now_kst().strftime("%m/%d %H:%M"),
        "coverage": {
            "from": days[0] if days else None, "to": days[-1] if days else None,
            "days": len(days), "picks": len(ledger),
            "scored": len([r for r in scored if r["status"] == "done"]),
            "quantPicks": quant_rows, "quantScored": quant_done,
            "allPicks": len(ledger) + quant_rows,
            "allScored": len([r for r in scored if r["status"] == "done"]) + quant_done,
        },
        "rules": RULES,
        "strategies": strategies,
        "summary": {
            "ranked": [s["key"] for s in ranked],
            "smallSample": [s["key"] for s in small],
            "best": ranked[0]["key"] if ranked else None,
            "rankedText": " · ".join(
                f'{s["emoji"]} {s["name"]} 승률 {primary(s)["winRate"]}% · 손익비 '
                f'{(str(primary(s).get("pf")) if primary(s).get("pf") is not None else "—")} (N={primary(s)["n"]})'
                for s in ranked),
        },
        "integrity": integrity,
        "cost": {
            "roundTripPct": COST_RT, "parts": COST,
            "label": f"왕복 {COST_RT}%p",
            "note": "위탁수수료 0.015%×2 + 증권거래세 0.15%(매도) + 슬리피지 0.05%×2 = "
                    f"왕복 {COST_RT}%p. 승률·손익비·평균은 모두 비용 후(순) 값이고, 비용 전(총) 값도 함께 남깁니다.",
        },
        "benchmark": {
            "label": "동일가중 유동성 상위 400 (전일 대금 기준, O→C)",
            "cumPct": (bench or {}).get("cumPct"), "meanDailyPct": (bench or {}).get("meanDailyPct"),
            "days": (bench or {}).get("days"),
            "kospi": kospi, "text": bench_txt,
            "note": "전일 거래대금으로 고른 동일가중 바스켓의 당일 시가→종가 누적입니다. 같은 기간 시장이 얼마나 올랐는지 보는 참고선입니다.",
        },
        "act": {
            "src": "RitOnchain/awesome-claude-trading",
            "repo": "https://github.com/RitOnchain/awesome-claude-trading",
            "pitfallsUrl": "https://github.com/RitOnchain/awesome-claude-trading/blob/main/backtesting/pitfalls.md",
            "strategies": act_counts or (prev_payload.get("act") or {}).get("strategies") or {},
            "carried": quant_carried, "carriedFrom": prev_payload.get("generatedAt") if quant_carried else None,
            "perDay": ACT_PER_DAY, "liqTop": ACT_LIQ_TOP,
            "universe": len(uni), "window": {"from": (win[0] if win else None), "to": (win[-1] if win else None)},
        },
        "compare": compare,
        "pitfalls": pitfalls,
        "pitfallCounts": pit_counts,
        "notes": [
            "표본은 관제탑이 실제로 화면에 띄운 포착만 셉니다 — 사후에 좋았던 종목을 골라 넣지 않습니다.",
            "🎯 만쥬는 대체거래소(NXT) 애프터마켓 19:30~19:50 매수 → 익일 09:00 시가 매도가 원전입니다. "
            "진입가는 아카이브 manjuPicks의 NXT 체결가(없으면 그날 픽가, 둘 다 없으면 정규장 확정 종가 — 폴백 표기)이고, "
            "종목표의 '정규장 종가' 옆 %는 진입가가 정규장 종가에서 얼마나 벌어졌는지입니다.",
            "📚 awesome-claude-trading 정량 3종은 반대로 '오늘 상장된 종목'으로 같은 기간을 다시 스캔한 값입니다(생존편향 있음 — 함정 진단 2번).",
            "만쥬를 뺀 나머지 전략의 진입가는 포착일 정규장 확정 종가(네이버 일봉), 결과도 그 뒤 실제 일봉입니다(수정주가 기준).",
            "장중 미완성 봉·거래정지 결손봉·상장폐지로 일봉이 없는 건은 표본에서 빠지며 건수를 화면에 적습니다.",
            "표본 20건 미만 전략은 '참고용'으로 표시합니다 — 승률이 우연과 구분되지 않습니다.",
            "MDD·샤프·소르티노는 보유 기간을 일별로 평가한 동일비중 곡선 기준입니다(청산 손익만 이으면 보유 중 낙폭이 사라짐).",
        ],
    }

    if not args.dry:
        outs = []
        if os.path.isdir(DEPLOY):
            outs.append(os.path.join(DEPLOY, "data", STATS_NAME))
            jdump(os.path.join(DEPLOY, "data", PICKS_NAME),
                  {"schema": 1, "updatedAt": payload["generatedAt"], "count": len(ledger),
                   "picks": ledger})
        outs.append(os.path.join(DATA_DIR, STATS_NAME))
        jdump(os.path.join(DATA_DIR, PICKS_NAME),
              {"schema": 1, "updatedAt": payload["generatedAt"], "count": len(ledger),
               "picks": ledger})
        for o in outs:
            jdump(o, payload, compact=True)
            log(f"  저장 {o} ({os.path.getsize(o) // 1024}KB)")

    log(f"  완료 — 포착 {len(ledger)}건 + 정량 {len(act_scored)}건 · 채점 {payload['coverage']['allScored']}건 · {time.time() - t0:.1f}s")
    for s in strategies:
        p = primary(s)
        if p.get("n"):
            pfv = p.get("pf")
            rs = (s.get("risk") or {}).get(s["rule"]) or {}
            log(f'    {s["emoji"]} {s["name"]:<16} N={p["n"]:>3} 승률 {p["winRate"]:>5}% '
                f'평균(순) {p["avg"]:>6}% 손익비 {(pfv if pfv is not None else "—")} '
                f'MDD {(rs.get("mddPct"))}% 샤프 {(rs.get("sharpe"))} t {(rs.get("tstat"))} → {(s.get("grade") or {}).get("k")}')
    log(f"  판정 — " + " · ".join(f"{k} {v}" for k, v in pit_counts.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
