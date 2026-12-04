#!/usr/bin/env python3
# ⚠️ 이 파일은 워크스페이스 scripts/validate_shorts_bundle.py 의 사본입니다(2026-12-02).
#    GitHub Actions(sd_live 체크아웃)에는 워크스페이스가 없어 소스 트리에 두었습니다.
#    원본을 고치면 이 사본도 같이 맞춰 주세요 — intraday_gemini_telegram.py 는
#    원본(../../scripts/)이 있으면 그쪽을 먼저 읽습니다.
"""쇼츠 대본·인포그래픽 모델 사전 검증 게이트 — 저장·커밋·발송 전에 반드시 통과시킨다.

11/26 16:05 close 쇼츠에서 실제로 난 사고 3종을 원천 차단한다.
  ① 대본 8컷 vs infographicModel 7컷 → 3번째 슬라이드부터 그림이 한 칸씩 밀림
  ② 머니무브(rotation) 상단 KPI 가 [강세, 약세]로 뒤집혀 2열 카드(왼쪽 약세·오른쪽 강세)와 반대로 표시
  ③ 자막은 `기관 +7,529억`인데 나레이션이 `7,700억 넘게`를 읽어 자막과 숫자가 어긋나고
     Edge TTS 가 `7,700년`처럼 뭉개 발음

검사 항목 (하나라도 위반이면 exit code 1):
  (a) 대본 컷 수 == infographicModel.cuts 개수 (1:1 순서·개수)
  (b) rotation 컷의 kpi 2개 = [약세(음수), 강세(양수)] 순서
  (c) rotation 컷 제목이 `받는 쪽 …`으로 시작해 `빠지는 쪽`과 반대 방향으로 적히지 않았는지
  (d) 나레이션 숫자 낭독 금지(억·조·퍼센트·소수점·포인트·계약·원) — 화면=숫자, 나레이션=의미
  (e) 순우리말 분(마흔·넉·스무 …)·24시간제(14시)·콜론 시각(15:30) 금지
  (f) 컷마다 `자막:`·`나레이션:` 한 줄씩 있는지(자막2 금지 포함)
  (g) role 별 필수 필드가 채워져 있는지 — 스튜디오 그리기 함수가 실제로 읽는 키
      (action → dont·do / signals → signals / conclusion → lines / themes → themes 또는 rows /
       rotation → out·in). rows 만 있는 컷은 4·5·6번이 빈 박스로 나온 11/30 사고의 원인이다.
  (h) 나레이션에 성우가 오독하는 겹받침 단어(`얇은` → `야른`) 금지 — 쉬운 말(`적은`·`낮은`)로 교체
  (i) role 별 데이터 구조 — rotation.out/in 배열·항목(tag|group + stocks 문자열/객체배열),
      themes·action(dont·do)·signals 배열이 비면 FAIL (타입 어긋남으로 카드가 백지가 되던 사고 차단)

사용법:
  # 1) content_auto_latest.json 의 슬롯 한 곳
  python3 scripts/validate_shorts_bundle.py --json deploy_repo/data/content_auto_latest.json --slot close
  # 2) 오늘 쌓인 전 시간대 한 번에 (pre·lunch·close·after·weekend)
  python3 scripts/validate_shorts_bundle.py --json deploy_repo/data/content_auto_latest.json --slot all
  # 3) 대본 파일 + 모델 JSON 을 직접 지정(스튜디오 밖에서 만든 경우)
  python3 scripts/validate_shorts_bundle.py --script downloads/content_auto/2026-11-26/close/shorts_2026-11-26_close.txt \
      --model /tmp/model_close.json
  # 4) 텔레그램 인포그래픽 모델(--dump-model 결과)의 rotation_kpi 까지 함께 보려면 --model-include-rotation-kpi
종료 코드: 0 = PASS, 1 = FAIL(위반 있음), 2 = 입력 오류(파일 없음·슬롯 없음)
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

SLOTS = ("pre", "lunch", "close", "after", "weekend")
SLOT_KO = {"pre": "장전", "lunch": "점심", "close": "정규마감", "after": "통합마감", "weekend": "주말뉴스"}

# 컷 머리줄: `[0~8초 · 훅 …]`, `[6.9~15.6초 …]` (제목·보조제목·pinnedComment 는 컷이 아니다)
CUT_HEAD = re.compile(r"^\[\s*\d+(?:\.\d+)?\s*[~\-–]\s*\d+(?:\.\d+)?\s*초")


@dataclass
class Result:
    title: str
    slot: str
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def fail(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)


# ── 대본 파싱 ────────────────────────────────────────────────────────────
def parse_script(text: str) -> list[dict]:
    """쇼츠 대본 → [{head, sub, nar}] (컷 순서 그대로)."""
    cuts: list[dict] = []
    cur: dict | None = None
    for raw in str(text or "").splitlines():
        line = raw.rstrip()
        if CUT_HEAD.match(line.strip()):
            cur = {"head": line.strip(), "sub": "", "nar": "", "sub_n": 0, "nar_n": 0}
            cuts.append(cur)
            continue
        if cur is None:
            continue
        s = line.strip()
        if s.startswith("자막2") or s.startswith("자막 2"):
            cur["sub_n"] += 1
            continue
        if s.startswith("자막:"):
            cur["sub"] = s.split(":", 1)[1].strip()
            cur["sub_n"] += 1
            continue
        if s.startswith("나레이션:"):
            cur["nar"] = (cur["nar"] + " " + s.split(":", 1)[1].strip()).strip()
            cur["nar_n"] += 1
            continue
    return cuts


# ── 숫자·시각 검사 ───────────────────────────────────────────────────────
NUM_READ = re.compile(r"\d[\d,]*\s*(?:억|조|%|퍼센트|포인트|계약|원)")
NUM_KR_PCT = re.compile(r"[영일이삼사오육칠팔구십백천만억조]\s*퍼센트")
NUM_DECIMAL = re.compile(r"\d\s*\.\s*\d")      # 소수점만 — 쉼표는 천단위 구분자
CLOCK_24 = re.compile(r"(?<!\d)(?:1[3-9]|2[0-4])\s*시")
CLOCK_COLON = re.compile(r"(?<!\d)\d{1,2}\s*:\s*\d{2}(?!\d)")
NATIVE_MIN = re.compile(r"(마흔|넉|스무|서른|쉰|예순|일흔|여든|아흔)\s*(?:분|시)")
ALLOW_PAT = [re.compile(r"1\s*초\s*체커")]      # 마지막 컷 고정 문구는 허용

# ── TTS 오독 방지 (2026-12-02 점심 쇼츠 제보) ─────────────────────────────
#   성우(Edge·Google·ElevenLabs)가 겹받침 '얇'을 'ㅇ'으로 흘려 `대금 얇은 상한가`를 `대금 야른 상한가`로 읽었다.
#   서버(api/tts.js · api/content-ai.js 의 koTtsPronounce)가 '얄븐'으로 교정하지만,
#   대본 단계에서 더 쉬운 말(적은·낮은)로 바꾸는 것이 우선이다 — 이중 방어.
TTS_MISREAD = re.compile(r"얇[가-힣]?")
TTS_MISREAD_ALT = {
    "얇은": "적은·낮은", "얇아": "적어·낮아", "얇고": "적고·낮고", "얇게": "적게·낮게",
    "얇지": "적지·낮지", "얇다": "적다·낮다", "얇음": "적음·낮음", "얇네": "적네·낮네",
}


def tts_read_issues(nar: str) -> list[str]:
    """성우가 자주 오독하는 겹받침 단어(얇은 → 야른)를 찾는다."""
    out = []
    for m in TTS_MISREAD.finditer(_strip_allowed(str(nar or ""))):
        w = m.group(0)
        alt = TTS_MISREAD_ALT.get(w, "적은·낮은")
        out.append(f"TTS 오독 '{w}' — 성우가 '야른'처럼 읽습니다. '{alt}' 같은 쉬운 말로 바꾸세요")
    return out


def _strip_allowed(s: str) -> str:
    for p in ALLOW_PAT:
        s = p.sub(" ", s)
    return s


def narration_issues(nar: str) -> list[str]:
    """나레이션 한 줄에서 '숫자를 읽어 주는' 자리를 찾는다."""
    s = _strip_allowed(nar)
    out = []
    for m in NUM_READ.finditer(s):
        out.append(f"숫자 낭독 '{m.group(0)}'")
    for m in NUM_KR_PCT.finditer(s):
        out.append(f"퍼센트 낭독 '{m.group(0)}'")
    for m in NUM_DECIMAL.finditer(s):
        out.append(f"소수점 낭독 '{m.group(0)}'")
    for m in NATIVE_MIN.finditer(s):
        out.append(f"순우리말 분 '{m.group(0)}'")
    for m in CLOCK_COLON.finditer(s):
        out.append(f"24시간/콜론 시각 '{m.group(0)}' (예: 오후 세 시 반)")
    for m in CLOCK_24.finditer(s):
        out.append(f"24시간제 시각 '{m.group(0)}'")
    # (h) 성우가 오독하는 겹받침 — 서버 발음 교정(얄븐)과 이중 방어
    out.extend(tts_read_issues(nar))
    # 중복 문구는 한 번만
    seen, uniq = set(), []
    for x in out:
        if x not in seen:
            seen.add(x)
            uniq.append(x)
    return uniq


# ── 모델 도우미 ──────────────────────────────────────────────────────────
def cut_rank(kpi: dict) -> int:
    """-1 = 약세(음수), +1 = 강세(양수), 0 = 중립/판단 불가."""
    v = kpi.get("v")
    try:
        if v is not None and float(v) != 0:
            return -1 if float(v) < 0 else 1
    except (TypeError, ValueError):
        pass
    disp = str(kpi.get("disp") or "").replace(" ", "")
    if disp[:1] in ("-", "−"):
        return -1
    if disp[:1] == "+":
        return 1
    return 0


# ── role 별 필수 필드 — 스튜디오(preview-content-v2.html · content-v2.html)가 실제로 읽는 키 ──
#   imAction()      → ic.dont / ic.do        (없으면 빈 ✕/✓ 두 칸만 그려진다)
#   imSignals()     → ic.signals             (없으면 빈 카드 몸통)
#   imConclusion()  → ic.lines               (없으면 빈 카드 몸통)
#   imThemes()      → ic.themes              (없으면 rows 로 떨어져 목록 카드로 대체)
#   imRotation()    → ic.out / ic['in']      (없으면 빈 두 열)
ROLE_FIELDS = {
    "action": ("dont", "do"),
    "signals": ("signals",),
    "conclusion": ("lines",),
    "rotation": ("out", "in"),
}
ROLE_FALLBACK = {"themes": (("themes",), ("rows",))}      # themes 는 themes 또는 rows 중 하나면 그린다
ROLE_FIELD_HINT = {
    "action": "imAction() 이 ic.dont(✕ 하지 말 것)·ic.do(✓ 할 것) 를 읽습니다 — rows 만 있으면 빈 두 칸만 그려집니다.",
    "signals": "imSignals() 가 ic.signals([{no,label,cond,meaning}]) 를 읽습니다 — rows 만 있으면 빈 카드가 나옵니다.",
    "conclusion": "imConclusion() 이 ic.lines(문자열 배열, 최대 4개) 를 읽습니다 — rows 만 있으면 빈 카드가 나옵니다.",
    "themes": "imThemes() 가 ic.themes([{name,amt,pct,…}]) 를 읽습니다(없으면 rows 로 목록 카드 대체) — 둘 다 비면 빈 카드입니다.",
    "rotation": "imRotation() 이 ic.out(빠지는 쪽)·ic['in'](받는 쪽) 를 읽습니다 — 비면 두 열이 빈 채로 나옵니다.",
}


def _blank(v) -> bool:
    """None · 빈 문자열 · 빈 배열 → True (그리기 함수가 아무것도 못 그리는 상태)."""
    if v is None:
        return True
    if isinstance(v, str):
        return not v.strip()
    if isinstance(v, (list, tuple, dict)):
        return len(v) == 0
    return False


def role_field_issues(cut: dict, n: int) -> list[str]:
    """role 별 필수 필드 검사 — 빈 카드 사고를 게이트에서 바로 잡는다."""
    role = str((cut or {}).get("role") or "")
    if role in ROLE_FIELDS:
        missing = [k for k in ROLE_FIELDS[role] if _blank((cut or {}).get(k))]
        if missing:
            return [f"{n}번 컷({role}) 필수 필드 {', '.join(missing)} 가 비었습니다 — "
                    f"{ROLE_FIELD_HINT.get(role, '')}"]
        return []
    for alt in ROLE_FALLBACK.get(role, ()):
        if not all(_blank((cut or {}).get(k)) for k in alt):
            return []
    if role in ROLE_FALLBACK:
        return [f"{n}번 컷({role}) 필수 필드 {', '.join(ROLE_FALLBACK[role][0])}(또는 rows) 가 비었습니다 — "
                f"{ROLE_FIELD_HINT.get(role, '')}"]
    return []



def _has_text(v) -> bool:
    return bool(str(v or "").strip())


def _stocks_ok(v) -> bool:
    """stocks 는 '문자열' 또는 '객체/문자열 배열' 둘 다 허용한다(스튜디오는 둘 다 그린다)."""
    if isinstance(v, str):
        return bool(v.strip())
    if isinstance(v, (list, tuple)):
        if not v:
            return False
        for x in v:
            if isinstance(x, str):
                if not x.strip():
                    return False
            elif not isinstance(x, dict):
                return False
        return True
    return False


def role_shape_issues(cut: dict, n: int) -> list[str]:
    """role 별 '데이터 구조' 검사 (2026-12-03) — 타입이 어긋나면 스튜디오 렌더러가 .map 에서 멈춘다.
    실제 사고: 오늘 pre 2번 컷 rotation.out[0].stocks 가 문자열("기술 -0.89% · SOX -2.59%")인데
    (g.stocks || []).map(...) 을 호출해 TypeError → 왼쪽 카드·오른쪽 컬럼이 통째로 백지.
    """
    role = str((cut or {}).get("role") or "")
    out: list[str] = []
    if role == "rotation":
        for side, ko in (("out", "빠지는 쪽"), ("in", "받는 쪽")):
            arr = (cut or {}).get(side)
            if not isinstance(arr, list) or not arr:
                out.append(f"{n}번 컷(rotation) {side}({ko}) 는 1개 이상의 배열이어야 합니다 — "
                           f"지금 {type(arr).__name__} 입니다(2열 카드가 빈 채로 나옵니다).")
                continue
            for k, it in enumerate(arr, 1):
                if not isinstance(it, dict):
                    out.append(f"{n}번 컷(rotation) {side}[{k}] 는 객체여야 합니다(태그·종목 문자열만 넣지 마세요).")
                    continue
                if not (_has_text(it.get("tag")) or _has_text(it.get("group"))):
                    out.append(f"{n}번 컷(rotation) {side}[{k}] 에 tag 또는 group 이 없습니다 — 카드 제목 줄이 빕니다.")
                if not _stocks_ok(it.get("stocks")):
                    out.append(f"{n}번 컷(rotation) {side}[{k}] 의 stocks 가 비었거나 형식이 틀렸습니다 — "
                               f"비어 있지 않은 문자열 또는 객체 배열이어야 합니다.")
    elif role == "themes":
        th = (cut or {}).get("themes")
        if not isinstance(th, list) or not th:
            if _blank((cut or {}).get("rows")):
                out.append(f"{n}번 컷(themes) themes 가 비었고 rows 도 없습니다 — 테마 카드가 빈 채로 나옵니다.")
    elif role == "action":
        for k, ko in (("dont", "하지 말 것"), ("do", "할 것")):
            v = (cut or {}).get(k)
            if not isinstance(v, list) or not v:
                out.append(f"{n}번 컷(action) {k}({ko}) 는 1개 이상의 배열이어야 합니다 — 지금 {type(v).__name__}.")
    elif role == "signals":
        v = (cut or {}).get("signals")
        if not isinstance(v, list) or not v:
            out.append(f"{n}번 컷(signals) signals 는 1개 이상의 배열이어야 합니다 — 지금 {type(v).__name__}.")
    return out


def rotation_title_reversed(title: str) -> bool:
    t = str(title or "")
    i_in, i_out = t.find("받는 쪽"), t.find("빠지는 쪽")
    if i_in < 0:
        return False
    if i_out < 0:
        return True                      # '받는 쪽'만 있는 제목 = 방향 반대
    return i_in < i_out                  # 받는 쪽이 먼저 = 반대


# ── 본 검사 ──────────────────────────────────────────────────────────────
def validate(title: str, slot: str, script_text: str, model: dict | None) -> Result:
    r = Result(title=title, slot=slot)
    cuts = parse_script(script_text)
    if not cuts:
        r.fail("대본에서 컷을 하나도 찾지 못했습니다 — 컷 머리줄은 `[0~8초 · 훅 …]` 형식이어야 합니다.")
        return r

    mc = (model or {}).get("cuts") if isinstance(model, dict) else None
    mc = mc or []

    # (a) 컷 수 1:1
    if not model:
        r.fail(f"infographicModel 이 없습니다 — 대본 {len(cuts)}컷과 1:1로 맞춘 모델을 먼저 만들어 주세요.")
    elif not mc:
        r.fail(f"infographicModel.cuts 가 비어 있습니다 — 대본 {len(cuts)}컷과 1:1로 맞춰야 합니다.")
    elif len(mc) != len(cuts):
        r.fail(f"컷 수 불일치: 대본 {len(cuts)}컷 ≠ infographicModel {len(mc)}컷 — "
               f"3번째 슬라이드부터 그림이 한 칸씩 밀립니다.")

    # (f) 컷마다 자막·나레이션 한 줄
    for i, c in enumerate(cuts, 1):
        if c["sub_n"] > 1:
            r.fail(f"{i}번 컷에 자막이 {c['sub_n']}줄(자막2 금지) — 한 컷에 `자막:` 한 줄만.")
        elif c["sub_n"] == 0:
            r.fail(f"{i}번 컷에 `자막:` 줄이 없습니다.")
        if c["nar_n"] == 0:
            r.fail(f"{i}번 컷에 `나레이션:` 줄이 없습니다.")
        elif c["nar_n"] > 1:
            r.warn(f"{i}번 컷 나레이션이 {c['nar_n']}줄 — 컷당 2문장(45~60자) 권장.")

    # (d)(e)(h) 나레이션 숫자·시각·TTS 오독
    for i, c in enumerate(cuts, 1):
        for issue in narration_issues(c["nar"]):
            if issue.startswith("TTS 오독"):
                r.fail(f"{i}번 컷 나레이션 {issue}")
            else:
                r.fail(f"{i}번 컷 나레이션 {issue} — 화면이 숫자를 보여 주므로 해석만 말합니다.")

    # (b)(c) rotation 컷
    rot_idx = [i for i, c in enumerate(mc) if str((c or {}).get("role")) == "rotation"]
    if mc and not rot_idx:
        r.warn("infographicModel 에 rotation(머니무브) 컷이 없습니다 — 포맷상 머니무브가 없는 날이면 무시.")
    for i in rot_idx:
        c = mc[i] or {}
        n = i + 1
        kpi = c.get("kpi") or []
        if len(kpi) < 2:
            r.fail(f"{n}번 컷(rotation) 상단 KPI 가 {len(kpi)}개 — 왼쪽=약세 · 오른쪽=강세 2개가 필요합니다.")
        else:
            a, b = cut_rank(kpi[0] or {}), cut_rank(kpi[1] or {})
            if not (a == -1 and b == 1):
                r.fail(f"{n}번 컷(rotation) KPI 순서 위반: "
                       f"[{str((kpi[0] or {}).get('disp'))}, {str((kpi[1] or {}).get('disp'))}] — "
                       f"왼쪽=약세(음수) · 오른쪽=강세(양수) 순서여야 합니다(2열 카드와 같은 방향).")
        if rotation_title_reversed(c.get("title")):
            r.fail(f"{n}번 컷(rotation) 제목 '{c.get('title')}' — `빠지는 쪽 → 받는 쪽` 방향과 반대로 적혔습니다. "
                   f"제목·배너 화살표·2열 카드·KPI 는 모두 약세→강세 한 방향이어야 합니다.")
        if not str(c.get("title") or "").strip():
            r.fail(f"{n}번 컷(rotation) 제목이 비었습니다 — `빠지는 쪽 → 받는 쪽`.")

    # (g) role 별 필수 필드 — rows 만 채운 모델은 스튜디오에서 빈 카드가 된다
    for i, c in enumerate(mc):
        for e in role_field_issues(c or {}, i + 1):
            r.fail(e)

    # (i) role 별 데이터 구조 — 타입이 어긋나면 렌더러가 .map 에서 멈춰 카드가 통째로 백지가 된다(2026-12-03)
    for i, c in enumerate(mc):
        for e in role_shape_issues(c or {}, i + 1):
            r.fail(e)

    # rotation 이 있으면 모델 순서와 대본 컷 제목도 같은 방향인지 (대본 머리줄 힌트)
    for c in cuts:
        head = c["head"]
        if "rotation" in head:
            continue
        i_in, i_out = head.find("받는 쪽"), head.find("빠지는 쪽")
        if i_in >= 0 and i_out >= 0 and i_in < i_out:
            r.fail(f"대본 컷 머리줄 '{head[:40]}' 이 받는 쪽 → 빠지는 쪽 순서입니다 — `빠지는 쪽 vs 받는 쪽`으로.")

    return r


def load_bundle(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def pick_slot(data: dict, slot: str) -> tuple[str, str, dict | None] | None:
    """(제목, 대본, 모델) — slots[slot] 또는 weekend_news."""
    if slot == "weekend":
        node = data.get("weekend_news") or {}
        sh = node.get("shorts") or {}
        if not sh:
            return None
        return (f"{node.get('date') or ''} 주말뉴스", sh.get("script") or "",
                sh.get("infographicModel") or node.get("infographicModel"))
    node = (data.get("slots") or {}).get(slot) or {}
    sh = node.get("shorts") or {}
    if not sh:
        return None
    return (f"{node.get('date') or data.get('date') or ''} {SLOT_KO.get(slot, slot)}",
            sh.get("script") or "", sh.get("infographicModel") or node.get("infographicModel"))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="쇼츠 대본·인포그래픽 모델 사전 검증 게이트")
    ap.add_argument("--json", help="content_auto_latest.json 경로")
    ap.add_argument("--slot", default="all", help="pre | lunch | close | after | weekend | all")
    ap.add_argument("--script", help="쇼츠 대본 txt 경로(--model 과 함께)")
    ap.add_argument("--model", help="infographicModel JSON 경로(--script 와 함께)")
    ap.add_argument("--quiet", action="store_true", help="PASS 일 때 한 줄만 출력")
    args = ap.parse_args(argv)

    results: list[Result] = []

    if args.script:
        sp = Path(args.script)
        if not sp.exists():
            print(f"[입력 오류] 대본 파일이 없습니다: {sp}")
            return 2
        model = None
        if args.model:
            mp = Path(args.model)
            if not mp.exists():
                print(f"[입력 오류] 모델 파일이 없습니다: {mp}")
                return 2
            model = load_bundle(mp)
            if isinstance(model, dict) and "cuts" not in model:
                for k in ("infographicModel", "model"):
                    if isinstance(model.get(k), dict) and model[k].get("cuts"):
                        model = model[k]
                        break
        results.append(validate(sp.name, args.slot, sp.read_text(encoding="utf-8"), model))
    elif args.json:
        jp = Path(args.json)
        if not jp.exists():
            print(f"[입력 오류] 번들 파일이 없습니다: {jp}")
            return 2
        data = load_bundle(jp)
        slots = [s for s in SLOTS if pick_slot(data, s)] if args.slot == "all" else [args.slot]
        if not slots:
            print("[입력 오류] 검사할 슬롯이 없습니다.")
            return 2
        for s in slots:
            got = pick_slot(data, s)
            if not got:
                print(f"[SKIP] {s}: 아직 생성된 슬롯이 없습니다.")
                continue
            title, script_text, model = got
            res = validate(title, s, script_text, model)
            if s in ("pre", "after"):
                node = (data.get("slots") or {}).get(s) or {}
                blog_node = node.get("blog") or {}
                naver_text = str(blog_node.get("naver") or "").strip()
                if len(naver_text) < 300:
                    res.fail(
                        f"slots.{s}.blog.naver 가 비어 있거나 너무 짧습니다({len(naver_text)}자) — "
                        "스튜디오 [🟢 네이버 요약본] 버튼을 위해 naver_*.md 내용을 반드시 채워야 합니다."
                    )
            results.append(res)
        if not results:
            print("[입력 오류] 검사한 슬롯이 없습니다.")
            return 2
    else:
        ap.print_help()
        return 2

    bad = 0
    for r in results:
        tag = "PASS" if not r.errors else "FAIL"
        head = f"■ {r.title} [{r.slot}] — {tag}"
        if args.quiet and not r.errors:
            print(head)
            continue
        print(head)
        for e in r.errors:
            print(f"  ✗ {e}")
        for w in r.warnings:
            print(f"  ! {w}")
        if r.errors:
            bad += 1
    total = sum(len(r.errors) for r in results)
    warn = sum(len(r.warnings) for r in results)
    if bad:
        print(f"\n결과: FAIL — 위반 {total}건 · 경고 {warn}건 (수정 후 다시 실행하세요)")
        return 1
    print(f"\n결과: PASS — 위반 0건 · 경고 {warn}건")
    return 0


if __name__ == "__main__":
    sys.exit(main())
