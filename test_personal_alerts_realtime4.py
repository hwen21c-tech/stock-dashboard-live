#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""personal_alerts.py — 실시간 알람 4종(2026-12-03 추가) 모의 테스트.

네트워크·텔레그램·Supabase 를 모두 가짜로 바꾸고 main() 을 그대로 돌린다.
  [1] 장중 15:10 — ⑥ 급등 테마(새 Top3 + 300억↑ 대장주) · ⑦ 수급 급변(+1,500억) · ⑨ 장 막판 지수주
  [2] 애프터장 19:10 — ⑧ NXT +3%↑ & 50억↑ + 15:30 이후 뉴스/오늘 공시만
  [3] 임계치 경계 — 300억 미달 대장주·등락 3% 미만 테마는 보내지 않는다
  [4] 전일 체결값(overTradedAt 어제)은 ⑧ 후보에서 뺀다

종료 코드: 0 = 통과, 1 = 실패
사용: python3 test_personal_alerts_realtime4.py
"""
import copy
import datetime as _dt
import importlib.util
import json
import os
import sys
import traceback
import urllib.parse

MODULE_PATH = sys.argv[1] if len(sys.argv) > 1 else "scripts/personal_alerts.py"
KST = _dt.timezone(_dt.timedelta(hours=9))
TODAY = _dt.datetime.now(KST).strftime("%Y-%m-%d")
FAILED = []


def _iso_utc(now):
    return now.astimezone(_dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def theme(name, rank, pct, stocks):
    return {"rank": rank, "name": name, "top5Avg": pct, "basisPct": pct, "stocks": stocks}


def stock(code, name, pct, value_won, role):
    return {"code": code, "name": name, "changePct": pct, "value": value_won,
            "valueTotal": value_won, "role": role}


THEMES_MIDDAY = [
    theme("삼성페이", 1, 25.17, [
        stock("203650", "드림시큐리티", 29.96, 186_809_000_000, "상승률 대장"),
        stock("192250", "케이사인", 29.92, 15_923_000_000, "동반 상승"),
    ]),
    theme("화폐/금융자동화기기", 2, 13.71, [stock("115500", "케이씨에스", 29.96, 50_832_000_000, "상승률 대장")]),
    theme("양자암호/양자컴퓨팅", 3, 29.95, [stock("456010", "아이씨티케이", 29.96, 255_525_000_000, "상승률 대장")]),
    theme("딥페이크", 4, 22.66, [stock("456010", "아이씨티케이", 29.96, 255_525_000_000, "상승률 대장")]),
]

FLOW = {"ok": True, "asOf": "2026-12-03",
        "kospi": {"foreign": 7050, "organ": 7014},
        "kosdaq": {"foreign": 1996, "organ": 1578},
        "fut": {"foreign": 2090, "organ": -1248}}

BASE_FLOW = {"spot_foreign": 3000, "spot_organ": 2000, "fut_foreign": 500, "fut_organ": -300}

QUOTES = {
    "005930": {"code": "005930", "name": "삼성전자", "price": 199500, "changePct": 2.05, "low": 194500, "high": 202000},
    "000660": {"code": "000660", "name": "SK하이닉스", "price": 1331000, "changePct": 3.1, "low": 1290000, "high": 1340000},
    "009150": {"code": "009150", "name": "삼성전기", "price": 180000, "changePct": -2.4, "low": 179000, "high": 190000},
}

NXT_TABS = {
    "aftermarket": {
        "sessionLabel": "시간외 세션 진행 중", "basisLabel": "12/3(목) 19:05", "inSession": True,
        "byValue": [
            {"code": "005930", "name": "삼성전자", "changePct": 2.05, "overPct": 2.05,
             "overValue": 1_600_000_000_000, "overTradedAt": TODAY + "T19:00:00+09:00"},
        ],
        "byPctTop": [
            {"code": "052400", "name": "코나아이", "changePct": 29.91, "overPct": 29.91,
             "overValue": 25_706_000_000, "overTradedAt": TODAY + "T19:00:00+09:00"},
            {"code": "099999", "name": "테스트종목", "changePct": 4.0, "overPct": 4.0,
             "overValue": 6_000_000_000, "overTradedAt": TODAY + "T19:00:00+09:00"},
            {"code": "088888", "name": "공시종목", "changePct": 3.5, "overPct": 3.5,
             "overValue": 8_000_000_000, "overTradedAt": TODAY + "T19:00:00+09:00"},
        ],
        "byPctBottom": [],
    },
    "nxtLeaders": {"ok": True, "byPct": [], "byValue": [], "sessionType": "AFTER_MARKET"},
    "fkZone": {"ok": True, "items": []},
    "hamburger": {"ok": True, "items": []},
}

DART_ITEMS = [{"stockCode": "088888", "corpName": "공시회사", "rceptDate": TODAY,
               "reportNm": "주요사항보고서(단일판매·공급계약)", "kind": "info",
               "kindLabel": "공급계약", "url": "https://dart.fss.or.kr/x"}]

received = []
saved = {}


def rss(title, pub):
    return ("<rss><channel><item><title>%s</title><pubDate>%s</pubDate>"
            "<link>https://news.example/1</link></item></channel></rss>" % (title, pub))


def load(at_kst, with_quotes=True):
    spec = importlib.util.spec_from_file_location("pa_rt4", MODULE_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    mod.kst_now = lambda: at_kst
    mod.state_load = lambda: {"date": at_kst.strftime("%Y-%m-%d")}
    mod.state_save = lambda doc: saved.update({"doc": json.loads(json.dumps(doc))})
    mod.send_telegram = lambda token, dest, text: (received.append((dest, text)), 111)[1]
    mod.health_update = lambda state, src, now: {"summary": {}, "alerts": [], "recovers": []}
    mod.detect_market = lambda tabs, state, now, allow_index=True, health=None: []
    mod.load_watchlist = lambda: ([], None)

    tabs_holder = {"v": None}

    def fake_fetch_json(url, timeout=10, headers=None, data=None, method=None):
        if url == mod.TABS_URL:
            return json.loads(json.dumps(tabs_holder["v"]))
        if url == mod.DART_URL:
            return {"ok": True, "items": copy.deepcopy(DART_ITEMS)}
        if url.startswith(mod.STOCK_LIVE_URL):
            return {"indices": []}
        raise RuntimeError(f"테스트에서 모르는 URL: {url}")

    mod.fetch_json = fake_fetch_json

    def fake_fetch_text(url, timeout=15):
        q = urllib.parse.unquote(url)
        if "코나아이" in q:
            return rss("코나아이, 시간외 급등 - 테스트경제", "Thu, 03 Dec 2026 09:22:00 GMT")   # 18:22 KST
        if "테스트종목" in q:
            return rss("테스트종목, 오전 공시 - 테스트경제", "Thu, 03 Dec 2026 05:00:00 GMT")  # 14:00 KST
        return rss("무관한 기사", "Thu, 03 Dec 2026 09:22:00 GMT")

    mod.fetch_text = fake_fetch_text
    mod.fetch_indices = lambda: {"KOSPI": {"key": "KOSPI", "price": 5518.27, "changePct": 3.17},
                                 "KOSDAQ": {"key": "KOSDAQ", "price": 749.55, "changePct": 3.27}}
    if with_quotes:
        mod.watch_quotes = lambda codes: ({c: copy.deepcopy(QUOTES[c]) for c in codes if c in QUOTES}, None, None)
    return mod, tabs_holder


def midday_tabs(at_kst):
    tabs = copy.deepcopy(NXT_TABS)
    tabs.update({"ok": True, "generatedAt": _iso_utc(at_kst), "marketStatus": "OPEN",
                 "themeSource": "naver-theme", "themes": copy.deepcopy(THEMES_MIDDAY),
                 "closingPicks": {"ok": True, "chimchakhae": {"marketFlow": copy.deepcopy(FLOW)}},
                 "futuresKis": {"night": {"ok": True, "price": 859.0, "changePct": 3.39}}})
    return tabs


def run_main(mod, extra):
    sys.argv = ["personal_alerts.py", "--mode", "run", "--chat", "1282018775", "--force", *extra]
    return mod.main()


def check(name, cond, detail=""):
    print(("  ✅ " if cond else "  ❌ ") + name + (f" — {detail}" if detail else ""))
    if not cond:
        FAILED.append(name)
    return cond


def scenario_midday():
    print("\n[1] 장중 15:10 — ⑥ 급등 테마 · ⑦ 수급 급변 · ⑨ 장 막판 지수주")
    received.clear()
    saved.clear()
    at = _dt.datetime(2026, 12, 3, 15, 10, tzinfo=KST)
    mod, holder = load(at)
    holder["v"] = midday_tabs(at)
    prev = {"date": "2026-12-03",
            "th": {"prev": {"at": "15:05", "top": ["보안주(정보)", "딥페이크", "원자력발전"]}},
            "sup": {"base": {"at": "15:05", "v": copy.deepcopy(BASE_FLOW), "top": "보안주(정보)"}}}
    mod.state_load = lambda: copy.deepcopy(prev)
    os.environ["TELEGRAM_BOT_TOKEN"] = "test-token"
    rc = run_main(mod, ["--only", "theme,supply,idxlate"])

    texts = {t for _d, t in received}
    joined = "\n".join(texts)
    check("main() 정상 종료", rc == 0, f"rc={rc}")
    check("⑥ 급등 테마 발송", any("장중 급등 테마" in t for t in texts), f"발송 {len(received)}건")
    check("⑥ 테마명·대장주·대금 포함", "삼성페이" in joined and "드림시큐리티" in joined and "1,868억" in joined)
    check("⑦ 수급 급변 발송", any("장중 수급 급변" in t for t in texts))
    check("⑦ 현물 외인 +6,046억 표기", "<b>현물 외인(코스피+코스닥) +9,046억</b>" in joined, joined[:400])
    check("⑦ 주도 섹터 이동 표기", "주도 섹터 이동: 보안주(정보) → <b>삼성페이</b>" in joined)
    check("⑨ 장 막판 발송", any("장 막판 지수주 체크" in t for t in texts))
    check("⑨ 과대낙폭 삼성전기", "삼성전기 -2.40% (지수 대비 -5.57%p)" in joined, joined[-500:])
    check("⑨ 반등 탄력 1등 SK하이닉스", "반등 탄력 1등: <b>SK하이닉스</b>" in joined)

    doc = saved.get("doc") or {}
    check("⑥ 기록(th.sent, 새 Top3 3개)", sorted((doc.get("th") or {}).get("sent") or []) == sorted(["삼성페이", "화폐/금융자동화기기", "양자암호/양자컴퓨팅"]), f"th={doc.get('th')}")
    check("⑦ 기록(sup.sent 4건: 지표 3 + 섹터 1)", len((doc.get("sup") or {}).get("sent") or []) == 4,
          f"sup={doc.get('sup')}")
    check("⑨ 기록(one.idxlate)", bool((doc.get("one") or {}).get("idxlate")), f"one={doc.get('one')}")
    check("stt: 직전 기록 갱신(15:10)", (doc.get("th") or {}).get("prev", {}).get("at") == "15:10")

    # 2회차 — 같은 state 로 다시 돌면 재발송 0건
    received.clear()
    saved.clear()
    prev2 = doc
    mod.state_load = lambda: copy.deepcopy(prev2)
    rc2 = run_main(mod, ["--only", "theme,supply,idxlate"])
    check("2회차 중복 차단(재발송 0건)", len(received) == 0, f"재발송 {[t[:24] for _, t in received]}")
    check("2회차 정상 종료", rc2 == 0, f"rc={rc2}")
    tsm = (saved.get("doc") or {}).get("th") or {}
    check("2회차에도 Top3 기록 유지", tsm.get("prev", {}).get("top", [])[:1] == ["삼성페이"], f"th={tsm.get('prev')}")


def scenario_nxt():
    print("\n[2] 애프터장 19:10 — ⑧ NXT +3%↑ & 50억↑ + 15:30 이후 뉴스/오늘 공시")
    received.clear()
    saved.clear()
    at = _dt.datetime(2026, 12, 3, 19, 10, tzinfo=KST)
    mod, holder = load(at)
    holder["v"] = copy.deepcopy(NXT_TABS)
    holder["v"]["ok"] = True
    holder["v"]["generatedAt"] = _iso_utc(at)
    holder["v"]["marketStatus"] = "OPEN"
    mod.state_load = lambda: {"date": "2026-12-03"}
    os.environ["TELEGRAM_BOT_TOKEN"] = "test-token"
    rc = run_main(mod, ["--only", "nxtnews"])

    joined = "\n".join(t for _d, t in received)
    check("main() 정상 종료", rc == 0, f"rc={rc}")
    check("⑧ 애프터장 알람 발송", any("애프터장 수급+뉴스" in t for _d, t in received), f"발송 {len(received)}건")
    check("⑧ 코나아이 + 뉴스 헤드라인", "코나아이" in joined and "18:22 코나아이, 시간외 급등" in joined, joined[:600])
    check("⑧ 공시종목 + DART 공시", "공시종목" in joined and "공급계약" in joined)
    check("⑧ 15:30 이전 뉴스뿐인 종목 제외", "테스트종목" not in joined)
    check("⑧ 등락 3% 미만(삼성전자 NXT 2.05%) 제외", "삼성전자" not in joined)

    doc = saved.get("doc") or {}
    sent = (doc.get("nxt") or {}).get("sent") or []
    check("⑧ 기록(nxt.sent)", sorted(sent) == ["052400", "088888"], f"nxt={doc.get('nxt')}")

    received.clear()
    saved.clear()
    mod.state_load = lambda: copy.deepcopy(doc)
    rc2 = run_main(mod, ["--only", "nxtnews"])
    check("2회차 중복 차단(재발송 0건)", len(received) == 0, f"재발송 {[t[:24] for _, t in received]}")
    check("2회차 정상 종료", rc2 == 0, f"rc={rc2}")


def scenario_thresholds():
    print("\n[3] 임계치 경계 — 300억 미달 대장·등락 3% 미만·전일 체결")
    at = _dt.datetime(2026, 12, 3, 11, 0, tzinfo=KST)
    mod, holder = load(at)
    state = {"date": "2026-12-03", "th": {"prev": {"at": "10:55", "top": ["A", "B", "C"]}}}

    small_leaders = [theme("미달테마", 1, 12.0, [stock("111111", "소형주", 12.0, 25_000_000_000, "상승률 대장")])]
    ev = mod.detect_theme_surge({"themes": small_leaders}, state, at)
    check("300억 미달 대장주는 ⑥ 제외", ev == [], f"ev={ev}")

    weak = [theme("약한테마", 1, 2.4, [stock("222222", "대장주", 2.4, 50_000_000_000, "상승률 대장")])]
    ev = mod.detect_theme_surge({"themes": weak}, state, at)
    check("등락 3% 미만 테마는 ⑥ 제외", ev == [], f"ev={ev}")

    stale_state = {"date": "2026-12-03"}
    ev = mod.detect_theme_surge({"themes": THEMES_MIDDAY}, stale_state, at)
    check("직전 기록 없으면 ⑥ 기준만 잡는다", ev == [] and stale_state["th"]["prev"]["top"][0] == "삼성페이",
          f"ev={ev} prev={stale_state['th'].get('prev')}")

    old_nxt = copy.deepcopy(NXT_TABS)
    old_nxt["aftermarket"]["byPctTop"][0]["overTradedAt"] = "2026-12-02T19:00:00+09:00"
    rows = mod.nxt_watch_candidates(old_nxt, at)
    check("전일 체결(overTradedAt 어제)은 ⑧ 후보에서 제외", all(r["code"] != "052400" for r in rows),
          f"rows={[r['code'] for r in rows]}")

    capped = {"date": "2026-12-03", "nxt": {"sent": ["100001", "100002", "100003", "100004", "100005", "100006"]}}
    ev, note = mod.detect_nxt_news(NXT_TABS, capped, _dt.datetime(2026, 12, 3, 19, 10, tzinfo=KST))
    check("⑧ 하루 상한(6종목) 넘으면 보내지 않는다", ev == [] and "상한" in str(note), f"ev={ev} note={note}")


def scenario_news_pick():
    print("\n[4] 뉴스 선택 — 재료 말(수주·계약…) 기사 우선")
    at = _dt.datetime(2026, 12, 3, 18, 30, tzinfo=KST)
    mod, _holder = load(at)

    def two_items(url, timeout=15):
        return ("<rss><channel>"
                "<item><title>선호종목 사장단 주식보상 이어져 - 테스트일보</title>"
                "<pubDate>Thu, 03 Dec 2026 09:20:00 GMT</pubDate><link>https://n/1</link></item>"
                "<item><title>선호종목, 1,200억 수주 계약 체결 - 테스트경제</title>"
                "<pubDate>Thu, 03 Dec 2026 08:00:00 GMT</pubDate><link>https://n/2</link></item>"
                "</channel></rss>")

    mod.fetch_text = two_items
    after = _dt.datetime(2026, 12, 3, 15, 30, tzinfo=KST)
    got = mod.news_after("선호종목", after)
    check("재료 말이 있는 기사를 먼저 고른다", bool(got) and "수주" in got["title"], f"got={(got or {}).get('title')}")


def main():
    scenario_midday()
    scenario_nxt()
    scenario_thresholds()
    scenario_news_pick()
    print()
    if FAILED:
        print(f"결과: 실패 {len(FAILED)}건 → {FAILED}")
        return 1
    print("결과: 전부 통과")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        traceback.print_exc()
        sys.exit(1)
