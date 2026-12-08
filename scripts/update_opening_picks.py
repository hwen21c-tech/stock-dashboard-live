#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🌅 시초가 공략 후보(OPENING_PICKS) 주입·검증 — 2트랙

`opening-picks.json` 한 벌을 관제탑 4본체(index.html 4장)의 인라인
`window.OPENING_PICKS` 와 `data/opening-picks.json` 사본에 **같은 값으로** 심는다.

    python3 scripts/update_opening_picks.py data/opening-picks.json   # 검증 → 저장 → 4본체 주입
    python3 scripts/update_opening_picks.py --check                    # 정합성 전수 검사(쓰기 없음)
    python3 scripts/update_opening_picks.py data/x.json --dry           # 검증만

■ 🔥 주도주 시초가 공략 후보 — 사용자 확정 3대 기준 (2026-11-20, 임의 변경 금지)
    ① 전일 정규장(KRX) 등락률 **+10% 이상**          (LP_MIN_CHG)
    ② 전일 정규장(KRX) 거래대금 **500억 이상**        (LP_MIN_VALUE)
    ③ 윗꼬리 **5% 이내** (고가 대비 종가)             (LP_MAX_UPPER)
    ④ ETF·ETN·스팩 제외 · 수급은 참고치(필터 아님)
  충족 종목이 0~2개여도 **기준을 낮춰 5칸을 채우지 않는다** — 0개면 화면에 '조건 충족 종목 없음'.
  기준을 바꾸려면 **반드시 먼저 사용자 확인**을 받고 이 파일의 세 상수와
  `scheduled-actions/주식-시황-브리핑/action.md` 를 함께 고친다(사용자 확정 지시).

■ --check 가 막는 것
  · 3대 기준 미달 leaderPicks(등락률·거래대금·윗꼬리) · rank 순번 깨짐 · 중복 종목
  · leaderCriteria 문구가 기준과 불일치 · valueRank1 문구가 '1위'를 거짓 주장
  · 4본체 인라인 JSON ≠ 저장 JSON (한 곳만 갱신돼 화면이 갈라지는 사고)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(HERE)                  # sd_live
WORKSPACE = os.path.dirname(ROOT)             # /workspace

START = "<!-- OPENING_PICKS_START -->"
END = "<!-- OPENING_PICKS_END -->"

# ── 사용자 확정 기준 (변경 금지 · 바꾸려면 사용자 확인 먼저) ──────────────────
LP_MIN_CHG = 10.0       # 전일 정규장 등락률 +10% 이상
LP_MIN_VALUE = 500.0    # 전일 정규장 거래대금 500억 이상
LP_MAX_UPPER = 5.0      # 윗꼬리 5% 이내

BODIES = [
    os.path.join(ROOT, "public", "index.html"),
    os.path.join(WORKSPACE, "deploy_repo", "index.html"),
    os.path.join(WORKSPACE, "stock_dashboard.html"),
    os.path.join(WORKSPACE, "widgets", "stock-theme-map", "bundle", "index.html"),
]
DATA_COPIES = [
    os.path.join(ROOT, "public", "data", "opening-picks.json"),
    os.path.join(WORKSPACE, "deploy_repo", "data", "opening-picks.json"),
]
CANONICAL = DATA_COPIES[0]
EXCLUDE_NAME = re.compile(r"(스팩|SPAC|ETF|ETN|레버리지|인버스|우선주|리츠)", re.I)


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def _eok(text) -> float | None:
    """'3,634억' · '1조 2,100억' → 억 단위 숫자."""
    if text is None:
        return None
    s = str(text).replace(",", "").strip()
    jo = re.search(r"([\d.]+)\s*조", s)
    eok = re.search(r"([\d.]+)\s*억", s)
    if not jo and not eok:
        return None
    val = 0.0
    if jo:
        val += float(jo.group(1)) * 10000
    if eok:
        val += float(eok.group(1))
    return val


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _nonempty(v) -> bool:
    return isinstance(v, str) and bool(v.strip())


def validate(payload: dict) -> list[str]:
    """3대 기준·문구·순번 검증. 반환값이 비어야 통과."""
    errs: list[str] = []
    if not isinstance(payload, dict):
        return ["payload 가 객체가 아닙니다"]
    for k in ("date", "forDate", "openTime", "updatedAt", "source"):
        if not _nonempty(payload.get(k)):
            errs.append(f"최상위 '{k}' 가 없습니다")
    picks = payload.get("picks")
    lp = payload.get("leaderPicks")
    if not isinstance(picks, list):
        errs.append("picks 배열이 없습니다")
        picks = []
    if lp is None:
        lp = []
    if not isinstance(lp, list):
        errs.append("leaderPicks 는 배열이어야 합니다")
        lp = []
    if len(picks) > 5:
        errs.append(f"picks {len(picks)}종목 — 최대 5종목")
    # 0종목도 정상(기준 미달이면 5칸을 억지로 채우지 않는다)
    if len(lp) > 5:
        errs.append(f"leaderPicks {len(lp)}종목 — 최대 5종목")

    # ── 📰 시트랙 기본 무결성
    seen = set()
    for i, p in enumerate(picks, 1):
        if not isinstance(p, dict):
            errs.append(f"picks[{i}] 가 객체가 아닙니다")
            continue
        if p.get("rank") != i:
            errs.append(f"picks[{i}] rank={p.get('rank')} — 표시 순서와 같아야 합니다")
        if not _nonempty(p.get("name")) or not _nonempty(p.get("code")):
            errs.append(f"picks[{i}] name/code 누락")
        if p.get("code") in seen:
            errs.append(f"picks[{i}] {p.get('name')} 종목코드 중복")
        seen.add(p.get("code"))
        for k in ("price", "priceText", "chg", "chgText", "valueText", "materialWhy", "expectedMove"):
            if p.get(k) in (None, ""):
                errs.append(f"picks[{i}] {p.get('name')} '{k}' 누락")

    # ── 🔥 주도주 트랙: 사용자 확정 3대 기준 강제 (임의 완화·임의 조건 추가 금지)
    if lp and not _nonempty(payload.get("leaderFor")):
        errs.append("leaderPicks 를 넣으면 leaderFor(기준 → 적용일)도 필요합니다")
    for k in ("leaderBadge", "leaderCriteria", "leaderNote", "leaderSource"):
        if lp and not _nonempty(payload.get(k)):
            errs.append(f"leaderPicks 를 넣으면 {k} 도 필요합니다")
    crit = payload.get("leaderCriteria") or ""
    if lp:
        for token in ("+10%", "500억", "윗꼬리", "5%"):
            if token not in crit:
                errs.append(f"leaderCriteria 에 '{token}' 기준 문구가 없습니다 — 기준과 문구가 어긋납니다")
    seen_l = set()
    rank1_themes = {}
    for i, p in enumerate(lp, 1):
        if not isinstance(p, dict):
            errs.append(f"leaderPicks[{i}] 가 객체가 아닙니다")
            continue
        name = p.get("name") or f"#{i}"
        if p.get("rank") != i:
            errs.append(f"leaderPicks[{i}] rank={p.get('rank')} — 배열 순서대로 1..n 이어야 합니다")
        if not _nonempty(p.get("code")) or not re.fullmatch(r"[0-9A-Z]{6}", str(p.get("code"))):
            errs.append(f"leaderPicks[{name}] 종목코드가 6자리가 아닙니다: {p.get('code')!r}")
        if p.get("code") in seen_l:
            errs.append(f"leaderPicks[{name}] 종목코드 중복")
        seen_l.add(p.get("code"))
        if EXCLUDE_NAME.search(str(name)) or EXCLUDE_NAME.search(str(p.get("code"))):
            errs.append(f"leaderPicks[{name}] ETF·ETN·스팩·우선주는 대상이 아닙니다")
        chg = p.get("chg")
        if not _num(chg):
            errs.append(f"leaderPicks[{name}] chg(전일 등락률) 숫자 필요 — 기준 판정 불가")
        elif float(chg) < LP_MIN_CHG:
            errs.append(f"leaderPicks[{name}] 등락률 {float(chg):.2f}% < +{LP_MIN_CHG:.0f}% — 기준 미달(임의 완화 금지)")
        up = p.get("upperPct")
        if not _num(up):
            errs.append(f"leaderPicks[{name}] upperPct(윗꼬리 %) 숫자 필요 — 기준 판정 불가")
        elif float(up) > LP_MAX_UPPER:
            errs.append(f"leaderPicks[{name}] 윗꼬리 {float(up):.2f}% > {LP_MAX_UPPER:.0f}% — 기준 미달(임의 완화 금지)")
        val = _eok(p.get("valueText"))
        if val is None:
            errs.append(f"leaderPicks[{name}] valueText 는 '○,○○○억' 형식이어야 검증할 수 있습니다")
        elif val < LP_MIN_VALUE:
            errs.append(f"leaderPicks[{name}] 거래대금 {val:.0f}억 < {LP_MIN_VALUE:.0f}억 — 기준 미달(임의 완화 금지)")
        for k in ("price", "priceText", "chgText", "upperText", "breakoutScenario", "pullbackScenario"):
            if p.get(k) in (None, ""):
                errs.append(f"leaderPicks[{name}] '{k}' 누락")
        # 순위 문구 ↔ valueRank1 (11/24 확정: 실측 1위가 아니면 '1위' 금지)
        vr = p.get("valueRank1")
        if vr is not None:
            if not isinstance(vr, int) or vr < 1:
                errs.append(f"leaderPicks[{name}] valueRank1 은 1 이상의 정수여야 합니다")
            else:
                claim = " ".join(str(x) for x in (p.get("valueRank1Text"), " ".join(p.get("reasons") or [])))
                if vr != 1 and re.search(r"(테마\s*)?대금\s*1위|거래대금\s*1위", claim):
                    errs.append(f"leaderPicks[{name}] valueRank1={vr} 인데 '대금 1위' 문구가 있습니다")
                if vr == 1:
                    theme_key = str(p.get("themeText") or "")
                    if theme_key in rank1_themes:
                        errs.append(f"leaderPicks[{name}] 같은 테마({theme_key[:20]}…)에서 '대금 1위'가 두 번 나옵니다")
                    rank1_themes[theme_key] = name
        tr = p.get("themeRank")
        if tr is not None and not isinstance(tr, int):
            errs.append(f"leaderPicks[{name}] themeRank 는 정수 또는 null 이어야 합니다")
    return errs


def _block(payload: dict) -> str:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return (f"{START}\n    <script>window.OPENING_PICKS = {body};</script>\n    {END}")


def inject(html: str, payload: dict) -> tuple[str, bool]:
    """[START, END] 사이를 새 JSON 으로 교체. (새 html, 바뀌었는지)"""
    if html.count(START) != 1 or html.count(END) != 1:
        raise ValueError(f"OPENING_PICKS 마커가 1개씩이 아닙니다(start {html.count(START)} / end {html.count(END)})")
    i = html.index(START)
    j = html.index(END, i) + len(END)
    new = _block(payload)
    if html[i:j] == new:
        return html, False
    return html[:i] + new + html[j:], True


def extract(html: str) -> dict:
    i = html.index(START)
    j = html.index(END, i)
    seg = html[i:j]
    m = re.search(r"window\.OPENING_PICKS\s*=\s*(\{.*\})\s*;", seg, re.S)
    if not m:
        raise ValueError("window.OPENING_PICKS = {...}; 를 찾지 못했습니다")
    return json.loads(m.group(1))


def _norm(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False, sort_keys=True)


def write_if_changed(path: str, text: str) -> bool:
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            if f.read() == text:
                return False
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)
    return True


def check() -> int:
    problems: list[str] = []
    if not os.path.exists(CANONICAL):
        print(json.dumps({"ok": False, "reason": f"{CANONICAL} 없음"}, ensure_ascii=False, indent=1))
        return 1
    with open(CANONICAL, encoding="utf-8") as f:
        payload = json.load(f)
    errs = validate(payload)
    problems += [f"[json] {e}" for e in errs]
    ref = _norm(payload)
    for path in DATA_COPIES[1:]:
        if not os.path.exists(path):
            problems.append(f"[data] {path} 없음")
            continue
        with open(path, encoding="utf-8") as f:
            other = json.load(f)
        if _norm(other) != ref:
            problems.append(f"[data] {path} 가 기준 JSON 과 다릅니다")
    bodies = []
    for path in BODIES:
        if not os.path.exists(path):
            bodies.append({"path": path, "skipped": "파일 없음"})
            continue
        with open(path, encoding="utf-8") as f:
            html = f.read()
        try:
            inline = extract(html)
        except Exception as e:  # noqa: BLE001
            problems.append(f"[body] {path} — {e}")
            bodies.append({"path": path, "ok": False})
            continue
        same = _norm(inline) == ref
        if not same:
            problems.append(f"[body] {path} 인라인 JSON 이 기준 JSON 과 다릅니다")
        lp = inline.get("leaderPicks") or []
        bodies.append({"path": os.path.relpath(path, WORKSPACE), "ok": same,
                       "leader": len(lp), "picks": len(inline.get("picks") or []),
                       "date": inline.get("date")})
    out = {"ok": not problems,
           "canonical": os.path.relpath(CANONICAL, WORKSPACE),
           "date": payload.get("date"), "leaderPicks": len(payload.get("leaderPicks") or []),
           "picks": len(payload.get("picks") or []),
           "leaderCriteria": payload.get("leaderCriteria"),
           "bodies": bodies, "problems": problems}
    print(json.dumps(out, ensure_ascii=False, indent=1))
    return 0 if not problems else 1


def main() -> int:
    ap = argparse.ArgumentParser(description="시초가 공략 후보(OPENING_PICKS) 주입·검증")
    ap.add_argument("json_path", nargs="?", help="opening-picks.json 경로")
    ap.add_argument("--check", action="store_true", help="4본체·사본 정합성 전수 검사")
    ap.add_argument("--dry", action="store_true", help="검증만 하고 쓰지 않음")
    args = ap.parse_args()

    if args.check:
        return check()
    if not args.json_path:
        ap.error("json_path 가 필요합니다 (또는 --check)")
    with open(args.json_path, encoding="utf-8") as f:
        payload = json.load(f)
    errs = validate(payload)
    if errs:
        print(json.dumps({"ok": False, "errors": errs}, ensure_ascii=False, indent=1))
        return 1
    if args.dry:
        print(json.dumps({"ok": True, "dry": True, "date": payload.get("date"),
                          "picks": len(payload.get("picks") or []),
                          "leaderPicks": len(payload.get("leaderPicks") or [])},
                         ensure_ascii=False, indent=1))
        return 0

    text = json.dumps(payload, ensure_ascii=False, indent=1)
    changed = []
    for path in DATA_COPIES:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if write_if_changed(path, text):
            changed.append(os.path.relpath(path, WORKSPACE))
        log(f"[OK] data {path}")
    touched = []
    for path in BODIES:
        if not os.path.exists(path):
            log(f"[SKIP] {path} 없음")
            continue
        with open(path, encoding="utf-8") as f:
            html = f.read()
        new_html, did = inject(html, payload)
        if did:
            write_if_changed(path, new_html)
            touched.append(os.path.relpath(path, WORKSPACE))
        log(f"[{'OK' if did else 'SAME'}] body {path}")
    print(json.dumps({"ok": True, "date": payload.get("date"),
                      "picks": len(payload.get("picks") or []),
                      "leaderPicks": len(payload.get("leaderPicks") or []),
                      "data_changed": changed, "bodies_changed": touched},
                     ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
