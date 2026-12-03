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

사용 예
  python3 scripts/personal_alerts.py --mode dry-run           # 문구만 확인(발송·기록 없음)
  python3 scripts/personal_alerts.py --mode dry-run --force --only close1500,watchlist  # 특정 알람만 검사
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
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
DASH = "https://stock-dashboard-live-bice.vercel.app/"
CHANNEL_DEFAULT = os.environ.get("TELEGRAM_CHANNEL_ID") or "@fox_signal_stock"
TABS_URL = DASH + "api/tabs-live"
DART_URL = DASH + "api/dart-live"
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
ONE_SHOTS = (
    ("preopen", WIN_PREOPEN),
    ("close1500", WIN_CL1500),
    ("close1525", WIN_CL1525),
    ("after1930", WIN_AFTER),
)
ONE_SHOT_KEYS = tuple(k for k, _ in ONE_SHOTS)

# ── ★ 관심종목 알람 임계치
WL_UP_PCT = 5.0            # +5% 이상 급등
WL_DOWN_PCT = -3.0         # -3% 이하 급락
WL_ZONE_PULLBACK = 0.92    # 당일 고가 대비 -8% 이상 눌린 종목만 F존 후보(1분봉 조회를 아낀다)
WL_MAX_MINUTE = 4          # 한 회차에 1분봉을 받는 종목 상한(회차 시간이 늘지 않게)

# ── 만쥬 4대 기준(개인 방 전용 표기)
MJ_VALUE_EOK = 300.0       # 거래대금 300억
STOCK_LIVE_URL = DASH + "api/stock-live"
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
          "one": {}, "wl": {}, "snap1500": None}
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
                    help="검사할 모드만 콤마로 지정(예: preopen,close1500,watchlist) — 점검·드라이런용")
    args = ap.parse_args()
    only = {x.strip() for x in str(args.only or "").split(",") if x.strip()}

    def enabled(mode):
        return (not only) or (mode in only)
    channel = "" if args.no_channel else (args.channel or "").strip()

    now = kst_now()
    today = now.strftime("%Y-%m-%d")
    t = hhmm(now)
    report = {"mode": args.mode, "now": now.isoformat(timespec="seconds"), "sent": [], "skipped": [], "errors": []}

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

    if not args.force and (not weekday or not (fk_on or hb_on or mt_reg or mt_after
                                               or any(one_on.values()) or wl_on)):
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

    for mode, _win in ONE_SHOTS:
        if not one_on.get(mode) and not (args.force and enabled(mode)):
            continue
        if state["one"].get(mode):
            report["skipped"].append(f"{mode}_already")
            continue
        if mode in ("close1500", "close1525"):
            if not market_open and not args.force:
                # 휴장일엔 종가배팅이 직전 거래일 값으로 계산된다 → 보내지 않는다
                report["skipped"].append(f"{mode}_market_closed")
                continue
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
            else:
                if tabs is None:
                    report["errors"].append("after1930: tabs-live 없음")
                    continue
                text = build_after1930(tabs, get_idx(), now)
        except Exception as e:
            report["errors"].append(f"{mode} 문구 생성 실패: {e}")
            continue
        if not text:
            report["skipped"].append(f"{mode}_no_data")
            continue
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

    report["events"] = {"fk": len(fk_ev), "hb": len(hb_ev), "mt": len(mt_ev),
                         "one": [m for m, _ in one_jobs], "wl": len(wl_ev)}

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
