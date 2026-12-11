#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🗓️ 관제탑 전 탭 데이터 신선도 점검 (check_strategy_freshness.py)

왜 (2026-12-04 전수 재검토)
    원래 이 스크립트는 전략 5탭(+엔벨로프)의 `basisDate` 만 봤다. 그래서
      · 💰 수급주도주가 12/02 에 하루 더 멈춰 있어도(12/04 08:58 발견) 아무도 몰랐고
      · 07:30 배너·시초가 후보·테마·타임라인·인포그램 같은 나머지 탭은 점검 대상이 아니었다.
    이제 **관제탑의 모든 탭이 실제로 쓰는 파일·모듈·API·HTML 블록**을 한 번에 검사한다.

무엇을 보는가 (탭 ↔ 데이터)
    ① 전략 5탭        비중법사·홍인기·깡토·종가베팅·RN존   `*-latest.json` basisDate + `/api/tabs-live` strategyLive
    ② 📉 엔벨로프      `envelope-latest.json` basisDate
    ③ 💰 수급주도주    `supply-latest.json` + `live-supply.js` const SUPPLY  (기대 = 직전 거래일)
    ④ 🔥 테마/메인     `last-dynamic-themes.json` asOfDate + `/api/tabs-live` themes
    ⑤ 🌅 시초가 공략   `opening-picks.json` forDate + `window.OPENING_PICKS`
    ⑥ 👑 07:30 브리핑  index.html 배너 날짜·`briefingData['07:30']` 머리말·`latest-briefing.json`
    ⑦ 🧭 시간별 흐름   `flow_timeline_today.json` date/updated
    ⑧ 📊 인포그램      `infogram_slots_today.json` date + 슬롯
    ⑨ 🏆 성적표        `signal_scorecard.json` asOfTradingDay
    ⑩ 🆕 신규상장주    index.html `window.IPO_DATA` + `ipo-latest.json`
    ⑪ 📅 증시일정      index.html `⭐ 오늘:` 줄 + `/api/econ-calendar` todayKst
    ⑫ 🚨 투자주의      `krx-warn-latest.json` basisDate
    ⑬ 스냅샷·초안      `stock_snapshot_latest.json` tradeDate · `content_auto_latest.json` date
    ⑭ 라이브 API       `/api/tabs-live` · `/api/live-briefing` · `/api/stock-live` · `/api/stock-trend`
    ⑮ 정적 미러        `deploy_repo/data/*.json` 이 sd_live 와 같은 기준일인지

사용
    python3 scripts/check_strategy_freshness.py             # 사람이 읽는 점검표
    python3 scripts/check_strategy_freshness.py --json      # 기계용
    python3 scripts/check_strategy_freshness.py --no-api    # 네트워크 없이 파일·HTML만
    python3 scripts/check_strategy_freshness.py --api https://.../api/tabs-live

종료 코드
    0 정상(경고만 있거나 없음) / 1 기준일이 뒤처진 항목(stale) 있음 / 2 라이브 API 조회 실패
"""
import argparse
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, "public", "data")
PUB = os.path.join(ROOT, "public")
MIRROR = os.path.join(os.path.dirname(ROOT), "deploy_repo")
DEFAULT_API = "https://fox-api.hwen21c.workers.dev/api/tabs-live"

STRATEGY_FILES = (
    ("bijoong-latest", "📊 비중법사"),
    ("honginki-latest", "🎯 홍인기"),
    ("kkangto-latest", "📈 깡토"),
    ("jongbe-latest", "🏆 종가베팅"),
    ("rnzone-latest", "🎯 RN존"),
    ("envelope-latest", "📉 엔벨로프"),
    ("namseok-latest", "🎯 남석관"),
)
API_BASIS_KEYS = (("bij", "📊 비중법사"), ("hong", "🎯 홍인기"), ("kkangto", "📈 깡토"),
                  ("jongbe", "🏆 종가베팅"), ("rnzone", "🎯 RN존"))
# 정적 미러(deploy_repo/data)와 sd_live 양쪽에 있는 파일 — 날짜 필드 이름만 다르다
MIRROR_FIELDS = {
    "daily_levels.json": ("date", "🗓️ 지수 기준선"),
    "envelope-latest.json": ("basisDate", "📉 엔벨로프"),
    "namseok-latest.json": ("basisDate", "🎯 남석관"),
    "yumokmin-latest.json": ("baseDate", "📈 유목민 기준봉"),
    "infogram_slots_today.json": ("date", "📊 인포그램 슬롯"),
    "last-dynamic-themes.json": ("asOfDate", "🔥 전일 주도 테마"),
    "signal_scorecard.json": ("asOfTradingDay", "🏆 시그널 성적표"),
    "stock_snapshot_latest.json": ("tradeDate", "📸 종목 스냅샷"),
    "content_auto_latest.json": ("date", "✍️ 스튜디오 초안"),
    "flow_timeline_today.json": ("date", "🧭 시간별 흐름"),
}


def now_kst():
    return datetime.now(KST)


def ymd(now):
    return now.strftime("%Y%m%d")


def iso_to_ymd(s):
    """'2026-12-03' / '20261203' / ISO datetime → 'YYYYMMDD' (모르면 '')."""
    s = str(s or "")
    m = re.search(r"(20\d\d)[-/]?(\d\d)[-/]?(\d\d)", s[:10])
    return "".join(m.groups()) if m else ""


def prev_trading(day):
    d = datetime.strptime(day, "%Y%m%d") - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.strftime("%Y%m%d")


def prev_of(day):
    return prev_trading(day)


def expected_basis(now, today_close_confirmed=None):
    """장 마감 후(평일 15:35~)면 오늘, 아니면 직전 거래일.

    today_close_confirmed=False (라이브 API 가 '오늘 확정 봉 없음'이라고 답한 휴장일)면 직전 거래일.
    """
    today = ymd(now)
    if now.weekday() < 5 and (now.hour, now.minute) >= (15, 35) and today_close_confirmed is not False:
        return today, "today"
    return prev_trading(today), "prev"


def load_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:  # noqa: BLE001
        return {"__error__": f"{type(e).__name__}: {e}"}


def http_json(url, timeout=45):
    req = urllib.request.Request(url, headers={
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; FreshnessCheck/2.0)",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


class Rows:
    def __init__(self):
        self.items = []

    def add(self, group, name, value, expected, status, owner="", action=""):
        self.items.append({"group": group, "name": name, "now": value, "expected": expected,
                           "status": status, "owner": owner, "action": action})

    def stale(self):
        return [x for x in self.items if x["status"] in ("stale", "fail")]

    def warn(self):
        return [x for x in self.items if x["status"] == "warn"]


def read_index(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except Exception:  # noqa: BLE001
        return ""


def decode_escapes(s):
    return re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--api", default=DEFAULT_API)
    ap.add_argument("--no-api", action="store_true")
    ap.add_argument("--no-html", action="store_true")
    ap.add_argument("--quiet-ok", action="store_true", help="정상 항목은 표에서 빼고 문제만 보여준다")
    args = ap.parse_args()

    now = now_kst()
    base = args.api.rsplit("/api/", 1)[0] if "/api/" in args.api else ""
    rows = Rows()

    # ── 0. 라이브 API (기대 기준일 확정에 쓰이므로 먼저)
    api = {}
    api_err = None
    if not args.no_api:
        try:
            tabs = http_json(args.api)
            sl = tabs.get("strategyLive") or {}
            bc = sl.get("basisCheck") or {}
            api["tabs"] = {
                "ok": bool(tabs.get("ok")),
                "generatedAtKst": tabs.get("generatedAtKst"),
                "sessionLabel": tabs.get("sessionLabel"),
                "marketStatus": tabs.get("marketStatus"),
                "themeCount": len(tabs.get("themes") or []),
                "themeSource": tabs.get("themeSource"),
                "basisCheck": bc,
                "basis": {k: (sl.get(k) or {}).get("basisDate") for k, _ in API_BASIS_KEYS},
            }
        except Exception as e:  # noqa: BLE001
            api_err = f"{type(e).__name__}: {e}"

    today_close_confirmed = None
    if api.get("tabs"):
        today_close_confirmed = (api["tabs"].get("basisCheck") or {}).get("todayCloseConfirmed")
    expected, why = expected_basis(now, today_close_confirmed)

    # ── 1. 전략 5탭 + 엔벨로프 (파일 · 모듈 · API)
    for fname, label in STRATEGY_FILES:
        rec = load_json(os.path.join(DATA, fname + ".json"))
        if "__error__" in rec:
            rows.add("전략", label, rec["__error__"], expected, "fail", "📊-전략-재스캔 (평일 15:40)", "JSON 읽기 실패")
            continue
        bd = iso_to_ymd(rec.get("basisDate") or rec.get("generatedAt") or
                        (rec.get("generatedAtLabel") or "")[:10])
        status = "ok" if bd == expected else "stale"
        rows.add("전략", label + " 파일", bd, expected, status,
                 "📊-전략-재스캔 (평일 15:40)", "rescan_strategies.py / scan_envelope.py 재스캔")
    if api.get("tabs"):
        for k, label in API_BASIS_KEYS:
            bd = iso_to_ymd((api["tabs"]["basis"] or {}).get(k))
            rows.add("전략", label + " API", bd, expected, "ok" if bd == expected else "stale",
                     "sd_live/api/tabs-live.js", "strategyLive 판정 기준일")
        bc = api["tabs"].get("basisCheck") or {}
        rows.add("전략", "basisCheck.ok", bc.get("ok"), True,
                 "ok" if bc.get("ok") else "stale", "sd_live/api/tabs-live.js", bc.get("note") or "")

    # ── 2. 💰 수급주도주 — 기대 = 직전 거래일(확정 수급은 다음 거래일에 공개된다)
    sup_expected = prev_trading(ymd(now))
    sup = load_json(os.path.join(DATA, "supply-latest.json"))
    sup_bd = iso_to_ymd(sup.get("basisDate"))
    src_latest = None
    if api.get("tabs"):
        pass
    if not args.no_api and base:
        try:
            tr = http_json(base + "/api/stock-trend?code=005930", timeout=40)
            src_latest = iso_to_ymd(tr.get("basisDate"))
        except Exception:  # noqa: BLE001
            src_latest = None
    if src_latest and src_latest < sup_expected:
        rows.add("수급", "💰 수급주도주 파일", sup_bd, sup_expected, "warn",
                 "아침 갱신(07:05 후)", f"확정 수급 원천 최신일이 {src_latest} — 오늘 확정치 미공개")
    else:
        rows.add("수급", "💰 수급주도주 파일", sup_bd, sup_expected,
                 "ok" if sup_bd == sup_expected else "stale", "아침 갱신(scripts/refresh_supply.py)",
                 "python3 scripts/refresh_supply.py")
    try:
        js = read_index(os.path.join(PUB, "live-supply.js"))
        m = re.search(r'const SUPPLY = (\{.*?\});', js, re.S)
        mod_bd = iso_to_ymd(json.loads(m.group(1)).get("basisDate")) if m else ""
        rows.add("수급", "live-supply.js 모듈", mod_bd, sup_bd or sup_expected,
                 "ok" if mod_bd and mod_bd == (sup_bd or sup_expected) else "stale",
                 "rescan_strategies.patch_js_const", "JSON과 모듈 const 를 같은 값으로")
    except Exception as e:  # noqa: BLE001
        rows.add("수급", "live-supply.js 모듈", f"parse error {e}", sup_bd, "fail", "", "")

    # ── 3. 🔥 전일 주도 테마
    th = load_json(os.path.join(DATA, "last-dynamic-themes.json"))
    th_bd = iso_to_ymd(th.get("asOfDate"))
    rows.add("테마", "🔥 last-dynamic-themes", th_bd, expected,
             "ok" if th_bd == expected else "stale",
             "07:05 장전(rebuild_last_dynamic_themes) · 15:40 재스캔", "전일 주도 테마 재생성")
    if api.get("tabs"):
        n = api["tabs"].get("themeCount") or 0
        rows.add("테마", "🔥 /api/tabs-live themes", n, "8",
                 "ok" if n >= 8 else "warn", "sd_live/api/tabs-live.js",
                 f"source={api['tabs'].get('themeSource')}")

    # ── 4. 🌅 시초가 공략 후보
    op = load_json(os.path.join(DATA, "opening-picks.json"))
    op_for = iso_to_ymd(op.get("forDate") or op.get("date"))
    op_exp = ymd(now) if (now.hour, now.minute) >= (7, 30) else f"{ymd(now)}/{prev_trading(ymd(now))}"
    rows.add("시초가", "🌅 opening-picks.json forDate", op_for, op_exp,
             "ok" if op_for in str(op_exp).split("/") else "stale",
             "07:05 장전(update_opening_picks) · 15:40 재스캔", "12/3 확정치 기준 재선정")

    # ── 5. HTML 안의 정적 영역 (배너·시초가·일정·IPO)
    if not args.no_html:
        html = read_index(os.path.join(PUB, "index.html"))
        m = re.search(r"07:30 장전 시황 브리핑 전문 보기 \(최신\s*(\d{1,2})/(\d{1,2})", html)
        if m:
            banner = f"{now.year}{int(m.group(1)):02d}{int(m.group(2)):02d}"
            rows.add("브리핑", "👑 07:30 배너 날짜", banner, ymd(now),
                     "ok" if banner == ymd(now) else "stale", "✍️-블로그-쇼츠 07:05 / 주식-시황-브리핑",
                     "배너·타임라인·모달을 오늘 브리핑으로")
        i = html.find("'07:30': {")
        if i >= 0:
            seg = decode_escapes(html[i:i + 8000])
            md = re.search(r"(20\d\d)년\s*(\d{1,2})월\s*(\d{1,2})일", seg)
            if md:
                full = f"{md.group(1)}{int(md.group(2)):02d}{int(md.group(3)):02d}"
                rows.add("브리핑", "👑 briefingData['07:30'] 머리말", full, ymd(now),
                         "ok" if full == ymd(now) else "stale", "✍️-블로그-쇼츠 07:05", "모달 머리말 날짜")
            else:
                rows.add("브리핑", "👑 briefingData['07:30'] 머리말", "날짜 미검출", ymd(now), "warn", "", "")
        m = re.search(r'⭐ 오늘:\s*(\d{1,2})월\s*(\d{1,2})일', html)
        if m:
            cal = f"{now.year}{int(m.group(1)):02d}{int(m.group(2)):02d}"
            rows.add("일정", "📅 증시일정 ⭐ 오늘 줄", cal, ymd(now),
                     "ok" if cal == ymd(now) else "stale", "07:05 장전 루틴", "오늘 줄 갱신")
        m = re.search(r'window\.OPENING_PICKS = \{"date":"(\d{4}-\d{2}-\d{2})"', html)
        if m:
            inline = iso_to_ymd(m.group(1))
            rows.add("시초가", "🌅 index.html OPENING_PICKS", inline, ymd(now),
                     "ok" if inline == ymd(now) else "stale", "update_opening_picks", "인라인 후보 날짜")
        m = re.search(r'window\.IPO_DATA = \{"updatedAt":"([^"]+)","basisDate":"([^"]+)"', html)
        if m:
            ipo_in = iso_to_ymd(m.group(2))
            rows.add("신규상장", "🆕 IPO_DATA 기준일", ipo_in, "2거래일 이내",
                     "ok" if ipo_in >= prev_trading(prev_trading(ymd(now))) else "warn",
                     "scripts/fetch_ipo_data.py (정적 동기화)", "공모주 일정 재수집")

    # ── 6. 🧭 시간별 흐름 타임라인
    ft = load_json(os.path.join(DATA, "flow_timeline_today.json"))
    ft_d = iso_to_ymd(ft.get("date"))
    if ft_d == ymd(now):
        st = "ok"
    elif ft_d == prev_trading(ymd(now)):
        st = "warn" if (now.hour, now.minute) >= (10, 30) else "ok"
    else:
        st = "stale"
    rows.add("흐름", "🧭 flow_timeline_today", f"{ft_d} {ft.get('updated') or ''}".strip(), f"{ymd(now)} (또는 직전 {prev_trading(ymd(now))})",
             st, "정시 브리핑·12:20 점심(Gemini/피클)", "오늘 슬롯 기록 여부")

    # ── 7. 📊 인포그램 슬롯
    ig = load_json(os.path.join(DATA, "infogram_slots_today.json"))
    ig_d = iso_to_ymd(ig.get("date"))
    slots = ig.get("slots") or {}
    got = "/".join([k for k in ("pre", "lunch", "close", "after") if k in slots]) or "없음"
    rows.add("인포그램", "📊 infogram_slots_today", f"{ig_d} [{got}]", f"{ymd(now)} [pre]",
             "ok" if ig_d == ymd(now) and "pre" in slots else ("warn" if ig_d == ymd(now) else "stale"),
             "✍️-블로그-쇼츠 07:05 --save-infogram-slot pre", "장전 슬롯 저장")

    # ── 8. 기준선·성적표·스냅샷·초안·투자주의
    dl = load_json(os.path.join(DATA, "daily_levels.json"))
    rows.add("기준선", "🗓️ daily_levels", iso_to_ymd(dl.get("date")), ymd(now),
             "ok" if iso_to_ymd(dl.get("date")) == ymd(now) else "stale",
             "07:05 장전 루틴", "지수 지지·저항 기준선")
    sc = load_json(os.path.join(DATA, "signal_scorecard.json"))
    sc_d = iso_to_ymd(sc.get("asOfTradingDay"))
    rows.add("성적표", "🏆 signal_scorecard", sc_d, prev_trading(ymd(now)),
             "ok" if sc_d == prev_trading(ymd(now)) else "warn",
             "✍️-블로그-쇼츠 0-2(build_signal_scorecard)", "어제 시그널 채점")
    sn = load_json(os.path.join(DATA, "stock_snapshot_latest.json"))
    sn_d = iso_to_ymd(sn.get("tradeDate"))
    rows.add("스냅샷", "📸 stock_snapshot_latest", sn_d, prev_trading(ymd(now)),
             "ok" if sn_d == prev_trading(ymd(now)) else "warn", "07:05 장전 루틴", "종목 종가 스냅샷")
    ca = load_json(os.path.join(DATA, "content_auto_latest.json"))
    ca_d = iso_to_ymd(ca.get("date"))
    rows.add("초안", "✍️ content_auto_latest", f"{ca_d} {ca.get('latestSlot') or ''}".strip(), ymd(now),
             "ok" if ca_d == ymd(now) else "stale", "✍️-블로그-쇼츠 (07:05·20:05)", "오늘 초안 슬롯")
    kw = load_json(os.path.join(DATA, "krx-warn-latest.json"))
    kw_d = iso_to_ymd(kw.get("basisDate"))
    rows.add("투자주의", "🚨 krx-warn-latest", kw_d, prev_trading(ymd(now)),
             "ok" if kw_d >= prev_trading(ymd(now)) else "warn", "scripts/fetch_krx_warn.py (정적 동기화)",
             "투자주의·경고 공시 목록")
    lb = load_json(os.path.join(DATA, "latest-briefing.json"))
    lb_d = iso_to_ymd(lb.get("dateLabel"))
    rows.add("브리핑", "🗂 latest-briefing.json(스튜디오 피드)", lb_d, ymd(now),
             "ok" if lb_d == ymd(now) else "warn", "scripts/auto_update_all_tabs.py (paused)",
             "화면 미표시 · 스튜디오 참조용")

    # ── 9. 라이브 API 응답 신선도
    if api.get("tabs"):
        t = api["tabs"]
        rows.add("API", "/api/tabs-live", f"{t.get('generatedAtKst')} · {t.get('sessionLabel')}", "60초 이내",
                 "ok" if t.get("ok") else "fail", "sd_live/api/tabs-live.js", "테마·신고가·상한가")
        if base and not args.no_api:
            for path, name, owner in (("/api/stock-live?codes=005930", "📈 화면 시세", "sd_live/api/stock-live.js"),
                                      ("/api/live-briefing", "🤖 AI/실측 브리핑", "sd_live/api/live-briefing.js"),
                                      ("/api/econ-calendar", "📅 econ-calendar", "sd_live/api/econ-calendar.js")):
                try:
                    d = http_json(base + path, timeout=45)
                    rows.add("API", name, f"{d.get('generatedAtKst')} ok={d.get('ok')}",
                             "응답 정상", "ok" if d.get("ok") else "fail", owner, "")
                except Exception as e:  # noqa: BLE001
                    rows.add("API", name, f"{type(e).__name__}: {e}", "응답 정상", "fail", owner, "엔드포인트 확인")
        if base and not args.no_api:
            try:
                d = http_json(base + "/api/econ-calendar", timeout=45)
                cal_today = iso_to_ymd(d.get("todayKst"))
                rows.add("일정", "📅 econ-calendar todayKst", cal_today, ymd(now),
                         "ok" if cal_today == ymd(now) else "stale", "sd_live/api/econ-calendar.js", "오늘 일정")
            except Exception:  # noqa: BLE001
                pass
    elif api_err:
        rows.add("API", "/api/tabs-live", api_err, "응답 정상", "fail", "", "네트워크·배포 상태 확인")

    # ── 10. 정적 미러(deploy_repo/data) 기준일 일치
    if os.path.isdir(MIRROR):
        for fname, (field, label) in MIRROR_FIELDS.items():
            a = load_json(os.path.join(DATA, fname))
            b = load_json(os.path.join(MIRROR, "data", fname))
            va, vb = iso_to_ymd(a.get(field)), iso_to_ymd(b.get(field))
            if "__error__" in b:
                rows.add("미러", label + " 미러", "없음", va, "warn", "정적 동기화", "파일 없음")
                continue
            rows.add("미러", label + " 미러", vb, va,
                     "ok" if vb == va else "warn", "정적 동기화·git push", "deploy_repo/data 미러")

    # ── 출력
    stale, warn = rows.stale(), rows.warn()
    report = {
        "checkedAt": now.isoformat(timespec="seconds"),
        "expectedBasis": expected,
        "expectedReason": why,
        "todayCloseConfirmed": today_close_confirmed,
        "api": api or None,
        "apiError": api_err,
        "rows": rows.items,
        "staleCount": len(stale),
        "warnCount": len(warn),
        "ok": not stale and (api.get("tabs") is not None or args.no_api),
    }
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    else:
        mark = {"ok": "✅", "warn": "⚠️", "stale": "❌", "fail": "⛔"}
        print(f"관제탑 전 탭 신선도 점검 {report['checkedAt']} · 기대 기준일 {expected} "
              f"({'장 마감 후 오늘' if why == 'today' else '직전 거래일'})")
        group = None
        for r in rows.items:
            if args.quiet_ok and r["status"] == "ok":
                continue
            if r["group"] != group:
                group = r["group"]
                print(f"[{group}]")
            exp = f" (기대 {r['expected']})" if r["expected"] not in (None, "") else ""
            print(f"  {mark.get(r['status'], '?')} {r['name']}: {r['now']}{exp}"
                  + (f" · {r['action']}" if r["action"] and r["status"] != "ok" else ""))
        print(f"→ 문제 {len(stale)}건 · 경고 {len(warn)}건")
        if stale:
            acts = sorted({r["action"] for r in stale if r["action"]})
            print("  조치: " + " / ".join(acts))
        else:
            print("  기준일이 뒤처진 항목이 없습니다.")
    if api.get("tabs") is None and not args.no_api and api_err:
        return 2
    return 1 if stale else 0


if __name__ == "__main__":
    sys.exit(main())
