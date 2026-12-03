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

사용 예
  python3 scripts/personal_alerts.py --mode dry-run           # 문구만 확인(발송·기록 없음)
  python3 scripts/personal_alerts.py --mode seed              # 지금 상태를 '이미 알림'으로만 기록(발송 없음)
  python3 scripts/personal_alerts.py --mode run --chat 12345  # 실제 발송
  --channel @fox_signal_stock | --no-channel : 돌발악재 공개 채널 발송 여부(기본 @fox_signal_stock)
  --force  : 장외·휴장 게이트를 무시(테스트용)

종료 코드: 0 = 정상(보냈거나 보낼 것이 없음) / 1 = 발송·조회 실패(다음 회차에서 다시 시도)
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

# ── 임계치
INDEX_DROP_PCT = -2.5          # 코스피/코스닥 급락선
FUT_DUMP_EOK = -5000.0         # 외국인 코스피200 선물 순매수(억원) 투매선
DART_BAD = ("유상증자", "전환사채", "횡령", "배임", "거래정지", "소송", "감자", "상장폐지", "불성실")
PHASES = {"f": "F존 진입", "rebound": "+4% 반등", "k": "K존 진입"}
MAX_ITEMS_PER_MSG = 5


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
    st = {"date": today_str, "fk": {}, "hb": [], "mt": [], "mt_pub": []}
    if isinstance(prev, dict) and prev.get("date") == today_str:
        if isinstance(prev.get("fk"), dict):
            st["fk"] = {str(k): str(v) for k, v in prev["fk"].items()}
        if isinstance(prev.get("hb"), list):
            st["hb"] = [str(x) for x in prev["hb"]]
        for k in ("mt", "mt_pub"):
            if isinstance(prev.get(k), list):
                st[k] = [str(x) for x in prev[k]]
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


def detect_market(tabs, st, now, allow_index):
    """코스피/코스닥 급락 · 외국인 선물 투매 · 대장주 위험공시"""
    out = []
    # 개인·공개 채널 양쪽에 이미 간 건만 후보에서 뺀다 — 한쪽만 실패한 건 다음 회차에 그쪽으로만 다시 간다
    seen = set(st["mt"]) | set(st.get("mt_pub") or [])
    today_ymd = now.strftime("%Y%m%d")
    yesterday_ymd = (now - timedelta(days=1)).strftime("%Y%m%d")

    if allow_index:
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

    # 대장주·후보 위험공시
    try:
        codes = watch_codes(tabs)
        if codes:
            dart = fetch_json(DART_URL, timeout=25)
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
    args = ap.parse_args()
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

    if not args.force and (not weekday or not (fk_on or hb_on or mt_reg or mt_after)):
        report["skipped"].append("off_hours")
        print(json.dumps(report, ensure_ascii=False))
        return 0

    try:
        tabs = fetch_json(TABS_URL, timeout=45)
    except Exception as e:
        report["errors"].append(f"tabs-live 조회 실패: {e}")
        print(json.dumps(report, ensure_ascii=False))
        return 1

    gen = str(tabs.get("generatedAt") or "")
    if today not in gen:
        report["skipped"].append(f"stale_data({gen})")
        print(json.dumps(report, ensure_ascii=False))
        return 0

    market_open = str(tabs.get("marketStatus") or "").upper() == "OPEN"
    if not args.force and not market_open and (fk_on or hb_on):
        # 휴장일·장외에 어제 분봉으로 만든 F존/햄버거 신호는 보내지 않는다
        fk_on = hb_on = False
        report["skipped"].append(f"market_{tabs.get('marketStatus') or 'unknown'}")

    state = today_state(state_load(), today)
    fk_ev = detect_fk(tabs, state) if (fk_on or args.force) else []
    hb_ev = detect_hb(tabs, state) if (hb_on or args.force) else []
    mt_ev = detect_market(tabs, state, now, allow_index=(mt_reg or args.force)) if (mt_reg or mt_after or args.force) else []

    report["events"] = {"fk": len(fk_ev), "hb": len(hb_ev), "mt": len(mt_ev)}
    if not (fk_ev or hb_ev or mt_ev):
        print(json.dumps(report, ensure_ascii=False))
        return 0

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

    if args.mode == "dry-run":
        for kind, target, _, text in jobs:
            print(f"\n===== {kind} → {target} =====\n{text}")
        report["sent"] = [f"{k}:{tg}" for k, tg, _, _ in jobs]
        print(json.dumps(report, ensure_ascii=False))
        return 0

    need_send = args.mode == "run"
    token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    if need_send and (not token or not args.chat):
        report["errors"].append("TELEGRAM_BOT_TOKEN 또는 chat_id 없음 — 발송 불가")
        print(json.dumps(report, ensure_ascii=False))
        return 1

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
            for e in items:
                state["hb"].append(e["code"])
        elif target == "channel":
            state["mt_pub"].extend(e["key"] for e in items)
        else:
            state["mt"].extend(e["key"] for e in items)

    state["mt"] = sorted(set(state["mt"]))
    state["mt_pub"] = sorted(set(state["mt_pub"]))
    state["updatedAt"] = datetime.now(timezone.utc).isoformat()
    try:
        state_save(state)
    except Exception as e:
        report["errors"].append(f"상태 저장 실패(다음 회차 중복 가능): {e}")

    print(json.dumps(report, ensure_ascii=False))
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
