#!/usr/bin/env python3
"""폭스시그널 텔레그램 인포그래픽 자동 생성·발송기
================================================================
시안 3종(reports/infographic_mockups)의 디자인을 그대로 쓰되, 내용은 매 실행 시점의
실측 데이터로 자동 바인딩한다. 더미·예시 숫자는 절대 넣지 않는다(없으면 그 칸을 뺀다).

  A형 (장전 07:45)  : 지표 4칸 + 대응 온도계 + 밤사이 변수 + 일정 + 시각
  B형 (점심 12:20 · 마감 16:15) : 테마 대금 바 + 수급 대결 + 받는/빠지는 + 관찰주
  C형 (애프터 20:10 · 주말 17:30) : 시장 뷰 3열 + 공시·재료 + 일정 + 시각

데이터 소스(전부 실측)
  · https://stock-dashboard-live-bice.vercel.app/api/stock-live   (지수·환율·선물·매크로)
  · /api/tabs-live                                               (야간선물·테마·수급후보·상한가·뉴스)
  · /api/index-chart?key=sox|nasdaq_fut|sp500_fut|usdkrw|wti|vix  (야후)
  · /api/macro-live, /api/econ-calendar                          (매크로·경제일정)
  · briefings/YYYY-MM-DD_HHMM.md                                 (확정 수급·상한가·DART 공시)

여우 마스코트(기본 합성)
  글자 없는(clean) 상황별 마스코트를 헤드라인 카드 오른쪽 구석에 자동으로 얹는다.
    · 장전 인사(hello)   official_1_clean.png  — 장전 슬롯에서 보합(±0.5%p 안)일 때
    · 상승·강세(bull)    official_2_clean.png  — 장세가 오를 때(장전 ±0.5%p / 장중 ±0.7% 넘음)
    · 관망·선별(watch)   season_2_clean.png    — 장중 보합(방향 없음)
    · 하락·주의(bear)    season_2_clean.png    — 장세가 내릴 때
  이미지는 알파 기준으로 잘라(여백 제거) 카드 높이 안에서만 확대되므로 텍스트·테두리를 가리지 않는다.
  --mascot {auto,hello,bull,watch,bear,none} 로 무드를 강제하거나 끌 수 있고,
  --content JSON의 MASCOT_MOOD 키로도 바꿀 수 있다.

웹 데이터 저장(기본 켜짐)
  생성된 PNG를 sd_live/public/data/infographic_latest.png · deploy_repo/data/infographic_latest.png 로
  원자적 교체 복사한다(블로그 본문·AI 스튜디오가 바로 첨부). --no-publish 로 끈다.

사용 예
  python3 scripts/generate_telegram_infographic.py --slot pre                 # PNG만 생성(드라이런)
  python3 scripts/generate_telegram_infographic.py --slot pre --send          # 생성 후 텔레그램 발송
  python3 scripts/generate_telegram_infographic.py --slot close --content x.json --send
  python3 scripts/generate_telegram_infographic.py --slot pre --dump-model m.json
  python3 scripts/generate_telegram_infographic.py --slot pre --mascot none --no-publish

--content JSON(선택): 브리핑을 쓴 에이전트가 서술형 문장만 덮어쓸 수 있는 층.
  최상위 키는 A/B/C 모델 필드와 같다(htitle, hl_title, hl_sub, thermo_cap, items[],
  chips[], vision[], picks[], view_a/b/c[], disc[], theme_note ...). 없으면 데이터에서 자동 생성.
  B형은 THEME_NOTES(테마별 1줄 이유) · DONT_LIST/DO_LIST(2단 행동 원칙) · SIGNALS(전환 신호 ①②)도 덮어쓸 수 있고,
  받는 쪽/빠지는 쪽은 ROTATION_SUMMARY(1줄 자금 이동) · ROTATION_GROUPS({in:[{tag,stocks,reason}], out:[...]})로 덮어쓴다.
  덮어쓰지 않은 항목은 실측값으로 자동 생성된다.

--dump-model JSON에는 B형의 theme_notes / dont_list / do_list / signals / rotation_summary /
  rotation_groups가 HTML 태그 없는 문장으로 들어가 쇼츠·블로그 대본 생성기가 인포그래픽과 같은
  숫자·같은 문장을 그대로 쓸 수 있다.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

def _workspace_root(start: Path) -> Path:
    """스크립트가 /workspace/scripts 심볼릭 링크로 불려도 워크스페이스(/workspace)를 찾는다."""
    p = start
    for _ in range(6):
        if (p / "sd_live").is_dir() and (p / "deploy_repo").is_dir():
            return p
        if p.parent == p:
            break
        p = p.parent
    return start


ROOT = _workspace_root(Path(__file__).resolve().parent)
MOCK = ROOT / "reports" / "infographic_mockups"
TPL = MOCK / "templates"
BUILD = MOCK / "_build"
BASE = "https://fox-api.hwen21c.workers.dev"
KST = timezone(timedelta(hours=9))
CHECKER = "https://hwen21c-tech.github.io/foxsignal-checker/"

SLOT_TYPE = {"pre": "a", "lunch": "b", "close": "b", "after": "c", "weekend": "c"}
SLOT_KO = {"pre": "장전", "lunch": "점심", "close": "정규마감", "after": "애프터", "weekend": "주말"}
SLOT_CUTOFF = {"pre": "0745", "lunch": "1220", "close": "1615", "after": "2010", "weekend": "2359"}

# ── 여우 마스코트(clean) · 웹 데이터 경로 ────────────────────────────────
MASCOT_DIR = ROOT / "downloads" / "_blog_fox_icons" / "clean"
# mood → (파일, 화면 라벨, 대체텍스트)
MASCOT_LIB = {
    "hello": ("official_1_clean.png", "장전 인사", "손 흔들어 인사하는 폭스시그널 여우"),
    "bull": ("official_2_clean.png", "상승·강세", "엄지척하는 폭스시그널 여우"),
    "watch": ("season_2_clean.png", "관망·선별", "안경 쓰고 관망하는 폭스시그널 여우"),
    "bear": ("season_2_clean.png", "하락·주의", "안경 쓰고 조심스레 지켜보는 폭스시그널 여우"),
}
LATEST_WEB_DIRS = (ROOT / "sd_live" / "public" / "data", ROOT / "deploy_repo" / "data")


# ────────────────────────────── utils ──────────────────────────────
def log(msg: str) -> None:
    print(msg, flush=True)


def pick_futures(fk: dict) -> dict:
    """B·C형(장중·마감) 슬롯의 선물 선택 — 낮에는 주간(정규) 선물을 쓴다.

    야간선물(06:00 마감)은 장전 슬롯의 기준이고, 12:20 점심·16:05 마감처럼 장중에 도는
    보고서에 그대로 쓰면 지수가 +4% 오른 날에도 '야간선물 +0.17%'가 찍혀 시세가 어긋난다.
    """
    day = fk.get("day") or {}
    night = fk.get("night") or {}
    phase = ((fk.get("session") or {}).get("phase") or "")
    if phase == "주간장" and day.get("ok") and day.get("price"):
        return day
    if phase == "야간장" and night.get("ok") and night.get("price"):
        return night
    if (fk.get("session") or {}).get("inSession") and day.get("ok") and day.get("price"):
        return day
    if night.get("ok") and night.get("price"):
        return night
    return day


def esc(s) -> str:
    return html.escape(str(s), quote=False)


def http_json(url: str, timeout: int = 30, retries: int = 2):
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "foxsignal-infographic/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            last = e
            if i < retries:
                continue
    log(f"  ! fetch 실패 {url} ({last})")
    return None


def fnum(v, digits: int = 2) -> str:
    if v is None:
        return "—"
    try:
        f = float(v)
    except (TypeError, ValueError):
        return "—"
    s = f"{abs(f):,.{digits}f}"
    return ("−" + s) if f < 0 else s


def pct_s(v) -> str:
    if v is None:
        return "—"
    f = float(v)
    return f"{'−' if f < 0 else '+'}{abs(f):.2f}%"


def arrow(v) -> str:
    if v is None:
        return "－"
    f = float(v)
    return "▲" if f > 0 else ("▼" if f < 0 else "－")


def cls_of(v) -> str:
    if v is None:
        return "flat"
    f = float(v)
    return "up" if f > 0 else ("down" if f < 0 else "flat")


def eok(won) -> str:
    """원 → '1조 5,345억'"""
    try:
        w = float(won or 0)
    except (TypeError, ValueError):
        return "—"
    jo = int(w // 1_0000_0000_0000)
    eokv = int(round((w - jo * 1_0000_0000_0000) / 1_0000_0000))
    if jo and eokv:
        return f"{jo}조 {eokv:,}억"
    if jo:
        return f"{jo}조"
    return f"{eokv:,}억"


def eok_from_str(s: str) -> str:
    """'-2조796억' / '+7,634억' → '−2조 796억' / '+7,634억'"""
    if not s:
        return "—"
    s = str(s).strip().replace("−", "-")
    sign = ""
    if s.startswith(("+", "-")):
        sign = "−" if s[0] == "-" else "+"
        s = s[1:]
    m = re.match(r"(?:([\d,]+)조)?\s*([\d,]*)?", s)
    jo = m.group(1) if m else None
    rest = m.group(2) if m else None
    if jo and rest:
        body = f"{int(jo.replace(',', ''))}조 {int(rest.replace(',', '')):,}억"
    elif jo:
        body = f"{int(jo.replace(',', ''))}조"
    else:
        body = f"{int((rest or '0').replace(',', '')):,}억"
    return sign + body


def date_label_kr(dt: datetime) -> str:
    wd = "월화수목금토일"[dt.weekday()]
    return f"{dt.month}/{dt.day}({wd})"


def mascot_mood(kind: str, slot: str, pct) -> str:
    """장세 → 마스코트 무드. 장전은 보합이면 '인사', 장중·마감은 보합이면 '관망(안경)'."""
    try:
        f = float(pct)
    except (TypeError, ValueError):
        return "hello" if slot == "pre" else "watch"
    strong = 0.5 if slot == "pre" else 0.7
    if f >= strong:
        return "bull"
    if f <= -strong:
        return "bear"
    return "hello" if slot == "pre" else "watch"


def pick_mascot(kind: str, slot: str, model: dict, forced: str = "auto") -> dict | None:
    """합성할 마스코트를 고른다. --mascot → content.MASCOT_MOOD → 장세 자동 순서."""
    want = (forced or "auto").strip().lower()
    if want == "auto":
        want = str(model.get("MASCOT_MOOD") or "").strip().lower() or "auto"
    if want in ("none", "off", "no", "false"):
        return None
    if want not in MASCOT_LIB:
        want = mascot_mood(kind, slot, model.get("_MASCOT_PCT"))
    fname, label, alt = MASCOT_LIB[want]
    return {"mood": want, "file": fname, "label": label, "alt": alt}


# ────────────────────────────── data collect ──────────────────────────────
def collect(now: datetime) -> dict:
    jobs = {
        "stock": f"{BASE}/api/stock-live",
        "tabs": f"{BASE}/api/tabs-live",
        "macro": f"{BASE}/api/macro-live",
        "econ": f"{BASE}/api/econ-calendar?country=USD&impact=high_medium",
        "sox": f"{BASE}/api/index-chart?key=sox",
        "nq": f"{BASE}/api/index-chart?key=nasdaq_fut",
        "es": f"{BASE}/api/index-chart?key=sp500_fut",
        "fx": f"{BASE}/api/index-chart?key=usdkrw",
    }
    out: dict = {}
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {k: ex.submit(http_json, u, 30) for k, u in jobs.items()}
        for k, f in futs.items():
            out[k] = f.result()
    out["us"] = fetch_us_closes()
    out["now"] = now
    out["briefings"] = load_briefings(now.date())
    return out


YAHOO_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=7d&interval=1d"

US_SECTORS = [
    ("XLK", "기술"), ("XLF", "금융"), ("XLE", "에너지"), ("XLV", "헬스케어"),
    ("XLI", "산업재"), ("XLY", "경기소비재"), ("XLP", "필수소비재"), ("XLU", "유틸리티"),
    ("XLB", "소재"), ("XLRE", "부동산"), ("XLC", "커뮤니케이션"),
]


def yahoo_last_bar(sym: str) -> dict | None:
    """일봉 마지막(=가장 최근 마감) 확정치 + 직전 종가 대비 등락률. 실패하면 None."""
    d = http_json(YAHOO_URL.format(sym=urllib.parse.quote(sym)), 20, 1)
    try:
        r = d["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        bars = [(t, c, h, l) for t, c, h, l in zip(r["timestamp"], q["close"], q["high"], q["low"]) if c]
        if len(bars) < 2:
            return None
        t, close, high, low = bars[-1]
        prev = bars[-2][1]
        pct = (close / prev - 1) * 100 if prev else None
        return {"symbol": sym, "name": r["meta"].get("shortName") or sym, "price": close,
                "prev": prev, "pct": pct, "high": high, "low": low,
                "barDate": datetime.fromtimestamp(t, KST).strftime("%m/%d")}
    except Exception:  # noqa: BLE001
        return None


def fetch_us_closes() -> dict:
    """06:00(KST) 미장 정규장 마감 확정치 + 미 섹터 ETF 등락."""
    syms = {"ixic": "^IXIC", "gspc": "^GSPC", "sox": "^SOX", "nvda": "NVDA"}
    out: dict = {"index": {}, "sectors": []}
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = {k: ex.submit(yahoo_last_bar, v) for k, v in syms.items()}
        sec_futs = {code: ex.submit(yahoo_last_bar, code) for code, _ in US_SECTORS}
        for k, f in futs.items():
            v = f.result()
            if v:
                out["index"][k] = v
        for code, ko in US_SECTORS:
            v = sec_futs[code].result()
            if v and v.get("pct") is not None:
                out["sectors"].append({"code": code, "name": ko, "pct": v["pct"]})
    return out


def load_briefings(day) -> list[dict]:
    files = sorted(ROOT.joinpath("briefings").glob(f"{day.isoformat()}_*.md"))
    out = []
    for p in files:
        m = re.search(r"_(\d{4})\.md$", p.name)
        if not m:
            continue
        out.append({"hm": m.group(1), "path": p, "text": p.read_text(encoding="utf-8", errors="ignore")})
    # 전일 브리핑(장전 슬롯에서 밤사이 확정 수급 참고용)
    if not out:
        prev = sorted(ROOT.joinpath("briefings").glob("*.md"))[-1:]
        for p in prev:
            m = re.search(r"_(\d{4})\.md$", p.name)
            out.append({"hm": m.group(1) if m else "0000", "path": p,
                        "text": p.read_text(encoding="utf-8", errors="ignore")})
    return out


def briefing_before(src: dict, cutoff: str) -> dict | None:
    cands = [b for b in src.get("briefings", []) if b["hm"] <= cutoff]
    return cands[-1] if cands else (src.get("briefings") or [None])[-1]


def briefing_with_supply(src: dict, cutoff: str) -> tuple[dict, str]:
    """확정 수급 줄이 있는 가장 최근 브리핑까지 거슬러 올라간다.

    수급 확정치는 장중에 갱신되지 않으므로, 마감 뒤에 쓴 0850 브리핑처럼 수급 서식이
    다른 경우 0730 브리핑의 확정치를 그대로 쓰는 편이 맞다(추정으로 채우지 않음).
    """
    cands = [b for b in src.get("briefings", []) if b["hm"] <= cutoff]
    latest = cands[-1] if cands else (src.get("briefings") or [None])[-1]
    parsed = [(b, parse_briefing(b.get("text"))) for b in reversed(cands or [])]
    got_latest = None
    for b, got in parsed:
        if not got.get("supply"):
            continue
        if got_latest is None:
            # 최신 브리핑의 수급 줄이 개인 항목 없이 파싱된 경우(예: 장중 브리핑 요약만 있는 날),
            # 개인까지 있는 같은 값의 앞 브리핑 줄로 채워 줄다리기 게이지가 0으로 찌그러지지 않게 한다.
            got_latest = (b, got)
            if (got.get("supply") or {}).get("indiv"):
                return got, b.get("hm", "")
            continue
        prev = got["supply"]
        base = (got_latest[1].get("supply") or {})
        if prev.get("indiv") and prev.get("foreign") == base.get("foreign") and prev.get("organ") == base.get("organ"):
            return got, b.get("hm", "")
    if got_latest:
        return got_latest[1], got_latest[0].get("hm", "")
    return parse_briefing((latest or {}).get("text")), (latest or {}).get("hm", "")


def parse_briefing(text: str | None) -> dict:
    """확정 수급·등락폭·상한가·DART 공시만 뽑는다(없으면 None 유지)."""
    r: dict = {}
    if not text:
        return r
    flat = re.sub(r"\*+", "", text)
    flat = flat.replace("−", "-")
    # '2조796억' 표기를 '20,796억'으로 정규화한다(조 단위를 못 읽어 코스닥 수급을 집는 버그 방지)
    def _to_eok(mm) -> str:
        sign = "-" if mm.group(1) == "-" else ("+" if mm.group(1) == "+" else "")
        jo = int(mm.group(2))
        man = int((mm.group(3) or "0").replace(",", "") or 0)
        return f"{sign}{jo * 10000 + man:,}억"
    flat = re.sub(r"([+-]?)(\d+)조\s*(\d[\d,]*)?억", _to_eok, flat)
    flat = re.sub(r"([+-]?)(\d+)조(?![\d,])", lambda mm: f"{mm.group(1)}{int(mm.group(2)) * 10000:,}억", flat)

    m = re.search(r"코스피\s*개인\s*([+-]?[\d,]+억)\s*/\s*외국인\s*([+-][\d,]+억)\s*/\s*기관\s*([+-][\d,]+억)", flat)
    if m:
        r["supply"] = {"indiv": m.group(1), "foreign": m.group(2), "organ": m.group(3)}
    else:
        # 형식이 다른 브리핑: '코스피' 줄 안에서 외국인·기관만이라도 집는다(개인은 비움)
        m_k = re.search(r"코스피[^\n]{0,60}?외국인\s*([+-][\d,]+억)[^\n]{0,40}?기관\s*([+-][\d,]+억)", flat)
        if m_k:
            r["supply"] = {"indiv": None, "foreign": m_k.group(1), "organ": m_k.group(2)}
        else:
            m = re.search(r"개인\s*([+-]?[\d,]+억).{0,12}외국인\s*([+-][\d,]+억).{0,12}기관\s*([+-][\d,]+억)", flat)
            if m:
                r["supply"] = {"indiv": m.group(1), "foreign": m.group(2), "organ": m.group(3)}

    m = re.search(r"선물\(코스피200\).{0,40}?외(?:국)?인\s*([+-][\d,]+)", flat)
    if m:
        r["fut_foreign"] = m.group(1)
    else:
        # 장중 브리핑 서식: "선물 개인 -1,647 / 외국인 -2,398 / 기관 +3,910계약"
        m = re.search(r"선물[^\n]{0,24}?개인\s*([+-]?[\d,]+억?)[^\n]{0,16}?외(?:국)?인\s*([+-][\d,]+)", flat)
        if m:
            r["fut_foreign"] = m.group(2)

    m = re.search(r"상승\s*([\d,]+)\s*/\s*하락\s*([\d,]+)", flat)
    if m:
        r["breadth"] = (m.group(1), m.group(2))

    m = re.search(r"상한가\s*(\d+)\s*종", flat)
    if m:
        r["upper_n"] = m.group(1)

    # DART 공시: "• **이름 — 내용 (16:09)**" 형태
    disc = []
    for line in text.splitlines():
        if "—" not in line and " - " not in line:
            continue
        if not re.search(r"\d{2}:\d{2}", line):
            continue
        if not line.lstrip().startswith(("•", "-", "*")):
            continue
        clean = re.sub(r"\*\*", "", line).strip(" •-*")
        mm = re.match(r"(.{2,30}?)\s*[—-]\s*(.{4,90}?)\s*\((\d{2}:\d{2})(?::\d{2})?\)\s*[:·\-—]?\s*(.*)$", clean)
        if not mm:
            mm = re.match(r"(.{2,30}?)\s*[—-]\s*(.{4,90}?)\s*\((\d{2}:\d{2})(?::\d{2})?\s*(.*)$", clean)
        if not mm:
            continue
        name, what, at = mm.group(1).strip(), mm.group(2).strip(), mm.group(3)
        low = (name + what).lower()
        if re.search(r"유상증자|무상감자|cb|전환사채|소송|가처분|희석", low):
            kind = "악재"
        elif re.search(r"자사주|자기주식|배당|소각|주주환원", low):
            kind = "주주환원"
        elif re.search(r"수주|공급계약|계약", low):
            kind = "수주"
        elif re.search(r"합병|분할|감자|주총|주주총회", low):
            kind = "구조"
        elif re.search(r"취득|출자|투자|증설", low):
            kind = "투자"
        else:
            continue
        if any(name == d["name"] for d in disc):
            continue
        detail = mm.group(4).strip(" :·-—)") if mm.lastindex and mm.lastindex >= 4 else ""
        if len(detail) > 190:
            cut = detail.rfind("다.", 0, 190)
            detail = detail[: cut + 1] if cut > 60 else detail[:187].rstrip() + "…"
        disc.append({"name": name, "what": what, "at": at, "kind": kind, "line": detail})
        if len(disc) >= 5:
            break
    if disc:
        r["disc"] = disc
    return r


# ────────────────────────────── shared pieces ──────────────────────────────
def catalyst_tag(title: str) -> str:
    """뉴스 제목으로 밤사이 재료 성격을 분류(실적·관세·통화·지정학·공시)."""
    t = title or ""
    if re.search(r"실적|어닝|매출|영업이익|가이던스", t):
        return "실적"
    if re.search(r"관세|무역|수출규제|제재|환율전쟁", t):
        return "관세"
    if re.search(r"연준|FOMC|금리|인상|인하|통화정책", t):
        return "통화"
    if re.search(r"전쟁|지정학|중동|대만|북한|분쟁", t):
        return "지정학"
    if re.search(r"공시|수주|계약|인수|합병|유상증자", t):
        return "공시"
    return "이슈"


def kpi_card(label, value, chg, sub, cls) -> str:
    return (f'<div class="kpi {cls}"><div class="lbl">{label}</div>'
            f'<div class="num">{esc(value)}</div><div class="chg">{esc(chg)}</div>'
            f'<div class="sub">{esc(sub)}</div></div>')


def item_block(kind, badge, title, body) -> str:
    kind = kind if kind in ("warn", "good", "flow", "macro") else "flow"
    return (f'<div class="item {kind}"><div class="rail"></div><div class="body">'
            f'<span class="badge {kind}">{esc(badge)}</span><h4>{title}</h4><p>{body}</p></div></div>')


def chip(date_line, time_line, title, sub, hot=False) -> str:
    cls = "chip hot" if hot else "chip"
    return (f'<div class="{cls}"><div class="d">{esc(date_line)}<br>{esc(time_line)}</div>'
            f'<div class="t">{title}<br>{esc(sub)}</div></div>')


def econ_chips(econ, limit=6) -> list[str]:
    out = []
    if not econ:
        return out
    for it in econ.get("items", []):
        if it.get("isPast"):
            continue
        d = it.get("dateKst", "")
        try:
            dt = datetime.strptime(d, "%Y-%m-%d")
            dl = date_label_kr(dt)
        except Exception:  # noqa: BLE001
            dl = d
        fc, pv = it.get("forecast") or "", it.get("previous") or ""
        sub = f"예 {fc}" if fc else (f"이전 {pv}" if pv else "발표")
        if fc and pv:
            sub = f"예 {fc} · 이전 {pv}"
        title = esc(it.get("title", ""))
        if it.get("impact") == "High":
            title = f"<b>{title}</b>"
        out.append(chip(dl, it.get("timeKst", ""), title, sub, hot=(it.get("impact") == "High")))
        if len(out) >= limit:
            break
    return out


# ────────────────────────────── A형 (장전) ──────────────────────────────
def build_a(src: dict, content: dict, now: datetime) -> dict:
    # ── --content 전용 키: 줄다리기(힘 대결)·시나리오 3갈래 (없으면 해당 섹션을 통째로 생략) ──
    content = dict(content or {})
    forces_bull = _coerce_bullets(content.pop("FORCES_BULL", None)) or []
    forces_bear = _coerce_bullets(content.pop("FORCES_BEAR", None)) or []
    forces_note = str(content.pop("FORCES_NOTE", "") or "").strip()
    scenarios = _coerce_scenarios(content.pop("SCENARIOS", None))

    stock = src.get("stock") or {}
    tabs = src.get("tabs") or {}
    macro = src.get("macro") or {}
    econ = src.get("econ") or {}
    us = src.get("us") or {}
    usi = us.get("index") or {}
    sectors = us.get("sectors") or []
    soxq = ((src.get("sox") or {}).get("quote") or {})
    nqq = ((src.get("nq") or {}).get("quote") or {})
    fxq = ((src.get("fx") or {}).get("quote") or {})

    idx = {i["key"]: i for i in stock.get("indices", []) if i.get("key")}
    kospi = idx.get("KOSPI") or {}
    kosdaq = idx.get("KOSDAQ") or {}

    fk = tabs.get("futuresKis") or {}
    night = fk.get("night") or {}
    day_f = fk.get("day") or {}
    fut = night if night.get("ok") and night.get("price") else day_f
    fut_is_night = fut is night
    fut_name = "코스피200 야간선물" if fut_is_night else "코스피200 선물"
    k200 = fut.get("kospi200") or day_f.get("kospi200")
    sess = ((fk.get("session") or {}).get("phase") or "")
    closed = sess not in ("야간장",) or not (fk.get("session") or {}).get("inSession")

    vix = next((m for m in (macro.get("items") or []) if m.get("key") == "vix"), {})
    br = parse_briefing((briefing_before(src, SLOT_CUTOFF["pre"]) or {}).get("text"))

    # ── 미국 정규장 마감(06:00 KST) 4칸 ──
    us_cards = []
    for key, label in (("ixic", "나스닥"), ("gspc", "S&amp;P500"), ("sox", "반도체(SOX)"), ("nvda", "엔비디아")):
        v = usi.get(key)
        if not v or v.get("price") is None:
            continue
        us_cards.append(kpi_card(f"{label}<br>(06:00 마감)", fnum(v["price"]),
                                 f"{arrow(v.get('pct'))} {pct_s(v.get('pct'))}",
                                 f"전일 {fnum(v.get('prev'))}", cls_of(v.get("pct"))))
    if not us_cards and soxq.get("price"):
        us_cards.append(kpi_card("반도체(SOX)<br>(마감)", fnum(soxq["price"]),
                                 f"{arrow(soxq.get('changePct'))} {pct_s(soxq.get('changePct'))}",
                                 f"고 {fnum(soxq.get('dayHigh'))}", cls_of(soxq.get("changePct"))))

    # ── 한국·야간선물·환율 4칸 ──
    kr_cards = []
    if kospi.get("price"):
        kr_cards.append(kpi_card("코스피<br>(전일 마감)", fnum(kospi["price"]),
                                 f"{arrow(kospi.get('changePct'))} {pct_s(kospi.get('changePct'))}",
                                 f"고 {fnum(kospi.get('high'))}", cls_of(kospi.get("changePct"))))
    if fut.get("price"):
        kr_cards.append(kpi_card(f"{fut_name}<br>({'06:00 마감' if closed else '실시간'})", fnum(fut["price"]),
                                 f"{arrow(fut.get('changePct'))} {pct_s(fut.get('changePct'))}",
                                 f"저 {fnum(fut.get('low'))}", cls_of(fut.get("changePct"))))
    if nqq.get("price"):
        kr_cards.append(kpi_card("나스닥100<br>선물", fnum(nqq["price"]),
                                 f"{arrow(nqq.get('changePct'))} {pct_s(nqq.get('changePct'))}",
                                 "야후 · 실시간", cls_of(nqq.get("changePct"))))
    if fxq.get("price"):
        kr_cards.append(kpi_card("원/달러<br>환율", fnum(fxq["price"]),
                                 f"{arrow(fxq.get('change'))} {fnum(abs(float(fxq.get('change') or 0)))}원",
                                 f"고 {fnum(fxq.get('dayHigh'))}", cls_of(fxq.get("change"))))
    if not kr_cards:
        raise SystemExit("A형: 한국 지수·선물·환율을 하나도 받지 못했습니다(네트워크 확인).")

    # ── 온도계 ──
    score = 0.0
    if fut.get("changePct") is not None:
        score += float(fut["changePct"]) * 1.0
    sox_pct = (usi.get("sox") or {}).get("pct")
    if sox_pct is None and soxq.get("changePct") is not None:
        sox_pct = soxq["changePct"]
    if sox_pct is not None:
        score += float(sox_pct) * 0.30
    if score >= 0.5:
        verdict, caret, act = "적극", 14, 1
    elif score >= -0.5:
        verdict, caret, act = "선별", 50, 2
    else:
        verdict, caret, act = "관망", 82, 3

    def us_name(key, fallback="반도체"):
        return {"ixic": "나스닥", "gspc": "S&amp;P500", "sox": fallback, "nvda": "엔비디아"}.get(key, key)

    # ── 헤드라인 ──
    kp, kpc = fnum(kospi.get("price")), pct_s(kospi.get("changePct"))
    fp, fpc = fnum(fut.get("price")), pct_s(fut.get("changePct"))
    ix = usi.get("ixic") or {}
    sx = usi.get("sox") or {}
    nv = usi.get("nvda") or {}
    hl_title_auto = (f"간밤 나스닥 {pct_s(ix.get('pct'))} · 반도체 {pct_s(sx.get('pct'))} — "
                     f"오늘 아침 야간선물 {fp}({fpc})")
    if not usi:
        hl_title_auto = f"어제 코스피 {kp}({kpc}) 마감 — 밤사이 야간선물은 {fp}({fpc})"

    parts = []
    if usi:
        bits = []
        if ix.get("price"):
            bits.append(f"나스닥 <b>{fnum(ix['price'])}({pct_s(ix.get('pct'))})</b>")
        if sx.get("price"):
            bits.append(f"반도체 <b>{fnum(sx['price'])}({pct_s(sx.get('pct'))})</b>")
        if nv.get("price"):
            bits.append(f"엔비디아 <b>{fnum(nv['price'])}({pct_s(nv.get('pct'))})</b>")
        parts.append("06:00 마감한 미장은 " + " · ".join(bits) + "였습니다.")
    if fut.get("price"):
        parts.append(f'밤사이 {fut_name}은 <span class="hl-mark">{fp}({fpc})</span>까지 움직였습니다'
                     f"(고 {fnum(fut.get('high'))} · 저 {fnum(fut.get('low'))}).")
    if kospi.get("price"):
        parts.append(f"전일 코스피는 <b>{kp}({kpc})</b>로 마감했습니다.")
    if br.get("supply"):
        s = br["supply"]
        parts.append(f"확정 수급은 <b>외인 {eok_from_str(s['foreign'])}·기관 {eok_from_str(s['organ'])}</b>"
                     f"(개인 {eok_from_str(s['indiv'])})입니다.")
    hl_sub_auto = " ".join(parts) or "실측 데이터 수집 결과입니다."

    # ── 섹터 머니무브 스트립 ──
    def money_row(name, pct, tag, up=True):
        return (f'<div class="mrow"><span class="nm">{esc(name)}</span>'
                f'<span class="pc">{pct_s(pct)}</span><span class="amt">{esc(tag)}</span></div>')

    money_in, money_out, money_note = "", "", ""
    if sectors:
        up_s = sorted([x for x in sectors if x["pct"] > 0], key=lambda x: -x["pct"])[:3]
        dn_s = sorted([x for x in sectors if x["pct"] < 0], key=lambda x: x["pct"])[:3]
        money_in = "".join(money_row(x["name"], x["pct"], x["code"]) for x in up_s) or \
            '<div class="empty">상승 섹터 없음</div>'
        money_out = "".join(money_row(x["name"], x["pct"], x["code"]) for x in dn_s)
        if not money_out:
            weakest = min(sectors, key=lambda x: x["pct"])
            money_out = (f'<div class="empty">하락 섹터 없음 — 11개 섹터 전부 상승<br>'
                         f'가장 약한 곳은 {esc(weakest["name"])} {pct_s(weakest["pct"])}</div>')
        money_note = ("미국 11개 섹터 ETF(SPDR) 06:00 마감 등락 — 지수가 빠져도 돈이 남은 섹터와 빠진 섹터입니다. "
                      "야후 파이낸스 실측.")
    else:
        th = sorted([t for t in (tabs.get("themes") or []) if t.get("avgPct") is not None], key=lambda t: -float(t["avgPct"]))
        for t in th[:3]:
            money_in += money_row(t["name"], t["avgPct"], t.get("sumValueText", ""))
        neg = [t for t in th if float(t["avgPct"]) < 0][:3]
        for t in neg:
            money_out += money_row(t["name"], t["avgPct"], t.get("sumValueText", ""))
        if not money_out:
            money_out = '<div class="empty">하락 테마 없음 — 전 테마 상승</div>'
        money_note = "미국 섹터 ETF를 받지 못해 전일 국내 테마 등락률로 대체했습니다."

    # ── 밤사이 재료 ──
    items = []
    if usi:
        rows = []
        if sx.get("price"):
            rows.append(f"반도체 <b>{fnum(sx['price'])}({pct_s(sx.get('pct'))})</b>")
        if usi.get("gspc", {}).get("price"):
            g = usi["gspc"]
            rows.append(f"S&amp;P500 <b>{fnum(g['price'])}({pct_s(g.get('pct'))})</b>")
        if nv.get("price"):
            rows.append(f"엔비디아 <b>{fnum(nv['price'])}({pct_s(nv.get('pct'))})</b>")
        body = " · ".join(rows)
        hl = []
        if sx.get("high"):
            hl.append(f"반도체 고 {fnum(sx['high'])} / 저 {fnum(sx['low'])}")
        if nv.get("high"):
            hl.append(f"엔비디아 고 {fnum(nv['high'])} / 저 {fnum(nv['low'])}")
        if hl:
            body += "<br>" + " · ".join(hl)
        if vix.get("value"):
            body += f" · VIX <b>{fnum(vix.get('value'))}</b>({pct_s(vix.get('changePct'))})"
        items.append(item_block("warn", "미장", "06:00 미장 마감 — " +
                                " · ".join([f"{us_name(k)} {pct_s((usi.get(k) or {}).get('pct'))}"
                                            for k in ("ixic", "gspc", "sox", "nvda") if usi.get(k)]), body))
    if fut.get("price"):
        basis = fut.get("marketBasis")
        body = (f"현물(코스피200) {fnum(k200)} 대비 <b>{fnum(basis)}p</b> · 거래량 {fnum(fut.get('volume'), 0)}계약 · "
                f"미결제 {fnum(fut.get('openInterest'), 0)}<br>"
                f"고 {fnum(fut.get('high'))} / 저 {fnum(fut.get('low'))} · {esc(fut.get('code',''))} "
                f"(만기 {esc((fk.get('contract') or {}).get('expiry',''))})"
                + (" · 06:00 야간장 종료" if closed else ""))
        items.append(item_block("macro", "야간선물", f"{fut_name} {fp}({fpc})", body))

    def _news_rank(n):
        lvl = {"상": 3, "중": 2, "참고": 1}.get(n.get("impactLevel") or "", 0)
        return (lvl, len(n.get("matchedThemes") or []), len(n.get("beneficiaryStocks") or []))

    for n in sorted(tabs.get("news") or [], key=_news_rank, reverse=True)[:2]:
        direction = n.get("impactDirection") or ""
        kind = "good" if "호재" in direction else ("warn" if "악재" in direction else "flow")
        tag = catalyst_tag(n.get("title", ""))
        raw = (n.get("summary") or "").strip()
        if len(raw) > 110:
            cut = max(raw.rfind("다.", 0, 110), raw.rfind("…", 0, 110))
            raw = raw[: cut + 1] if cut > 40 else raw[:107].rstrip() + "…"
        summ = esc(raw)
        body = f"{summ}<br><span style='color:#94A3B8'>{esc(n.get('press',''))} {esc(n.get('time',''))}</span>"
        items.append(item_block(kind, tag, esc((n.get("title") or "")[:78]), body))

    if br.get("supply"):
        s = br["supply"]
        pair = ""
        try:
            if float(s["foreign"].replace(",", "").replace("억", "")) > 0 and float(s["organ"].replace(",", "").replace("억", "")) > 0:
                pair = " 쌍매수"
        except Exception:  # noqa: BLE001
            pass
        body = (f"개인 <b>{eok_from_str(s['indiv'])}</b>"
                + (f" · 선물 외인 <b>{esc(br.get('fut_foreign'))}계약</b>" if br.get("fut_foreign") else "")
                + "<br>이 방향이 09:00 이후에도 유지되는지가 관망→선별 전환의 조건입니다.")
        items.append(item_block("flow", "수급", f"외인 {eok_from_str(s['foreign'])} · 기관 {eok_from_str(s['organ'])}{pair}", body))
    if not items:
        items.append(item_block("flow", "안내", "밤사이 변수 데이터 미수집", "실시간 소스 응답이 없어 이 칸은 비웠습니다."))

    # ── 일정 ──
    chips = econ_chips(econ, 5)
    exp = (fk.get("contract") or {}).get("expiry")
    if exp:
        try:
            dt = datetime.strptime(exp, "%Y-%m-%d")
            if 0 <= (dt.date() - now.date()).days <= 21:
                chips.append(chip(date_label_kr(dt), "만기", "<b>코스피200 선물·옵션 만기</b>",
                                  f"{esc(fut.get('code',''))} 동시만기", hot=True))
        except Exception:  # noqa: BLE001
            pass
    if not chips:
        chips.append(chip("—", "—", "일정 데이터 미수집", "경제 캘린더 응답 없음"))

    # ── 시각 ──
    vision = []
    if kospi.get("price"):
        close, op = float(kospi["price"]), float(kospi.get("open") or 0)
        line = f"지킬 선은 전일 종가 <b>{fnum(close)}</b>"
        if op:
            line += f"과 전일 시가 <b>{fnum(op)}</b>"
        line += "입니다."
        if op:
            line += f" 종가 아래에서 시작하면 갭 50%인 <b>{fnum(round(close - (close - op) * 0.5, 2))}</b> → 시가 {fnum(op)} 순서로 봅니다."
        vision.append(line)
    if fut.get("price"):
        vision.append(f"{fut_name} <b>{fp}({fpc})</b>는 추격 신호가 아니라 <b>갭 크기 확인</b> 신호입니다. "
                      f"09:00 시초가가 이 값을 이미 반영했는지가 첫 판단입니다.")
    if usi:
        weakest = min(sectors, key=lambda x: x["pct"]) if sectors else None
        strongest = max(sectors, key=lambda x: x["pct"]) if sectors else None
        if strongest and weakest:
            vision.append(f"미장에서 돈이 남은 곳은 <b>{esc(strongest['name'])} {pct_s(strongest['pct'])}</b>, "
                          f"빠진 곳은 <b>{esc(weakest['name'])} {pct_s(weakest['pct'])}</b>입니다. "
                          f"오늘 국내도 같은 축으로 순환하는지 봅니다.")
        else:
            vision.append(f"미장 반도체 <b>{pct_s(sx.get('pct'))}</b>가 오늘 아침 반도체·AI 축 갭 출발 폭을 정합니다.")
    if br.get("supply"):
        vision.append(f"외인 {eok_from_str(br['supply']['foreign'])}·기관 {eok_from_str(br['supply']['organ'])}의 방향이 "
                      f"오전에도 이어지는지가 오늘의 유일한 수급 질문입니다.")
    if br.get("disc"):
        vision.append(f"전일 장 마감 후 공시 {len(br['disc'])}건(자사주·유증 등)은 시초가에 이미 반영됐는지부터 확인합니다.")
    if not vision:
        vision.append("실측 소스 응답이 없어 시각 문장을 만들지 못했습니다.")

    us_kp = " · ".join([f"{us_name(k).replace('&amp;','&')} {fnum((usi.get(k) or {}).get('price'))}({pct_s((usi.get(k) or {}).get('pct'))})"
                        for k in ("ixic", "sox", "nvda") if usi.get(k)])
    caption_kpis = " · ".join(filter(None, [
        f"코스피 {kp} ({kpc})" if kospi.get("price") else "",
        f"외인 {eok_from_str(br['supply']['foreign'])}" if br.get("supply") else "",
        f"기관 {eok_from_str(br['supply']['organ'])}" if br.get("supply") else "",
    ]))

    # ── 오늘 장의 줄다리기: 받쳐 주는 힘 vs 누르는 힘 ──
    def _fcol(cls: str, title: str, arr: list[str]) -> str:
        if arr:
            lis = "".join(f"<li>{x}</li>" for x in arr[:3])
        else:
            lis = '<li class="na">이 칸은 비워 뒀습니다 — 오늘 살아 있는 힘이 없습니다.</li>'
        return f'<div class="fcol {cls}"><div class="ft">{title}</div><ul>{lis}</ul></div>'

    forces_block = ""
    if forces_bull or forces_bear:
        forces_block = (
            '<div class="card">'
            '<div class="sect-title"><span class="em">🤝</span>오늘 장의 줄다리기'
            '<span class="sect-note">받쳐 주는 힘 vs 누르는 힘</span></div>'
            '<div class="forces">'
            + _fcol("bull", "🛡️ 받쳐 주는 힘", forces_bull)
            + '<div class="vs"><span>VS</span></div>'
            + _fcol("bear", "⚡ 누르는 힘", forces_bear)
            + '</div>'
            + (f'<div class="mini-note">{forces_note}</div>' if forces_note else "")
            + '</div>'
        )

    # ── 오늘 시나리오 3갈래 (기본·아래·위 — 확률·지수 구간·조건) ──
    scen_block, scen_cap = "", ""
    if scenarios:
        rows, caps = [], []
        for i, s in enumerate(scenarios[:3]):
            cls, lab = _scen_kind(s.get("label") or "", i)
            prob = s.get("prob")
            if isinstance(prob, (int, float)):
                ptxt = f"{prob:g}%"
            else:
                ptxt = str(prob or "").strip()
                if ptxt and not ptxt.endswith("%"):
                    ptxt += "%"
            rng = str(s.get("range") or "").strip()
            cond = str(s.get("cond") or "").strip()
            rows.append(
                f'<div class="scen-row {cls}">'
                f'<div class="sk"><b>{esc(lab)}</b></div>'
                f'<div class="sb"><div class="sh"><span class="rg">{esc(rng)}</span>'
                f'<span class="pb">{esc(ptxt)}</span></div>'
                + (f'<div class="cd">{cond}</div>' if cond else "")
                + '</div></div>')
            caps.append(" ".join(x for x in (lab, ptxt, rng) if x))
        prob_nums = [s.get("prob") for s in scenarios[:3]]
        ptot = sum(p for p in prob_nums if isinstance(p, (int, float)))
        base_note = (f"확률 합 {ptot:g}% · " if all(isinstance(p, (int, float)) for p in prob_nums) else "")
        scen_block = (
            '<div class="card">'
            '<div class="sect-title"><span class="em">🎯</span>오늘 시나리오 3갈래'
            '<span class="sect-note">확률 · 코스피 구간 · 조건</span></div>'
            '<div class="scen">' + "".join(rows) + '</div>'
            f'<div class="mini-note">{base_note}구간은 장전 분석 기준입니다. 09:00 시초가가 구간을 벗어나면 '
            '가장 가까운 시나리오로 재판정하고 대응을 바꿉니다.</div>'
            '</div>'
        )
        scen_cap = "🎯 " + " · ".join(caps)

    model = {
        "TITLE": "폭스시그널 · 장전 시황 브리핑",
        "KICKER": "FOX SIGNAL · PRE-MARKET",
        "HTITLE": f"미장 반도체 {pct_s(sx.get('pct') if sx else sox_pct)}<br>"
                  f"{'시초 갭 하락 경계' if (fut.get('changePct') or 0) < -1 else ('시초 갭 상승 출발' if (fut.get('changePct') or 0) > 1 else '보합 출발 예상')}",
        "DATE_LINE": date_label_kr(now),
        "BASIS_LINE": f"{now.strftime('%H:%M')} 기준",
        "HL_TITLE": esc(hl_title_auto),
        "HL_SUB": hl_sub_auto,
        "SECT1": "지금 시장 온도",
        "SECT1_NOTE": f"{now.strftime('%m/%d %H:%M')} 실측",
        "US_GROUP": "미국 정규장 마감 · 06:00 KST 확정",
        "US_KPIS": "".join(us_cards),
        "KR_GROUP": "한국 · 야간선물 · 환율",
        "KR_KPIS": "".join(kr_cards),
        "KPI_CARDS": "".join(us_cards + kr_cards),
        "CAPTION_KPIS": caption_kpis,
        "CAPTION_SCEN": scen_cap,
        # 마스코트 무드 판단용 — 장전은 밤사이 선물 등락이 그날의 방향이다
        "_MASCOT_PCT": (fut.get("changePct") if fut.get("price") else kospi.get("changePct")),
        "FORCES_BLOCK": forces_block,
        "SCEN_BLOCK": scen_block,
        "VERDICT": verdict,
        "CARET": caret,
        "CLS1": " on" if act == 1 else "",
        "CLS2": " on" if act == 2 else "",
        "CLS3": " on" if act == 3 else "",
        "LCLS1": "on" if act == 1 else "",
        "LCLS2": "on" if act == 2 else "",
        "LCLS3": "on" if act == 3 else "",
        "THERMO_CAP": (f"야간선물 {fpc}·반도체 {pct_s(sx.get('pct') if sx else sox_pct)}를 반영했습니다. "
                       + ("09:00 시초 갭을 그대로 받지 않고 확인 후 대응하는 자리입니다." if act == 3 else
                          "시초 방향과 외인 수급을 확인한 뒤 대응하는 자리입니다.")),
        "SECT_MONEY": "빠지는 쪽 → 받는 쪽",
        "SECT_MONEY_NOTE": "06:00 미장 마감 · 섹터 ETF",
        "MONEY_IN": money_in,
        "MONEY_OUT": money_out,
        "MONEY_NOTE": money_note,
        "SECT2": "밤사이 핵심 재료",
        "SECT2_NOTE": f"{now.strftime('%H:%M')} 실측 · 실적·관세·돌발",
        "ITEMS": "".join(items),
        "SECT3": "오늘·이번 주 일정",
        "SECT3_NOTE": "KST",
        "CHIPS": "".join(chips),
        "VISION": "".join(f"<li>{v}</li>" for v in vision),
        "FOOT": (f"자료: 야후 파이낸스(미장 06:00 마감·섹터 ETF) · KIS 국내선물옵션(야간장) · 네이버·KRX 지수 · "
                 f"ForexFactory 경제캘린더 · 브리핑 확정 수치<br>"
                 f"생성 {now.strftime('%Y-%m-%d %H:%M')} KST · 과거 사례는 참고이며 미래 수익을 보장하지 않습니다."),
    }
    model.update(content)
    return model


# ────────────────────────────── B형 (점심·마감) ──────────────────────────────
def _short(s, n: int = 34) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def strip_tags(s) -> str:
    """HTML 태그를 걷어낸 순수 문장 — 쇼시 대본기가 그대로 읽을 수 있게."""
    t = re.sub(r"<[^>]+>", "", str(s or ""))
    return re.sub(r"\s+", " ", t).strip()


def _coerce_bullets(v) -> list[str] | None:
    """content JSON의 DONT_LIST/DO_LIST — 문자열 리스트나 {text: ...} 둘 다 받아준다."""
    if v is None:
        return None
    if isinstance(v, str):
        return [v]
    out = []
    for x in (v or []):
        if isinstance(x, dict):
            x = x.get("text") or x.get("note") or x.get("body") or ""
        x = str(x).strip()
        if x:
            out.append(x)
    return out


def _coerce_scenarios(v) -> list[dict]:
    """content JSON의 SCENARIOS — {label,prob,range,cond} dict 또는 [라벨, 확률, 구간, 조건] 리스트 모두 받는다.

    기본·아래·위 세 갈래를 그대로 받아 오늘 장 시나리오 표로 뿌린다. 값이 없으면 빈 리스트(=섹션 생략).
    """
    if not v:
        return []
    out = []
    for i, x in enumerate(v if isinstance(v, (list, tuple)) else [v]):
        if isinstance(x, dict):
            label = str(x.get("label") or x.get("name") or x.get("kind") or x.get("case") or "").strip()
            prob = x.get("prob", x.get("pct", x.get("probability")))
            rng = str(x.get("range") or x.get("zone") or x.get("band") or x.get("box") or "").strip()
            cond = str(x.get("cond") or x.get("condition") or x.get("note") or x.get("body") or "").strip()
        elif isinstance(x, (list, tuple)) and len(x) >= 3:
            label, prob, rng = str(x[0]).strip(), x[1], str(x[2]).strip()
            cond = str(x[3]).strip() if len(x) > 3 else ""
        else:
            continue
        if not (label or rng or prob):
            continue
        out.append({"label": label, "prob": prob, "range": rng, "cond": cond})
    return out


def _scen_kind(label: str, idx: int) -> tuple[str, str]:
    """시나리오 라벨 → (CSS 클래스, 표시 라벨). 기본=오렌지, 아래=파랑, 위=빨강."""
    lab = (label or "").strip()
    low = lab.lower()
    if any(k in lab for k in ("기본", "중심", "유지")) or "base" in low or "main" in low:
        return "base", lab or "기본"
    if any(k in lab for k in ("아래", "하락", "이탈", "약세")) or "down" in low or "bear" in low:
        return "down", lab or "아래"
    if any(k in lab for k in ("위", "상승", "돌파", "강세")) or "up" in low or "bull" in low:
        return "up", lab or "위"
    return ("base", lab or "기본") if idx == 0 else (("down", lab or "아래") if idx == 1 else ("up", lab or "위"))


def _coerce_theme_notes(v, base: list[dict]) -> list[dict]:
    """content JSON의 THEME_NOTES — {테마: 이유} dict, 문자열 리스트, {name,note} 리스트 모두 지원."""
    if v is None:
        return base
    names = [x.get("name", "") for x in base]
    if isinstance(v, dict):
        # 키로 준 테마만 갈아끼우고, 빠진 테마는 자동 생성 이유를 그대로 둔다
        out = []
        for i, n in enumerate(names):
            note = str(v.get(n, "") or "").strip()
            if not note and i < len(base):
                note = base[i].get("note", "")
            out.append({"name": n, "note": note})
        return out or base
    out = []
    for i, x in enumerate(v or []):
        if isinstance(x, dict):
            out.append({"name": str(x.get("name") or (names[i] if i < len(names) else "")),
                        "note": str(x.get("note") or x.get("text") or "")})
        elif i < len(names):
            out.append({"name": names[i], "note": str(x)})
    return out or base


def _coerce_signals(v, base: list[dict]) -> list[dict]:
    """content JSON의 SIGNALS — {label,cond,meaning} 또는 [조건, 의미] 2개짜리 리스트도 받는다."""
    if v is None:
        return base
    out = []
    for i, x in enumerate(v or []):
        no = "①②③④"[i] if i < 4 else str(i + 1)
        if isinstance(x, dict):
            out.append({"no": no, "label": str(x.get("label") or x.get("title") or ""),
                        "cond": str(x.get("cond") or x.get("condition") or x.get("text") or ""),
                        "meaning": str(x.get("meaning") or x.get("read") or x.get("body") or "")})
        elif isinstance(x, (list, tuple)) and len(x) >= 2:
            # [조건, 읽는 법] 2개짜리 — label을 비워 제목과 조건이 중복되지 않게 한다
            out.append({"no": no, "label": "", "cond": str(x[0]), "meaning": str(x[1])})
        else:
            out.append({"no": no, "label": "", "cond": str(x), "meaning": ""})
    return out or base


def _num(v):
    """'+6,885' / '-20,796억' → float. 못 읽으면 None."""
    try:
        return float(str(v).replace(",", "").replace("억", "").replace("계약", "").replace("+", "").strip())
    except (TypeError, ValueError):
        return None


def regime_of(pct) -> str:
    """장세 4분면 — 급락/약세/보합/강세 (코스피 당일 등락률)."""
    try:
        f = float(pct)
    except (TypeError, ValueError):
        return "보합"
    if f <= -1.5:
        return "급락"
    if f <= -0.3:
        return "약세"
    if f < 0.3:
        return "보합"
    return "강세"


def build_theme_notes(themes: list[dict], news: list[dict]) -> list[dict]:
    """테마 대금 바 아래 '왜 돈이 몰렸는지' 1줄 — 실측 대장·확산도 기반(지어내지 않음)."""
    out = []
    for t in themes:
        name = t.get("name") or ""
        stocks = [x for x in (t.get("stocks") or []) if x.get("changePct") is not None]
        lead = max(stocks, key=lambda x: float(x.get("value") or 0)) if stocks else None
        rise, fall = t.get("riseCount"), t.get("fallCount")
        total, ratio = t.get("stockCount") or t.get("basisCount"), t.get("riseRatio")

        head = ""
        if lead:
            val = float(lead.get("value") or 0)
            head = f'대장 <b>{esc(lead.get("name"))}</b> <span class="v">{pct_s(lead.get("changePct"))}</span>'
            if val:
                head += f' · {esc(lead.get("valueText") or eok(val))}'
            if lead.get("upperLimit"):
                head += ' <span class="hot">상한가</span>'

        spread = ""
        if total and rise is not None:
            try:
                r = float(ratio if ratio is not None else (float(rise) / float(total) * 100))
            except (TypeError, ValueError):
                r = 0.0
            label = "테마 전체 확산" if r >= 55 else ("절반 확산" if r >= 35 else "대장 쏠림")
            spread = f"{total}종 {rise}↑/{fall if fall is not None else '—'}↓ · {label}"

        hit = next((n for n in (news or []) if name and name in (n.get("matchedThemes") or [])), None)
        reason = f'재료: {esc(_short(hit.get("title"), 32))}' if hit else ""

        parts = [x for x in (head, spread, reason) if x]
        out.append({"name": name, "note": " — ".join(parts)})
    return out


# ── B형 ④ 받는 쪽 / 빠지는 쪽 — 업종 그룹 + 1줄 자금 이동 프레임 ──────────────
MEMBER_PATHS = (ROOT / "sd_live" / "public" / "data" / "theme-membership.json",
                ROOT / "deploy_repo" / "data" / "theme-membership.json")
_MEMBER_CACHE: dict | None = None

# 업종 배지로 쓰기 어려운 테마(지수·정책·수급·이벤트성)는 뺀다
_SECTOR_STOP = ("밸류업", "코리아", "지수", "대표주", "ETF", "MSCI", "공매도", "배당", "자사주",
                "수혜", "관련주", "급등", "저평가", "정책", "규제", "공모", "상장", "상한가",
                "외국인", "기관", "개인", "경영권", "인수", "합병", "분할", "증자", "감자",
                "액면", "최대주주", "품절", "단기과열", "투자주의", "환율", "금리", "유가")
# 업종 배지로 쓸 이름 — 실제 네이버 테마명에 있는 말만, 앞에 있을수록 우선(구체 업종 → 넓은 업종)
_SECTOR_PRIORITY = ("반도체 장비", "PCB", "반도체 기판", "시스템반도체", "HBM", "반도체 재료",
                    "2차전지", "배터리", "화장품", "의료기기", "제약", "바이오", "방위산업", "조선",
                    "건설", "철강", "화학", "정유", "은행", "증권", "보험", "자동차부품", "자동차",
                    "전기차", "게임", "엔터", "미디어", "통신", "소프트웨어", "보안", "로봇",
                    "원전", "태양광", "수소", "우주항공", "항공", "해운", "운송", "음식료", "주류",
                    "유통", "의류", "호텔", "여행", "기계", "디스플레이", "OLED", "스마트폰")


def load_theme_membership() -> dict:
    """네이버 테마 소속(theme-membership.json) — {byCode, asof, counts}. 없으면 빈 값."""
    global _MEMBER_CACHE
    if _MEMBER_CACHE is not None:
        return _MEMBER_CACHE
    out = {"byCode": {}, "asof": "", "counts": {}}
    for p in MEMBER_PATHS:
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        by_code = d.get("byCode") or {}
        asof = str(d.get("updatedAt") or "")[:10]
        counts = {t.get("name"): int(t.get("stockCount") or 0) for t in (d.get("themes") or []) if t.get("name")}
        out = {"byCode": by_code, "asof": asof, "counts": counts}
        if by_code:
            break
    _MEMBER_CACHE = out  # type: ignore[assignment]
    return out


def _sector_clean(name) -> str:
    """테마명 → 배지용 짧은 업종명. '딥페이크(deepfake)'→'딥페이크', '피지컬 AI/휴머노이드 로봇'→'피지컬 AI'."""
    n = re.sub(r"\([^)]*\)", "", str(name or "")).strip()
    n = re.sub(r"\s+", " ", n)
    if len(n) > 12:
        n = re.split(r"[/·,]", n)[0].strip()
    if len(n) > 12:
        n = n[:12].rstrip(" ·-,/")
    return n.replace("/", "·")


def _sector_ok(name: str) -> bool:
    n = str(name or "").strip()
    if not n or len(n) > 26:
        return False
    return not any(s in n for s in _SECTOR_STOP)


def build_rotation_in(themes: list[dict], news: list[dict] | None = None) -> list[dict]:
    """받는 쪽 — 테마(업종) 소제목 배지 + 대표 종목(등락률) + 1줄 이유(실측만).

    대금 300억↑ 이면서 상승한 종목이 있는 테마만, 관제탑 테마 순위(내려온 순서)대로 2~3그룹.
    한 종목은 한 그룹에만 들어간다(같은 종목이 여러 테마에 걸리는 것을 막는다).
    """
    cand = [t for t in (themes or []) if t.get("avgPct") is not None and float(t.get("avgPct") or 0) > 0]
    groups: list[dict] = []
    used: set[str] = set()
    for t in cand:
        sts = []
        for s in (t.get("stocks") or []):
            code = s.get("code")
            if not code or s.get("changePct") is None or code in used:
                continue
            if float(s.get("changePct") or 0) <= 0 or float(s.get("value") or 0) < 30_000_000_000:
                continue
            sts.append(s)
        if not sts:
            continue
        sts.sort(key=lambda s: -float(s.get("value") or 0))
        take = sts[:3]
        used.update(s["code"] for s in take)

        bits = []
        total, rise, fall = t.get("stockCount") or t.get("basisCount"), t.get("riseCount"), t.get("fallCount")
        if total and rise is not None:
            bits.append(f"{total}종 {rise}↑/{fall if fall is not None else '—'}↓")
        if t.get("sumValueText"):
            bits.append(f"대금 {t['sumValueText']}")
        name = t.get("name") or ""
        hit = next((n for n in (news or []) if name and name in (n.get("matchedThemes") or [])), None)
        if hit:
            bits.append("재료: " + _short(strip_tags(hit.get("title")), 26))

        groups.append({
            "tag": _sector_clean(name) or str(name),
            "pct": t.get("avgPct"),
            "stocks": [{"name": s.get("name", ""), "pct": s.get("changePct")} for s in take],
            "reason": " · ".join(bits),
        })
        if len(groups) >= 3:
            break
    return groups


def build_rotation_out(neg: list[dict]) -> list[dict]:
    """빠지는 쪽 — 네이버 테마 소속으로 업종을 묶어 배지 + 대표 종목 + 1줄 이유.

    같은 테마에 함께 걸린 종목을 먼저 한 그룹으로 묶고(동반 약세), 남는 종목은 각자의
    업종다운 테마명으로 묶는다. 소속을 못 찾으면 관제탑 그룹명으로 대체한다.
    """
    member = load_theme_membership()
    by_code, counts = member["byCode"], member["counts"]
    shared: dict[str, int] = {}
    for x in neg:
        for m in (by_code.get(x.get("code")) or []):
            nm = m.get("name") or ""
            if _sector_ok(nm):
                shared[nm] = shared.get(nm, 0) + 1

    def best_label(x) -> str:
        names = [m.get("name") for m in (by_code.get(x.get("code")) or []) if _sector_ok(m.get("name") or "")]
        # ① 업종 우선순위 목록에 맞는 테마가 있으면 그것 — 가장 읽기 좋고 흔들리지 않는다
        for kw in _SECTOR_PRIORITY:
            hit = next((n for n in names if kw in n), None)
            if hit:
                return kw if hit.startswith(kw) and len(kw) >= 2 else _sector_clean(hit)
        # ② 없으면 같은 날 함께 빠진 종목이 많은 테마(동반 약세) → 넓은 테마 → 짧은 이름
        if names:
            def score(nm: str) -> float:
                breadth = int(counts.get(nm) or 0)
                return shared.get(nm, 0) * breadth * 0.5 + breadth - len(nm) * 0.05
            return _sector_clean(sorted(names, key=lambda n: -score(n))[0])
        fallback = x.get("themeName") or ""
        return _sector_clean(fallback) or "기타 약세"
    buckets: dict[str, list[dict]] = {}
    order: list[str] = []
    for x in neg:
        tag = best_label(x)
        if tag not in buckets:
            buckets[tag] = []
            order.append(tag)
        buckets[tag].append(x)

    order.sort(key=lambda tag: (-len(buckets[tag]), min(float(y.get("changePct") or 0) for y in buckets[tag])))
    groups: list[dict] = []
    for tag in order[:3]:
        xs = sorted(buckets[tag], key=lambda y: float(y.get("changePct") or 0))
        vals = [float(y.get("value") or y.get("overValue") or 0) for y in xs]
        pcts = [float(y.get("changePct") or 0) for y in xs]
        why = f"{len(xs)}종"
        if sum(vals) > 0:
            why += f" · 대금 {eok(sum(vals))}"
        if len(xs) > 1:
            why += f" · 평균 {pct_s(sum(pcts) / len(pcts))}"
        groups.append({
            "tag": tag,
            "pct": sum(pcts) / len(pcts) if pcts else None,
            "stocks": [{"name": y.get("name", ""), "pct": y.get("changePct")} for y in xs[:3]],
            "reason": why,
        })
    return groups


def rotation_summary_line(in_groups: list[dict], out_groups: list[dict]) -> str:
    """'어디서 빠져서 어디로 옮기는지' 1줄 — 그날 실측 그룹 이름만으로 만든다."""
    ins = [g.get("tag") for g in in_groups if g.get("tag")][:2]
    outs = [g.get("tag") for g in out_groups if g.get("tag")][:2]
    if ins and outs:
        return f"{'·'.join(outs)}에서 빠져 → {'·'.join(ins)} 쪽으로"
    if ins:
        return f"오늘 자금은 {'·'.join(ins)} 쪽으로"
    if outs:
        return f"{'·'.join(outs)}에서 자금이 빠져나옴"
    return ""


def rotation_kpi_pair(in_groups: list[dict], out_groups: list[dict]) -> list[dict]:
    """머니무브 컷 상단 2KPI — **왼쪽=약세(음수) · 오른쪽=강세(양수)** 순서로만 만든다.

    이 값을 쇼츠 `infographicModel.cuts[rotation].kpi` 로 그대로 옮기면 PNG·스튜디오
    모두 "2열 카드(왼쪽 빠지는 쪽 · 오른쪽 받는 쪽)"와 같은 방향이 된다.
    (11/26 16:05 close: +21.83% 미래에셋벤처투자가 왼쪽에 찍혀 강세→약세로 뒤집힌 사고)
    대표 종목은 빠지는 쪽 최저 등락률, 받는 쪽 최고 등락률을 쓴다.
    """
    def pick(groups: list[dict], lower: bool):
        best = None
        for g in groups or []:
            for s in (g.get("stocks") or []):
                try:
                    pct = float(s.get("pct"))
                except (TypeError, ValueError):
                    continue
                if best is None or (pct < best[1] if lower else pct > best[1]):
                    best = (str(s.get("name") or g.get("tag") or ""), pct)
        return best

    out = pick(out_groups, True)
    ins = pick(in_groups, False)
    kpi = []
    if out and out[1] < 0:
        kpi.append({"disp": pct_s(out[1]), "label": out[0], "v": -1})
    if ins and ins[1] > 0:
        kpi.append({"disp": pct_s(ins[1]), "label": ins[0], "v": 1})
    return kpi


def rotation_banner_html(summary: str, raw: bool = False) -> str:
    """카드 상단 1줄 배너. raw=True면 HTML(에이전트가 쓴 문장)을 그대로 넣는다."""
    s = (summary or "").strip()
    if not s:
        return ""
    if raw:
        return f'<div class="rot-banner"><span>{s}</span></div>'
    if "→" in s:
        a, b = s.split("→", 1)
        inner = f'<span class="from">{esc(a.strip())}</span> <span class="ar">→</span> <span class="to">{esc(b.strip())}</span>'
    else:
        inner = f'<span class="to">{esc(s)}</span>'
    return f'<div class="rot-banner">{inner}</div>'


def rotation_groups_html(groups: list[dict], up: bool) -> str:
    """업종 그룹 블록 — 배지 + 대표 종목(등락률) + 1줄 이유."""
    if not groups:
        return f'<div class="rg-empty">300억↑ {"상승" if up else "하락"} 종목 없음</div>'
    out = []
    for g in groups[:3]:
        pct = g.get("pct")
        head = f'<div class="rg-head"><span class="rg-tag">{esc(g.get("tag", ""))}</span>'
        if pct is not None:
            try:
                head += f'<span class="rg-pct">{pct_s(float(pct))}</span>'
            except (TypeError, ValueError):
                pass
        head += "</div>"
        sts = []
        for s in (g.get("stocks") or []):
            sp = s.get("pct")
            try:
                spf = float(sp) if sp is not None else None
            except (TypeError, ValueError):
                spf = None
            sts.append(f'<b>{esc(s.get("name", ""))}</b> '
                       f'<span class="{"u" if (spf or 0) >= 0 else "d"}">'
                       f'{pct_s(spf) if spf is not None else "—"}</span>')
        body = " · ".join(sts)
        why = f'<div class="rg-why">{esc(g.get("reason", ""))}</div>' if g.get("reason") else ""
        out.append(f'<div class="rgroup">{head}' + (f'<div class="rg-stk">{body}</div>' if body else "") + why + "</div>")
    return "".join(out)


def _coerce_rotation_groups(v) -> tuple[list[dict], list[dict]] | None:
    """content JSON의 ROTATION_GROUPS — {in:[{tag,stocks,reason}], out:[...]}.

    stocks는 문자열("안랩 +18.93%")·문자열 리스트·{name,pct} 리스트 모두 받는다.
    """
    if not isinstance(v, dict):
        return None

    def one(items) -> list[dict]:
        out: list[dict] = []
        for g in (items or []):
            if isinstance(g, str):
                out.append({"tag": g.strip(), "stocks": [], "pct": None, "reason": ""})
                continue
            if not isinstance(g, dict):
                continue
            tag = str(g.get("tag") or g.get("name") or "").strip()
            if not tag:
                continue
            raw = g.get("stocks")
            if isinstance(raw, str):
                raw = [raw]
            sts: list[dict] = []
            for s in (raw or []):
                if isinstance(s, dict):
                    nm = str(s.get("name") or "").strip()
                    pct = s.get("pct", s.get("changePct"))
                else:
                    txt = str(s).strip()
                    m = re.match(r"^(.*?)\s*([+\-−]?\d+(?:\.\d+)?)\s*%?$", txt)
                    nm = (m.group(1) if m else txt).strip(" ·,")
                    pct = m.group(2).replace("−", "-") if m else None
                if not nm:
                    continue
                try:
                    pctv = float(pct) if pct is not None else None
                except (TypeError, ValueError):
                    pctv = None
                sts.append({"name": nm, "pct": pctv})
            pct = g.get("pct")
            if pct is None:
                vals = [s["pct"] for s in sts if s.get("pct") is not None]
                pct = sum(vals) / len(vals) if vals else None
            try:
                pct = float(pct) if pct is not None else None
            except (TypeError, ValueError):
                pct = None
            out.append({"tag": tag, "stocks": sts[:3], "pct": pct, "reason": str(g.get("reason") or "").strip()})
        return out

    gi = one(v.get("in") if "in" in v else v.get("IN"))
    go = one(v.get("out") if "out" in v else v.get("OUT"))
    if not gi and not go:
        return None
    return gi, go


def breadth_line(br, prev_day: bool = False) -> str:
    """시장 폭 문장 — 상승 종목 수와 기준일(전일 확정/당일)에 따라 문장을 갈라 쓴다."""
    try:
        up, down = int(str(br[0]).replace(",", "")), int(str(br[1]).replace(",", ""))
    except (TypeError, ValueError, IndexError):
        return "상승·하락 종목 수로 방향 확인"
    head = f"{'전일 확정 폭' if prev_day else '시장 폭'} 상승 <b>{up:,}</b> : 하락 <b>{down:,}</b>"
    if prev_day:
        return f"{head} — 오늘 이 폭이 1,000 아래로 무너지는지 확인"
    if up >= 1000:
        return f"{head} — 폭은 살아 있음, 지수만 눌린 상태"
    if up > down:
        return f"{head} — 상승 1,000까지 더 필요한 자리"
    return f"{head} — 상승 1,000 회복 전엔 관망"


def build_action_rules(regime: str, c: dict) -> tuple[list[str], list[str], str]:
    """지금 이 시간의 행동 원칙 — 장세(급락/약세/보합/강세)별 3~4개 불릿.

    모든 수치는 c(실측 스냅샷)에서만 꺼내 쓴다. 값이 없는 항목은 문장 자체를 뺀다.
    """
    t1 = c.get("theme1") or "1위 테마"
    t1v, t1p = c.get("theme1_val"), c.get("theme1_pct")
    kp, fut, upper, br = c.get("kospi_pct"), c.get("fut_txt"), c.get("upper_n"), c.get("breadth")
    prev = bool(c.get("prev_day"))
    upper_tag = " (전일)" if c.get("upper_prev") else ""

    fut_bit = f" · {fut}" if fut else ""
    t1_bit = f"<b>{esc(t1)}</b>" + (f"({t1p})" if t1p else "")

    if regime == "급락":
        dont = [
            f"지수 반등 폭만 보고 추격 매수 — 코스피 <b>{kp}</b>{fut_bit}",
            f"기준 없이 반도체·지수관련주 저가 매수 — 상승 축은 {t1_bit}에 몰려 있음",
            (f"상한가·급등주 추격 — 상한가 <b>{upper}종</b>{upper_tag}, 체결 안 되면 못 사는 자리"
             if upper else "급등 1~2% 남은 종목 뒤늦게 추격"),
            (f"대금 300억 미달 종목 단타 — 1위 테마 대금 <b>{t1v}</b>" if t1v
             else "거래대금 얇은 종목 단타"),
        ]
        do = [
            "15:18~20 저점지지 확인 전엔 관망 위주 — 진입해도 비중 축소",
            (breadth_line(br, prev) if br else "코스피가 시가 위로 서기 전엔 관망"),
            "대금 300억↑ + 외인·기관 동반 종목만 후보로 압축",
            "보유 종목은 반등 시 무리하지 말고 리스크 관리·비중 조절",
        ]
        note = "급락장 기준 — 반등 폭이 아니라 '되돌림이 지켜지는지'로 판단합니다."
    elif regime == "약세":
        dont = [
            f"하락 중인 지수만 보고 역추세 풀매수 — 코스피 <b>{kp}</b>{fut_bit}",
            f"대금 확인 없이 {t1_bit} 후발주 매수",
            (f"상한가 <b>{upper}종</b>{upper_tag} 추격 — 다음날 시가 갭을 같이 사는 셈" if upper
             else "이미 +15% 이상 오른 종목 추격"),
            "기준 없이 물타기로 비중 늘리기",
        ]
        do = [
            "대금 300억↑ 대장주의 첫 눌림만 분할 대응",
            (breadth_line(br, prev) if br else "지수의 시가 회복 여부를 먼저 확인"),
            f"{t1_bit} 안에서 상승 종목 비중이 50%를 넘는지 확인",
            "익절은 <b>+3~5%</b>, 손절은 <b>-2~3%</b>로 미리 정하기",
        ]
        note = "약세장 기준 — 종목보다 '테마 안에서 몇 종이 같이 오르는지'가 먼저입니다."
    elif regime == "보합":
        dont = [
            f"지수가 보합이라며 대금 없는 종목 매수 — 코스피 <b>{kp}</b>",
            f"{t1_bit} 대장 교체를 무시한 후발주 추격",
            (f"상한가 <b>{upper}종</b>{upper_tag} 추격" if upper else "방향 없이 오르는 종목 추격"),
            "장 마감 직전 방향 베팅(오버나이트)",
        ]
        do = [
            f"대금 300억↑ 1위 테마 {t1_bit}의 대장주 눌림 대기",
            (breadth_line(br, prev) if br else "상승·하락 종목 수로 방향 확인"),
            "외인·기관이 같이 사는 종목만 후보 유지",
            "진입 시에도 평소보다 비중을 줄이고, 종목 수는 2~3개로 압축",
        ]
        note = "보합장 기준 — 방향이 없을 때는 대금이 남아 있는 자리만 봅니다."
    else:
        dont = [
            f"상한가·급등주 추격 — 코스피 <b>{kp}</b>까지 오른 날의 꼭대기 매수",
            f"{t1_bit} 후발주 무작정 따라 사기",
            "익절 기준 없이 홀딩",
            "테마 1위가 바뀐 걸 모른 채 이전 대장 홀딩",
        ]
        do = [
            "대장주는 15:18~20 저점지지 확인 후 분할",
            (breadth_line(br, prev) if br else "상승 종목 수 유지 여부 확인"),
            "대금 300억↑ 유지되는 상위 2~3개 테마로 압축",
            "익절 <b>+5~8%</b> 1차, 남은 물량은 추세 이탈까지 홀딩",
        ]
        note = "강세장 기준 — 오른 날일수록 '무엇을 안 살지'가 수익을 지킵니다."
    return dont[:4], do[:4], note


def build_signals(c, regime: str) -> tuple[list[dict], str]:
    """바닥 전환 신호 ①② — 조건형 2줄 카드(조건 + 읽는 법)와 기준 안내 1줄."""
    out = []
    fut_name, fut_pct = c.get("fut_name") or "선물", c.get("fut_pct")
    ff, s = c.get("fut_foreign"), c.get("supply")
    kprice, kop, khigh = c.get("kospi_price"), c.get("kospi_open"), c.get("kospi_high")
    br = c.get("breadth")

    time_txt = c.get("time_cond") or "마감 전 방향 유지"
    stamp1 = "전일 확정" if c.get("prev_day") else "당일 기준"
    if ff:
        # ff는 브리핑 '선물' 줄(코스피200)에서 온 값 — 야간선물 가격과 섞이지 않게 '선물'로 쓴다
        cond1 = f'선물 외인 <b>{ff}계약</b>({stamp1}) 방향 유지 · {time_txt}'
        fv = _num(ff)
        read1 = ("지금은 선물 외인이 <b>매도 우위</b>입니다. 매도가 줄어 순매수로 돌아서는 순간이 전환 신호이고, "
                 "매도가 이어지면 이 반등은 <b>무효</b>입니다."
                 if (fv is not None and fv < 0) else
                 "선물 매수가 이어지는 동안만 현물 매수 전환을 기다립니다. "
                 "매도로 돌아서면 이 반등은 <b>무효</b>입니다.")
    elif fut_pct:
        cond1 = f'{fut_name} <b>{fut_pct}</b> 방향 유지 · {time_txt}'
        read1 = ("선물 방향이 바뀌지 않는 동안만 현물 수급 전환을 기다립니다. "
                 "방향이 꺾이면 이 반등은 <b>무효</b>입니다.")
    elif kprice:
        cond1 = f"코스피 <b>{fnum(kprice)}</b> 위 유지 · {time_txt}"
        read1 = "선물 실측이 없어 지수 가격만으로 보는 조건입니다."
    else:
        cond1 = "외인 선물·지수 실측 미확인"
        read1 = "실측이 없어 조건을 만들지 않았습니다(추정으로 채우지 않음)."
    out.append({"no": "①", "label": "시간 · 외인 선물", "cond": cond1, "meaning": read1})

    level = ""
    try:
        if kprice and kop and float(kprice) < float(kop):
            level = f"시가 {fnum(kop)} 회복"
        elif kprice and khigh:
            level = f"고가 {fnum(khigh)} 돌파"
    except (TypeError, ValueError):
        level = ""
    stamp = "전일 확정" if c.get("prev_day") else "당일 기준"
    if s and level:
        cond2 = f'기관 현물 <b>{eok_from_str(s["organ"])}</b>({stamp}) 유지 + 코스피 <b>{level}</b>'
        ov = _num(s["organ"])
        read2 = ("지금은 기관이 <b>매도 우위</b>입니다. 순매수로 돌아서고 지수가 그 선 위에 서면 전환, "
                 "매도가 이어지면 관망입니다."
                 if (ov is not None and ov < 0) else
                 "기관이 순매수를 지키고 지수가 그 선 위에 서면 전환, 한쪽만 충족하면 관망입니다.")
    elif s:
        cond2 = f'기관 현물 <b>{eok_from_str(s["organ"])}</b>({stamp}) 유지 + 상승 종목 <b>{br[0] if br else "—"}</b> 회복'
        read2 = "기관 순매수가 유지되는 종목·테마로만 좁혀서 봅니다."
    elif level:
        cond2 = (f'코스피 <b>{level}</b>' + (f' + {"전일" if c.get("prev_day") else "상승"} <b>{br[0]}</b>/하락 <b>{br[1]}</b> 개선' if br else ''))
        read2 = "수급 확정치를 확인하지 못했으므로 가격 기준선만으로 판단합니다."
    else:
        cond2 = "핵심 기준선 데이터 미확인"
        read2 = "지수·수급 실측이 없어 기준선을 만들지 않았습니다."
    out.append({"no": "②", "label": "수급 · 핵심 기준선", "cond": cond2, "meaning": read2})

    note = ("①② 둘 다 충족 전에는 관망 위주·비중 축소 대응 — ①이 깨지면 무리한 진입 중단, "
            "②만 남으면 관찰만 합니다.")
    return out, note


def build_b(src: dict, content: dict, now: datetime, slot: str) -> dict:
    stock = src.get("stock") or {}
    tabs = src.get("tabs") or {}
    fk = tabs.get("futuresKis") or {}
    night = fk.get("night") or {}
    fut = pick_futures(fk)
    idx = {i["key"]: i for i in stock.get("indices", []) if i.get("key")}
    kospi, kosdaq = idx.get("KOSPI") or {}, idx.get("KOSDAQ") or {}
    # 확정 수급은 장중에 바뀌지 않으므로, 최신 브리핑에 수급 줄이 없으면 그 이전 브리핑까지 거슬러 올라간다
    br, br_hm = briefing_with_supply(src, SLOT_CUTOFF[slot])
    br_hm_txt = f"{br_hm[:2]}:{br_hm[2:]}" if len(br_hm) == 4 else br_hm
    # 09:00 이전 브리핑의 수급·폭·상한가는 전일 확정치다(장중 브리핑은 당일 실시간).
    prev_day = bool(br_hm[:2].isdigit()) and int(br_hm[:2]) < 9

    themes = [t for t in (tabs.get("themes") or []) if t.get("avgPct") is not None][:4]
    if not themes:
        raise SystemExit("B형: 테마 데이터를 받지 못했습니다.")

    theme_notes = build_theme_notes(themes, tabs.get("news") or [])
    t1 = themes[0]
    maxv = max([float(t.get("sumValue") or 0) for t in themes] + [1])

    def mk_bars(notes: list[dict]) -> list[str]:
        """테마 대금 바 + 그 아래 '왜 돈이 몰렸는지' 1줄."""
        out = []
        for i, t in enumerate(themes):
            w = max(6, round(float(t.get("sumValue") or 0) / maxv * 100, 1))
            pct = t.get("avgPct")
            pill = f'<span class="pctpill {"up" if (pct or 0) >= 0 else "down"}">{pct_s(pct)}</span>'
            cnt = f'{t.get("stockCount","")}종 {t.get("riseCount","")}↑ / {t.get("fallCount","")}↓ · 기준 {t.get("basisCount","-")}종'
            why = (notes[i].get("note") if i < len(notes) else "")
            why_html = (f'<div class="why"><span class="arw">↳</span><span>{why}</span></div>' if why else "")
            out.append(f'''<div class="bar-row">
        <div class="top"><div class="nm">{esc(t.get("name",""))}</div><div class="cnt">{esc(cnt)}</div>
        <div class="amt">{esc(t.get("sumValueText","—"))}<span class="u">원</span>{pill}</div></div>
        <div class="bar-track"><div class="bar-fill b{i+1 if i else 1}" style="width:{w}%"></div></div>
        {why_html}
      </div>''')
        return out

    bars = mk_bars(theme_notes)

    # 수급
    supply_html, tug_html, supply_note = "", "", ""
    s = br.get("supply")
    if s:
        def v(x):
            try:
                return float(x.replace(",", "").replace("억", ""))
            except Exception:  # noqa: BLE001
                return 0.0
        indiv, foreign, organ = v(s["indiv"]), v(s["foreign"]), v(s["organ"])
        buy = foreign + organ
        tot = abs(indiv) + abs(buy) or 1
        sellw = round(abs(indiv) / tot * 100)
        buyw = 100 - sellw
        buy_txt = eok_from_str(("+" if buy >= 0 else "-") + f"{abs(buy):,.0f}억")
        # 개인·외인+기관 중 누가 순매수인지에 따라 '사는 쪽/파는 쪽'과 색을 붙인다
        def _side_lbl(name, val):
            return f"{'사는 쪽' if val >= 0 else '파는 쪽'} ({name})"
        l_lbl_cls = "l" if indiv >= 0 else "r"
        r_lbl_cls = "l" if buy >= 0 else "r"
        l_bar_cls = "buy" if indiv >= 0 else "sell"
        r_bar_cls = "buy" if buy >= 0 else "sell"
        tug_html = (f'<div class="tug"><div class="lbls">'
                    f'<div class="{l_lbl_cls}">{_side_lbl("개인", indiv)} {eok_from_str(s["indiv"])}</div>'
                    f'<div class="{r_lbl_cls}">{_side_lbl("외인+기관", buy)} {buy_txt}</div></div>'
                    f'<div class="tug-track"><div class="{l_bar_cls}" style="width:{sellw}%">개인</div>'
                    f'<div class="{r_bar_cls}" style="width:{buyw}%">외인+기관</div></div></div>')
        rows = []
        mx = max(abs(indiv), abs(foreign), abs(organ), 1)
        for who, val in (("외국인", foreign), ("기관", organ), ("개인", indiv)):
            side = "up" if val >= 0 else "down"
            w = max(3, round(abs(val) / mx * 50, 1))
            rows.append(f'<div class="srow"><div class="who">{who}</div><div class="sbar">'
                        f'<i class="{side}" style="width:{w}%"></i></div>'
                        f'<div class="num {side}">{eok_from_str(s["indiv" if who == "개인" else ("foreign" if who == "외국인" else "organ")])}</div></div>')
        supply_html = "".join(rows)
        supply_note = f"코스피 {'확정치' if prev_day else '장중 수급'}(브리핑) · 개인 {eok_from_str(s['indiv'])}"
        if br.get("fut_foreign"):
            supply_note += f" · 선물 외인 {esc(br['fut_foreign'])}계약"
        supply_note += f" · 기준 {esc(br_hm_txt)}"

    # 받는 쪽 / 빠지는 쪽
    pool = {}
    for t in (tabs.get("themes") or []):
        for st in (t.get("stocks") or []):
            code = st.get("code")
            if not code or st.get("changePct") is None:
                continue
            if float(st.get("value") or 0) < 30_000_000_000:
                continue
            prev = pool.get(code)
            if prev is None or float(st.get("value") or 0) > float(prev.get("value") or 0):
                pool[code] = {**st, "themeName": t.get("name")}
    ranked = sorted(pool.values(), key=lambda x: float(x.get("changePct") or 0), reverse=True)
    pos = [x for x in ranked if float(x.get("changePct") or 0) > 0][:8]
    neg = [x for x in ranked if float(x.get("changePct") or 0) < 0][-8:][::-1]

    # 테마 구성종목은 각 테마의 '상승 대장' 4종만 내려오므로, 빠지는 쪽은 애프터마켓 낙폭 목록에서 보강
    if len(neg) < 3:
        for x in ((tabs.get("aftermarket") or {}).get("byPctBottom") or []):
            try:
                pct = float(x.get("changePct"))
                val = float(x.get("value") or x.get("overValue") or 0)
            except (TypeError, ValueError):
                continue
            if pct >= 0 or val < 30_000_000_000:
                continue
            if any(n.get("code") == x.get("code") for n in neg):
                continue
            neg.append({**x, "themeName": "/".join(x.get("groups") or []) or "애프터",
                        "value": val, "valueText": x.get("overValueText") or x.get("valueText")})
    neg = sorted(neg, key=lambda x: float(x.get("changePct") or 0))[:4]

    # 낙폭 상위만 보면 큰 돈이 빠진 종목이 잘린다 — 애프터마켓 대금 상위 하락 종목을 2종까지 보강
    seen_codes = {x.get("code") for x in neg}
    topped = 0
    for x in ((tabs.get("aftermarket") or {}).get("byValue") or []):
        if topped >= 2 or len(neg) >= 6:
            break
        try:
            pct = float(x.get("changePct"))
            val = float(x.get("value") or x.get("overValue") or 0)
        except (TypeError, ValueError):
            continue
        if pct >= 0 or val < 30_000_000_000 or x.get("code") in seen_codes:
            continue
        neg.append({**x, "themeName": "/".join(x.get("groups") or []), "value": val,
                    "valueText": x.get("valueText") or x.get("overValueText")})
        seen_codes.add(x.get("code"))
        topped += 1

    # ④ 받는 쪽 / 빠지는 쪽 — 업종(테마) 그룹 + 1줄 자금 이동 프레임
    rot_in = build_rotation_in(tabs.get("themes") or [], tabs.get("news") or [])
    rot_out = build_rotation_out(neg)
    rot_summary = rotation_summary_line(rot_in, rot_out)
    rot_summary_raw = False
    if "ROTATION_GROUPS" in content:
        got = _coerce_rotation_groups(content.pop("ROTATION_GROUPS"))
        if got:
            rot_in, rot_out = got
    if "ROTATION_SUMMARY" in content:
        wrote = str(content.pop("ROTATION_SUMMARY") or "").strip()
        if wrote:
            rot_summary, rot_summary_raw = wrote, True
    _member_asof = load_theme_membership()["asof"]
    cmp_pos = rotation_groups_html(rot_in, True)
    cmp_neg = rotation_groups_html(rot_out, False)

    # 관찰주 (closingPicks.themeTrack = 관제탑 실측 300억↑)
    track = (tabs.get("closingPicks") or {}).get("themeTrack") or []
    picks = []
    for p in track[:3]:
        picks.append(f'''<div class="pick"><div class="nm">{esc(p.get("name",""))}<i>{esc(p.get("themeName",""))}</i></div>
        <div class="px">{fnum(p.get("price"),0)}원<span class="s">{pct_s(p.get("changePct"))}</span></div>
        <div class="plan"><b>{esc(p.get("ruleHint") or "관제탑 후보")}</b><br>대금 {fnum(p.get("valueEok"),1)}억
        {esc(("· 상한가" if p.get("upperLimit") else ""))}</div></div>''')
    if not picks:
        picks.append('<div class="pick"><div class="nm">후보 없음<i>관제탑</i></div><div class="px">—</div>'
                     '<div class="plan">300억↑ 조건을 통과한 후보가 없습니다.</div></div>')

    # ── 지금 이 시간의 행동 원칙(2단) · 바닥 전환 신호 — 실측 스냅샷에서 자동 생성 ──
    track0 = (track[0] if track else {})
    regime = regime_of(kospi.get("changePct"))
    # 상한가: 브리핑 파싱치(전일 확정일 때가 있음) → 없으면 관제탑 실시간 확정 수
    ul_conf = ((tabs.get("upperLimit") or {}).get("counts") or {}).get("confirmed")
    upper_n = br.get("upper_n") or (str(ul_conf) if ul_conf not in (None, "") else None)
    upper_prev = bool(br.get("upper_n")) and prev_day
    if slot == "lunch":
        time_cond = "13:00 이후 지수 시가 위"
    elif slot == "close":
        time_cond = "14:30 프로그램 매매 종료 후"
    else:
        time_cond = "마감까지 방향 유지"
    ctx = {
        "regime": regime,
        "kospi_pct": pct_s(kospi.get("changePct")),
        "kospi_price": kospi.get("price"), "kospi_open": kospi.get("open"), "kospi_high": kospi.get("high"),
        "fut_name": "야간선물" if fut is night else "선물",
        "fut_pct": pct_s(fut.get("changePct")) if fut.get("price") else None,
        "fut_txt": (f"{'야간선물' if fut is night else '선물'} <b>{pct_s(fut.get('changePct'))}</b>"
                    if fut.get("price") else ""),
        "fut_foreign": br.get("fut_foreign"),
        "supply": s,
        "theme1": t1.get("name"),
        "theme1_val": t1.get("sumValueText"),
        "theme1_pct": pct_s(t1.get("avgPct")),
        "lead_name": track0.get("name"), "lead_pct": pct_s(track0.get("changePct")) if track0.get("changePct") is not None else None,
        "upper_n": upper_n,
        "upper_prev": upper_prev,
        "breadth": br.get("breadth"),
        "prev_day": prev_day,
        "time_cond": time_cond,
    }
    dont_list, do_list, rules_note = build_action_rules(regime, ctx)
    signals, sig_note = build_signals(ctx, regime)

    # --content JSON 덮어쓰기 — THEME_NOTES / DONT_LIST / DO_LIST / SIGNALS
    if "THEME_NOTES" in content:
        theme_notes = _coerce_theme_notes(content.pop("THEME_NOTES"), theme_notes)
        bars = mk_bars(theme_notes)
    if "DONT_LIST" in content:
        got = _coerce_bullets(content.pop("DONT_LIST"))
        if got is not None:
            dont_list = got
    if "DO_LIST" in content:
        got = _coerce_bullets(content.pop("DO_LIST"))
        if got is not None:
            do_list = got
    if "SIGNALS" in content:
        got = _coerce_signals(content.pop("SIGNALS"), signals)
        if got:
            signals = got

    # 헤드라인
    hl_title = f"테마 1위 {t1.get('name')} 대금 {t1.get('sumValueText','—')} · 등락률 {pct_s(t1.get('avgPct'))}"
    bits = []
    if kospi.get("price"):
        bits.append(f"코스피 <b>{fnum(kospi['price'])}({pct_s(kospi.get('changePct'))})</b>")
    if kosdaq.get("price"):
        bits.append(f"코스닥 <b>{fnum(kosdaq['price'])}({pct_s(kosdaq.get('changePct'))})</b>")
    if s:
        bits.append(f"외인 {eok_from_str(s['foreign'])}·기관 {eok_from_str(s['organ'])}·개인 {eok_from_str(s['indiv'])}")
    if fut.get("price"):
        bits.append(f"{'야간선물' if fut is night else '선물'} <b>{fnum(fut['price'])}({pct_s(fut.get('changePct'))})</b>")
    hl_sub = " · ".join(bits) + "." if bits else "실측 데이터 기준."

    vision = []
    if t1:
        vision.append(f"오늘 돈이 가장 많이 붙은 테마는 <b>{esc(t1.get('name'))}</b>({esc(t1.get('sumValueText','—'))}, "
                      f"{pct_s(t1.get('avgPct'))})입니다. 대금 1위 종목의 등락률이 마이너스인지가 대장 교체 신호입니다.")
    if br.get("upper_n"):
        vision.append(f"상한가 <b>{esc(br['upper_n'])}종</b>{' (전일 확정)' if ctx['prev_day'] else ''} — "
                      f"시간외 체결이 없으면 매수 자체가 불가능한 종목입니다. "
                      f"'오른 종목'이 아니라 '살 수 있는 종목'을 고르는 자리입니다.")
    if s:
        vision.append(f"외인 {eok_from_str(s['foreign'])}·기관 {eok_from_str(s['organ'])}의 방향이 유지되는 동안은 "
                      f"지수보다 종목 순환으로 봅니다.")
    if fut.get("price"):
        vision.append(f"{'야간선물' if fut is night else '선물'} <b>{fnum(fut['price'])}({pct_s(fut.get('changePct'))})</b> — "
                      f"다음 시초 갭은 이 값이 결정합니다.")

    model = {
        "_tug_custom": False,
        "TITLE": f"폭스시그널 · {SLOT_KO[slot]} 머니무브",
        "KICKER": f"폭스시그널 · {SLOT_KO[slot]} 머니무브 & 수급",
        "HTITLE": f"{esc(t1.get('name'))} {pct_s(t1.get('avgPct'))}<br>대금 {esc(t1.get('sumValueText','—'))}",
        "DATE_LINE": date_label_kr(now),
        "BASIS_LINE": f"{now.strftime('%H:%M')} 기준",
        "HL_TITLE": esc(hl_title),
        "HL_SUB": hl_sub,
        "SECT1": "오늘 돈이 몰린 주도 테마 Top 4",
        "SECT1_NOTE": "관제탑 실측 · 테마 합산 대금",
        "THEME_BARS": "".join(bars),
        "THEME_NOTE": (f"{esc(tabs.get('themeBaselineRule','테마 순위 = 대금 300억↑ 종목 평균 등락률'))}. "
                       f"막대는 테마 합산 거래대금 비율, 이유 줄은 대장 종목·확산도 실측입니다. "
                       f"기준 {now.strftime('%m/%d %H:%M')} KST."),
        "SECT2": "수급 대결 — 외인·기관 vs 개인",
        "SECT2_NOTE": "코스피 확정치" if ctx["prev_day"] else "코스피 장중 수급",
        "TUG_BLOCK": tug_html or '<div class="mini-note">확정 수급치를 확인하지 못해 줄다리기 게이지를 비웠습니다(추정으로 채우지 않음).</div>',
        "SUPPLY_ROWS": supply_html,
        "SUPPLY_NOTE": supply_note or "수급 확정치를 브리핑에서 확인하지 못했습니다.",
        "SECT3": "빠지는 쪽 → 받는 쪽",
        "SECT3_NOTE": "업종 그룹 · 300억↑",
        "ROTATION_SUMMARY": rotation_banner_html(rot_summary, rot_summary_raw),
        "CMP_POS": cmp_pos, "CMP_NEG": cmp_neg,
        "CMP_NOTE": (f"관제탑 테마 스냅샷({esc(tabs.get('generatedAtKst',''))} 기준)에서 거래대금 300억 이상만 묶었습니다"
                     f"(더미 없음 · 등락률은 스냅샷 시점 값). 업종 묶음은 네이버 테마 소속"
                     + (f"({esc(_member_asof)} 갱신)" if _member_asof else "") + " 기준입니다."),
        "SECT4": "관제탑 핵심 관찰주",
        "SECT4_NOTE": "300억↑ · 실측 종가",
        "PICKS": "".join(picks),
        "PICKS_NOTE": "관제탑 closingPicks.themeTrack(대금 300억↑) 기준 · 타점은 관제탑 규칙 문구 그대로.",
        "SECT5": "지금 이 시간의 행동 원칙",
        "SECT5_NOTE": f"{now.strftime('%H:%M')} 실측 · {regime}장",
        "DONT_ITEMS": "".join(f"<li>{x}</li>" for x in dont_list),
        "DO_ITEMS": "".join(f"<li>{x}</li>" for x in do_list),
        "RULES_NOTE": rules_note,
        "SECT6": "바닥 · 전환 신호 ①②",
        "SECT6_NOTE": "조건 충족 전 대응 금지",
        "SIGNAL_CARDS": "".join(
            f'<div class="sig-row"><div class="sn">{esc(x["no"])}</div><div class="sb">'
            + (f'<div class="sl">{x["label"]}</div>' if x.get("label") else "")
            + f'<div class="sc">{x.get("cond","")}</div>'
            f'<div class="sm">{x.get("meaning","")}</div></div></div>' for x in signals),
        "SIG_NOTE": sig_note,
        # 쇼츠 대본·다른 생성기가 그대로 읽는 구조 필드(HTML 태그 걷어낸 순수 문장)
        "theme_notes": [{"name": x["name"], "note": strip_tags(x.get("note"))} for x in theme_notes],
        "rotation_summary": strip_tags(rot_summary),
        "rotation_kpi": rotation_kpi_pair(rot_in, rot_out),
        "rotation_groups": {
            "in": [{"tag": g.get("tag", ""),
                    "stocks": [{"name": s.get("name", ""), "pct": s.get("pct")} for s in (g.get("stocks") or [])],
                    "reason": strip_tags(g.get("reason", ""))} for g in rot_in],
            "out": [{"tag": g.get("tag", ""),
                     "stocks": [{"name": s.get("name", ""), "pct": s.get("pct")} for s in (g.get("stocks") or [])],
                     "reason": strip_tags(g.get("reason", ""))} for g in rot_out],
        },
        "dont_list": [strip_tags(x) for x in dont_list],
        "do_list": [strip_tags(x) for x in do_list],
        "signals": [{"no": x["no"], "label": x.get("label", ""), "cond": strip_tags(x.get("cond")),
                     "meaning": strip_tags(x.get("meaning"))} for x in signals],
        "signal_note": strip_tags(sig_note),
        "rules_note": strip_tags(rules_note),
        "regime": regime,
        "CAPTION_KPIS": " · ".join(filter(None, [
            f"코스피 {fnum(kospi.get('price'))} ({pct_s(kospi.get('changePct'))})" if kospi.get("price") else "",
            f"외인 {eok_from_str(s['foreign'])}" if s else "",
            f"기관 {eok_from_str(s['organ'])}" if s else "",
            f"상한가 {upper_n}종{' (전일)' if upper_prev else ''}" if upper_n else "",
        ])),
        # 마스코트 무드 판단용 — 오늘 코스피 등락률(장중이면 그 시점 값)
        "_MASCOT_PCT": kospi.get("changePct"),
        "VISION": "".join(f"<li>{v}</li>" for v in (vision or ["실측 데이터 부족으로 시각을 만들지 못했습니다."])),
        "FOOT": (f"자료: 네이버·KRX 확정치 · 관제탑 /api/tabs-live(테마·수급후보·상한가) · 브리핑 확정 수급<br>"
                 f"생성 {now.strftime('%Y-%m-%d %H:%M')} KST · 과거 사례는 참고이며 미래 수익을 보장하지 않습니다."),
    }
    if s:
        model["TUG_BLOCK"] = tug_html
    model.update(content)
    return model


# ────────────────────────────── C형 (애프터·주말) ──────────────────────────────
def build_c(src: dict, content: dict, now: datetime, slot: str) -> dict:
    stock = src.get("stock") or {}
    tabs = src.get("tabs") or {}
    econ = src.get("econ") or {}
    macro = src.get("macro") or {}
    fk = tabs.get("futuresKis") or {}
    night = fk.get("night") or {}
    fut = pick_futures(fk)
    idx = {i["key"]: i for i in stock.get("indices", []) if i.get("key")}
    kospi, kosdaq = idx.get("KOSPI") or {}, idx.get("KOSDAQ") or {}
    sox = ((src.get("sox") or {}).get("quote") or {})
    brief = briefing_before(src, SLOT_CUTOFF[slot])
    br = parse_briefing((brief or {}).get("text"))

    # 3열 뷰
    va, vb, vc = [], [], []
    if br.get("supply"):
        s = br["supply"]
        va.append(f"외인 <b>{eok_from_str(s['foreign'])}</b><br>기관 <b>{eok_from_str(s['organ'])}</b>")
        va.append(f"개인 <b>{eok_from_str(s['indiv'])}</b> 반대매매")
    if br.get("breadth"):
        va.append(f"상승 {esc(br['breadth'][0])} : 하락 {esc(br['breadth'][1])}")
    if br.get("upper_n"):
        va.append(f"상한가 <b>{esc(br['upper_n'])}종</b>")
    ul = (tabs.get("upperLimit") or {}).get("counts") or {}
    if ul.get("confirmed") is not None and not br.get("upper_n"):
        va.append(f"상한가 확정 <b>{ul['confirmed']}종</b>")

    if kospi.get("price"):
        c, o, h = float(kospi["price"]), float(kospi.get("open") or 0), float(kospi.get("high") or 0)
        vb.append(f"종가 <b>{fnum(c)}</b><br>고 {fnum(h)} · 시 {fnum(o)}")
        if o and h:
            vb.append(f"박스 <b>{fnum(o)}~{fnum(h)}</b>")
    if fut.get("price"):
        vb.append(f"{'야간선물' if fut is night else '선물'} <b>{fnum(fut['price'])}</b> 기준 확인")
    if br.get("fut_foreign"):
        vb.append(f"선물 외인 <b>{esc(br['fut_foreign'])}계약</b>")

    if fut.get("price"):
        vc.append(f"{'야간선물' if fut is night else '선물'} <b>{fnum(fut['price'])} {pct_s(fut.get('changePct'))}</b>")
    if sox.get("price"):
        vc.append(f"필라델피아반도체 <b>{pct_s(sox.get('changePct'))}</b>")
    high_ev = [i for i in (econ.get("items") or []) if not i.get("isPast") and i.get("impact") == "High"][:2]
    for e in high_ev:
        vc.append(f"{esc(e.get('title',''))} <b>{esc(e.get('timeKst',''))}</b>")
    if br.get("disc"):
        neg = [d for d in br["disc"] if d["kind"] == "악재"]
        if neg:
            vc.append(f"희석 공시 <b>{len(neg)}건</b> 확인")

    va = va or ["수급 확정치 미확인"]
    vb = vb or ["지수 레벨 미확인"]
    vc = vc or ["밤사이 변수 미수집"]

    # 공시·재료
    disc_rows = []
    kinds = {"주주환원": "r1", "투자": "r2", "수주": "r3", "구조": "r4", "악재": "r5"}
    for d in (br.get("disc") or [])[:5]:
        k = kinds.get(d["kind"], "r4")
        detail_p = f'<p>{esc(d["line"])}</p>' if d.get("line") else ""
        disc_rows.append(f'''<div class="disc-row"><div class="rail {k}"></div><div>
        <span class="badge {k}">{esc(d["kind"])}</span>
        <h4>{esc(d["name"])} — {esc(d["what"])} ({esc(d["at"])})</h4>
        {detail_p}</div></div>''')
    disc_note = "DART 접수분(브리핑 파싱) · 접수시각 기준" if disc_rows else ""
    if not disc_rows:
        for n in (tabs.get("news") or [])[:5]:
            d = "호재" if "호재" in (n.get("impactDirection") or "") else ("악재" if "악재" in (n.get("impactDirection") or "") else "뉴스")
            k = {"호재": "r3", "악재": "r5"}.get(d, "r4")
            disc_rows.append(f'''<div class="disc-row"><div class="rail {k}"></div><div>
            <span class="badge {k}">{d}</span><h4>{esc((n.get('title') or '')[:70])}</h4>
            <p>{esc((n.get('press') or ''))} {esc((n.get('time') or ''))} · 네이버 뉴스</p></div></div>''')
        disc_note = "DART 공시를 브리핑에서 확인하지 못해 밤사이 뉴스로 대체했습니다."
    if not disc_rows:
        disc_rows.append('<div class="disc-row"><div class="rail r4"></div><div><span class="badge r4">안내</span>'
                         '<h4>공시·뉴스 데이터 미수집</h4><p>브리핑 파일과 뉴스 소스가 모두 비어 있습니다.</p></div></div>')

    chips = econ_chips(econ, 6)
    exp = (fk.get("contract") or {}).get("expiry")
    if exp:
        try:
            dt = datetime.strptime(exp, "%Y-%m-%d")
            if 0 <= (dt.date() - now.date()).days <= 21:
                chips.append(chip(date_label_kr(dt), "만기", "<b>코스피200 선물·옵션 만기</b>", "동시만기", hot=True))
        except Exception:  # noqa: BLE001
            pass
    if not chips:
        chips.append(chip("—", "—", "일정 데이터 미수집", "경제 캘린더 응답 없음"))

    t1 = (tabs.get("themes") or [{}])[0]
    hl_title = (f"{SLOT_KO[slot]} 정리 — 코스피 {fnum(kospi.get('price'))}({pct_s(kospi.get('changePct'))}) · "
                f"야간선물 {fnum(fut.get('price'))}({pct_s(fut.get('changePct'))})")
    bits = []
    if br.get("supply"):
        bits.append(f"확정 수급은 <b>외인 {eok_from_str(br['supply']['foreign'])}·기관 {eok_from_str(br['supply']['organ'])}</b>")
    if t1.get("name"):
        bits.append(f"주도 테마는 <b>{esc(t1.get('name'))}({pct_s(t1.get('avgPct'))})</b>")
    if sox.get("price"):
        bits.append(f"밤사이 필라델피아반도체 <b>{pct_s(sox.get('changePct'))}</b>")
    hl_sub = ". ".join(bits) + "." if bits else "실측 데이터 기준."

    vision = []
    if br.get("disc"):
        tally: dict[str, int] = {}
        for d in br["disc"]:
            tally[d["kind"]] = tally.get(d["kind"], 0) + 1
        parts = [f"{k} {n}건" for k, n in sorted(tally.items(), key=lambda kv: -kv[1])]
        vision.append(f"공시 {len(br['disc'])}건 = {' · '.join(parts)}. "
                      f"같은 방향으로 묶지 않고 건별로 거릅니다.")
    if fut.get("price"):
        vision.append(f"{'야간선물' if fut is night else '선물'} <b>{fnum(fut['price'])}({pct_s(fut.get('changePct'))})</b> — "
                      f"다음 거래일 시초 갭의 출발점입니다.")
    if kospi.get("price"):
        vision.append(f"코스피 종가 <b>{fnum(kospi['price'])}</b> · 고 {fnum(kospi.get('high'))} · 저 {fnum(kospi.get('low'))} — "
                      f"고점 대비 위치로 다음 날 박스를 잡습니다.")
    if econ and econ.get("nextHigh"):
        nx = econ["nextHigh"][0] if isinstance(econ["nextHigh"], list) else econ["nextHigh"]
        if isinstance(nx, dict):
            vision.append(f"가장 가까운 고영향 일정은 <b>{esc(nx.get('title',''))}</b>({esc(nx.get('dateLabel',''))})입니다.")
    if not vision:
        vision.append("실측 데이터 부족으로 시각을 만들지 못했습니다.")

    model = {
        "TITLE": f"폭스시그널 · {SLOT_KO[slot]} 자료 정리",
        "KICKER": f"폭스시그널 · {SLOT_KO[slot]} 핵심 자료 정리",
        "HTITLE": f"코스피 {fnum(kospi.get('price'))}<br>{'야간선물 ' + fnum(fut.get('price')) if fut.get('price') else SLOT_KO[slot] + ' 정리'}",
        "DATE_LINE": date_label_kr(now),
        "BASIS_LINE": f"{now.strftime('%H:%M')} 기준",
        "HL_TITLE": esc(hl_title),
        "HL_SUB": hl_sub,
        "SECT1": "오늘 장, 세 가지 시선",
        "SECT1_NOTE": f"{now.strftime('%m/%d')} 실측 기준",
        "VIEW_A": "".join(f"<li>{v}</li>" for v in va),
        "VIEW_B": "".join(f"<li>{v}</li>" for v in vb),
        "VIEW_C": "".join(f"<li>{v}</li>" for v in vc),
        "VIEW_NOTE": "세 칸은 서로를 반박하는 뷰가 아니라 같은 날의 서로 다른 층입니다.",
        "SECT2": "장 마감 후 핵심 공시·재료",
        "SECT2_NOTE": "접수시각 표기",
        "DISC_ROWS": "".join(disc_rows),
        "DISC_NOTE": disc_note,
        "SECT3": "다가오는 일정 (2~3주)",
        "SECT3_NOTE": "KST",
        "CHIPS": "".join(chips),
        "CHIPS_NOTE": "미국 일정은 ForexFactory 캘린더 예상치, 만기일은 KIS 근월물 기준입니다.",
        "CAPTION_KPIS": " · ".join(filter(None, [
            f"외인 {eok_from_str(br['supply']['foreign'])}" if br.get("supply") else "",
            f"기관 {eok_from_str(br['supply']['organ'])}" if br.get("supply") else "",
            f"DART 공시 {len(br['disc'])}건" if br.get("disc") else "",
        ])),
        # 마스코트 무드 판단용 — 코스피 등락률
        "_MASCOT_PCT": kospi.get("changePct"),
        "VISION": "".join(f"<li>{v}</li>" for v in vision),
        "FOOT": (f"자료: 네이버·KRX·KIS · 관제탑 /api/tabs-live · 브리핑·DART 접수분 · ForexFactory<br>"
                 f"생성 {now.strftime('%Y-%m-%d %H:%M')} KST · 과거 사례는 참고이며 미래 수익을 보장하지 않습니다."),
    }
    model.update(content)
    return model


# ────────────────────────────── mascot ──────────────────────────────
# 헤드라인 카드(.card.hero) 오른쪽 구석에 얹는다. 텍스트는 padding-right로 비켜 주고,
# 이미지는 top/bottom 고정 컨테이너 안에서만 커지므로 카드 밖으로 나가거나 글자를 가리지 않는다.
MASCOT_STYLE = """
/* ── 상황별 여우 마스코트(clean) ── */
.card.hero{padding-right:120px;}
.fox-mascot{position:absolute;top:0;right:12px;bottom:9px;width:100px;z-index:2;
  display:flex;align-items:flex-end;justify-content:center;pointer-events:none;}
.fox-mascot img{display:block;width:auto;height:auto;max-width:100%;max-height:min(100%,152px);
  filter:drop-shadow(0 6px 12px rgba(0,0,0,.35));}
"""


def prepare_mascot(mood: str, build_dir: Path) -> tuple[Path, dict] | None:
    """마스코트 PNG를 알파 기준으로 잘라(여백 0) 빌드 폴더에 쓴다.

    원본이 블로그용 가로 여백 캔버스로 바뀌어도 여우만 오려내 크기·비율이 일정하다.
    """
    ent = MASCOT_LIB.get(mood)
    if not ent:
        return None
    src = MASCOT_DIR / ent[0]
    if not src.exists():
        src = MASCOT_DIR.parent / ent[0]  # 여백 제거본이 없으면 원본으로 대체
    if not src.exists():
        log(f"  ! 마스코트 파일 없음 {src}")
        return None
    try:
        from PIL import Image
        with Image.open(src) as im0:
            src_size = list(im0.size)
            im = im0.convert("RGBA")
        bbox = im.split()[-1].getbbox()
        if bbox:
            im = im.crop(bbox)
        pad = 4
        canvas = Image.new("RGBA", (im.width + pad * 2, im.height + pad * 2), (0, 0, 0, 0))
        canvas.paste(im, (pad, pad), im)
        out = build_dir / f"fox_mascot_{mood}.png"
        canvas.save(out)
        return out, {"source": str(src), "src_size": src_size,
                     "trim_size": [canvas.width, canvas.height]}
    except Exception as e:  # noqa: BLE001
        log(f"  ! 마스코트 준비 실패 {src} ({e})")
        return None


def inject_mascot(out_html: str, mascot: dict, img_name: str) -> str:
    """마스코트 스타일과 마크업을 HTML 문자열에 끼워 넣는다(템플릿은 건드리지 않는다)."""
    block = (f'<div class="fox-mascot fox-{mascot["mood"]}">'
             f'<img src="{img_name}" alt="{esc(mascot["alt"])}"></div>')
    style = f'<style id="fox-mascot-style">{MASCOT_STYLE}</style>'
    if "</head>" in out_html:
        out_html = out_html.replace("</head>", style + "</head>", 1)
    anchor = '<div class="card hero">'
    if anchor in out_html:
        out_html = out_html.replace(anchor, anchor + "\n    " + block, 1)
    return out_html


# ────────────────────────────── render ──────────────────────────────
def render(kind: str, model: dict, outdir: Path, stamp: str,
           mascot: dict | None = None) -> tuple[Path, dict]:
    BUILD.mkdir(parents=True, exist_ok=True)
    for f in ("signal.css", "mock.css"):
        src_css = MOCK / f if f == "mock.css" else TPL / f
        if src_css.exists():
            shutil.copy2(src_css, BUILD / f)
    if not (BUILD / "assets").exists():
        (BUILD / "assets").symlink_to(MOCK / "assets")

    tpl = (TPL / f"type_{kind}.html").read_text(encoding="utf-8")

    def sub(m):
        k = m.group(1)
        return str(model.get(k, ""))

    out_html = re.sub(r"\{\{([A-Z0-9_]+)\}\}", sub, tpl)
    mascot_info = None
    if mascot:
        prep = prepare_mascot(mascot["mood"], BUILD)
        if prep:
            mp, minfo = prep
            out_html = inject_mascot(out_html, mascot, mp.name)
            mascot_info = {"mood": mascot["mood"], "label": mascot["label"],
                           "file": mp.name, **minfo}
    hp = BUILD / f"type_{kind}_{stamp}.html"
    hp.write_text(out_html, encoding="utf-8")

    from playwright.sync_api import sync_playwright

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--font-render-hinting=none"])
        page = browser.new_page(viewport={"width": 720, "height": 1600}, device_scale_factor=2)
        page.goto(hp.as_uri())
        page.wait_for_timeout(450)
        try:
            page.evaluate("document.fonts.ready")
        except Exception:  # noqa: BLE001
            pass
        page.wait_for_timeout(300)
        rep = page.evaluate(
            """() => {
            const W = 720;
            const out = { scrollWidth: document.documentElement.scrollWidth,
                          height: document.body.getBoundingClientRect().height,
                          mascot: null, wide: [], over: [] };
            const mk = document.querySelector('.fox-mascot img');
            if (mk) {
                const mr = mk.getBoundingClientRect();
                const hero = mk.closest('.card.hero');
                const hr = hero ? hero.getBoundingClientRect() : null;
                out.mascot = { w: +mr.width.toFixed(1), h: +mr.height.toFixed(1),
                    loaded: !!(mk.complete && mk.naturalWidth > 0),
                    inside: !!hr && (mr.left >= hr.left - 0.6 && mr.right <= hr.right + 0.6 &&
                                     mr.top >= hr.top - 0.6 && mr.bottom <= hr.bottom + 0.6),
                    inViewport: mr.right <= W + 0.6 && mr.left >= -0.6 };
            }
            document.querySelectorAll('*').forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width === 0 && r.height === 0) return;
                if (r.right > W + 0.6 || r.left < -0.6) out.wide.push({tag: el.tagName,
                    cls: (el.className||'').toString().slice(0,40), right: +r.right.toFixed(1),
                    text: (el.textContent||'').trim().slice(0,30)});
                if (el.scrollWidth - el.clientWidth > 2 && el.clientWidth > 0 &&
                    getComputedStyle(el).overflowX !== 'visible') out.over.push({tag: el.tagName,
                    cls: (el.className||'').toString().slice(0,40), sw: el.scrollWidth, cw: el.clientWidth});
            });
            return out;
        }"""
        )
        page.set_viewport_size({"width": 720, "height": max(600, int(rep["height"]) + 20)})
        page.wait_for_timeout(200)
        tmp_png = BUILD / f"type_{kind}_{stamp}.png"
        page.screenshot(path=str(tmp_png), full_page=True)
        browser.close()

    if rep["scrollWidth"] > 721:
        problems.append(f"가로 오버플로 {rep['scrollWidth']}px")
    if rep["wide"]:
        problems.append(f"화면 밖 요소 {len(rep['wide'])}건: {rep['wide'][:3]}")
    if rep["over"]:
        problems.append(f"내부 오버플로 {len(rep['over'])}건: {rep['over'][:3]}")
    mk = rep.get("mascot")
    if mascot_info and not mk:
        problems.append("마스코트 요소를 찾지 못함")
    if mk:
        if not mk["loaded"]:
            problems.append("마스코트 이미지 로드 실패")
        if not mk["inside"]:
            problems.append(f"마스코트가 카드 밖으로 나감 {mk}")
        if mascot_info:
            mascot_info["rendered"] = [mk["w"], mk["h"]]
            mascot_info["loaded"] = mk["loaded"]
            mascot_info["inside_card"] = mk["inside"]

    from PIL import Image

    im = Image.open(tmp_png)
    w, h = im.size
    size = tmp_png.stat().st_size
    metrics = {"width": w, "height": h, "bytes": size, "css_height": round(rep["height"]),
               "problems": problems}
    if mascot_info:
        metrics["mascot"] = mascot_info
    if size > 10 * 1024 * 1024:
        problems.append(f"10MB 초과 {size/1024/1024:.1f}MB")
    if w + h > 10000:
        problems.append(f"가로+세로 10000 초과 {w}+{h}")
    if max(w, h) / min(w, h) > 20:
        problems.append("가로세로 비율 20:1 초과")

    outdir.mkdir(parents=True, exist_ok=True)
    final = outdir / f"infographic_{kind.upper()}_{stamp}.png"
    shutil.copy2(tmp_png, final)
    # 보관용 HTML은 빌드 폴더의 CSS를 절대경로로 물려 두어야 나중에 열어도 스타일이 산다
    dbg_html = out_html.replace('href="signal.css"', f'href="{(BUILD / "signal.css").as_uri()}"')
    if mascot_info:
        dbg_html = dbg_html.replace(f'src="{mascot_info["file"]}"',
                                    f'src="{(BUILD / mascot_info["file"]).as_uri()}"')
    (outdir / f"infographic_{kind.upper()}_{stamp}.html").write_text(dbg_html, encoding="utf-8")
    return final, metrics


# ────────────────────────────── caption / send ──────────────────────────────
def build_caption(kind: str, model: dict, slot: str, now: datetime, metrics: dict) -> str:
    lines = [f"🦊 폭스시그널 · {SLOT_KO[slot]} 인포그래픽 ({date_label_kr(now)} {now.strftime('%H:%M')} 기준)"]
    title = re.sub(r"<[^>]+>", "", model.get("HL_TITLE", ""))
    if title:
        lines.append(title[:150])

    if model.get("CAPTION_KPIS"):
        lines.append(model["CAPTION_KPIS"])
    # KPI 카드에서 '라벨 값(등락)' 쌍을 뽑아 읽기 쉬운 한 줄로
    cards = re.findall(
        r'<div class="kpi [a-z]+"><div class="lbl">(.*?)</div><div class="num">(.*?)</div>'
        r'<div class="chg">(.*?)</div>', model.get("KPI_CARDS", ""))
    if cards and not model.get("CAPTION_KPIS"):
        bits = []
        for lbl, num, chg in cards[:4]:
            lbl = re.sub(r"<br>", " ", lbl).strip()
            lbl = re.sub(r"\(.*?\)", "", lbl).strip()
            bits.append(f"{lbl} {num} ({chg.strip()})")
        lines.append(" · ".join(bits))

    if model.get("CAPTION_SCEN"):
        lines.append(model["CAPTION_SCEN"])
    if kind == "b":
        vision = re.sub(r"<[^>]+>", "", model.get("SECT1", ""))
        lines.append(f"📊 {vision} — 이미지에서 대금·수급 확인")
    lines.append("")
    lines.append(f"🔍 내 종목 수급·테마 1초 체커 {CHECKER}")
    lines.append("※ 실측 데이터 기준 · 투자 판단의 최종 책임은 투자자에게 있습니다.")
    txt = "\n".join(lines)
    return txt[:1024]


def telegram_credentials() -> tuple[str, str]:
    env = ROOT / ".secrets" / "telegram.env"
    token = chat = None
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("TELEGRAM_BOT_TOKEN="):
                token = line.split("=", 1)[1].strip()
            elif line.startswith("TELEGRAM_CHANNEL="):
                chat = line.split("=", 1)[1].strip()
    return os.environ.get("TELEGRAM_BOT_TOKEN", token), os.environ.get("TELEGRAM_CHANNEL", chat)


def build_photo_form(png: Path, caption: str, chat: str, mode: str = "photo") -> tuple[str, bytes, str]:
    """sendPhoto/sendDocument용 multipart form을 만든다(전송과 분리해 검증 가능하게)."""
    import mimetypes

    meth = "sendPhoto" if mode == "photo" else "sendDocument"
    fld = "photo" if mode == "photo" else "document"
    boundary = "----foxsignal" + now_stamp()
    ctype = mimetypes.guess_type(png.name)[0] or "image/png"
    data = png.read_bytes()
    body = bytearray()
    body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n{chat}\r\n".encode()
    body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"caption\"\r\n\r\n").encode()
    body += caption.encode("utf-8") + b"\r\n"
    body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{fld}\"; filename=\"{png.name}\"\r\n"
             f"Content-Type: {ctype}\r\n\r\n").encode()
    body += data + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    return f"/{meth}", bytes(body), f"multipart/form-data; boundary={boundary}"


def send_telegram(png: Path, caption: str, mode: str = "photo") -> dict:
    token, chat = telegram_credentials()
    if not token or not chat:
        raise SystemExit("TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL 미설정")
    if len(caption) > 1024:
        caption = caption[:1021] + "..."
    path, body, ctype = build_photo_form(png, caption, chat, mode)
    req = urllib.request.Request(f"https://api.telegram.org/bot{token}{path}", data=body,
                                 headers={"Content-Type": ctype})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode())


def now_stamp() -> str:
    return datetime.now(KST).strftime("%H%M%S")


def publish_latest(png: Path) -> list[str]:
    """완성 PNG를 웹 데이터 경로(data/infographic_latest.png)로 원자적 교체 복사한다.

    AI 스튜디오 다운로드 버튼·블로그 본문 침부가 바로 이 파일을 쓴다.
    복사 뒤 PIL로 다시 열어 픽셀 크기가 같은지 검증하고, 실패한 경로는 로그에 남긴다.
    """
    from PIL import Image

    written: list[str] = []
    with Image.open(png) as src_im:
        want = src_im.size
    for d in LATEST_WEB_DIRS:
        try:
            d.mkdir(parents=True, exist_ok=True)
            dst = d / "infographic_latest.png"
            tmp = d / "infographic_latest.png.tmp"
            shutil.copy2(png, tmp)
            os.replace(tmp, dst)
            with Image.open(dst) as im:
                im.verify()
            with Image.open(dst) as im:
                got = im.size
            if got != want:
                log(f"  ! 웹 데이터 검증 불일치 {dst} {got} != {want}")
                continue
            written.append(str(dst))
        except Exception as e:  # noqa: BLE001
            log(f"  ! 웹 데이터 저장 실패 {d} ({e})")
    return written


# ────────────────────────────── main ──────────────────────────────
def main() -> None:
    # Playwright Chromium이 쓰는 시스템 라이브러리 경로(작업환경 기본값)
    if not os.environ.get("LD_LIBRARY_PATH") and (ROOT / ".libs").exists():
        os.environ["LD_LIBRARY_PATH"] = str(ROOT / ".libs")
    ap = argparse.ArgumentParser()
    ap.add_argument("--slot", choices=list(SLOT_TYPE), required=True)
    ap.add_argument("--type", choices=["a", "b", "c"], help="슬롯 기본형을 덮어쓴다")
    ap.add_argument("--content", help="서술형 문장 오버라이드 JSON")
    ap.add_argument("--outdir", help="출력 폴더(기본 downloads/content_auto/<날짜>/<슬롯>)")
    ap.add_argument("--send", action="store_true", help="텔레그램 채널로 실제 발송")
    ap.add_argument("--send-mode", choices=["photo", "document"], default="photo")
    ap.add_argument("--mascot", choices=["auto", *MASCOT_LIB, "none"], default="auto",
                    help="여우 마스코트 무드 강제(기본 auto=장세로 자동, none=빼기)")
    ap.add_argument("--no-publish", dest="publish", action="store_false",
                    help="data/infographic_latest.png 로 복사하지 않는다")
    ap.set_defaults(publish=True)
    ap.add_argument("--dump-model", help="생성에 쓴 모델 JSON 저장 경로")
    ap.add_argument("--caption-extra", default="")
    args = ap.parse_args()

    now = datetime.now(KST)
    kind = args.type or SLOT_TYPE[args.slot]
    log(f"[1/4] 실측 데이터 수집 · 슬롯 {args.slot} · {kind.upper()}형 · {now:%Y-%m-%d %H:%M} KST")
    src = collect(now)
    for k in ("stock", "tabs", "macro", "econ", "sox", "nq", "fx"):
        log(f"      {k}: {'ok' if src.get(k) else 'MISS'}")

    content = {}
    if args.content:
        content = json.loads(Path(args.content).read_text(encoding="utf-8"))
        if isinstance(content.get("model"), dict):
            content = content["model"]
        log(f"      content override {len(content)}필드")

    log(f"[2/4] {kind.upper()}형 모델 구성")
    if kind == "a":
        model = build_a(src, content, now)
    elif kind == "b":
        model = build_b(src, content, now, args.slot)
    else:
        model = build_c(src, content, now, args.slot)

    if args.dump_model:
        Path(args.dump_model).parent.mkdir(parents=True, exist_ok=True)
        Path(args.dump_model).write_text(json.dumps(model, ensure_ascii=False, indent=1), encoding="utf-8")

    mascot = pick_mascot(kind, args.slot, model, args.mascot)
    log(f"      마스코트: {mascot['label'] + ' (' + mascot['mood'] + ')' if mascot else '없음'}")

    stamp = now.strftime("%Y%m%d_%H%M")
    outdir = Path(args.outdir) if args.outdir else ROOT / "downloads" / "content_auto" / now.strftime("%Y-%m-%d") / args.slot
    log(f"[3/4] Playwright 렌더 → {outdir}")
    png, metrics = render(kind, model, outdir, stamp, mascot=mascot)
    log(f"      PNG {metrics['width']}x{metrics['height']} · {metrics['bytes']/1024:.0f}KB · CSS높이 {metrics['css_height']}px")
    mk = metrics.get("mascot")
    if mk:
        log(f"      마스코트 {mk['label']} · 화면 {mk['rendered'][0]:.0f}x{mk['rendered'][1]:.0f}px"
            f" · 카드 안 {mk['inside_card']} · 로드 {mk['loaded']}"
            f" · 파일 {mk['trim_size'][0]}x{mk['trim_size'][1]}")
    if metrics["problems"]:
        log("      ! 레이아웃 문제: " + " | ".join(metrics["problems"]))
    else:
        log("      OK — 오버플로/잘림 0건")

    published = publish_latest(png) if args.publish else []
    for p in published:
        log(f"      웹 데이터 저장 → {p}")
    if args.publish and not published:
        log("      ! 웹 데이터 저장 경로 없음(둘 다 실패)")

    caption = build_caption(kind, model, args.slot, now, metrics) + (("\n" + args.caption_extra) if args.caption_extra else "")
    log(f"[4/4] {'발송' if args.send else '드라이런(발송 안 함)'} · caption {len(caption)}자")
    if args.send:
        res = send_telegram(png, caption, args.send_mode)
        mid = (res.get("result") or {}).get("message_id")
        log(f"      Telegram {args.send_mode} 전송 완료 message_id={mid} chat={res.get('result',{}).get('chat',{}).get('username')}")
    else:
        log("      캡션 미리보기:\n" + "\n".join("        " + l for l in caption.splitlines()))
    print(f"RESULT::{json.dumps({'png': str(png), 'type': kind, 'slot': args.slot, 'sent': bool(args.send),
                                 'published': published, 'mascot': (mascot or {}).get('mood'),
                                 'metrics': metrics, 'caption': caption}, ensure_ascii=False)}")


if __name__ == "__main__":
    main()
