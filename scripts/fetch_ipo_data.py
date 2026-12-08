#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🆕 공모주 일정 수집 — 38커뮤니케이션 + ipokorea → ipo-latest.json · window.IPO_DATA

관제탑 '🆕 신규상장주' 탭이 읽는 공모주 데이터를 만든다.
  · 38커뮤니케이션: 공모주청약일정(o=k) · 수요예측결과(o=r1) · 종목상세(o=v&no=…)
  · ipokorea: 공모주캘린더(/ipo-calendar/YYYY/MM) · 종목상세(/ipo/<종목명>) — 유통물량·상장예정주식수
두 곳을 합쳐 날짜·공모가·경쟁률·의무보유확약·유통물량을 채우고 100점 채점표(4항목)를 붙인다.

    python3 scripts/fetch_ipo_data.py                 # 수집 → data/ipo-latest.json ×2 + index.html ×2
    python3 scripts/fetch_ipo_data.py --no-html        # JSON 만
    python3 scripts/fetch_ipo_data.py --dry --no-html  # 수집·검증만(파일 없음)
    python3 scripts/fetch_ipo_data.py --out-dir /tmp/x --no-html   # 테스트용
    python3 scripts/fetch_ipo_data.py --check          # 지금 파일 요약

■ 채점 기준(4항목 100점) — 화면 '공모주 점수'와 같은 값, 파일의 `scoring` 에 그대로 실어 보낸다
  ① 기관경쟁률 30 · ② 의무보유확약 25 · ③ 유통물량 25(비율 12.5 + 금액 12.5) · ④ 밴드 위치 20
  확정공모가·경쟁률·확약은 수요예측 종료 뒤에만 생기므로, 확인된 항목만 100점으로 환산한다(scoreBasis).

■ 안전장치
  · 수집이 실패해 행이 비면 **기존 파일을 건드리지 않고** exit 1 (auto_update_all_tabs 는 기존 캐시를 유지).
  · 38 일정에서 빠진 종목은 이미 확인된 값(코드·공모주식수·환불일·상장일)을 유지하고, 새 값이 보이면 교체.
  · 원문 응답은 scripts/.cache/ipo_source_cache.json 에 12시간 캐시 — 장중 15분 주기 재수집을 막는다.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(HERE)                  # sd_live
WORKSPACE = os.path.dirname(ROOT)
CACHE_DIR = os.path.join(HERE, ".cache")
CACHE_PATH = os.path.join(CACHE_DIR, "ipo_source_cache.json")
TARGETS = [
    os.path.join(ROOT, "public", "data", "ipo-latest.json"),
    os.path.join(WORKSPACE, "deploy_repo", "data", "ipo-latest.json"),
]
PREV_JSON = TARGETS[1]
BODIES = [
    os.path.join(ROOT, "public", "index.html"),
    os.path.join(WORKSPACE, "deploy_repo", "index.html"),
]
START = "<!-- IPO_DATA_START -->"
END = "<!-- IPO_DATA_END -->"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
WD = "월화수목금토일"
CACHE_TTL = 12 * 3600

SCORE_RULES = {
    "instCompetition": {
        "label": "① 기관경쟁률", "max": 30,
        "steps": [[1500, 30], [1000, 26], [700, 22], [400, 17], [200, 12], [100, 8], [50, 4], [0, 0]],
        "note": "1500:1↑30 · 1000↑26 · 700↑22 · 400↑17 · 200↑12 · 100↑8 · 50↑4 · 그 미만 0",
    },
    "lockup": {
        "label": "② 의무보유확약", "max": 25,
        "steps": [[20, 25], [10, 20], [5, 15], [2, 10], [1, 6], [0.01, 3], [-1, 0]],
        "note": "20%↑25 · 10%↑20 · 5%↑15 · 2%↑10 · 1%↑6 · 0%초과 3 · 0% 0",
    },
    "float": {
        "label": "③ 유통물량 가벼움", "max": 25,
        "ratioSteps": [[15, 12.5], [25, 9], [35, 6], [50, 3], [999, 0]],
        "amountSteps": [[100, 12.5], [300, 9], [500, 6], [1000, 3], [1000000000, 0]],
        "note": "상장일 유통비율 15%↓12.5·25%↓9·35%↓6·50%↓3 / 유통금액 100억↓12.5·300억↓9·500억↓6·1000억↓3",
    },
    "band": {
        "label": "④ 공모가 밴드 위치", "max": 20,
        "steps": [["over", 20], ["top", 17], ["upper", 13], ["lower", 9], ["low", 6], ["below", 2]],
        "note": "밴드 상단 초과 20 · 상단 17 · 상단 50% 이내 13 · 하단 50% 이내 9 · 하단 6 · 하단 미만 2",
    },
}
BAND_LABELS = {
    "over": "밴드 상단 초과", "top": "밴드 상단", "upper": "밴드 상단 50% 이내",
    "lower": "밴드 하단 50% 이내", "low": "밴드 하단", "below": "하단 미만",
}
NOTES = [
    "확정공모가·기관경쟁률·의무보유확약은 수요예측 종료 뒤에만 값이 생깁니다(없으면 null → 화면 '집계 대기').",
    "유통금액은 ipokorea 상장일 유통주식수 × (확정공모가, 없으면 밴드 상단)으로 계산한 값입니다.",
    "예상 시총(mcapFixedEok)은 상장예정주식수 × 확정공모가 계산값이며, 확정 전에는 null 입니다.",
    "상장일 유통물량 공개 전이면 점수는 확인된 3개 항목을 100점으로 환산한 값입니다(scoreBasis 표기).",
    "스팩(SPAC)은 변별력이 없어 기본 목록에서 숨기고 '스팩 포함' 칩으로만 봅니다.",
    "38 일정에서 빠진 종목은 이미 확인된 값(종목코드·공모주식수·환불일·상장일)을 유지하며, 새 값이 확인되면 교체합니다.",
]


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def now_kst() -> datetime:
    return datetime.now(KST)


def today() -> date:
    return now_kst().date()


# ────────────────────────────────────────────────────────────────── HTTP·캐시
def http_get(url: str, encoding: str | None = None, timeout: int = 25, retries: int = 3) -> str:
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                blob = r.read()
            if encoding:
                return blob.decode(encoding, "replace")
            for enc in ("utf-8", "cp949"):
                try:
                    return blob.decode(enc)
                except UnicodeDecodeError:
                    continue
            return blob.decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"{url} — {last}")


def load_cache() -> dict:
    try:
        with open(CACHE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return {}


def save_cache(cache: dict) -> None:
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        tmp = CACHE_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False)
        os.replace(tmp, CACHE_PATH)
    except Exception as e:  # noqa: BLE001
        log(f"[WARN] 캐시 저장 실패 — {e}")


def fresh(entry, ttl=CACHE_TTL) -> bool:
    try:
        t = datetime.fromisoformat(entry.get("fetchedAt"))
        if t.tzinfo is None:
            t = t.replace(tzinfo=KST)
        return (now_kst() - t).total_seconds() < ttl
    except Exception:  # noqa: BLE001
        return False


# ───────────────────────────────────────────────────────────── 텍스트 헬퍼
def strip_tags(s: str) -> str:
    s = re.sub(r"<script.*?</script>", " ", s, flags=re.S)
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&#39;", "'")
    return re.sub(r"[ \t\r\n]+", " ", s).strip()


def num(s) -> float | None:
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return float(s)
    t = str(s).replace(",", "").replace("%", "").replace("원", "").strip()
    t = t.replace(":", "")
    m = re.search(r"-?\d+(?:\.\d+)?", t)
    return float(m.group(0)) if m else None


def iso(s: str | None) -> str | None:
    """'2026.12.17' · '2026-12-17' · '12/17' → 'YYYY-MM-DD' (연도 없으면 기준연도 추정)."""
    if not s:
        return None
    s = str(s).strip()
    m = re.search(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.search(r"(\d{1,2})[./](\d{1,2})", s)
    if m:
        mm, dd = int(m.group(1)), int(m.group(2))
        y = today().year
        if mm < today().month - 6:      # 12월에 본 '1/5' 는 내년
            y += 1
        return f"{y:04d}-{mm:02d}-{dd:02d}"
    return None


def parse_period(s: str | None) -> tuple[str | None, str | None]:
    """'2026.12.17~12.18' · '12/17~18' · '2026.11.30' → (시작, 끝) ISO."""
    if not s:
        return None, None
    s = strip_tags(str(s))
    parts = re.split(r"\s*[~\-]\s*", s.replace("–", "-"), maxsplit=1) if "~" in s or "-" in s else [s]
    if len(parts) == 1:
        one = iso(parts[0])
        return one, one
    a, b = parts[0], parts[1]
    start = iso(a)
    if not start:
        return None, None
    m = re.match(r"^\s*(\d{1,2})[./](\d{1,2})\s*$", b)
    if m:
        end = f"{start[:4]}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    else:
        end = iso(b) or start
    return start, end


def label_of(d: str | None) -> str | None:
    if not d:
        return None
    try:
        dt = datetime.strptime(d, "%Y-%m-%d")
    except ValueError:
        return None
    return f"{dt.month}/{dt.day}({WD[dt.weekday()]})"


def dday_of(d: str | None, base: date | None = None) -> int | None:
    if not d:
        return None
    try:
        dt = datetime.strptime(d, "%Y-%m-%d").date()
    except ValueError:
        return None
    return (dt - (base or today())).days


def comma(n) -> str:
    return format(int(round(float(n))), ",")


# ──────────────────────────────────────────────────────── 38커뮤니케이션
def fetch_38_list(kind: str = "k", cache: dict | None = None) -> list[dict]:
    """kind 'k' = 공모주 청약일정, 'r1' = 수요예측 결과."""
    cache = cache if cache is not None else {}
    key = f"38_{kind}"
    if fresh(cache.get(key) or {}):
        return cache[key]["rows"]
    url = f"http://www.38.co.kr/html/fund/?o={kind}"
    html = http_get(url, encoding="euc-kr")
    i = html.find('summary="공모주 청약일정"' if kind == "k" else 'summary="수요예측결과"')
    if i < 0:
        raise RuntimeError(f"38 o={kind} 표를 찾지 못했습니다")
    seg = html[i:html.find("</tbody>", i)]
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", seg, re.S):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
        if len(cells) < 5:
            continue
        text = [strip_tags(c) for c in cells]
        link = re.search(r"no=(\d+)", cells[0])
        item = {"name": text[0], "no38": link.group(1) if link else None}
        if kind == "k":
            item.update({
                "subPeriodRaw": text[1],
                "fixedPriceRaw": text[2],
                "bandRaw": text[3],
                "retailCompetition": text[4] or None,
                "managers": text[5] if len(text) > 5 else None,
            })
        else:
            item.update({
                "demandEndRaw": text[1],
                "bandRaw": text[2],
                "fixedPriceRaw": text[3],
                "amountMillionRaw": text[4],
                "instCompetitionRaw": text[5],
                "lockupRaw": text[6],
                "managers": text[7] if len(text) > 7 else None,
            })
        if item.get("name"):
            rows.append(item)
    cache[key] = {"fetchedAt": now_kst().isoformat(), "rows": rows}
    return rows


def _detail_field(html: str, label: str) -> str | None:
    """38 상세 표의 `라벨</td><td>값` 한 칸."""
    m = re.search(re.escape(label) + r"\s*</t[dh]>\s*<t[dh][^>]*>(.*?)</t[dh]>", html, re.S)
    if not m:
        return None
    v = strip_tags(m.group(1))
    return v or None


def fetch_38_detail(no38: str, cache: dict, ttl: int = CACHE_TTL) -> dict:
    store = cache.setdefault("38_detail", {})
    entry = store.get(str(no38))
    if entry and fresh(entry, ttl):
        return entry["data"]
    url = f"http://www.38.co.kr/html/fund/?o=v&no={urllib.parse.quote(str(no38))}"
    html = http_get(url, encoding="euc-kr")
    band_raw = _detail_field(html, "희망공모가액") or _detail_field(html, "희망공모가")
    fixed_raw = _detail_field(html, "확정공모가")
    data = {
        "name": _detail_field(html, "종목명"),
        "marketRaw": _detail_field(html, "시장구분"),
        "codeRaw": _detail_field(html, "종목코드"),
        "industry": _detail_field(html, "업종"),
        "offerSharesRaw": _detail_field(html, "총공모주식수"),
        "bandRaw": band_raw,
        "fixedPriceRaw": fixed_raw,
        "managers": _detail_field(html, "주간사"),
        "demandPeriodRaw": _detail_field(html, "수요예측일"),
        "subPeriodRaw": _detail_field(html, "공모청약일"),
        "refundDateRaw": _detail_field(html, "환불일"),
        "listingDateRaw": _detail_field(html, "상장일"),
        "instCompetitionRaw": _detail_field(html, "기관경쟁률"),
        "lockupRaw": _detail_field(html, "의무보유확약"),
        "progressRaw": _detail_field(html, "진행상황"),
    }
    store[str(no38)] = {"fetchedAt": now_kst().isoformat(), "data": data}
    return data


# ───────────────────────────────────────────────────────────────── ipokorea
def fetch_ipokorea_month(y: int, m: int, cache: dict) -> list[dict]:
    store = cache.setdefault("ipokorea_month", {})
    key = f"{y:04d}-{m:02d}"
    entry = store.get(key)
    if entry and fresh(entry):
        return entry["rows"]
    url = f"https://ipokorea.kr/ipo-calendar/{y}/{m}"
    html = http_get(url)
    text = strip_tags(re.sub(r"<script.*?</script>", " ", html, flags=re.S))
    # 표 행: 종목명 / 수요예측 / 청약 / 공모가 / 상장일
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.S):
        cells = [strip_tags(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, re.S)]
        if len(cells) < 4 or not cells[0] or cells[0] in ("종목", "종목명"):
            continue
        if not re.search(r"\d", " ".join(cells[1:3])):
            continue
        rows.append({"name": cells[0], "demandRaw": cells[1], "subRaw": cells[2],
                     "priceRaw": cells[3], "listingRaw": cells[4] if len(cells) > 4 else None})
    if not rows and text:
        log(f"[WARN] ipokorea {key} 표 파싱 0행")
    store[key] = {"fetchedAt": now_kst().isoformat(), "rows": rows}
    return rows


def fetch_ipokorea_detail(name: str, cache: dict, ttl: int = 24 * 3600) -> dict:
    store = cache.setdefault("ipo_detail", {})
    entry = store.get(name)
    if entry and fresh(entry, ttl):
        return entry["data"]
    if re.search(r"스팩|SPAC|리츠", name, re.I):
        store[name] = {"fetchedAt": now_kst().isoformat(), "data": {}}
        return {}
    url = "https://ipokorea.kr/ipo/" + urllib.parse.quote(name)
    try:
        html = http_get(url, retries=2)
    except urllib.error.HTTPError as e:  # 404(상세 없음)·429(호출 제한)는 실패로 캐시해 재호출을 막는다
        log(f"[WARN] ipokorea 상세 없음/제한 {name} — HTTP {e.code}")
        store[name] = {"fetchedAt": now_kst().isoformat(), "data": {}, "error": f"HTTP {e.code}"}
        return {}
    except Exception as e:  # noqa: BLE001
        log(f"[WARN] ipokorea 상세 실패 {name} — {e}")
        return {}
    text = strip_tags(re.sub(r"<script.*?</script>", " ", html, flags=re.S))

    def after(label: str, n: int = 1) -> str | None:
        m = re.search(re.escape(label) + r"\s*([0-9,.]+)", text)
        return m.group(1) if m else None

    total = after("상장예정주식수")
    shares = after("공모주식수")
    float_pct = float_shares = None
    m = re.search(r"상장일\s*([\d.]+)\s*%\s*\(([\d,]+)\s*주\)", text)
    if m:
        float_pct = num(m.group(1))
        float_shares = num(m.group(2))
    products = None
    m = re.search(r"주요제품\s*:\s*(.+?)(?:자주 묻는|$)", text)
    if m:
        products = m.group(1).strip()[:160]
    managers = None
    m = re.search(r"주관사\s*:\s*(.+?)(?:주요제품|$)", text)
    if m:
        managers = m.group(1).strip()
    listing = None
    m = re.search(r"상장일\s*(\d{4}-\d{2}-\d{2})", text)
    if m:
        listing = m.group(1)
    data = {"totalSharesRaw": total, "offerSharesRaw": shares, "floatPct": float_pct,
            "floatShares": float_shares, "products": products, "managers": managers,
            "listingDateRaw": listing}
    store[name] = {"fetchedAt": now_kst().isoformat(), "data": data}
    return data


# ───────────────────────────────────────────────────────────── 병합·계산
def clean_name(name: str) -> tuple[str, str]:
    raw = re.sub(r"\s+", " ", str(name or "")).strip()
    short = re.sub(r"\s*\(구[.\s].*?\)", "", raw).strip()
    return short or raw, raw


def band_key(fixed: float | None, low: float | None, high: float | None) -> str | None:
    if fixed is None or low is None or high is None:
        return None
    if fixed > high:
        return "over"
    if fixed == high:
        return "top"
    mid = (low + high) / 2
    if fixed > mid:
        return "upper"
    if fixed == low:
        return "low"
    if fixed > low:
        return "lower"
    return "below"


def step_score(steps, value: float | None) -> float | None:
    """구간표 → 점수. 임계값이 **내림차순**(1500→50)이면 '이상', 오름차순(15→999)이면 '이하'."""
    if value is None:
        return None
    vals = [float(t) for t, _ in steps]
    descending = len(vals) > 1 and vals[0] > vals[-1]
    for threshold, score in steps:
        t = float(threshold)
        if (value >= t) if descending else (value <= t):
            return float(score)
    return 0.0


def score_item(it: dict) -> None:
    inst = it.get("instCompetition")
    lock = it.get("lockupPct")
    ratio = it.get("floatRatioPct")
    amount = it.get("floatAmountEok")
    parts = {
        "inst": step_score(SCORE_RULES["instCompetition"]["steps"], inst),
        "lockup": step_score(SCORE_RULES["lockup"]["steps"], lock),
        "float": None,
        "band": None,
    }
    if ratio is not None or amount is not None:
        r = step_score(SCORE_RULES["float"]["ratioSteps"], ratio) or 0.0
        a = step_score(SCORE_RULES["float"]["amountSteps"], amount) or 0.0
        parts["float"] = r + a
    bk = it.get("bandPositionKey")
    if bk:
        parts["band"] = dict((k, v) for k, v in SCORE_RULES["band"]["steps"]).get(bk)
    if it.get("fixedPrice") is None:
        it["score"] = None
        it["scoreParts"] = None
        it["scoreBasis"] = None
        it["scoreState"] = "집계 대기"
        return
    known = {k: v for k, v in parts.items() if v is not None}
    if not known:
        it["score"] = None
        it["scoreParts"] = None
        it["scoreBasis"] = None
        it["scoreState"] = "집계 대기"
        return
    max_by_part = {"inst": SCORE_RULES["instCompetition"]["max"],
                   "lockup": SCORE_RULES["lockup"]["max"],
                   "float": SCORE_RULES["float"]["max"],
                   "band": SCORE_RULES["band"]["max"]}
    total_max = sum(max_by_part[k] for k in known)
    got = sum(known.values())
    if len(known) == 4:
        it["score"] = round(got, 1)
        it["scoreBasis"] = "4항목"
    else:
        it["score"] = round(got / total_max * 100, 1)
        it["scoreBasis"] = f"{len(known)}항목 환산(100점)"
    it["scoreParts"] = {k: (round(v, 1) if v is not None else None) for k, v in parts.items()}
    it["scoreComplete"] = len(known) == 4


def finish_item(it: dict) -> dict:
    """파생 필드(라벨·D-day·밴드 위치·점수)를 계산한다."""
    base = today()
    for key in ("demandStart", "demandEnd", "subStart", "subEnd", "refundDate", "listingDate"):
        it[f"{key}Label"] = label_of(it.get(key))
        it[f"{key}Dday"] = dday_of(it.get(key), base)
    it["demandPeriodLabel"] = " ~ ".join(x for x in (it.get("demandStartLabel"), it.get("demandEndLabel")) if x) or None
    it["subPeriodLabel"] = " ~ ".join(x for x in (it.get("subStartLabel"), it.get("subEndLabel")) if x) or None
    low, high = it.get("bandLow"), it.get("bandHigh")
    it["bandLabel"] = f"{comma(low)}~{comma(high)}원" if low and high else None
    it["bandPositionKey"] = band_key(it.get("fixedPrice"), low, high)
    it["bandPosition"] = BAND_LABELS.get(it["bandPositionKey"]) if it["bandPositionKey"] else None
    offer = it.get("offerShares")
    price = it.get("fixedPrice") or high
    it["amountEok"] = round(offer * price / 1e8, 1) if offer and price else None
    total = it.get("totalSharesEst") or it.get("totalShares")
    it["mcapFixedEok"] = round(total * it["fixedPrice"] / 1e8, 1) if total and it.get("fixedPrice") else None
    if it.get("floatShares"):
        b = it.get("fixedPrice") or high
        it["floatAmountEok"] = round(it["floatShares"] * b / 1e8, 1) if b else None
        it["floatAmountBasis"] = "확정공모가" if it.get("fixedPrice") else "밴드 상단"
    it["isSpac"] = bool(re.search(r"스팩|SPAC", str(it.get("name") or ""), re.I))
    it["demandStage"] = stage_of(it)
    score_item(it)
    return it


def stage_of(it: dict) -> str | None:
    """공모 단계 표기 — 원본과 같은 세 가지 값만 쓴다(수요예측 완료/진행/예정).

    화면은 이 값을 그대로 칩으로 그리므로 새 값을 만들지 않는다(상장 여부는 listingDate 로 판단).
    """
    t = today()

    def d(x):
        try:
            return datetime.strptime(x, "%Y-%m-%d").date()
        except (TypeError, ValueError):
            return None

    ds, de = d(it.get("demandStart")), d(it.get("demandEnd"))
    if it.get("instCompetition") is not None or (de and de < t):
        return "수요예측 완료"
    if ds and ds <= t and (de is None or t <= de):
        return "수요예측 진행"
    if ds and ds > t:
        return "수요예측 예정"
    return None


def merge(prev_items: list[dict], k_rows: list[dict], r1_rows: list[dict],
          cache: dict, fetch_detail: bool = True) -> dict[str, dict]:
    items: dict[str, dict] = {}

    def put(name: str, data: dict, source: str) -> None:
        short, raw = clean_name(name)
        if not short:
            return
        it = items.setdefault(short, {"name": short, "rawName": raw, "sources": []})
        for k, v in data.items():
            if v not in (None, "", []):
                it[k] = v
        if source not in it["sources"]:
            it["sources"].append(source)

    # 1) 지난 스냅샷(이미 확인된 값 유지)
    for p in prev_items or []:
        if not isinstance(p, dict):
            continue
        data = {k: v for k, v in p.items()
                if k not in ("name", "rawName", "sources", "score", "scoreParts", "scoreBasis",
                             "scoreComplete", "scoreState", "demandStage") and not k.endswith("Label")
                and not k.endswith("Dday")}
        put(p.get("rawName") or p.get("name"), data, "이전 스냅샷")
    # 2) 38 청약일정
    for r in k_rows:
        sub_start, sub_end = parse_period(r.get("subPeriodRaw"))
        fixed = num(r.get("fixedPriceRaw"))
        low, high = parse_band(r.get("bandRaw"))
        put(r["name"], {
            "no38": r.get("no38"), "subStart": sub_start, "subEnd": sub_end,
            "fixedPrice": fixed, "bandLow": low, "bandHigh": high,
            "retailCompetition": r.get("retailCompetition"), "managers": r.get("managers"),
        }, "38co.kr 공모주청약일정")
    # 3) 38 수요예측 결과
    for r in r1_rows:
        fixed = num(r.get("fixedPriceRaw"))
        low, high = parse_band(r.get("bandRaw"))
        demand_start, demand_end = parse_period(r.get("demandEndRaw"))
        put(r["name"], {
            "no38": r.get("no38"), "fixedPrice": fixed, "bandLow": low, "bandHigh": high,
            "demandStart": demand_start, "demandEnd": demand_end,
            "instCompetition": num(r.get("instCompetitionRaw")),
            "lockupPct": num(r.get("lockupRaw")), "managers": r.get("managers"),
        }, "38co.kr 수요예측결과")

    # 4) 38 종목상세 — 코드·시장·주식수·주요일정(상장일·환불일)·경쟁률
    if fetch_detail:
        targets = [it for it in items.values() if it.get("no38")]
        with ThreadPoolExecutor(max_workers=4) as ex:
            results = list(ex.map(lambda it: (it, safe(fetch_38_detail, it["no38"], cache)), targets))
        for it, det in results:
            if not det:
                continue
            put(it["name"], detail_to_fields(det), f"38co.kr 종목상세 no={it['no38']}")
            it["sources"].append("38co.kr 종목상세") if "38co.kr 종목상세" not in it["sources"] else None
    return items


def safe(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except Exception as e:  # noqa: BLE001
        log(f"[WARN] {fn.__name__} 실패 — {e}")
        return None


def parse_band(raw: str | None) -> tuple[float | None, float | None]:
    if not raw:
        return None, None
    nums = re.findall(r"\d[\d,]*", str(raw))
    vals = [num(x) for x in nums]
    vals = [v for v in vals if v]
    if len(vals) >= 2:
        return min(vals[0], vals[1]), max(vals[0], vals[1])
    if len(vals) == 1:
        return vals[0], vals[0]
    return None, None


def detail_to_fields(det: dict) -> dict:
    low, high = parse_band(det.get("bandRaw"))
    demand_start, demand_end = parse_period(det.get("demandPeriodRaw"))
    sub_start, sub_end = parse_period(det.get("subPeriodRaw"))
    code = re.sub(r"[^0-9A-Z]", "", str(det.get("codeRaw") or "").upper())[:6]
    market = str(det.get("marketRaw") or "").strip()
    return {
        "code": code or None,
        "market": ("KOSDAQ" if "코스닥" in market else "KOSPI" if "유가" in market or "거래소" in market else market or None),
        "bandLow": low, "bandHigh": high,
        "fixedPrice": num(det.get("fixedPriceRaw")),
        "offerShares": num(det.get("offerSharesRaw")),
        "demandStart": demand_start, "demandEnd": demand_end,
        "subStart": sub_start, "subEnd": sub_end,
        "refundDate": iso(det.get("refundDateRaw")),
        "listingDate": iso(det.get("listingDateRaw")),
        "instCompetition": num(det.get("instCompetitionRaw")),
        "lockupPct": num(det.get("lockupRaw")),
        "managers": det.get("managers") or None,
        "industry": det.get("industry") or None,
    }


# ─────────────────────────────────────────────────────────── 수집 오케스트레이션
def collect(months_back: int = 1, months_ahead: int = 0, fetch_detail: bool = True) -> dict:
    cache = load_cache()
    errors: list[str] = []
    prev_items: list[dict] = []
    if os.path.exists(PREV_JSON):
        try:
            with open(PREV_JSON, encoding="utf-8") as f:
                prev_items = json.load(f).get("items") or []
        except Exception as e:  # noqa: BLE001
            log(f"[WARN] 이전 스냅샷 읽기 실패 — {e}")

    k_rows = r1_rows = []
    try:
        k_rows = fetch_38_list("k", cache)
    except Exception as e:  # noqa: BLE001
        errors.append(f"38 청약일정 실패: {e}")
    try:
        r1_rows = fetch_38_list("r1", cache)
    except Exception as e:  # noqa: BLE001
        errors.append(f"38 수요예측결과 실패: {e}")

    items = merge(prev_items, k_rows, r1_rows, cache, fetch_detail=fetch_detail)

    # ipokorea 캘린더 — 상장일·밴드 보완
    t = today()
    y0, m0 = shift_month(t.year, t.month, -months_back)
    y1, m1 = shift_month(t.year, t.month, months_ahead)
    months = month_range(y0, m0, y1, m1)
    ipo_rows = []
    for (y, m) in months:
        rows = safe(fetch_ipokorea_month, y, m, cache) or []
        ipo_rows += rows
    for r in ipo_rows:
        low, high = parse_band(r.get("priceRaw"))
        sub_start, sub_end = parse_period(r.get("subRaw"))
        demand_start, demand_end = parse_period(r.get("demandRaw"))
        name = r.get("name")
        short, raw = clean_name(name)
        it = items.get(short)
        if it is None:
            it = items.setdefault(short, {"name": short, "rawName": raw, "sources": []})
            it["sources"].append("ipokorea 공모주캘린더")
        for k, v in {"subStart": sub_start, "subEnd": sub_end, "demandStart": demand_start,
                     "demandEnd": demand_end, "bandLow": low, "bandHigh": high,
                     "listingDate": iso(r.get("listingRaw"))}.items():
            if v and not it.get(k):
                it[k] = v
        if num(r.get("priceRaw")) and low == high:
            it.setdefault("fixedPrice", low)

    # ipokorea 상세 — 유통물량·상장예정주식수·주요제품
    if fetch_detail:
        names = [it for it in items.values() if not it.get("floatShares") or not it.get("totalSharesEst")]
        got = []
        for it in names[:40]:
            got.append((it, safe(fetch_ipokorea_detail, it["name"], cache)))
            time.sleep(0.35)          # ipokorea 는 연속 호출에 429 를 준다 — 한 건씩 천천히
        for it, det in got:
            if not det:
                continue
            if det.get("totalSharesRaw") and not it.get("totalSharesEst"):
                it["totalSharesEst"] = num(det["totalSharesRaw"])
            if det.get("floatPct") is not None and not it.get("floatRatioPct"):
                it["floatRatioPct"] = det["floatPct"]
            if det.get("floatShares") and not it.get("floatShares"):
                it["floatShares"] = det["floatShares"]
            if det.get("products") and not it.get("products"):
                it["products"] = det["products"]
            if det.get("listingDateRaw") and not it.get("listingDate"):
                it["listingDate"] = det["listingDateRaw"]
            if det.get("managers") and not it.get("managers"):
                it["managers"] = det["managers"]
            it["sources"].append("ipokorea 종목상세") if "ipokorea 종목상세" not in it["sources"] else None

    save_cache(cache)

    start = date(y0, m0, 1)
    end = last_day(y1, m1)          # 이번 달 말일(연말이면 12/31)
    keep = []
    for it in items.values():
        if not it.get("name") or len(str(it["name"])) < 2:
            continue
        dates = [it.get(k) for k in ("subStart", "subEnd", "listingDate", "demandStart", "refundDate")]
        # 지난 공모는 빼고, 앞으로의 일정(다음 달 이후 포함)은 남긴다 — 화면이 '신규상장 예정'을 보여 준다
        if any(d and d >= start for d in (to_date(x) for x in dates)):
            keep.append(finish_item(it))
    keep.sort(key=lambda x: (x.get("listingDate") or x.get("subStart") or "9999", x["name"]))

    summary = build_summary(keep)
    payload = {
        "updatedAt": now_kst().isoformat(timespec="seconds"),
        "basisDate": today().isoformat(),
        "collector": "scripts/fetch_ipo_data.py",
        "scope": f"{start.isoformat()} ~ {end.isoformat()} 청약·상장 공모주",
        "scoring": SCORE_RULES,
        "summary": summary,
        "items": keep,
        "warnings": errors,
        "sources": [
            "38커뮤니케이션 공모주청약일정(index.htm?o=k)",
            "38커뮤니케이션 수요예측결과(index.htm?o=r1)",
            "38커뮤니케이션 종목상세(fund/?o=v&no=…)",
            "ipokorea 공모주캘린더(/ipo-calendar/YYYY/MM)",
            "ipokorea 종목상세(/ipo/<종목명>)",
        ],
        "notes": NOTES,
    }
    return payload


def shift_month(y: int, m: int, delta: int) -> tuple[int, int]:
    idx = y * 12 + (m - 1) + delta
    return idx // 12, idx % 12 + 1


def month_range(y0: int, m0: int, y1: int, m1: int) -> list[tuple[int, int]]:
    out, y, m = [], y0, m0
    while (y, m) <= (y1, m1):
        out.append((y, m))
        y, m = shift_month(y, m, 1)
    return out


def last_day(y: int, m: int) -> date:
    y2, m2 = shift_month(y, m, 1)
    return date(y2, m2, 1) - timedelta(days=1)


def to_date(s) -> date | None:
    try:
        return datetime.strptime(str(s), "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return None


def build_summary(items: list[dict]) -> dict:
    t = today()
    week_start = t - timedelta(days=t.weekday())
    week_end = week_start + timedelta(days=6)
    month_end = last_day(t.year, t.month)

    def names(key, a, b):
        out = []
        for it in items:
            d = to_date(it.get(key))
            if d and a <= d <= b:
                out.append(it["name"])
        return out

    return {
        "weekStart": week_start.isoformat(), "weekEnd": week_end.isoformat(),
        "subThisWeek": names("subStart", week_start, week_end),
        "listingThisWeek": names("listingDate", week_start, week_end),
        "subThisMonth": names("subStart", date(t.year, t.month, 1), month_end),
        "listingThisMonth": names("listingDate", date(t.year, t.month, 1), month_end),
    }


# ─────────────────────────────────────────────────────────────────── 출력
def inject(html: str, payload: dict) -> tuple[str, bool]:
    if html.count(START) != 1 or html.count(END) != 1:
        raise ValueError(f"IPO_DATA 마커가 1개씩이 아닙니다(start {html.count(START)} / end {html.count(END)})")
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    block = f"{START}\n<script>window.IPO_DATA = {body};</script>\n{END}"
    i = html.index(START)
    j = html.index(END, i) + len(END)
    if html[i:j] == block:
        return html, False
    return html[:i] + block + html[j:], True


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


def summary_existing() -> dict:
    out = []
    for p in TARGETS:
        if not os.path.exists(p):
            out.append({"path": p, "ok": False, "reason": "파일 없음"})
            continue
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        items = d.get("items") or []
        out.append({"path": p, "updatedAt": d.get("updatedAt"), "basisDate": d.get("basisDate"),
                    "scope": d.get("scope"), "items": len(items),
                    "thisWeek": len((d.get("summary") or {}).get("subThisWeek") or [])})
    for b in BODIES:
        if not os.path.exists(b):
            out.append({"body": b, "ok": False})
            continue
        html = open(b, encoding="utf-8").read()
        try:
            i = html.index(START)
            j = html.index(END, i)
            m = re.search(r"window\.IPO_DATA\s*=\s*(\{.*\})\s*;", html[i:j], re.S)
            inline = json.loads(m.group(1))
            out.append({"body": os.path.relpath(b, WORKSPACE), "updatedAt": inline.get("updatedAt"),
                        "items": len(inline.get("items") or [])})
        except Exception as e:  # noqa: BLE001
            out.append({"body": os.path.relpath(b, WORKSPACE), "ok": False, "error": str(e)})
    return {"report": out}


def main() -> int:
    ap = argparse.ArgumentParser(description="공모주 일정 수집(38커뮤니케이션 + ipokorea)")
    ap.add_argument("--no-html", action="store_true", help="index.html 주입 생략")
    ap.add_argument("--dry", action="store_true", help="파일을 쓰지 않음")
    ap.add_argument("--out-dir", help="테스트용 출력 폴더")
    ap.add_argument("--no-detail", action="store_true", help="상세 페이지 수집 생략(캐시만)")
    ap.add_argument("--check", action="store_true", help="현재 파일 요약")
    args = ap.parse_args()

    if args.check:
        print(json.dumps(summary_existing(), ensure_ascii=False, indent=1))
        return 0

    payload = collect(fetch_detail=not args.no_detail, months_back=1, months_ahead=0)
    if not payload["items"]:
        log("[FAIL] 수집 결과 0건 — 기존 파일을 유지합니다")
        print(json.dumps({"ok": False, "warnings": payload["warnings"]}, ensure_ascii=False, indent=1))
        return 1
    if args.dry:
        print(json.dumps({"ok": True, "dry": True, "scope": payload["scope"], "items": len(payload["items"]),
                          "spac": sum(1 for i in payload["items"] if i.get("isSpac")),
                          "warnings": payload["warnings"],
                          "sample": [{k: it.get(k) for k in ("name", "code", "market", "fixedPrice",
                                                             "subPeriodLabel", "listingDateLabel", "score")}
                                     for it in payload["items"][:5]]}, ensure_ascii=False, indent=1))
        return 0

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    targets = [os.path.join(args.out_dir, "ipo-latest.json")] if args.out_dir else TARGETS
    for p in targets:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        write_if_changed(p, text)
        log(f"[OK] {p}")
    touched = []
    if not args.no_html:
        for b in BODIES:
            if not os.path.exists(b):
                continue
            html = open(b, encoding="utf-8").read()
            new, did = inject(html, payload)
            if did:
                write_if_changed(b, new)
                touched.append(os.path.relpath(b, WORKSPACE))
            log(f"[{'OK' if did else 'SAME'}] {b}")
    print(json.dumps({"ok": True, "scope": payload["scope"], "items": len(payload["items"]),
                      "written": targets, "bodies": touched, "warnings": payload["warnings"]},
                     ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
