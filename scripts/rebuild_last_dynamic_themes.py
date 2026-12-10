#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📌 전일 주도 테마 기준선 재계산 — KRX 확정치(theme-board-krx-confirmed)

장전(07:15) 브리핑 루틴이 이 스크립트를 한 번 돌려 **직전 거래일 확정치**로
`last-dynamic-themes.json` 을 다시 만든다. 프리마켓에는 네이버 테마 랭킹이 전 종목
0.00%로 내려오므로, 관제탑 테마맵이 '어제의 진짜 주도 테마'를 그릴 수 있게 여기서
KRX 일별매매정보(확정 종가·거래대금)로 기준선을 고정한다.

    python3 scripts/rebuild_last_dynamic_themes.py                # 직전 거래일로 재계산
    python3 scripts/rebuild_last_dynamic_themes.py --date 20261208
    python3 scripts/rebuild_last_dynamic_themes.py --dry           # 파일 쓰지 않고 결과만
    python3 scripts/rebuild_last_dynamic_themes.py --out-dir /tmp/x # 테스트용 폴더
    python3 scripts/rebuild_last_dynamic_themes.py --check         # 지금 파일 요약

■ 왜 네이버 일봉이 아니라 KRX 확정치인가
  네이버 일봉 종가는 정규장(15:30) 종가라 NXT 애프터마켓(20:00) 최종 체결가와 다르다.
  다음 세션의 가격제한폭 기준가는 KRX 확정 종가이므로, 등락률·거래대금도 KRX 일별매매정보로
  계산해야 화면·브리핑과 어긋나지 않는다(2026-12-04 ±30% 초과 버그 수리 이후 원칙).

■ 규칙(사용자 확정 · save_last_dynamic_themes.py 와 같은 잣대)
  · 기준주 = 대금 300억↑ 상승 종목 중 최고 등락률, 없으면 100억↑(저유동성) 상승 종목
  · 테마 순위 = 기준주 등락률 내림차순 → 같으면 노출 4종목 합산 거래대금
  · 테마 평균 = 구성종목 평균(±100% 이상 제외), 상승률 대장 / 실질 거래대금 대장 규칙 동일
  · 저장 위치: sd_live/public/data/last-dynamic-themes.json + deploy_repo/data/ 사본
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(HERE)                     # sd_live
WORKSPACE = os.path.dirname(ROOT)                # /workspace
sys.path.insert(0, HERE)

import save_last_dynamic_themes as S  # noqa: E402  (같은 규칙·같은 헬퍼를 쓴다)

KST = timezone(timedelta(hours=9))
TARGETS = [
    os.path.join(ROOT, "public", "data", "last-dynamic-themes.json"),
    os.path.join(WORKSPACE, "deploy_repo", "data", "last-dynamic-themes.json"),
]
DATASETS = [
    os.path.join(WORKSPACE, "data"),
    os.path.join(HERE, ".cache"),
]
MEMBERSHIP = os.path.join(ROOT, "public", "data", "theme-membership.json")
SOURCE = "theme-board-krx-confirmed"
RULE = ("기준주(대금 300억↑ → 100억↑ 저유동성 최고 상승) 등락률 → 합산 대금 · "
        "테마 평균 = 구성종목 평균(±100% 이상 제외)")
OUTLIER_ABS_PCT = S.OUTLIER_ABS_PCT      # ±100% 이상 제외
TOP_N = 8
STOCK_TOP = 4
UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36"}
WD = "월화수목금토일"


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def now_kst() -> datetime:
    return datetime.now(KST)


def krx_api_key() -> str:
    key = os.environ.get("KRX_API_KEY", "").strip()
    if key:
        return key
    for path in (os.path.join(WORKSPACE, ".krx_api_key"), os.path.join(ROOT, ".krx_api_key")):
        try:
            return open(path, encoding="utf-8").read().strip()
        except Exception:  # noqa: BLE001
            continue
    return ""


# ────────────────────────────────────────────────────────── KRX 확정 일별매매정보
def _daily_path(bas_dd: str) -> str | None:
    """확정치(stocks) 스키마를 가진 스냅샷만 인정한다.

    같은 이름(krx_daily_YYYYMMDD.json)으로 '종가만(closes)' 담는 캐시를 쓰는 스크립트가 있어
    (save_last_dynamic_themes.py), 스키마를 확인하지 않으면 0종목으로 읽혀 일별 스캔이
    '확정치 없음'으로 멈춘다(2026-12-10 시초가 후보가 12/08에 멈춘 원인).
    """
    for d in DATASETS:
        p = os.path.join(d, f"krx_daily_{bas_dd}.json")
        if not os.path.exists(p):
            continue
        try:
            with open(p, encoding="utf-8") as f:
                if json.load(f).get("stocks"):
                    return p
        except Exception:  # noqa: BLE001
            continue
    return None


def load_krx_day(bas_dd: str, allow_fetch: bool = True) -> dict:
    """{code: {name, mkt, close, chg, valueEok, open, high, low, vol}} — KRX 확정치.

    로컬 스냅샷(data/krx_daily_YYYYMMDD.json)을 먼저 읽고, 없으면 KRX 오픈API로 받아
    같은 형식으로 저장한다(다른 스크립트들과 같은 캐시를 공유).
    """
    p = _daily_path(bas_dd)
    if p:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        return d.get("stocks") or {}
    if not allow_fetch:
        return {}
    key = krx_api_key()
    if not key:
        log("[WARN] KRX_API_KEY 가 없어 %s 확정치를 받을 수 없습니다" % bas_dd)
        return {}
    out: dict[str, dict] = {}
    for ep in ("stk_bydd_trd", "ksq_bydd_trd"):
        url = f"https://data-dbg.krx.co.kr/svc/apis/sto/{ep}?basDd={bas_dd}"
        req = urllib.request.Request(url, headers={"AUTH_KEY": key, "User-Agent": UA["User-Agent"]})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.loads(r.read().decode("utf-8", "ignore"))
        except Exception as e:  # noqa: BLE001
            log(f"[WARN] KRX {ep} {bas_dd} 실패 — {e}")
            continue

        def num(v):
            try:
                return float(str(v).replace(",", ""))
            except (TypeError, ValueError):
                return None

        for x in data.get("OutBlock_1") or []:
            code = str(x.get("ISU_CD") or "").strip()
            if not re.fullmatch(r"[0-9A-Z]{6}", code):
                continue
            close = num(x.get("TDD_CLSPRC"))
            if not close:
                continue
            value = num(x.get("ACC_TRDVAL")) or 0.0
            out[code] = {
                "name": str(x.get("ISU_NM") or "").strip(),
                "mkt": "KOSPI" if ep == "stk_bydd_trd" else "KOSDAQ",
                "close": close,
                "chg": num(x.get("FLUC_RT")) or 0.0,
                "valueEok": round(value / 1e8, 1),
                "open": num(x.get("TDD_OPNPRC")),
                "high": num(x.get("TDD_HGPRC")),
                "low": num(x.get("TDD_LWPRC")),
                "vol": num(x.get("ACC_TRDVOL")),
            }
    if out:
        path = os.path.join(WORKSPACE, "data", f"krx_daily_{bas_dd}.json")
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"basDd": bas_dd, "source": "KRX 일별매매정보(확정)", "stocks": out},
                          f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, path)
            log(f"[OK] KRX {bas_dd} 확정치 저장 — {path} ({len(out):,}종목)")
        except Exception as e:  # noqa: BLE001
            log(f"[WARN] KRX 캐시 저장 실패 — {e}")
    return out


def last_trading_day(start: datetime | None = None) -> str:
    """직전(또는 오늘 마감 후면 오늘) 거래일. KRX 데이터가 있는 가장 최근 평일."""
    d = start or now_kst()
    # 장 마감(15:40) 전이면 오늘 확정치는 없다 → 어제부터
    if (d.hour, d.minute) < (15, 40):
        d = d - timedelta(days=1)
    for _ in range(12):
        if d.weekday() < 5:
            dd = d.strftime("%Y%m%d")
            if _daily_path(dd) or load_krx_day(dd):
                return dd
        d = d - timedelta(days=1)
    return (start or now_kst()).strftime("%Y%m%d")


# ────────────────────────────────────────────────────────────── 테마 구성종목
def load_themes() -> tuple[list[dict], str]:
    """[{no, name, members:[code]}] — theme-membership.json(정적 캐시) 우선, 없으면 네이버 실시간."""
    if os.path.exists(MEMBERSHIP):
        try:
            with open(MEMBERSHIP, encoding="utf-8") as f:
                m = json.load(f)
            by_no: dict[int, dict] = {}
            for t in m.get("themes") or []:
                if t.get("no"):
                    by_no[int(t["no"])] = {"no": int(t["no"]), "name": S.norm_name(t.get("name")),
                                           "members": []}
            for code, ts in (m.get("byCode") or {}).items():
                for t in ts or []:
                    node = by_no.get(int(t.get("no") or 0))
                    if node is not None:
                        node["members"].append(str(code))
            themes = [t for t in by_no.values() if len(t["members"]) >= 3]
            if themes:
                return themes, "theme-membership.json"
        except Exception as e:  # noqa: BLE001
            log(f"[WARN] theme-membership.json 읽기 실패 — {e}")
    return fetch_themes_live(), "m.stock.naver.com 테마 구성종목"


def fetch_themes_live() -> list[dict]:
    """네이버 테마 목록 + 구성종목(테마별 상세) — 캐시가 있으면 12시간 재사용."""
    cache = os.path.join(HERE, ".cache", "themes_rebuild.json")
    try:
        if os.path.exists(cache):
            age = now_kst().timestamp() - os.path.getmtime(cache)
            if age < 12 * 3600:
                with open(cache, encoding="utf-8") as f:
                    return json.load(f).get("themes") or []
    except Exception:  # noqa: BLE001
        pass
    themes: list[dict] = []
    groups: list[dict] = []
    for page in (1, 2, 3):
        try:
            d = S.getj(S.RANK_URL.replace("page=1", f"page={page}"))
        except Exception as e:  # noqa: BLE001
            log(f"[WARN] 테마 랭킹 실패 — {e}")
            break
        gs = d.get("groups") or []
        if not gs:
            break
        groups += gs
        if len(groups) >= (d.get("totalCount") or 0):
            break
    for g in groups:
        no, name = g.get("no"), S.norm_name(g.get("name"))
        if not no or not name:
            continue
        try:
            d = S.getj(S.DETAIL_URL % no)
        except Exception:  # noqa: BLE001
            continue
        members = []
        for s in d.get("stocks") or []:
            code = s.get("itemCode")
            kind = s.get("stockEndType")
            if code and (not kind or kind == "stock"):
                members.append(str(code))
        if len(members) >= 3:
            themes.append({"no": int(no), "name": name, "members": members})
    try:
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with open(cache, "w", encoding="utf-8") as f:
            json.dump({"fetchedAt": now_kst().isoformat(), "themes": themes}, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass
    return themes


# ────────────────────────────────────────────────────────────────── 테마 1건
def make_theme(no: int, name: str, rows: list[dict]) -> dict | None:
    """save_last_dynamic_themes.make_theme 과 같은 규칙 + 이 스크립트의 부가 필드."""
    t = S.make_theme(no, name, rows)
    if not t:
        return None
    kept = [r["changePct"] for r in rows if isinstance(r.get("changePct"), (int, float))]
    kept_ok = [p for p in kept if abs(p) < OUTLIER_ABS_PCT]
    all_value = sum((r.get("value") or 0) for r in rows)
    dropped = len([p for p in kept if abs(p) >= OUTLIER_ABS_PCT])
    t.update({
        "source": "관제탑 실측 주도 테마(테마보드)",
        "avgPctExOutlier": round(sum(kept_ok) / len(kept_ok), 2) if kept_ok else None,
        "droppedCount": dropped,
        "themeValueEok": round(all_value / 1e8, 1),
        "membersShown": len(t.get("stocks") or []),
        "sumValue": t.get("top4Sum"),          # 예전 파일과 같은 원값(호환)
    })
    return t


def build(bas_dd: str, top_n: int = TOP_N, write: bool = True, out_dir: str | None = None) -> dict:
    day = load_krx_day(bas_dd)
    if not day:
        return {"ok": False, "reason": f"KRX {bas_dd} 확정치 없음"}
    themes_raw, theme_source = load_themes()
    if not themes_raw:
        return {"ok": False, "reason": "테마 구성종목 없음"}
    themes = []
    for t in themes_raw:
        name = S.norm_name(t.get("name"))
        if not name or S.EXCLUDE_RE.search(name):
            continue
        rows = []
        for code in t.get("members") or []:
            q = day.get(code)
            if not q:
                continue
            nm = q.get("name") or code
            if S.SPAC_RE.search(nm) or S.FUND_RE.search(nm):
                continue
            if S.PREF_RE.match(nm) and not str(code).endswith("0"):
                continue
            chg = q.get("chg")
            if not isinstance(chg, (int, float)):
                continue
            rows.append({
                "code": code,
                "name": nm,
                "price": q.get("close"),
                "changePct": round(float(chg), 2),
                "open": q.get("open"),
                "high": q.get("high"),
                "low": q.get("low"),
                "volume": q.get("vol"),
                "value": (q.get("valueEok") or 0) * 1e8,
            })
        if len(rows) < 3:
            continue
        made = make_theme(t["no"], name, rows)
        if made:
            themes.append(made)
    picked = S.rank_themes(themes, top_n=top_n)
    if not picked:
        return {"ok": False, "reason": "기준주 조건(대금 100억↑ 상승)을 만족한 테마 0개"}
    d = datetime.strptime(bas_dd, "%Y%m%d")
    label = f"{d.month}/{d.day}({WD[d.weekday()]}) 정규장 마감"
    payload = {
        "asOfDate": bas_dd,
        "basisLong": label,
        "shortLabel": f"{d.month}/{d.day}",
        "generatedAt": now_kst().strftime("%Y-%m-%d %H:%M:%S"),
        "source": SOURCE,
        "rankTotal": len(themes),
        "rule": RULE,
        "baselineRule": "studio-scorecard-v1",
        "basis": f"KRX 확정 {bas_dd[:4]}-{bas_dd[4:6]}-{bas_dd[6:]} · 테마 구성 전수 스캔"
                 "(대금 300억↑ 상승 대장) · 테마 평균 = 구성종목 평균",
        "themes": picked,
    }
    written = []
    if write:
        targets = [os.path.join(out_dir, "last-dynamic-themes.json")] if out_dir else TARGETS
        for path in targets:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, path)
            written.append(path)
    return {"ok": True, "asOfDate": bas_dd, "basisLong": label, "themeSource": theme_source,
            "themes": [f"{t['rank']}. {t['name']} {t.get('baselinePct'):+.2f}% ← {t.get('leaderName')}"
                       for t in picked], "written": written, "payload": payload}


def summary() -> dict:
    out = []
    for p in TARGETS:
        if not os.path.exists(p):
            out.append({"path": p, "ok": False, "reason": "파일 없음"})
            continue
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        out.append({"path": p, "asOfDate": d.get("asOfDate"), "basisLong": d.get("basisLong"),
                    "source": d.get("source"), "generatedAt": d.get("generatedAt"),
                    "themes": [f"{t['rank']}. {t['name']} {t.get('baselinePct', t.get('top4Avg')):+.2f}%"
                               for t in d.get("themes") or []]})
    return {"files": out}


def main() -> int:
    ap = argparse.ArgumentParser(description="전일 주도 테마 기준선 재계산(KRX 확정치)")
    ap.add_argument("--date", help="기준일 YYYYMMDD (기본: 직전 거래일)")
    ap.add_argument("--top", type=int, default=TOP_N)
    ap.add_argument("--dry", action="store_true", help="파일을 쓰지 않고 결과만")
    ap.add_argument("--out-dir", help="테스트용 출력 폴더")
    ap.add_argument("--check", action="store_true", help="현재 파일 요약")
    args = ap.parse_args()

    if args.check:
        print(json.dumps(summary(), ensure_ascii=False, indent=1))
        return 0
    bas = args.date or last_trading_day()
    res = build(bas, top_n=args.top, write=not args.dry, out_dir=args.out_dir)
    res.pop("payload", None)
    print(json.dumps(res, ensure_ascii=False, indent=1))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
