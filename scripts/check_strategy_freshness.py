#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🗓️ 전략 기준일 신선도 점검 (check_strategy_freshness.py)

왜: 전략 탭(비중법사·홍인기·깡토·종가베팅·RN존·엔벨로프)의 기준일은 장 마감 뒤
    `rescan_strategies.py` 가 일봉 확정 종가로 다시 써 넣는 JSON 의 `basisDate` 다.
    그 재스캔을 돌리던 '정적 자동동기화'(paused: true, 11/25)가 12/03 에 돌지 않아
    기준일이 12/02 에 멈춘 채 장 마감 뒤에도 그대로였다(2026-12-03 사용자 지적).

이 스크립트가 보는 것
  ① 파일(sd_live/public/data/*-latest.json)의 basisDate
  ② 라이브 /api/tabs-live 의 strategyLive.basisCheck (서버가 오늘 확정 봉 유무까지 확인)
  ③ 기대 기준일 — 장 마감(평일 15:35) 이후면 오늘, 그 밖에는 직전 거래일

사용
    python3 scripts/check_strategy_freshness.py            # 사람이 읽는 요약
    python3 scripts/check_strategy_freshness.py --json     # 기계용
    python3 scripts/check_strategy_freshness.py --api https://.../api/tabs-live

종료 코드: 0 최신(또는 장 시작 전이라 아직 기대치가 전일) / 1 기준일이 뒤처짐 / 2 조회 실패
"""
import argparse
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, "public", "data")
FILES = (
    ("bijoong-latest", "비중법사"),
    ("honginki-latest", "홍인기"),
    ("kkangto-latest", "깡토"),
    ("jongbe-latest", "종가배팅"),
    ("rnzone-latest", "RN존"),
    ("envelope-latest", "엔벨로프"),   # 2026-12-04 · 성경호 엔벨로프(20,20) 하단선 탭
)
DEFAULT_API = "https://stock-dashboard-live-bice.vercel.app/api/tabs-live"


def now_kst():
    return datetime.now(KST)


def prev_trading(ymd):
    d = datetime.strptime(ymd, "%Y%m%d") - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.strftime("%Y%m%d")


def expected_basis(now):
    """장 마감 후(평일 15:35~)면 오늘, 아니면 직전 거래일."""
    today = now.strftime("%Y%m%d")
    if now.weekday() < 5 and (now.hour, now.minute) >= (15, 35):
        return today, "today"
    return prev_trading(today), "prev"


def read_files():
    out = {}
    for name, label in FILES:
        path = os.path.join(DATA, name + ".json")
        try:
            with open(path, encoding="utf-8") as f:
                d = json.load(f)
            out[label] = {"basisDate": str(d.get("basisDate") or ""), "generatedAt": d.get("generatedAt")}
        except Exception as e:  # noqa: BLE001
            out[label] = {"basisDate": None, "error": f"{type(e).__name__}: {e}"}
    return out


def read_api(url, timeout=45):
    req = urllib.request.Request(url, headers={
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; FreshnessCheck/1.0)",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--api", default=DEFAULT_API)
    ap.add_argument("--no-api", action="store_true")
    args = ap.parse_args()

    now = now_kst()
    expected, why = expected_basis(now)
    files = read_files()
    api = None
    api_err = None
    if not args.no_api:
        try:
            body = read_api(args.api)
            sl = body.get("strategyLive") or {}
            api = {
                "ok": bool(body.get("ok")),
                "generatedAtKst": body.get("generatedAtKst"),
                "basisCheck": sl.get("basisCheck"),
                "basis": {k: (sl.get(k) or {}).get("basisDate")
                          for k in ("bij", "hong", "kkangto", "jongbe", "rnzone")},
                "todayCloseConfirmed": bool((sl.get("basisCheck") or {}).get("todayCloseConfirmed")),
            }
        except Exception as e:  # noqa: BLE001
            api_err = f"{type(e).__name__}: {e}"

    stale = []
    for label, rec in files.items():
        bd = rec.get("basisDate")
        if bd and bd != expected:
            stale.append({"where": "file", "label": label, "basisDate": bd})
    if api:
        for k, bd in (api.get("basis") or {}).items():
            if bd and bd != expected:
                stale.append({"where": "api", "label": k, "basisDate": bd})
        if api.get("basisCheck") and api["basisCheck"].get("ok") is False:
            for nm in api["basisCheck"].get("stale") or []:
                stale.append({"where": "api.basisCheck", "label": nm,
                              "basisDate": (api.get("basis") or {}).get("jongbe")})

    report = {
        "checkedAt": now.isoformat(timespec="seconds"),
        "expectedBasis": expected,
        "expectedReason": why,
        "todayCloseConfirmed": api.get("todayCloseConfirmed") if api else None,
        "files": files,
        "api": api,
        "apiError": api_err,
        "stale": stale,
        "ok": (not stale) and (api is not None or args.no_api),
    }
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    else:
        print(f"기준일 점검 {report['checkedAt']} · 기대 {expected} ({'장 마감 후 오늘' if why == 'today' else '직전 거래일'})")
        for label, rec in files.items():
            mark = "✅" if rec.get("basisDate") == expected else "⚠️"
            print(f"  {mark} 파일 {label}: {rec.get('basisDate') or rec.get('error')}")
        if api:
            for k, bd in (api.get("basis") or {}).items():
                print(f"  {'✅' if bd == expected else '⚠️'} API {k}: {bd}")
            print(f"  · todayCloseConfirmed={api.get('todayCloseConfirmed')} · {api.get('generatedAtKst')}")
        elif api_err:
            print(f"  ❌ API 조회 실패: {api_err}")
        if stale:
            print("→ 기준일이 뒤처졌습니다. `python3 scripts/rescan_strategies.py` 로 재스캔이 필요합니다.")
        else:
            print("→ 최신입니다.")
    if api is None and not args.no_api and api_err:
        return 2
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
