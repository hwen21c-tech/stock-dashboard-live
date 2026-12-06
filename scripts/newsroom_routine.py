#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""⏰ 폭스 뉴스룸 루틴 실행기 (newsroom_routine.py)
============================================================================
사용자가 뉴스룸 ⏰ 루틴 시간표에 채운 시간/카테고리를 읽어, 그 시간이 되면
  ① 자동 조사(카테고리별) ② 초안 ③ 품질검수 ④ 결재함 대기 카드 저장
까지 실행한다. 결과 카드는 data/newsroom_pending.json 에 쌓이고,
뉴스룸이 열릴 때 결재함에 자동으로 나타난다.

시간표 저장 위치(우선순위)
  1) Supabase family_sync · code=newsroom_routine_0623  ← 뉴스룸 ⏰ 루틴 편집의 '저장'
  2) deploy_repo/data/newsroom_routine.json             ← 기기 없이 돌릴 때 쓰는 사본
  3) 기본값 09:00 도서 · 10:00 특가 · 11:00 여행 · 16:00 도서

사용 예
  python3 scripts/newsroom_routine.py --due            # 지금 시간대(±10분)에 해당하는 칸만 실행
  python3 scripts/newsroom_routine.py --slot 09:00     # 특정 칸 강제 실행
  python3 scripts/newsroom_routine.py --slot all       # 오늘 모든 칸 실행
  python3 scripts/newsroom_routine.py --slot 18:00     # 💎 검색유입 키워드 칸(완성본→결재함)
  python3 scripts/newsroom_routine.py --dry-run        # 무엇을 할지 출력만
  python3 scripts/newsroom_routine.py --due --test     # 수집 없이 카드 생성 경로만 점검

스케줄러(피클) 등록 예: 매시 00분에 --due 로 한 번씩
  cd /workspace/deploy_repo && python3 scripts/newsroom_routine.py --due
============================================================================
"""
from __future__ import annotations
import argparse
import json
import re
import os
import subprocess
import sys
import time
import urllib.request
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# 같은 폴더의 newsroom_pipeline(수집·Gemini)을 어디서 불러도 찾게 한다(루틴이 importlib 로 불릴 때 대비)
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
DATA = ROOT / "data"
LATEST = DATA / "newsroom_latest.json"
PENDING = DATA / "newsroom_pending.json"
ROUTINE_COPY = DATA / "newsroom_routine.json"
TMP_OUT = DATA / "_routine_run.json"

SB_URL = "https://hiruybkapzuhjrzjoyik.supabase.co"
SB_KEY = "sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8"
SB_CODE = "newsroom_routine_0623"

# 뉴스룸 ROUTINE_CATS 와 같은 키
CATS = {
    "books": ("📚 도서", "books"),
    "stockbooks": ("📈 주식 도서", "stockbooks"),
    "economy": ("💰 경제", "economy"),
    "policy": ("🏛️ 정책", "policy"),
    "travel": ("🧳 여행", "travel"),
    "living": ("🏠 생활", "living"),
    "revu": ("🎁 체험단", None),
    "deals": ("🏷️ 특가", None),
    "shopping": ("🛍️ 쇼핑 커넥트", None),
    "moneykw": ("💎 검색유입 키워드", "moneykw"),
    "stock": ("📊 증시", None),
}
DEFAULT_SLOTS = [
    {"t": "09:00", "cat": "books", "note": "도서"},
    {"t": "10:00", "cat": "deals", "note": "쇼핑·특가"},
    {"t": "11:00", "cat": "travel", "note": "여행"},
    {"t": "16:00", "cat": "books", "note": "도서"},
]


def now_kst() -> datetime:
    return datetime.now(KST)


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def sb_slots():
    """Supabase family_sync 의 루틴 행을 읽는다(공개 읽기 키)."""
    url = f"{SB_URL}/rest/v1/family_sync?code=eq.{SB_CODE}&select=code,data,updated_at"
    req = urllib.request.Request(url, headers={
        "apikey": SB_KEY, "Authorization": f"Bearer {SB_KEY}", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            rows = json.loads(r.read().decode("utf-8"))
        d = (rows[0] or {}).get("data") or {}
        slots = d.get("slots") or []
        if slots:
            return normalize(slots), f"supabase ({rows[0].get('updated_at', '')[:16]})"
    except Exception as e:
        return None, f"supabase 실패: {str(e)[:60]}"
    return None, "supabase 행 없음"


def normalize(slots):
    out = []
    for s in slots:
        t = str((s or {}).get("t") or "")
        if len(t) == 4 and t[1] == ":":
            t = "0" + t
        if len(t) != 5 or t[2] != ":":
            continue
        cat = (s or {}).get("cat") or "books"
        if cat not in CATS:
            cat = "books"
        out.append({"t": t, "cat": cat, "note": (s or {}).get("note") or CATS[cat][0]})
    out.sort(key=lambda x: x["t"])
    return out[:16]


def load_slots():
    slots, why = sb_slots()
    if slots:
        return slots, why
    local = read_json(ROUTINE_COPY, {})
    if isinstance(local, dict) and local.get("slots"):
        return normalize(local["slots"]), "data/newsroom_routine.json"
    return normalize(DEFAULT_SLOTS), "기본값"


def hm_min(t: str) -> int:
    h, m = t.split(":")
    return int(h) * 60 + int(m)


def due_slots(slots, now: datetime, window: int):
    cur = now.hour * 60 + now.minute
    out = []
    for s in slots:
        m = hm_min(s["t"])
        if m <= cur < m + window:
            out.append(s)
    return out


def run_pipeline(topic: str, out_path: Path) -> tuple[bool, str]:
    cmd = [sys.executable, str(HERE / "newsroom_pipeline.py"), "--topic", topic,
           "--out", str(out_path), "--history", str(DATA / "newsroom_history.json"), "--quiet"]
    try:
        p = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=600)
        if p.returncode != 0:
            return False, (p.stderr or p.stdout or "exit %d" % p.returncode).strip().splitlines()[-1][:160]
        return True, ""
    except Exception as e:
        return False, str(e)[:160]


def card_from_topic(topic: str, slot: dict, test: bool) -> dict:
    label = CATS.get(topic, (topic, topic))[0]
    variants, verify, sources, gen = {}, {}, [], ""
    if not test:
        ok, err = run_pipeline(topic, TMP_OUT)
        if not ok:
            return {"dept": "research", "title": f"⏰ [{slot['t']}] {label} — 조사 실패",
                    "subtitle": "루틴 실행", "body": f"자동 조사가 실패했습니다: {err}\n\n다음 회차에 다시 시도합니다.",
                    "badge": "실패", "badgeTone": "bad", "status": "대기", "score": None}
        d = read_json(TMP_OUT, {}) or {}
        content = d.get("content") or {}
        variants = content.get("variants") or {}
        verify = d.get("verify") or {}
        sources = content.get("sources") or []
        gen = content.get("generatedBy") or ""
    else:
        d = read_json(LATEST, {}) or {}
        content = d.get("content") or {}
        variants = content.get("variants") or {}
        verify = d.get("verify") or {}
        sources = content.get("sources") or []
        gen = (content.get("generatedBy") or "") + " · 테스트"
    blog = variants.get("blog") or {}
    title = blog.get("title") or f"{label} 초안"
    body = blog.get("body") or ""
    if not body:
        body = f"## {label} 루틴 초안\n\n이번 회차 초안 본문이 비어 있습니다 — 원자료를 확인해 주세요."
    return {
        "dept": "content",
        "title": f"⏰ [{slot['t']}] {title}",
        "subtitle": f"루틴 · {label} · {gen or '자동'} · 검수 {verify.get('badge', '대기')}",
        "body": body,
        "badge": gen or "루틴", "badgeTone": "info",
        "verify": verify, "sources": sources,
        "score": None, "stage": "media", "jobSent": False,
        "raw": {"title": title, "body": body, "keyword": label},
        "tplKey": "econ" if topic in ("economy", "policy") else ("book" if "books" in topic else "life"),
        "routine": {"t": slot["t"], "cat": topic, "note": slot.get("note", "")},
    }


REVU_CH_RE = re.compile(r"(블로그|인스타그램|인스타|클립|유튜브|틱톡|릴스)")


def revu_channel(r: dict) -> str:
    m = REVU_CH_RE.search(str(r.get("media") or r.get("note") or ""))
    if not m:
        return ""
    return "인스타" if m.group(1).startswith("인스타") else m.group(1)


def revu_title_key(t) -> str:
    t = str(t or "").lower()
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", t)
    return re.sub(r"[^0-9a-z가-힣]+", "", t)


def revu_dedupe(rows: list) -> list:
    """같은 상품을 모집 채널만 바꿔(블로그·인스타그램·클립) 따로 등록한 건을 한 건으로 묶는다.
    대표는 주로 쓰는 '블로그' 채널(없으면 마감이 빠른 쪽)."""
    order, groups = [], {}
    for r in rows:
        k = (str(r.get("platform") or r.get("platformName") or ""), revu_title_key(r.get("title")))
        if k not in groups:
            groups[k] = {"items": [], "channels": []}
            order.append(k)
        groups[k]["items"].append(r)
        ch = revu_channel(r)
        if ch and ch not in groups[k]["channels"]:
            groups[k]["channels"].append(ch)
    out = []
    for k in order:
        g = groups[k]
        rep = next((x for x in g["items"] if revu_channel(x) == "블로그"), None)
        if rep is None:
            rep = sorted(g["items"], key=lambda x: str(x.get("deadline") or "9999"))[0]
        rep = dict(rep)
        rep["_channels"] = sorted(g["channels"], key=lambda c: 0 if c == "블로그" else 1)
        out.append(rep)
    return out


def card_revu(slot: dict) -> dict:
    data = read_json(DATA / "revu-campaigns.json", {}) or {}
    rows = data.get("campaigns") or []
    today = now_kst().strftime("%Y-%m-%d")
    open_rows = [r for r in rows if str(r.get("deadline") or "") >= today]
    open_rows.sort(key=lambda r: str(r.get("deadline") or "9999"))
    items = []
    for r in revu_dedupe(open_rows)[:10]:
        rate = ""
        if r.get("applicants") is not None and r.get("capacity"):
            try:
                rate = f"{(int(r['applicants']) / int(r['capacity'])):.1f}:1"
            except Exception:
                rate = ""
        meta = [r.get("platformName") or r.get("platform") or "",
                (" · ".join(r.get("_channels") or [])), r.get("type") or "",
                f"마감 {r.get('deadline')}", (f"경쟁 {rate}" if rate else ""), r.get("offer") or ""]
        items.append({"title": r.get("title") or "", "url": r.get("url") or "",
                      "meta": [m for m in meta if m]})
    body = (f"**마감이 가까운 체험단 {len(items)}건입니다.**\n\n"
            "- 원문 링크에서 미션·자부담·지역을 다시 확인하세요.\n"
            "- [🤝 영업부]에서 지원 한마디를 만들 수 있습니다.")
    return {"dept": "sales", "title": f"⏰ [{slot['t']}] 체험단 마감 임박 {len(items)}건",
            "subtitle": f"루틴 · 체험단 · {today}", "body": body, "badge": "실측", "badgeTone": "ok",
            "items": items, "status": "대기", "routine": {"t": slot["t"], "cat": "revu"}}


def card_deals(slot: dict) -> dict:
    d = read_json(DATA / "latest_scanned_deals.json", {}) or {}
    rows = (d.get("travelDeals") or [])[:6] + (d.get("kidsDeals") or [])[:6]
    items = []
    for r in rows:
        items.append({"title": r.get("title") or "", "url": r.get("link") or r.get("url") or "",
                      "meta": [r.get("deal_price") or r.get("price") or "", r.get("discount") or "",
                               r.get("region") or r.get("location") or "", r.get("source") or ""]})
    body = (f"**오늘의 여행·키즈 특가 {len(items)}건입니다.** ({d.get('scanned_at', '')} 스캔)\n\n"
            "- 가격은 스캔 시점 값입니다 — 결제 전에 다시 확인하세요.")
    return {"dept": "research", "title": f"⏰ [{slot['t']}] 오늘의 특가 {len(items)}건",
            "subtitle": "루틴 · 특가", "body": body, "badge": "실측", "badgeTone": "ok",
            "items": items, "status": "대기", "routine": {"t": slot["t"], "cat": "deals"}}


def shop_keyword(note) -> str:
    """메모 칸은 자유 입력 — '쇼핑 커넥트' 같은 라벨은 키워드로 쓰지 않는다."""
    n = str(note or "").strip()
    if not n:
        return ""
    if any(w in n for w in ("쇼핑", "커넥트", "특가", "핫템")):
        return ""
    return n


def kwon(v) -> str:
    """가격 70291 → '70,291원'"""
    try:
        return f"{int(v):,}원"
    except Exception:
        return str(v or "")


def card_shopping(slot: dict) -> dict:
    """🛍️ 쇼핑 커넥트 — 실측 핫템(에누리 가격비교·AliExpress)에서 상품 후보 3~5개를 골라
    스튜디오 v2 의 🏷️ 특가·쇼핑 커넥트 양식(1번 쇼핑 커넥트) 결재함 카드로 만든다."""
    d = read_json(DATA / "hot-items-latest.json", {}) or {}
    raw_items = [x for x in (d.get("items") or []) if isinstance(x, dict)]
    kw = shop_keyword(slot.get("note"))

    def hit(it):
        hay = " ".join([str(it.get("name") or ""), " ".join(str(t) for t in (it.get("tags") or [])),
                        str(it.get("cat") or ""), " ".join(str(p) for p in (it.get("pros") or []))])
        return kw in hay

    fallback = ""
    if kw:
        picked = [x for x in raw_items if hit(x)]
        if not picked:
            # 키워드 실측 후보가 없을 때만 오늘 핫템으로 대신한다(다른 제품을 섮바꿔 놓지 않는다)
            fallback = f"「{kw}」 실측 후보가 아직 없습니다 — 오늘 핫템 상위로 대신합니다."
    else:
        picked = []
    if not picked:
        picked = [x for x in raw_items]
        picked.sort(key=lambda x: (0 if x.get("hot") else 1, str(x.get("no") or "")))
    picked = picked[:5]

    items, table_rows = [], []
    for it in picked:
        cmp_ = (it.get("compare") or {})
        dom = cmp_.get("domestic") or {}
        price = dom.get("price") or it.get("price")
        url = (dom.get("mallUrl") or dom.get("buyUrl") or dom.get("url")
               or ((it.get("links") or {}).get("naver") or ""))
        seller = dom.get("seller") or it.get("store") or dom.get("mallName") or ""
        rating = ("평점 " + str(dom.get("rating"))) if dom.get("rating") else ""
        meta = [m for m in ["핫템", kwon(price) if price else "", seller,
                            dom.get("delivery") or "", rating] if m]
        nm = it.get("name") or ""
        items.append({"title": nm, "url": url, "meta": meta,
                      "img": it.get("img") or "", "imgTitle": nm})
        table_rows.append(f"| {nm} | {kwon(price) if price else '[확인 필요]'} | {seller or '[확인 필요]'} |")

    measured = (d.get("generatedAt") or "")[11:16]
    label = kw if (kw and not fallback) else "오늘의 핫템"
    table = ("\n| 제품 | 가격 | 판매처 |\n| --- | --- | --- |\n" + "\n".join(table_rows)) if table_rows else ""
    body = (f"**{label} 상품 후보 {len(items)}건입니다.**"
            + (f" ({measured} 실측)" if measured else "") +
            "\n\n- 고르기 전 체크: ① 쓰는 자리·설치 공간 ② 소모품·AS ③ 배송비·설치비까지 본 최종가"
            "\n- 가격·판매처·평점은 수집 시점 값입니다 — 결제 전에 판매처에서 다시 확인하세요."
            "\n- 제품마다 핵심 포인트 → 실제 후기 인용 → 가격 → [구매 링크 자리] 순서로 쓰면 🏷️ 특가·쇼핑 커넥트 양식이 됩니다."
            "\n- 안 써본 제품을 써본 것처럼 쓰지 않습니다 — 후기는 판매처·블로그 인용만."
            + table +
            (("\n\n> " + fallback) if fallback else "") +
            "\n\n> [✍️ 스튜디오 v2로 보내기]를 누르면 쇼핑 커넥트 양식(1번)으로 초안이 이어집니다.")

    sources = ([{"title": "핫템 실측 — 에누리 가격비교 · AliExpress",
                "publisher": "실측(에누리·AliExpress)", "url": ""}] if raw_items else [])
    return {"dept": "research",
            "title": f"⏰ [{slot['t']}] 🛍️ 쇼핑 커넥트 — {label} {len(items)}건",
            "subtitle": f"루틴 · 쇼핑 커넥트" + (f" · 실측 {measured}" if measured else ""),
            "body": body, "badge": "실측", "badgeTone": "ok",
            "items": items, "status": "대기",
            "tplKey": "deal", "bgGroup": "deal", "bgNo": 1,
            "stage": "media", "jobSent": False, "score": None,
            "sources": sources,
            "raw": {"title": f"{label} 쇼핑 커넥트", "body": body, "keyword": kw},
            "routine": {"t": slot["t"], "cat": "shopping", "note": slot.get("note", "")}}


def card_stock(slot: dict) -> dict:
    b = read_json(DATA / "latest-briefing.json", {}) or {}
    idx = b.get("indices") or []
    lines = [f"- {i.get('name')} {i.get('value')} ({i.get('change')})" for i in idx]
    body = (f"**{b.get('title') or '증시 브리핑'}**\n\n" + "\n".join(lines or ["- 지수 자료가 없습니다."]) +
            f"\n\n{b.get('summaryLine') or ''}\n\n> 기준: {b.get('updatedAt') or ''}")
    return {"dept": "economy", "title": f"⏰ [{slot['t']}] {b.get('title') or '증시 브리핑'}",
            "subtitle": f"루틴 · 증시 · {b.get('slotLabel') or ''}", "body": body,
            "badge": "실측", "badgeTone": "ok", "status": "대기",
            "routine": {"t": slot["t"], "cat": "stock"}}


# ══════════════════════ 💎 검색유입 돈되는 키워드 (18:00) ══════════════════════
#  ① 트렌드 조사팀이 4기준(정보성·틈새·수익·팩트/비교)으로 오늘의 키워드를 고른다
#     — 워커(fox-newsroom-search)의 ?cat=moneykw 실측을 그대로 받아 1위를 쓴다(지어내지 않는다).
#  ② 그 키워드로 뉴스·블로그를 모아(실측) ③ 네이버 블로그 '폭스 생활정보' · 필명 [폭스기자]
#     붙여넣기용 완성본(결론 선제시 + 질문형 소제목 + 비교표)을 만들어 결재함에 올린다.
MONEY_API = "https://fox-newsroom-search.hwen21c.workers.dev/?cat=moneykw&field="
MONEY_LABEL_WORDS = ("검색유입", "돈되는", "키워드", "moneykw")

MONEY_PROMPT = """너는 네이버 블로그 '폭스 생활정보'에 쓰는 기자다. 필명은 [폭스기자]다.
주제(검색유입 키워드): {topic}

이 글은 '{topic}'를 검색해 들어온 초보 독자가 조건·가격·신청·비교를 바로 알도록 쓰는 완성본이다.
본문은 아래 마크다운 형식을 그대로 지켜 쓴다(형식이 틀리면 폐기된다):
```
## 결론부터 — (검색어), 핵심은 이렇습니다
(검색한 사람이 궁금한 답을 3~4문장으로. 인사말·서론 금지. 출처 [S1] 표기)

## (질문1: ~인가요?)
(3문단, 문단마다 2~3문장)

## (질문2: ~어떻게 하나요?)
(3문단, 문단마다 2~3문장)

## (질문3: ~얼마인가요?)
(3문단, 문단마다 2~3문장)

| 구분 | A | B |
| --- | --- | --- |
| 조건 | (자료 값) | (자료 값) |
| 비용 | (자료 값) | (자료 값) |

(공식 출처 안내 1~2줄 + 부드러운 권고 1줄) — 폭스기자 [폭스기자]
```
- 소제목은 반드시 `## `로 시작하고 **전부 질문형**('~인가요?', '~어떻게 하나요?', '~얼마인가요?')이어야 한다.
- 비교표는 `|`로 만든 마크다운 표 1개 이상. 자료에 있는 값만 넣고, 없으면 '공식 확인 필요'라고 적는다.

규칙(어기면 폐기):
- 아래 자료에 있는 사실만 쓴다. 모든 사실 주장 뒤에 [S1] 같은 출처 번호를 붙인다.
- 자료에 없는 수치·조건·가격은 쓰지 않는다. 모르면 '확인되지 않음 · 공식 확인 필요'.
- '무조건', '100%', '반드시 오른다' 같은 단정과 매수·매도 권유 금지. 부드러운 권고형.
- 이모지 금지(🦊 포함). 과장·낚시 금지. 초보자 눈높이로 쉬운 말 + 한 줄 풀이.
- 분량 1,400~2,200자(공백 제외 1,100자 이상). 제목은 검색어를 앞에 둔 32자 이내.
- 제목에 수식어를 나열하지 않는다(예: '연말정산 조건 가격 신청 비교 완벽 정리' ✗ → '연말정산 환급, 12월에 챙길 3가지' ○).
- 질문 소제목 3개 이상, 소제목마다 3문단 이상. 표를 빼먹으면 안 된다.
- 서로 다른 출처 번호를 최소 3개 이상 인용한다([S1]·[S2]·[S3] …). 한 출처만 반복 인용하지 않는다.
- 인용은 문장 끝에 [S2]처럼 붙인다. '출처 [S3]' 같은 줄을 따로 만들지 않는다.
- 오타·비문을 남기지 않는다. 조사와 어미를 자연스럽게 쓰고, 같은 표현을 반복하지 않는다.
- 검색어 뒤 조사는 자연스럽게 쓴다(예: '계산는' ✗ → '계산은' ○, '적금를' ✗ → '적금을' ○).

자료:
{sources}

JSON만 출력:
{"title":"","body":"","deck":"","tableNote":""}
"""


def money_urlok(u) -> bool:
    return isinstance(u, str) and u.startswith("http")


def fetch_money_candidates(field: str = "all", timeout: int = 50):
    """워커의 💎 후보 실측을 받는다. 실패하면 (None, 사유)."""
    url = (MONEY_API + urllib.parse.quote(field or "all")
           + "&cb=" + now_kst().strftime("%Y%m%d%H%M"))   # 루틴 1회 실행은 항상 새로 잰다(5분 캐시 우회)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                                                          "AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
                                               "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            j = json.loads(r.read().decode("utf-8"))
    except Exception as e:                                          # noqa: BLE001
        return None, str(e)[:120]
    if not isinstance(j, dict) or not (j.get("items") or []):
        return None, ((j or {}).get("notes") or ["후보 0건"])[0] if isinstance(j, dict) else "응답 형식 오류"
    return j, ""


def money_note_keyword(note):
    n = str(note or "").strip()
    if not n or any(w in n for w in MONEY_LABEL_WORDS):
        return ""
    return n


def money_sources(keyword: str, cand=None):
    """후보가 들고 온 표본 + 직접 수집으로 근거 목록(최대 10건)을 만든다."""
    rows = []
    if cand:
        for x in (cand.get("newsSamples") or [])[:3]:
            if money_urlok(x.get("url")):
                rows.append(dict(title=x.get("title") or "", url=x["url"], publisher=x.get("publisher") or "뉴스",
                                 publishedDate=x.get("publishedDate") or "", kind="news"))
        for x in (cand.get("samples") or [])[:3]:
            if money_urlok(x.get("url")):
                rows.append(dict(title=x.get("title") or "", url=x["url"], publisher="네이버 블로그" + (" · " + x["blogger"] if x.get("blogger") else ""),
                                 publishedDate=x.get("publishedDate") or "", kind="blog"))
    if len(rows) < 4:
        try:
            import newsroom_pipeline as np
            for x in np.collect_news(keyword, 5, window_days=30) or []:
                rows.append(dict(title=x.get("title") or "", url=x.get("url") or "", publisher=x.get("publisher") or "뉴스",
                                 publishedDate=x.get("publishedDate") or "", summary=x.get("summary") or "", kind="news"))
            for x in np.collect_blogs(keyword, 6) or []:
                rows.append(dict(title=x.get("title") or "", url=x.get("url") or "",
                                 publisher="네이버 블로그" + (" · " + x["blogger"] if x.get("blogger") else ""),
                                 publishedDate=x.get("publishedDate") or "", summary=x.get("summary") or "", kind="blog"))
        except Exception as e:                                      # noqa: BLE001
            print(f"  ! 근거 수집 실패: {str(e)[:120]}", file=sys.stderr)
    seen, out = set(), []
    for x in rows:
        if not x["url"] or x["url"] in seen:
            continue
        seen.add(x["url"]); out.append(x)
    return out[:10]


def money_fix_headings(body: str) -> str:
    """모델이 '## ' 없이 질문 줄만 쓴 경우 소제목으로 되살린다(내용은 건드리지 않는다)."""
    out, changed = [], 0
    lines = (body or "").splitlines()
    for i, ln in enumerate(lines):
        t = ln.strip()
        nxt = lines[i + 1].strip() if i + 1 < len(lines) else ""
        if (t.endswith("?") and 6 <= len(t) <= 50
                and not t.startswith(("#", "-", "*", "|", ">", "["))
                and nxt and not nxt.endswith("?")):
            out.append("## " + t)
            changed += 1
            continue
        out.append(ln)
    return "\n".join(out)


def verify_money(title: str, body: str, srcs: list) -> dict:
    """완성본 자체 점검 — 길이·질문형 소제목·비교표·출처·금지어."""
    checks = []

    def add(cid, label, ok, detail):
        checks.append(dict(id=cid, label=label, ok=bool(ok), detail=detail))

    n = len(re.sub(r"\s+", "", body or ""))
    add("M01", "분량(1,400~2,200자 권장)", 900 <= n <= 3000, f"본문 {n}자")
    heads = [ln for ln in (body or "").splitlines() if re.match(r"^\s*#{2,4}\s+", ln)]
    qheads = [h for h in heads if h.strip().endswith("?")]
    add("M02", "질문형 소제목 3개 이상", len(qheads) >= 3, f"질문형 소제목 {len(qheads)}개 / 전체 {len(heads)}개")
    tables = [ln for ln in (body or "").splitlines() if ln.count("|") >= 2]
    add("M03", "비교표 1개 이상", len(tables) >= 2, f"표 줄 {len(tables)}개")
    cites = len(set(re.findall(r"\[S\d+\]", body or "")))
    add("M04", "출처 표기 2종 이상", cites >= 2, f"출처 표기 {cites}종")
    bad = [w for w in ("무조건", "100%", "반드시 오른다", "🦊") if w in (body or "") + (title or "")]
    add("M05", "금지어·🦊 없음", not bad, ("발견: " + ", ".join(bad)) if bad else "없음")
    add("M06", "결론 선제시(인사말로 시작 안 함)", not re.match(r"^\s*(안녕하세요|반갑습니다)", body or ""), "첫 문단 확인")
    add("M07", "필명 [폭스기자] 표기", "[폭스기자]" in (body or "") or "폭스기자" in (body or ""), "본문/끝표기 확인")
    failed = [c for c in checks if not c["ok"]]
    status = "pass" if not failed else "warn"
    return dict(status=status, badge=("✅ 검수 통과" if not failed else f"⚠️ 확인 {len(failed)}항목"),
                checks=checks, failed=[c["id"] for c in failed],
                summary=(f"{len(checks) - len(failed)}/{len(checks)} 통과"), at=now_kst().isoformat(timespec="seconds"))


def card_moneykw(slot: dict) -> dict:
    """18:00 — 오늘의 검색유입 키워드 1개 + 네이버 블로그 붙여넣기용 완성본."""
    note_kw = money_note_keyword(slot.get("note"))
    cand, err = fetch_money_candidates("all")
    items = (cand or {}).get("items") or []
    brief = (cand or {}).get("brief") or {}
    pick = None
    if note_kw:
        pick = next((x for x in items if note_kw in (x.get("keyword") or "")), None)
        if pick is None:
            pick = dict(keyword=note_kw, score=None, competition="메모 지정", why="루틴 메모에 적은 키워드로 진행했습니다.",
                        blog={}, newsCount=0, samples=[], newsSamples=[])
    if pick is None and items:
        pick = items[0]
    if pick is None:
        return dict(dept="research", title=f"⏰ [{slot['t']}] 💎 검색유입 키워드 — 후보 없음",
                    subtitle="루틴 · 검색유입 키워드 · 실측 실패", badge="실패", badgeTone="bad", status="대기",
                    body=("**오늘의 검색유입 키워드 후보를 받지 못했습니다 — 결재 카드를 지어내지 않았습니다.**\n\n"
                          f"- 원인: {err or '후보 0건'}\n- 다음 회차에 다시 시도합니다."),
                    items=[], routine=dict(t=slot["t"], cat="moneykw", note=slot.get("note", "")))

    kw = str(pick.get("keyword") or "").strip()
    srcs = money_sources(kw, pick)
    b = pick.get("blog") or {}

    deck = (f"검색유입 키워드 **「{kw}」** — 점수 {pick.get('score')}점 · 경쟁 {pick.get('competition')}"
            if pick.get("score") is not None else f"검색유입 키워드 **「{kw}」** ({pick.get('competition')})")
    if b.get("total") is not None:
        deck += f" · 블로그 전체 결과 {int(b['total']):,}건 · 최신 100건 중 7일 새 글 {b.get('n7', 0)}건"
    if pick.get("newsCount") is not None:
        deck += f" · 뉴스 {pick.get('newsCount')}건"

    if not srcs:
        body = (f"**{deck}**\n\n근거 자료를 모으지 못해 초안을 만들지 않았습니다 — 다음 회차에 다시 시도합니다.\n"
                f"- 워커 후보: {'있음' if items else '없음'} · 원인: {err or '자료 0건'}")
        return dict(dept="content", title=f"⏰ [{slot['t']}] 💎 {kw} — 자료 없음",
                    subtitle="루틴 · 검색유입 키워드 · 대기", body=body, badge="실패", badgeTone="bad",
                    status="대기", verify=verify_money("", body, []),
                    items=[], routine=dict(t=slot["t"], cat="moneykw", note=slot.get("note", "")))

    import newsroom_pipeline as np
    src_block = "\n".join(
        f'[S{i}] {x["title"]} / {x["publisher"]} / {x["publishedDate"]} / {x["url"]}'
        + (f'\n     요약: {x["summary"][:220]}' if x.get("summary") else "")
        for i, x in enumerate(srcs, 1))
    got = np.gemini_json(MONEY_PROMPT.replace("{topic}", kw).replace("{sources}", src_block), timeout=120)
    gen = "gemini"
    if not got or not str(got.get("body") or "").strip():
        gen = "규칙엔진"
        tl = pick.get("title") or kw
        lines = "\n".join(f"- {x['title']} — {x['publisher']} · {x['publishedDate'] or '날짜 미상'} [S{i+1}]"
                          for i, x in enumerate(srcs[:6]))
        got = dict(title=f"{kw} 조건·방법 정리", deck=deck,
                   body=(f"## 결론부터 — {kw}, 오늘 확인할 것은 하나입니다\n"
                         f"{kw}는 공식 조건과 신청 기한을 먼저 확인하는 것이 핵심입니다. 자료 {len(srcs)}건을 모았습니다. [S1]\n\n"
                         f"## {kw}는 무엇인가요?\n" + lines + "\n\n"
                         f"## 조건과 금액은 어떻게 되나요?\n원문에 적힌 값만 옮겼고, 원문에 없는 값은 '공식 확인 필요'입니다. [S1]\n\n"
                         f"| 구분 | 확인한 내용 | 출처 |\n| --- | --- | --- |\n"
                         f"| 자료 | {len(srcs)}건 수집 | 수집 결과 |\n| 조건·금액 | 원문 확인 필요 | [S1] |\n"
                         f"| 신청 기한 | 원문 확인 필요 | [S2] |\n\n"
                         f"## 어디서 확인하나요?\n위 출처의 공식 안내를 먼저 확인하세요. — 폭스기자 [폭스기자]"))
    title = str(got.get("title") or f"{kw} 정리")[:80]
    body = money_fix_headings(str(got.get("body") or "").strip())
    verify = verify_money(title, body, srcs)
    full = f"**제목:** {title}\n\n{body}\n\n---\n**검색유입 근거**\n- {deck}\n"
    if brief.get("trendSeeds"):
        full += f"- 📈 급상승 시드({brief.get('trendVia') or '구글 트렌드'}): {' · '.join(brief['trendSeeds'])}\n"
    full += "- 위 본문까지가 네이버 블로그 '폭스 생활정보'에 붙여넣을 완성본입니다([폭스기자])."
    return dict(
        dept="content", title=f"⏰ [{slot['t']}] 💎 {kw}", subtitle=f"루틴 · 검색유입 키워드 · {gen} · 검수 {verify.get('badge')}",
        body=full, badge=gen, badgeTone="info", verify=verify,
        sources=[dict(id=f"S{i}", title=x["title"], publisher=x["publisher"], publishedDate=x["publishedDate"], url=x["url"])
                 for i, x in enumerate(srcs, 1)],
        items=[dict(title=x["title"], url=x["url"],
                    meta=[("🟢 블로그" if x["kind"] == "blog" else "📰 뉴스"), x["publisher"], x["publishedDate"]])
               for x in srcs[:8]],
        score=None, stage="media", jobSent=False, status="대기",
        tplKey="life", raw=dict(title=title, body=body, keyword=kw),
        routine=dict(t=slot["t"], cat="moneykw", note=slot.get("note", "")),
        money=dict(keyword=kw, score=pick.get("score"), competition=pick.get("competition"),
                   blog=b, newsCount=pick.get("newsCount"), brief={k: brief.get(k) for k in ("scanned", "trendSeeds", "trendVia")}),
    )


def build_card(slot: dict, test: bool) -> dict:
    cat = slot["cat"]
    if cat == "revu":
        return card_revu(slot)
    if cat == "deals":
        return card_deals(slot)
    if cat == "shopping":
        return card_shopping(slot)
    if cat == "moneykw":
        return card_moneykw(slot)
    if cat == "stock":
        return card_stock(slot)
    return card_from_topic(cat, slot, test)


def append_pending(card: dict, path=None) -> str:
    path = Path(path) if path else PENDING
    doc = read_json(path, {}) or {}
    items = doc.get("items") or []
    stamp = now_kst().strftime("%Y%m%d-%H%M")
    cid = f"rt-{stamp}-{card['routine']['cat']}"
    card = dict(card)
    card["id"] = cid
    card["at"] = now_kst().isoformat(timespec="seconds")
    items = [x for x in items if x.get("id") != cid]
    items.append(card)
    items = items[-60:]
    write_json(path, {"v": 1, "generatedAt": now_kst().isoformat(timespec="seconds"), "items": items})
    return cid


def merge_latest(slots, ran) -> None:
    doc = read_json(LATEST, {}) or {}
    doc["routine"] = {
        "slots": slots,
        "lastRunAt": now_kst().isoformat(timespec="seconds"),
        "lastRuns": ran[-12:],
        "note": "뉴스룸 ⏰ 루틴 시간표(Supabase newsroom_routine_0623) → newsroom_routine.py 실행 기록",
    }
    write_json(LATEST, doc)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--due", action="store_true", help="지금 시간대(±window) 칸만")
    ap.add_argument("--slot", default="", help="HH:MM | all")
    ap.add_argument("--window", type=int, default=10, help="due 판정 범위(분, 기본 10)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--test", action="store_true", help="수집 없이 카드 생성만")
    ap.add_argument("--write-latest", action="store_true", help="newsroom_latest.json 에 routine 기록도 갱신")
    ap.add_argument("--pending", default="", help="테스트용: 대기 카드 저장 경로 바꾸기")
    args = ap.parse_args(argv)

    slots, why = load_slots()
    now = now_kst()
    print(f"⏰ 루틴 시간표 {len(slots)}칸 ({why}) · 지금 {now.strftime('%H:%M')} KST")
    for s in slots:
        print(f"   {s['t']}  {CATS.get(s['cat'], (s['cat'],))[0]}  {s.get('note', '')}")

    if args.slot == "all":
        target = slots
    elif args.slot:
        target = [s for s in slots if s["t"] == args.slot] or [{"t": args.slot, "cat": "books", "note": "강제 실행"}]
    elif args.due:
        target = due_slots(slots, now, max(1, args.window))
    else:
        print("실행할 칸이 없습니다 — --due | --slot HH:MM | --slot all 중 하나를 쓰세요.")
        return 0

    if not target:
        print("지금은 실행할 칸이 없습니다(정상).")
        return 0

    ran = []
    for s in target:
        cat = s["cat"]
        print(f"▶ {s['t']} {CATS.get(cat, (cat,))[0]} — 조사→초안→검수→결재함 대기")
        if args.dry_run:
            continue
        card = build_card(s, args.test)
        cid = append_pending(card, (args.pending or None))
        ran.append({"t": s["t"], "cat": cat, "id": cid, "at": now_kst().isoformat(timespec="seconds"),
                    "title": card.get("title", "")})
        print(f"   ✅ {cid} → {args.pending or str(PENDING)}")

    if args.dry_run:
        print("(dry-run) 파일은 쓰지 않았습니다.")
        return 0
    if args.write_latest:
        merge_latest(slots, ran)
        print("   · newsroom_latest.json routine 기록 갱신")
    return 0


if __name__ == "__main__":
    sys.exit(main())
