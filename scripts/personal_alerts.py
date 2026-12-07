#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
📲 개인 텔레그램 알람 (피클 티켓 0) — F존/K존 · 불개미 햄버거 · 장중 돌발악재

  · 실행: GitHub Actions(workflow_dispatch) → 이 스크립트. 판단에 모델을 쓰지 않으므로 피클 티켓을 쓰지 않는다.
  · 감시: 관제탑 /api/tabs-live 한 번 + 네이버 지수·선물 실측 + /api/dart-live
  · 중복 차단: 오늘 이미 알린 (kind, code[, phase]) 는 Supabase family_sync(code='personal_alert_state_v1') 에 남긴다.
              (Vercel 람다 메모리처럼 사라지지 않는 저장소 — 알림 자체에는 비밀이 없다)
  · 발송: TELEGRAM_BOT_TOKEN 으로 **개인 chat_id**. 돌발악재만 공개 채널(@fox_signal_stock)에도 같이 보낸다
              (2026-12-03 사용자 결정 "둘 다 남겨줘"). F존·불개미는 개인 전용.
  · 장애 경고(1안, 2026-12-03): /api/tabs-live 나 필수 시세 조회(네이버 지수·선물, /api/dart-live)가
              **연속 2회** 실패하면, 예외로 조용히 죽기 전에 개인 텔레그램으로
              `⚠️ [개인 알람 장애] 관제탑 API 응답 오류 — 원인 요약` 한 통을 보낸다.
              같은 장애는 회복 전까지 1회만(5분마다 스팸 금지), 정상 응답으로 돌아오면 ✅ 한 줄.
              상태는 같은 Supabase 행에 err / errCount 로 남긴다. 소스별 하루 경고 상한 5회.

추가된 정시·관심종목 알람(2026-12-03)
  ① preopen    08:48~08:58 · 아침 시초가 후보 — NXT 프리마켓 강세·시초가 공략 후보·전일 지수·야간선물
  ② close1500  14:58~15:08 · 종가배팅 2트랙 후보 — 테마주도주 + 수급주도주(단기과열 high 잔여 제외)
  ③ close1525  15:23~15:32 · 종배 마감 5분 전 최종 체크 — 15:00 스냅샷 대비 대금 가속·등락 밀림 + 지수 흐름
  ④ after1930  19:28~19:38 · 애프터장 + 만쥬 4대 기준(대금 300억·주제 이슈·수급·시장분위기) 관점 압축
  ⑤ watchlist  09:05~15:30 · ★ 관심종목 급등(+5%↑)·급락(-3%↓)·F존/K존 진입을 당일 조건별 첫 1회만
     — ①~④는 하루 1회(같은 Supabase 행의 one{모드} 로 중복 차단), ⑤는 종목·조건별 1회(one_wl).
     — 관심종목 목록은 관제탑 ★ 관심종목과 같은 곳(family_sync code='stock_0623')에서 읽는다.
       등록된 ★ 종목이 없으면 조용히 건너뛴다.

추가된 실시간 알람 4종(2026-12-03 · 모두 개인 텔레그램, 티켓 0)
  ⑥ theme     09:05~15:20 · 실시간 테마 Top3 에 **새로** 올라온 테마 중 300억↑ 대장주가 동반된 것만
               (테마명 · 표시 등락률(구성 상위5 평균) · 대장주/거래대금). 당일 같은 테마는 1회.
               '새로' 판단은 직전 회차(30분 안)의 Top3 기록과 비교한다 — 기록이 없으면 기준만 잡는다.
  ⑦ supply    09:05~15:20 · 외인·기관 현물/선물(네이버 투자자별 억원)이 직전 기록 대비 ±1,500억 이상
               움직였거나(매수/매도 전환 포함), 주도 섹터(1위 테마)가 바뀌었을 때. 지표·방향별 30분 쿨다운.
  ⑧ nxtnews   15:40~20:00 · NXT/시간외 +3%↑ & 대금 50억↑ 종목 중, 15:30 이후 실제 뉴스(구글 뉴스 RSS)
               또는 오늘 DART 공시가 붙은 것만(정형 보고 제외). 단순 호가 급등 제외 · 종목별 당일 1회
               · 하루 6종목 상한(5분마다 새 종목으로 도배하지 않게) · 헤드라인 1줄 포함.
  ⑨ idxlate   15:00~15:25 · 장 막판 지수주(삼성전자·SK하이닉스·삼성전기 등) 과대낙폭과
               당일 저점 대비 반등 탄력 1등 — 하루 1회(one{idxlate}).

사용 예
  python3 scripts/personal_alerts.py --mode dry-run           # 문구만 확인(발송·기록 없음)
  python3 scripts/personal_alerts.py --mode dry-run --force --only close1500,watchlist  # 특정 알람만 검사
  python3 scripts/personal_alerts.py --mode dry-run --force --only theme,supply,nxtnews,idxlate  # 실시간 4종
  python3 scripts/personal_alerts.py --mode seed              # 지금 상태를 '이미 알림'으로만 기록(발송 없음)
  python3 scripts/personal_alerts.py --mode run --chat 12345  # 실제 발송
  --channel @fox_signal_stock | --no-channel : 돌발악재 공개 채널 발송 여부(기본 @fox_signal_stock)
  --force  : 장외·휴장 게이트를 무시(테스트용)

종료 코드: 0 = 정상(보냈거나 보낼 것이 없음) / 1 = 발송·조회 실패(다음 회차에서 다시 시도)
   단, 장애 경고를 보낸 회차는 '처리 완료'로 보고 0 을 돌려준다 — 외부 안전망(3연속 실패 감시)이
   이미 텔레그램으로 알린 같은 장애 때문에 피클을 다시 깨우지 않게 하기 위해서다.
"""
import argparse
import html
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

KST = timezone(timedelta(hours=9))
# 2026-12-05: Vercel(402) 정지 → 실측 API 는 Cloudflare Workers(fox-api)가 받는다.
#   메시지에 붙는 "관제탑 →" 링크는 GitHub Pages 관제탑으로 보낸다.
API_BASE = "https://fox-api.hwen21c.workers.dev/"
DASH = "https://hwen21c-tech.github.io/stock-dashboard/"
CHANNEL_DEFAULT = os.environ.get("TELEGRAM_CHANNEL_ID") or "@fox_signal_stock"
TABS_URL = API_BASE + "api/tabs-live"
DART_URL = API_BASE + "api/dart-live"
ECON_URL = API_BASE + "api/econ-calendar"
NAVER_INDEX = "https://polling.finance.naver.com/api/realtime?query=SERVICE_INDEX:KOSPI,KOSDAQ"
NAVER_FUT = "https://m.stock.naver.com/api/index/FUT/trend"

SB_URL = (os.environ.get("SUPABASE_URL") or "https://hiruybkapzuhjrzjoyik.supabase.co").rstrip("/")
SB_KEY = os.environ.get("SUPABASE_ANON_KEY") or "sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8"
SB_TABLE = "family_sync"
SB_CODE = "personal_alert_state_v1"

# ── 감시 창(분 단위, KST) — 기존 피클 스케줄 3종과 같은 구간
WIN_FK = (9 * 60 + 0, 15 * 60 + 35)     # F존·K존 09:00~15:35
WIN_HB = (9 * 60 + 15, 15 * 60 + 35)    # 불개미 햄버거 09:15~15:35
WIN_MT_REG = (9 * 60 + 5, 15 * 60 + 35)   # 돌발악재 정규장 09:05~15:35
WIN_MT_AFTER = (15 * 60 + 40, 19 * 60 + 55)  # 애프터마켓 15:40~19:55

# ── 정시 알람 창(2026-12-03 추가) — cron 5분 주기(08:50~19:55) 안에서 잡힌다
WIN_PREOPEN = (8 * 60 + 48, 8 * 60 + 58)     # ① 08:50 시초가 후보
WIN_CL1500 = (14 * 60 + 58, 15 * 60 + 8)     # ② 15:00 종배 2트랙
WIN_CL1525 = (15 * 60 + 23, 15 * 60 + 32)    # ③ 15:25 마감 전 최종 체크
WIN_AFTER = (19 * 60 + 28, 19 * 60 + 38)     # ④ 19:30 애프터장·만쥬 관점
WIN_WL = (9 * 60 + 5, 15 * 60 + 30)          # ⑤ 관심종목 장중 타점
# ── 실시간 알람 4종 창(2026-12-03 추가)
WIN_THEME = (9 * 60 + 5, 15 * 60 + 20)       # ⑥ 장중 급등 테마
WIN_SUPPLY = (9 * 60 + 5, 15 * 60 + 20)      # ⑦ 장중 수급 급변
WIN_NXTNEWS = (15 * 60 + 40, 20 * 60)        # ⑧ 애프터장(NXT) 수급+뉴스
WIN_IDXLATE = (15 * 60, 15 * 60 + 25)        # ⑨ 장 막판 지수주
ONE_SHOTS = (
    ("preopen", WIN_PREOPEN),
    ("close1500", WIN_CL1500),
    ("close1525", WIN_CL1525),
    ("after1930", WIN_AFTER),
    ("idxlate", WIN_IDXLATE),
)
ONE_SHOT_KEYS = tuple(k for k, _ in ONE_SHOTS)

# ── 📅 주요 증시 일정 블록(2026-12-03) — 08:50·19:30 정시 요약에 붙인다
#  공모주 일정 파일은 실행 위치에 따라 다르다(워크스페이스=/workspace/sd_live, GitHub Actions=체크아웃 루트).
_HERE = os.path.dirname(os.path.abspath(__file__))
IPO_CANDIDATES = (
    os.path.join(os.path.dirname(_HERE), "public", "data", "ipo-latest.json"),
    "/workspace/sd_live/public/data/ipo-latest.json",
)
IPO_LOCAL = next((p for p in IPO_CANDIDATES if os.path.exists(p)), IPO_CANDIDATES[0])
CAL_NEWS_QUERIES = ('"증시 일정" 금통위', '"FOMC" "CPI" 일정')
CAL_HINT_WORDS = ("FOMC", "CPI", "PPI", "금통위", "만기", "실적", "청문회", "연설",
                  "비농업", "고용보고서", "금리 결정", "물가", "소비자물가", "청약", "상장")
CAL_IMPACT = (
    (("cpi", "물가", "인플레", "ppi", "소비자물가", "consumer price", "inflation", "pce"),
     "물가가 예상보다 높으면 금리·반도체 밸류에이션 압박 — 발표 전 추격 자제"),
    (("fomc", "연준", "금리 결정", "파월", "fed", "rate decision", "점도표", "금통위"),
     "금리 결정 전후 변동성 확대 — 결과·점도표 확인 전 신규 진입은 미룹니다"),
    (("고용", "실업", "adp", "비농업", "payroll", "jobless", "employment", "non-farm", "unemployment"),
     "고용이 약하면 지수 하방, 강하면 금리 부담 — 지수주 방향이 갈립니다"),
    (("실적", "어닝", "마이크론", "엔비디아", "tsmc", "가이던스", "반도체 실적"),
     "반도체 실적·가이던스가 섹터 방향을 정합니다 — 관련 종목 변동성 주의"),
    (("pmi", "ism", "제조업", "소매판매", "retail sales"),
     "경기 지표가 약하면 지수 하방, 강하면 금리 부담 — 반도체·지수주가 먼저 반응합니다"),
    (("만기", "선물옵션", "롤오버", "quad witching"),
     "만기 주간은 수급 왜곡 — 지수 등락을 종목 등락으로 그대로 읽지 않습니다"),
    (("청문회", "연설", "의회", "상원", "하원", "hearing", "speech"),
     "정책 발언은 장중 헤드라인 리스크 — 반도체 수출규제 언급 여부를 봅니다"),
    (("청약", "상장", "공모", "ipo"),
     "공모주 청약·상장은 해당 종목 수급만 — 지수와 분리해 봅니다"),
)

# ── ★ 관심종목 알람 임계치
WL_UP_PCT = 5.0            # +5% 이상 급등
WL_DOWN_PCT = -3.0         # -3% 이하 급락
WL_ZONE_PULLBACK = 0.92    # 당일 고가 대비 -8% 이상 눌린 종목만 F존 후보(1분봉 조회를 아낀다)
WL_MAX_MINUTE = 4          # 한 회차에 1분봉을 받는 종목 상한(회차 시간이 늘지 않게)

# ── ⑥ 급등 테마 알람 임계치
THEME_TOP3 = 3             # 'Top3 새 진입' 판정 범위
THEME_LEADER_EOK = 300.0   # 대장주 동반으로 보는 거래대금 하한(억)
THEME_MIN_PCT = 3.0        # 급등 테마로 보는 표시 등락률 하한(%)
THEME_PREV_FRESH_MIN = 30  # 직전 Top3 기록이 이만큼 안이어야 '단시간에 새로'라고 말한다

# ── ⑦ 수급 급변 알람 임계치
SUP_JUMP_EOK = 1500.0      # 직전 기록 대비 급반전 기준(억)
SUP_COOLDOWN_MIN = 30      # 같은 지표·방향 재알림 금지(분) = '구간별 중복 차단'
SUP_BASE_FRESH_MIN = 30    # 직전 기록이 이만큼 안이어야 비교한다
SUP_SECTOR_MIN_PCT = 5.0   # 주도 섹터 교체로 볼 새 1위 테마 등락 하한(%)

# ── ⑧ 애프터장(NXT) 수급+뉴스 알람 임계치
NXT_ALERT_MIN_PCT = 3.0        # 최소 등락률(%)
NXT_ALERT_MIN_EOK = 50.0       # 최소 거래대금(억)
NXT_NEWS_AFTER = 15 * 60 + 30  # 당일 이 시각(KST) 이후 뉴스만 근거로 인정
NXT_NEWS_MAX = 4               # 한 회차에 뉴스 RSS 를 조회할 종목 상한
NXT_CHK_HOLD_MIN = 30          # 같은 종목 뉴스 재조회 간격(분)
NXT_ALERT_MAX_DAY = 6          # 하루에 알릴 종목 수 상한(5분마다 새 종목으로 도배하지 않게)

# ── ⑨ 장 막판 지수주 체크
IDX_LATE_STOCKS = (
    ("005930", "삼성전자"), ("000660", "SK하이닉스"), ("009150", "삼성전기"),
    ("005380", "현대차"), ("000270", "기아"), ("373220", "LG에너지솔루션"),
    ("105560", "KB금융"), ("035420", "NAVER"), ("207940", "삼성바이오로직스"),
)
IDX_DROP_GAP = 1.5         # 지수 대비 이만큼 더 빠지면 '과대낙폭'(%p)
IDX_DROP_MIN = -1.0        # 과대낙폭 최소 하락률(%)

# ── 만쥬 4대 기준(개인 방 전용 표기)
MJ_VALUE_EOK = 300.0       # 거래대금 300억
STOCK_LIVE_URL = API_BASE + "api/stock-live"
WATCH_CODE = "stock_0623"  # 관제탑 ★ 관심종목과 같은 Supabase 네임스페이스

# ── 임계치
INDEX_DROP_PCT = -2.5          # 코스피/코스닥 급락선
FUT_DUMP_EOK = -5000.0         # 외국인 코스피200 선물 순매수(억원) 투매선
DART_BAD = ("유상증자", "전환사채", "횡령", "배임", "거래정지", "소송", "감자", "상장폐지", "불성실")
PHASES = {"f": "F존 진입", "rebound": "+4% 반등", "k": "K존 진입"}
MAX_ITEMS_PER_MSG = 5

# ── 장애 경고(1안)
HEALTH_ALERT_AFTER = 2          # 같은 소스가 연속 이만큼 실패하면 경고 1통
HEALTH_MAX_EPISODES = 5         # 소스별 하루 경고 상한(반복 장애로 5분마다 울리지 않게)
SRC_LABEL = {
    "tabs_live": "관제탑 tabs-live",
    "fk_zone": "F존 데이터(fkZone)",
    "hamburger": "햄버거 데이터",
    "naver_index": "네이버 지수 시세",
    "naver_fut": "네이버 선물 시세",
    "dart_live": "공시(dart-live)",
    "watchlist": "관심종목 저장소(stock_0623)",
    "close_picks": "종가배팅(closingPicks)",
}


# ────────────────────────────────────────────── 공통
def kst_now():
    return datetime.now(KST)


def hhmm(now):
    """하루 중 분(0~1439) — 감시 창 상수와 같은 단위로 비교한다."""
    return now.hour * 60 + now.minute


def fetch_json(url, timeout=25, headers=None, method="GET", payload=None):
    data = None
    hdrs = {
        "Accept": "application/json",
        "User-Agent": "PersonalAlerts/1.0 (stock-dashboard-live)",
        "Accept-Encoding": "identity",
    }
    if headers:
        hdrs.update(headers)
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(2_097_153)
    if len(raw) > 2_097_152:
        raise ValueError("응답이 너무 큽니다")
    return json.loads(raw.decode("utf-8", "replace"))


def num(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        t = v.replace(",", "").replace("+", "").strip()
        if t in ("", "-"):
            return None
        try:
            return float(t)
        except ValueError:
            return None
    return None


def won(v):
    n = num(v)
    return f"{int(round(n)):,}원" if n is not None else "-"


def pct(v):
    n = num(v)
    return f"{n:+.2f}%" if n is not None else "-"


def eok(v, sign=False):
    n = num(v)
    if n is None:
        return "-"
    return (f"{n:+,.0f}억" if sign else f"{n:,.0f}억")


def esc(v):
    return html.escape(str(v if v is not None else ""), quote=False)


# ────────────────────────────────────────────── 중복 차단 저장소 (Supabase)
def sb_headers():
    return {
        "apikey": SB_KEY,
        "Authorization": "Bearer " + SB_KEY,
        "Accept": "application/json",
    }


def state_load():
    url = f"{SB_URL}/rest/v1/{SB_TABLE}?code=eq.{SB_CODE}&select=code,data"
    try:
        rows = fetch_json(url, timeout=12, headers=sb_headers())
        data = rows[0].get("data") if isinstance(rows, list) and rows else None
        return data if isinstance(data, dict) else {}
    except Exception as e:  # 읽기 실패 = 중복 차단 불가 → 발송은 하되 사유를 남긴다
        return {"_error": f"state read: {e}"}


def state_save(doc):
    body = [{"code": SB_CODE, "data": doc, "updated_at": datetime.now(timezone.utc).isoformat()}]
    url = f"{SB_URL}/rest/v1/{SB_TABLE}?on_conflict=code"
    hdrs = dict(sb_headers())
    hdrs["Prefer"] = "resolution=merge-duplicates,return=minimal"
    hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers=hdrs,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        resp.read()


def today_state(prev, today_str):
    """날짜가 바뀌면 알림 기록만 초기화(다른 날 값이 오늘을 막지 않게)."""
    st = {"date": today_str, "fk": {}, "hb": [], "mt": [], "mt_pub": [], "err": {}, "errCount": {},
          "one": {}, "wl": {}, "snap1500": None,
          "th": {}, "sup": {}, "nxt": {}}
    if isinstance(prev, dict) and prev.get("date") == today_str:
        if isinstance(prev.get("fk"), dict):
            st["fk"] = {str(k): str(v) for k, v in prev["fk"].items()}
        if isinstance(prev.get("hb"), list):
            st["hb"] = [str(x) for x in prev["hb"]]
        for k in ("mt", "mt_pub"):
            if isinstance(prev.get(k), list):
                st[k] = [str(x) for x in prev[k]]
        for k in ("err", "errCount"):      # 장애 카운터·경고 기록은 회복 전까지 이어서 본다
            if isinstance(prev.get(k), dict):
                st[k] = {str(kk): (dict(vv) if isinstance(vv, dict) else vv) for kk, vv in prev[k].items()}
        # 정시 알람 발송 기록 · 15:00 스냅샷 · 관심종목 조건 기록
        if isinstance(prev.get("one"), dict):
            st["one"] = {str(kk): (dict(vv) if isinstance(vv, dict) else {}) for kk, vv in prev["one"].items()}
        if isinstance(prev.get("wl"), dict):
            st["wl"] = {str(kk): (dict(vv) if isinstance(vv, dict) else {}) for kk, vv in prev["wl"].items()}
        if isinstance(prev.get("snap1500"), dict):
            st["snap1500"] = prev["snap1500"]
        # 실시간 알람 4종 상태 — Top3 기록·수급 기준값·NXT 조회 기록
        for k in ("th", "sup", "nxt"):
            if isinstance(prev.get(k), dict):
                st[k] = {str(kk): (dict(vv) if isinstance(vv, dict) else (list(vv) if isinstance(vv, list) else vv))
                         for kk, vv in prev[k].items()}
    return st


# ────────────────────────────────────────────── 감지
def detect_fk(tabs, st):
    fk = tabs.get("fkZone") or {}
    if not fk.get("ok") or not isinstance(fk.get("items"), list):
        raise ValueError("fkZone 응답 없음")
    out = []
    for it in fk["items"]:
        if not isinstance(it, dict) or not it.get("minuteOk"):
            continue
        code = str(it.get("code") or "").strip()
        zone = it.get("zone") or {}
        phase = zone.get("phase")
        if not code or phase not in PHASES:
            continue
        if st["fk"].get(code) == phase:      # 기존 피클 체크와 같은 규칙: 같은 국면을 두 번 알리지 않는다
            continue
        out.append({
            "code": code,
            "name": it.get("name"),
            "section": "전일 강세주" if it.get("section") == "prev" else "오늘 강세주",
            "themeName": it.get("themeName"),
            "role": it.get("role"),
            "price": it.get("price"),
            "pctNow": it.get("pctNow"),
            "phase": phase,
            "stateLabel": zone.get("stateLabel") or PHASES.get(phase, phase),
            "h0": zone.get("h0"), "h0At": zone.get("h0At"),
            "b1": zone.get("b1"), "b2": zone.get("b2"), "b3": zone.get("b3"),
            "enterAt": zone.get("enterAt"),
            "low": zone.get("low"), "lowAt": zone.get("lowAt"),
            "reboundPrice": zone.get("reboundPrice"),
            "k": zone.get("k") if isinstance(zone.get("k"), dict) else None,
            "stopLine": zone.get("stopLine"), "stopLabel": zone.get("stopLabel"),
        })
    return out


def detect_hb(tabs, st):
    hb = tabs.get("hamburger") or {}
    if not hb.get("ok") or not isinstance(hb.get("items"), list):
        raise ValueError("hamburger 응답 없음")
    out = []
    for it in hb["items"]:
        if not isinstance(it, dict):
            continue
        code = str(it.get("code") or "").strip()
        v = it.get("verdict") or {}
        if not code or v.get("pass") is not True:
            continue
        if code in st["hb"]:
            continue
        pos = v.get("position") or {}
        today_max = (it.get("today") or {}).get("max3m") or {}
        base_max = ((it.get("base") or {}).get("max3m") or {})
        out.append({
            "code": code,
            "name": it.get("name"),
            "role": it.get("role"),
            "themeName": it.get("themeName"),
            "price": it.get("price"),
            "pctNow": it.get("pctNow"),
            "todayEok": v.get("todayEok"), "baseEok": v.get("baseEok"),
            "passMultiple": v.get("passMultiple"),
            "todayLabel": v.get("todayLabel") or today_max.get("label"),
            "baseLabel": v.get("baseLabel") or base_max.get("label"),
            "baseDate": (it.get("base") or {}).get("dateLabel") or (it.get("base") or {}).get("date"),
            "positionShort": pos.get("short") or pos.get("label"),
        })
    return out


def watch_codes(tabs):
    """관제탑이 지금 보고 있는 종목 — 테마 상위 + 애프터마켓·NXT 상위"""
    out = {}
    for t in (tabs.get("themes") or [])[:6]:
        for s in (t.get("stocks") or [])[:4]:
            c = str(s.get("code") or "").strip()
            if c:
                out[c] = str(s.get("name") or "").strip() or c
    am = tabs.get("aftermarket") or {}
    nl = tabs.get("nxtLeaders") or {}
    for blk in (am, nl):
        if not isinstance(blk, dict):
            continue
        for key in ("byValue", "byPctTop", "byPctBottom", "byPct", "searchTop"):
            for s in (blk.get(key) or [])[:10]:
                if isinstance(s, dict):
                    c = str(s.get("code") or "").strip()
                    if c:
                        out.setdefault(c, str(s.get("name") or "").strip() or c)
    return out


def detect_market(tabs, st, now, allow_index, health=None):
    """코스피/코스닥 급락 · 외국인 선물 투매 · 대장주 위험공시

    health 를 넘기면 소스별 성공/실패를 그대로 적는다(None = 정상, 문자열 = 실패 사유).
    지금까지는 조회 실패를 stderr 에만 남겨서 감시가 조용히 죽어도 알 수 없었다.
    """
    out = []
    # 개인·공개 채널 양쪽에 이미 간 건만 후보에서 뺀다 — 한쪽만 실패한 건 다음 회차에 그쪽으로만 다시 간다
    seen = set(st["mt"]) | set(st.get("mt_pub") or [])
    today_ymd = now.strftime("%Y%m%d")
    yesterday_ymd = (now - timedelta(days=1)).strftime("%Y%m%d")

    if allow_index:
        if health is not None:
            health["naver_index"] = None
        try:
            poll = fetch_json(NAVER_INDEX, timeout=10,
                              headers={"Accept": "*/*", "User-Agent": "Mozilla/5.0"})
            for area in ((poll.get("result") or {}).get("areas") or []):
                for item in (area.get("datas") or []):
                    cd = item.get("cd")
                    cr = num(item.get("cr"))
                    if cd not in ("KOSPI", "KOSDAQ") or cr is None:
                        continue
                    if item.get("ms") != "OPEN" or cr > INDEX_DROP_PCT:
                        continue
                    key = f"INDEX_DROP:{cd}"
                    if key in seen:
                        continue
                    seen.add(key)
                    nv = num(item.get("nv"))
                    out.append({
                        "key": key, "type": "index",
                        "text": f"{'코스피' if cd == 'KOSPI' else '코스닥'} {cr:+.2f}% "
                                f"({nv / 100:,.2f}) — 급락선 {INDEX_DROP_PCT}% 이탈",
                    })
        except Exception as e:
            print(f"[warn] 지수 조회 실패: {e}", file=sys.stderr)
            if health is not None:
                health["naver_index"] = f"{type(e).__name__}: {e}"[:160]

    if health is not None:
        health["naver_fut"] = None
    try:
        fut = fetch_json(NAVER_FUT, timeout=10,
                         headers={"Accept": "*/*", "User-Agent": "Mozilla/5.0"})
        if isinstance(fut, list):
            rows = fut
        elif isinstance(fut, dict):
            rows = [fut] if fut.get("bizdate") else (fut.get("datas") or [])
        else:
            rows = []
        row = rows[0] if rows else {}
        biz = str(row.get("bizdate") or "").replace("-", "").replace(".", "")
        fr = num(row.get("foreignValue"))          # 억원 단위(네이버 선물 투자자별)
        if biz == today_ymd and fr is not None and fr <= FUT_DUMP_EOK:
            key = "FUT_DUMP:FOREIGN"
            if key not in seen:
                seen.add(key)
                out.append({
                    "key": key, "type": "futures",
                    "text": f"외국인 코스피200 선물 {fr:+,.0f}억원 — 투매선 {FUT_DUMP_EOK:,.0f}억 이탈",
                })
    except Exception as e:
        print(f"[warn] 선물 조회 실패: {e}", file=sys.stderr)
        if health is not None:
            health["naver_fut"] = f"{type(e).__name__}: {e}"[:160]

    # 대장주·후보 위험공시
    try:
        codes = watch_codes(tabs)
        if codes:
            if health is not None:
                health["dart_live"] = None
            dart = fetch_json(DART_URL, timeout=25)
            if not isinstance(dart, dict) or not isinstance(dart.get("items"), list):
                raise ValueError("items 목록 없음(응답 형태 변경 의심)")
            if dart.get("ok") is False:
                raise ValueError(f"상류 실패 응답({dart.get('reason') or 'ok=false'})")
            for r in (dart.get("items") or []):
                if not isinstance(r, dict):
                    continue
                rc = str(r.get("stockCode") or "").strip()
                if rc not in codes:
                    continue
                title = str(r.get("reportNm") or "")
                kw = str(r.get("keyword") or "")
                if r.get("kind") != "risk":
                    continue
                if not any(k in (kw + title) for k in DART_BAD):
                    continue
                rcept = str(r.get("rceptNo") or title)
                rdate = str(r.get("rceptDate") or "").replace("-", "")
                if rdate and rdate not in (today_ymd, yesterday_ymd):
                    continue
                key = f"DART_RISK:{rc}:{rcept}"
                if key in seen:
                    continue
                seen.add(key)
                out.append({
                    "key": key, "type": "dart",
                    "text": f"{esc(codes[rc])}({rc}) {esc(r.get('kindLabel') or kw)} — {esc(title)}",
                    "url": r.get("url"),
                })
    except Exception as e:
        print(f"[warn] DART 조회 실패: {e}", file=sys.stderr)
        if health is not None:
            health["dart_live"] = f"{type(e).__name__}: {e}"[:160]

    return out


# ────────────────────────────────────────────── 문구
def msg_fk(events, now):
    head = f"⚡ <b>F존·K존 알람</b> · {now:%H:%M}"
    blocks = []
    for e in events:
        z = e
        line = [f"<b>{esc(e['name'])}</b> ({e['code']}) · {esc(e['section'])}"
                + (f" · {esc(e['themeName'])}" if e.get("themeName") else "")
                + (f" · {esc(e['role'])}" if e.get("role") else "")]
        line.append(f"{esc(e['stateLabel'])} · 현재 {won(e['price'])} {pct(e['pctNow'])}")
        if e["phase"] == "f":
            line.append(f"F존 B1 {won(e['b1'])} / B2 {won(e['b2'])} / B3 {won(e['b3'])}")
            line.append(f"당일 고가 {won(e['h0'])}" + (f" ({esc(e['h0At'])})" if e.get("h0At") else "")
                        + (f" · 진입 {esc(e['enterAt'])}" if e.get("enterAt") else ""))
        elif e["phase"] == "rebound":
            line.append(f"저점 {won(e['low'])}" + (f" ({esc(e['lowAt'])})" if e.get("lowAt") else "")
                        + f" → 반등가 {won(e['reboundPrice'])}")
            line.append(f"F존 B1 {won(e['b1'])} / B3 {won(e['b3'])}")
        else:  # k
            k = e.get("k") or {}
            line.append(f"K존 B1 {won(k.get('b1'))} / B2 {won(k.get('b2'))} / B3 {won(k.get('b3'))}"
                        + (f" (새 고점 {won(k.get('h1'))}" + (f" {esc(k.get('h1At'))}" if k.get("h1At") else "") + ")"
                           if k.get("h1") is not None else ""))
            if k.get("enteredAt"):
                line.append(f"K존 진입 {esc(k['enteredAt'])} · F존 B1 {won(e['b1'])}")
        if e.get("stopLabel"):
            line.append(f"🛑 {esc(e['stopLabel'])}")
        blocks.append("\n".join(line))
    return head + "\n\n" + "\n\n".join(blocks) + f"\n\n관제탑 → {DASH}"


def msg_hb(events, now):
    head = f"🍔 <b>불개미 햄버거 성립</b> · {now:%H:%M}"
    blocks = []
    for e in events:
        line = [f"<b>{esc(e['name'])}</b> ({e['code']})"
                + (f" · {esc(e['themeName'])}" if e.get("themeName") else "")
                + (f" · {esc(e['role'])}" if e.get("role") else "")]
        line.append(f"현재 {won(e['price'])} {pct(e['pctNow'])}")
        line.append(f"오늘 3분봉 최대 {eok(e['todayEok'])}"
                    + (f" ({esc(e['todayLabel'])})" if e.get("todayLabel") else "")
                    + f" ≥ 기준 {eok(e['baseEok'])}"
                    + (f" ({esc(e['baseLabel'])})" if e.get("baseLabel") else "")
                    + (f" · <b>{num(e['passMultiple']):.2f}배</b>" if num(e["passMultiple"]) is not None else ""))
        if e.get("positionShort"):
            line.append(f"구간 {esc(e['positionShort'])}")
        blocks.append("\n".join(line))
    return head + "\n\n" + "\n\n".join(blocks) + f"\n\n관제탑 → {DASH}"


def msg_mt(events, now):
    head = f"🚨 <b>장중 돌발악재</b> · {now:%H:%M}"
    lines = [f"· {e['text']}" for e in events]
    tail = f"\n\n실측 수치·공시 팩트만 전달합니다.\n관제탑 → {DASH}"
    return head + "\n" + "\n".join(lines) + tail


def msg_mt_pub(events, now):
    """공개 채널용 — 개인 대화와 같은 실측 팩트, 말투만 공개 채널 브리핑에 맞춘다."""
    head = f"🚨 <b>장중 돌발악재</b> · {now:%H:%M} KST"
    lines = [f"· {e['text']}" for e in events]
    tail = f"\n\n실측 수치·공시 팩트만 전합니다. 투자 판단은 각자의 몫입니다.\n관제탑 → {DASH}"
    return head + "\n" + "\n".join(lines) + tail


def chunked(items, n):
    for i in range(0, len(items), n):
        yield items[i:i + n]


# ────────────────────────────────────────────── 정시 알람 공용 조각 (2026-12-03)
def eok_from_won(v):
    n = num(v)
    return f"{n / 1e8:,.0f}억" if n is not None else "-"


def tabs_is_today(tabs, today):
    """generatedAt 은 UTC(…Z)다 — 08:50 KST 는 UTC 로 전날 23:50 이라 문자열 비교로는 '어제 값'이 된다.
    KST 로 바꾼 날짜로 오늘인지 본다(예전 검사 의도는 그대로 두고 08:50 오탐만 막는다)."""
    ga = str(tabs.get("generatedAt") or "")
    try:
        dt = datetime.fromisoformat(ga.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(KST).strftime("%Y-%m-%d") == today
    except Exception:
        return today in ga


def fetch_indices():
    """장중·장외 모두 '지금 값'의 코스피/코스닥 — 장외면 전일 마감값(응답의 status 가 따른다).
    실패해도 알람 본문은 나가야 하므로 예외를 올리지 않고 None 을 돌려준다."""
    try:
        d = fetch_json(STOCK_LIVE_URL + "?light=1", timeout=20)
        out = {}
        for it in (d.get("indices") or []):
            if isinstance(it, dict) and it.get("key") in ("KOSPI", "KOSDAQ"):
                out[it["key"]] = it
        return out or None
    except Exception as e:
        print(f"[warn] 지수 조회 실패: {e}", file=sys.stderr)
        return None


def idx_brief(idx):
    """'코스피 5,453.26 +1.95% · 코스닥 749.55 +2.37%' — 실측 값만."""
    parts = []
    for k, label in (("KOSPI", "코스피"), ("KOSDAQ", "코스닥")):
        it = idx.get(k) if isinstance(idx, dict) else None
        if not it:
            continue
        p = num(it.get("price"))
        parts.append(f"{label} {p:,.2f} {pct(it.get('changePct'))}" if p is not None
                     else f"{label} {pct(it.get('changePct'))}")
    return " · ".join(parts)


def mood_label(idx):
    """지수 두 개의 실측 등락률로 본 시장분위기(둘 다 + 면 동반 상승)."""
    if not isinstance(idx, dict):
        return None
    a = num((idx.get("KOSPI") or {}).get("changePct"))
    b = num((idx.get("KOSDAQ") or {}).get("changePct"))
    if a is None and b is None:
        return None
    if a is not None and b is not None and a > 0 and b > 0:
        return "동반 상승"
    if a is not None and b is not None and a < 0 and b < 0:
        return "동반 하락"
    if (a or 0) > 0 or (b or 0) > 0:
        return "혼조"
    return "약세"


def night_futures_brief(tabs):
    """KIS 야간선물(간밤) 한 조각 — 받은 값만. 미수신이면 None."""
    fk = tabs.get("futuresKis") or {}
    for key in ("night", "day"):
        blk = fk.get(key) if isinstance(fk, dict) else None
        if not isinstance(blk, dict) or not blk.get("ok"):
            continue
        p = num(blk.get("price"))
        c = num(blk.get("changePct"))
        if p is None or c is None:
            continue
        label = "야간선물" if key == "night" else "코스피200 선물"
        return f"{label} {p:,.2f} {pct(c)}"
    return None


def theme_names(tabs):
    """code → 테마명 (1번 테마맵 기준) — 종목에 '이슈(재료)'가 무엇인지 붙이는 용도."""
    out = {}
    for th in (tabs.get("themes") or []):
        name = str(th.get("name") or "").strip()
        if not name:
            continue
        for s in (th.get("stocks") or []):
            c = str((s or {}).get("code") or "").strip()
            if c:
                out.setdefault(c, name)
    return out


def supply_map(tabs):
    """code → '외인 +82억 · 기관 +7억' — 만줬 4대 기준의 '수급' 간을 실데이터로만 채운다.
    우선순위: 홍인기 D+0 리더의 가집계 라벨 → 종가배팅 수급주도주(장 마감 뒤에도 남는 값)."""
    out = {}
    ih = tabs.get("intradayHong") or {}
    for it in (ih.get("leader") or []):
        if not isinstance(it, dict):
            continue
        c = str(it.get("code") or "").strip()
        sup = it.get("supply") or {}
        label = str(sup.get("label") or "").strip() if isinstance(sup, dict) else ""
        if c and label and label not in ("-", "—"):
            out[c] = label
    cp = tabs.get("closingPicks") or {}
    for it in ((cp.get("supplyTrack") or []) if isinstance(cp, dict) else []):
        if not isinstance(it, dict):
            continue
        c = str(it.get("code") or "").strip()
        if not c or c in out:
            continue
        f, o = num(it.get("foreignEok")), num(it.get("organEok"))
        if f is None and o is None:
            continue
        segs = []
        if f is not None:
            segs.append(f"외인 {f:+.0f}억")
        if o is not None:
            segs.append(f"기관 {o:+.0f}억")
        out[c] = " · ".join(segs)
    return out


# ────────────────────────────────────────────── ① 08:50 시초가 후보
def build_preopen(tabs, idx, now):
    nl = tabs.get("nxtLeaders") or {}
    if not isinstance(nl, dict):
        nl = {}
    today = now.strftime("%Y-%m-%d")
    # 오늘 아침 체결이 실제로 있는지 — 휴장일엔 어제 값을 오늘 후보로 내보내지 않는다
    nxt_trades = num((tabs.get("themeNxt") or {}).get("trades"))
    fresh_pre = bool(tabs.get("themeSource") == "nxt-premarket" and (nxt_trades or 0) > 0)
    if not fresh_pre:
        fresh_pre = any(str(it.get("sessionType") or "") == "PRE_MARKET"
                        for it in (nl.get("byPct") or []) if isinstance(it, dict))
    if not fresh_pre:   # 테마 카드 종목에 오늘 체결 시각이 찍혀 있으면 오늘 값이다(휴장일엔 어제 시각 그대로)
        fresh_pre = any(str(s.get("tradedAt") or s.get("overTradedAt") or "").startswith(today)
                        for th in (tabs.get("themes") or [])[:6]
                        for s in (th.get("stocks") or []) if isinstance(s, dict))
    if not fresh_pre:
        return None
    lines = []
    # 1) 전일 지수 · 간밤 선물
    bits, notes = [], []
    ib = idx_brief(idx)
    if ib:
        bits.append(ib)
        notes.append("지수 전일 마감")
    nb = night_futures_brief(tabs)
    if nb:
        bits.append(nb)
        notes.append("선물 간밤")
    if bits:
        lines.append("· " + " · ".join(bits) + (f" ({' · '.join(notes)})" if notes else ""))

    def _pctv(it):
        v = num((it or {}).get("changePct"))
        return v if v is not None else -1e9

    # 2) NXT 프리마켓 강세 (등락률 상위 → 없으면 대금 상위)
    lead = [it for it in (nl.get("byPct") or []) if isinstance(it, dict) and num(it.get("changePct")) is not None]
    lead = sorted(lead, key=_pctv, reverse=True)[:3]
    if not lead:
        lead = [it for it in (nl.get("byValue") or []) if isinstance(it, dict)][:3]
    if lead:
        segs = []
        for it in lead:
            val = it.get("valueText") or eok_from_won(it.get("value"))
            segs.append(f"{esc(it.get('name'))} {pct(it.get('changePct'))} ({esc(val)})")
        lines.append("· NXT 강세: " + " · ".join(segs))

    # 3) 시초가 공략 후보 — 오늘 아침 실제 체결로 다시 센 테마의 대장
    #  프리마켓 테마(nxt-premarket)는 오늘 NXT 체결로 다시 만든 것이라 그 자체가 오늘 값이다.
    #  직전 마감 테마(prev-day-dynamic)만 종목 tradedAt 이 오늘인지 확인한다(휴장일 오발송 방지).
    is_nxt = tabs.get("themeSource") == "nxt-premarket"
    picks = []
    for th in (tabs.get("themes") or [])[:4]:
        stocks = [s for s in (th.get("stocks") or [])
                  if isinstance(s, dict) and s.get("code")
                  and (is_nxt or str(s.get("tradedAt") or s.get("overTradedAt") or "").startswith(today))]
        if not stocks:
            continue
        top = max(stocks, key=_pctv)
        if num(top.get("changePct")) is None:
            continue
        val = top.get("valueText") or eok_from_won(top.get("value"))
        picks.append(f"{esc(th.get('name'))} — {esc(top.get('name'))} {pct(top.get('changePct'))} ({esc(val)})")
        if len(picks) >= 2:
            break
    if picks:
        lines.append("· 시초가 공략: " + " / ".join(picks))

    if not (lead or picks):   # 지수만 있고 알맹이(NXT 강세·시초가 공략)가 없으면 건너뛴다(08:58 까지 재시도)
        return None
    lines.append("· 기준: NXT 프리마켓 체결(전일 종가 대비) — 09:00 KRX 시가와 다를 수 있음")
    return f"🌅 <b>08:50 시초가 후보</b> · NXT 프리마켓\n" + "\n".join(lines) + f"\n\n관제탑 → {DASH}"


# ────────────────────────────────────────────── ② 15:00 종배 2트랙
def closing_tracks(cp):
    """[(라벨, 후보목록, 과열제외수, 전체수)] — 단기과열 high 는 추격 주의라 후보에서 뺀다."""
    out = []
    for key, label in (("themeTrack", "테마주도주"), ("supplyTrack", "수급주도주")):
        items = [it for it in (cp.get(key) or []) if isinstance(it, dict) and str(it.get("code") or "").strip()]
        hot = [it for it in items if ((it.get("overheat") or {}).get("level") == "high")]
        keep = [it for it in items if ((it.get("overheat") or {}).get("level") != "high")]
        out.append((label, keep, len(hot), len(items)))
    return out


def track_line(it):
    warn = "⚠️ " if ((it.get("overheat") or {}).get("level") == "warn") else ""
    v = num(it.get("valueEok"))
    extra = f" · {esc(it.get('themeName'))}" if it.get("themeName") else ""
    ul = " · 상한가" if it.get("upperLimit") is True else ""
    return (f"· {warn}{esc(it.get('name'))} ({esc(it.get('code'))}) {pct(it.get('changePct'))}"
            f" · {v:,.0f}억{extra}{ul}" if v is not None else
            f"· {warn}{esc(it.get('name'))} ({esc(it.get('code'))}) {pct(it.get('changePct'))}{extra}{ul}")


def build_close1500(cp, now):
    if not isinstance(cp, dict) or cp.get("ok") is False:
        return None
    tracks = closing_tracks(cp)
    if not any(total for _, _keep, _h, total in tracks):
        return None   # 후보 자체가 0 — 보낼 게 없으면 침벙
    # 후보가 있는데 전부 과열이면 '과열 제외 후 통과 없음'을 알려 준다(추격 금지 신호)
    lines = []
    hint = ""
    for label, keep, hot_n, total in tracks:
        if keep:
            lines.append(f"<b>{label}</b> (후보 {len(keep)}" + (f" · 과열 {hot_n} 제외" if hot_n else "") + ")")
            for it in keep[:3]:
                lines.append(track_line(it))
                if not hint:
                    hint = str(it.get("ruleHint") or "").strip()
        else:
            lines.append(f"<b>{label}</b> · 과열 제외 후 통과 없음" + (f" (후보 {total} · 전부 과열)" if total else ""))
    asof = str(cp.get("asOfLabel") or "").strip()
    head = f"🕒 <b>15:00 종가배팅 2트랙</b> · {now:%H:%M}" + (f"\n기준 {esc(asof)}" if asof else "")
    tail = (f"\n※ {esc(hint)}" if hint else "") + f"\n관제탑 → {DASH}"
    return head + "\n" + "\n".join(lines) + tail


# ────────────────────────────────────────────── ③ 15:25 마감 전 최종 체크
def build_close1525(cp, snap, idx, now):
    if not isinstance(cp, dict) or cp.get("ok") is False:
        return None
    cur = {}
    for label, keep, _, _ in closing_tracks(cp):
        for it in keep:
            cur[str(it.get("code"))] = it
    if not cur and not snap:
        return None
    lines = []
    prev_items = (snap or {}).get("items") if isinstance(snap, dict) else None
    if isinstance(prev_items, dict) and prev_items:
        # 대금 가속: 15:00 대비 늘어난 금액이 큰 순 (대금은 누적이라 줄지 않는다 — '이탈'은 등락률로 본다)
        accel, faded = [], []
        for code, it in cur.items():
            prev = prev_items.get(code)
            if not isinstance(prev, dict):
                continue
            v, pv = num(it.get("valueEok")), num(prev.get("v"))
            p, pp = num(it.get("changePct")), num(prev.get("p"))
            if v is not None and pv is not None:
                accel.append((v - pv, it, v))
            if p is not None and pp is not None:
                faded.append((p - pp, it, p, pp))
        accel.sort(key=lambda x: -x[0])
        faded.sort(key=lambda x: x[0])
        top = [a for a in accel if a[0] >= 30][:2]
        if top:
            segs = [f"{esc(it.get('name'))} +{d:,.0f}억 → {v:,.0f}억 ({pct(it.get('changePct'))})" for d, it, v in top]
            lines.append("· 막판 대금 가속: " + " · ".join(segs))
        else:
            lines.append("· 막판 대금 가속: 15:00 대비 뚜렷한 증가 없음")
        drop = [f for f in faded if f[0] <= -1.0][:1]
        if drop:
            d, it, p, pp = drop[0]
            lines.append(f"· 밀린 종목: {esc(it.get('name'))} {pp:+.2f}% → {p:+.2f}% ({d:+.2f}%p)")
        else:
            lines.append("· 등락 유지: 15:00 대비 1%p 안쪽" + (f" (확인 {len(faded)}종목)" if faded else ""))
    else:
        top = sorted(cur.values(), key=lambda it: -(num(it.get("valueEok")) or 0))[:2]
        lines.append("· 15:00 스냅샷 없음 — 지금 값 기준: " +
                     " · ".join(f"{esc(it.get('name'))} {pct(it.get('changePct'))}" for it in top))
    ib = idx_brief(idx)
    if ib:
        lines.append(f"· 지수: {ib}" + (f" ({mood_label(idx)})" if mood_label(idx) else ""))
    lines.append("※ 15:00 후보 2트랙 기준 · 마감 동시호가 전 마지막 체크")
    return (f"⏰ <b>15:25 종배 마감 최종 체크</b> · {now:%H:%M}\n" + "\n".join(lines)
            + f"\n관제탑 → {DASH}")


# ────────────────────────────────────────────── 📅 주요 증시 일정 + 시장 영향
def _cal_labels(now):
    today = now.strftime("%Y-%m-%d")
    nxt = now + timedelta(days=1)
    while nxt.weekday() >= 5:            # 내일이 주말이면 다음 평일
        nxt += timedelta(days=1)
    return today, nxt.strftime("%Y-%m-%d")


def _cal_day_word(iso, today, tomorrow):
    if iso == today:
        return "오늘"
    if iso == tomorrow:
        return "내일"
    return ""


def _cal_econ_events(now):
    """美 주요 지표(/api/econ-calendar · ForexFactory, KST 변환) — 오늘·내일 것만."""
    today, tomorrow = _cal_labels(now)
    try:
        d = fetch_json(ECON_URL, timeout=18)
    except Exception as e:
        print(f"[warn] 경제 일정 조회 실패: {e}", file=sys.stderr)
        return [], f"경제 일정 응답 없음({type(e).__name__})"
    if not isinstance(d, dict) or d.get("ok") is False:
        return [], "경제 일정 응답 이상"
    raw = list(d.get("items") or []) + list(d.get("upcoming") or [])
    seen, out = set(), []
    for e in raw:
        if not isinstance(e, dict):
            continue
        iso = str(e.get("dateKst") or "")
        if iso not in (today, tomorrow):
            continue
        key = (iso, str(e.get("timeKst") or ""), str(e.get("title") or ""))
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "day": _cal_day_word(iso, today, tomorrow),
            "iso": iso,
            "time": str(e.get("timeKst") or ""),
            "title": str(e.get("title") or ""),
            "impact": e.get("impact") or "",
            "rank": int(e.get("impactRank") or 0),
            "forecast": str(e.get("forecast") or ""),
            "previous": str(e.get("previous") or ""),
        })
    out.sort(key=lambda x: (x["iso"], x["time"], -x["rank"]))
    return out, None


def _cal_ipo_events(now):
    """국내 공모주 일정(ipo-latest.json) — 오늘·내일 청약 시작·마감·상장."""
    today, tomorrow = _cal_labels(now)
    try:
        with open(IPO_LOCAL, encoding="utf-8") as f:
            d = json.load(f)
    except Exception as e:
        print(f"[warn] 공모주 일정 파일 없음: {e}", file=sys.stderr)
        return []
    out = []
    for it in (d.get("items") or []):
        if not isinstance(it, dict):
            continue
        name = str(it.get("name") or "").strip()
        if not name:
            continue
        for field, label in (("subStart", "청약 시작"), ("subEnd", "청약 마감"), ("listingDate", "상장")):
            iso = str(it.get(field) or "")
            if iso in (today, tomorrow):
                out.append({"day": _cal_day_word(iso, today, tomorrow), "iso": iso, "label": label, "name": name})
    out.sort(key=lambda x: (x["iso"], x["label"], x["name"]))
    return out


def _cal_news_hints(now):
    """구글 뉴스 RSS — '오늘·내일 일정'으로 읽히는 당일 헤드라인만(날짜를 지어내지 않는다)."""
    picked = []
    for q in CAL_NEWS_QUERIES:
        try:
            xml_text = fetch_text(GOOGLE_NEWS % urllib.parse.quote(q), timeout=12)
            root = ET.fromstring(xml_text)
        except Exception:
            continue
        for item in root.iter("item"):
            title = (item.findtext("title") or "").strip()
            pub = (item.findtext("pubDate") or "").strip()
            if not title:
                continue
            try:
                dt = parsedate_to_datetime(pub).astimezone(KST)
            except Exception:
                continue
            if (now - dt).total_seconds() > 30 * 3600:
                continue
            low = title.lower()
            if not any(k.lower() in low for k in CAL_HINT_WORDS):
                continue
            picked.append({"title": title, "at": dt.strftime("%H:%M")})
            break
    seen, out = set(), []
    for p in picked:
        if p["title"] in seen:
            continue
        seen.add(p["title"])
        out.append(p)
    return out[:3]


def _cal_impact_lines(econs, ipos, hints):
    """모은 일정 → 시장 영향 코멘트(문구는 CAL_IMPACT 표에만 따른다)."""
    blob = " ".join([e["title"] for e in econs] + [h["title"] for h in hints] + [i["name"] for i in ipos]).lower()
    lines = []
    for keys, line in CAL_IMPACT:
        if any(k.lower() in blob for k in keys):
            if line not in lines:
                lines.append(line)
        if len(lines) >= 2:
            break
    if not lines:
        lines.append("오늘·내일 대형 일정이 잡히지 않았습니다 — 재료 공백이면 반도체·지수 하방 압력 주의")
    return lines


def build_market_calendar(now):
    """📅 주요 증시 일정 + 시장 영향 — 08:50·19:30 정시 요약에 붙는 블록.

    소스: ① /api/econ-calendar(美 주요 지표, KST) ② ipo-latest.json(국내 공모주) ③ 구글 뉴스 RSS 헤드라인.
    값이 없으면 그 줄을 빼고, 셋 다 없으면 '일정 없음'을 분명히 적는다(추정 일정 금지).
    """
    econs, econ_err = _cal_econ_events(now)
    ipos = _cal_ipo_events(now)
    hints = _cal_news_hints(now)
    high = [e for e in econs if e["rank"] >= 2][:3]
    lines = []
    for e in high:
        bits = [e["day"], e["time"], e["title"]]
        extra = []
        if e["forecast"]:
            extra.append("예상 " + e["forecast"])
        if e["previous"]:
            extra.append("이전 " + e["previous"])
        txt = f"· {' '.join(x for x in bits if x)}"
        if extra:
            txt += f" ({' · '.join(extra)})"
        if e["rank"] >= 3:
            txt += " [高]"
        lines.append(txt)
    if ipos:
        segs = [f"{i['name']} {i['label']}({i['day']})" for i in ipos[:5]]
        lines.append("· 국내 공모주: " + " · ".join(segs))
    for h in hints:
        lines.append(f"· 뉴스: {h['title'][:60]} ({h['at']})")
    if not lines:
        if econ_err:
            lines.append(f"· 일정 소스 응답 없음({econ_err}) — 일정 없음으로 단정하지 않습니다")
        else:
            lines.append("· 오늘·내일 잡힌 주요 지표·공모주 일정이 없습니다")
    impacts = _cal_impact_lines(high or econs, ipos, hints)
    head = f"📅 <b>주요 증시 일정 + 시장 영향</b> · {now:%m/%d} {now:%H:%M}"
    tail = " · ".join("⚠️ " + esc(x) for x in impacts)
    src = "출처: ForexFactory 캘린더(KST) · 공모주 일정 · 구글 뉴스"
    return head + "\n" + "\n".join(lines) + "\n" + tail + "\n" + f"<span style=\"color:#94a3b8;font-size:11px\">{src}</span>"


# ────────────────────────────────────────────── ④ 19:30 애프터장 · 만쥬 관점
def build_after1930(tabs, idx, now):
    am = tabs.get("aftermarket") or {}
    if not isinstance(am, dict):
        return None
    today = now.strftime("%Y-%m-%d")
    tmap, smap = theme_names(tabs), supply_map(tabs)

    def _fresh(it):
        """오늘 체결된 시간외 값만 — 휴장일엔 어제 시간외 값을 오늘로 내보내지 않는다."""
        stamp = str(it.get("overTradedAt") or "")
        return (not stamp) or stamp.startswith(today)

    def _over_pct(it):
        v = num(it.get("overPct"))
        if v is None:
            v = num(it.get("changePct"))
        return v if v is not None else -1e9

    byval = [it for it in (am.get("byValue") or []) if isinstance(it, dict) and _fresh(it)]
    big = [it for it in byval if (num(it.get("overValue")) or 0) >= MJ_VALUE_EOK * 1e8][:3]
    bypct = sorted([it for it in (am.get("byPctTop") or []) if isinstance(it, dict) and _fresh(it)],
                   key=_over_pct, reverse=True)[:2]
    if not big and not bypct:
        return None

    lines = []
    sess = str(am.get("sessionLabel") or "").strip()
    basis = str(am.get("basisLabel") or "").strip()
    if sess:
        lines.append(f"· {esc(sess)}" + (f" (기준 {esc(basis)})" if basis else ""))
    if big:
        segs = []
        for it in big:
            segs.append(f"{esc(it.get('name'))} {pct(_over_pct(it) if _over_pct(it) > -1e8 else None)}"
                        f" · {eok_from_won(it.get('overValue'))}"
                        + (f" · {esc(tmap[it['code']])}" if str(it.get("code")) in tmap else ""))
        lines.append("· 대금 300억↑: " + " / ".join(segs))
    if bypct:
        segs = [f"{esc(it.get('name'))} {pct(_over_pct(it) if _over_pct(it) > -1e8 else None)} ({eok_from_won(it.get('overValue'))})"
                for it in bypct]
        lines.append("· 애프터 급등: " + " · ".join(segs))

    # 만쥬 4대 기준을 있는 데이터로만 채점한다(없는 항목은 '—')
    mood = mood_label(idx)
    mood_val = num(((idx or {}).get("KOSPI") or {}).get("changePct")) if isinstance(idx, dict) else None
    themes_hit = [tmap[str(it.get("code"))] for it in big if str(it.get("code")) in tmap]
    sup_hit = [f"{it.get('name')} {smap[str(it['code'])]}" for it in big if str(it.get("code")) in smap]
    mj = [f"① 대금 300억↑ {len(big)}종목"]
    mj.append("② 이슈 " + (", ".join(dict.fromkeys(themes_hit)) if themes_hit else "—"))
    mj.append("③ 수급 " + (sup_hit[0] if sup_hit else "—"))
    mj.append("④ 분위기 " + ((mood + (f" (코스피 {mood_val:+.2f}%)" if mood_val is not None else "")) if mood else "—"))
    lines.append("· 만쥬 4대 기준: " + " / ".join(mj))

    # 만쥬 결(대금 300억↑ + 이슈 테마)을 우선 — 그 안에서 가장 강한 놈을 고른다
    pool = [it for it in big if str(it.get("code") or "") in tmap] or big
    pick = max(pool, key=_over_pct) if pool else (bypct[0] if bypct else None)
    if pick:
        c = str(pick.get("code") or "")
        proof = [eok_from_won(pick.get("overValue"))]
        if c in tmap:
            proof.append(tmap[c])
        if c in smap:
            proof.append(smap[c])
        lines.append(f"· 압축 후보: <b>{esc(pick.get('name'))}</b> ({esc(c)}) {pct(_over_pct(pick) if _over_pct(pick) > -1e8 else None)}"
                     f" · " + " · ".join(esc(x) for x in proof) + (" · 상한가" if pick.get("upperLimit") is True else ""))
    lines.append("· 기준: NXT 애프터마켓 체결(20:00 종료) · 만쥬 4대 기준은 개인 방 전용")
    return (f"🌙 <b>19:30 애프터장 · 만쥬 종베 관점</b> · {now:%H:%M}\n" + "\n".join(lines)
            + f"\n\n관제탑 → {DASH}")


# ────────────────────────────────────────────── ⑤ ★ 관심종목 장중 타점
def load_watchlist():
    """(items, error) — 관제탑 ★ 관심종목과 같은 Supabase 행(code='stock_0623')."""
    url = f"{SB_URL}/rest/v1/{SB_TABLE}?code=eq.{WATCH_CODE}&select=code,data"
    try:
        rows = fetch_json(url, timeout=12, headers=sb_headers())
    except Exception as e:
        return None, f"{type(e).__name__}: {e}"[:160]
    data = rows[0].get("data") if isinstance(rows, list) and rows else None
    raw = data.get("items") if isinstance(data, dict) else None
    if not isinstance(raw, dict):
        return [], None
    out = []
    for it in raw.values():
        if not isinstance(it, dict) or it.get("del"):
            continue
        code = str(it.get("code") or "").strip()
        if not (len(code) == 6 and code.isdigit()):
            continue
        out.append({"code": code, "name": str(it.get("name") or "").strip() or code})
    return out, None


def watch_quotes(codes):
    """{code: quote} — /api/stock-live 한 번으로 관심종목 현재가·고가·저가·대금·지수를 같이 받는다."""
    if not codes:
        return {}, None, None
    try:
        d = fetch_json(f"{STOCK_LIVE_URL}?light=1&codes=" + ",".join(codes[:30]), timeout=25)
    except Exception as e:
        return {}, None, f"{type(e).__name__}: {e}"[:160]
    q = {}
    for s in (d.get("stocks") or []):
        if isinstance(s, dict) and s.get("code"):
            q[str(s["code"])] = s
    idx = {}
    for it in (d.get("indices") or []):
        if isinstance(it, dict) and it.get("key") in ("KOSPI", "KOSDAQ"):
            idx[it["key"]] = it
    return q, (idx or None), None


def watch_zone(code):
    """1분봉 F존·K존(관제탑 모달과 같은 lib/fkzone 계산) — 실패하면 None."""
    try:
        d = fetch_json(f"{STOCK_LIVE_URL}?mode=minute&code={code}", timeout=20)
    except Exception as e:
        print(f"[warn] {code} 1분봉 조회 실패: {e}", file=sys.stderr)
        return None
    fk = d.get("fk") if isinstance(d, dict) else None
    return fk if isinstance(fk, dict) else None


def detect_watchlist(items, state, now):
    """관심종목 급등(+5%↑)·급락(-3%↓)·F존/K존 진입을 당일 조건별 첫 1회만 잡는다."""
    codes = [it["code"] for it in items]
    quotes, idx, err = watch_quotes(codes)
    if err:
        return [], None, err
    seen = state.get("wl") if isinstance(state.get("wl"), dict) else {}
    state["wl"] = seen
    out = []
    minute_budget = WL_MAX_MINUTE
    for it in items:
        code, name = it["code"], it["name"]
        q = quotes.get(code) or {}
        p = num(q.get("changePct"))
        if p is None:
            continue
        rec = seen.get(code) if isinstance(seen.get(code), dict) else {}
        base = {
            "code": code, "name": str(q.get("name") or name), "price": q.get("price"),
            "pct": p, "valueText": q.get("valueText"),
        }
        if p >= WL_UP_PCT and not rec.get("up"):
            out.append(dict(base, type="up"))
        elif p <= WL_DOWN_PCT and not rec.get("down"):
            out.append(dict(base, type="down"))
        # F존·K존: 당일 고가 대비 -8% 이상 눌린 적이 없으면 존 진입이 산수상 불가능 → 1분봉을 아낀다
        hi, lo = num(q.get("high")), num(q.get("low"))
        if hi and lo and lo <= hi * WL_ZONE_PULLBACK and minute_budget > 0:
            minute_budget -= 1
            fk = watch_zone(code)
            phase = (fk or {}).get("phase")
            if phase in PHASES and rec.get("phase") != phase:
                out.append(dict(base, type="zone", phase=phase, fk=fk,
                                stateLabel=(fk or {}).get("stateLabel") or PHASES.get(phase, phase)))
    return out, idx, None


def msg_watchlist(events, now):
    head = f"⭐ <b>관심종목 알람</b> · {now:%H:%M}"
    groups = (("up", "🔺 급등 +5%↑"), ("down", "🔻 급락 -3%↓"), ("zone", "⚡ F존·K존"))
    blocks = []
    for kind, label in groups:
        evs = [e for e in events if e["type"] == kind]
        if not evs:
            continue
        lines = [f"<b>{label}</b>"]
        for e in evs:
            base = (f"· {esc(e['name'])} ({esc(e['code'])}) {pct(e['pct'])} · {won(e['price'])}"
                    + (f" · 대금 {esc(e['valueText'])}" if e.get("valueText") else ""))
            if kind == "zone":
                fk = e.get("fk") or {}
                if e.get("phase") == "k":
                    k = fk.get("k") or {}
                    lines.append(base + f"\n  {esc(e.get('stateLabel'))} — B1 {won(k.get('b1'))} / B3 {won(k.get('b3'))}"
                                       + (f" · 새 고점 {won(k.get('h1'))}" if k.get("h1") is not None else ""))
                else:
                    lines.append(base + f"\n  {esc(e.get('stateLabel'))} — 당일 고가 {won(fk.get('h0'))}"
                                       + (f"({esc(fk.get('h0At'))})" if fk.get("h0At") else "")
                                       + f" · B1 {won(fk.get('b1'))} / B3 {won(fk.get('b3'))}"
                                       + (f" · 반등가 {won(fk.get('reboundPrice'))}" if fk.get("reboundPrice") is not None else ""))
            else:
                lines.append(base)
        blocks.append("\n".join(lines))
    if not blocks:
        return None
    return head + "\n\n" + "\n\n".join(blocks) + f"\n\n관제탑 → {DASH}"


# ────────────────────────────────────────────── ⑥⑦⑧⑨ 실시간 알람 4종 (2026-12-03)
def _hhmm_min(s):
    try:
        h, m = str(s).split(":")[:2]
        return int(h) * 60 + int(m)
    except (TypeError, ValueError):
        return None


def _age_min(stamp, now):
    """'HH:MM' 기록이 몇 분 전인지 — 같은 날 기록만 인정(깨지거나 앞서면 None)."""
    m = _hhmm_min(stamp)
    if m is None:
        return None
    d = hhmm(now) - m
    return d if 0 <= d <= 12 * 60 else None


def theme_pct(t):
    """테마 표시 등락률 — 관제탑 화면과 같은 '구성 상위5 평균'(top5Avg), 없으면 순위 기준."""
    p = num((t or {}).get("top5Avg"))
    if p is None:
        p = num((t or {}).get("basisPct"))
    return p


def theme_hero(t):
    """(종목, 대금억) — 테마 안 '대장' 역할이면서 거래대금 300억↑ 인 가장 큰 종목. 없으면 (None, 0.0)."""
    best, best_eok = None, 0.0
    for s in ((t or {}).get("stocks") or []):
        if not isinstance(s, dict):
            continue
        if "대장" not in str(s.get("role") or ""):
            continue
        v = num(s.get("valueTotal"))
        if v is None:
            v = num(s.get("value"))
        if v is None:
            continue
        eok = v / 1e8
        if eok >= THEME_LEADER_EOK and eok > best_eok:
            best, best_eok = s, eok
    return best, best_eok


def sorted_themes(tabs):
    """관제탑 rank 순 테마 목록(이름이 있는 것만)."""
    themes = [t for t in ((tabs or {}).get("themes") or [])
              if isinstance(t, dict) and str(t.get("name") or "").strip()]
    themes.sort(key=lambda t: num(t.get("rank")) or 99)
    return themes


def detect_theme_surge(tabs, state, now):
    """⑥ 실시간 테마 Top3 에 새로 올라온 테마 중, 300억↑ 대장주가 동반된 것만.

    '새로'는 직전 회차의 Top3 기록과 비교해 정한다(기록이 없거나 30분 넘게 비면 기준만 잡고 보내지 않는다).
    같은 테마는 당일 1회만 — '당일 동일 테마 중복 발송 차단'.
    """
    st = state.get("th") if isinstance(state.get("th"), dict) else {}
    state["th"] = st
    prev = st.get("prev") if isinstance(st.get("prev"), dict) else {}
    sent = [str(x) for x in (st.get("sent") or [])] if isinstance(st.get("sent"), list) else []
    themes = sorted_themes(tabs)
    top = themes[:THEME_TOP3]
    prev_names = [str(x) for x in (prev.get("top") or [])] if isinstance(prev.get("top"), list) else []
    age = _age_min(prev.get("at"), now)
    fresh = age is not None and age <= THEME_PREV_FRESH_MIN
    out = []
    for i, t in enumerate(top):
        name = str(t.get("name")).strip()
        if name in sent:
            continue
        p = theme_pct(t)
        if p is None or p < THEME_MIN_PCT:
            continue
        hero, hero_eok = theme_hero(t)
        if not hero or not fresh or name in prev_names:
            continue
        out.append({
            "name": name, "rank": i + 1, "pct": p,
            "hero": str(hero.get("name") or ""), "heroCode": str(hero.get("code") or ""),
            "heroPct": hero.get("changePct"), "heroEok": hero_eok,
            "heroRole": str(hero.get("role") or ""), "prevTop": prev_names,
        })
    st["prev"] = {"at": now.strftime("%H:%M"),
                  "top": [str(t.get("name")).strip() for t in top]}
    return out


def msg_theme_surge(events, now):
    head = f"🔥 <b>장중 급등 테마</b> · {now:%H:%M}"
    prev_once = [list(e.get("prevTop") or []) for e in events]
    shared = prev_once[0] if prev_once and all(p == prev_once[0] for p in prev_once) else None
    if shared:
        head += "\n직전 Top3: " + " · ".join(esc(x) for x in shared)
    blocks = []
    for e, pv in zip(events, prev_once):
        line = [f"<b>{esc(e['name'])}</b> — 테마 Top {e['rank']} 새 진입 · 등락 {pct(e['pct'])}"]
        line.append(f"· 대장 {esc(e['hero'])} ({esc(e['heroCode'])}) {pct(e['heroPct'])}"
                    f" · 거래대금 {e['heroEok']:,.0f}억" + (f" · {esc(e['heroRole'])}" if e.get("heroRole") else ""))
        if pv and not shared:
            line.append("· 직전 Top3: " + " · ".join(esc(x) for x in pv))
        blocks.append("\n".join(line))
    tail = ("\n\n※ 테마 등락 = 구성 상위5 평균 · 대장주 = 대장 역할 & 통합 거래대금 300억↑"
            f"\n관제탑 → {DASH}")
    return head + "\n\n" + "\n\n".join(blocks) + tail


SUP_METRICS = (
    ("spot_foreign", "현물 외인(코스피+코스닥)", (("kospi", "foreign"), ("kosdaq", "foreign"))),
    ("spot_organ", "현물 기관(코스피+코스닥)", (("kospi", "organ"), ("kosdaq", "organ"))),
    ("fut_foreign", "선물 외인", (("fut", "foreign"),)),
    ("fut_organ", "선물 기관", (("fut", "organ"),)),
)
SUP_LABEL = {k: label for k, label, _parts in SUP_METRICS}


def market_flow(tabs):
    """외인·기관 현물/선물(억원) — 관제탑 응답(closingPicks.chimchakhae.marketFlow)을 먼저 쓰고,
    없을 때만 네이버 투자자별 trend 를 직접 조회한다(관제탑이 같은 값을 60초 캐시로 본다)."""
    chim = (tabs or {}).get("closingPicks") or {}
    flow = (chim.get("chimchakhae") or {}).get("marketFlow") if isinstance(chim, dict) else None
    if isinstance(flow, dict) and flow.get("ok"):
        return flow, None
    out = {"ok": True, "kospi": {}, "kosdaq": {}, "fut": {}}
    errs = []
    for key, market in (("kospi", "KOSPI"), ("kosdaq", "KOSDAQ"), ("fut", "FUT")):
        try:
            d = fetch_json(f"https://m.stock.naver.com/api/index/{market}/trend", timeout=10,
                           headers={"Accept": "*/*", "User-Agent": "Mozilla/5.0"})
        except Exception as e:
            errs.append(f"{market}: {type(e).__name__}")
            continue
        if isinstance(d, dict):
            out[key] = {"foreign": num(d.get("foreignValue")), "organ": num(d.get("institutionalValue"))}
    if not any(isinstance(v, dict) and num(v.get("foreign")) is not None for v in out.values()):
        out["ok"] = False
        return out, (", ".join(errs) or "네이버 수급 값 없음")
    return out, None


def supply_values(flow):
    """{지표키: 억원} — 한쪽이라도 없으면 그 지표는 넣지 않는다(0 으로 만들지 않음)."""
    out = {}
    for key, _label, parts in SUP_METRICS:
        vals = []
        for blk, field in parts:
            v = num(((flow.get(blk) or {}) if isinstance(flow, dict) else {}).get(field))
            if v is None:
                vals = []
                break
            vals.append(v)
        if vals:
            out[key] = sum(vals)
    return out


def detect_supply_move(tabs, state, now):
    """⑦ 외인·기관 현물/선물이 직전 기록 대비 ±1,500억 이상 움직였거나 주도 섹터가 바뀌었을 때.

    수급은 누적값이므로 '지금 값 − 직전 기록 값'이 그 사이 구간의 움직임이다.
    같은 지표·방향은 30분 쿨다운(구간별 중복 차단).
    """
    st = state.get("sup") if isinstance(state.get("sup"), dict) else {}
    state["sup"] = st
    flow, flow_err = market_flow(tabs)
    if not flow.get("ok"):
        return [], f"수급 미수신({flow_err or 'marketFlow 없음'})"
    cur = supply_values(flow)
    if not cur:
        return [], "수급 값 없음"
    base = st.get("base") if isinstance(st.get("base"), dict) else {}
    base_v = base.get("v") if isinstance(base.get("v"), dict) else {}
    base_at = base.get("at")
    age = _age_min(base_at, now)
    fresh = age is not None and age <= SUP_BASE_FRESH_MIN
    sent = st.get("sent") if isinstance(st.get("sent"), list) else []
    st["sent"] = sent

    def _recent(key, sign):
        for rec in sent:
            if not isinstance(rec, dict) or rec.get("k") != key or rec.get("s") != sign:
                continue
            a = _age_min(rec.get("at"), now)
            if a is not None and a < SUP_COOLDOWN_MIN:
                return True
        return False

    out = []
    if fresh:
        for key, label in SUP_LABEL.items():
            nv, was = cur.get(key), num(base_v.get(key))
            if nv is None or was is None:
                continue
            delta = nv - was
            if abs(delta) < SUP_JUMP_EOK:
                continue
            sign = "+" if delta > 0 else "-"
            if _recent(key, sign):
                continue
            if was <= 0 < nv:
                sign_label = "매수 전환"
            elif was >= 0 > nv:
                sign_label = "매도 전환"
            else:
                sign_label = "순매수 확대" if delta > 0 else "순매도 확대"
            out.append({"type": "flow", "key": key, "sign": sign, "label": label,
                        "now": nv, "base": was, "delta": delta, "baseAt": base_at,
                        "signLabel": sign_label})

    themes = sorted_themes(tabs)
    top1 = str(themes[0].get("name")).strip() if themes else ""
    base_top = str(base.get("top") or "").strip()
    if fresh and top1 and base_top and top1 != base_top:
        p = theme_pct(themes[0])
        if p is not None and p >= SUP_SECTOR_MIN_PCT and not _recent("sector:" + top1, "+"):
            hero, hero_eok = theme_hero(themes[0])
            out.append({"type": "sector", "key": "sector:" + top1, "sign": "+",
                        "from": base_top, "to": top1, "pct": p,
                        "hero": str((hero or {}).get("name") or ""), "heroEok": hero_eok})

    st["base"] = {"at": now.strftime("%H:%M"),
                  "v": {k: round(v, 1) for k, v in cur.items()}, "top": top1}
    return out, None


def msg_supply_move(events, now):
    head = f"⚡ <b>장중 수급 급변</b> · {now:%H:%M}"
    lines = []
    for e in events:
        if e["type"] == "flow":
            lines.append(f"· <b>{esc(e['label'])} {e['now']:+,.0f}억</b> — 직전 {esc(e['baseAt'])} "
                         f"{e['base']:+,.0f}억 → {e['delta']:+,.0f}억 ({esc(e['signLabel'])})")
        else:
            lines.append(f"· 주도 섹터 이동: {esc(e['from'])} → <b>{esc(e['to'])}</b> "
                         f"(등락 {pct(e['pct'])}" + (f" · {esc(e['hero'])} {e['heroEok']:,.0f}억" if e.get("hero") else "") + ")")
    tail = ("\n\n※ 네이버 투자자별 수급(억원, 누적) · 직전 5분 기록과 비교 · 기준 ±1,500억"
            f"\n관제탑 → {DASH}")
    return head + "\n" + "\n".join(lines) + tail


GOOGLE_NEWS = "https://news.google.com/rss/search?q=%s&hl=ko&gl=KR&ceid=KR:ko"
# 종목 기사 중 '재료' 성격을 가리키는 말 — 같은 종목 기사가 여러 개면 이 말이 있는 것을 먼저 고른다
NEWS_MATERIAL = ("수주", "계약", "공급", "실적", "급등", "상한가", "인수", "합병", "투자",
                 "승인", "특허", "출시", "공시", "유상증자", "자사주", "배당", "수혜", "선정", "진출")


def fetch_text(url, timeout=15):
    req = urllib.request.Request(url, headers={
        "Accept": "application/rss+xml,application/xml,text/xml,*/*",
        "User-Agent": "Mozilla/5.0 (compatible; PersonalAlerts/1.0)",
        "Accept-Encoding": "identity",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(500_000)
    return raw.decode("utf-8", "replace")


def news_after(name, after_dt):
    """⑧ 구글 뉴스 RSS 에서 '이 시각 이후' + 제목에 그 종목명이 있는 기사 1건(가장 최근).
    종목명이 제목에 없으면 버린다 — 다른 종목 기사를 붙이지 않기 위해서다."""
    url = GOOGLE_NEWS % urllib.parse.quote('"%s"' % name)
    try:
        xml_text = fetch_text(url, timeout=12)
    except Exception as e:
        print(f"[warn] 뉴스 조회 실패({name}): {e}", file=sys.stderr)
        return None
    try:
        root = ET.fromstring(xml_text)
    except Exception as e:
        print(f"[warn] 뉴스 파싱 실패({name}): {e}", file=sys.stderr)
        return None
    found = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        pub = (item.findtext("pubDate") or "").strip()
        if not title or name not in title:
            continue
        try:
            dt = parsedate_to_datetime(pub)
        except (TypeError, ValueError):
            continue
        if dt is None:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        dt = dt.astimezone(KST)
        if dt < after_dt:
            continue
        found.append({"title": title, "at": dt.strftime("%H:%M"),
                      "url": (item.findtext("link") or "").strip(),
                      "dt": dt.isoformat()})
    if not found:
        return None
    # 재료 말이 있는 기사 우선, 그 다음 최신
    found.sort(key=lambda h: (any(k in h["title"] for k in NEWS_MATERIAL), h["dt"]), reverse=True)
    best = found[0]
    return {"title": best["title"], "at": best["at"], "url": best["url"]}


_DART_CACHE = {"done": False, "items": [], "error": None}


DART_ROUTINE = ("소유상황보고서", "소유주식변동", "분기보고서", "반기보고서", "사업보고서",
                "감사보고서", "기업설명회", "IR개최", "증권발행실적")


def dart_items_today(now):
    """오늘 공시(/api/dart-live) — 한 회차에 한 번만 조회한다. 실패는 알람을 막지 않는다.

    '일반 공시' 중 소유상황보고서 같은 정형 보고는 종목 재료가 아니므로 뺀다(위험·주목 공시는 남긴다).
    """
    if _DART_CACHE["done"]:
        return _DART_CACHE["items"], _DART_CACHE["error"]
    _DART_CACHE["done"] = True
    today = now.strftime("%Y-%m-%d")
    try:
        d = fetch_json(DART_URL, timeout=20)
        items = d.get("items") if isinstance(d, dict) else None
        if not isinstance(items, list):
            raise ValueError("items 목록 없음(응답 형태 변경 의심)")
        keep = []
        for r in items:
            if not isinstance(r, dict) or not str(r.get("stockCode") or "").strip():
                continue
            if str(r.get("rceptDate") or "").replace(".", "-")[:10] != today:
                continue
            nm = str(r.get("reportNm") or "")
            if str(r.get("kind") or "") == "info" and any(k in nm for k in DART_ROUTINE):
                continue
            keep.append(r)
        _DART_CACHE["items"] = keep
    except Exception as e:
        _DART_CACHE["error"] = f"{type(e).__name__}: {e}"[:120]
        _DART_CACHE["items"] = []
    return _DART_CACHE["items"], _DART_CACHE["error"]


def nxt_watch_candidates(tabs, now):
    """⑧ 애프터장(NXT·시간외) 후보 — 등락률 +3%↑ & 대금 50억↑, 대금 큰 순."""
    today = now.strftime("%Y-%m-%d")
    pool = {}

    def _put(code, name, pct_v, value_v, traded):
        code = str(code or "").strip()
        nm = str(name or "").strip()
        if not code or not nm:
            return
        if any(x in nm for x in ("ETF", "ETN", "레버리지", "인버스")):
            return
        p, v = num(pct_v), num(value_v)
        if p is None or v is None:
            return
        if traded and not str(traded).startswith(today):
            return   # 휴장일 전일 체결값으로 오늘 알람을 만들지 않는다
        eok = v / 1e8
        cur = pool.get(code)
        if cur is None or eok > cur["eok"]:
            pool[code] = {"code": code, "name": nm, "pct": p, "eok": eok}

    am = tabs.get("aftermarket") or {}
    if isinstance(am, dict):
        for it in (am.get("byPctTop") or []) + (am.get("byValue") or []):
            if isinstance(it, dict):
                _put(it.get("code"), it.get("name"),
                     it.get("overPct") if num(it.get("overPct")) is not None else it.get("changePct"),
                     it.get("overValue"), it.get("overTradedAt"))
    nl = tabs.get("nxtLeaders") or {}
    if isinstance(nl, dict):
        for it in (nl.get("byPct") or []) + (nl.get("byValue") or []):
            if isinstance(it, dict):
                _put(it.get("code"), it.get("name"), it.get("changePct"), it.get("value"), it.get("tradedAt"))
    rows = [r for r in pool.values()
            if r["pct"] >= NXT_ALERT_MIN_PCT and r["eok"] >= NXT_ALERT_MIN_EOK]
    rows.sort(key=lambda r: -r["eok"])
    return rows


def detect_nxt_news(tabs, state, now):
    """⑧ 애프터장 상승 + 대금 급증 종목 중 15:30 이후 뉴스나 오늘 공시가 붙은 것만.

    뉴스 조회는 회차당 NXT_NEWS_MAX 종목까지, 같은 종목은 30분 간격으로만 다시 본다(회차 시간 보호).
    """
    st = state.get("nxt") if isinstance(state.get("nxt"), dict) else {}
    state["nxt"] = st
    sent = [str(x) for x in (st.get("sent") or [])] if isinstance(st.get("sent"), list) else []
    chk = st.get("chk") if isinstance(st.get("chk"), dict) else {}
    st["sent"], st["chk"] = sent, chk
    rows = nxt_watch_candidates(tabs, now)
    if not rows:
        return [], None
    budget = NXT_ALERT_MAX_DAY - len(sent)
    if budget <= 0:
        return [], f"하루 상한 {NXT_ALERT_MAX_DAY}종목 도달"
    after_dt = now.replace(hour=NXT_NEWS_AFTER // 60, minute=NXT_NEWS_AFTER % 60,
                           second=0, microsecond=0)
    dart_rows, dart_err = dart_items_today(now)
    dart_by_code = {}
    for r in dart_rows:
        c = str(r.get("stockCode") or "").strip()
        if c and c not in dart_by_code:
            dart_by_code[c] = r
    out = []
    lookups = 0
    for r in rows:
        code = r["code"]
        if code in sent:
            continue
        age = _age_min(chk.get(code), now)
        if age is not None and age < NXT_CHK_HOLD_MIN:
            continue
        news = None
        if lookups < NXT_NEWS_MAX:
            lookups += 1
            news = news_after(r["name"], after_dt)
            chk[code] = now.strftime("%H:%M")
        dart = dart_by_code.get(code)
        if not news and not dart:
            continue
        out.append(dict(r, news=news,
                        dart=(str(dart.get("reportNm") or "") if dart else None),
                        dartAt=(str(dart.get("kindLabel") or "공시") if dart else None),
                        dartUrl=(dart.get("url") if dart else None)))
        if len(out) >= min(3, budget):
            break
    st["chk"] = {k: v for k, v in chk.items() if _age_min(v, now) is not None}
    return out, dart_err


def msg_nxt_news(events, now):
    head = f"🌙 <b>애프터장 수급+뉴스</b> · {now:%H:%M}"
    blocks = []
    for e in events:
        line = [f"<b>{esc(e['name'])}</b> ({esc(e['code'])}) {pct(e['pct'])} · NXT {e['eok']:,.0f}억"]
        if e.get("news"):
            n = e["news"]
            line.append(f"  📰 {esc(n.get('at'))} {esc(n.get('title'))}")
        if e.get("dart"):
            line.append(f"  📄 {esc(e.get('dartAt') or '공시')} — {esc(e['dart'])}")
        blocks.append("\n".join(line))
    tail = ("\n\n※ 15:30 이후 실제 뉴스(구글 뉴스) 또는 오늘 공시가 붙은 종목만 — 단순 호가 급등은 뺐습니다."
            f"\n관제탑 → {DASH}")
    return head + "\n\n" + "\n\n".join(blocks) + tail


def build_idx_late(tabs, idx, now):
    """⑨ 장 막판 지수주 점검 — (문구, 실패사유). 과대낙폭과 당일 저점 대비 반등 탄력 1등."""
    codes = [c for c, _n in IDX_LATE_STOCKS]
    quotes, idx2, q_err = watch_quotes(codes)
    if q_err:
        return None, q_err
    idx = idx or idx2
    kpct = num(((idx or {}).get("KOSPI") or {}).get("changePct")) if isinstance(idx, dict) else None
    rows = []
    for code, label in IDX_LATE_STOCKS:
        q = quotes.get(code) or {}
        p = num(q.get("changePct"))
        if p is None:
            continue
        low, high, price = num(q.get("low")), num(q.get("high")), num(q.get("price"))
        rb = ((price - low) / low * 100) if (price is not None and low) else None
        rows.append({"code": code, "name": str(q.get("name") or label), "pct": p,
                     "price": price, "low": low, "high": high, "rb": rb,
                     "gap": (p - kpct) if kpct is not None else None})
    if not rows:
        return None, "지수주 시세 없음"
    drops = sorted([r for r in rows if r["pct"] <= IDX_DROP_MIN
                    and r["gap"] is not None and r["gap"] <= -IDX_DROP_GAP],
                   key=lambda r: r["gap"])
    rebound = [r for r in rows if r["rb"] is not None]
    best = max(rebound, key=lambda r: r["rb"]) if rebound else None
    lines = []
    ib = idx_brief(idx)
    if ib:
        lines.append(f"· 지수: {ib}" + (f" ({mood_label(idx)})" if mood_label(idx) else ""))
    nb = night_futures_brief(tabs)
    if nb:
        lines.append(f"· {nb} (야간/선물 흐름)")
    if drops:
        segs = [f"{esc(r['name'])} {pct(r['pct'])} (지수 대비 {r['gap']:+.2f}%p)" for r in drops[:3]]
        lines.append("· 과대낙폭: " + " · ".join(segs))
    else:
        lines.append(f"· 과대낙폭: 없음 (지수 대비 -{IDX_DROP_GAP}%p 이상 밀린 지수주 없음)")
    if best:
        extra = f" · 고가 대비 {(best['price'] / best['high'] - 1) * 100:+.2f}%" if best.get("high") else ""
        rel = f" · 지수 대비 {best['gap']:+.2f}%p" if best.get("gap") is not None else ""
        lines.append(f"· 반등 탄력 1등: <b>{esc(best['name'])}</b> {pct(best['pct'])}"
                     f" · 당일 저점 대비 +{best['rb']:.2f}%{rel}{extra}")
    lines.append(f"· 확인 {len(rows)}종목 · 기준 {now:%H:%M} 실측 — 지수와 어긋난 지수주/막판 반등 탄력")
    return (f"🎯 <b>장 막판 지수주 체크</b> · {now:%H:%M}"
            + "\n" + "\n".join(lines) + f"\n\n관제탑 → {DASH}"), None


# ────────────────────────────────────────────── 장애 경고(1안)
def msg_health(entries, now):
    """entries: [(소스키, 연속 실패 횟수, 사유)] — 한 통으로 묶어 보낸다."""
    first = entries[0]
    head = (f"⚠️ <b>[개인 알람 장애]</b> 관제탑 API 응답 오류 — "
            f"{esc(SRC_LABEL.get(first[0], first[0]))} {first[1]}회 연속 실패 · {now:%H:%M}")
    lines = [f"· <b>{esc(SRC_LABEL.get(k, k))}</b> {n}회 연속 실패 — {esc(reason)}"
             for k, n, reason in entries]
    tail = ("\n\n이 장애는 5분마다 반복해 보내지 않고 오늘 1회만 알립니다."
            " 정상 응답으로 돌아오면 한 줄로 알려 드립니다."
            f"\n관제탑 → {DASH}")
    return head + "\n" + "\n".join(lines) + tail


def msg_health_recover(keys, now):
    names = " · ".join(esc(SRC_LABEL.get(k, k)) for k in keys)
    return (f"✅ <b>[개인 알람 회복]</b> {names} 정상 응답 ({now:%H:%M}) — 장애 경고 해제\n"
            f"F존·햄버거·돌발악재 감시를 계속합니다.\n관제탑 → {DASH}")


def health_update(state, src, now):
    """연속 실패 카운터를 갱신하고 보낼 경고/회복 문구를 만든다.

    src: 이번 회차에 **확인한** 소스 → None(정상) 또는 실패 사유(str). 확인하지 않은 소스는 키가 없다.
    state["err"][key]      = {n: 연속 실패, alerted: 이번 장애를 이미 알렸는지, reason, last}  (회복하면 지운다)
    state["errCount"][key] = 오늘 이 소스로 보낸 경고 횟수 — 회복 뒤에도 남겨 하루 상한을 지킨다
    """
    err = state.get("err") if isinstance(state.get("err"), dict) else {}
    counts = state.get("errCount") if isinstance(state.get("errCount"), dict) else {}
    state["err"], state["errCount"] = err, counts
    ts = now.strftime("%H:%M")
    fresh, recovered, muted = [], [], []

    for key in sorted(set(err) | set(src)):
        rec = err.get(key) if isinstance(err.get(key), dict) else {}
        if key in src and not src.get(key):        # 확인했고 정상 → 회복
            if rec.get("alerted"):
                recovered.append(key)
            err.pop(key, None)
            continue
        if key not in src:                         # 이번 회차엔 확인 대상이 아님 → 기록 그대로
            continue
        n = int(rec.get("n") or 0) + 1
        rec = dict(rec, n=n, last=ts, reason=str(src.get(key) or "")[:200])
        err[key] = rec
        if rec.get("alerted") or rec.get("muted") or n < HEALTH_ALERT_AFTER:
            continue
        if int(counts.get(key) or 0) >= HEALTH_MAX_EPISODES:
            rec["muted"] = True                    # 하루 상한 초과 → 오늘은 더 울리지 않는다(회복 알림도 없음)
            muted.append(key)
            continue
        rec["alerted"] = True
        counts[key] = int(counts.get(key) or 0) + 1
        fresh.append(key)

    alerts, recovers = [], []
    if fresh:
        alerts.append((fresh, msg_health([(k, err[k]["n"], err[k].get("reason") or "") for k in fresh], now)))
    if recovered:
        recovers.append((recovered, msg_health_recover(recovered, now)))
    summary = {
        "checked": sorted(src),
        "failing": sorted(k for k, v in src.items() if v),
        "alerted_now": fresh,
        "recovered": recovered,
        "muted": muted,
    }
    return {"alerts": alerts, "recovers": recovers, "summary": summary}


def health_revert(state, keys):
    """경고 발송이 실패하면 '알림 완료' 표시를 되돌려 다음 회차에 다시 시도한다."""
    counts = state.get("errCount") if isinstance(state.get("errCount"), dict) else {}
    for k in keys:
        rec = (state.get("err") or {}).get(k)
        if isinstance(rec, dict):
            rec["alerted"] = False
        try:
            counts[k] = max(0, int(counts.get(k) or 1) - 1)
        except (TypeError, ValueError):
            counts[k] = 0


# ────────────────────────────────────────────── 발송
def send_telegram(token, chat_id, text):
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    body = {
        "chat_id": chat_id,
        "text": text[:4096],
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    res = fetch_json(url, timeout=20, method="POST", payload=body)
    if not res.get("ok"):
        raise ValueError(f"telegram: {res.get('description') or res}")
    return (res.get("result") or {}).get("message_id")


# ────────────────────────────────────────────── main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default=os.environ.get("PA_MODE") or "run",
                    choices=["run", "dry-run", "seed"])
    ap.add_argument("--chat", default=os.environ.get("PA_CHAT_ID") or
                    os.environ.get("TELEGRAM_PRIVATE_CHAT_ID") or "")
    ap.add_argument("--channel", default=CHANNEL_DEFAULT)
    ap.add_argument("--no-channel", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--only", default="",
                    help="검사할 모드만 콤마로 지정(예: preopen,theme,supply,nxtnews,idxlate,watchlist) — 점검·드라이런용")
    args = ap.parse_args()
    only = {x.strip() for x in str(args.only or "").split(",") if x.strip()}

    def enabled(mode):
        return (not only) or (mode in only)
    channel = "" if args.no_channel else (args.channel or "").strip()

    now = kst_now()
    today = now.strftime("%Y-%m-%d")
    t = hhmm(now)
    report = {"mode": args.mode, "now": now.isoformat(timespec="seconds"), "sent": [], "skipped": [], "errors": []}

    # 📅 일정 블록만 따로 점검(dry-run) — 발송·기록 없음
    if only == {"calendar"}:
        blk = build_market_calendar(now)
        print(blk if args.mode == "dry-run" else "calendar 블록은 --mode dry-run 에서만 출력합니다")
        print(json.dumps({"mode": "calendar", "now": t, "ok": bool(blk)}, ensure_ascii=False))
        return 0

    weekday = now.weekday() < 5
    fk_on = WIN_FK[0] <= t <= WIN_FK[1]
    hb_on = WIN_HB[0] <= t <= WIN_HB[1]
    mt_reg = WIN_MT_REG[0] <= t <= WIN_MT_REG[1]
    mt_after = WIN_MT_AFTER[0] <= t <= WIN_MT_AFTER[1]
    # 정시 알람(①~④)과 관심종목(⑤) — --only 로 특정 모드만 검사할 수 있다
    one_on = {mode: (win[0] <= t <= win[1]) and enabled(mode) for mode, win in ONE_SHOTS}
    if only:
        fk_on = fk_on and enabled("fk")
        hb_on = hb_on and enabled("hb")
        mt_reg = mt_reg and enabled("mt")
        mt_after = mt_after and enabled("mt")
    wl_on = (WIN_WL[0] <= t <= WIN_WL[1]) and enabled("watchlist")
    # 실시간 알람 4종 — ⑥⑦ 장중, ⑧ 애프터장, ⑨ 장 막판(ONE_SHOTS 의 idxlate)
    theme_on = (WIN_THEME[0] <= t <= WIN_THEME[1]) and enabled("theme")
    sup_on = (WIN_SUPPLY[0] <= t <= WIN_SUPPLY[1]) and enabled("supply")
    nxt_on = (WIN_NXTNEWS[0] <= t <= WIN_NXTNEWS[1]) and enabled("nxtnews")

    if not args.force and (not weekday or not (fk_on or hb_on or mt_reg or mt_after
                                               or any(one_on.values()) or wl_on
                                               or theme_on or sup_on or nxt_on)):
        report["skipped"].append("off_hours")
        print(json.dumps(report, ensure_ascii=False))
        return 0

    prev = state_load()
    store_ok = not (isinstance(prev, dict) and prev.get("_error"))
    state = today_state(prev, today)
    if not store_ok:   # 중복 차단 저장소를 못 읽으면 카운터가 남지 않는다 → 사유를 남기고 계속
        report["skipped"].append(f"state_unreadable({str((prev or {}).get('_error'))[:80]})")

    # ── 1안: 관제탑 API 장애 감지 ────────────────────────────────────────
    #  확인한 소스는 값 None(정상) 또는 실패 사유(str). 확인하지 않은 소스는 키를 넣지 않는다.
    src = {}
    tabs = None
    try:
        tabs = fetch_json(TABS_URL, timeout=45)
        if not isinstance(tabs, dict):
            raise ValueError("JSON 객체가 아님")
        if tabs.get("ok") is False:
            raise ValueError(f"상류 실패 응답({tabs.get('reason') or 'ok=false'}) "
                             f"{str(tabs.get('message') or '').strip()}".strip())
        if not str(tabs.get("generatedAt") or ""):
            raise ValueError("generatedAt 없음(응답 형태 이상)")
        if not tabs_is_today(tabs, today):                # 어제 값으로 신호를 만들지 않는다(기존 동작)
            raise ValueError(f"생성시각이 오늘 아님({tabs.get('generatedAt')})")
    except Exception as e:
        src["tabs_live"] = f"{type(e).__name__}: {e}".strip()[:200]
        tabs = None

    market_open = False
    if tabs is not None:
        src["tabs_live"] = None
        market_open = str(tabs.get("marketStatus") or "").upper() == "OPEN"
        if not args.force and not market_open and (fk_on or hb_on):
            # 휴장일·장외에 어제 분봉으로 만든 F존/햄버거 신호는 보내지 않는다
            #  (08:50 장전 창은 marketStatus 가 CLOSE 라 여기서 끄지 않는다 — one_on 은 별도)
            fk_on = hb_on = False
            report["skipped"].append(f"market_{tabs.get('marketStatus') or 'unknown'}")
        if fk_on or args.force:
            # 2026-12-07 — F존은 경량 경로(?only=fkZone)에서 따로 받는다.
            #  본 호출은 Cloudflare Worker subrequest 한도(호출당 50)에 걸릴 때가 있고,
            #  그러면 뒤에 도는 F존 1분봉이 전 종목 'Too many subrequests' 로 비어
            #  알림이 조용히 죽었다. 경량 경로는 테마 랭킹·구성종목·1분봉 ≤25건만 조회한다.
            try:
                fkj = fetch_json(TABS_URL + "?only=fkZone", timeout=30)
                if isinstance(fkj, dict):
                    tabs["fkZone"] = fkj.get("fkZone")
                else:
                    tabs["fkZone"] = None
            except Exception as e:
                tabs["fkZone"] = None
                src["fk_zone"] = f"경량 경로 실패({type(e).__name__}: {e})"[:160]
            fk = tabs.get("fkZone")
            if not isinstance(fk, dict):
                src["fk_zone"] = "fkZone 블록 없음"
            elif fk.get("ok") is not True:
                src["fk_zone"] = f"fkZone 실패({str(fk.get('error') or 'ok=false')})"[:160]
            else:
                src["fk_zone"] = None
        if hb_on or args.force:
            hb = tabs.get("hamburger")
            if not isinstance(hb, dict):
                src["hamburger"] = "hamburger 블록 없음"
            elif hb.get("ok") is not True:
                note = " ".join(str(x) for x in (hb.get("errors") or []))
                # '조회 예산 초과'는 정상 동작(다음 폴링에 받는다) → 장애로 보지 않는다
                src["hamburger"] = None if "예산" in note else f"hamburger 실패({note or 'ok=false'})"[:160]
            else:
                src["hamburger"] = None

    fk_ev, hb_ev, mt_ev = [], [], []
    if tabs is not None:
        if fk_on or args.force:
            try:
                fk_ev = detect_fk(tabs, state)
            except Exception as e:
                report["errors"].append(f"F존 감지 실패: {e}")
                src["fk_zone"] = src.get("fk_zone") or f"F존 감지 예외({e})"[:160]
        if hb_on or args.force:
            try:
                hb_ev = detect_hb(tabs, state)
            except Exception as e:
                report["errors"].append(f"햄버거 감지 실패: {e}")
                src["hamburger"] = src.get("hamburger") or f"햄버거 감지 예외({e})"[:160]
        if mt_reg or mt_after or args.force:
            try:
                # 장이 열려 있을 때만 시세·공시 소스 실패를 장애로 센다(휴장일 빈 응답은 장애가 아니다)
                mt_ev = detect_market(tabs, state, now, allow_index=(mt_reg or args.force),
                                      health=(src if market_open else None))
            except Exception as e:
                report["errors"].append(f"돌발악재 감지 실패: {e}")

    # ── ①~④ 정시 알람 (하루 1회) ─────────────────────────────────────
    one_jobs = []      # (mode, text)
    idx_cache = {"value": None, "done": False}

    def get_idx():
        if not idx_cache["done"]:
            idx_cache["value"] = fetch_indices()
            idx_cache["done"] = True
        return idx_cache["value"]

    # 📅 오늘·내일 주요 증시 일정 — 08:50·19:30 두 회차에만 붙이고, 한 회차에서 한 번만 조회한다
    cal_cache = {"value": None, "done": False}

    def get_cal():
        if not cal_cache["done"]:
            try:
                cal_cache["value"] = build_market_calendar(now)
            except Exception as e:          # 일정 소스 장애가 본 알람을 막지 않는다
                report["errors"].append(f"증시 일정 블록 실패: {e}")
                cal_cache["value"] = None
            cal_cache["done"] = True
        return cal_cache["value"]

    for mode, _win in ONE_SHOTS:
        if not one_on.get(mode) and not (args.force and enabled(mode)):
            continue
        if state["one"].get(mode):
            report["skipped"].append(f"{mode}_already")
            continue
        if mode in ("close1500", "close1525", "idxlate"):
            if not market_open and not args.force:
                # 휴장일엔 종가배팅이 직전 거래일 값으로 계산된다 → 보내지 않는다
                report["skipped"].append(f"{mode}_market_closed")
                continue
            if mode in ("close1500", "close1525"):
                cp = (tabs or {}).get("closingPicks") or {}
                if not isinstance(cp, dict) or not cp.get("ok"):
                    src["close_picks"] = "closingPicks 응답 없음"
                    report["errors"].append(f"{mode}: 종가배팅 데이터 없음")
                    continue
        try:
            if mode == "preopen":
                if tabs is None:
                    report["errors"].append("preopen: tabs-live 없음")
                    continue
                text = build_preopen(tabs, get_idx(), now)
            elif mode == "close1500":
                text = build_close1500(cp, now)
            elif mode == "close1525":
                text = build_close1525(cp, state.get("snap1500"), get_idx(), now)
            elif mode == "idxlate":
                if tabs is None:
                    report["errors"].append("idxlate: tabs-live 없음")
                    continue
                text, late_err = build_idx_late(tabs, get_idx(), now)
                if late_err:
                    report["skipped"].append("idxlate_" + str(late_err)[:60])
                    continue
            else:
                if tabs is None:
                    report["errors"].append("after1930: tabs-live 없음")
                    continue
                text = build_after1930(tabs, get_idx(), now)
        except Exception as e:
            report["errors"].append(f"{mode} 문구 생성 실패: {e}")
            continue
        if not text:
            # 본문(시초가 후보·애프터 요약)이 없어도 일정만은 매일 보낸다 — '오늘·내일 일정'은 날마다 의미가 있다
            if mode in ("preopen", "after1930"):
                _cal = get_cal()
                if _cal:
                    one_jobs.append((mode, _cal))
                    continue
            report["skipped"].append(f"{mode}_no_data")
            continue
        # 📅 08:50 시초가 후보 · 19:30 애프터장 요약 뒤에 '주요 증시 일정 + 시장 영향' 블록을 붙인다
        if mode in ("preopen", "after1930"):
            _cal = get_cal()
            if _cal:
                text = text + "\n\n" + _cal
        one_jobs.append((mode, text))

    # 15:00 스냅샷 — 15:25 비교의 기준값(발송 성공 여부와 무관하게 그때의 실측을 남긴다)
    if (one_on.get("close1500") or args.force) and tabs is not None and enabled("close1500"):
        cp = (tabs or {}).get("closingPicks") or {}
        snap = {}
        for _label, keep, _h, _t in closing_tracks(cp if isinstance(cp, dict) else {}):
            for it in keep:
                c = str(it.get("code") or "")
                v, p = num(it.get("valueEok")), num(it.get("changePct"))
                if c and v is not None:
                    snap[c] = {"v": v, "p": p}
        if snap:
            state["snap1500"] = {"at": now.strftime("%H:%M"), "items": snap}
            report["snapshot1500"] = len(snap)

    # ── ⑤ ★ 관심종목 장중 타점·급변 ────────────────────────────────
    wl_ev = []
    if wl_on and not market_open and not args.force:
        report["skipped"].append("watchlist_market_closed")
    if (wl_on and (market_open or args.force)) or (args.force and enabled("watchlist")):
        items, wl_err = load_watchlist()
        if wl_err:
            src["watchlist"] = wl_err
            report["skipped"].append("watchlist_unreadable")
        else:
            src["watchlist"] = None
            if not items:
                report["skipped"].append("watchlist_empty")
            else:
                try:
                    wl_ev, _wl_idx, wl_err2 = detect_watchlist(items, state, now)
                    if wl_err2:
                        report["errors"].append(f"관심종목 시세 실패: {wl_err2}")
                except Exception as e:
                    report["errors"].append(f"관심종목 감지 실패: {e}")
                report["watchlist"] = {"items": len(items), "events": len(wl_ev)}

    # ── ⑥⑦⑧ 실시간 알람 (2026-12-03) — ⑨ idxlate 는 위 정시 알람 루프에서
    th_ev, sup_ev, nx_ev = [], [], []
    if tabs is not None:
        if (theme_on or (args.force and enabled("theme"))) and (market_open or args.force):
            try:
                th_ev = detect_theme_surge(tabs, state, now)
            except Exception as e:
                report["errors"].append(f"급등 테마 감지 실패: {e}")
        elif theme_on:
            report["skipped"].append("theme_market_closed")
        if (sup_on or (args.force and enabled("supply"))) and (market_open or args.force):
            try:
                sup_ev, sup_note = detect_supply_move(tabs, state, now)
                if sup_note:
                    report["skipped"].append("supply_" + str(sup_note)[:60])
            except Exception as e:
                report["errors"].append(f"수급 이동 감지 실패: {e}")
        elif sup_on:
            report["skipped"].append("supply_market_closed")
        if nxt_on or (args.force and enabled("nxtnews")):
            try:
                nx_ev, nx_err = detect_nxt_news(tabs, state, now)
                if nx_err:
                    report["skipped"].append("nxtnews_" + str(nx_err)[:50])
            except Exception as e:
                report["errors"].append(f"애프터장 알람 감지 실패: {e}")

    report["events"] = {"fk": len(fk_ev), "hb": len(hb_ev), "mt": len(mt_ev),
                         "one": [m for m, _ in one_jobs], "wl": len(wl_ev),
                         "theme": len(th_ev), "supply": len(sup_ev), "nxtnews": len(nx_ev)}

    # ── 장애 카운터·경고 문구
    plan = health_update(state, src, now)
    report["health"] = dict(plan["summary"], state_store=store_ok)

    jobs = []  # (kind, target, items, text) — target: personal | channel
    for part in chunked(fk_ev, MAX_ITEMS_PER_MSG):
        jobs.append(("fk", "personal", part, msg_fk(part, now)))
    for part in chunked(hb_ev, MAX_ITEMS_PER_MSG):
        jobs.append(("hb", "personal", part, msg_hb(part, now)))
    # 돌발악재는 개인 + 공개 채널 양쪽으로 — 각 채널에 아직 안 간 건만
    already_personal = set(state["mt"])
    already_pub = set(state.get("mt_pub") or [])
    mt_for_me = [e for e in mt_ev if e["key"] not in already_personal]
    mt_for_pub = [e for e in mt_ev if channel and e["key"] not in already_pub]
    for part in chunked(mt_for_me, MAX_ITEMS_PER_MSG):
        jobs.append(("mt", "personal", part, msg_mt(part, now)))
    for part in chunked(mt_for_pub, MAX_ITEMS_PER_MSG):
        jobs.append(("mt", "channel", part, msg_mt_pub(part, now)))
    # ①~④ 정시 알람 — 개인 전용
    for mode, text in one_jobs:
        jobs.append((mode, "personal", [{"mode": mode}], text))
    # ⑤ ★ 관심종목 — 조건별로 묶어 보낸다(한 통이 5종목을 넘으면 나눠서 — 기록도 받은 만큼만 남긴다)
    for _kind in ("up", "down", "zone"):
        evs = [e for e in wl_ev if e["type"] == _kind]
        for part in chunked(evs, MAX_ITEMS_PER_MSG):
            jobs.append(("wl", "personal", part, msg_watchlist(part, now)))
    # ⑥⑦⑧ 실시간 알람 — 개인 전용
    if th_ev:
        jobs.append(("theme", "personal", th_ev, msg_theme_surge(th_ev, now)))
    if sup_ev:
        jobs.append(("supply", "personal", sup_ev, msg_supply_move(sup_ev, now)))
    if nx_ev:
        jobs.append(("nxtnews", "personal", nx_ev, msg_nxt_news(nx_ev, now)))

    if args.mode == "dry-run":
        for keys, text in plan["alerts"]:
            print(f"\n===== 장애 경고 → personal ({','.join(keys)}) =====\n{text}")
        for keys, text in plan["recovers"]:
            print(f"\n===== 장애 회복 → personal ({','.join(keys)}) =====\n{text}")
        for kind, target, _, text in jobs:
            print(f"\n===== {kind} → {target} =====\n{text}")
        report["sent"] = [f"alert:{','.join(k)}" for k, _ in plan["alerts"]] + \
                         [f"recover:{','.join(k)}" for k, _ in plan["recovers"]] + \
                         [f"{k}:{tg}" for k, tg, _, _ in jobs]
        print(json.dumps(report, ensure_ascii=False))
        return 0

    need_send = args.mode == "run"
    token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    if need_send and (not token or not args.chat):
        report["errors"].append("TELEGRAM_BOT_TOKEN 또는 chat_id 없음 — 발송 불가")
        # 경고 대기 상태를 되돌려 다음 회차가 다시 시도하게 한다
        health_revert(state, [k for keys, _ in plan["alerts"] for k in keys])
        print(json.dumps(report, ensure_ascii=False))
        return 1

    # 장애 경고를 일반 알람보다 먼저 보낸다
    for keys, text in plan["alerts"]:
        if need_send:
            try:
                mid = send_telegram(token, args.chat, text)
                report["sent"].append({"kind": "alert", "target": "personal", "keys": keys, "message_id": mid})
            except Exception as e:
                report["errors"].append(f"장애 경고 발송 실패: {e}")
                health_revert(state, keys)
        else:
            report["sent"].append({"kind": "alert", "target": "personal", "keys": keys, "seeded": True})
    for keys, text in plan["recovers"]:
        if need_send:
            try:
                mid = send_telegram(token, args.chat, text)
                report["sent"].append({"kind": "recover", "target": "personal", "keys": keys, "message_id": mid})
            except Exception as e:
                report["errors"].append(f"회복 알림 발송 실패(경고 해제는 기록): {e}")
        else:
            report["sent"].append({"kind": "recover", "target": "personal", "keys": keys, "seeded": True})

    for kind, target, items, text in jobs:
        dest = args.chat if target == "personal" else channel
        if need_send:
            try:
                mid = send_telegram(token, dest, text)
                report["sent"].append({"kind": kind, "target": target, "count": len(items), "message_id": mid})
            except Exception as e:
                report["errors"].append(f"{kind}→{target} 발송 실패: {e}")
                continue
        else:
            report["sent"].append({"kind": kind, "target": target, "count": len(items), "seeded": True})
        # 발송에 성공한(또는 seed) 항목만 '알림 완료'로 기록 — 실패분은 다음 회차에 다시 간다
        if kind == "fk":
            for e in items:
                state["fk"][e["code"]] = e["phase"]
        elif kind == "hb":
            # 루프 변수(e)를 위 except 절과 섞지 않도록 items 전체를 한 번에 넣는다
            state["hb"].extend(x["code"] for x in items)
        elif kind in ONE_SHOT_KEYS:
            state["one"][kind] = {"at": now.strftime("%H:%M")}
        elif kind == "theme":
            st_th = state.get("th") if isinstance(state.get("th"), dict) else {}
            state["th"] = st_th
            st_th["sent"] = list(st_th.get("sent") or []) + [e["name"] for e in items]
        elif kind == "supply":
            st_sup = state.get("sup") if isinstance(state.get("sup"), dict) else {}
            state["sup"] = st_sup
            st_sup["sent"] = list(st_sup.get("sent") or []) + [
                {"k": e["key"], "s": e["sign"], "at": now.strftime("%H:%M")} for e in items]
        elif kind == "nxtnews":
            st_nx = state.get("nxt") if isinstance(state.get("nxt"), dict) else {}
            state["nxt"] = st_nx
            st_nx["sent"] = list(st_nx.get("sent") or []) + [e["code"] for e in items]
        elif kind == "wl":
            for e in items:
                rec = state["wl"].get(e["code"]) if isinstance(state["wl"].get(e["code"]), dict) else {}
                if e["type"] == "up":
                    rec["up"] = True
                elif e["type"] == "down":
                    rec["down"] = True
                else:
                    rec["phase"] = e["phase"]
                state["wl"][e["code"]] = rec
        elif target == "channel":
            state["mt_pub"].extend(e["key"] for e in items)
        else:
            state["mt"].extend(e["key"] for e in items)

    state["hb"] = sorted(set(state["hb"]))
    state["mt"] = sorted(set(state["mt"]))
    state["mt_pub"] = sorted(set(state["mt_pub"]))
    # 실시간 알람 기록도 중복 없이 정리(수급 기록은 최근 60건만 — 행 크기 보호)
    for _key in ("th", "sup", "nxt"):
        _st = state.get(_key)
        if not isinstance(_st, dict):
            continue
        if _key == "th":
            _st["sent"] = sorted({str(x) for x in (_st.get("sent") or [])})
        elif _key == "sup":
            _st["sent"] = [r for r in (_st.get("sent") or []) if isinstance(r, dict)][-60:]
        else:
            _st["sent"] = sorted({str(x) for x in (_st.get("sent") or [])})
    state["updatedAt"] = datetime.now(timezone.utc).isoformat()
    try:
        state_save(state)
    except Exception as e:
        report["errors"].append(f"상태 저장 실패(다음 회차 중복 가능): {e}")

    # 이번에도 알리지 못한 장애가 남아 있으면 1 — 외부 안전망(3연속 실패)이 이어받는다.
    # 이미 텔레그램으로 알린(또는 하루 상한으로 접은) 장애는 0 — 같은 장애로 피클을 다시 깨우지 않는다.
    def _settled(key):
        rec = (state.get("err") or {}).get(key)
        return isinstance(rec, dict) and bool(rec.get("alerted") or rec.get("muted"))

    unreported = [k for k, v in src.items() if v and not _settled(k)]
    if unreported:
        report["errors"].append("장애 미통보: " + ",".join(unreported))

    print(json.dumps(report, ensure_ascii=False))
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
