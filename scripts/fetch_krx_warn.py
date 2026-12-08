#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📘 KRX 시장경보 스냅샷 — KIS 종목마스터(kospi_code.mst · kosdaq_code.mst)

관제탑 '침착해' 탭의 경고 뱃지에는 두 종류가 있다.
  · 지정(투자주의·경고·위험)      → KIS 실시간 시세(FHKST01010100) mrkt_warn_cls_code
  · **경고 예고**·관리종목·거래정지 → 실시간 시세에 필드가 없다. 종목마스터 파일에만 있다.
그래서 이 스크립트가 하루 한 번 종목마스터를 받아 플래그만 뽑아 스냅샷으로 남긴다
(2026-11-25 신설, 사용자 요청 "경고 예고까지 잡아 달라").

    python3 scripts/fetch_krx_warn.py              # 수집 → 두 본체 data/krx-warn-latest.json
    python3 scripts/fetch_krx_warn.py --dry         # 수집·검증만, 파일은 쓰지 않음
    python3 scripts/fetch_krx_warn.py --out-dir /tmp/x   # 다른 폴더에 쓰기(테스트)
    python3 scripts/fetch_krx_warn.py --check       # 지금 파일 요약만

■ 파일 구조 (한국투자증권 공식 배포본 · cp949 고정폭)
  · 앞부분(머리) = 단축코드 9 + 표준코드 12 + 한글종목명 (나머지)
  · 뒷부분(꼬리) = 속성 영역. **줄 끝에서 잘라 읽어야** 한다(한글 이름은 글자수≠바이트수).
      - 코스피: 꼬리 227자, 칸 폭 합 226 (끝 1자 여유)
      - 코스닥: 꼬리 222자, **앞 1자가 여백**이고 칸 폭 합 219 (배포본이 공식 표와 1자 어긋남)
    공식 파서(koreainvestment/open-trading-api stocks_info)의 field_specs 를 그대로 쓰고,
    실제 배포본에서 코드별 플래그를 12/8 스냅샷과 전수 대조해 위치를 검증했다.
      · 거래정지 trht_yn / 정리매매 sltr_yn / 관리종목 mang_issu_yn
      · 시장경고 mrkt_alrm_cls_code(2자, 00 없음·01 주의·02 경고·03 위험)
      · 경고예고 mrkt_alrm_risk_adnt_yn / 불성실공시 insn_pbnt_yn
      · 저유동성 low_current_yn
  · 마스터는 일 단위 배포본이다 — 장중 신규 지정은 다음 갱신에 반영된다(주석으로 남겨 둔 한계).

■ 안전장치
  · 수집이 실패하거나 행이 비면(코스피·코스닥 각 500행 미만) **기존 파일을 건드리지 않고** exit 1.
  · 파일은 임시파일 → os.replace 로 원자적 교체.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(HERE)                      # sd_live
WORKSPACE = os.path.dirname(ROOT)                 # /workspace
TARGETS = [
    os.path.join(ROOT, "public", "data", "krx-warn-latest.json"),
    os.path.join(WORKSPACE, "deploy_repo", "data", "krx-warn-latest.json"),
]
SOURCE = ("한국투자증권 종목마스터(kospi_code.mst·kosdaq_code.mst) — "
          "시장경고·경고예고·관리종목·거래정지 플래그")
NOTES = [
    "경고예고 = 종목마스터의 시장경고위험 예고 여부(투자경고·투자위험 지정 예고).",
    "마스터 파일은 일 단위 배포본이라 장중 신규 지정은 다음 갱신에 반영됩니다.",
    "실시간 지정·단기과열은 KIS 시세(FHKST01010100)가 우선이며, 이 스냅샷은 예고 단계를 보완합니다.",
]
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}

WARN_LABELS = {"01": "투자주의", "02": "투자경고", "03": "투자위험"}

# ── 공식 파서(koreainvestment/open-trading-api) field_specs ──────────────────
KOSPI_SPECS = [2, 1, 4, 4, 4,
               1, 1, 1, 1, 1,
               1, 1, 1, 1, 1,
               1, 1, 1, 1, 1,
               1, 1, 1, 1, 1,
               1, 1, 1, 1, 1,
               1, 9, 5, 5, 1,
               1, 1, 2, 1, 1,
               1, 2, 2, 2, 3,
               1, 3, 12, 12, 8,
               15, 21, 2, 7, 1,
               1, 1, 1, 1, 9,
               9, 9, 5, 9, 8,
               9, 3, 1, 1, 1]
KOSPI_COLS = ["그룹코드", "시가총액규모", "지수업종대분류", "지수업종중분류", "지수업종소분류",
              "제조업", "저유동성", "지배구조지수종목", "KOSPI200섹터업종", "KOSPI100",
              "KOSPI50", "KRX", "ETP", "ELW발행", "KRX100",
              "KRX자동차", "KRX반도체", "KRX바이오", "KRX은행", "SPAC",
              "KRX에너지화학", "KRX철강", "단기과열", "KRX미디어통신", "KRX건설",
              "Non1", "KRX증권", "KRX선박", "KRX섹터_보험", "KRX섹터_운송",
              "SRI", "기준가", "매매수량단위", "시간외수량단위", "거래정지",
              "정리매매", "관리종목", "시장경고", "경고예고", "불성실공시",
              "우회상장", "락구분", "액면변경", "증자구분", "증거금비율",
              "신용가능", "신용기간", "전일거래량", "액면가", "상장일자",
              "상장주수", "자본금", "결산월", "공모가", "우선주",
              "공매도과열", "이상급등", "KRX300", "KOSPI", "매출액",
              "영업이익", "경상이익", "당기순이익", "ROE", "기준년월",
              "시가총액", "그룹사코드", "회사신용한도초과", "담보대출가능", "대주가능"]

KOSDAQ_SPECS = [2, 1,
                4, 4, 4, 1, 1,
                1, 1, 1, 1, 1,
                1, 1, 1, 1, 1,
                1, 1, 1, 1, 1,
                1, 1, 1, 1, 9,
                5, 5, 1, 1, 1,
                2, 1, 1, 1, 2,
                2, 2, 3, 1, 3,
                12, 12, 8, 15, 21,
                2, 7, 1, 1, 1,
                1, 9, 9, 9, 5,
                9, 8, 9, 3, 1,
                1, 1]
KOSDAQ_COLS = ["그룹코드", "시가총액규모", "지수업종대분류", "지수업종중분류", "지수업종소분류",
               "벤처기업", "저유동성", "KRX", "ETP", "KRX100",
               "KRX자동차", "KRX반도체", "KRX바이오", "KRX은행", "SPAC",
               "KRX에너지화학", "KRX철강", "단기과열", "KRX미디어통신", "KRX건설",
               "투자주의환기", "KRX증권", "KRX선박", "KRX섹터_보험", "KRX섹터_운송",
               "KOSDAQ150", "기준가", "매매수량단위", "시간외수량단위", "거래정지",
               "정리매매", "관리종목", "시장경고", "경고예고", "불성실공시",
               "우회상장", "락구분", "액면변경", "증자구분", "증거금비율",
               "신용가능", "신용기간", "전일거래량", "액면가", "상장일자",
               "상장주수", "자본금", "결산월", "공모가", "우선주",
               "공매도과열", "이상급등", "KRX300", "매출액", "영업이익",
               "경상이익", "당기순이익", "ROE", "기준년월", "시가총액",
               "그룹사코드", "회사신용한도초과", "담보대출가능", "대주가능"]

MARKETS = [
    # name, zip url, mst name, tail chars, leading pad, specs, cols
    ("KOSPI", "https://new.real.download.dws.co.kr/common/master/kospi_code.mst.zip",
     "kospi_code.mst", 227, 0, KOSPI_SPECS, KOSPI_COLS),
    ("KOSDAQ", "https://new.real.download.dws.co.kr/common/master/kosdaq_code.mst.zip",
     "kosdaq_code.mst", 222, 1, KOSDAQ_SPECS, KOSDAQ_COLS),
]


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def now_kst() -> datetime:
    return datetime.now(KST)


def http_bytes(url: str, timeout: int = 30, retries: int = 3) -> bytes:
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"{url} 다운로드 실패 — {last}")


def mst_text(url: str, mst_name: str, timeout: int = 30) -> str:
    blob = http_bytes(url, timeout=timeout)
    if blob[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            name = mst_name if mst_name in z.namelist() else z.namelist()[0]
            blob = z.read(name)
    return blob.decode("cp949", "replace")


def parse_market(text: str, tail: int, pad: int, specs: list[int], cols: list[str]) -> list[dict]:
    """한 시장의 mst 텍스트 → [{단축코드, 한글명, 플래그...}] (전 행).

    줄 끝 `tail` 바이트를 떼어 고정폭으로 읽는다. `pad` 는 꼬리 앞쪽 여백(코스닥 1자).
    칸 폭 합이 꼬리보다 짧으면 남는 자리는 끝 여백으로 둔다.
    """
    rows = []
    for raw in text.split("\n"):
        if not raw.strip():
            continue
        line = raw.rstrip("\r")
        if len(line) < tail:
            continue
        head, tailpart = line[:-tail], line[-tail:]
        code = head[:9].strip()
        name = head[21:].strip()
        if not code:
            continue
        tailpart = tailpart[pad:]
        vals, pos = {}, 0
        for col, width in zip(cols, specs):
            vals[col] = tailpart[pos:pos + width].strip()
            pos += width
        rows.append({"code": code, "name": name, "flags": vals})
    return rows


def to_row(code: str, name: str, f: dict, market: str) -> dict | None:
    """플래그 dict → 스냅샷 행. 아무 플래그도 없으면 None(목록에서 제외)."""
    warn = f.get("시장경고", "")
    if warn not in WARN_LABELS and warn != "00":
        # 코드값이 깨졌으면 신뢰하지 않는다(위치가 어긋난 배포본 방어)
        warn = ""
    warn = warn if warn in WARN_LABELS else None
    notice = f.get("경고예고", "") == "Y"
    managed = f.get("관리종목", "") == "Y"
    halt = f.get("거래정지", "") == "Y"
    liquid = f.get("정리매매", "") == "Y"
    unfaith = f.get("불성실공시", "") == "Y"
    if not any((warn, notice, managed, halt, liquid, unfaith)):
        return None
    return {
        "code": code,
        "name": name,
        "market": market,
        "warn": warn,
        "warnLabel": WARN_LABELS.get(warn) if warn else None,
        "notice": notice,
        "managed": managed,
        "liquid": liquid,
        "halt": halt,
        "unfaith": unfaith,
    }


def collect(timeout: int = 30) -> dict:
    errors: list[str] = []
    rows: list[dict] = []
    counts: dict[str, dict] = {}
    for market, url, mst_name, tail, pad, specs, cols in MARKETS:
        try:
            text = mst_text(url, mst_name, timeout=timeout)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{market} 종목마스터 다운로드 실패: {e}")
            continue
        parsed = parse_market(text, tail, pad, specs, cols)
        flagged = warn = notice = managed = halt = 0
        for p in parsed:
            r = to_row(p["code"], p["name"], p["flags"], market)
            if not r:
                continue
            flagged += 1
            warn += 1 if r["warn"] else 0
            notice += 1 if r["notice"] else 0
            managed += 1 if r["managed"] else 0
            halt += 1 if r["halt"] else 0
            rows.append(r)
        if len(parsed) < 500:
            errors.append(f"{market} 파싱 행이 너무 적습니다({len(parsed)}행) — 배포본 형식이 바뀌었는지 확인 필요")
        counts[market] = {"scanned": len(parsed), "flagged": flagged, "warn": warn,
                          "notice": notice, "managed": managed, "halt": halt}
        log(f"[{market}] 전체 {len(parsed):,}행 · 표시 {flagged:,}행 "
            f"(경고 {warn} · 예고 {notice} · 관리 {managed} · 거래정지 {halt})")
    rows.sort(key=lambda r: (r["market"], r["code"]))
    ok = not errors and len(rows) > 0 and all(c["scanned"] >= 500 for c in counts.values())
    payload = {
        "ok": ok,
        "generatedAt": now_kst().strftime("%Y-%m-%d %H:%M KST"),
        "basisDate": now_kst().strftime("%Y-%m-%d"),
        "source": SOURCE,
        "counts": counts,
        "rows": rows,
        "errors": errors,
        "notes": NOTES,
    }
    return payload


def write_json(path: str, payload: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def summary(path: str) -> dict:
    if not os.path.exists(path):
        return {"ok": False, "reason": "파일 없음", "path": path}
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    return {"path": path, "ok": d.get("ok"), "basisDate": d.get("basisDate"),
            "generatedAt": d.get("generatedAt"), "counts": d.get("counts"),
            "rows": len(d.get("rows") or []), "errors": d.get("errors")}


def main() -> int:
    ap = argparse.ArgumentParser(description="KRX 시장경보(경고예고·관리종목·거래정지) 스냅샷")
    ap.add_argument("--dry", action="store_true", help="파일을 쓰지 않고 수집 결과만 확인")
    ap.add_argument("--out-dir", help="이 폴더에만 쓰기(테스트용) — 두 본체 대신 한 곳")
    ap.add_argument("--check", action="store_true", help="현재 스냅샷 요약")
    ap.add_argument("--timeout", type=int, default=30)
    args = ap.parse_args()

    if args.check:
        print(json.dumps([summary(p) for p in TARGETS], ensure_ascii=False, indent=1))
        return 0

    payload = collect(timeout=args.timeout)
    if not payload["ok"]:
        log("[FAIL] 수집이 완전하지 않아 기존 파일을 유지합니다 — " + " | ".join(payload["errors"][:3]))
        print(json.dumps({"ok": False, "errors": payload["errors"],
                          "counts": payload["counts"]}, ensure_ascii=False, indent=1))
        return 1

    targets = [os.path.join(args.out_dir, "krx-warn-latest.json")] if args.out_dir else TARGETS
    if args.dry:
        print(json.dumps({"ok": True, "dry": True, "counts": payload["counts"],
                          "rows": len(payload["rows"]),
                          "sample": payload["rows"][:3]}, ensure_ascii=False, indent=1))
        return 0
    for t in targets:
        write_json(t, payload)
        log(f"[OK] {t} — {len(payload['rows'])}행")
    print(json.dumps({"ok": True, "written": targets, "counts": payload["counts"],
                      "rows": len(payload["rows"])}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
