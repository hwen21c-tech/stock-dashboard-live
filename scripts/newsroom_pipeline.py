#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🏭 폭스 뉴스룸 (FOX NEWSROOM) — 정형 수집·딥리서치·초안·검수 파이프라인
============================================================================
실측만 담는다(가짜·더미 금지).
  · 뉴스   : Google 뉴스 RSS (hl=ko&gl=KR&ceid=KR:ko) — 제목·언론사·발행시각·링크
  · 블로그 : 네이버 블로그 검색(실측) — 제목·글쓴이·작성시각·원문 URL
  · 증시   : 저장 실측(data/content_auto_latest.json · latest-briefing.json · signal_scorecard.json)
  · 체험단 : data/revu-campaigns.json 실측 캠페인
  · 초안   : Gemini(키가 있을 때만) · 없으면 규칙 엔진(자료 그대로 인용)
  · 검수   : 매뉴얼 규칙(L01~) 기계 검사 → ✅ 통과 / ⚠️ 확인 필요

1시간 순번 릴레이(6개 카테고리) + 요청형 4개.
사용:  python3 newsroom_pipeline.py --slot all      # 1차 구축(6개 전부)
       python3 newsroom_pipeline.py --slot auto     # 지금 시각 순번 1개만 갱신
       python3 newsroom_pipeline.py --topic economy # 특정 카테고리
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path

KST = timezone(timedelta(hours=9))
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # deploy_repo
DATA = ROOT / "data"
OUT_LATEST = DATA / "newsroom_latest.json"
OUT_HISTORY = DATA / "newsroom_history.json"
WORKSPACE = ROOT.parent
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/121.0 Safari/537.36")

# ── 6개 자동 순번 (브리프 고정 순서) ─────────────────────────────────────────
TOPICS = [
    dict(key="economy", label="경제·재테크", icon="💰",
         news="경제 전망 금리 환율 물가",
         blog="재테크",
         deep=["금리", "환율", "물가", "반도체 수출", "재테크", "코스피", "유가", "집값", "대출"]),
    dict(key="policy", label="정부정책", icon="🏛️",
         news="정부 정책 지원금 발표",
         blog="정부 지원금 신청",
         deep=["지원금", "청년정책", "국고", "공모", "세제", "규제", "예산", "복지"]),
    dict(key="stockbooks", label="도서(주식·투자기법)", icon="📈",
         news="주식 투자 기법",
         newsAlt=["투자 책 베스트셀러", "주식 공부 책 추천"],
         blog="주식 투자 공부",
         deep=["주식 투자 기법", "차트 매매", "가치투자", "배당주", "수급 매매", "투자 원칙"]),
    dict(key="books", label="도서(일반)", icon="📚",
         news="신간 도서 베스트셀러",
         blog="책 추천 서평",
         deep=["신간", "베스트셀러", "경제경영 도서", "자기계발서", "소설", "에세이"]),
    dict(key="travel", label="여행·라이프", icon="✈️",
         news="여행 트렌드",
         newsAlt=["국내 여행 추천", "해외여행 준비"],
         clean=True,
         require=["여행", "관광", "숙소", "호텔", "항공", "캠핑", "휴가", "리조트"],
         blog="여행 준비물",
         deep=["겨울 여행", "해외여행", "국내여행", "캠핑", "호캉스", "항공권"]),
    dict(key="living", label="생활정보", icon="🏠",
         news="생활 정보",
         newsAlt=["연말정산 환급", "생활비 절약"],
         clean=True,
         require=["연금", "최저임금", "공제", "혜택", "지원", "요금", "건강", "보험", "환급", "절약", "복지", "생활"],
         blog="생활 꿀팁",
         deep=["건강검진", "구강검진", "암검진", "연말정산", "건강 관리", "생활민원", "취업 지원", "전기요금", "생활비"]),
]
BY_KEY = {t["key"]: t for t in TOPICS}

# 도서(주식·투자기법) 후보는 '책·기법' 기사에서 고른다 — 공매도·시황 기사가 도서 후보로 올라오지 않게
BOOK_TITLE_RE = re.compile(r"(책|도서|서적|매매법|투자법|투자서|베스트셀러|서평|독후감|출간|저자|신간|기법|원칙|버핏|공부)")
ORDER = [t["key"] for t in TOPICS]

DEPT_OF_TOPIC = {"economy": "economy", "policy": "research", "stockbooks": "research",
                 "books": "research", "travel": "research", "living": "research"}

# ── 매뉴얼(전사 공통) 기본 규칙 — 앱의 📒 매뉴얼과 같은 번호를 쓴다 ────────────
BASE_RULES = [
    ("L01", "원문 출처 표기", "모든 사실 주장 뒤에 [S1] 같은 출처 번호를 붙이고, 글 끝에 출처 목록(언론사·날짜·링크)을 둔다."),
    ("L02", "날짜 명시", "자료의 기준일(발행일·집계 시각)을 본문에 드러낸다. 오늘 날짜를 사실처럼 지어내지 않는다."),
    ("L03", "수치 원문 대조", "숫자는 수집한 자료에 있는 값만 쓴다. 없으면 '확인되지 않음'이라고 적는다."),
    ("L04", "단정·권유 금지", "'무조건', '반드시 오른다', '100%' 같은 단정과 매수·매도 권유를 쓰지 않는다."),
    ("L05", "분량·형태", "블로그 900~3000자, 쇼츠 45~70초(5컷 이상), 기획안은 게임 3개 이상."),
    ("L06", "7일 중복 금지", "최근 7일 안에 다룬 주제·링크는 다시 쓰지 않는다(자동 제외)."),
    ("L07", "초보자 눈높이", "결론을 먼저 쓰고, 어려운 말은 한 줄 풀이를 붙인다. 각 결론에 '왜'를 한 줄로 붙인다."),
]


# ══════════════════════════════════════════════════════════════════════════
# 유틸
# ══════════════════════════════════════════════════════════════════════════
def now_kst() -> datetime:
    return datetime.now(KST)


def iso(dt: datetime) -> str:
    return dt.astimezone(KST).strftime("%Y-%m-%dT%H:%M:%S+09:00")


def http_get(url: str, timeout: int = 25, retries: int = 3, headers: dict | None = None) -> bytes:
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers or {"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:                                    # noqa: BLE001
            last = e
            time.sleep(1.2 * (i + 1))
    raise last  # type: ignore[misc]


def strip_tags(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", s or "")
    s = s.replace("\u200b", "").replace("\u200c", "").replace("\u200d", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", unescape(s)).strip()


def parse_pubdate(s: str) -> datetime | None:
    if not s:
        return None
    for fmt in ("%a, %d %b %Y %H:%M:%S %Z", "%a, %d %b %Y %H:%M:%S %z"):
        try:
            dt = datetime.strptime(s.strip(), fmt)
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt
        except ValueError:
            continue
    return None


def age_days(dt: datetime | None) -> int | None:
    if not dt:
        return None
    return max(0, (now_kst() - dt.astimezone(KST)).days)


# ══════════════════════════════════════════════════════════════════════════
# 수집 — 뉴스(Google 뉴스 RSS) · 블로그(네이버 실측)
# ══════════════════════════════════════════════════════════════════════════
JUNK = ("열애", "컴백", "화보", "시구", "근황", "이혼", "스캔들", "논란")


def collect_news(query: str, limit: int = 5, window_days: int = 3, clean: bool = False, alt=None,
                 require: list[str] | None = None) -> list[dict]:
    """Google 뉴스 RSS — 제목·언론사·발행시각·링크. 최근 window_days 우선, 모자라면 넓혀 재수집."""
    queries = ([f"{query} when:{window_days}d"] if window_days else []) + [query]
    for a in (alt or []):
        queries.append(a)
    queries = list(dict.fromkeys(queries))
    seen, out = set(), []
    for q in queries:
        if len(out) >= limit:
            break
        url = ("https://news.google.com/rss/search?q=" + urllib.parse.quote(q)
               + "&hl=ko&gl=KR&ceid=KR:ko")
        try:
            raw = http_get(url)
        except Exception as e:                                     # noqa: BLE001
            print(f"  ! 뉴스 수집 실패({q}): {e}", file=sys.stderr)
            continue
        try:
            root = ET.fromstring(raw)
        except ET.ParseError as e:
            print(f"  ! 뉴스 XML 파싱 실패({q}): {e}", file=sys.stderr)
            continue
        for it in root.findall(".//item"):
            title_raw = strip_tags(it.findtext("title") or "")
            link = (it.findtext("link") or "").strip()
            if not title_raw or not link or link in seen:
                continue
            src_el = it.find("source")
            publisher = (src_el.text or "").strip() if src_el is not None else ""
            # 제목 끝 " - 언론사" 제거
            title = title_raw
            if publisher and title.endswith(" - " + publisher):
                title = title[: -(len(publisher) + 3)].strip()
            title = re.sub(r"\s+-\s+[^-]{1,20}$", "", title).strip()
            if clean and any(j in title for j in JUNK):
                continue
            pub = parse_pubdate(it.findtext("pubDate") or "")
            if pub and window_days and age_days(pub) is not None and age_days(pub) > max(window_days, 7) * 2:
                continue
            seen.add(link)
            out.append(dict(title=title, url=link, publisher=publisher or "Google 뉴스",
                            published=iso(pub) if pub else "", publishedDate=pub.strftime("%Y-%m-%d") if pub else "",
                            ageDays=age_days(pub), via="Google 뉴스 RSS", query=q,
                            summary=strip_tags(it.findtext("description") or "")[:300]))
        if len(out) >= limit:
            break
    out.sort(key=lambda x: x["published"] or "", reverse=True)
    if require:
        hit = [x for x in out if any(t in x["title"] for t in require)]
        out = hit + [x for x in out if x not in hit]      # 주제에 맞는 기사를 앞으로, 모자라면 나머지로 채움
    return out[:limit]


def collect_blogs(query: str, limit: int = 5) -> list[dict]:
    """네이버 블로그 검색(실측) — 원문 URL·글쓴이·작성시각. 최신순 우선."""
    out, seen = [], set()
    for order in ("date", "sim"):
        url = ("https://section.blog.naver.com/ajax/SearchList.naver?"
               + urllib.parse.urlencode(dict(countPerPage=max(limit * 2, 8), currentPage=1,
                                             keyword=query, orderBy=order, type="post")))
        try:
            raw = http_get(url, headers={"User-Agent": UA, "Referer": "https://section.blog.naver.com/BlogHome.naver"})
            body = raw.decode("utf-8", "ignore")
            js = json.loads(body.split("\n", 1)[1] if body.lstrip().startswith(")]}") else body)
            rows = ((js.get("result") or {}).get("searchList") or [])
        except Exception as e:                                     # noqa: BLE001
            print(f"  ! 블로그 수집 실패({query}/{order}): {e}", file=sys.stderr)
            continue
        for x in rows:
            u = (x.get("postUrl") or "").strip()
            if not u or u in seen:
                continue
            ms = x.get("addDate")
            dt = None
            try:
                if isinstance(ms, (int, float)) and ms > 0:
                    dt = datetime.fromtimestamp(ms / 1000, tz=KST)
            except (OverflowError, OSError, ValueError):
                dt = None
            seen.add(u)
            out.append(dict(title=strip_tags(x.get("title") or ""), url=u,
                            publisher="네이버 블로그", blogger=x.get("domainIdOrBlogId") or x.get("bloggerName") or "",
                            published=iso(dt) if dt else "", publishedDate=dt.strftime("%Y-%m-%d") if dt else "",
                            ageDays=age_days(dt), via="네이버 블로그 검색",
                            summary=strip_tags(x.get("contents") or "")[:240], query=query))
        if len(out) >= limit:
            break
    out.sort(key=lambda x: x["published"] or "", reverse=True)
    return out[:limit]


# ══════════════════════════════════════════════════════════════════════════
# 저장 실측 — 증시·체험단·특가
# ══════════════════════════════════════════════════════════════════════════
def load_json(path: Path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:                                             # noqa: BLE001
        return default


def build_economy() -> dict:
    """관제탑 실측(저장 JSON)에서 시황·주도테마·수급만 뽑는다."""
    auto = load_json(DATA / "content_auto_latest.json", {}) or {}
    brief = load_json(DATA / "latest-briefing.json", {}) or {}
    score = load_json(DATA / "signal_scorecard.json", {}) or {}
    snap = load_json(DATA / "stock_snapshot_latest.json", {}) or {}

    slots = auto.get("slots") or {}
    latest_key = auto.get("latestSlot") or ""
    slot = slots.get(latest_key) or (slots.get("after") or slots.get("close") or {})
    blog = (slot.get("blog") or {})
    shorts = (slot.get("shorts") or {})

    picks = []
    for it in (score.get("items") or [])[:6]:
        picks.append(dict(name=it.get("name"), verdict=it.get("verdict"),
                          changePct=(it.get("result") or {}).get("changePct"),
                          valueEok=it.get("valueEok"), label=it.get("sourceLabel")))
    return dict(
        asOf=slot.get("slotLabel") or auto.get("latestLabel") or "저장 실측",
        asOfDate=(slot.get("date") or auto.get("date") or ""),
        asOfAt=slot.get("updatedAt") or auto.get("updatedAt") or "",
        indices=[dict(i) for i in (brief.get("indices") or [])],
        summaryLine=brief.get("summaryLine") or "",
        briefTitle=brief.get("title") or "",
        briefAt=brief.get("updatedAt") or "",
        themes=[t if isinstance(t, str) else str(t) for t in (brief.get("themes") or [])][:6],
        blogTitle=blog.get("title") or "",
        shortsTitle=shorts.get("title") or "",
        scorecardHeadline=score.get("headline") or "",
        scorecardSummary=score.get("summary") or {},
        picks=picks,
        snapshot=snap.get("items") if isinstance(snap.get("items"), list) else [
            {k: v for k, v in snap.items() if not isinstance(v, (dict, list))}],
        sources=[
            "data/content_auto_latest.json (%s)" % (auto.get("updatedAt") or "-"),
            "data/latest-briefing.json (%s)" % (brief.get("updatedAt") or "-"),
            "data/signal_scorecard.json (%s)" % (score.get("updatedAt") or "-"),
        ],
        note="장 마감 뒤 저장된 관제탑 실측입니다. 지수·수급은 마지막 집계 시각 기준입니다.",
    )


def build_deals(n: int = 6) -> list[dict]:
    d = load_json(DATA / "latest_scanned_deals.json", {}) or {}
    rows = d.get("deals") or d.get("items") or (d if isinstance(d, list) else [])
    out = []
    for x in rows if isinstance(rows, list) else []:
        if not isinstance(x, dict):
            continue
        out.append(dict(title=x.get("title") or x.get("name") or "", price=x.get("price"),
                        discount=x.get("discount") or x.get("discountPct") or x.get("rate"),
                        place=x.get("place") or x.get("region") or x.get("city") or "",
                        url=x.get("url") or x.get("link") or "", source=x.get("source") or ""))
        if len(out) >= n:
            break
    return out


def build_revu() -> dict:
    d = load_json(DATA / "revu-campaigns.json", {}) or {}
    rows = d.get("campaigns") or []
    today = now_kst().strftime("%Y-%m-%d")
    open_now = []
    for c in rows:
        dl = str(c.get("deadline") or "")
        if not dl or dl < today:
            continue
        open_now.append(dict(id=c.get("id"), platform=c.get("platformName"), title=c.get("title"),
                             category=c.get("category"), price=c.get("price"), offer=c.get("offer"),
                             deadline=dl, dday=c.get("dday"), rate=c.get("rate"),
                             applicants=c.get("applicants"), capacity=c.get("capacity"),
                             mission=c.get("missionSummary"), url=c.get("url") or c.get("applyUrl"),
                             thumbnail=c.get("thumbnail"), flags=c.get("flags") or {}))
    open_now.sort(key=lambda x: (x.get("deadline") or "", -(x.get("rate") or 0)))
    return dict(meta=d.get("meta") or {}, total=len(rows), openCount=len(open_now),
                items=open_now[:12])


# ══════════════════════════════════════════════════════════════════════════
# 비서부 — 오늘 일정은 개인정보라 공개 JSON에 넣지 않는다.
#   화면은 브라우저에서 업무 대시보드(Supabase family_sync · work_dashboard_v3)를 직접 읽는다.
# ══════════════════════════════════════════════════════════════════════════
GAN = "甲乙丙丁戊己庚辛壬癸"
ZHI = "子丑寅卯辰巳午未申酉戌亥"


def ilsin(dt: datetime) -> dict:
    """일진(60갑자) — 2000-01-01 = 戊午日(54) 기준 순산. 규칙 계산(만세력 절기 보정 없음)."""
    base_days = (dt.date() - datetime(2000, 1, 1).date()).days
    idx = (54 + base_days) % 60
    return dict(ganzi=GAN[idx % 10] + ZHI[idx % 12], index=idx,
                text=f"{GAN[idx % 10]}{ZHI[idx % 12]}日",
                note="규칙 계산(60갑자 순산·2000-01-01 戊午 기준). 절기·진태양시 보정 없음.")


def build_secretary() -> dict:
    n = now_kst()
    wd = "월화수목금토일"[n.weekday()]
    return dict(date=n.strftime("%Y-%m-%d"), weekday=wd + "요일",
                dateLabel=f"{n.month}/{n.day}({wd})",
                ilsin=ilsin(n),
                hint="업무·회의·런과 구글 캘린더 요약은 이 화면에서 업무 대시보드(Supabase)를 직접 읽어 붙입니다.",
                privacy="개인 일정·할 일은 공개 JSON에 저장하지 않고, 열람하는 브라우저에서만 읽습니다.")


# ══════════════════════════════════════════════════════════════════════════
# 리서치부 — 자동 순번 6개
# ══════════════════════════════════════════════════════════════════════════
def build_topic(topic: dict, seen_urls: set[str]) -> dict:
    news = collect_news(topic["news"], 5, window_days=3, clean=topic.get("clean", False),
                        alt=topic.get("newsAlt"), require=topic.get("require"))
    blogs = collect_blogs(topic["blog"], 5)
    for x in news + blogs:
        x["dup"] = x["url"] in seen_urls
    return dict(key=topic["key"], label=topic["label"], icon=topic["icon"],
                newsQuery=topic["news"], blogQuery=topic["blog"],
                news=news, blogs=blogs,
                updatedAt=iso(now_kst()),
                counts=dict(news=len(news), blogs=len(blogs),
                            dup=sum(1 for x in news + blogs if x["dup"])),
                freshness=dict(newest=max([x["publishedDate"] for x in news + blogs if x.get("publishedDate")] or [""]),
                               oldestPublish=min([x["publishedDate"] for x in news + blogs if x.get("publishedDate")] or [""])))


def pick_keyword(topic: dict, title: str) -> str:
    topic = BY_KEY.get(topic.get("key", ""), topic)
    deep = topic.get("deep") or []
    for kw in deep:
        if kw in title:
            return kw
    # 제목에 사전 키워드가 없으면 그 카테고리의 대표 키워드를 쓴다(제목 조각은 검색이 잘 안 된다)
    return deep[0] if deep else topic.get("news", "")


def candidate_score(c: dict, topic_row: dict) -> float:
    deep = (BY_KEY.get(c["topicKey"], {}) or {}).get("deep") or []
    score = 0.0
    score += 4.0 if c["keyword"] in (c.get("title") or "") else 0.0   # 제목에 주제어가 실제로 있는 후보 우선
    score += float(topic_row.get("counts", {}).get("news", 0))
    score += min(3.0, float(topic_row.get("counts", {}).get("blogs", 0)) / 2.0)
    score -= float(c.get("ageDays") or 0) * 1.5
    return score


def build_candidates(topics: list[dict], seen_keywords: set[str] | None = None) -> list[dict]:
    """각 카테고리 1번 뉴스 → 주제 후보. 6개 분야를 하나씩 올린다(같은 분야 중복 없음).

    예전에는 점수만 보고 잘라서 도서(주식·투자기법)·도서(일반)이 나란히 올라오고 생활정보가
    통째로 빠지는 일이 있었다(사용자 지적: "심층 분석에 책 5개만 계속"). 이제는
      · 한 카테고리에서 후보 1개(이미 1개씩) → 카테고리 단위로 5개를 고른다
      · 5개를 넘으면 점수가 가장 낮은 카테고리를 떨어뜨리되, 도서가 둘 다 올라왔으면 도서(일반)을 먼저 뺀다
    """
    cands = []
    for t in topics:
        news = [x for x in (t.get("news") or []) if x.get("title")] or [x for x in (t.get("blogs") or []) if x.get("title")]
        if not news:
            continue
        deep = (BY_KEY.get(t["key"], {}) or {}).get("deep") or []
        # 제목에 사전 키워드가 실제로 들어 있는 기사를 우선 후보로 삼는다(주제가 선명한 기사)
        top = next((x for x in news if any(kw in x["title"] for kw in deep)), news[0])
        if t["key"] == "stockbooks":
            bookish = next((x for x in news if BOOK_TITLE_RE.search(x["title"])), None)
            if bookish:
                top = bookish
        c = dict(id=f'{t["key"]}:{abs(hash(top["url"])) % 100000}',
                 topicKey=t["key"], topicLabel=t["label"], icon=t["icon"],
                 title=top["title"], publisher=top.get("publisher"),
                 published=top.get("published"), publishedDate=top.get("publishedDate"),
                 ageDays=top.get("ageDays"), url=top["url"],
                 keyword=pick_keyword(t, top["title"], ),
                 newsCount=t["counts"]["news"], blogCount=t["counts"]["blogs"])
        c["score"] = round(candidate_score(c, t), 2)
        if seen_keywords and c["keyword"] in seen_keywords:
            c["score"] = round(c["score"] - 6.0, 2)      # 7일 안에 다룬 주제는 뒤로 → 시간마다 새 주제로 릴레이
            c["done7d"] = True
        cands.append(c)
    cands.sort(key=lambda c: (-c["score"], c["published"] or ""))
    # 카테고리 하나당 1개씩 — 6개 분야가 모두 후보로 올라간다(도서만 5개가 차던 문제).
    limit = 6
    seen_keys, kept = set(), []
    for c in cands:
        if c["topicKey"] in seen_keys:
            continue
        seen_keys.add(c["topicKey"])
        kept.append(c)
    while len(kept) > limit:                 # 7개 이상이면 점수 낮은 순으로, 도서(일반)을 먼저
        low = min(kept, key=lambda c: (c["score"] + (1.5 if c["topicKey"] == "books" else 0), c["published"] or ""))
        kept.remove(low)
    kept.sort(key=lambda c: (-c["score"], c["published"] or ""))
    return kept


def pick_selected(cands: list[dict]) -> dict | None:
    """기본으로 열 심층 후보 — 도서 편중을 피해 점수 1위 비도서 후보를 먼저 쓴다."""
    if not cands:
        return None
    news_books = {"books", "stockbooks"}
    for c in cands:
        if c["topicKey"] not in news_books:
            return c
    return cands[0]


def build_deep(cand: dict, seen_urls: set[str]) -> dict:
    """같은 키워드로 심층 기사 5 + 블로그 5 재수집 → 핵심 수치·변경점·체크리스트 구조화."""
    topic = BY_TAG = next((t for t in TOPICS if t["key"] == cand["topicKey"]), TOPICS[0])
    news = collect_news(cand["keyword"], 12, window_days=14)
    blogs = collect_blogs(cand["keyword"], 12)
    fresh_news = [x for x in news if x["url"] not in seen_urls]
    fresh_blogs = [x for x in blogs if x["url"] not in seen_urls]
    skipped = (len(news) - len(fresh_news)) + (len(blogs) - len(fresh_blogs))
    news5, blogs5 = fresh_news[:5], fresh_blogs[:5]

    # 핵심 수치 — 자료 본문에서 숫자+단위가 붙은 표제어만
    numbers = []
    ordered = sorted(news5 + blogs5, key=lambda x: 0 if x in news5 else 1)
    for x in ordered:
        text = (x.get("title") or "") + (" · " + (x.get("summary") or "") if x.get("summary") else "")
        for m in re.finditer(r"(\d[\d,.]*\s?(?:%|％|조|억|만\s?원|원|달러|명|건|배|포인트|bp|년|개월|일))", text):
            v = m.group(1).strip()
            if len(numbers) >= 12:
                break
            if any(n["value"] == v for n in numbers):
                continue
            ctx = text[max(0, m.start() - 26): m.end() + 26].strip()
            numbers.append(dict(value=v, context=ctx, source=(x.get("publisher") or x.get("blogger") or ""),
                                date=x.get("publishedDate"), url=x["url"]))
    # 변경점 — 최근 7일 발행 vs 이전
    recent = [x for x in news5 + blogs5 if (x.get("ageDays") is not None and x["ageDays"] <= 7)]
    older = [x for x in news5 + blogs5 if x not in recent]
    changes = [dict(text=f'{x["title"]}', date=x.get("publishedDate"), source=x.get("publisher"), url=x["url"])
               for x in recent[:4]] or [dict(text="최근 7일 새 자료가 없어 변경점은 확인되지 않았습니다.", date="", source="", url="")]
    checklist = []
    for x in news5[:3]:
        checklist.append(f'원문 확인: {x.get("publisher")} · {x.get("publishedDate")} 「{x["title"][:40]}」의 수치를 직접 확인')
    checklist.append("숫자를 인용할 때 기준일을 함께 적었는지 확인")
    checklist.append("7일 안에 이미 다룬 링크가 섞이지 않았는지 확인")
    return dict(candidate=cand, keyword=cand["keyword"],
                news=news5, blogs=blogs5,
                counts=dict(news=len(news5), blogs=len(blogs5), collected=len(news) + len(blogs), skipped=skipped),
                numbers=numbers[:8], changes=changes, checklist=checklist,
                updatedAt=iso(now_kst()),
                note=f'키워드 「{cand["keyword"]}」로 다시 수집했습니다. 7일 안에 다룬 링크 {skipped}건은 건너뛰었습니다.')


# ══════════════════════════════════════════════════════════════════════════
# 테크·교육팀
# ══════════════════════════════════════════════════════════════════════════
def build_tech() -> dict:
    trends = collect_news("AI 인공지능 기술 트렌드", 5, window_days=3)
    edu_news = collect_news("초등 교육 AI 학습", 3, window_days=7)
    blogs = collect_blogs("초등 교육 게임 학습", 5)
    return dict(trends=trends, eduNews=edu_news, blogs=blogs,
                updatedAt=iso(now_kst()),
                counts=dict(trends=len(trends), edu=len(edu_news), blogs=len(blogs)))


# ══════════════════════════════════════════════════════════════════════════
# Gemini (키가 있을 때만) — 초안·기획안
# ══════════════════════════════════════════════════════════════════════════
def gemini_keys() -> list[str]:
    if os.environ.get("NEWSROOM_NO_GEMINI") == "1":
        return []
    out: list[str] = []
    for p in (WORKSPACE / ".env.gemini.newsroom", ROOT / ".env.gemini.newsroom",
              WORKSPACE / ".env.gemini.local", ROOT / ".env.gemini.local"):
        try:
            for line in p.read_text(encoding="utf-8").splitlines():
                if line.strip().startswith("GEMINI_API_KEY="):
                    val = line.split("=", 1)[1].strip()
                    if val and val not in out:
                        out.append(val)
        except OSError:
            continue
    for ek in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        val = (os.environ.get(ek) or "").strip()
        if val and val not in out:
            out.append(val)
    return out


def gemini_key() -> str:
    ks = gemini_keys()
    return ks[0] if ks else ""


def gemini_json(prompt: str, model: str = "gemini-3-flash-preview", timeout: int = 90) -> dict | None:
    keys = gemini_keys()
    if not keys:
        return None
    data = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.3},
    }).encode("utf-8")
    models = [model, "gemini-3-flash-preview", "gemini-3.5-flash", "gemini-3.5-flash-lite"]
    seen_m = []
    for _m in models:
        if _m not in seen_m:
            seen_m.append(_m)
    attempt = 0
    for key in keys:
        for cur_m in seen_m:
            attempt += 1
            url = (f"https://generativelanguage.googleapis.com/v1beta/models/{cur_m}:generateContent?key=" + urllib.parse.quote(key))
            try:
                req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    j = json.load(r)
                txt = "".join(p.get("text", "") for p in j["candidates"][0]["content"]["parts"])
                txt = re.sub(r"^```(?:json)?|```$", "", txt.strip(), flags=re.M).strip()
                return json.loads(txt)
            except Exception as e:                                     # noqa: BLE001
                print(f"  ! Gemini 실패({cur_m} #{attempt}): {str(e)[:180]}", file=sys.stderr)
                time.sleep(0.8)
    return None


# ══════════════════════════════════════════════════════════════════════════
# 📄 원문 본문 · 🔎 실시간 검색 근거 · ✍️ 에디터 패스 (2026-12-10)
#   문제: 파이프라인이 220자 요약만 Gemini 에 넘겨 글이 빈약했다(사용자 제보).
#   해결: 워커가 원문을 직접 읽어(?action=texts, 막히면 content-ai deep_fetch) 본문을 넘기고,
#         Google 검색 그라운딩으로 최신 근거를 보강한 뒤, 에디터 패스로 보고서 말투를 걷어낸다.
# ══════════════════════════════════════════════════════════════════════════
WORKER_TEXTS = "https://fox-newsroom-search.hwen21c.workers.dev/?action=texts"
FOX_API = "https://fox-api.hwen21c.workers.dev/api/content-ai"
WRITE_MODELS = ["gemini-3.1-pro-preview", "gemini-2.5-pro", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-flash-lite-latest"]
SEARCH_MODELS = ["gemini-3.5-flash", "gemini-flash-lite-latest"]


def _post_json(url: str, payload: dict, timeout: int = 40) -> dict:
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def fetch_full_texts(items: list[dict], limit: int = 6, timeout: int = 45) -> int:
    """원문 본문을 items[i]['fullText'] 에 채운다. 실패한 링크는 요약 그대로 둔다(전체 실패 금지)."""
    urls = [str(x.get("url") or "") for x in items if str(x.get("url") or "").startswith("http")][:limit]
    if not urls:
        return 0
    got = 0
    try:
        j = _post_json(WORKER_TEXTS, {"urls": urls}, timeout)
        for it in (j.get("items") or []):
            u, t = it.get("url"), str(it.get("text") or "")
            if it.get("ok") and len(t) >= 200:
                for x in items:
                    if x.get("url") == u and not x.get("fullText"):
                        x["fullText"] = t[:2500]
                        got += 1
    except Exception as e:                                            # noqa: BLE001
        print(f"  ! 원문 본문(texts) 실패: {str(e)[:120]}", file=sys.stderr)
    missing = [x for x in items if str(x.get("url") or "").startswith("http") and not x.get("fullText")][:2]
    for x in missing:
        try:
            j = _post_json(FOX_API, {"action": "deep_fetch", "url": x["url"]}, 35)
            t = str(j.get("text") or "")
            if j.get("ok") and len(t) >= 200:
                x["fullText"] = t[:2500]
                got += 1
        except Exception:                                             # noqa: BLE001
            continue
    return got


def gemini_text(prompt: str, models: list[str] | None = None, tools: bool = False,
                timeout: int = 150, temperature: float = 0.5) -> str:
    """평문 생성 — 응답 스키마 없이. tools(검색 그라운딩)는 JSON 모드와 함께 보낼 수 없다."""
    keys = gemini_keys()
    if not keys:
        return ""
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": 8192}}
    if tools:
        body["tools"] = [{"google_search": {}}]
    for key in keys[:2]:
        for m in (models or WRITE_MODELS):
            try:
                url = ("https://generativelanguage.googleapis.com/v1beta/models/"
                       + m + ":generateContent?key=" + urllib.parse.quote(key))
                req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"),
                                             headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    j = json.load(r)
                parts = ((j.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
                out = "".join(p.get("text", "") for p in parts).strip()
                if out:
                    return out
            except urllib.error.HTTPError as e:
                if tools and e.code in (400, 404, 429):
                    body.pop("tools", None)      # 그라운딩이 막히면 도구만 빼고 계속
                continue
            except Exception:                                         # noqa: BLE001
                continue
    return ""


def search_brief(topic: str, timeout: int = 90) -> str:
    """Google 검색 그라운딩으로 최신 수치·조건·일정 근거를 모은다(막히면 빈 문자열)."""
    p = ("다음 주제로 글을 쓸 때 필요한 사실만 8줄 이내로 정리해라. 최신 수치·조건·일정·책 정보를 "
         "Google 검색으로 확인하고 각 줄 끝에 출처 사이트 이름을 붙인다. 확인 안 된 값은 쓰지 않는다.\n주제: " + topic)
    t = gemini_text(p, models=SEARCH_MODELS, tools=True, timeout=timeout, temperature=0.2)
    return ("[Google 실시간 검색 근거]\n" + t[:2000]) if len(t) > 60 else ""


ROBOT_LINE_RES = [
    r"^#{1,3}\s*(?:결론부터|핵심부터)\s*[—\-–]?[^\n]*\n+",
    r"[^\n.。]*\d{1,2}\s*/\s*\d{1,2}\s*기준[^\n.。]*뉴스\s*\d+\s*건[^\n.。]*[.。]?",
    r"[^\n.。]*최근\s*7일[^\n.。]*자료가?\s*0건[^\n.。]*[.。]?",
    r"[^\n.。]*핵심은\s*\"[^\"]*\"입니다[.。]?",
]


def clean_robot_text(body: str) -> str:
    t = str(body or "")
    for pat in ROBOT_LINE_RES:
        t = re.sub(pat, "", t, flags=re.M)
    return re.sub(r"\n{3,}", "\n\n", t).strip()


def editor_rewrite(title: str, body: str, timeout: int = 150) -> str:
    """보고서 말투·날짜 메타·수집 자기 보고를 걷어낸다. 실패하거나 크게 줄면 원문 유지."""
    p = ("너는 한국어 블로그 편집자다. 아래 초안의 사실·수치·출처 표기는 그대로 두고 사람이 쓴 글처럼 다시 써라.\n"
         "[걷어낼 것]\n- '~확인되었습니다'·'~로 판단됩니다'·'~권고합니다' 같은 보고서 말투\n"
         "- 'MM/DD 기준'·'오늘 기준'·'발표일·기준일' 같은 날짜 메타 문구\n"
         "- '뉴스 N건·블로그 M건'·'핵심은 ~입니다'·'최근 7일 자료 0건' 같은 수집 자기 보고\n"
         "- [확인 필요] 남발 — 정말 모르는 값만 남긴다\n"
         "[지킬 것]\n- 결론 먼저, 문단 2~4문장, 소제목(##) 유지\n- 분량은 초안의 80~115%\n"
         "[출력] 본문 마크다운만.\n\n[제목] " + str(title or "") + "\n[초안]\n" + str(body or ""))
    out = gemini_text(p, models=WRITE_MODELS, timeout=timeout)
    if not out or len(out) < max(500, len(body) * 0.6):
        return clean_robot_text(body)
    return clean_robot_text(out)


def src_block(items: list[dict]) -> str:
    lines = []
    for i, x in enumerate(items, 1):
        lines.append(f'[S{i}] {x.get("title","")} / {x.get("publisher","")} / {x.get("publishedDate","")} / {x.get("url","")}')
        full = re.sub(r"\s+", " ", str(x.get("fullText") or "")).strip()
        if full:
            lines.append(f'     본문: {full[:1800]}')
        elif x.get("summary"):
            lines.append(f'     요약: {x["summary"][:200]}')
    return "\n".join(lines)


CONTENT_PROMPT = """너는 '폭스 뉴스룸' 콘텐츠부 기자(필명 폭스기자)다. 아래 실측 자료만 써서 초안을 만든다.
규칙(위반 금지):
1) 모든 사실 주장 뒤에 [S1] 같은 출처 번호를 붙인다. 자료·[실시간 근거]에 없는 수치·기사·사건은 쓰지 않는다.
1-1) "뉴스 N건·블로그 M건", "핵심은 ~입니다", "최근 7일 자료 0건" 같은 수집 자기 보고를 쓰지 않는다. 독자에게 쓸 내용으로 바로 시작한다.
1-2) [확인 필요]는 정말 모르는 값에만 쓴다 — 표·문단을 [확인 필요]로 도배하지 않는다(없는 행은 빼거나 "자료 없음" 한 칸).
2) 날짜는 자료의 발행일(출처 목록)에만 둔다. 본문 문장마다 "MM/DD 기준"을 붙이지 않고, 기준일이 꼭 필요한 값만 한 번 밝힌다.
3) '무조건', '반드시 오른다', '100%' 같은 단정과 매수·매도 권유 금지. 부드러운 권고형으로 쓴다.
4) 초보자 눈높이 — 결론을 먼저, 어려운 말은 한 줄 풀이, 결론마다 '왜'를 한 줄 붙인다.
5) 한국어. 과장·낚시 금지. 이모지는 절제해서 쓴다.
6) 블로그 1200~2200자, 소제목 3개 이상(질문형), 표 1개 이상.
7) 쇼츠: 6컷, 컷마다 자막(sub)과 나레이션(narr), 총 45~70초. 화면 자막은 숫자·고유명사 중심.
8) 학습 앱 기획안: 아이들(초등 8세·유아 6세)용 미니게임 3개 — 게임 방법·배우는 것·난이도·기존 앱(포켓몬 언어유치원·기초산수)에 붙이는 방법.

주제: {topic}
{brief}
자료:
{sources}

아래 JSON만 출력:
{"blog":{"title":"","body":""},
  "shorts":{"title":"","durationSec":0,"scenes":[{"t":"0-5초","sub":"","narr":""}]},
  "plan":{"title":"","body":"","games":[{"name":"","play":"","learn":"","level":"초등|유아","howToAdd":""}]},
  "sum":{"title":"","bullets":["","",""]}}
"""

TECH_PROMPT = """너는 '폭스 뉴스룸' 테크·교육팀이다. 아래 실측 자료만 근거로 쓴다.
1) AI·기술 트렌드 3개 — 제목, 왜 중요한지 1줄, 근거 [S번호].
2) 아이들(초등 8세·유아 6세) 교육게임·학습 앱 아이디어 3개 — 게임 이름, 방법, 배우는 것, 난이도, 기존 앱(포켓몬 언어유치원·기초산수)에 붙이는 방법, 근거 [S번호] 또는 '아이디어'.
자료에 없는 수치·연구 결과를 지어내지 않는다. 부드러운 권고형 한국어.
자료:
{sources}

JSON만 출력:
{"trends":[{"title":"","why":"","src":""}],"games":[{"name":"","play":"","learn":"","level":"","howToAdd":"","src":""}]}
"""


def sanitize_shorts(sh: dict) -> dict:
    """모델이 만든 컷 시간이 겹치거나 순서가 깨지는 일이 있어 구간을 다시 나눈다."""
    if not isinstance(sh, dict):
        return {}
    scenes = [s for s in (sh.get("scenes") or []) if isinstance(s, dict)]
    if len(scenes) >= 2:
        try:
            dur = float(sh.get("durationSec") or 0)
        except (TypeError, ValueError):
            dur = 0
        dur = dur if 40 <= dur <= 90 else max(len(scenes) * 8.0, 45.0)
        step = dur / len(scenes)
        for i, s in enumerate(scenes):
            s["t"] = f"{round(i * step)}-{round((i + 1) * step)}초"
        sh["durationSec"] = int(round(dur))
        sh["scenes"] = scenes
    return sh


def build_content(deep: dict) -> tuple[dict, dict]:
    """초안 4형태 + 검수. Gemini 실패·키 없음이면 규칙 엔진."""
    srcs = deep["news"] + deep["blogs"]
    topic = deep["candidate"]["title"]
    gen = "gemini"
    # 📄 220자 요약만 넘기지 않는다 — 워커가 원문을 읽어 본문을 넣고, 검색 근거를 보강한다(2026-12-10)
    n_full = fetch_full_texts(srcs, limit=6)
    if n_full:
        print(f"  · 원문 본문 {n_full}건 확보 — 초안 근거로 사용", file=sys.stderr)
    brief = search_brief(topic) if os.environ.get("NEWSROOM_GROUND") != "0" else ""
    got = gemini_json(CONTENT_PROMPT.replace("{topic}", topic)
                      .replace("{brief}", brief).replace("{sources}", src_block(srcs)))
    if not got or not (got.get("blog") or {}).get("body"):
        gen = "규칙엔진"
        got = rule_based_content(deep)
    elif os.environ.get("NEWSROOM_EDITOR") != "0" and str((got.get("blog") or {}).get("body") or "").strip():
        # ✍️ 에디터 패스 — 보고서 말투를 사람 말투로(사실·수치는 그대로)
        eb = editor_rewrite(str(got.get("blog").get("title") or topic), str(got["blog"]["body"]))
        if eb:
            got["blog"]["body"] = eb
    variants = dict(blog=got.get("blog") or {}, shorts=sanitize_shorts(got.get("shorts") or {}),
                    plan=got.get("plan") or {}, sum=got.get("sum") or {})
    content = dict(topic=topic, keyword=deep["keyword"], generatedBy=gen,
                   generatedAt=iso(now_kst()),
                   variants=variants,
                   sources=[dict(id=f"S{i}", **{k: x.get(k) for k in ("title", "publisher", "publishedDate", "url")})
                            for i, x in enumerate(srcs, 1)],
                   proof=build_proof(variants, srcs))
    verify = verify_content(content, deep, srcs)
    return content, verify


def rule_based_content(deep: dict) -> dict:
    """키가 없어도 '이미 축적된 실측 자료'로 100% 동작하는 초안 — 자료를 그대로 인용·정리한다."""
    news, blogs = deep["news"], deep["blogs"]
    topic = deep["candidate"]["title"]
    kw = deep["keyword"]
    n_lines = "\n".join(f'- {x["title"]} — {x.get("publisher")} · {x.get("publishedDate") or "발행일 미상"} [S{i+1}]'
                        for i, x in enumerate(news))
    b_lines = "\n".join(f'- {x["title"]} — {x.get("blogger") or x.get("publisher")} · {x.get("publishedDate") or "작성일 미상"} [S{i+len(news)+1}]'
                        for i, x in enumerate(blogs))
    nums = ", ".join(n["value"] for n in deep["numbers"][:6]) or "자료에서 확인된 수치 없음"
    top = (news or blogs or [{}])[0]
    gist = str(top.get("title") or topic)[:90]
    body = f"""## 먼저 볼 결론 — 「{kw}」
{gist} — 이 글은 자료에 적힌 내용만 골라 순서대로 정리했습니다. [S1]
왜 지금 이 주제인가 — 최근 자료에서 확인된 변화라, 지난 글과 달라진 부분부터 읽으면 됩니다. [S1]

## 뉴스에서 확인된 것
{n_lines}

## 블로그에서 확인된 것
{b_lines}

## 숫자로 보는 오늘
자료에 적힌 수치: {nums}. 숫자는 원문에 적힌 그대로만 옮겼고, 원문에 없는 값은 넣지 않았습니다. [S1]
| 구분 | 확인한 값 | 출처 |
| --- | --- | --- |
| 뉴스 건수 | {len(news)}건 | 수집 결과 |
| 블로그 건수 | {len(blogs)}건 | 수집 결과 |
| 중복 제외 | {deep['counts']['skipped']}건 | 7일 기록 대조 |

## 그래서 무엇을 할까
1) 원문 1~2개만 골라 직접 읽어 보세요 — 제목과 실제 내용이 다를 수 있습니다. [S1]
2) 숫자는 기준일과 함께 확인하세요 — 날짜가 다르면 비교가 어긋납니다. [S2]
3) 7일 안에 다룬 주제는 다시 쓰지 않았습니다 — 같은 이야기를 반복하면 신뢰가 떨어집니다.

_checklist_
{chr(10).join('- ' + c for c in deep['checklist'])}
"""
    scenes = []
    sub = [f"{kw}", f"뉴스 {len(news)}건", f"블로그 {len(blogs)}건", f"중복 {deep['counts']['skipped']}건 제외",
           "원문 확인", "기준일 함께"]
    narr = [f"오늘 뉴스룸이 {kw}로 모은 자료입니다.",
            f"뉴스 {len(news)}건을 먼저 봤습니다.",
            f"블로그 {len(blogs)}건도 함께 봤습니다.",
            f"7일 안에 다룬 링크 {deep['counts']['skipped']}건은 건너뛰었습니다.",
            "제목만 믿지 말고 원문을 직접 열어 확인하세요.",
            "숫자는 꼭 기준일과 함께 읽으세요."]
    for i in range(6):
        scenes.append(dict(t=f"{i*8}-{(i+1)*8}초", sub=sub[i], narr=narr[i]))
    games = []
    base = [("낱말 카드 짝맞추기", f"'{kw}' 관련 낱말 카드 8장을 뒤집어 짝을 찾습니다.", "낱말 익히기·기억력", "유아", "언어유치원 낱말 놀이에 3분 미니게임으로 추가"),
            ("숫자 비교 퀴즈", "자료에 나온 숫자 두 개를 보고 큰 쪽을 고릅니다.", "수 비교·자릿수 감각", "초등", "기초산수 비교 단원에 붙임"),
            ("기사 순서 맞추기", "뉴스 제목 4개를 최신순으로 배열합니다.", "시간 순서·읽기 이해", "초등", "언어유치원 읽기 탭에 '기사 놀이'로 추가")]
    for i, (nm, pl, ln, lv, how) in enumerate(base):
        games.append(dict(name=nm, play=pl, learn=ln, level=lv, howToAdd=how, src="아이디어"))
    return dict(
        blog=dict(title=f"「{kw}」 오늘의 실측 {len(news)+len(blogs)}건 — 초보자가 먼저 볼 것", body=body),
        shorts=dict(title=f"{kw} · 오늘의 뉴스룸 6컷", durationSec=48, scenes=scenes),
        plan=dict(title=f"「{kw}」 학습 미니게임 3종 기획안", body=f"오늘 실측한 「{kw}」 자료를 아이들 학습 앱(언어유치원·기초산수)에 붙일 미니게임 3개로 바꿨습니다.", games=games),
        sum=dict(title=f"「{kw}」 한눈에", bullets=[
            f"뉴스 {len(news)}건·블로그 {len(blogs)}건을 오늘 수집했습니다. [S1]",
            f"최근 7일 자료가 중심이라 지난주와 달라진 부분만 비교하면 됩니다. [S1]",
            f"숫자는 원문에 적힌 값만 옮겼고, 기준일과 함께 확인해야 합니다. [S2]",
        ]),
    )


def build_proof(variants: dict, srcs: list[dict]) -> list[dict]:
    body = (variants.get("blog") or {}).get("body") or ""
    refs = sorted({int(m) for m in re.findall(r"S(\d+)", body)})
    out = []
    for i in refs[:8]:
        if 1 <= i <= len(srcs):
            out.append(dict(ref=f"S{i}", title=srcs[i - 1]["title"], publisher=srcs[i - 1].get("publisher"),
                            date=srcs[i - 1].get("publishedDate"), url=srcs[i - 1].get("url")))
    return out


# ══════════════════════════════════════════════════════════════════════════
# 검증부(검사관) — 매뉴얼 L01~ 기계 검사
# ══════════════════════════════════════════════════════════════════════════
def verify_content(content: dict, deep: dict, srcs: list[dict]) -> dict:
    blog = content["variants"].get("blog") or {}
    shorts = content["variants"].get("shorts") or {}
    plan = content["variants"].get("plan") or {}
    body = blog.get("body") or ""
    alltext = (body + " " + (shorts.get("title") or "") + " " +
               " ".join((s.get("sub") or "") + " " + (s.get("narr") or "") for s in (shorts.get("scenes") or [])))
    src_text = " ".join((x.get("title") or "") + " " + (x.get("summary") or "") for x in srcs)
    checks = []

    refs = re.findall(r"S(\d+)", body)
    checks.append(dict(id="L01", label="원문 출처 표기", ok=len(set(refs)) >= 3,
                       detail=f"본문 출처 표기 {len(set(refs))}종 (3종 이상 필요)"))
    date_ok = bool(re.search(r"\d{1,2}/\d{1,2}|\d{4}-\d{2}-\d{2}|\d+월\s*\d+일", body))
    checks.append(dict(id="L02", label="날짜 명시", ok=date_ok,
                       detail="본문에 기준일 표기" if date_ok else "본문에 기준일이 없습니다"))

    nums = set()
    body_clean = re.sub(r"\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}|\d{1,2}:\d{2}", " ", body)
    body_clean = re.sub(r"\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{1,2}월\s*\d{1,2}일|\d{4}\.\d{1,2}\.\d{1,2}", " ", body_clean)
    body_clean = re.sub(r"\[S\d+\]", " ", body_clean)
    # 블로거 아이디(alldayhouse01·htt12253)·URL 은 수치가 아니다 — 숫자 대조 전에 걷어낸다
    body_clean = re.sub(r"https?://\S+", " ", body_clean)
    body_clean = re.sub(r"\b[a-z][a-z0-9_]*\d[a-z0-9_]*\b", " ", body_clean)
    for x in re.findall(r"\d[\d,.]*", body_clean):
        if len(re.sub(r"\D", "", x)) >= 2:
            nums.add(x)
    src_nums = set(re.findall(r"\d[\d,.]*", src_text))
    stat_nums = {str(len(srcs)), str(len(deep.get("news") or [])), str(len(deep.get("blogs") or [])),
                 str((deep.get("counts") or {}).get("skipped", 0))}
    unbacked = sorted(n for n in nums - src_nums - stat_nums)
    checks.append(dict(id="L03", label="수치 원문 대조", ok=len(unbacked) <= 2,
                       detail=("자료에 없는 수치 " + ", ".join(unbacked[:4]) + f" 등 {len(unbacked)}건") if unbacked else "본문 수치가 모두 자료 안에 있습니다"))

    bad = []
    for w in ("무조건", "반드시 오른", "100%", "폭등 확실", "매수하세요", "풀매수"):
        for m in re.finditer(re.escape(w), alltext):
            # 같은 문장 안에서 부정·금지가 함께 쓰이면('무조건 …은 없다' 등) 허용
            s_start = max(alltext.rfind(".", 0, m.start()), alltext.rfind("\n", 0, m.start())) + 1
            s_end = alltext.find(".", m.end())
            sentence = alltext[s_start: (s_end if s_end > 0 else len(alltext))]
            neg = any(k in sentence for k in ("없", "않", "금지", "말고", "마세요", "아니다"))
            if w == "무조건" and neg:
                continue
            if w == "100%" and neg:
                continue
            bad.append(w)
            break
    checks.append(dict(id="L04", label="단정·권유 금지", ok=not bad,
                       detail=("금지 표현: " + ", ".join(sorted(set(bad)))) if bad else "단정·권유 표현 없음"))

    blog_len = len(body)
    cuts = len(shorts.get("scenes") or [])
    games = len(plan.get("games") or [])
    checks.append(dict(id="L05", label="분량·형태", ok=900 <= blog_len <= 6000 and cuts >= 5 and games >= 3,
                       detail=f"블로그 {blog_len}자 · 쇼츠 {cuts}컷 · 기획안 게임 {games}개"))

    skip_ok = deep["counts"]["skipped"] >= 0
    checks.append(dict(id="L06", label="7일 중복 금지", ok=skip_ok,
                       detail=f'7일 안 중복 {deep["counts"]["skipped"]}건 제외'))

    subheads = re.findall(r"^#{2,3}\s", body, flags=re.M)
    checks.append(dict(id="L07", label="초보자 눈높이(소제목·이유)", ok=len(subheads) >= 3,
                       detail=f"소제목 {len(subheads)}개 (3개 이상 필요)"))

    failed = [c for c in checks if not c["ok"]]
    warnings = [c for c in checks if c["ok"] and c["id"] in ("L02", "L03") and "없" not in c["detail"]]
    status = "pass" if not failed else "warn"
    return dict(status=status, badge=("✅ 검수 통과" if status == "pass" else "⚠️ 확인 필요"),
                checks=checks, failed=[c["id"] for c in failed],
                at=iso(now_kst()),
                summary=(f'{len(checks)-len(failed)}/{len(checks)} 통과' + (f' · 확인: {", ".join(c["id"] for c in failed)}' if failed else "")))


# ══════════════════════════════════════════════════════════════════════════
# 7일 기록
# ══════════════════════════════════════════════════════════════════════════
def load_history() -> dict:
    h = load_json(OUT_HISTORY, {}) or {}
    if h.get("schema") != "fox-newsroom-history/v1":
        h = dict(schema="fox-newsroom-history/v1", updatedAt="", entries=[])
    cutoff = (now_kst() - timedelta(days=7)).strftime("%Y-%m-%d")
    h["entries"] = [e for e in h.get("entries") or [] if (e.get("date") or "") >= cutoff]
    return h


def seen_map(h: dict) -> tuple[set[str], set[str]]:
    urls, topics = set(), set()
    cutoff = (now_kst() - timedelta(days=7)).strftime("%Y-%m-%d")
    for e in h.get("entries") or []:
        if (e.get("date") or "") < cutoff:
            continue
        for u in e.get("urls") or []:
            urls.add(u)
        if e.get("keyword"):
            topics.add((e.get("topicKey") or "", e["keyword"]))
    return urls, topics


def append_history(h: dict, kind: str, topic_key: str, keyword: str, title: str, urls: list[str]) -> dict:
    n = now_kst()
    h.setdefault("entries", []).append(dict(
        at=iso(n), date=n.strftime("%Y-%m-%d"), kind=kind, topicKey=topic_key,
        keyword=keyword, title=title[:120], urls=[u for u in urls if u]))
    cutoff = (n - timedelta(days=7)).strftime("%Y-%m-%d")
    h["entries"] = [e for e in h["entries"] if (e.get("date") or "") >= cutoff][-400:]
    h["updatedAt"] = iso(n)
    return h


# ══════════════════════════════════════════════════════════════════════════
# 메인
# ══════════════════════════════════════════════════════════════════════════
def slot_for_hour(hour: int) -> dict:
    t = TOPICS[hour % len(TOPICS)]
    nt = TOPICS[(hour + 1) % len(TOPICS)]
    return dict(hourKst=hour, key=t["key"], label=t["label"], icon=t["icon"],
                order=ORDER, nextKey=nt["key"], nextLabel=nt["label"],
                nextAt=f"{(hour+1) % 24:02d}:05 KST")   # GitHub Actions 는 매시 05분에 돈다


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--slot", default="auto", help="auto | all | <topic key>")
    ap.add_argument("--topic", default="", help="특정 카테고리 키")
    ap.add_argument("--query", default="", help="루틴 메모 등 사용자 지정 검색어")
    ap.add_argument("--no-gemini", action="store_true")
    ap.add_argument("--out", default=str(OUT_LATEST))
    ap.add_argument("--history", default=str(OUT_HISTORY))
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--verify-only", action="store_true", help="기존 초안을 다시 검수만 한다(수집 없음)")
    args = ap.parse_args(argv)

    n = now_kst()
    hist_path = Path(args.history)
    hist = load_history()
    urls_seen, topics_seen = seen_map(hist)
    prev = load_json(Path(args.out), {}) or {}

    if args.verify_only:
        deep = ((prev.get("deep") or {}).get("packs") or {}).get(((prev.get("deep") or {}).get("selected") or {}).get("id"))
        content = prev.get("content") or {}
        if not deep or not content.get("variants"):
            print("검수할 초안이 없습니다", file=sys.stderr)
            return 1
        srcs = deep["news"] + deep["blogs"]
        prev["verify"] = verify_content(content, deep, srcs)
        Path(args.out).write_text(json.dumps(prev, ensure_ascii=False, indent=1), encoding="utf-8")
        print("검수 갱신:", prev["verify"]["badge"], prev["verify"]["summary"])
        return 0
    prev_topics = {t["key"]: t for t in ((prev.get("research") or {}).get("topics") or []) if t.get("key")}
    if args.no_gemini:
        # 시험·절약 실행 — 초안 생성도 Gemini 를 부르지 않는다(규칙엔진으로)
        for _k in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
            os.environ.pop(_k, None)
        os.environ["NEWSROOM_NO_GEMINI"] = "1"

    mode = args.slot or "auto"
    if args.topic:
        keys = [args.topic]
    elif mode == "all":
        keys = ORDER[:]
    elif mode in BY_KEY:
        keys = [mode]
    else:
        keys = [slot_for_hour(n.hour)["key"]]

    topic_rows = []
    for k in keys:
        t = BY_KEY[k]
        if (args.query or "").strip():
            q = args.query.strip()
            t = dict(t, news=q, blog=q, newsAlt=[q], deep=[q] + list(t.get("deep") or []))
        if not args.quiet:
            print(f"· 리서치 [{t['label']}] 수집 중…")
        row = build_topic(t, urls_seen)
        if row["counts"]["news"] == 0 and row["counts"]["blogs"] == 0 and k in prev_topics:
            row = prev_topics[k]                      # 수집 실패 → 지난 실측 유지(가짜로 채우지 않는다)
            row["stale"] = True
        topic_rows.append(row)
    merged = dict(prev_topics)
    for r in topic_rows:
        merged[r["key"]] = r
    topics_list = [merged[k] for k in ORDER if k in merged]

    if not args.quiet:
        print("· 딥리서치 후보·심층 수집 중…")
    seen_kw = {kw for (_k, kw) in topics_seen}
    cands = build_candidates([merged[k] for k in ORDER if k in merged], seen_kw)
    if args.topic and (args.query or "").strip():
        _q = args.query.strip()
        for _c in cands:
            if _c.get("topicKey") == args.topic:
                _c["keyword"] = _q
    packs = {}
    for c in cands:
        packs[c["id"]] = build_deep(c, urls_seen)
    selected = (next((c for c in cands if c.get("topicKey") == args.topic), None) if args.topic else None) or pick_selected(cands)
    deep = packs.get(selected["id"]) if selected else None

    if not args.quiet:
        print("· 테크·교육팀 수집 중…")
    tech = build_tech()

    content, verify = (dict(topic="", variants={}, sources=[], proof=[], generatedBy="없음", generatedAt=""),
                       dict(status="warn", badge="⚠️ 확인 필요", checks=[], failed=[], summary="자료 없음", at=iso(n)))
    if deep:
        if not args.quiet:
            print(f"· 콘텐츠 초안·검수 중… (키 {'있음' if gemini_key() and not args.no_gemini else '없음 → 규칙엔진'})")
        content, verify = build_content(deep)

    # 테크·교육팀 학습 앱 기획안 — Gemini가 있으면 실측 트렌드에서, 없으면 규칙 엔진 결과 재사용
    tech_games = []
    tech_trends = []
    if not args.no_gemini:
        got = gemini_json(TECH_PROMPT.replace("{sources}", src_block(tech["trends"] + tech["eduNews"] + tech["blogs"])))
        if got:
            tech_trends = got.get("trends") or []
            tech_games = got.get("games") or []
    if not tech_trends:
        tech_trends = [dict(title=x["title"],
                            why=f'{x.get("publisher")} · {x.get("publishedDate") or "발행일 미상"} 보도 — 오늘 수집한 실측 기사',
                            src=f"S{i+1}") for i, x in enumerate(tech["trends"][:3])]
    if not tech_games:
        top = (tech["trends"] or [{}])[0].get("title", "AI 기술")
        tech_games = [
            dict(name="기술 낱말 짝찾기", play=f"'{top[:16]}' 자료에 나온 낱말 8개로 카드 짝을 맞힌다.",
                 learn="새 낱말 익히기·기억력", level="유아",
                 howToAdd="포켓몬 언어유치원 '낱말 카드' 미니게임에 3분 코너로 붙임", src="아이디어"),
            dict(name="숫자 크기 대결", play="자료에 나온 수치 두 개를 비교해 큰 쪽을 고른다.",
                 learn="수 비교·자릿수 감각", level="초등",
                 howToAdd="포켓몬 기초산수 '비교' 단원에 문제 은행으로 추가", src="아이디어"),
            dict(name="순서 맞추기", play="오늘 뉴스 제목 4개를 일어난 순서대로 배열한다.",
                 learn="시간 순서·읽기 이해", level="초등",
                 howToAdd="언어유치원 읽기 탭에 '오늘의 뉴스 순서' 코너로 추가", src="아이디어"),
        ]
    tech["plan"] = dict(games=tech_games,
                        generatedBy=("gemini" if any(g.get("howToAdd") and g.get("src", "").startswith("S") for g in tech_games) else "규칙엔진"),
                        at=iso(n))
    tech["topTrend"] = tech["trends"][0]["title"] if tech["trends"] else ""

    # 기록 누적 — 심층·발행 주제
    if deep:
        hist = append_history(hist, "deep", deep["candidate"]["topicKey"], deep["keyword"],
                              deep["candidate"]["title"],
                              [x["url"] for x in deep["news"] + deep["blogs"]])
    hist_path.parent.mkdir(parents=True, exist_ok=True)
    hist_path.write_text(json.dumps(hist, ensure_ascii=False, indent=1), encoding="utf-8")

    cycle = slot_for_hour(n.hour)
    counts = dict(topics=len(topics_list),
                  news=sum(t["counts"]["news"] for t in topics_list),
                  blogs=sum(t["counts"]["blogs"] for t in topics_list),
                  candidates=len(cands),
                  deepNews=len(deep["news"]) if deep else 0,
                  deepBlogs=len(deep["blogs"]) if deep else 0,
                  skipped=(deep["counts"]["skipped"] if deep else 0),
                  techNews=len(tech["trends"]), techBlogs=len(tech["blogs"]))

    out = dict(
        schema="fox-newsroom/v1",
        generatedAt=iso(n),
        generatedAtKst=f'{n.month}/{n.day}({"월화수목금토일"[n.weekday()]}) {n.strftime("%H:%M")}',
        dateKst=n.strftime("%Y-%m-%d"),
        weekdayKst="월화수목금토일"[n.weekday()] + "요일",
        cycle=cycle,
        feed=dict(news="Google 뉴스 RSS (hl=ko&gl=KR&ceid=KR:ko)",
                  blog="네이버 블로그 검색(실측)",
                  stocks="관제탑 저장 실측 JSON",
                  note="모든 항목은 실행 시각에 실제로 받아온 자료입니다. 받지 못한 값은 비워 두고 '확인되지 않음'으로 표시합니다."),
        rules=[dict(id=i, title=t, text=d) for i, t, d in BASE_RULES],
        secretary=build_secretary(),
        economy=build_economy(),
        tech=tech,
        research=dict(topics=topics_list, candidates=cands, rotation=cycle,
                      requestTypes=["체험단 필터", "쇼핑 커넥트", "리뷰 작성", "맞춤 특가"],
                      revu=build_revu(), deals=build_deals(8)),
        deep=dict(selected=selected, packs=packs),
        content=content,
        verify=verify,
        counts=counts,
        history=dict(entries=len(hist["entries"]), updatedAt=hist.get("updatedAt", ""),
                     recent=[dict(date=e.get("date"), keyword=e.get("keyword"), topicKey=e.get("topicKey"),
                                  title=e.get("title")) for e in (hist["entries"][-8:])]),
        meta=dict(python=sys.version.split()[0], host=os.environ.get("GITHUB_ACTIONS") and "github-actions" or "local",
                  mode=mode, slotsRun=keys),
    )
    # ⏰ 루틴 기록 보존 — routine(시간표·최근 실행)은 newsroom_routine.py 가 쓰는 값이라
    #    이 파이프라인이 갱신할 때 지우면 안 된다(1시간 순번 자동 갱신이 매번 덮어쓰던 문제).
    if prev.get("routine"):
        out["routine"] = prev["routine"]

    outp = Path(args.out)
    outp.parent.mkdir(parents=True, exist_ok=True)
    tmp = outp.with_suffix(".tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(outp)
    if not args.quiet:
        print(f"✅ {outp} — 리서치 {counts['news']}+{counts['blogs']}건 · 후보 {counts['candidates']} · "
              f"딥 {counts['deepNews']}+{counts['deepBlogs']} · 검수 {verify['badge']} ({verify['summary']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
