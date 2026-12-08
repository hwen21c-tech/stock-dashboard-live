#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🦊 폭스시그널 · 점심(12:30)·정규마감(15:45) 쇼츠 대본 자동 생성 (Gemini · 크레딧 0)

GitHub Actions(stock-dashboard 저장소)가 평일 두 번 부른다.
  · 12:30 KST  → --slot lunch   (오전장 채점 · 수급 · 300억↑ 주도 테마 · 빠지는 쪽→받는 쪽)
  · 15:45 KST  → --slot close   (정규장 확정 · 수급 · 상한가·주도 테마 · 애프터 관전)

하는 일
  1. 휴장일·장외·중복 실행 가드 (주말·운영창 밖·이미 오늘 만든 슬롯이면 생성하지 않고 exit 0)
  2. fox-api 실측 조회 — /api/stock-live · /api/tabs-live · /api/global-radar
     (+ 네이버 투자자별 장중 잠정 수급이 비면 관제탑 indexFlowSupply 로 대체)
  3. GEMINI_API_KEY 로 6컷 쇼츠 대본 + 인포그래픽 모델(1:1) JSON 생성
     — `[제목] [보조 제목안] [상단 앵커] [포맷] [해시태그] [pinnedComment]` + 컷별 `자막:`/`나레이션:`
     — 화면=실측 숫자, 나레이션=숫자 없이 의미. FACTS 에 없는 숫자·원인 어휘는 검증기가 막는다.
  4. 검증 (scripts/automation/validate_shorts_bundle.py — 워크스페이스 원본과 같은 규칙)
     + 이 스크립트의 추가 검사(컷 5~7·rotation 필수·kpi 객체·FACTS 밖 숫자 금지)
  5. 통과하면 data/content_auto_latest.json 의 slots.{lunch|close} · latestSlot 갱신
     (같은 날 다른 슬롯 pre/after 는 그대로 둔다).  --dry-run 이면 파일을 쓰지 않는다.

사용
  python3 scripts/automation/gemini_lunch_close_shorts.py --slot lunch --dry-run
  python3 scripts/automation/gemini_lunch_close_shorts.py --slot close --force
  GEMINI_API_KEY=... python3 scripts/automation/gemini_lunch_close_shorts.py --slot lunch --out-dir artifacts/lunch

환경변수
  GEMINI_API_KEY   Gemini API 키 (필수, --dry-run 이면 없어도 생성은 시도하지 않고 안내만)
  GEMINI_MODELS    (선택) 콤마 구분 모델 체인 덮어쓰기
  FOX_API_BASE     (선택) 기본 https://fox-api.hwen21c.workers.dev

종료 코드
  0 = 생성·저장 완료 또는 정상 건너뜀(휴장·장외·중복)
  1 = 실측 수집 실패 · Gemini 실패 · 검증 실패 (Actions 가 빨간불로 남겨 재시도를 부른다)
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
WEEKDAY_KO = ["월", "화", "수", "목", "금", "토", "일"]
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")

FOX_API = os.environ.get("FOX_API_BASE", "https://fox-api.hwen21c.workers.dev").rstrip("/")
DEFAULT_MODELS = [m.strip() for m in (os.environ.get("GEMINI_MODELS") or
                                      "gemini-3.1-flash-lite,gemini-3.5-flash,gemini-3.8-flash").split(",") if m.strip()]
RETRYABLE = {429, 500, 502, 503, 504}
SLOT_META = {
    "lunch": dict(icon="🍱", word="점심", formulaKey="2",
                  formula="📊 수치·쏠림형 + 💸 머니무브형 (점심 — 오전장 채점 · 수급 방향 · 300억↑ 주도 테마 · 빠지는 쪽/받는 쪽)",
                  window=(11 * 60 + 50, 13 * 60 + 10),
                  stage="점심(12:30) — 오전장(09:00~12:30) 채점 + 오후 체크포인트"),
    "close": dict(icon="🔔", word="정규 마감", formulaKey="3",
                  formula="📊 수치·쏠림형 + 💸 머니무브형 (정규마감 — 15:30 확정 · 외인·기관 수급 · 상한가·주도 테마 · 애프터 관전)",
                  window=(15 * 60 + 25, 16 * 60 + 50),
                  stage="정규마감(15:45) — 15:30 확정 마감 + 애프터마켓 관전 포인트"),
}
HERE = Path(__file__).resolve().parent


def _find_repo(start: Path) -> Path:
    """이 스크립트가 놓인 저장소 루트(.git) — deploy_repo(scripts/automation) / sd_live(scripts) 공용."""
    p = start
    for _ in range(5):
        if (p / ".git").exists():
            return p
        p = p.parent
    return start.parent.parent


REPO = _find_repo(HERE)
# 저장소 두 곳에서 같은 스크립트를 쓴다 —
#   · stock-dashboard(deploy_repo):      data/content_auto_latest.json      (정적 Pages 사본)
#   · stock-dashboard-live(sd_live):     public/data/content_auto_latest.json (동적·fox-api 원본)
DEFAULT_BUNDLE = next((p for p in (REPO / "data" / "content_auto_latest.json",
                                   REPO / "public" / "data" / "content_auto_latest.json") if p.parent.exists()),
                      REPO / "data" / "content_auto_latest.json")


def log(msg: str) -> None:
    print(msg, flush=True)


def kst_now() -> datetime:
    return datetime.now(KST)


# ───────────────────────────── HTTP ─────────────────────────────
def http_json(url: str, timeout: int = 30, retries: int = 2, headers: dict | None = None):
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except Exception as e:  # noqa: BLE001
            last = e
            if i < retries:
                log(f"… 재시도 {i + 1}/{retries} {url.split('?')[0]} — {str(e)[:90]}")
                time.sleep(2 + i * 2)
    raise RuntimeError(f"{url} 실패: {last}")


def naver_trend(market: str) -> dict:
    """네이버 투자자별 — 장중 잠정/확정 (억원). 실패하면 빈 dict."""
    try:
        return http_json(f"https://m.stock.naver.com/api/index/{market}/trend", timeout=15, retries=1,
                         headers={"Referer": "https://stock.naver.com/"})
    except Exception as e:  # noqa: BLE001
        log(f"… 네이버 trend({market}) 실패 — {str(e)[:80]}")
        return {}


def _int(s) -> int | None:
    try:
        return int(str(s).replace(",", "").replace("+", ""))
    except Exception:  # noqa: BLE001
        return None


# ───────────────────────────── FACTS ─────────────────────────────
def won(v) -> str:
    try:
        return f"{float(v):,.2f}"
    except Exception:  # noqa: BLE001
        return str(v)


def eok(v) -> str:
    try:
        v = int(v)
    except Exception:  # noqa: BLE001
        return str(v)
    return f"{'+' if v > 0 else '−'}{abs(v):,}억"


def collect_facts(slot: str) -> dict:
    stock = http_json(f"{FOX_API}/api/stock-live", timeout=35)
    tabs = http_json(f"{FOX_API}/api/tabs-live", timeout=45)
    try:
        radar = http_json(f"{FOX_API}/api/global-radar", timeout=25, retries=1)
    except Exception as e:  # noqa: BLE001
        log(f"… 글로벌 레이더 생략 — {str(e)[:80]}")
        radar = {}
    if not stock.get("ok") and not stock.get("indices"):
        raise RuntimeError("stock-live 응답에 지수가 없습니다")
    idx = {i.get("key"): i for i in (stock.get("indices") or [])}
    if not idx.get("KOSPI") or not idx.get("KOSDAQ"):
        raise RuntimeError("코스피/코스닥 지수가 비었습니다")

    supply = stock.get("indexFlowSupply") or {}
    tr = {"KOSPI": naver_trend("KOSPI"), "KOSDAQ": naver_trend("KOSDAQ"), "FUT": naver_trend("FUT")}

    def side(market_key: str, src_key: str, src_field: str):
        v = _int((tr.get(src_key) or {}).get(src_field))
        if v is not None:
            return v, "네이버 투자자별(장중 잠정)"
        v = ((supply.get(market_key) or {}).get(src_field))
        return (v, "관제탑 indexFlowSupply") if v is not None else (None, "미수신")

    f_k, f_src = side("kospi", "KOSPI", "foreign")
    o_k, _ = side("kospi", "KOSPI", "organ")
    f_q, _ = side("kosdaq", "KOSDAQ", "foreign")
    o_q, _ = side("kosdaq", "KOSDAQ", "organ")
    f_f, _ = side("fut", "FUT", "foreign")
    o_f, _ = side("fut", "FUT", "organ")

    return dict(
        slot=slot,
        stock=stock, tabs=tabs, radar=radar, idx=idx,
        asof=(stock.get("generatedAtKst") or "").split()[-1] or kst_now().strftime("%H:%M"),
        market_status=stock.get("marketStatus") or "",
        session=(tabs.get("sessionPhase") or ""),
        supply=dict(f_k=f_k, o_k=o_k, f_q=f_q, o_q=o_q, f_f=f_f, o_f=o_f, src=f_src, basis=supply.get("basis") or ""),
        tr=tr,
    )


def _eok_alt(row: dict) -> str:
    """거래대금을 '억' 단위 숫자로도 함께 적는다 — 모델이 8조 8,863억을 88,863억으로 옮겨 써도
    FACTS에 있는 숫자가 되게 한다(억↔조 환산을 '창작'으로 오판하지 않도록)."""
    v = row.get("value")
    if not isinstance(v, (int, float)) or v <= 0:
        return ""
    return f"({v / 1e8:,.0f}억)"


def leader_of(theme: dict, prefer: str | None = None) -> dict:
    sts = [s for s in (theme.get("stocks") or []) if s.get("name")]
    if prefer:
        for s in sts:
            if s.get("name") == prefer:
                return s
    for s in sts:
        if s.get("role") == "실질 거래대금 대장":
            return s
    return sts[0] if sts else {}


def facts_text(f: dict) -> str:
    stock, tabs, idx = f["stock"], f["tabs"], f["idx"]
    kp, kq = idx["KOSPI"], idx["KOSDAQ"]
    fut = ((tabs.get("futuresKis") or {}).get("day") or {})
    fx = stock.get("fx") or {}
    macro = stock.get("macro") or {}
    sup = f["supply"]
    lines = [
        f"[회차] {SLOT_META[f['slot']]['stage']}",
        f"[기준 시각] {f['asof']} KST · 시장 상태 {f['market_status']} · {f['session']}",
        "",
        "[지수]",
        f"- 코스피 {won(kp['price'])} ({kp['changePct']:+.2f}%) · 시 {won(kp['open'])} · 고 {won(kp['high'])} · 저 {won(kp['low'])} · 대금 {kp.get('valueText', '미수신')}{_eok_alt(kp)}",
        f"- 코스닥 {won(kq['price'])} ({kq['changePct']:+.2f}%) · 시 {won(kq['open'])} · 고 {won(kq['high'])} · 저 {won(kq['low'])} · 대금 {kq.get('valueText', '미수신')}{_eok_alt(kq)}",
    ]
    if fut.get("price"):
        lines.append(f"- 코스피200 선물(12월물) {won(fut['price'])} ({fut.get('changePct', 0):+.2f}%) · 시 {won(fut.get('open'))} · 고 {won(fut.get('high'))} · 저 {won(fut.get('low'))}")
    if fx.get("price"):
        lines.append(f"[환율] 원/달러 {won(fx['price'])} ({fx.get('changePct', 0):+.2f}%, {fx.get('change', 0):+.2f}원)")
    mac = []
    for key in ("SOX", "WTI"):
        m = macro.get(key) or {}
        if m.get("price"):
            mac.append(f"{m.get('name', key)} {won(m['price'])} ({m.get('changePct', 0):+.2f}%)")
    for fu in (stock.get("futures") or [])[:2]:
        if fu.get("name"):
            mac.append(f"{fu['name']} {won(fu['price'])} ({fu.get('changePct', 0):+.2f}%)")
    if mac:
        lines.append("[매크로·해외] " + " · ".join(mac))

    lines += ["", f"[수급 — 코스피 현물(억원, {sup['src']})]"]
    lines.append(f"- 외국인 {eok(sup['f_k']) if sup['f_k'] is not None else '미수신'} · 기관 {eok(sup['o_k']) if sup['o_k'] is not None else '미수신'}")
    lines.append(f"[수급 — 코스닥 현물] 외국인 {eok(sup['f_q']) if sup['f_q'] is not None else '미수신'} · 기관 {eok(sup['o_q']) if sup['o_q'] is not None else '미수신'}")
    lines.append(f"[수급 — 코스피200 선물] 외국인 {eok(sup['f_f']) if sup['f_f'] is not None else '미수신'} · 기관 {eok(sup['o_f']) if sup['o_f'] is not None else '미수신'}")

    hourly = ((stock.get("indexHourlyFlow") or {}).get("slots") or [])
    rows = [s for s in hourly if s.get("k")]
    if rows:
        lines.append("[시간대별 누적 흐름]")
        for s in rows:
            sup_s = s.get("supply") or {}
            bits = [f"{s.get('t')} 코스피 {won(s['k'])} ({s.get('kp'):+.2f}%)" if s.get("kp") is not None else f"{s.get('t')} 코스피 {won(s['k'])}"]
            if s.get("q"):
                bits.append(f"코스닥 {won(s['q'])}" + (f" ({s.get('qp'):+.2f}%)" if s.get("qp") is not None else ""))
            for key, label in (("foreign", "외인"), ("organ", "기관"), ("futures", "선물")):
                v = sup_s.get(key)
                if v is not None:
                    bits.append(f"{label} {v:+,}억")
            if s.get("comment"):
                bits.append(str(s["comment"])[:70])
            lines.append("- " + " · ".join(bits))

    themes = [t for t in (tabs.get("themes") or []) if t.get("sumValue") and t.get("avgPct") is not None]
    themes.sort(key=lambda t: t.get("sumValue") or 0, reverse=True)
    lines += ["", "[주도 테마 — 거래대금 순 (억원)]"]
    used = set()
    for t in themes[:5]:
        lead = leader_of(t)
        if lead.get("name") in used:
            alt = [s for s in (t.get("stocks") or []) if s.get("name") and s["name"] not in used]
            if alt:
                lead = max(alt, key=lambda s: float(s.get("value") or 0))
        used.add(lead.get("name"))
        lines.append(
            f"- {t.get('name')} {t.get('sumValueText')} ({t.get('avgPct'):+.2f}%, "
            f"{t.get('stockCount')}종 {t.get('riseCount')}↑/{t.get('fallCount')}↓) · 대장 {lead.get('name')} "
            f"{lead.get('changePct'):+.2f}%·{lead.get('valueText')}")
    risk = [t for t in (tabs.get("themes") or []) if (t.get("avgPct") or 0) < 0]
    if risk:
        lines.append("[빠지는 테마] " + " · ".join(
            f"{t.get('name')} {t.get('avgPct'):+.2f}% ({t.get('sumValueText')})" for t in risk[:3]))

    ul = tabs.get("upperLimit") or {}
    if ul.get("confirmed"):
        lines.append("[상한가] " + " · ".join(
            f"{u.get('name')} ({u.get('changePct'):+.2f}%, {u.get('valueDispText') or u.get('valueText')})"
            for u in ul["confirmed"][:4]))
    elif ul:
        lines.append("[상한가] 없음")

    st = [s for s in (tabs.get("searchTop") or []) if s.get("name")][:10]
    if st:
        lines.append("[검색 상위] " + " · ".join(f"{s['name']} {s.get('changePct', 0):+.2f}%" for s in st))

    news = [n for n in (tabs.get("news") or []) if n.get("title")][:6]
    if news:
        lines.append("[같은 날 실측 보도 — 제목·시각만 인용, 본문 추정 금지]")
        for n in news:
            lines.append(f"- {n.get('time', '')} {n.get('press', '')} [{n.get('impactDirection') or '중립'}] {n['title']}")

    items = (f.get("radar") or {}).get("items") or []
    if items:
        lines.append("[글로벌 레이더 — 이슈 기반 예상(가설), 실제 체결 아님]")
        for it in items[:4]:
            lines.append(f"- {it.get('publishedKst', '')} {it.get('source', '')} {it.get('title', '')[:90]}")

    if f["slot"] == "close":
        af = tabs.get("aftermarket") or {}
        rows_af = (af.get("byValue") or [])[:4]
        if rows_af:
            lines.append("[애프터마켓(시간외) 대금 상위] " + " · ".join(
                f"{r.get('name')} {r.get('changePct', 0):+.2f}%·{r.get('valueText') or r.get('value')}" for r in rows_af))
        nxt = (tabs.get("nxtLeaders") or {})
        if (nxt.get("byPct") or [])[:3]:
            lines.append("[NXT 상승 상위] " + " · ".join(
                f"{r.get('name')} {r.get('changePct', 0):+.2f}%" for r in nxt["byPct"][:3]))

    lines += ["",
              "[기준] 대금 300억↑ = 이 채널의 주도 테마 기준. 300억 미달 종목은 '동반'으로만 쓰고 대장으로 쓰지 않는다.",
              "[원칙] 위 FACTS 에 없는 숫자·종목·테마·원인을 만들지 않는다. 값이 없으면 '미수신'이라 적는다."]
    return "\n".join(lines)


# ───────────────────────────── 프롬프트 ─────────────────────────────
SHORTS_SYSTEM = """너는 한국 주식 채널 '폭스시그널'의 세로형 쇼츠(45~60초) 대본·인포그래픽 작성자다.
주어진 FACTS(실측)만 재료로 쓴다. FACTS에 없는 숫자·종목·테마·원인을 만들지 않는다.

[대본 규칙]
1. 컷은 정확히 6개. 머리줄은 `[시작초~끝초초 · 훅 · 컷 제목]` — 예: `[0~9초 · 훅 · 아침 갭을 되돌린 오전]`.
   시간은 0부터 끊김 없이 이어 붙이고 마지막 끝초는 45~60 사이다. 제목은 40자 이내, 마침표 없이.
2. 컷마다 `자막:` 정확히 한 줄(화면에 띄우는 실측 수치, 60자 이내)과 `나레이션:` 한 줄(45~60자, 두 문장).
3. 나레이션은 숫자를 읽지 않는다 — 억·조·%·퍼센트·포인트·계약·원·소수점 금지('1초 체커'만 예외).
   숫자를 한글로 읽는 것도 금지('오천삼백' 금지). 나레이션은 의미·이유·다음에 볼 것만 말한다.
4. 순우리말 분(마흔·넉·스무)·24시간제(14시)·콜론 시각(15:30) 금지. 시간은 '오후 세 시 반'처럼 쓴다.
5. '얇은·얇게' 같은 겹받침 단어 금지(성우가 '야른'으로 오독) — '적은·낮은'으로. '만쥬' 금지.
6. 매수 추천·목표가·수익 보장 금지. 조건부 대응만. FACTS에 없는 심리 어휘(기대감·수혜·순환매·차익실현·패닉) 금지.
7. 첫 컷은 오늘의 결론(훅), 마지막 컷은 확인 조건·행동 원칙으로 닫는다.
8. 자막·모델의 숫자는 FACTS 표기를 그대로 옮긴다(반올림·새 합계 금지).
   연도·과거 이력 수치도 FACTS에 없으면 쓰지 않는다(추정 금지).
9. 컷은 '왜 움직였나 → 돈의 이동 → 위험·과열 → 대안·확인 조건'이 이어지는 한 편의 이야기로 엮는다.
   각 컷 나레이션 끝은 다음 컷의 이유·질문을 물고 들어가되, FACTS에 없는 감정 추측은 넣지 않는다.

[인포그래픽 모델 규칙]
10. infographicModel.cuts 는 대본 컷과 1:1(6개·같은 순서). role 은 summary / supply / themes / rotation / action / conclusion 중 하나.
    cuts 에는 반드시 rotation 컷을 하나 넣고, 대본에도 같은 자리에 '빠지는 쪽 → 받는 쪽' 컷을 둔다.
11. kpi 는 객체 배열이다 — [{"disp":"+3,136억","label":"기관 현물","v":1}, ...]. disp=화면 표기, label=무엇, v=숫자(양수 1·음수 -1·비율은 그 값).
    kpi 는 컷마다 2개(rotation 은 [0]=약세·음수, [1]=강세·양수 고정).
12. role 별 필수 필드(없으면 스튜디오에 빈 카드가 나온다):
    · summary: kpi 2 + rows[{"k","v","n"}] + foot
    · supply: kpi 2 + tug{"buyLabel","buy","sellLabel","sell","buyShare"} + rows[{"who","eok","label"}] (eok 는 숫자 억)
    · themes: kpi 2 + themes[{"name","eok","amt","pct","count","why"}] (eok 숫자, amt 문자열, pct 숫자)
    · rotation: title 은 반드시 `빠지는 쪽 → 받는 쪽`, summary 한 줄, out[{"tag","stocks":[{"name","pct"}],"reason"}] + in[...]
      · kpi[0] 은 빠지는 쪽 종목의 음수 등락률, kpi[1] 은 받는 쪽 종목의 양수 등락률. 지수 구간은 넣지 않는다.
    · action: dont["..."] + do["..."] (각 2~3개)
    · conclusion: lines["...", ...] (2~4개)
13. 300억 미달 종목은 '동반'으로만 쓰고 대장으로 쓰지 않는다. 상한가는 FACTS에 상한가로 적힌 종목만 쓴다.

[script 필드의 머리 블록 — 이 순서·표기를 그대로 지킨다]
[제목] ...
[보조 제목안] ① ... ② ... ③ ...   (한 줄에 3개, 각 25자 이내)
[상단 앵커(0.5초 무음 고정)] 3~8자
[포맷] {FORMULA}   ← 아래 [회차 포맷] 줄을 그대로 옮긴다
[해시태그] #코스피 #... (8~12개, 한 줄)
[pinnedComment]
①②③ 번호를 붙인 실측 문단 3~6개(지수·수급·주도 테마·함정·재료) + 증시노트/티스토리 링크 + 질문 한 줄 + 면책 한 줄

[출력 — JSON 하나만. 마크다운·코드블록·설명 금지]
{
 "title": "40자 안팎 쇼츠 제목",
 "subtitleIdeas": ["...", "...", "..."],
 "anchor": "3~8자",
 "hashtags": ["#코스피", "#..."],
 "pinnedComment": "여러 줄 고정댓글",
 "durationSec": 54,
 "script": "[제목] ...\\n\\n[보조 제목안] ...\\n\\n[상단 앵커(0.5초 무음 고정)] ...\\n\\n[포맷] ...\\n\\n[해시태그] ...\\n\\n[pinnedComment]\\n...\\n\\n[0~9초 · 훅 · 컷 제목]\\n  자막: ...\\n  나레이션: ...\\n\\n... (6컷)",
 "infographicModel": {"schema": "studio-infographic-model/v1", "date": "YYYY-MM-DD", "slot": "lunch|close",
   "asOf": "HH:MM", "source": "...", "cuts": [ ... 6개 ... ]}
}
"""


def system_prompt(slot: str) -> str:
    """시스템 프롬프트의 {FORMULA} 를 이 회차 포맷 문구로 바꾼다."""
    return SHORTS_SYSTEM.replace("{FORMULA}", f"{SLOT_META[slot]['formula']} (formulaKey {SLOT_META[slot]['formulaKey']})")


def user_prompt(slot: str, ftext: str) -> str:
    return (f"[슬롯] {slot}\n[회차] {SLOT_META[slot]['stage']}\n"
            f"[회차 포맷] {SLOT_META[slot]['formula']} (formulaKey {SLOT_META[slot]['formulaKey']})\n\n"
            f"[FACTS — 실측]\n{ftext}\n\n"
            "위 FACTS만으로 45~60초 세로 쇼츠 대본(정확히 6컷)과 인포그래픽 모델을 JSON 하나로 작성하라. "
            "script 필드에는 [제목]·[보조 제목안]·[상단 앵커]·[포맷]·[해시태그]·[pinnedComment]와 "
            f"컷 블록(머리줄 + 자막: + 나레이션:)을 모두 넣고, infographicModel.slot 은 `{slot}` 로 둔다. "
            "나레이션에는 숫자를 쓰지 마라(자막이 숫자를 보여 준다).")


# ───────────────────────────── Gemini ─────────────────────────────
def call_gemini(key: str, model: str, system: str, user: str, timeout: int = 90, max_tokens: int = 8192):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": max_tokens,
                             "responseMimeType": "application/json",
                             "thinkingConfig": {"thinkingBudget": 0}},
    }

    def send(payload):
        req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "replace"))

    try:
        data = send(body)
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", "replace")[:300]
        except Exception:  # noqa: BLE001
            pass
        if e.code == 400 and "thinking" in detail.lower():
            body["generationConfig"].pop("thinkingConfig", None)
            data = send(body)
        else:
            raise RuntimeError(f"HTTP {e.code}: {detail}") from e
    cands = data.get("candidates") or []
    if not cands:
        raise RuntimeError(f"후보 없음: {json.dumps(data)[:200]}")
    parts = (cands[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts).strip()
    if not text:
        raise RuntimeError(f"빈 응답(finish={cands[0].get('finishReason')})")
    return text, (data.get("usageMetadata") or {})


def parse_json_object(text: str) -> dict:
    s = str(text or "").strip()
    s = re.sub(r"^```[a-zA-Z]*\s*", "", s)
    s = re.sub(r"\s*```$", "", s)
    i, j = s.find("{"), s.rfind("}")
    if i < 0 or j <= i:
        raise ValueError("JSON 객체를 찾지 못했습니다")
    body = s[i:j + 1]
    try:
        return json.loads(body)
    except Exception:  # noqa: BLE001
        return json.loads(re.sub(r',\s*([}\]"])', r"\1", body))


# ───────────────────────────── 검증 ─────────────────────────────
def load_validator():
    for p in (HERE / "validate_shorts_bundle.py", REPO / "scripts" / "validate_shorts_bundle.py"):
        if p.exists():
            spec = importlib.util.spec_from_file_location("validate_shorts_bundle", p)
            mod = importlib.util.module_from_spec(spec)
            sys.modules["validate_shorts_bundle"] = mod
            spec.loader.exec_module(mod)
            return mod, p
    return None, None


NUM_RE = re.compile(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?")
URL_RE = re.compile(r"https?://\S+")
SAFE_INTS = set(range(0, 31)) | {40, 45, 50, 54, 55, 60, 100, 150, 200, 300, 500, 1000, 2000, 3000,
                                2025, 2026, 2027}
RISK_WORDS = ["기대감", "수혜주", "수혜", "차익실현", "차익 실현", "순환매", "패닉", "공포 심리", "저가 매수세"]


def numbers_in(text: str) -> list[float]:
    out = []
    for m in NUM_RE.finditer(URL_RE.sub(" ", str(text or ""))):
        try:
            out.append(float(m.group(0).replace(",", "")))
        except ValueError:
            pass
    return out


def _allow(allowed: set, v: float) -> None:
    allowed.update({round(v, 4), float(round(v)), float(math.floor(v)), float(math.ceil(v)), round(v, 1), round(v, 2)})
    if abs(v) >= 100:
        for step in (10, 100):
            allowed.update({float(round(v / step) * step), float(math.floor(v / step) * step), float(math.ceil(v / step) * step)})
    if abs(v) >= 1000:
        allowed.update({round(v / 1e4, d) for d in (1, 2, 3, 4)})
    if abs(v) >= 10000:
        allowed.update({round(v / 1e8, 1), round(v / 1e8, 2)})
        iv = int(v)
        allowed.update({float(iv // 10000), float(iv % 10000)})


def normalize_bundle(b: dict) -> dict:
    # 모델이 date/schema 를 틀리게 적어도(예: 2024-12-08) 저장 전에 오늘 날짜로 바로잡는다 —
    #   이 값은 build_payload 가 어차피 덮어쓰므로 'FACTS 밖 숫자'로 실패시킬 이유가 없다.
    _m = b.get("infographicModel")
    if isinstance(_m, dict):
        _m["schema"] = "studio-infographic-model/v1"
        _m["date"] = kst_now().strftime("%Y-%m-%d")
    for c in ((b.get("infographicModel") or {}).get("cuts") or []):
        if not isinstance(c, dict) or c.get("role") != "supply":
            continue
        tug, rows = c.get("tug"), [r for r in (c.get("rows") or []) if isinstance(r, dict)]
        if isinstance(tug, dict) and len(rows) >= 2:
            a, bb = rows[0].get("eok"), rows[1].get("eok")
            if isinstance(a, (int, float)) and isinstance(bb, (int, float)) and abs(a) + abs(bb) > 0:
                tug["buyShare"] = max(8, min(92, round(abs(a) / (abs(a) + abs(bb)) * 100)))
    return b


def shape_problems(model: dict) -> list[str]:
    out = []
    cuts = (model or {}).get("cuts")
    if not isinstance(cuts, list):
        return ["infographicModel.cuts 가 배열이 아닙니다"]
    for i, c in enumerate(cuts, 1):
        if not isinstance(c, dict):
            out.append(f"{i}번 컷이 객체가 아닙니다")
            continue
        kpi = c.get("kpi")
        if not isinstance(kpi, list) or not kpi or not all(isinstance(k, dict) for k in kpi):
            out.append(f"{i}번 컷 kpi 는 {{disp,label,v}} 객체 배열이어야 합니다")
        else:
            for j, k in enumerate(kpi, 1):
                if not str(k.get("disp") or "").strip():
                    out.append(f"{i}번 컷 kpi[{j}] disp 가 비었습니다")
                if not isinstance(k.get("v"), (int, float)):
                    out.append(f"{i}번 컷 kpi[{j}] v 가 숫자가 아닙니다")
        role = str(c.get("role") or "")
        if role == "themes":
            for t in c.get("themes") or []:
                if not isinstance(t, dict):
                    out.append(f"{i}번 컷 themes 항목이 객체가 아닙니다")
                    continue
                if not isinstance(t.get("eok"), (int, float)):
                    out.append(f"{i}번 컷 themes.eok 는 숫자(억)여야 합니다")
                if not isinstance(t.get("amt"), str):
                    out.append(f"{i}번 컷 themes.amt 는 '3,653억' 같은 문자열이어야 합니다")
        if role == "supply":
            for r in c.get("rows") or []:
                if isinstance(r, dict) and not isinstance(r.get("eok"), (int, float)):
                    out.append(f"{i}번 컷 supply.rows.eok 는 숫자(억)여야 합니다")
    return list(dict.fromkeys(out))[:6]


def bundle_problems(bundle: dict, slot: str, ftext: str, validator) -> list[str]:
    problems = list(shape_problems(bundle.get("infographicModel") or {}))
    script = str(bundle.get("script") or "")
    title = str(bundle.get("title") or "")
    model = bundle.get("infographicModel") or {}
    if not title.strip():
        problems.append("title 이 비었습니다")
    if not script.strip():
        problems.append("script 가 비었습니다")
    if validator is None:
        problems.append("검증기(validate_shorts_bundle.py)를 찾지 못했습니다")
    elif not problems:
        try:
            problems.extend(validator.validate(title, slot, script, model).errors)
        except Exception as e:  # noqa: BLE001
            problems.append(f"검증기 실행 실패: {str(e)[:90]}")
    cuts = [c for c in (model.get("cuts") or []) if isinstance(c, dict)]
    if len(cuts) != 6:
        problems.append(f"컷 수 {len(cuts)}개 — 6컷이어야 합니다(대본·모델 1:1)")
    if "rotation" not in [c.get("role") for c in cuts]:
        problems.append("rotation(머니무브) 컷이 없습니다 — '빠지는 쪽 → 받는 쪽' + kpi [약세, 강세]")
    if "만쥬" in json.dumps(bundle, ensure_ascii=False):
        problems.append("금지어 '만쥬'")
    allowed = set(SAFE_INTS)
    for v in numbers_in(ftext):
        _allow(allowed, v)
    sub_text = "\n".join(ln.split(":", 1)[1] for ln in script.splitlines() if ln.strip().startswith("자막:"))
    for ln in script.splitlines():
        if not ln.strip().startswith("나레이션:"):
            continue
        nar = ln.split(":", 1)[1]
        if re.search(r"[일이삼사오육칠팔구십백천]{3,}", nar):
            problems.append("나레이션에 숫자를 한글로 읽은 표현이 있습니다 — 의미만 말하세요")
        for w in RISK_WORDS:
            if w in nar and w not in ftext:
                problems.append(f"나레이션에 FACTS에 없는 어휘 '{w}'")
                break
    scan = "\n".join([title, sub_text,
                      re.sub(r'"buyShare"\s*:\s*\d+', '"buyShare": 0', json.dumps(model, ensure_ascii=False))])
    bad = []
    for v in numbers_in(scan):
        if v not in allowed and not any(abs(v - a) < 1e-9 for a in allowed):
            bad.append(v)
    if bad:
        problems.append("FACTS에 없는 숫자: " + ", ".join(f"{x:g}" for x in list(dict.fromkeys(bad))[:10]))
    return list(dict.fromkeys(problems))


# ───────────────────────────── 저장 ─────────────────────────────
def build_payload(slot: str, bundle: dict, f: dict) -> tuple[dict, str]:
    now = kst_now()
    meta = SLOT_META[slot]
    title = str(bundle.get("title") or "").strip()
    model = bundle.get("infographicModel") or {}
    model.setdefault("schema", "studio-infographic-model/v1")
    model["date"] = now.strftime("%Y-%m-%d")
    model["slot"] = slot
    model["asOf"] = f["asof"]
    model.setdefault("source", f"관제탑 /api/stock-live·tabs-live({f['asof']}) · 네이버 투자자별 장중 잠정")
    cuts = model.get("cuts") or []
    short = re.sub(r"\s+", " ", title.replace("—", "·")).strip().rstrip(".,")
    label = f"{meta['icon']} {now.month}/{now.day}({WEEKDAY_KO[now.weekday()]}) {meta['word']} — {short[:46]}"
    dur = bundle.get("durationSec")
    if not isinstance(dur, (int, float)):
        ends = [int(m.group(1)) for m in re.finditer(r"~\s*(\d+)\s*초", str(bundle.get("script") or ""))]
        dur = max(ends) if ends else 54
    tags = [str(x).strip() for x in (bundle.get("hashtags") or []) if str(x).strip().startswith("#")][:12]
    payload = {
        "slot": slot,
        "title": title,
        "formulaKey": meta["formulaKey"],
        "formulaLabel": meta["formula"] + " · 🤖 Gemini 자동",
        "script": str(bundle.get("script") or "").strip(),
        "hashtags": tags,
        "pinnedComment": str(bundle.get("pinnedComment") or "").strip(),
        "warnings": [
            "🤖 Gemini 자동 생성 — 숫자는 FACTS 실측값만 사용했습니다(검증기가 FACTS 밖 숫자를 막습니다).",
            f"검증기(validate_shorts_bundle.py) PASS — 컷 수 6:6 · 나레이션 숫자 낭독 없음 · role 필수 필드 충족.",
            "고정댓글·해시태그는 자동 생성본입니다 — 발행 전 한 번 훑어보세요.",
            f"지수·수급은 {f['asof']} 기준입니다 — 발행 시점과 다를 수 있습니다.",
        ],
        "durationSec": int(dur),
        "infographicModel": model,
    }
    return payload, label


def write_bundle(bundle_path: Path, slot: str, payload: dict, label: str, f: dict, dry_run: bool) -> dict:
    now = kst_now()
    iso = now.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    day = now.strftime("%Y-%m-%d")
    if bundle_path.exists():
        data = json.loads(bundle_path.read_text(encoding="utf-8"))
    else:
        data = {"schema": "studio-content-auto/v2", "slotOrder": ["pre", "lunch", "close", "after"]}
    data.setdefault("slotOrder", ["pre", "lunch", "close", "after"])
    slots = data.get("slots")
    if not isinstance(slots, dict):
        slots = data["slots"] = {}
    cuts_n = len((payload.get("infographicModel") or {}).get("cuts") or [])
    node = slots.get(slot) if isinstance(slots.get(slot), dict) else {}
    node.update({
        "slot": slot,
        "slotLabel": label,
        "updatedAt": iso,
        "date": day,
        "source": f"🤖 Gemini 자동 생성 · 관제탑 /api/stock-live·tabs-live({f['asof']}) · 네이버 투자자별",
        "dir": f"downloads/content_auto/{day}/{slot}",
        "note": f"{SLOT_META[slot]['word']} 쇼츠 — Gemini 자동 생성 {cuts_n}컷 + 인포그래픽 모델(1:1). 검증기(validate_shorts_bundle) 통과.",
        "shorts": payload,
    })
    node.setdefault("blog", None)
    slots[slot] = node
    data.update({
        "updatedAt": iso, "date": day, "dateLabel": f"{now.month}/{now.day}({WEEKDAY_KO[now.weekday()]})",
        "latestSlot": slot, "latestLabel": label,
        "activeSlot": slot, "slot": slot, "slotLabel": label,
        "shorts": payload,
        "note": node["note"],
    })
    data["blog"] = node.get("blog") or data.get("blog") or None
    if not dry_run:
        bundle_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = bundle_path.with_suffix(bundle_path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        os.replace(tmp, bundle_path)
    return {"written": not dry_run, "path": str(bundle_path), "slotLabel": label, "cuts": cuts_n}


def already_done(bundle_path: Path, slot: str) -> str | None:
    if not bundle_path.exists():
        return None
    try:
        data = json.loads(bundle_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None
    node = (data.get("slots") or {}).get(slot) or {}
    today = kst_now().strftime("%Y-%m-%d")
    if node.get("date") == today and str((node.get("shorts") or {}).get("script") or "").strip():
        return f"오늘 {slot} 대본이 이미 있습니다({node.get('updatedAt')}) — --force 로만 덮어씁니다"
    return None


def market_guard(slot: str, f: dict, force: bool) -> str | None:
    if force:
        return None
    now = kst_now()
    if now.weekday() >= 5:
        return f"주말({WEEKDAY_KO[now.weekday()]}) — 생성하지 않습니다"
    lo, hi = SLOT_META[slot]["window"]
    minutes = now.hour * 60 + now.minute
    if not (lo <= minutes <= hi):
        return (f"운영창 밖({now.strftime('%H:%M')}) — {slot} 창 "
                f"{lo // 60:02d}:{lo % 60:02d}~{hi // 60:02d}:{hi % 60:02d}")
    if str(f.get("market_status") or "").upper() == "CLOSE" and slot == "lunch":
        return "휴장 추정(점심 회차인데 시장 상태 CLOSE)"
    kp = f["idx"]["KOSPI"]
    if slot == "close" and not kp.get("volume") and not kp.get("valueText"):
        return "휴장 추정(지수 거래대금 없음)"
    return None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="점심·정규마감 쇼츠 대본 자동 생성(Gemini)")
    ap.add_argument("--slot", required=True, choices=["lunch", "close"])
    ap.add_argument("--dry-run", action="store_true", help="검증까지만 — content_auto_latest.json 을 쓰지 않는다")
    ap.add_argument("--force", action="store_true", help="휴장·장외·중복 가드를 무시(테스트용)")
    ap.add_argument("--bundle", default=str(DEFAULT_BUNDLE), help="content_auto_latest.json 경로")
    ap.add_argument("--out-dir", default=None, help="대본·모델 JSON 을 함께 저장할 폴더")
    ap.add_argument("--model", default=None, help="Gemini 모델 1개 고정")
    ap.add_argument("--max-attempts", type=int, default=7, help="모델·재작성 포함 총 시도 횟수")
    ap.add_argument("--summary", default=None, help="결과 JSON 저장 경로(Actions 요약용)")
    args = ap.parse_args(argv)

    slot = args.slot
    bundle_path = Path(args.bundle)
    started = time.time()
    result = {"ok": False, "slot": slot, "generatedAt": kst_now().isoformat(timespec="seconds")}

    done = already_done(bundle_path, slot)
    if done and not args.force:
        log(f"[SKIP] {done}")
        result.update(ok=True, skipped=True, reason=done)
        if args.summary:
            Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
            Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        return 0

    log(f"◆ FACTS 수집 — {slot}")
    try:
        f = collect_facts(slot)
    except Exception as e:  # noqa: BLE001
        log(f"✗ 실측 수집 실패 — {str(e)[:160]}")
        result["error"] = f"실측 수집 실패: {str(e)[:200]}"
        if args.summary:
            Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
            Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        return 1

    skip = market_guard(slot, f, args.force)
    if skip:
        log(f"[SKIP] {skip}")
        result.update(ok=True, skipped=True, reason=skip, asof=f["asof"])
        if args.summary:
            Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
            Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        return 0

    ftext = facts_text(f)
    log(f"◆ FACTS {len(ftext)}자 · {f['asof']} · 시장 {f['market_status']}")
    if args.out_dir:
        Path(args.out_dir).mkdir(parents=True, exist_ok=True)
        Path(args.out_dir, f"facts_{slot}.txt").write_text(ftext, encoding="utf-8")

    key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        log("✗ GEMINI_API_KEY 가 없습니다 — GitHub Secrets 에 등록되어 있는지 확인하세요")
        result["error"] = "GEMINI_API_KEY 없음"
        if args.summary:
            Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
            Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        return 1

    validator, vpath = load_validator()
    log(f"◆ 검증기 — {vpath.name if vpath else '없음'}")
    models = [args.model] if args.model else DEFAULT_MODELS
    user = user_prompt(slot, ftext)
    attempts, last_text, problems = [], "", []
    bundle = None
    for i in range(max(1, args.max_attempts)):
        # 503·타임아웃이 한 모델에 몰리면 회차를 다 써 버린다 — 시도마다 모델을 돌린다
        model = models[i % len(models)]
        if time.time() - started > 240:
            attempts.append({"error": "시간 예산(240초) 초과"})
            break
        prompt = user
        if i and last_text and problems:
            prompt = (user + "\n\n[직전 출력]\n" + last_text[:14000]
                      + "\n\n[검증 위반 — 이 항목만 고쳐 JSON 전체를 다시 출력]\n"
                      + "\n".join(f"- {p}" for p in problems))
        try:
            t0 = time.time()
            text, usage = call_gemini(key, model, system_prompt(slot), prompt)
        except Exception as e:  # noqa: BLE001
            attempts.append({"model": model, "attempt": i + 1, "error": str(e)[:140]})
            log(f"… Gemini({model}) 실패 {i + 1}차: {str(e)[:100]}")
            if "503" in str(e) or "429" in str(e):
                time.sleep(4)
            continue
        last_text = text
        try:
            cand = normalize_bundle(parse_json_object(text))
        except Exception as e:  # noqa: BLE001
            problems = [f"JSON 파싱 실패: {str(e)[:90]}"]
            attempts.append({"model": model, "attempt": i + 1, "problems": problems})
            continue
        problems = bundle_problems(cand, slot, ftext, validator)
        attempts.append({"model": model, "attempt": i + 1, "problems": problems,
                         "sec": round(time.time() - t0, 1), "chars": len(text),
                         "tokens": usage.get("totalTokenCount")})
        if not problems:
            bundle = cand
            break
        log(f"… 검증 실패({model} {i + 1}차): {problems[:3]}")

    if not bundle:
        log(f"✗ 검증 통과 실패 — {problems[:4]}")
        result.update(error="검증 통과 실패", problems=problems, attempts=attempts)
        if args.out_dir:
            Path(args.out_dir).mkdir(parents=True, exist_ok=True)
            Path(args.out_dir, f"failed_{slot}.json").write_text(
                json.dumps({"problems": problems, "attempts": attempts, "raw": last_text},
                           ensure_ascii=False, indent=1), encoding="utf-8")
        if args.summary:
            Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
            Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        return 1

    payload, label = build_payload(slot, bundle, f)
    res = write_bundle(bundle_path, slot, payload, label, f, args.dry_run)
    if args.out_dir:
        out = Path(args.out_dir)
        (out / f"shorts_{slot}.txt").write_text(payload["script"], encoding="utf-8")
        (out / f"infographicModel_{slot}.json").write_text(
            json.dumps(payload["infographicModel"], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    cuts_n = res["cuts"]
    log(f"✓ {cuts_n}컷 「{payload['title']}」 — {'검증만(dry-run)' if args.dry_run else '저장 완료'} · {res['path']}")
    log(f"  슬롯 라벨: {label}")
    result.update(ok=True, skipped=False, dryRun=bool(args.dry_run), cuts=cuts_n, title=payload["title"],
                  slotLabel=label, bundle=res["path"], written=res["written"],
                  elapsedSec=round(time.time() - started, 1), attempts=attempts)
    if args.summary:
        Path(args.summary).parent.mkdir(parents=True, exist_ok=True)
        Path(args.summary).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
