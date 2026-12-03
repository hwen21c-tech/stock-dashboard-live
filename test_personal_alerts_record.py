#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""personal_alerts.py — jobs 저장(중복 차단 기록) 경로 단위 테스트.

네트워크·텔레그램·Supabase 를 모두 가짜로 바꾸고 main() 을 그대로 실행해서,
이번 회차에 만든 모든 종류의 알람(fk · hb · mt(개인/채널) · one 4종 · wl)이
state 에 '알림 완료'로 기록되는지 확인한다.

시나리오 두 가지
  A. 모든 종류가 한 회차에 섞인 경우 — 기록 항목 전부 검사(사고 때 hb 가 fk 코드를 적던 문제 포함)
  B. hb 만 있고 fk 가 없는 경우 — 2026-12-03 실제 사고(UnboundLocalError) 재현 조건

사용:
  python3 _test_personal_alerts_record.py                 # scripts/personal_alerts.py
  python3 _test_personal_alerts_record.py _pa_old.py      # 옛 버전(사고 재현)
종료 코드: 0 = 통과, 1 = 실패
"""
import copy
import datetime as _dt
import importlib.util
import json
import os
import sys
import traceback

MODULE_PATH = sys.argv[1] if len(sys.argv) > 1 else "scripts/personal_alerts.py"
KST = _dt.timezone(_dt.timedelta(hours=9))
TODAY = _dt.datetime.now(KST).strftime("%Y-%m-%d")

FK_ITEMS = [{
    "code": "005930", "name": "삼성전자", "minuteOk": True, "section": "prev",
    "themeName": "반도체", "role": "대장", "price": 71000, "pctNow": -3.1,
    "zone": {"phase": "f", "stateLabel": "F존 진입", "h0": 73000, "h0At": "09:12",
             "b1": 71200, "b2": 71500, "b3": 71800, "enterAt": "13:40",
             "low": 70500, "lowAt": "13:20", "reboundPrice": 71200},
}]
HB_ITEMS = [{
    "code": "000660", "name": "SK하이닉스", "themeName": "반도체", "role": "대장",
    "price": 198000, "pctNow": 4.2,
    "today": {"max3m": {"label": "13:20 3분봉"}},
    "base": {"max3m": {"label": "11:30 3분봉"}, "dateLabel": "12/02"},
    "verdict": {"pass": True, "todayEok": 4200, "baseEok": 1800, "passMultiple": 2.33,
                "todayLabel": "13:20 3분봉", "baseLabel": "11:30 3분봉",
                "position": {"short": "고점 -2%"}},
}]
MT_EVENTS = [
    {"key": "IDX_DROP:KOSPI", "type": "index", "text": "코스피 -2.8% — 급락선 이탈"},
    {"key": "DART_RISK:005930:20261203000123", "type": "dart", "text": "삼성전자 유상증자 결정"},
]
WL_EVENTS = [
    {"type": "up", "code": "035420", "name": "네이버", "price": 225000, "pct": 5.4, "valueText": "3,200억"},
    {"type": "down", "code": "051910", "name": "LG화학", "price": 310000, "pct": -3.4, "valueText": "1,100억"},
    {"type": "zone", "code": "005380", "name": "현대차", "price": 245000, "pct": -1.2,
     "phase": "f", "stateLabel": "F존 진입", "valueText": "900억"},
]

received = []     # (dest, text)
saved = {}        # state_save 로 넘어간 마지막 문서
FAILED = []


def tabs_payload(fk_items, hb_items):
    return {
        "ok": True,
        "generatedAt": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "marketStatus": "OPEN",
        "fkZone": {"ok": True, "items": copy.deepcopy(fk_items)},
        "hamburger": {"ok": True, "items": copy.deepcopy(hb_items)},
        "closingPicks": {"ok": True},
    }


def _fake_detect_watchlist(items, state, now):
    """실제 detect_watchlist 처럼 state 에 기록된 조건은 다시 만들지 않는다."""
    out = []
    for ev in WL_EVENTS:
        rec = state["wl"].get(ev["code"]) if isinstance(state["wl"].get(ev["code"]), dict) else {}
        if ev["type"] == "up" and rec.get("up"):
            continue
        if ev["type"] == "down" and rec.get("down"):
            continue
        if ev["type"] == "zone" and rec.get("phase") == ev["phase"]:
            continue
        out.append(copy.deepcopy(ev))
    return out, None, None


def load_and_stub(fk_items, hb_items, with_extras=True):
    spec = importlib.util.spec_from_file_location("pa_under_test", MODULE_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    mod.state_load = lambda: {"date": TODAY}
    mod.state_save = lambda doc: saved.update({"doc": json.loads(json.dumps(doc))})
    mod.send_telegram = lambda token, dest, text: (received.append((dest, text)), 111)[1]
    mod.fetch_indices = lambda: None
    mod.health_update = lambda state, src, now: {"summary": {}, "alerts": [], "recovers": []}
    mod.load_watchlist = lambda: ([{"code": e["code"]} for e in WL_EVENTS], None)
    mod.detect_watchlist = _fake_detect_watchlist
    if with_extras:
        mod.detect_market = lambda tabs, state, now, allow_index=True, health=None: copy.deepcopy(MT_EVENTS)
        mod.build_preopen = lambda tabs, idx, now: "① 08:50 시초가 후보 더미"
        mod.build_close1500 = lambda cp, now: "② 15:00 종배 2트랙 더미"
        mod.build_close1525 = lambda cp, snap, idx, now: "③ 15:25 마감 전 더미"
        mod.build_after1930 = lambda tabs, idx, now: "④ 19:30 애프터 더미"
    else:
        mod.detect_market = lambda tabs, state, now, allow_index=True, health=None: []
        mod.ONE_SHOTS = ()
        mod.ONE_SHOT_KEYS = ()

    tabs = tabs_payload(fk_items, hb_items)

    def fake_fetch_json(url, timeout=10, headers=None, data=None, method=None):
        if url == mod.TABS_URL:
            return json.loads(json.dumps(tabs))
        if url.startswith(mod.STOCK_LIVE_URL):
            return {"indices": []}
        raise RuntimeError(f"테스트에서 모르는 URL: {url}")

    mod.fetch_json = fake_fetch_json
    return mod


def run_main(mod, extra_args=()):
    sys.argv = ["personal_alerts.py", "--mode", "run", "--chat", "1282018775", "--force", *extra_args]
    return mod.main()


def check(name, cond, detail=""):
    print(("  ✅ " if cond else "  ❌ ") + name + (f" — {detail}" if detail else ""))
    if not cond:
        FAILED.append(name)
    return cond


def scenario_a():
    print("\n[A] 모든 종류가 섞인 회차 — 기록 전수 검사")
    received.clear()
    saved.clear()
    mod = load_and_stub(FK_ITEMS, HB_ITEMS)
    os.environ["TELEGRAM_BOT_TOKEN"] = "test-token"
    try:
        rc = run_main(mod)
    except Exception as exc:                    # 옛 코드면 여기서 UnboundLocalError
        print(f"  ❌ main() 예외 — {type(exc).__name__}: {exc}")
        FAILED.append("main() 예외")
        return

    doc = saved.get("doc") or {}
    print(f"  exit={rc}, 발송 {len(received)}건, 대상 {sorted({d for d, _ in received})}")
    check("main() 정상 종료(exit 0)", rc == 0, f"rc={rc}")
    check("state_save 호출됨", bool(doc), "state 저장 없음")
    if not doc:
        return

    check("fk 기록", doc.get("fk", {}).get("005930") == "f", f"fk={doc.get('fk')}")
    check("hb 기록(hb 코드 전부, fk 코드 아님)", doc.get("hb") == ["000660"], f"hb={doc.get('hb')}")
    check("mt(개인) 기록", sorted(doc.get("mt") or []) == sorted(e["key"] for e in MT_EVENTS),
          f"mt={doc.get('mt')}")
    check("mt_pub(공개 채널) 기록", sorted(doc.get("mt_pub") or []) == sorted(e["key"] for e in MT_EVENTS),
          f"mt_pub={doc.get('mt_pub')}")
    one = doc.get("one") or {}
    check("정시 알람 4종 기록", all(m in one for m in ("preopen", "close1500", "close1525", "after1930")),
          f"one={sorted(one)}")
    wl = doc.get("wl") or {}
    check("wl 급등 기록", (wl.get("035420") or {}).get("up") is True, f"wl={wl}")
    check("wl 급락 기록", (wl.get("051910") or {}).get("down") is True, f"wl={wl}")
    check("wl 존 기록", (wl.get("005380") or {}).get("phase") == "f", f"wl={wl}")
    check("hb 중복 없음(sorted set)", len(doc.get("hb") or []) == len(set(doc.get("hb") or [])))
    check("updatedAt 기록", bool(doc.get("updatedAt")))

    # 2회차 — 같은 state 로 다시 돌면 재발송 0건(중복 차단)
    received.clear()
    saved.clear()
    mod.state_load = lambda: json.loads(json.dumps(doc))
    rc2 = run_main(mod)
    check("2회차 중복 차단(재발송 0건)", len(received) == 0, f"재발송 {[t[:20] for _, t in received]}")
    check("2회차 정상 종료", rc2 == 0, f"rc={rc2}")


def scenario_b():
    print("\n[B] hb만 있고 fk가 없는 회차 — 12/03 사고 재현 조건")
    received.clear()
    saved.clear()
    mod = load_and_stub([], HB_ITEMS, with_extras=False)
    os.environ["TELEGRAM_BOT_TOKEN"] = "test-token"
    try:
        rc = run_main(mod)
    except Exception as exc:
        print(f"  ❌ main() 예외 — {type(exc).__name__}: {exc}")
        FAILED.append("B: main() 예외")
        return
    doc = saved.get("doc") or {}
    check("B: main() 정상 종료(예외 없음)", rc == 0, f"rc={rc}")
    check("B: hb 기록", doc.get("hb") == ["000660"], f"hb={doc.get('hb')}")
    check("B: 햄버거 알림 발송됨", any("불개미 햄버거" in t for _, t in received), f"발송 {len(received)}건")


def main():
    scenario_a()
    scenario_b()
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
