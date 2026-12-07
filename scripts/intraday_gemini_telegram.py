#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
🦊 폭스시그널 · 정시 브리핑 (Gemini) → 텔레그램 자동 발송
================================================================
평일 09:30 · 10:00 · 11:00 · 12:20 · 13:00 · 14:00 · 16:05 · 17:30 · 19:00 · 19:30 KST 에
GitHub Actions 가 실행한다. 피클 크레딧을 쓰지 않고, Gemini API + 공개 실측 데이터만으로
정규 브리핑의 70~80% 분량을 만들어 텔레그램 채널(@fox_signal_stock)로 보낸다.

회차(모드)
  · preopen(08:50) — 장전 시초가. 08:00~08:49 NXT 프리마켓 실측 + 06:00 야간선물 최종
    + 07:05 장전 브리핑이 뽑아 둔 시초가 2트랙 후보(public/data/opening-picks.json)를 읽어
    개장 10분 전 갭·유의사항·개장 대응을 정리한다. 관제탑 타임라인의 08:50(프리마켓) 슬롯에 들어간다.
  · closing_bet(15:00) — 종가베팅. 09:00~14:00 누적 흐름(flow_timeline_today.json)
    + 관제탑 /api/tabs-live closingPicks 2트랙(테마주도·수급주도) + /api/dart-live 악재 공시
    + 단기과열(3~5일)·KRX 플래그 필터로 후보·추격 금지를 가른 뒤, 내일 시초가 관전 포인트를 붙인다.
    관제탑 타임라인의 15:00 슬롯에 들어간다.
  · intraday(09:30·10·11·13·14시) — 장중 5블록 속보. 같은 회차를 관제탑 1·7번
    「시간별 수급 이동」 타임라인 슬롯(flow_timeline_today.json, index.html 내장 FLOW_TIMELINE,
    deploy_repo 미러)에 🤖 Gemini AI 작성 표기와 함께 넣는다.
  · lunch(12:20) — 오전장(09:00~12:00) 실측 결산 + 오후 체크포인트(단정형 금지·이유 1줄)
    + 폭스 증시노트 링크(https://foxsignal-app.pages.dev/fox-note).
  · close(16:05) — 정규장(15:30) 확정 지수·수급(선물은 억원 단위)·상한가·애프터 관전 포인트.
  · after1/2/3(17:30·19:00·19:30) — 애프터마켓 3연타.
    관제탑 /api/tabs-live(애프터마켓·NXT 랭킹·테마·종가베팅) + 네이버 NXT 시간외 실측
    + /api/dart-live(악재 공시) + KRX 시장경보 플래그를 합쳐, 악재 공시(유증·CB·소송 등)를
    걸러낸 뒤 폭스시그널 4대 기준(이슈·차트/300억↑ 대금·수급·시장분위기)으로 1~3순위 후보·
    추격 금지·야간선물 체크포인트를 정리한다. 19:00 은 1차 후보의 시간외 대금·가격 유지 여부를
    실측 차이로 재점검하고, 19:30 은 최종 압축·비중 가이드를 붙인다.
  · 낮·애프터 회차는 관제탑 타임라인(08:50~16:00 정규 슬롯)에 넣지 않고 발송 원장
    (public/data/gemini_telegram_sent.json)에만 남긴다 — 슬롯을 늘리면 1·7번 탭 화면이 깨진다.
  · 모든 회차는 실행할 때 오늘의 flow_timeline_today.json 을 읽어 FACTS 에
    [당일 시간대별 누적 흐름]을 넣는다 — 직전 회차 대비 외인·기관 현물·외인 선물의 Δ와
    주도 테마 이동을 숫자로 비교해 말하게 한다(장중·낮·애프터 모두).
  · 12:20·16:05 는 본문 발송 뒤 Gemini 를 한 번 더 불러 쇼츠 대본(5~7컷·자막/나레이션)과
    인포그래픽 모델(컷 1:1·rotation 약세→강세)을 만들고, validate_shorts_bundle 규칙을
    통과하면 public/data/content_auto_latest.json 의 slots.lunch / slots.close 에 반영한다.
    파일을 쓰고 푸시까지 끝나면 개인 텔레그램(PA_CHAT_ID / TELEGRAM_PRIVATE_CHAT_ID)으로
    "🎬 [12/4 점심] 쇼츠 대본 도착! 바로 만들기: …/shorts-studio-pro.html" 한 통을 보낸다.
    (--dry-run 이면 생성·검증만. 쇼츠가 실패해도 텔레그램 발송은 이미 끝나 있다)
  · 텔레그램 공개 헤더에는 작성 주체 표기를 넣지 않는다(2026-11-26 사용자 요청).
  · Actions 에서는 JSON 만 커밋·push 한다(contents: write 필요).
  · 수동 백필: python3 scripts/intraday_gemini_telegram.py \
        --timeline-from artifacts/intraday.json --timeline-write

양식 (회차별 5블록)
  · 장중   📌 / 📊 핵심 지표 & 매크로 / 💰 투자자별 수급 & 해석 / 🔥 주도 테마 & 대장주 / 🧭 대응 시나리오
  · 장전   📌 / 🌅 프리마켓 & 야간선물 / 🎯 시초가 2트랙 후보 / ⚠️ 갭·유의사항 / 🧭 개장 10분 대응
  · 종가베팅 📌 / 📊 오늘 흐름(09:00~15:00) / 🔥 300억↑ 주도 테마 & 대장주 / 🎯 종가베팅 2트랙 후보
           / 🌙 내일 시초가 관전 포인트
  · 점심   📌 / 📊 오전장 지수 & 매크로 / 💰 오전 수급 & 해석 / 🔥 300억↑ 주도 테마 / 🧭 오후 체크포인트
  · 정규마감 📌 / 📊 정규장 마감 지수(15:30 확정) / 💰 외인·기관 수급(억원) / 🔥 상한가 & 주도 테마
           / 🌙 애프터마켓 관전 포인트
  · 애프터 📌 / 🚫 공시·리스크 필터 / 🎯 애프터 핵심 압축 1~3순위 / ⛔ 추격 금지 / 🌙 야간선물 & 시장 체크포인트

원칙
  · 실측 팩트만 쓴다. 응답에 없는 숫자는 절대 만들지 않는다(검증기가 막는다).
  · 값이 없으면 "미수신"이라고 적는다(0·추정으로 채우지 않는다).
  · Gemini 가 실패하거나 검증을 통과하지 못하면, 같은 5블록 양식을 실측값으로만
    채운 대체(fallback) 본문을 보내고 헤더에 그 사실을 표기한다.

환경변수 (GitHub Secrets)
  GEMINI_API_KEY        Gemini API 키 (필수)
  TELEGRAM_BOT_TOKEN    텔레그램 봇 토큰 (필수, --dry-run 이면 없어도 됨)
  TELEGRAM_CHAT_ID      채널/채팅 id  예) @fox_signal_stock
  PA_CHAT_ID / TELEGRAM_PRIVATE_CHAT_ID
                        개인 텔레그램 chat_id — 쇼츠 대본 도착 알림 전용(숫자 id).
                        없으면 알림만 건너뛰고 본문·대본 반영은 그대로 진행한다.

중복 발송 방지 (기본 동작)
  · --dry-run 도 --force 도 없는 일반 운영 실행이면, 시작하자마자 발송 원장
    (public/data/gemini_telegram_sent.json)과 (장중 회차는) flow_timeline_today.json 을 읽어
    오늘 그 회차가 이미 기록됐는지 본다. 이미 있으면 생성·발송·기록을 모두 건너뛰고
    exit 0 으로 끝낸다(로그: [SKIP] today {slot} already done).
  · 이유: cron-job.org 가 정시에 부른 뒤 GitHub 자체 cron 이 몇 분 늦게 따라붙으면
    같은 회차가 두 번 발송됐다(2026-11-27).
  · 수동 재발송이 필요하면 --force 를 붙인다(가드 통과). --dry-run 도 가드를 지나
    실제로 생성·검증을 해 본다.

API 순간 지연 가드 (2026-12-02)
  · 지수(코스피·코스닥)·외인 수급이 한 번 비었다고 '미수신' 본문을 내보내지 않는다.
    15초 간격 최대 2회 재시도하고, 그래도 비면 발송 보류·exit 1 → 🛡️ 안전망이 보충 실행한다.
    (--dry-run·--force 는 테스트할 수 있게 그대로 진행)
  · 08:50 장전은 외인 수급이 '집계 전'인 것이 정상이라 지수만 필수로 본다.

사용 예
  python3 scripts/intraday_gemini_telegram.py --dry-run
  python3 scripts/intraday_gemini_telegram.py --dry-run --slot 08:50 --force
  python3 scripts/intraday_gemini_telegram.py --dry-run --slot 15:00 --force
  python3 scripts/intraday_gemini_telegram.py --dry-run --slot 12:20 --mode lunch --force
  python3 scripts/intraday_gemini_telegram.py --dry-run --slot 19:30 --mode after3 --force
  python3 scripts/intraday_gemini_telegram.py --print-facts --mode after1 --force --slot 17:30
  python3 scripts/intraday_gemini_telegram.py --skip-if-done --dry-run   # 예약 중복 방지

데이터 소스
  · https://fox-api.hwen21c.workers.dev/api/tabs-live
      주도 테마·구성종목·300억↑ 대장주·선물(KIS·베이시스)·뉴스·상한가·수급 참고
      (애프터마켓.byValue · nxtLeaders.byPct/byValue · strategyLive 감시군 · closingPicks 단기과열)
      ※ 캐시 응답을 쓴다(?fresh=1 없음) — Vercel Fluid CPU 보호(2026-12-02)
  · public/data/opening-picks.json (08:50)
      07:05 장전 루틴이 갱신한 시초가 2트랙(📰 재료·수급 / 🔥 주도주) — 오늘 날짜가 아니면 경고를 적는다
  · https://fox-api.hwen21c.workers.dev/api/dart-live
      악재·주목 공시 스캔(?days=3) 및 종목별 공시 확인(?code=6자리) — 키는 Vercel 서버에만 있다
  · https://polling.finance.naver.com/api/realtime/domestic/stock/{codes}
      종목 시세·정규장/통합/시간외(NXT) 대금·시간외 체결가(애프터 핵심 압축 후보 판단)
  · public/data/krx-warn-latest.json (있으면)
      투자주의·경고·관리종목·거래정지 플래그 — 후보에서 제외
  · https://polling.finance.naver.com/api/realtime?query=SERVICE_INDEX:KOSPI,KOSDAQ
      코스피·코스닥 지수/등락/시고저/거래대금
  · https://fox-api.hwen21c.workers.dev/api/live-briefing
      (네이버 폴링이 막힌 경우 지수 대체용)
  · https://m.stock.naver.com/api/index/{KOSPI,KOSDAQ}/integration
      전일 종가 · 상승/하락 종목수 · 프로그램 매매
  · https://m.stock.naver.com/api/index/{KOSPI,KOSDAQ,FUT}/trend
      외국인·기관·개인 순매수(현물 억원 / 선물도 금액 억원)
  · https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=100
      업종(테마) 등락률 전수 → 받는 쪽 / 빠지는 쪽
  · https://m.stock.naver.com/api/stocks/theme/{no}
      약한 테마의 대표 종목(거래대금)
  · https://m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW
      원/달러 환율
  · public/data/supply-latest.json (있으면)
      외인·기관 순매수/순매도 상위 종목(확정 기준일) — 수급 해석 근거
  · public/data/flow_timeline_today.json (오늘 것 — 없거나 날짜가 다르면 배포본
      https://fox-api.hwen21c.workers.dev/data/flow_timeline_today.json)
      오늘 각 회차가 기록한 누적 지수·외인/기관 현물·외인 선물·주도 테마 -
      FACTS 의 [당일 시간대별 누적 흐름] 근거(직전 회차 대비 Δ·테마 이동 포함)
  · scripts/analysis_context.py (심화 분석 헬퍼 · 무료·키 불필요)
      종목 최신 뉴스(네이버) · 당일 DART 공시 · 3~5거래일 연속 수급(네이버 일별 확정)
      · 전일 테마 연속성/자금 잔류 · scenario_retro_notes.json(오답 노트) · 미장(Yahoo) → 국내 연결
  · public/data/daily_levels.json (있으면)
      {"date":"2026-11-26","kospi":{"s1":4672.55,"s2":4586.8,"r1":4708.54,"r2":4809,"close":4697.51}}
      없으면 전일 종가를 기준선으로 쓴다.

Gemini 모델 (2026-11-27 재정렬)
  기본 체인 gemini-3.1-flash-lite → 3.5-flash → 3.8-flash → 3.1-flash-lite-preview.
  2026-11 기준 2.5 계열은 신규 사용자에게 닫혀 있고(404), 3.8/3.5 는 429·503 과
  50초 타임아웃이 잦아 실제로는 flash-lite 가 먼저 성공하는 날이 많다.
  그래서 응답이 가장 안정적인 flash-lite 를 앞에 두고, 큰 모델은 뒤 폴백으로만 쓴다.
  호출 타임아웃은 1회 30초(lite) / 35초(그 외) — 예전엔 50~55초여서 세 모델이
  연달아 타임아웃되면 발송까지 3분이 걸렸다(2026-11-27 10:00 실행 2분47초).
  모두 실패하면 실측 대체 본문으로 보낸다.
"""

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:  # 심화 분석 헬퍼 — 없어도 브리핑은 그대로 돌아간다
    import analysis_context as analysis_ctx
except Exception as _e:  # noqa: BLE001
    analysis_ctx = None
    print(f"⚠️ analysis_context 로드 실패 — 심화 분석 생략 ({_e})", flush=True)

KST = timezone(timedelta(hours=9))
WEEKDAY_KO = ["월", "화", "수", "목", "금", "토", "일"]

TABS_LIVE_URL = os.environ.get(
    "TABS_LIVE_URL", "https://fox-api.hwen21c.workers.dev/api/tabs-live"
)
NAVER_POLL_URL = "https://polling.finance.naver.com/api/realtime?query="
NAVER_MOBILE = "https://m.stock.naver.com/api/index/"
NAVER_THEME_LIST = "https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=100"
NAVER_THEME_ONE = "https://m.stock.naver.com/api/stocks/theme/"
NAVER_FX_URL = (
    "https://m.stock.naver.com/front-api/marketIndex/prices"
    "?category=exchange&reutersCode=FX_USDKRW"
)
LIVE_BRIEFING_URL = os.environ.get(
    "LIVE_BRIEFING_URL", "https://fox-api.hwen21c.workers.dev/api/live-briefing"
)

CHECKER_URL = "https://hwen21c-tech.github.io/foxsignal-checker/"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

BIG_VALUE_WON = 30_000_000_000  # 300억 — 사용자 확정 기준

# 모델 체인 — 빠르고 안정적인 flash-lite 를 먼저, 큰 모델은 뒤 폴백으로.
#   (2026-11-27: 3.8-flash 타임아웃 → 3.5-flash 타임아웃·검증실패 → lite 통과에 2분47초 걸린 실행을 보고 재정렬)
DEFAULT_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.8-flash",
    "gemini-3.1-flash-lite-preview",
]

# 1회 호출 타임아웃 — 이 시간을 넘긴 모델은 버리고 다음 모델로 간다(총 소요 상한은 GEMINI_WALL_BUDGET).
GEMINI_TIMEOUT_DEFAULT = 30
GEMINI_WALL_BUDGET = 180  # 초 — Gemini 생성에 쓸 수 있는 전체 시간(모델 폴백+재작성 1회 포함)
RETRYABLE = {429, 500, 502, 503, 504}

# 텔레그램 한 통 4,096자 · 목표 2,000~3,200자
TG_LIMIT = 4096
BODY_MIN = 1900      # 검증 통과 하한(목표 2,000~3,200자의 5% 여유 — 이보다 짧으면 재작성)
BODY_TARGET_MIN = 2000
BODY_TARGET_MAX = 3200
BODY_MAX = 3900      # 이 위는 잘라서 보내야 하므로 실패로 본다

# 5블록 정식 헤더 — 모델이 흔들려도 이 문구로 고정한다
BLOCK_HEADERS = [
    ("📌", "📌 한줄 요약"),
    ("📊", "📊 핵심 지표 & 매크로"),
    ("💰", "💰 투자자별 수급 & 흐름 해석"),
    ("🔥", "🔥 장중 주도 테마 & 대장주 (300억↑ 실측)"),
    ("🧭", "🧭 대응 시나리오"),
]
REQ_SECTIONS = [h for _, h in BLOCK_HEADERS]

# --------------------------------------------------------------------------- #
# 🕛🕓🌙 낮·애프터 회차 (2026-12-02 사용자 확정 — 피클 티켓 절감)
#
#   피클이 직접 쓰던 낮 시간대(12:20 점심 · 16:05 정규마감)와 애프터마켓
#   3연타(17:30 · 19:00 · 19:30)를 이 스크립트(GitHub Actions + Gemini)가 맡는다.
#   기존 장중 회차(09:30·10:00·11:00·13:00·14:00)의 본문·검증·타임라인 동작은 그대로 둔다.
#
#   회차별 성격
#     lunch  12:20  오전장(09:00~12:00) 실측 결산 + 오후 체크포인트 (+ 폭스 증시노트 링크)
#     close  16:05  정규장(15:30) 확정 지수·수급·상한가·애프터 관전 포인트
#     after1 17:30  애프터 대금·등락 + DART 악재 공시 필터 → 폭스시그널 4대 기준 1~3순위 후보
#     after2 19:00  1차 후보의 시간외 대금·가격 유지 여부 재점검
#     after3 19:30  실제 매수 검토용 최종 압축 + 비중 가이드
# --------------------------------------------------------------------------- #
FOX_NOTE_URL = "https://foxsignal-app.pages.dev/fox-note"
DART_LIVE_URL = os.environ.get(
    "DART_LIVE_URL", "https://fox-api.hwen21c.workers.dev/api/dart-live"
)
NAVER_ITEM_POLL = "https://polling.finance.naver.com/api/realtime/domestic/stock/"
SENT_LEDGER_REL = os.path.join("public", "data", "gemini_telegram_sent.json")
# KRX 시장경보 플래그(투자주의·경고·관리종목·거래정지) — 종목마스터 스캔 결과
KRX_WARN_PATH = os.path.join("public", "data", "krx-warn-latest.json")

# 당일 시간대별 누적 흐름 — 관제탑 1·7번 탭이 쓰는 같은 JSON(각 회차 발송 때 기록된 누적 실측)
#   로컬(체크아웃) → 이 저장소의 배포본(Vercel) 순서로 읽고, 오늘 날짜가 아니면 쓰지 않는다.
FLOW_TIMELINE_REL = os.path.join("public", "data", "flow_timeline_today.json")
FLOW_TIMELINE_URL = os.environ.get(
    "FLOW_TIMELINE_URL", "https://fox-api.hwen21c.workers.dev/data/flow_timeline_today.json"
)

# 🎬 낮 쇼츠 대본 자동 반영 대상 — 12:20 점심 · 16:05 정규마감
CONTENT_AUTO_REL = os.path.join("public", "data", "content_auto_latest.json")
SHORTS_MODES = ("lunch", "close")
# 쇼츠 스튜디오(만들기 화면) — 대본이 도착하면 개인 텔레그램 알림에 이 링크를 붙인다.
SHORTS_STUDIO_URL = "https://hwen21c-tech.github.io/shorts-studio-pro/"
# 개인 텔레그램 chat_id 를 넘겨받는 환경변수 이름 — personal_alerts.py 와 같은 값을 쓴다.
PRIVATE_CHAT_ENVS = ("PA_CHAT_ID", "TELEGRAM_PRIVATE_CHAT_ID", "TELEGRAM_HOME_CHAT_ID")

# 회차 이름 → 모드. 새 회차는 여기만 늘리면 된다.
SLOT_MODES = {
    "08:50": "preopen",
    "12:20": "lunch",
    "15:00": "closing_bet",
    "16:05": "close",
    "17:30": "after1",
    "19:00": "after2",
    "19:30": "after3",
}
AFTER_MODES = ("after1", "after2", "after3")
# 종가베팅·장전 시초가는 '장중 속보'와 양식이 다르다 — 검증·타임라인 분기에서 함께 본다.
CLOSING_MODE = "closing_bet"
PREOPEN_MODE = "preopen"
MODE_LABEL = {
    "intraday": "장중",
    "preopen": "장전 시초가",
    "lunch": "점심",
    "closing_bet": "종가베팅",
    "close": "정규장 마감",
    "after1": "애프터 1차",
    "after2": "애프터 2차",
    "after3": "애프터 3차",
}
# 그 모드로 실행해도 되는 시각대(분). 예약이 몇 분 늦게 깨어나도 같은 회차로 본다.
MODE_WINDOW = {
    "intraday": (8 * 60 + 50, 15 * 60 + 40),
    "preopen": (8 * 60 + 30, 9 * 60 + 20),
    "lunch": (11 * 60 + 50, 13 * 60 + 5),
    "closing_bet": (14 * 60 + 40, 15 * 60 + 20),
    "close": (15 * 60 + 25, 16 * 60 + 45),
    "after1": (16 * 60 + 50, 18 * 60 + 20),
    "after2": (18 * 60 + 20, 19 * 60 + 20),
    "after3": (19 * 60 + 5, 20 * 60 + 25),
}

BLOCK_HEADERS_LUNCH = [
    ("📌", "📌 한줄 요약"),
    ("📊", "📊 오전장 지수 & 매크로"),
    ("💰", "💰 오전 수급 & 해석"),
    ("🔥", "🔥 300억↑ 주도 테마 & 대장주"),
    ("🧭", "🧭 오후 체크포인트"),
]
BLOCK_HEADERS_CLOSE = [
    ("📌", "📌 한줄 요약"),
    ("📊", "📊 정규장 마감 지수 (15:30 확정)"),
    ("💰", "💰 외인·기관 수급 (현물·선물 억원)"),
    ("🔥", "🔥 상한가 & 주도 테마"),
    ("🌙", "🌙 애프터마켓 관전 포인트"),
]
BLOCK_HEADERS_AFTER = [
    ("📌", "📌 한줄 요약"),
    ("🚫", "🚫 공시·리스크 필터"),
    ("🎯", "🎯 애프터 핵심 압축 1~3순위"),
    ("⛔", "⛔ 추격 금지"),
    ("🌙", "🌙 야간선물 & 시장 체크포인트"),
]
# 08:50 장전 — 개장 10분 전, 프리마켓 실측 + 시초가 2트랙 후보 + 갭·유의사항
BLOCK_HEADERS_PREOPEN = [
    ("📌", "📌 한줄 요약"),
    ("🌅", "🌅 프리마켓 & 야간선물"),
    ("🎯", "🎯 시초가 2트랙 후보"),
    ("⚠️", "⚠️ 갭·유의사항"),
    ("🧭", "🧭 개장 10분 대응"),
]
# 15:00 종가베팅 — 오늘 누적 흐름 + 종가베팅 2트랙 후보 + 내일 시초가 관전
BLOCK_HEADERS_CLOSING_BET = [
    ("📌", "📌 한줄 요약"),
    ("📊", "📊 오늘 흐름 (09:00~15:00)"),
    ("🔥", "🔥 300억↑ 주도 테마 & 대장주"),
    ("🎯", "🎯 종가베팅 2트랙 후보"),
    ("🌙", "🌙 내일 시초가 관전 포인트"),
]


def headers_for_mode(mode):
    if mode == "lunch":
        return BLOCK_HEADERS_LUNCH
    if mode == "close":
        return BLOCK_HEADERS_CLOSE
    if mode in AFTER_MODES:
        return BLOCK_HEADERS_AFTER
    if mode == PREOPEN_MODE:
        return BLOCK_HEADERS_PREOPEN
    if mode == CLOSING_MODE:
        return BLOCK_HEADERS_CLOSING_BET
    return BLOCK_HEADERS


def char_range_for_mode(mode):
    """(하한, 상한) — 텔레그램 4,096자 안에서 회차별 분량."""
    if mode == "lunch":
        return 1400, 3000
    if mode == "close":
        return 1500, 3200
    if mode in AFTER_MODES:
        return 1300, 3000
    if mode == PREOPEN_MODE:
        return 1200, 2800
    if mode == CLOSING_MODE:
        return 1400, 3100
    return BODY_MIN, BODY_MAX


# --------------------------------------------------------------------------- #
# 유틸
# --------------------------------------------------------------------------- #
def log(msg):
    print(msg, flush=True)


def http_json(url, timeout=20, retries=2, headers=None, backoff=2.0):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        h.update(headers)
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=h)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read().decode("utf-8", "replace")
            return json.loads(raw)
        except Exception as e:  # noqa: BLE001 — 네트워크/파싱 모두 재시도 대상
            last = e
            if attempt < retries:
                time.sleep(backoff * (attempt + 1))
    raise RuntimeError(f"GET {url[:90]} 실패: {last}")


def fnum(s):
    if s is None:
        return None
    t = str(s).replace(",", "").replace(" ", "").strip()
    t = t.replace("+", "")
    if not t or t in ("-", "."):
        return None
    try:
        v = float(t)
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def sgn(v, dp=0, unit=""):
    if v is None:
        return "미수신"
    sign = "+" if v > 0 else ("-" if v < 0 else "")
    body = f"{abs(v):,.{dp}f}"
    return f"{sign}{body}{unit}"


def pct_text(v):
    if v is None:
        return "미수신"
    sign = "+" if v > 0 else ("" if v == 0 else "-")
    return f"{sign}{abs(v):.2f}%"


def eok_text(v):
    """억원 값 → '1,234억' / '1조 2,345억'"""
    if v is None:
        return "미수신"
    v = round(v)
    if abs(v) >= 10000:
        jo = int(abs(v) // 10000)
        rest = abs(v) % 10000
        sign = "-" if v < 0 else ""
        if rest == 0:
            return f"{sign}{jo}조"
        return f"{sign}{jo}조 {rest:,}억"
    return f"{v:,}억"


def money_text_eok(v_eok):
    if v_eok is None:
        return "미수신"
    if abs(v_eok) >= 10000:
        return eok_text(v_eok)
    if abs(v_eok - round(v_eok)) < 0.05:
        return f"{round(v_eok):,}억"
    return f"{v_eok:,.1f}억"


def won_to_eok(won):
    if won is None:
        return None
    return won / 1e8


def md_date(biz):
    """'20261125' → '11/25' (그 외 형식은 그대로)"""
    s = str(biz or "")
    if len(s) == 8 and s.isdigit():
        return f"{int(s[4:6])}/{int(s[6:8])}"
    return s


# --------------------------------------------------------------------------- #
# 수집
# --------------------------------------------------------------------------- #
def kst_now():
    return datetime.now(KST)


def fetch_tabs_live():
    try:
        return http_json(TABS_LIVE_URL, timeout=35, retries=1), None
    except Exception as e:  # noqa: BLE001
        return None, str(e)


def fetch_index_live():
    url = NAVER_POLL_URL + urllib.parse.quote("SERVICE_INDEX:KOSPI,KOSDAQ") + f"&_={int(time.time() * 1000)}"
    d = http_json(url, timeout=15, retries=2, headers={"Referer": "https://finance.naver.com/"})
    areas = ((d or {}).get("result") or {}).get("areas") or []
    out = {}
    for area in areas:
        for item in area.get("datas") or []:
            code = item.get("cd")
            if code not in ("KOSPI", "KOSDAQ"):
                continue
            out[code] = {
                "price": round(item.get("nv") / 100, 2) if isinstance(item.get("nv"), (int, float)) else None,
                "change": round(item.get("cv") / 100, 2) if isinstance(item.get("cv"), (int, float)) else None,
                "pct": round(float(item.get("cr")), 2) if item.get("cr") is not None else None,
                "open": round(item["ov"] / 100, 2) if item.get("ov") else None,
                "high": round(item["hv"] / 100, 2) if item.get("hv") else None,
                "low": round(item["lv"] / 100, 2) if item.get("lv") else None,
                "volume": (item.get("aq") or 0) * 1000 or None,
                "value_won": (item.get("aa") or 0) * 1e6 or None,
                "market_status": item.get("ms"),
            }
    return out


def fetch_index_via_api():
    """네이버 폴링이 막힌 경우 — 관제탑 /api/live-briefing 의 지수(같은 네이버 실측값)."""
    d = http_json(LIVE_BRIEFING_URL + "?fresh=1", timeout=25, retries=1)
    out = {}
    for r in d.get("indices") or []:
        key = r.get("key")
        if key not in ("KOSPI", "KOSDAQ"):
            continue
        out[key] = {
            "price": r.get("price"),
            "change": r.get("change"),
            "pct": r.get("changePct"),
            "open": r.get("open"),
            "high": r.get("high"),
            "low": r.get("low"),
            "volume": r.get("volume"),
            "value_won": r.get("value"),
            "market_status": r.get("status"),
        }
    return out


def fetch_index_detail(market):
    """integration — 전일 종가·상승/하락 종목수·프로그램 매매"""
    d = http_json(NAVER_MOBILE + market + "/integration", timeout=15, retries=2,
                  headers={"Referer": "https://m.stock.naver.com/"})
    info = {x.get("code"): x.get("value") for x in (d.get("totalInfos") or [])}
    up = d.get("upDownStockInfo") or {}
    prog = d.get("programTrendInfo") or {}
    deal = d.get("dealTrendInfo") or {}
    return {
        "prev_close": fnum(info.get("lastClosePrice")),
        "open": fnum(info.get("openPrice")),
        "high": fnum(info.get("highPrice")),
        "low": fnum(info.get("lowPrice")),
        "value_text": info.get("accumulatedTradingValue"),
        "breadth": {
            "up": fnum(up.get("riseCount")),
            "down": fnum(up.get("fallCount")),
            "flat": fnum(up.get("steadyCount")),
            "upper": fnum(up.get("upperCount")),
            "lower": fnum(up.get("lowerCount")),
        } if up else None,
        "program": {
            "delta": fnum(prog.get("indexDifferenceReal")),
            "bi": fnum(prog.get("indexBiDifferenceReal")),
            "total": fnum(prog.get("indexTotalReal")),
            "bizdate": prog.get("bizdate"),
        } if prog else None,
        "deal_bizdate": deal.get("bizdate"),
    }


def fetch_trend(market):
    d = http_json(NAVER_MOBILE + market + "/trend", timeout=15, retries=2,
                  headers={"Referer": "https://m.stock.naver.com/"})
    return {
        "foreign": fnum(d.get("foreignValue")),
        "organ": fnum(d.get("institutionalValue")),
        "personal": fnum(d.get("personalValue")),
        "bizdate": d.get("bizdate"),
    }


def fetch_fx():
    """원/달러 — 네이버 마켓인덱스(전일·장중 마지막 체결). 실패하면 None."""
    d = http_json(NAVER_FX_URL, timeout=12, retries=1,
                  headers={"Referer": "https://m.stock.naver.com/"})
    rows = (d or {}).get("result") or []
    if not rows:
        raise RuntimeError("fx 응답이 비었습니다")
    r = rows[0]
    price = fnum(r.get("closePrice"))
    if price is None:
        raise RuntimeError("fx 가격 파싱 실패")
    return {
        "name": "원/달러",
        "price": price,
        "change": fnum(r.get("fluctuations")),
        "pct": fnum(r.get("fluctuationsRatio")),
        "traded_date": r.get("localTradedAt") or "",
    }


def fetch_item_quotes(codes, chunk=40, timeout=12):
    """네이버 polling(개별 종목) → {코드: 시세·대금·시간외(NXT) 실측}.

    애프터마켓(15:30~20:00)에는 overMarketPriceInfo 에 NXT 체결가·등락률·누적 체결 대금이
    실시간으로 갱신된다(2026-12-02 실측: 삼성전자 over accumulatedTradingValueRaw).
    · 정규장 대금 = accumulatedTradingValueRaw
    · 통합(KRX+NXT) 대금 = integratedPriceInfo.accumulatedTradingValueRaw
    · 시간외 대금 = overMarketPriceInfo.accumulatedTradingValueRaw
    값이 없는 종목은 0으로 채우지 않고 None 으로 남긴다.
    """
    out = {}
    uniq = [str(c) for c in dict.fromkeys([str(c) for c in (codes or []) if c])]
    for i in range(0, len(uniq), max(1, chunk)):
        part = uniq[i:i + max(1, chunk)]
        url = NAVER_ITEM_POLL + ",".join(part) + f"?_={int(time.time() * 1000)}"
        try:
            d = http_json(url, timeout=timeout, retries=1,
                          headers={"Referer": "https://finance.naver.com/"})
        except Exception as e:  # noqa: BLE001 — 한 청크가 죽어도 나머지는 쓴다
            log(f"⚠️ 종목 시세 조회 실패({part[:2]}…) — {e}")
            continue
        for it in (d or {}).get("datas") or []:
            code = str(it.get("itemCode") or "")
            if not code:
                continue
            over = it.get("overMarketPriceInfo") or {}
            integ = it.get("integratedPriceInfo") or {}
            price = fnum(it.get("closePriceRaw")) or fnum(it.get("closePrice"))
            prev_chg = fnum(it.get("compareToPreviousClosePriceRaw"))
            sign = ((it.get("compareToPreviousPrice") or {}).get("name") or "").upper()
            pct = fnum(it.get("fluctuationsRatioRaw")) or fnum(it.get("fluctuationsRatio"))
            over_pct = fnum(over.get("fluctuationsRatio"))
            over_price = fnum(over.get("overPrice"))
            out[code] = {
                "code": code,
                "name": it.get("stockName"),
                "market": it.get("stockExchangeType"),
                "price": price,
                "prev_close": (round(price - prev_chg, 2)
                               if price is not None and prev_chg is not None
                               and "FALL" not in sign and "LOWER" not in sign
                               else (round(price + prev_chg, 2)
                                     if price is not None and prev_chg is not None else None)),
                "pct": pct,
                "open": fnum(it.get("openPriceRaw")),
                "high": fnum(it.get("highPriceRaw")),
                "low": fnum(it.get("lowPriceRaw")),
                "value_won": fnum(it.get("accumulatedTradingValueRaw")),
                "integ_value_won": fnum(integ.get("accumulatedTradingValueRaw")),
                "over_price": over_price,
                "over_pct": over_pct,
                "over_value_won": fnum(over.get("accumulatedTradingValueRaw")),
                "over_volume": fnum(over.get("accumulatedTradingVolumeRaw")),
                "over_session": over.get("tradingSessionType"),
                "over_at": over.get("localTradedAt"),
                "market_status": it.get("marketStatus"),
            }
    return out


def fetch_dart_live(days=3, timeout=30):
    """관제탑 /api/dart-live — 오픈DART 악재·주목 공시 실시간 스캔(키는 서버에만 있다).

    반환 {"ok","items","counts","period","reason"}. 실패해도 예외를 던지지 않는다 —
    공시를 못 받았으면 '미확인'으로 밝히고 후보를 지어내지 않는다.
    """
    url = f"{DART_LIVE_URL}?days={days}&fresh=1"
    try:
        d = http_json(url, timeout=timeout, retries=1)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "items": [], "counts": {}, "reason": f"DART 조회 실패: {str(e)[:80]}"}
    if not d.get("ok"):
        return {"ok": False, "items": [], "counts": d.get("counts") or {},
                "reason": str(d.get("reason") or d.get("message") or "DART 미확인")[:120]}
    items = []
    for it in d.get("items") or []:
        items.append({
            "name": it.get("corpName"),
            "code": it.get("stockCode"),
            "report": it.get("reportNm"),
            "date": it.get("rceptDate"),
            "kind": it.get("kind"),
            "kindLabel": it.get("kindLabel"),
        })
    return {"ok": True, "items": items, "counts": d.get("counts") or {},
            "period": d.get("period") or {}, "reason": None}


def fetch_dart_stock(code, name, days=10, timeout=25):
    """그 종목 하나의 최근 공시(corp_code 기준) — 시장 전체 스캔이 놓친 악재를 후보별로 확인한다."""
    if not code:
        return {"ok": False, "items": [], "risk": [], "reason": "종목코드 없음"}
    url = f"{DART_LIVE_URL}?code={code}"
    if name:
        url += "&name=" + urllib.parse.quote(str(name))
    url += f"&days={days}&fresh=1"
    try:
        d = http_json(url, timeout=timeout, retries=1)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "items": [], "risk": [], "reason": f"실패 {str(e)[:60]}"}
    if not d.get("ok"):
        return {"ok": False, "items": [], "risk": [],
                "reason": str(d.get("reason") or d.get("message") or "미확인")[:100]}
    items = [{"report": it.get("reportNm"), "date": it.get("rceptDate"),
              "kind": it.get("kind"), "kindLabel": it.get("kindLabel")}
             for it in d.get("items") or []]
    risk = [i for i in items if i.get("kind") == "risk"]
    watch = [i for i in items if i.get("kind") == "watch"]
    return {"ok": True, "items": items, "risk": risk, "watch": watch,
            "signal": d.get("signal") or {}, "reason": None}


def load_krx_warn(script_dir):
    """krx-warn-latest.json — 투자주의·경고·관리종목·거래정지 플래그(종목코드 색인).

    후보에서 이런 종목을 거르는 데 쓴다(사용자 기준: 투자주의 등 악재성 종목은 후보 제외).
    """
    for rel in (KRX_WARN_PATH, os.path.join("data", "krx-warn-latest.json")):
        p = os.path.abspath(os.path.join(script_dir, "..", rel))
        if not os.path.exists(p):
            continue
        try:
            with open(p, encoding="utf-8") as f:
                d = json.load(f)
        except Exception:  # noqa: BLE001
            continue
        idx = {}
        for r in d.get("rows") or []:
            code = str(r.get("code") or "")
            if not code:
                continue
            flags = []
            if r.get("warnLabel"):
                flags.append(str(r["warnLabel"]))
            if r.get("managed"):
                flags.append("관리종목")
            if r.get("halt"):
                flags.append("거래정지")
            if r.get("unfaith"):
                flags.append("불성실공시")
            idx[code] = {"name": r.get("name"), "flags": flags,
                         "label": " · ".join(dict.fromkeys(flags))}
        return {"ok": True, "basis": d.get("basisDate") or d.get("generatedAt"), "byCode": idx}
    return {"ok": False, "byCode": {}, "basis": None}


def theme_code_map(tabs):
    """종목코드 → {theme, rank, theme_avg, role} — 관제탑 테마 목록(tabs-live) 기준.

    같은 종목이 여러 테마에 있으면 앞선(순위 높은) 테마를 쓴다.
    """
    out = {}
    for t in (tabs or {}).get("themes") or []:
        name = t.get("name")
        if not name:
            continue
        for s in t.get("stocks") or []:
            code = str(s.get("code") or "")
            if not code or code in out:
                continue
            out[code] = {
                "theme": name,
                "rank": t.get("rank"),
                "theme_avg": t.get("avgPct") if t.get("avgPct") is not None else t.get("avgPctCalc"),
                "role": s.get("role"),
            }
    return out


def overheat_map(tabs):
    """종가베팅 두 트랙(closingPicks)의 단기과열 정보 → {code: {level,badge,note,cumPct}}.

    이미 관제탑이 계산한 값이라 브리핑이 다시 계산하지 않는다(숫자 창작 금지).
    """
    out = {}
    cp = (tabs or {}).get("closingPicks") or {}
    for key in ("themeTrack", "supplyTrack"):
        for r in cp.get(key) or []:
            code = str(r.get("code") or "")
            oh = r.get("overheat") or {}
            if not code or code in out or not oh:
                continue
            out[code] = {
                "level": oh.get("level"),
                "badge": oh.get("badge"),
                "note": oh.get("note"),
                "cumPct": oh.get("cumPct"),
                "cumDays": oh.get("cumDays"),
            }
    return out


def _after_row_from_tabs(tabs, quotes, warn, overheat):
    """관제탑 애프터마켓·NXT 랭킹·테마 300억↑ 종목을 코드 하나로 합친다.

    각 출처에만 있는 종목도 버리지 않는다(한 곳이라도 실측이 있으면 후보 풀에 넣는다).
    없는 값은 None 으로 남긴다 — 0 이나 추정으로 채우지 않는다.
    """
    rows = {}

    def touch(code, name, src):
        code = str(code or "")
        if not code:
            return None
        r = rows.get(code)
        if r is None:
            r = {"code": code, "name": name or "", "sources": []}
            rows[code] = r
        if name and not r.get("name"):
            r["name"] = name
        if src not in r["sources"]:
            r["sources"].append(src)
        return r

    am = (tabs or {}).get("aftermarket") or {}
    for x in am.get("byValue") or []:
        r = touch(x.get("code"), x.get("name"), "애프터대금")
        if r is not None:
            r.setdefault("am_pct", fnum(x.get("overPct")))
            r.setdefault("am_price", fnum(x.get("overPrice")))
            r.setdefault("am_value_eok", won_to_eok(fnum(x.get("overValue"))))
            r.setdefault("total_value_eok", won_to_eok(fnum(x.get("value"))))
            r.setdefault("regular_close", fnum(x.get("regularClose")))
            r.setdefault("regular_pct", fnum(x.get("changePct")))
            r.setdefault("am_groups", x.get("groups") or [])
            r["upper_limit"] = bool(x.get("upperLimit"))
            r.setdefault("am_divergence", fnum(x.get("divergencePct")))

    nl = (tabs or {}).get("nxtLeaders") or {}
    for key, tag in (("byPct", "NXT상승"), ("byValue", "NXT대금")):
        for x in nl.get(key) or []:
            r = touch(x.get("code"), x.get("name"), tag)
            if r is None:
                continue
            r.setdefault("nxt_pct", fnum(x.get("changePct")))
            r.setdefault("nxt_price", fnum(x.get("price")))
            r.setdefault("nxt_value_eok", won_to_eok(fnum(x.get("value"))))
            if x.get("upperLimit"):
                r["upper_limit"] = True

    tmap = theme_code_map(tabs)
    for t in (tabs or {}).get("themes") or []:
        for s in t.get("stocks") or []:
            val = fnum(s.get("value"))
            pct = fnum(s.get("changePct"))
            if val is None or pct is None or val < BIG_VALUE_WON or pct <= 0:
                continue
            r = touch(s.get("code"), s.get("name"), "테마300억")
            if r is None:
                continue
            r.setdefault("regular_pct", pct)
            r.setdefault("total_value_eok", won_to_eok(val))
            if s.get("upperLimit"):
                r["upper_limit"] = True
    cp = (tabs or {}).get("closingPicks") or {}
    for key in ("themeTrack", "supplyTrack"):
        for x in cp.get(key) or []:
            r = touch(x.get("code"), x.get("name"), "종가베팅")
            if r is None:
                continue
            r.setdefault("regular_pct", fnum(x.get("changePct")))
            if fnum(x.get("valueEok")) is not None:
                r.setdefault("total_value_eok", fnum(x.get("valueEok")))
    # 사용자의 감시군(종베·RN존·깡통·비중법사·홍인기) — 시간외 대금 순위 밖이어도 후보 풀에 넣는다
    sl = (tabs or {}).get("strategyLive") or {}
    for key in ("jongbe", "rnzone", "kkangto", "bij", "hong"):
        for x in (sl.get(key) or {}).get("cards") or []:
            r = touch(x.get("code"), x.get("name"), "감시군")
            if r is None:
                continue
            live = x.get("live") or {}
            if fnum(live.get("valueEok")) is not None:
                r.setdefault("total_value_eok", fnum(live.get("valueEok")))
            if fnum(live.get("pct")) is not None:
                r.setdefault("regular_pct", fnum(live.get("pct")))
            if x.get("tipScore") is not None and x.get("tipTotal"):
                r["pattern"] = f"{x.get('patternLabel') or ''} {x.get('tipScore')}/{x.get('tipTotal')}"
                r.setdefault("total_value_eok", fnum(live.get("valueEok")))

    for code, r in rows.items():
        q = quotes.get(code) or {}
        if q:
            r["name"] = r.get("name") or q.get("name") or ""
            r["regular_pct"] = r.get("regular_pct") if r.get("regular_pct") is not None else q.get("pct")
            r["regular_close"] = r.get("regular_close") if r.get("regular_close") is not None else q.get("price")
            if q.get("over_pct") is not None:
                r["am_pct"] = q["over_pct"]
            if q.get("over_price") is not None:
                r["am_price"] = q["over_price"]
            if q.get("over_value_won") is not None:
                r["am_value_eok"] = won_to_eok(q["over_value_won"])
            if q.get("integ_value_won") is not None:
                r["total_value_eok"] = won_to_eok(q["integ_value_won"])
            elif q.get("value_won") is not None:
                r["total_value_eok"] = won_to_eok(q["value_won"])
            r["regular_value_eok"] = won_to_eok(q.get("value_won"))
            r["high"] = q.get("high")
            r["low"] = q.get("low")
            r["over_session"] = q.get("over_session")
        tm = tmap.get(code) or {}
        if tm:
            r["theme"] = tm.get("theme")
            r["theme_rank"] = tm.get("rank")
            r["theme_avg"] = tm.get("theme_avg")
        w = (warn or {}).get(code) or {}
        if w.get("label"):
            r["warn"] = w.get("label")
        oh = (overheat or {}).get(code) or {}
        if oh:
            r["overheat"] = oh
        if r.get("am_value_eok") is not None and r.get("total_value_eok"):
            r["after_share"] = round(r["am_value_eok"] / r["total_value_eok"] * 100, 1)
        if r.get("am_price") is not None and r.get("regular_close"):
            r["divergence"] = round((r["am_price"] / r["regular_close"] - 1) * 100, 2)
        if r.get("am_pct") is None and r.get("nxt_pct") is not None:
            r["am_pct"] = r["nxt_pct"]
    return rows


def score_after_row(r):
    """폭스시그널 4대 기준 점수 — 각 항목을 따로 세어 본문이 이유를 쓸 수 있게 남긴다.

    ① 이슈(재료)    : 뉴스 제목·공시(수주 등) — enrich 후 채워진다
    ② 차트/대금     : 통합 거래대금 300억↑ · 시간외 등락 + · 시간외 가격 유지
    ③ 수급          : 확정 일별 외인·기관 순매수 (enrich)
    ④ 시장분위기    : 지수·수급 방향 (시장 전체, 여기서는 점수에 넣지 않음)
    """
    pts = 0
    why = []
    total = r.get("total_value_eok")
    amp = r.get("am_pct")
    if total is not None:
        if total >= 1000:
            pts += 2
            why.append("대금 1,000억↑")
        elif total >= 500:
            pts += 1
            why.append("대금 500억↑")
        elif total >= 300:
            why.append("대금 300억↑")
    if amp is not None:
        if 0 < amp <= 5:
            pts += 2
            why.append("시간외 완만한 상승")
        elif 5 < amp <= 10:
            pts += 1
        elif amp > 20:
            pts -= 1
            why.append("시간외 급등(과열)")
    div = r.get("divergence")
    if div is not None:
        if div >= -0.3:
            pts += 1
        elif div < -1:
            pts -= 1
            why.append("시간외 가격 밀림")
    tr = r.get("theme_rank")
    if tr:
        if tr <= 3:
            pts += 2
            why.append(f"테마 {int(tr)}위")
        elif tr <= 10:
            pts += 1
        if r.get("theme"):
            why.append(f"테마 {r['theme']}")
    sup = r.get("supply") or {}
    if sup.get("ok"):
        f_dir = ((sup.get("foreign") or {}).get("dir"))
        o_dir = ((sup.get("organ") or {}).get("dir"))
        if f_dir == "buy" and o_dir == "buy":
            pts += 2
            why.append("외인·기관 동반 순매수")
        elif f_dir == "buy" or o_dir == "buy":
            pts += 1
            why.append("외인·기관 한쪽 순매수")
        elif f_dir == "sell" and o_dir == "sell":
            pts -= 1
            why.append("외인·기관 동반 순매도")
    if r.get("issue"):
        pts += 1
        why.append(r["issue"])
    if r.get("upper_limit"):
        pts += 1
        why.append("상한가")
    r["score"] = pts
    r["why"] = why
    return pts


def classify_after_rows(rows):
    """후보 / 추격 금지 / 제외로 나눈다. 제외 사유는 그대로 본문에 적는다.

    · 제외 : 악재 공시(유증·CB·소송 등) · 투자주의/관리종목/거래정지 · 통합 대금 300억 미달
             · 시간외 등락 마이너스(애프터에서 밀리는 종목)
    · 추격 금지 : 단기과열(5일 누적 급등) · 시간외 +20% 이상 급등 · 고점 대비 밀림
    · 후보 : 위를 통과한 종목을 점수순으로 1~3순위 + 예비 2
    """
    cands, chase, excluded = [], [], []
    for r in rows.values():
        risk = (r.get("dart") or {}).get("risk") or []
        if risk:
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": "악재 공시 " + ", ".join(
                                 dict.fromkeys((x.get("kindLabel") or x.get("report") or "공시") for x in risk[:2]))})
            continue
        if r.get("warn"):
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": f"KRX {r['warn']}"})
            continue
        total = r.get("total_value_eok")
        amp = r.get("am_pct")
        if total is None or total < 300:
            if amp is not None and amp >= 15:
                chase.append({"name": r.get("name"), "code": r.get("code"),
                              "reason": f"시간외 {pct_text(amp)} 급등인데 대금 {money_text_eok(total) if total else '미수신'} — 추격 금지",
                              "am_pct": amp, "total_value_eok": total})
            else:
                excluded.append({"name": r.get("name"), "code": r.get("code"),
                                 "reason": f"대금 300억 미달({money_text_eok(total) if total else '미수신'})"})
            continue
        if amp is None:
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": "시간외 체결 미수신"})
            continue
        if amp <= 0:
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": f"시간외 약세 {pct_text(amp)}"})
            continue
        # 만줄 4대 기준 — 이슈·수급·테마 중 하나도 없는 '대금만 큰' 종목은 후보가 아니다
        sup = r.get("supply") or {}
        f_dir = ((sup.get("foreign") or {}).get("dir")) if sup.get("ok") else None
        o_dir = ((sup.get("organ") or {}).get("dir")) if sup.get("ok") else None
        sup_buy = f_dir == "buy" or o_dir == "buy"
        # 수급 기준: 외인·기관이 둘 다 순매도인 종목은 만줄 후보가 아니다(대금이 커도 제외)
        if sup.get("ok") and f_dir == "sell" and o_dir == "sell":
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": "외인·기관 동반 순매도(확정 " + str(sup.get("basis") or "") + ")"})
            continue
        if not r.get("issue") and not sup_buy and not r.get("theme_rank") and amp < 3:
            excluded.append({"name": r.get("name"), "code": r.get("code"),
                             "reason": f"이슈·수급·테마 근거 없이 대금만 {money_text_eok(total)} (시간외 {pct_text(amp)})"})
            continue
        oh = r.get("overheat") or {}
        if oh.get("level") == "high" or amp >= 20:
            reason = oh.get("badge") or f"시간외 {pct_text(amp)} 급등"
            chase.append({"name": r.get("name"), "code": r.get("code"),
                          "reason": f"{reason} — 단기과열·추격 금지",
                          "am_pct": amp, "total_value_eok": total})
            continue
        hi = r.get("high")
        if hi and r.get("am_price") is not None and r["am_price"] < hi * 0.97:
            chase.append({"name": r.get("name"), "code": r.get("code"),
                          "reason": f"오늘 고점 {hi:,.0f} 대비 시간외 {r['am_price']:,.0f} — 윗꼬리 소화 전 추격 금지",
                          "am_pct": amp, "total_value_eok": total})
            continue
        score_after_row(r)
        cands.append(r)

    cands.sort(key=lambda x: (-(x.get("score") or 0), -(x.get("am_value_eok") or 0),
                              -(x.get("total_value_eok") or 0)))
    # 같은 테마는 1종목만 1~3순위에 올린다(테마 몰빵 착시 방지)
    picked, seen_theme = [], set()
    for r in cands:
        th = r.get("theme")
        if th and th in seen_theme:
            continue
        picked.append(r)
        if th:
            seen_theme.add(th)
        if len(picked) >= 3:
            break
    used = {r["code"] for r in picked}
    reserve = [r for r in cands if r["code"] not in used][:2]
    chase.sort(key=lambda x: -(x.get("am_pct") or 0))
    return picked, reserve, chase[:3], excluded[:4]


def fetch_theme_rank():
    d = http_json(NAVER_THEME_LIST, timeout=20, retries=2,
                  headers={"Referer": "https://m.stock.naver.com/"})
    out = []
    for g in d.get("groups") or []:
        rate = fnum(g.get("changeRate"))
        if rate is None:
            continue
        total = fnum(g.get("totalCount"))
        # 장 시작 전에는 전체 0인 빈 껍데기 행이 온다 — 테마로 쓰지 않는다
        if rate == 0 and not total:
            continue
        out.append({
            "no": g.get("no"),
            "name": g.get("name"),
            "pct": rate,
            "total": total,
            "up": fnum(g.get("riseCount")),
            "down": fnum(g.get("fallCount")),
        })
    return out


def fetch_theme_members(theme_no, limit=40):
    d = http_json(f"{NAVER_THEME_ONE}{theme_no}?page=1&pageSize={limit}", timeout=15, retries=1,
                  headers={"Referer": "https://m.stock.naver.com/"})
    rows = []
    for s in d.get("stocks") or []:
        pct = fnum(s.get("fluctuationsRatio"))
        val_m = fnum(s.get("accumulatedTradingValue"))  # 백만원
        if pct is None:
            continue
        rows.append({
            "name": s.get("stockName"),
            "code": s.get("itemCode"),
            "pct": pct,
            "value_eok": (val_m * 1e6) / 1e8 if val_m is not None else None,
        })
    return rows


def read_supply(path):
    """supply-latest.json — 외인·기관 순매수/순매도 상위(확정). 없으면 None."""
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except Exception:  # noqa: BLE001
        return None
    g = d.get("groups") or {}

    def grab(key, n):
        rows = []
        for x in (g.get(key) or [])[:n]:
            if not x.get("name"):
                continue
            rows.append({
                "name": x.get("name"),
                "code": x.get("code"),
                "pct": fnum(x.get("pct")),
                "foreign_eok": fnum(x.get("foreignEok")),
                "organ_eok": fnum(x.get("organEok")),
            })
        return rows

    out = {
        "basis_label": d.get("basisLabel"),
        "confirmed": bool(d.get("confirmed")),
        "foreign_buy": grab("foreignBuy", 3),
        "organ_buy": grab("organBuy", 3),
        "foreign_sell": grab("foreignSell", 2),
        "dual_buy": grab("dualBuy", 2),
    }
    if not any(out[k] for k in ("foreign_buy", "organ_buy", "foreign_sell", "dual_buy")):
        return None
    return out


def read_daily_levels(path):
    """public/data/daily_levels.json — 없거나 형식이 다르면 None."""
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except Exception:  # noqa: BLE001
        return None
    out = {"date": d.get("date") or d.get("basisDate"), "markets": {}, "source": path,
           "note": d.get("note")}
    markets = d.get("markets") or d
    alias = {"kospi": "코스피", "kosdaq": "코스닥", "코스피": "코스피", "코스닥": "코스닥"}
    for key, name in alias.items():
        node = markets.get(key) if isinstance(markets, dict) else None
        if node is None:
            # 평면 키 (kospi_s1 등) 도 허용
            flat = {}
            for k2, v2 in (markets or {}).items() if isinstance(markets, dict) else []:
                if str(k2).lower().startswith(key + "_"):
                    flat[str(k2).lower()[len(key) + 1:]] = v2
            node = flat or None
        if not isinstance(node, dict):
            continue
        lv = {"s1": None, "s2": None, "r1": None, "r2": None, "close": None}
        for k2, v2 in node.items():
            kk = str(k2).lower()
            num = fnum(v2)
            if num is None:
                continue
            if kk in ("s1", "support1", "first", "1", "l1") and lv["s1"] is None:
                lv["s1"] = num
            elif kk in ("s2", "support2", "second", "2", "l2") and lv["s2"] is None:
                lv["s2"] = num
            elif kk in ("r1", "resist1", "resistance1") and lv["r1"] is None:
                lv["r1"] = num
            elif kk in ("r2", "resist2", "resistance2") and lv["r2"] is None:
                lv["r2"] = num
            elif kk in ("close", "prevclose", "prev_close") and lv["close"] is None:
                lv["close"] = num
        if any(lv[k] is not None for k in lv):
            out["markets"][name] = lv
    if not out["markets"]:
        return None
    return out


def pick_theme_leaders(tabs, limit=3):
    """tabs-live themes → 300억↑ 상승 대장주가 있는 주도 테마.

    같은 종목이 여러 테마에 중복으로 잡히므로(예: 파수AI — 재택근무·마이데이터),
    앞선 테마에서 이미 쓴 종목은 뒤 테마에서 빼고, 남는 대장주가 없으면 테마도 뺀다.
    300억 미만 동반 상승 종목은 '동반'으로만 붙인다(대장주로 쓰지 않는다).
    """
    out = []
    seen = set()
    for t in (tabs or {}).get("themes") or []:
        stocks = t.get("stocks") or []
        big, small = [], []
        for s in stocks:
            val = s.get("value")
            p = s.get("changePct")
            if val is None or p is None:
                continue
            if s.get("name") in seen:
                continue
            row = {
                "name": s.get("name"),
                "code": s.get("code"),
                "price": s.get("price"),
                "pct": round(float(p), 2),
                "value_eok": val / 1e8,
                "value_basis": s.get("valueBasis"),
                "upper_limit": bool(s.get("upperLimit")),
                "role": s.get("role"),
            }
            if val >= BIG_VALUE_WON and p > 0:
                big.append(row)
            elif p > 0 and val >= 5_000_000_000:      # 50억↑ 동반 상승만
                small.append(row)
        if not big:
            continue
        big.sort(key=lambda x: (-x["value_eok"], -x["pct"]))
        small.sort(key=lambda x: (-x["value_eok"], -x["pct"]))
        for s in big:
            seen.add(s["name"])
        out.append({
            "rank": t.get("rank"),
            "name": t.get("name"),
            "avg_pct": t.get("avgPct") if t.get("avgPct") is not None else t.get("avgPctCalc"),
            "calc_pct": t.get("avgPctCalc"),
            "basis_label": t.get("avgPctBasisLabel"),
            "rise": t.get("riseCount"),
            "fall": t.get("fallCount"),
            "total": t.get("stockCount"),
            "leaders": big[:3],
            "leaders_by_pct": sorted(big, key=lambda x: -x["pct"])[:2],
            "co_movers": small[:2],
        })
        if len(out) >= limit:
            break
    return out


def pick_decliners(tabs, limit=2):
    """tabs-live searchTop — 거래대금 300억↑ 하락 대표주."""
    rows = []
    for s in (tabs or {}).get("searchTop") or []:
        val = s.get("value") or 0
        p = s.get("changePct")
        if p is None or p >= 0 or val < BIG_VALUE_WON:
            continue
        rows.append({"name": s.get("name"), "pct": round(float(p), 2), "value_eok": val / 1e8})
    by_value = sorted(rows, key=lambda x: -x["value_eok"])
    by_pct = sorted(rows, key=lambda x: x["pct"])
    picked = []
    for r in (by_value[:1] + by_pct[:1]):
        if all(r["name"] != p["name"] for p in picked):
            picked.append(r)
    return picked[:limit]


def pick_upper_limit(tabs):
    ul = (tabs or {}).get("upperLimit") or {}

    def rows_of(name, n=3):
        out = []
        for s in ul.get(name) or []:
            out.append({
                "name": s.get("name"),
                "pct": round(float(s.get("changePct")), 2) if s.get("changePct") is not None else None,
                "value_text": s.get("valueIntegText") or s.get("valueDispText") or s.get("valueText"),
            })
        return out[:n]

    counts = ul.get("counts") or {}
    return {
        "count": counts.get("confirmed"),
        "near": counts.get("near"),
        "rows": rows_of("confirmed"),
        "near_rows": rows_of("near", 2),
    }


def pick_futures(tabs):
    """KIS 코스피200 선물 — 체결이 있는 시세를 고르고 베이시스까지 넘긴다.

    장전에는 야간(CM), 정규장에는 주간. 개장 직후 주간 시세가 0으로 비어 있으면
    다른 세션으로 건너뛰어 '0.00'을 보내지 않는다.
    """
    fk = (tabs or {}).get("futuresKis") or {}
    if not fk.get("ok"):
        return None
    cands = [fk.get("primaryQuote") or {}, fk.get("day") or {}, fk.get("night") or {}]
    session = fk.get("session") or {}
    q = next((c for c in cands if c.get("price")), None)
    if q is None:
        return None
    contract = q.get("contract") or fk.get("contract") or {}
    return {
        "price": q.get("price"),
        "change": q.get("change"),
        "pct": q.get("changePct"),
        "session": q.get("badge") or session.get("label") or "",
        "market_div": q.get("marketDiv"),
        "live": bool(q.get("live")),
        "label": contract.get("label"),
        "as_of": q.get("asOfKst"),
        "disparity": q.get("disparity"),
        "basis": q.get("basis"),
        "market_basis": q.get("marketBasis"),
        "kospi200": q.get("kospi200"),
        "open_interest": q.get("openInterest"),
        "oi_delta": q.get("openInterestDelta"),
        "volume": q.get("volume"),
        "prev_close": q.get("prevClose"),
    }


def pick_news(tabs, limit=6):
    rows = []
    for n in (tabs or {}).get("news") or []:
        title = (n.get("title") or "").strip()
        if not title:
            continue
        rows.append({
            "title": title,
            "press": n.get("press") or "",
            "time": n.get("time") or "",
            "impact": n.get("impactLevel") or "",
            "direction": n.get("impactDirection") or "",
            "themes": [t for t in (n.get("matchedThemes") or []) if t],
            "beneficiaries": [b.get("name") for b in (n.get("beneficiaryStocks") or []) if b.get("name")][:3],
        })
        if len(rows) >= limit:
            break
    return rows


def _theme_key(name):
    """테마 이름 비교용 — 괄호·공백·가운뎃점 제거."""
    s = re.sub(r"\([^)]*\)", "", str(name or ""))
    s = re.sub(r"[\s·,/]", "", s)
    return s.lower()


def _theme_tokens(name):
    """테마 이름을 뉴스 제목과 맞춰 볼 토큰으로 나눈다(보안주/재택근무/2차전지 등)."""
    s = re.sub(r"\([^)]*\)", " ", str(name or ""))
    raw = re.split(r"[\s·,/&]+", s)
    out = []
    for t in raw:
        t = t.strip()
        if len(t) < 2:
            continue
        if t in ("관련", "기타", "테마", "업종", "증시", "종목"):
            continue
        out.append(t)
    return out


def attach_news_to_themes(themes, news):
    """뉴스 ↔ 테마를 맞춰 테마별 재료 헤드라인을 붙인다.

    ① 뉴스의 matchedThemes 가 테마 이름과 같거나 포함하면
    ② 테마 이름 토큰이 뉴스 제목에 나오면
    ③ 테마 대장주 이름이 뉴스 제목·수해 종목에 나오면
    위 경우에만 붙인다(없으면 None). 재료를 지어내지 않기 위한 장치.
    """
    for t in themes:
        keys = {_theme_key(t.get("name"))}
        keys.discard("")
        tokens = _theme_tokens(t.get("name"))
        leader_names = [s.get("name") for s in (t.get("leaders") or []) if s.get("name")]
        hit = None
        for n in news or []:
            title = n.get("title") or ""
            matched = False
            for mt in n.get("themes") or []:
                mk = _theme_key(mt)
                if mk and (mk in keys or any(k and (k in mk or mk in k) for k in keys)):
                    matched = True
                    break
            if not matched:
                matched = any(tok in title for tok in tokens)
            if not matched:
                matched = any(lname in title for lname in leader_names)
            if not matched and n.get("beneficiaries"):
                matched = any(lname in n["beneficiaries"] for lname in leader_names)
            if matched:
                hit = n
                break
        t["news"] = hit
    return themes


def flow_verdict(fl):
    """외인 현·선물 판정 — 사용자가 정한 임계치(현물 ±1,000억 · 선물 ±3,000억).

    ※ 네이버 FUT 투자자별 값은 계약 수가 아니라 금액(억원)이다(2026-12-02 확정).
      처음 정한 선물 기준은 ±1,500계약이고 1계약 ≈ 2.09억이므로 ±3,000억으로 환산했다
      (2026-12-02 상향 확정 — ±1,500억은 계약 기준의 절반 수준이었다).
    현물이 0(집계 전)이거나 한쪽이 없으면 판정하지 않는다 — 0을 '순매수'로 읽지 않는다.
    """
    spot = fl.get("spot_foreign_total")
    fut = (fl.get("fut") or {}).get("foreign")
    if spot is None or fut is None or spot == 0 or fut == 0:
        return None
    spot_t, fut_t = 1000.0, 3000.0
    spot_big = abs(spot) >= spot_t
    fut_big = abs(fut) >= fut_t
    if not (spot_big or fut_big):
        return {
            "label": "중립(임계 미달)",
            "spot": spot, "fut": fut,
            "text": f"임계 미달 — 현물 {sgn(spot)}억 / 선물 {sgn(fut)}억 (현물 ±1,000억·선물 ±3,000억 기준)",
        }
    if spot > 0 and fut > 0:
        label = "쌍매수"
        if spot_big and fut_big:
            label = "쌍매수(적극)"
    elif spot < 0 and fut < 0:
        label = "쌍매도"
        if spot_big and fut_big:
            label = "쌍매도(적극)"
    else:
        side = "현물 매도·선물 매수" if spot < 0 < fut else "현물 매수·선물 매도"
        label = f"엇갈림({side})"
    return {
        "label": label, "spot": spot, "fut": fut,
        "text": f"{label} — 현물 {sgn(spot)}억 / 선물 {sgn(fut)}억",
    }


# --------------------------------------------------------------------------- #
# 핵심 값(지수·수급) 재시도 — API 순간 지연 가드 (2026-12-02)
#
#   정각 실행에서 네이버 폴링·수급 응답이 한 번 비면 '미수신' 본문이 나가 버렸다.
#   그 대신 15초 간격으로 최대 2회 핵심 값만 다시 받아 채우고, 그래도 비어 있으면
#   발송하지 않고 exit 1 로 끝내 🛡️ 안전망이 몇 분 뒤 보충 실행하게 한다.
#   (--dry-run·--force 는 테스트할 수 있게 그대로 진행한다)
# --------------------------------------------------------------------------- #
CORE_RETRY_LIMIT = 2
CORE_RETRY_SLEEP = 15


def apply_market_core(facts, idx, detail, trend, tabs):
    """지수·선물·수급을 facts 에 채운다 — 최초 수집(collect)과 재시도(refresh_market_core)가 같이 쓴다.

    하나로 뽑아 둔 이유: 지연 가드가 '15초 뒤 다시 받아 같은 방식으로 채우는' 동작을 하기 때문이다.
    계산 규칙이 두 벌이 되면 재시도한 값과 처음 값이 서로 달라진다.
    """
    def idx_row(code, name):
        live = idx.get(code) or {}
        det = detail.get(code) or {}
        price = live.get("price")
        change = live.get("change")
        p = live.get("pct")
        # 장 시작 전·마감 후에는 0.00%가 '집계 전' 값이다 — 실시간 등락으로 읽히지 않게 표시
        status = str(live.get("market_status") or "").upper()
        stale = (change == 0 and status in ("PREOPEN", "CLOSE"))
        preopen = (status == "PREOPEN")
        prev = det.get("prev_close")
        if prev is None and price is not None and change is not None:
            prev = round(price - change, 2)
        breadth = det.get("breadth")
        value_won = live.get("value_won")
        return {
            "name": name,
            "price": price,
            "change": change,
            "pct": p,
            # 장전에는 시·고·저가 전일 종가로 채워져 온다 — 실제 체결로 오해되지 않게 비운다
            "open": None if preopen else (live.get("open") or det.get("open")),
            "high": None if preopen else (live.get("high") or det.get("high")),
            "low": None if preopen else (live.get("low") or det.get("low")),
            "prev_close": prev,
            "value_eok": won_to_eok(value_won),
            "value_text": det.get("value_text"),
            "breadth": breadth,
            "market_status": live.get("market_status"),
            "stale": stale,
        }

    facts["indices"] = [idx_row("KOSPI", "코스피"), idx_row("KOSDAQ", "코스닥")]
    facts["market_status"] = (idx.get("KOSPI") or {}).get("market_status")
    facts["tabs"] = {
        "generated_at_kst": (tabs or {}).get("generatedAtKst"),
        "generated_at_label": (tabs or {}).get("generatedAtLabel"),
        "session_phase": (tabs or {}).get("sessionPhase"),
        "session_label": (tabs or {}).get("sessionLabel"),
        "market_status": (tabs or {}).get("marketStatus"),
    }

    facts["futures"] = pick_futures(tabs)

    def flow_row(code):
        t = trend.get(code) or {}
        if all(t.get(k) is None for k in ("foreign", "organ", "personal")):
            return None
        # 장 시작 전에는 0으로 채운 빈 값이 온다 — 0은 실측 수급이 아니라 '집계 전'이다
        if all((t.get(k) or 0) == 0 for k in ("foreign", "organ", "personal")):
            return None
        return {
            "foreign": t.get("foreign"),
            "organ": t.get("organ"),
            "personal": t.get("personal"),
            "bizdate": t.get("bizdate"),
        }

    k = flow_row("KOSPI")
    q = flow_row("KOSDAQ")
    fu = flow_row("FUT")
    spot_foreign = (k["foreign"] + q["foreign"]) if k and q and k["foreign"] is not None and q["foreign"] is not None else None
    spot_organ = (k["organ"] + q["organ"]) if k and q and k["organ"] is not None and q["organ"] is not None else None
    facts["flows"] = {
        "kospi": k, "kosdaq": q, "fut": fu,
        "spot_foreign_total": spot_foreign,
        "spot_organ_total": spot_organ,
        "basis_date": (k or {}).get("bizdate") or (q or {}).get("bizdate") or (fu or {}).get("bizdate"),
        "program": (detail.get("KOSPI") or {}).get("program"),
    }
    facts["flows"]["verdict"] = flow_verdict(facts["flows"])
    return facts


def refresh_market_core(script_dir, facts, tabs_holder):
    """지수·수급만 다시 받아 facts 를 갱신한다(심화 분석·테마는 그대로 둔다).

    · tabs-live 는 캐시 응답을 쓴다(?fresh=1 없음) — Vercel CPU 보호.
    · 받지 못한 소스는 이전 값을 되살린다(빈 값으로 덮어쓰지 않는다).
    """
    tabs = tabs_holder.get("tabs") or {}
    try:
        new_tabs, err = fetch_tabs_live()
        if new_tabs:
            tabs = new_tabs
            tabs_holder["tabs"] = new_tabs
        elif err:
            log(f"… 재시도 tabs-live 실패 — 이전 값 유지 ({str(err)[:60]})")
    except Exception as e:  # noqa: BLE001
        log(f"… 재시도 tabs-live 예외 — 이전 값 유지 ({str(e)[:60]})")

    idx = {}
    try:
        idx = fetch_index_live()
    except Exception as e:  # noqa: BLE001
        log(f"… 재시도 지수 실패 — {str(e)[:60]}")
        try:
            idx = fetch_index_via_api()
        except Exception as e2:  # noqa: BLE001
            log(f"… 재시도 관제탑 지수도 실패 — {str(e2)[:60]}")

    detail, trend = {}, {}
    for market in ("KOSPI", "KOSDAQ"):
        try:
            detail[market] = fetch_index_detail(market)
        except Exception as e:  # noqa: BLE001
            log(f"… 재시도 {market} integration 실패 — {str(e)[:50]}")
        try:
            trend[market] = fetch_trend(market)
        except Exception as e:  # noqa: BLE001
            log(f"… 재시도 {market} trend 실패 — {str(e)[:50]}")
    try:
        trend["FUT"] = fetch_trend("FUT")
    except Exception as e:  # noqa: BLE001
        log(f"… 재시도 FUT trend 실패 — {str(e)[:50]}")

    # 못 받은 값은 이전 facts 값을 유지한다 — 빈 dict 로 덮어써 '미수신'으로 만들지 않는다.
    prev_indices = facts.get("indices") or []
    prev_flows = facts.get("flows") or {}
    idx_from_prev = False
    if not idx:
        idx_from_prev = True
        idx = {}
        for i, code in enumerate(("KOSPI", "KOSDAQ")):
            row = prev_indices[i] if i < len(prev_indices) else {}
            idx[code] = {"price": row.get("price"), "change": row.get("change"),
                         "pct": row.get("pct"), "market_status": row.get("market_status")}
    apply_market_core(facts, idx, detail, trend, tabs)
    if not idx_from_prev:
        for key in ("kospi", "kosdaq"):
            if not (trend or {}).get(key.upper()) and prev_flows.get(key):
                facts["flows"][key] = prev_flows[key]
        if not (trend or {}).get("FUT") and prev_flows.get("fut"):
            facts["flows"]["fut"] = prev_flows["fut"]
        k, q = facts["flows"].get("kospi"), facts["flows"].get("kosdaq")
        if k and q:
            if k.get("foreign") is not None and q.get("foreign") is not None:
                facts["flows"]["spot_foreign_total"] = k["foreign"] + q["foreign"]
            if k.get("organ") is not None and q.get("organ") is not None:
                facts["flows"]["spot_organ_total"] = k["organ"] + q["organ"]
        if not facts["flows"].get("basis_date"):
            facts["flows"]["basis_date"] = prev_flows.get("basis_date")
        facts["flows"]["verdict"] = flow_verdict(facts["flows"])
    return facts


def core_data_gaps(facts, mode):
    """발송 전에 반드시 있어야 하는 핵심 값이 비었는지 — [(이름, 이유)] 로 돌려준다.

    · 지수(코스피·코스닥): 모든 회차 공통.
    · 외인 수급: 장이 열린 뒤 회차(장중·점심·종가베팅·정규마감·애프터)만 요구한다.
        08:50 장전에는 수급이 아직 '집계 전'인 것이 정상이라 요구하지 않는다.
    """
    gaps = []
    for r in (facts.get("indices") or [])[:2]:
        if r.get("price") is None or r.get("pct") is None:
            gaps.append((r.get("name") or "지수", "가격·등락률 없음"))
    if mode != PREOPEN_MODE:
        fl = facts.get("flows") or {}
        k, q = fl.get("kospi"), fl.get("kosdaq")
        has_spot = bool((k and k.get("foreign") is not None) or (q and q.get("foreign") is not None))
        if not has_spot:
            gaps.append(("외인 현물 수급", "코스피·코스닥 모두 비어 있음"))
        if not fl.get("fut"):
            gaps.append(("외인 선물 수급", "집계값 없음"))
    return gaps


def ensure_core_data(script_dir, facts, tabs_holder, mode, dry_run=False, force=False):
    """핵심 값이 비면 15초 간격 2회 재시도 → 그래도 비면 (False, gaps).

    반환 (진행 가능 여부, 남은 gaps). dry_run·force 는 테스트를 위해 항상 True.
    """
    gaps = core_data_gaps(facts, mode)
    if not gaps:
        return True, []
    log("⚠️ 핵심 값 비었음 — " + ", ".join(f"{n}({why})" for n, why in gaps))
    for attempt in range(1, CORE_RETRY_LIMIT + 1):
        log(f"↻ 핵심 값 재시도 {attempt}/{CORE_RETRY_LIMIT} — {CORE_RETRY_SLEEP}초 뒤")
        time.sleep(CORE_RETRY_SLEEP)
        try:
            refresh_market_core(script_dir, facts, tabs_holder)
        except Exception as e:  # noqa: BLE001 — 재시도 실패가 본류를 막지 않는다
            log(f"⚠️ 재시도 실패 — {str(e)[:80]}")
        gaps = core_data_gaps(facts, mode)
        if not gaps:
            log(f"✓ 핵심 값 확보(재시도 {attempt}회)")
            return True, []
    if dry_run or force:
        log("… --dry-run/--force — 핵심 값이 비어 있어도 테스트를 계속합니다")
        return True, gaps
    return False, gaps


def collect(script_dir, use_fixture=None, verbose=True, deep=True, deep_budget=25.0, keep_tabs=None):
    """모든 실측값 수집 → facts dict. 실패한 소스는 None 으로 남긴다(추정 금지).

    keep_tabs: dict 를 넘기면 관제탑 tabs-live 원본을 keep_tabs['tabs'] 에 담아 준다
               (애프터마켓 후보 풀·테마 색인·종가베팅 과열 정보를 쓰기 위해서다 — facts 에는 안 넣는다).
    """
    facts = {"errors": [], "asof": {}}
    now = kst_now()
    facts["asof"] = {
        "iso": now.strftime("%Y-%m-%dT%H:%M:%S"),
        "date": now.strftime("%Y-%m-%d"),
        "date_label": now.strftime("%Y-%m-%d") + f"({WEEKDAY_KO[now.weekday()]})",
        "time": now.strftime("%H:%M"),
        "time_sec": now.strftime("%H:%M:%S"),
        "weekday": WEEKDAY_KO[now.weekday()],
    }

    fx = None
    supply = None

    if use_fixture:
        with open(os.path.join(use_fixture, "tabs_live.json"), encoding="utf-8") as f:
            tabs = json.load(f)
        idx = json.load(open(os.path.join(use_fixture, "indices.json"), encoding="utf-8"))
        detail = json.load(open(os.path.join(use_fixture, "detail.json"), encoding="utf-8"))
        trend = json.load(open(os.path.join(use_fixture, "trend.json"), encoding="utf-8"))
        themes = json.load(open(os.path.join(use_fixture, "themes.json"), encoding="utf-8"))
        member_path = os.path.join(use_fixture, "members.json")
        members = json.load(open(member_path, encoding="utf-8")) if os.path.exists(member_path) else {}
        fx_path = os.path.join(use_fixture, "fx.json")
        if os.path.exists(fx_path):
            fx = json.load(open(fx_path, encoding="utf-8"))
        supply_path = os.path.join(use_fixture, "supply.json")
        if os.path.exists(supply_path):
            supply = json.load(open(supply_path, encoding="utf-8"))
    else:
        tabs, err = fetch_tabs_live()
        if err:
            facts["errors"].append(f"tabs-live: {err}")
            if verbose:
                log(f"⚠️ tabs-live 실패 — {err}")
        idx, detail, trend, themes, members = {}, {}, {}, [], {}

        try:
            idx = fetch_index_live()
            if verbose:
                log(f"✓ 지수 {[(k, v['price'], v['pct']) for k, v in idx.items()]}")
        except Exception as e:  # noqa: BLE001
            facts["errors"].append(f"index-live: {e}")
            log(f"⚠️ 지수 실패 — {e}")
            try:
                idx = fetch_index_via_api()
                log(f"↺ 관제탑 API로 지수 대체 {[(k, v['price'], v['pct']) for k, v in idx.items()]}")
            except Exception as e2:  # noqa: BLE001
                facts["errors"].append(f"index-api: {e2}")
                log(f"⚠️ 관제탑 지수도 실패 — {e2}")

        try:
            fx = fetch_fx()
            if verbose:
                log(f"✓ 환율 원/달러 {fx['price']} ({fx['pct']}%)")
        except Exception as e:  # noqa: BLE001
            facts["errors"].append(f"fx: {e}")
            log(f"⚠️ 환율 실패 — {e}")

        for market in ("KOSPI", "KOSDAQ"):
            try:
                detail[market] = fetch_index_detail(market)
            except Exception as e:  # noqa: BLE001
                facts["errors"].append(f"detail-{market}: {e}")
                log(f"⚠️ {market} integration 실패 — {e}")
            try:
                trend[market] = fetch_trend(market)
            except Exception as e:  # noqa: BLE001
                facts["errors"].append(f"trend-{market}: {e}")
                log(f"⚠️ {market} trend 실패 — {e}")
        try:
            trend["FUT"] = fetch_trend("FUT")
        except Exception as e:  # noqa: BLE001
            facts["errors"].append(f"trend-FUT: {e}")
            log(f"⚠️ FUT trend 실패 — {e}")
        try:
            themes = fetch_theme_rank()
            if verbose:
                log(f"✓ 테마 {len(themes)}개")
        except Exception as e:  # noqa: BLE001
            facts["errors"].append(f"theme-rank: {e}")
            log(f"⚠️ 테마 랭킹 실패 — {e}")

    # ---------- 지수·선물·수급 ----------
    apply_market_core(facts, idx, detail, trend, tabs or {})
    if keep_tabs is not None:
        keep_tabs["tabs"] = tabs or {}

    # ---------- 환율·수급 종목 ----------
    facts["fx"] = fx
    if supply is None and not use_fixture:
        sp = os.path.abspath(os.path.join(script_dir, "..", "public", "data", "supply-latest.json"))
        supply = read_supply(sp)
    facts["supply"] = supply

    # ---------- 테마 ----------
    themes_out = pick_theme_leaders(tabs)
    news = pick_news(tabs)
    facts["themes"] = attach_news_to_themes(themes_out, news)
    facts["decliners"] = pick_decliners(tabs)
    facts["upper_limit"] = pick_upper_limit(tabs)
    facts["news"] = news

    weak = []
    if themes:
        eligible = [t for t in themes if (t.get("total") or 0) >= 5]
        negative = [t for t in eligible if (t.get("pct") or 0) < 0]
        weak = sorted(negative, key=lambda x: x["pct"])[:2]
        # 하락 업종이 하나도 없으면(전 테마 상승) '빠지는 쪽'으로 쓰지 않는다
        if not weak:
            lowest = min(eligible, key=lambda x: x["pct"]) if eligible else None
            if lowest:
                facts["all_themes_up"] = {"name": lowest["name"], "pct": lowest["pct"]}
        # 약한 테마 1순위의 대표 종목(거래대금 최대) 1개
        if weak and not use_fixture:
            try:
                members = fetch_theme_members(weak[0]["no"])
            except Exception as e:  # noqa: BLE001
                facts["errors"].append(f"theme-members: {e}")
                members = {}
        if isinstance(members, dict):
            members = members.get(str(weak[0]["no"])) if weak else None
        if weak and members:
            big = [m for m in members if m.get("value_eok")]
            if big:
                top = max(big, key=lambda x: x["value_eok"])
                weak[0]["leader"] = top if top["value_eok"] >= 300 else None
    facts["weak_themes"] = weak

    # ---------- 심화 분석(뉴스·공시·연속 수급·테마 연속성·오답 노트·미장) ----------
    #   · 네트워크 작업은 내부 시간 예산 안에서만 돌고, 실패해도 발송을 막지 않는다.
    facts["deep"] = None
    if deep and analysis_ctx is not None and not use_fixture:
        # 오늘 테마 순위 — 관제탑(tabs-live) 테마 목록이 단일 진실(순위·기준일 포함).
        #   관제탑 목록이 비어 있을 때만 네이버 테마 등락을 등락률순으로 임시 순위로 쓴다.
        rank_rows = [{"rank": t.get("rank"), "name": t.get("name"), "avg_pct": t.get("avgPct"),
                      "basis_label": t.get("avgPctBasisLabel")}
                     for t in (tabs or {}).get("themes") or [] if t.get("name")]
        if not rank_rows:
            rank_rows = [{"rank": None, "name": x.get("name"), "avg_pct": x.get("pct"),
                          "basis_label": "네이버 테마 등락(실시간)"} for x in themes or [] if x.get("name")]
            rank_rows.sort(key=lambda r: -(r["avg_pct"] if r.get("avg_pct") is not None else -1e9))
            for i, r in enumerate(rank_rows, 1):
                r["rank"] = i
        try:
            facts["deep"] = analysis_ctx.build_deep_context(
                script_dir, facts["themes"], theme_rank=rank_rows,
                budget=deep_budget, verbose=verbose)
        except Exception as e:  # noqa: BLE001 — 심화 분석은 보조 정보다
            facts["errors"].append(f"deep: {e}")
            log(f"⚠️ 심화 분석 실패 — {e}")

    # ---------- 기준선 ----------
    levels_path = os.path.join(script_dir, "..", "public", "data", "daily_levels.json")
    facts["levels"] = read_daily_levels(os.path.abspath(levels_path))

    facts["long"] = None
    if tabs:
        cp = (tabs.get("closingPicks") or {})
        facts["long"] = {
            "theme_track": [
                {"name": r.get("name"), "pct": r.get("changePct"), "value_eok": r.get("valueEok"),
                 "theme": r.get("themeName")}
                for r in (cp.get("themeTrack") or [])[:2]
            ],
            "supply_track": [
                {"name": r.get("name"), "pct": r.get("changePct"),
                 "foreign_eok": r.get("foreignEok"), "organ_eok": r.get("organEok"),
                 "kind": r.get("supplyKind")}
                for r in (cp.get("supplyTrack") or [])[:2]
            ],
            "basis_note": cp.get("asOfLabel"),
        }
    return facts


# --------------------------------------------------------------------------- #
# 회차별 실측 보강 — 점심·정규마감·애프터 핵심 압축
# --------------------------------------------------------------------------- #
def _cheap_rank(r):
    """공시·수급 조회 전에 쓰는 값싼 정렬 점수(대금·테마·시간외 등락·상한가만).

    조회 예산을 '후보가 될 만한 종목'에 쓰기 위한 순서다(대금만 큰 대형주에 쓰지 않는다).
    """
    s = 0
    tr = r.get("theme_rank")
    if tr:
        s += 3 if tr <= 3 else (1 if tr <= 10 else 0)
    amp = r.get("am_pct")
    if amp is not None:
        if 0 < amp <= 8:
            s += 2
        elif 8 < amp <= 15:
            s += 1
        elif amp > 20:
            s -= 2
    total = r.get("total_value_eok") or 0
    if total >= 1000:
        s += 2
    elif total >= 500:
        s += 1
    if total >= 300 and (amp or 0) > 0:
        s += 1
    if r.get("upper_limit"):
        s += 1
    if r.get("overheat") and (r.get("overheat") or {}).get("level") == "high":
        s -= 1
    return s


def _enrich_after_rows(rows, budget=30.0, targets=None):
    """후보가 될 만한 종목에 종목별 공시(DART)·확정 수급(3~5일)·최신 뉴스를 병렬로 붙인다.

    · 대상: 넘기지 않으면 대금 상위 8종목. 넘기면 그 목록(최대 8)만.
    · 예산(budget)을 넘기면 남은 항목은 버린다 — 브리핑 발송이 조회에 막히면 안 된다.
    · 공시는 api/dart-live?code= 로 그 회사만 본다(시장 전체 스캔의 상한 밖 악재를 따로 확인).
    """
    if analysis_ctx is None or not rows:
        return
    if targets:
        order = [r for r in targets if r.get("code")][:12]
    else:
        order = sorted(rows.values(), key=lambda r: -(r.get("total_value_eok") or 0))[:12]
    jobs = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        for r in order:
            code = r.get("code")
            name = r.get("name") or ""
            jobs[("dart", code)] = ex.submit(fetch_dart_stock, code, name)
            jobs[("sup", code)] = ex.submit(analysis_ctx.fetch_stock_supply, code, 5, 4.0)
            jobs[("news", code)] = ex.submit(analysis_ctx.fetch_stock_news, code, name, 2, 3.5)
        deadline = time.time() + budget
        for (kind, code), fut in jobs.items():
            left = deadline - time.time()
            if left <= 0:
                continue
            try:
                val = fut.result(timeout=left)
            except Exception:  # noqa: BLE001
                continue
            r = rows.get(code)
            if not r:
                continue
            if kind == "dart":
                r["dart"] = val
            elif kind == "sup":
                r["supply"] = val
            else:
                r["news"] = (val or {}).get("items") or []
                r["news_note"] = (val or {}).get("note")
    for r in rows.values():
        bits = []
        for n in (r.get("news") or [])[:1]:
            bits.append("뉴스: " + str(n.get("title") or "")[:60])
        for x in ((r.get("dart") or {}).get("watch") or [])[:1]:
            bits.append("공시: " + str(x.get("kindLabel") or x.get("report") or ""))
        r["issue"] = " · ".join(b for b in bits if b.strip()) or None


def _prev_delta_rows(prev_entries, quotes, rows, limit=3):
    """직전 회차 후보의 시간외 대금·가격이 유지됐는지 — 실측 차이만 적는다.

    prev_entries: [{slot, candidates:[{code,name,am_pct,am_value_eok,total_value_eok}]}] 최근 것부터
    """
    out = []
    for ent in (prev_entries or [])[:2]:
        for c in (ent.get("candidates") or [])[:limit]:
            code = str(c.get("code") or "")
            q = quotes.get(code) or {}
            r = rows.get(code) or {}
            then_pct = fnum(c.get("am_pct"))
            then_val = fnum(c.get("am_value_eok"))
            now_pct = q.get("over_pct") if q.get("over_pct") is not None else r.get("am_pct")
            now_val = (won_to_eok(q.get("over_value_won")) if q.get("over_value_won") is not None
                       else r.get("am_value_eok"))
            row = {"slot": ent.get("slot"), "name": c.get("name") or r.get("name"), "code": code,
                   "then_pct": then_pct, "now_pct": now_pct,
                   "then_value_eok": then_val, "now_value_eok": now_val,
                   "then_price": fnum(c.get("am_price")), "now_price": (q.get("over_price") if q.get("over_price") is not None else r.get("am_price"))}
            if now_pct is None:
                row["status"] = "시간외 체결 미수신"
            else:
                dp = (now_pct - then_pct) if then_pct is not None else None
                dv = (now_val - then_val) if (now_val is not None and then_val is not None) else None
                row["delta_pct"] = round(dp, 2) if dp is not None else None
                row["delta_value_eok"] = round(dv, 1) if dv is not None else None
                if dp is not None and dp <= -1:
                    row["status"] = f"약화(시간외 {pct_text(dp)})"
                elif dv is not None and dv <= 0:
                    row["status"] = "약화(대금 정체" + (f" {sgn(dv, 1)}억" if dv is not None else "") + ")"
                elif dp is not None and dp >= 0.3:
                    row["status"] = f"유지·강화(시간외 {pct_text(dp)})"
                else:
                    row["status"] = "유지(보합)"
            out.append(row)
    return out


def build_after_context(script_dir, tabs, facts, mode, prev_entries=None, enrich=True):
    """애프터마켓 후보 풀 → 폭스시그널 4대 기준 1~3순위 · 추격 금지 · 제외 · 1차 대비.

    데이터: 관제탑 tabs-live(애프터마켓·NXT 랭킹·테마·종가베팅) + 네이버 시간외(NXT) 실측
            + 오픈DART(시장 전체 스캔 + 후보별 종목 조회) + KRX 투자주의/관리종목 플래그
    """
    warn = ((facts.get("warn") or {}).get("byCode")) or {}
    heat = overheat_map(tabs)
    base = _after_row_from_tabs(tabs, {}, warn, heat)
    codes = list(base.keys())
    for ent in (prev_entries or [])[:2]:
        for c in ent.get("candidates") or []:
            if c.get("code"):
                codes.append(str(c["code"]))
    quotes = fetch_item_quotes(codes) if codes else {}
    rows = _after_row_from_tabs(tabs, quotes, warn, heat)
    if enrich:
        _enrich_after_rows(rows, budget=30.0,
                           targets=sorted(rows.values(), key=_cheap_rank, reverse=True)[:12])
        # 2차 보강 — 처음 압축된 후보 중 수급·공시가 비어 있으면 그 종목만 다시 본다
        #   (대금이 큰 대형주만 조회하다 후보의 근거가 빈 채로 나가는 것을 막는다)
        first_pick = classify_after_rows(rows)[0] + classify_after_rows(rows)[1]
        need = [r for r in first_pick
                if not (r.get("supply") or {}).get("ok") or not (r.get("dart") or {}).get("ok")]
        if need:
            _enrich_after_rows(rows, budget=12.0, targets=need[:5])
    else:
        for r in rows.values():
            r["issue"] = None
    # 시장 전체 DART 스캔에서 후보 종목 악재가 있으면 후보별 조회가 실패해도 걸러낸다
    scan = facts.get("dart") or {}
    by_code = {str(x.get("code")): x for x in (scan.get("items") or []) if x.get("code")}
    for code, r in rows.items():
        if not (r.get("dart") or {}).get("risk") and code in by_code and by_code[code].get("kind") == "risk":
            r.setdefault("dart", {})
            r["dart"].setdefault("risk", [])
            r["dart"]["risk"].append({"kindLabel": by_code[code].get("kindLabel"),
                                       "report": by_code[code].get("report")})
    picked, reserve, chase, excluded = classify_after_rows(rows)
    am = (tabs or {}).get("aftermarket") or {}
    nl = (tabs or {}).get("nxtLeaders") or {}

    def _trim(r):
        return {"name": r.get("name"), "code": r.get("code"), "am_pct": r.get("am_pct"),
                "am_price": r.get("am_price"), "am_value_eok": r.get("am_value_eok"),
                "total_value_eok": r.get("total_value_eok"), "regular_pct": r.get("regular_pct"),
                "regular_value_eok": r.get("regular_value_eok"), "after_share": r.get("after_share"),
                "theme": r.get("theme"), "theme_rank": r.get("theme_rank"),
                "upper_limit": r.get("upper_limit"), "warn": r.get("warn"),
                "overheat": r.get("overheat")}

    all_sorted = sorted(rows.values(), key=lambda x: -(x.get("am_value_eok") or 0))[:24]
    return {
        "ok": True,
        "mode": mode,
        "session": {"inSession": am.get("inSession"), "phase": am.get("sessionPhase"),
                    "label": am.get("sessionLabel"), "basisLabel": am.get("basisLabel"),
                    "basisSessionType": am.get("basisSessionType"),
                    "nxtLabel": nl.get("sessionLabel"), "nxtSessionType": nl.get("sessionType")},
        "universe": {"total": len(rows), "quoted": len(quotes),
                     "aftermarket": am.get("universe"), "withAfter": am.get("withAfterCount")},
        "picked": picked, "reserve": reserve, "chase": chase, "excluded": excluded,
        "all": [_trim(r) for r in all_sorted],
        "prev": _prev_delta_rows(prev_entries, quotes, rows) if prev_entries else [],
        "dart": {"ok": scan.get("ok"), "reason": scan.get("reason"),
                 "counts": scan.get("counts") or {},
                 "risk": [x for x in (scan.get("items") or []) if x.get("kind") == "risk"][:6],
                 "watch": [x for x in (scan.get("items") or []) if x.get("kind") == "watch"][:4]},
        "warn": {"ok": (facts.get("warn") or {}).get("ok"),
                 "basis": (facts.get("warn") or {}).get("basis")},
    }


def augment_mode_facts(script_dir, facts, tabs, mode, prev_entries=None):
    """회차별로 더 필요한 실측을 채운다(기존 collect 결과는 그대로 둔다)."""
    facts["mode"] = mode
    try:
        facts["warn"] = load_krx_warn(script_dir)
    except Exception as e:  # noqa: BLE001
        facts["warn"] = {"ok": False, "byCode": {}, "basis": None, "reason": str(e)[:60]}
    if mode in AFTER_MODES:
        try:
            facts["dart"] = fetch_dart_live(days=3)
        except Exception as e:  # noqa: BLE001
            facts["dart"] = {"ok": False, "items": [], "counts": {}, "reason": str(e)[:80]}
        facts["after"] = build_after_context(script_dir, tabs, facts, mode,
                                             prev_entries=prev_entries, enrich=True)
    elif mode == "close":
        # 16:05 — 애프터마켓이 막 열렸다(15:30~20:00). 관전 포인트용 대금·등락 상위만 가볍게.
        facts["after"] = build_after_context(script_dir, tabs, facts, mode,
                                             prev_entries=None, enrich=False)
    elif mode == "lunch":
        facts["after"] = None
    elif mode == PREOPEN_MODE:
        # 08:50 — 프리마켓 실측 + 07:05 시초가 2트랙 후보. DART 전수 스캔은 하지 않는다
        #   (장전에는 밤사이 공시가 이미 반영돼 있고, Vercel CPU를 지키기 위해서다).
        facts["preopen"] = build_preopen_context(script_dir, tabs, facts)
    elif mode == CLOSING_MODE:
        # 15:00 — 종가베팅은 악재 공시·단기과열을 거르는 것이 핵심이라 DART 스캔을 한 번 받는다.
        try:
            facts["dart"] = fetch_dart_live(days=2)
        except Exception as e:  # noqa: BLE001
            facts["dart"] = {"ok": False, "items": [], "counts": {}, "reason": str(e)[:80]}
        facts["closing_bet"] = build_closing_bet_context(script_dir, tabs, facts)
    return facts


# --------------------------------------------------------------------------- #
# 🌅 08:50 장전 시초가 · 🎯 15:00 종가베팅 (2026-12-02 신설)
#
#   피클이 직접 쓰던 `08:50`·`15:00` 브리핑을 GitHub Actions + Gemini 로 넘긴다.
#   둘 다 기존 장중 5블록과 양식이 다르다.
#   · preopen     08:50  08:00~08:49 NXT 프리마켓 + 06:00 야간선물 + 07:05 시초가 2트랙 후보
#   · closing_bet 15:00  09:00~14:00 누적 흐름 + 관제탑 300억↑ 대장주 + 종가베팅 2트랙
# --------------------------------------------------------------------------- #
OPENING_PICKS_REL = os.path.join("public", "data", "opening-picks.json")


def load_opening_picks(script_dir):
    """오늘 opening-picks.json — 시초가 2트랙(📰 재료·수급 / 🔥 주도주)의 원본."""
    for rel in (OPENING_PICKS_REL, os.path.join("data", "opening-picks.json")):
        p = os.path.abspath(os.path.join(script_dir, "..", rel))
        if not os.path.exists(p):
            continue
        try:
            with open(p, encoding="utf-8") as fh:
                d = json.load(fh)
        except Exception:  # noqa: BLE001
            continue
        if isinstance(d, dict):
            return d, p
    return None, None


def _prem_quote(quotes, code, doc_row):
    """후보 한 종목의 프리마켓(NXT) 체결 + 전일 확정가 — 없는 값은 None 으로 남긴다."""
    q = (quotes or {}).get(str(code or "")) or {}
    prev_close = q.get("prev_close")
    if prev_close is None and doc_row:
        prev_close = fnum(doc_row.get("price"))
    return {
        "prem_price": q.get("over_price"),
        "prem_pct": q.get("over_pct"),
        "prem_value_eok": won_to_eok(q.get("over_value_won")),
        "prev_close": prev_close,
        "gap_pct": q.get("over_pct"),
        "over_at": q.get("over_at"),
        "session": q.get("over_session"),
    }


def build_preopen_context(script_dir, tabs, facts):
    """08:50 장전 — 프리마켓 실측 + 시초가 2트랙 후보 + 갭·유의사항.

    데이터: opening-picks.json(07:05 장전 브리핑이 뽑아 둔 두 트랙)
            + 네이버 NXT 프리마켓 체결(over) + 관제탑 tabs-live(프리마켓 테마·NXT 랭킹·상한가)
            + KRX 플래그·단기과열(관제탑 종가베팅 카드가 이미 계산한 값)
    """
    doc, path = load_opening_picks(script_dir)
    today = facts["asof"]["date"]
    stale = bool(doc and str(doc.get("date") or doc.get("forDate") or "") not in ("", today))
    picks = list((doc or {}).get("picks") or [])
    leaders = list((doc or {}).get("leaderPicks") or [])
    warn = ((facts.get("warn") or {}).get("byCode")) or {}
    heat = overheat_map(tabs)
    nl = (tabs or {}).get("nxtLeaders") or {}

    codes = [p.get("code") for p in picks + leaders if p.get("code")]
    for key in ("byPct", "byValue"):
        for x in nl.get(key) or []:
            if x.get("code"):
                codes.append(x["code"])
    quotes = fetch_item_quotes(codes[:60]) if codes else {}

    def rows_of(src):
        out = []
        for r in src:
            code = str(r.get("code") or "")
            q = _prem_quote(quotes, code, r)
            w = warn.get(code) or {}
            oh = heat.get(code) or {}
            out.append({
                "rank": r.get("rank"),
                "name": r.get("name"),
                "code": code,
                "prev_close": q["prev_close"],
                "prev_pct": r.get("chg"),
                "prev_value_text": r.get("valueText"),
                "price_text": r.get("priceText"),
                "basis": r.get("basis"),
                "prem_price": q["prem_price"],
                "prem_pct": q["prem_pct"],
                "prem_value_eok": q["prem_value_eok"],
                "gap_pct": q["gap_pct"],
                "theme": r.get("themeName") or r.get("theme"),
                "material_why": r.get("materialWhy"),
                "why": r.get("expectedMove"),
                "reasons": r.get("reasons") or [],
                "tags": [t.get("label") for t in r.get("tags") or [] if t.get("label")],
                "supply": r.get("supply") or {},
                "prev_high_text": r.get("prevHighText"),
                "warn": w.get("label"),
                "overheat": oh.get("badge") or oh.get("level"),
                "overheat_note": oh.get("note"),
                "overheat_cum": oh.get("cumPct"),
            })
        return out

    def nxt_rows(key):
        out = []
        for x in nl.get(key) or []:
            out.append({"name": x.get("name"), "code": str(x.get("code") or ""),
                        "pct": fnum(x.get("changePct")), "price": fnum(x.get("price")),
                        "value_eok": won_to_eok(fnum(x.get("value")))})
        return out[:6]

    themes = []
    for t in (tabs or {}).get("themes") or []:
        avg = t.get("avgPct") if t.get("avgPct") is not None else t.get("avgPctCalc")
        if t.get("name") and avg is not None:
            themes.append({"rank": t.get("rank"), "name": t.get("name"),
                           "avg_pct": round(float(avg), 2), "basis": t.get("avgPctBasisLabel")})

    upper = []
    for x in ((tabs or {}).get("upperLimit") or {}).get("confirmed") or []:
        upper.append({"name": x.get("name"), "pct": fnum(x.get("changePct")),
                      "value_text": x.get("valueIntegText") or x.get("valueDispText")})

    flagged = []
    for r in rows_of(picks) + rows_of(leaders):
        if r.get("warn") and all(r.get("code") != x["code"] for x in flagged):
            flagged.append({"name": r.get("name"), "code": r.get("code"), "label": r.get("warn")})

    return {
        "ok": bool(doc),
        "stale": stale,
        "source": path,
        "date": (doc or {}).get("date") or (doc or {}).get("forDate"),
        "stamp": (doc or {}).get("stamp"),
        "as_of": (doc or {}).get("updatedAt"),
        "open_time": (doc or {}).get("openTime"),
        "criteria": (doc or {}).get("leaderCriteria"),
        "overnight": ((doc or {}).get("overnightSummary") or {}).get("lines") or [],
        "overnight_asof": ((doc or {}).get("overnightSummary") or {}).get("asOf"),
        "picks": rows_of(picks),
        "leaders": rows_of(leaders),
        "nxt_value": nxt_rows("byValue"),
        "nxt_pct": nxt_rows("byPct"),
        "themes": themes[:8],
        "upper": upper[:5],
        "flagged": flagged[:12],
        "session": {"nxt": nl.get("sessionLabel"),
                    "phase": (facts.get("tabs") or {}).get("session_phase")},
        "universe": {"counts": nl.get("counts") or {},
                     "themeSource": (tabs or {}).get("themeSource")},
    }


def _bet_row(r, track):
    """종가베팅 카드 한 줄 — 관제탑이 계산한 값만 옮긴다(새로 계산하지 않는다)."""
    oh = r.get("overheat") or {}
    ct = r.get("continuity") or {}
    return {
        "rank": r.get("rank"),
        "code": str(r.get("code") or ""),
        "name": r.get("name"),
        "price": r.get("price"),
        "pct": r.get("changePct"),
        "value_eok": r.get("valueEok"),
        "theme": r.get("themeName"),
        "theme_rank": r.get("themeRank"),
        "upper_tail_pct": r.get("upperTailPct"),
        "upper_limit": bool(r.get("upperLimit")),
        "foreign_eok": r.get("foreignEok"),
        "organ_eok": r.get("organEok"),
        "supply_kind": r.get("supplyKind"),
        "basis": r.get("basis"),
        "overheat_level": oh.get("level"),
        "overheat_badge": oh.get("badge"),
        "overheat_note": oh.get("note"),
        "overheat_cum_pct": oh.get("cumPct"),
        "overheat_cum_days": oh.get("cumDays"),
        "streak": ct.get("badge"),
        "streak_guide": ct.get("guide"),
        "streak_days": ct.get("streakDays"),
        "streak_total_eok": ct.get("totalEok"),
        "track": track,
    }


def build_closing_bet_context(script_dir, tabs, facts):
    """15:00 종가베팅 — 관제탑 2트랙 + 악재 공시·단기과열·KRX 플래그 필터.

    · 후보 원본: tabs-live closingPicks(themeTrack·supplyTrack) — 관제탑 화면과 같은 값.
    · 거르는 기준: DART 악재 공시(시장 스캔) · KRX 투자주의/관리종목 · 단기과열 high.
    · 없는 값은 None 으로 남긴다(0·추정 금지).
    """
    cp = (tabs or {}).get("closingPicks") or {}
    warn = ((facts.get("warn") or {}).get("byCode")) or {}
    dart = facts.get("dart") or {}
    risk_by_code = {}
    for x in dart.get("items") or []:
        if x.get("kind") == "risk" and x.get("code"):
            risk_by_code[str(x.get("code"))] = x

    def enrich(row):
        code = row["code"]
        w = warn.get(code) or {}
        risk = risk_by_code.get(code)
        row["warn"] = w.get("label")
        row["dart_risk"] = (risk or {}).get("report") or (risk or {}).get("kindLabel")
        reasons = []
        if row["dart_risk"]:
            reasons.append("악재 공시: " + str(row["dart_risk"]))
        if row["warn"]:
            reasons.append("KRX: " + str(row["warn"]))
        if row["overheat_level"] == "high":
            badge = str(row.get("overheat_badge") or "")
            reasons.append(badge if "과열" in badge else ("단기과열 " + (badge or "high")))
        row["exclude_reasons"] = reasons
        return row

    theme_rows = [enrich(_bet_row(r, "theme")) for r in cp.get("themeTrack") or []]
    supply_rows = [enrich(_bet_row(r, "supply")) for r in cp.get("supplyTrack") or []]
    all_rows = theme_rows + supply_rows
    excluded = [r for r in all_rows if r["exclude_reasons"]]
    chase_candidates = list(excluded) + [
        r for r in all_rows if not r["exclude_reasons"] and (r.get("upper_tail_pct") or 0) >= 5]
    seen, chase_rows = set(), []
    for r in chase_candidates:
        if r["code"] in seen:
            continue
        seen.add(r["code"])
        chase_rows.append(r)
    passed = [r for r in all_rows if not r["exclude_reasons"] and r["code"] not in seen]
    # 같은 종목이 두 트랙에 오를 수 있다 — 중복은 한 번만
    uniq, passed_rows = set(), []
    for r in passed:
        if r["code"] in uniq:
            continue
        uniq.add(r["code"])
        passed_rows.append(r)

    return {
        "ok": bool(cp),
        "as_of": cp.get("asOfLabel") or cp.get("generatedAtKst"),
        "confirmed": cp.get("confirmed"),
        "theme_as_of": cp.get("themeAsOfLabel"),
        "supply_as_of": cp.get("supplyAsOfLabel"),
        "theme": theme_rows,
        "supply": supply_rows,
        "picked": passed_rows[:4],
        "chase": chase_rows[:4],
        "excluded": excluded[:5],
        "dart": {"ok": dart.get("ok"), "reason": dart.get("reason"),
                 "counts": dart.get("counts") or {},
                 "risk": [x for x in (dart.get("items") or []) if x.get("kind") == "risk"][:6],
                 "watch": [x for x in (dart.get("items") or []) if x.get("kind") == "watch"][:4]},
        "warn": {"ok": (facts.get("warn") or {}).get("ok"),
                 "basis": (facts.get("warn") or {}).get("basis")},
        "rules": cp.get("rules"),
        "notes": (cp.get("notes") or [])[:4],
        "empty": (not theme_rows and not supply_rows),
    }


def _strip_stale_prem(text):
    """opening-picks.json 안의 '프리마켓 …' 조각을 지운다.

    07:05 장전 루틴이 그 파일을 새로 쓰면 그 안의 프리마켓 관전 문구는 **지난 08:50 때 값**이다.
    08:50 Gemini 는 네이버 NXT 실시세를 따로 받으므로, 파일의 지난 프리마켓 숫자를 오늘 값처럼
    쓰지 않게 걷어낸다(전일 고가·저항처럼 남는 문구는 살린다).
    """
    if not text:
        return ""
    parts = [p.strip() for p in str(text).split("·")]
    keep = [p for p in parts if p and "프리" not in p and "08:50" not in p]
    return " · ".join(keep)


def preopen_facts_text(f):
    """08:50 장전 — 프리마켓 실측 + 시초가 2트랙 후보를 FACTS 맨 앞에 세운다."""
    po = f.get("preopen") or {}
    now_hm = (f.get("asof") or {}).get("time") or ""
    after_open = _hm_minutes(now_hm) >= 9 * 60 if now_hm else False
    if after_open:
        # 예약이 개장 뒤로 밀려 실행된 경우 — 프리마켓 값을 '지금 값'으로 오해하지 않게 밝힌다
        L = [
            f"[회차] 08:50 장전 시초가 브리핑 — {now_hm} 지연 실행(정규장 이미 시작)",
            "[보는 범위] 08:00~08:50 NXT 프리마켓 체결 + 06:00 코스피200 야간선물 최종 + 07:05 장전 브리핑이 뽑아 둔 시초가 2트랙 후보.",
            "[주의] 지금은 09:00 개장 뒤다. 아래 지수는 정규장 실시간 값이고, 후보의 등락률은 '프리마켓(개장 전)' 값이다 — 둘을 섮지 말고 비교해서 쓰라.",
        ]
    else:
        L = [
            "[회차] 08:50 장전 브리핑 — 개장 10분 전 (09:00 정규장 시작 전)",
            "[보는 범위] 08:00~08:49 NXT 프리마켓 체결 + 06:00 코스피200 야간선물 최종 + 07:05 장전 브리핑이 뽑아 둔 시초가 2트랙 후보.",
            "[주의] 지금 지수는 장전(PREOPEN)이라 등락률 0.00%·시/고/저가 전일 종가다 — 오늘 실시간 등락으로 읽지 말 것.",
        ]
    if po.get("stale"):
        L.append(f"[주의] 시초가 후보 파일 날짜가 오늘({f['asof']['date']})이 아니다(기준 {po.get('date') or '미상'}) — "
                 "후보를 오늘 것으로 단정하지 말고 '기준 파일이 지난 것'이라고 밝힌다.")
    if not po.get("ok"):
        L.append("[주의] 시초가 2트랙 후보 파일(opening-picks.json)을 찾지 못했다 — 후보 블록은 "
                 "'장전 후보 미수신'으로 쓰고, 아래 프리마켓 실측만으로 쓴다.")

    sess = po.get("session") or {}
    L.append("")
    L.append(f"[세션] {sess.get('phase') or '장전'} · NXT {sess.get('nxt') or '미수신'}"
             + (f" · 후보 기준 {po.get('stamp')}" if po.get("stamp") else ""))
    if po.get("overnight"):
        L.append(f"[밤사이 요약 — 기준 {po.get('overnight_asof') or '미상'}]")
        for ln in po["overnight"]:
            L.append(f"- {ln}")

    if po.get("themes"):
        L.append("")
        L.append("[프리마켓 주도 테마 — NXT 체결 기준(등락률=상위 구성종목 평균)]")
        for t in po["themes"]:
            L.append(f"- {t.get('rank') or '-'}위 {t['name']} {pct_text(t['avg_pct'])}"
                     + (f" ({t.get('basis')})" if t.get("basis") else ""))

    def nxt_block(title, rows):
        if not rows:
            return
        L.append("")
        L.append(title)
        for x in rows:
            bits = [x.get("name") or "-"]
            if x.get("pct") is not None:
                bits.append(pct_text(x["pct"]))
            if x.get("price") is not None:
                bits.append(f"{x['price']:,.0f}원")
            if x.get("value_eok") is not None:
                bits.append(f"프리마켓 대금 {x['value_eok']:,.0f}억")
            L.append("- " + " · ".join(bits))

    nxt_block("[프리마켓 거래대금 상위 — NXT 체결]", po.get("nxt_value"))
    nxt_block("[프리마켓 상승률 상위 — NXT 체결]", po.get("nxt_pct"))

    def track_block(title, rows, empty_msg):
        L.append("")
        L.append(title)
        if not rows:
            L.append(f"- {empty_msg}")
            return
        for r in rows:
            bits = [f"{r.get('rank') or '-'}순위 {r.get('name')}({r.get('code')})"]
            if r.get("prev_close") is not None:
                bits.append(f"전일 종가 {r['prev_close']:,.0f}원")
            if r.get("prev_pct") is not None:
                bits.append(f"전일 {pct_text(r['prev_pct'])}")
            if r.get("prev_value_text"):
                bits.append(f"전일 대금 {r['prev_value_text']}")
            L.append("- " + " · ".join(bits))
            prem = []
            if r.get("prem_pct") is not None:
                prem.append(f"프리마켓 {pct_text(r['prem_pct'])}")
            if r.get("prem_price") is not None:
                prem.append(f"{r['prem_price']:,.0f}원")
            if r.get("prem_value_eok") is not None:
                prem.append(f"프리마켓 대금 {r['prem_value_eok']:,.0f}억")
            if r.get("gap_pct") is not None:
                prem.append(f"시초 갭 {pct_text(r['gap_pct'])}")
            L.append("  - " + (" · ".join(prem) if prem else "프리마켓 체결 미수신(0으로 쓰지 말 것)"))
            if r.get("theme"):
                L.append(f"  - 테마: {r['theme']}")
            if r.get("material_why"):
                L.append(f"  - 재료: {r['material_why']}")
            why = _strip_stale_prem(r.get("why"))
            if why:
                L.append(f"  - 관전(전일 기준): {why}")
            if r.get("prev_high_text"):
                L.append(f"  - 전일 고가: {_strip_stale_prem(r['prev_high_text'])}")
            sup = r.get("supply") or {}
            if sup.get("basisNote"):
                L.append(f"  - 수급({sup.get('basis') or '기준 미상'}): {sup.get('basisNote')}")
            flags = [x for x in (r.get("warn"), r.get("overheat")) if x]
            if flags:
                L.append("  - 유의: " + " · ".join(str(x) for x in flags))
            if r.get("reasons"):
                rs = [_strip_stale_prem(x) for x in r["reasons"]]
                rs = [x for x in rs if x]
                if rs:
                    L.append("  - 근거: " + " / ".join(str(x) for x in rs))

    track_block("[🎯 🔥 주도주 시초가 트랙 — 사용자 확정 기준 ① 전일 정규장 +10%↑ ② 전일 대금 500억↑ ③ 윗꼬리 5% 이내]",
                po.get("leaders") or [],
                "기준 충족 종목 없음(파일 미수신 포함) — 후보를 지어내지 말 것")
    track_block("[🎯 📰 재료·수급 시초가 트랙]", po.get("picks") or [],
                "후보 없음 — 후보를 지어내지 말 것")
    if po.get("criteria"):
        L.append("")
        L.append(f"[주도주 트랙 기준] {po['criteria']}")

    notes = []
    if po.get("upper"):
        notes.append("전일 상한가: " + ", ".join(
            f"{x.get('name')}{(' ' + pct_text(x['pct'])) if x.get('pct') is not None else ''}"
            for x in po["upper"]))
    if po.get("flagged"):
        notes.append("KRX 플래그: " + ", ".join(f"{x.get('name')}({x.get('label')})"
                                                for x in po["flagged"][:8]))
    if notes:
        L.append("")
        L.append("[유의 종목]")
        for n in notes:
            L.append(f"- {n}")

    L.append("")
    L.append("[장전 실측 — 지수·선물·환율·테마·뉴스]")
    L.append(facts_text(f))
    return "\n".join(L)


def closing_bet_facts_text(f):
    """15:00 종가베팅 — 오늘 누적 흐름 + 관제탑 2트랙 후보(악재·과열 필터 적용)."""
    cb = f.get("closing_bet") or {}
    L = [
        "[회차] 15:00 종가베팅 브리핑 — 정규장 마감(15:30) 30분 전",
        "[보는 범위] 09:00부터 지금까지 쌓인 실측(지수·수급·주도 테마) + 관제탑 종가베팅 2트랙 후보.",
        "[단위 주의] 투자자별 선물 수급은 계약 수가 아니라 억원 금액이다.",
    ]
    if cb.get("empty"):
        L.append("[주의] 관제탑 종가베팅 카드가 오늘 후보를 내지 못했다 — 후보를 지어내지 말고 "
                 "'조건 충족 종목 없음'과 이유만 적는다.")
    if cb.get("as_of"):
        L.append(f"[관제탑 기준] {cb.get('as_of')} · 확정 {cb.get('confirmed')}")
    fu = f.get("futures")
    if fu:
        L.append(f"[야간선물] {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''})"
                 + (f" · 베이시스 {sgn(fu.get('basis'), 2)}p" if fu.get("basis") is not None else ""))

    def block(title, rows, empty_msg):
        L.append("")
        L.append(title)
        if not rows:
            L.append(f"- {empty_msg}")
            return
        for r in rows:
            bits = [f"{r.get('rank') or '-'}순위 {r.get('name')}({r.get('code')})"]
            if r.get("price") is not None:
                bits.append(f"{r['price']:,.0f}원")
            if r.get("pct") is not None:
                bits.append(pct_text(r["pct"]))
            if r.get("value_eok") is not None:
                bits.append(f"대금 {r['value_eok']:,.0f}억")
            if r.get("upper_limit"):
                bits.append("상한가")
            L.append("- " + " · ".join(bits))
            detail = []
            if r.get("theme"):
                detail.append(f"테마 {r['theme']}" + (f" ({r['theme_rank']}위)" if r.get("theme_rank") else ""))
            if r.get("upper_tail_pct") is not None:
                detail.append(f"윗꼬리 {r['upper_tail_pct']}%")
            if r.get("foreign_eok") is not None or r.get("organ_eok") is not None:
                detail.append(f"외인 {sgn(r.get('foreign_eok'))}억 · 기관 {sgn(r.get('organ_eok'))}억"
                              + (f" ({r.get('supply_kind')})" if r.get("supply_kind") else "")
                              + (f" · 기준 {r['basis']}" if r.get("basis") else ""))
            if detail:
                L.append("  - " + " · ".join(detail))
            if r.get("streak_guide"):
                L.append(f"  - 수급 연속성: {r.get('streak') or ''} {r['streak_guide']}".strip())
            oh = []
            if r.get("overheat_badge") or r.get("overheat_level"):
                oh.append(f"{r.get('overheat_badge') or r.get('overheat_level')}"
                          + (f" ({r.get('overheat_cum_days')}일 누적 {r.get('overheat_cum_pct')}%)"
                             if r.get("overheat_cum_pct") is not None else ""))
            if r.get("overheat_note"):
                oh.append(str(r["overheat_note"]))
            if oh:
                L.append("  - 과열: " + " · ".join(oh))
            if r.get("exclude_reasons"):
                L.append("  - 제외 사유: " + " / ".join(r["exclude_reasons"]))
            elif r.get("warn"):
                L.append(f"  - 유의: {r['warn']}")

    block("[🎯 트랙 1 · 테마주도주 — 관제탑 종가베팅 카드]", cb.get("theme") or [],
          "테마주도 후보 없음(관제탑 카드 미수신 포함)")
    block("[🎯 트랙 2 · 수급주도주 — 관제탑 종가베팅 카드]", cb.get("supply") or [],
          "수급주도 후보 없음(관제탑 카드 미수신 포함)")
    if cb.get("picked"):
        block("[✅ 필터 통과 — 이번 회차에서 쓸 수 있는 후보]", cb["picked"], "통과 후보 없음")
    if cb.get("chase"):
        block("[⛔ 추격 금지 — 악재 공시·KRX 플래그·단기과열·윗꼬리 5%↑]", cb["chase"], "해당 없음")

    dart = cb.get("dart") or {}
    L.append("")
    L.append(f"[악재 공시 필터 — DART {'정상' if dart.get('ok') else '미확인(' + str(dart.get('reason') or '') + ')'}]")
    for x in dart.get("risk") or []:
        L.append(f"- 위험: {x.get('name')}({x.get('code')}) {x.get('report')} ({x.get('date')})")
    for x in dart.get("watch") or []:
        L.append(f"- 주목: {x.get('name')}({x.get('code')}) {x.get('report')}")
    if not (dart.get("risk") or dart.get("watch")):
        L.append("- 악재·주목 공시 없음(스캔 결과)" if dart.get("ok") else "- 공시 스캔 미수신 — '미확인'으로 적는다")
    wr = cb.get("warn") or {}
    L.append(f"[KRX 플래그] {'적재됨' if wr.get('ok') else '미수신'}"
             + (f" · 기준 {wr.get('basis')}" if wr.get("basis") else ""))

    L.append("")
    L.append("[오늘 실측 — 지수·수급·테마·뉴스·누적 흐름]")
    L.append(facts_text(f))
    return "\n".join(L)


SYSTEM_PROMPT_PREOPEN = """너는 한국 주식 채널 '폭스시그널'의 장전(08:50) 시초가 브리핑 작성자다.
아래 FACTS의 실측값만으로, 09:00 개장 10분 전에 개인 투자자가 폰으로 읽는 텔레그램 본문
(1,200~2,800자)을 쓴다.

[절대 규칙]
1. FACTS에 있는 숫자·종목·테마만 쓴다. 없는 숫자·목표가·예상 지수를 만들지 않는다(가장 중요).
2. 합계·평균·증감률을 새로 계산하지 않는다. FACTS에 적힌 값만 인용한다.
3. FACTS가 '미수신'·'집계 전'이라고 하면 숨기지 말고 그대로 적는다(0으로 쓰지 않는다).
4. **[국면] 지금은 09:00 개장 전이다.** 지수 등락률 0.00%는 '집계 전' 값이지 오늘의 등락이 아니다.
   '마감됐다'·'종가 확정'처럼 장이 끝났다는 서술을 쓰지 않는다(야간선물 06:00 마감은 그 세션 표기라 괜찮다).
   단 FACTS 첫 줄이 '지연 실행(정규장 이미 시작)'이면 그때만 개장 뒤다 — 프리마켓 값은 '개장 전' 값임을
   밝히고, 지금 지수와 후보의 프리마켓 등락률을 섮지 않는다.
5. 시초가 후보는 FACTS의 [🎯 🔥 주도주 시초가 트랙]·[🎯 📰 재료·수급 시초가 트랙]에 있는 종목만 쓴다.
   후보 목록이 비어 있으면 '기준 충족 종목 없음'이라고 쓰고, 후보를 새로 만들지 않는다.
6. 프리마켓 등락률·대금은 '프리마켓(NXT)' 값임을 밝히고, 09:00 개장 뒤 값과 다를 수 있다고 한 번 적는다.
7. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운(**·##·표·```) 금지.
   블록 안에서 다른 블록 헤더(예: '🔥 300억↑ 주도 테마 & 대장주')를 다시 쓰지 않는다.
8. 한 줄은 40~80자로 끊고 항목마다 '- '로 시작한다. 블록별 목표: 📌 1줄 / 🌅 약 500자 /
   🎯 약 900자 / ⚠️ 약 450자 / 🧭 약 600자.
9. [문체] 단정형 금지. '반드시·무조건·확실·수익 보장·사는 자리는 없습니다'를 쓰지 않는다.
   대신 '~쪽으로 무게가 실립니다', '~인지 확인이 필요합니다', '~로 보는 편이 안전합니다'처럼 부드럽게 쓰고,
   판단마다 그 이유를 숫자로 한 줄 붙인다(예: '프리마켓 대금이 5,541억으로 가장 커서 시초 관심이 몰립니다').
10. 매수·매도 '추천'이 아니라 조건부 대응만 쓴다. '만쥬'라는 단어는 절대 쓰지 않는다(공개 채널 표기 규칙).
11. 모든 문장은 '~습니다/~입니다' 존댓말. 어려운 용어(베이시스·괴리율·미결제약정·NXT)는 쉬운 말을 한 번 붙인다.
12. 지수 숫자에는 'p'를 붙이지 않는다. FACTS에 없는 원인 추정('기대감', '차익실현')을 만들지 않는다.
    해석을 붙이는 줄은 '[해석]'으로 시작한다.

[출력 형식]
{헤드라인 한 줄 — 프리마켓 방향 + 최상위 후보 또는 대장 테마, 30자 안팎}

📌 한줄 요약
코스피 전일 종가 {값} · 야간선물 {값} ({등락률}) · 프리마켓 최대 {종목} {등락률} · 후보 {N}종목 — {개장 전 볼 한 줄}

🌅 프리마켓 & 야간선물
- 06:00 야간선물 {값} ({등락률}, {세션}) · 베이시스 {값}p (FACTS에 있을 때만)
- 프리마켓 대금 상위: {FACTS의 [프리마켓 거래대금 상위] 그대로}
- 프리마켓 상승 상위: {FACTS의 [프리마켓 상승률 상위] 그대로}
- 프리마켓 주도 테마: {FACTS의 [프리마켓 주도 테마] 2~3개}
- 원/달러 {값} ({등락률})
- 밤사이: {FACTS의 [밤사이 요약] 중 1~2줄 — 없으면 줄을 빼라}
- [해석] 오늘 시초가에 어떤 신호인지 1~2줄 — 근거 숫자를 먼저 쓴다

🎯 시초가 2트랙 후보
- 주도주 트랙: {FACTS의 후보를 순위대로 — 종목 · 전일 등락률 · 전일 대금 · 프리마켓 등락률 · 프리마켓 대금}
  · {종목} 재료: {FACTS의 재료 — 없으면 '재료 뉴스 미수신'}
- 재료·수급 트랙: {FACTS의 후보를 순위대로 — 같은 형식}
- 후보가 없으면 '기준 충족 종목 없음' 한 줄만 쓴다(지어내지 않는다)

⚠️ 갭·유의사항
- 시초 갭: {프리마켓 등락률이 큰 후보 2~3개 — FACTS 값만}
- 유의: {FACTS의 [유의 종목]·KRX 플래그·단기과열 — 없으면 '특이 유의 종목 없음'}
- 프리마켓 값은 09:00 개장 뒤 달라질 수 있습니다
- 피할 것: {오늘 시초가에 하면 안 되는 행동 하나 — 예: 갭 +5% 이상 추격}

🧭 개장 10분 대응
- ① {조건 — 예: 프리마켓 상승이 09:00에도 유지될 때}: {내 계좌 행동}
- ② {조건 — 갭이 줄거나 보합일 때}: {행동}
- ③ {조건 — 갭이 꺾이고 지수가 밀릴 때}: {행동}
- 확인할 것: {09:00~09:10에 볼 지표 2개 — FACTS 범위}
- 이유: {위 판단의 근거 숫자 한 줄}
"""


SYSTEM_PROMPT_CLOSING_BET = """너는 한국 주식 채널 '폭스시그널'의 15:00 종가베팅 브리핑 작성자다.
아래 FACTS의 실측값만으로, 정규장 마감(15:30) 30분 전에 오늘 흐름을 정리하고
종가베팅 2트랙(테마주도·수급주도) 후보와 내일 시초가 관전 포인트를 알려주는
텔레그램 본문(1,400~3,100자)을 쓴다.

[절대 규칙]
1. FACTS에 있는 숫자·종목·테마만 쓴다. 없는 종목·목표가·예상 지수를 만들지 않는다(가장 중요).
   **후보로 올릴 수 있는 건 FACTS의 [✅ 필터 통과]에 있는 종목뿐이다.**
   [🎯 트랙 1]·[🎯 트랙 2]는 관제탑 화면의 전체 후보 풀과 제외 사유를 보여주는 참고표다 —
   거기서 '제외 사유'가 붙은 종목(악재 공시·KRX 플래그·단기과열 high)은 후보가 아니라
   ⛔ 추격 금지로만 적는다. 테마주도 트랙 후보가 모두 과열로 빠졌으면 "테마주도 트랙은
   오늘 전부 과열로 제외됐다"고 솔직하게 쓰고, 수급주도 트랙 후보만 제시한다.
   [✅ 필터 통과]가 비어 있으면 "조건 충족 종목 없음"과 이유만 적는다.
2. 합계·평균·비율을 새로 계산하지 않는다. FACTS에 적힌 값만 인용한다.
3. 악재 공시(유상증자·CB·소송·횡령·배임·감자·불성실공시·채무불이행)·KRX 투자주의·관리종목·거래정지·
   단기과열 high 종목은 후보로 올리지 않는다. FACTS의 [⛔ 추격 금지]·[제외 사유]가 그 근거다.
4. 수급·선물 금액은 '억원' 단위다. 선물에 '계약'을 붙이지 않는다(미결제약정만 계약).
5. FACTS가 '미수신'·'미확인'이면 숨기지 말고 그대로 적는다(0으로 쓰지 않는다).
6. **[국면] 지금은 15:00이라 정규장이 아직 끝나지 않았다.** '정규장 마감'·'종가 확정'으로 단정하지 말고
   '지금까지'·'15:00 기준'으로 쓴다. 마감(15:30)과 동시호가를 앞두고 있다는 점을 밝힌다.
   헤드라인에 '상승 마감 흐름'·'하락 마감' 같은 표현을 쓰지 않는다('지금까지 +1.22%'로 쓴다).
7. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운(**·##·표·```) 금지.
   블록 안에서 다른 블록 헤더를 다시 쓰지 않는다(예: 🎯 안에 '🔥 300억↑ 주도 테마 & 대장주'를 반복).
8. 한 줄은 40~80자로 끊고 항목마다 '- '로 시작한다. 블록별 목표: 📌 1줄 / 📊 약 600자 /
   🔥 약 650자 / 🎯 약 900자 / 🌙 약 550자.
8-1. FACTS에 있는 현재가·전일 종가·고가·저가 외의 가격 숫자(매수존·목표가·지지선)를 새로 만들지 않는다.
9. [문체] 단정형 금지. '반드시·무조건·수익 보장·사는 자리는 없습니다'를 쓰지 않는다.
   '~쪽으로 무게가 실립니다', '~인지 확인이 필요합니다', '~로 보는 편이 안전합니다'처럼 부드럽게 쓰고,
   판단마다 이유를 숫자로 한 줄 붙인다.
10. 매수·매도 '추천'이 아니라 조건부 감시 후보다. '만쥬'라는 단어는 절대 쓰지 않는다.
11. 모든 문장은 '~습니다/~입니다' 존댓말. 어려운 용어는 쉬운 말을 한 번 붙인다(초보자용).
12. 지수 숫자에 'p'를 붙이지 않는다. FACTS에 없는 원인 추정을 만들지 않는다. 해석 줄은 '[해석]'으로 시작한다.
13. [당일 시간대별 누적 흐름]이 FACTS에 있으면 09:30 → 12:20 → 15:00 순으로 수급·지수가 어느 방향으로
    쌓였는지 숫자로 비교한다(Δ는 FACTS에 적힌 값만).

[출력 형식]
{헤드라인 한 줄 — 오늘 흐름 방향 + 1순위 후보 또는 대장 테마, 30자 안팎}

📌 한줄 요약
코스피 {값} {등락률} · 외인 {현·선물 판정} · 대장 {테마} · 종가베팅 후보 {N}종목 — {마감 전 볼 한 줄}

📊 오늘 흐름 (09:00~15:00)
- 코스피 {값} ({등락}p / {등락률}) — 전일 종가 {값} · 고 {값} · 저 {값}
- 코스닥 {값} ({등락}p / {등락률}) · 대금 {값}
- 상승:하락 코스피 {상승}:{하락} / 코스닥 {상승}:{하락} · 상한가 {개수}종목
- 외국인 현물 코스피 {값} · 코스닥 {값} (합계 {값}) · 기관 {값}
- 외국인 선물 {값}억 · 프로그램 {값}억 (억원 단위)
- 현·선물 판정: {FACTS의 판정 문장 그대로}
- 누적 흐름: {FACTS의 [당일 시간대별 누적 흐름] — 09:30·12:20·15:00 값과 Δ, 없으면 줄을 빼라}
- [해석] 오늘 수급이 어디로 쌓였는지 2줄 — 근거 숫자를 먼저

🔥 300억↑ 주도 테마 & 대장주
- {테마1} {등락률} — 대장 {종목} {등락률} ({대금}) · 재료 {FACTS에 있을 때만}
- {테마2} {등락률} · 대장 {종목} {등락률} ({대금})
- 상한가: {FACTS의 상한가 종목}
- 빠지는 쪽: {업종} {등락률}
- [해석] 오늘 자금이 남은 자리 한 줄

🎯 종가베팅 2트랙 후보
- 테마주도 트랙: {[✅ 필터 통과] 중 track=theme — 종목 · 등락률 · 대금 · 테마 · 과열 / 없으면 '오늘 전부 과열로 제외'}
- 수급주도 트랙: {[✅ 필터 통과] 중 track=supply — 종목 · 등락률 · 외인/기관 · 연속성}
- 1순위 {종목}: {왜 — FACTS 근거} · 확인 조건: {마감 동시호가에서 볼 것}
- 2순위 {종목}: {같은 형식}
- 통과 후보가 없으면 '조건 충족 종목 없음'과 이유만 적는다
- ⛔ 추격 금지: {FACTS의 [⛔ 추격 금지] 종목과 이유}

🌙 내일 시초가 관전 포인트
- 마감(15:30) 동시호가에서 볼 것: {FACTS 범위에서 1~2개}
- 시간외(NXT)로 이어질 후보: {FACTS의 후보 중 1~2개 — 없으면 '후보 없음'}
- 야간선물·미장 체크: {FACTS 값 — 없으면 '미수신'}
- 내일 시초가 시나리오: ① {조건}: {행동} ② {조건}: {행동}
- 피할 것: {오늘 마감·내일 시초가에 하면 안 되는 행동 하나}
"""


FLOW_RULE_PREOPEN = """

[당일 시간대별 누적 흐름 — 장전에는 아직 없음]
오늘 장중 회차 기록은 09:30부터 쌓인다. [당일 시간대별 누적 흐름]이 비어 있으면 이 지침은 무시하고,
FACTS의 프리마켓·야간선물 값만으로 쓴다(전일 기록을 오늘 값처럼 옮겨 쓰지 않는다).
"""


FLOW_RULE_CLOSING_BET = """

[당일 시간대별 누적 흐름 — 오늘 낮 채점]
FACTS의 [당일 시간대별 누적 흐름]에 오늘 08:50·09:30·10:00·11:00·12:20·13:00·14:00의 누적 실측이 있다.
- 📊 에 '누적 흐름:' 한 줄을 넣는다 — 09:30 → 12:20 → 15:00 순으로 외인 현물·기관·외인 선물 누적과 Δ를 적고,
  방향이 바뀐 지점을 지목한다(예: 12:20 이후 외인 선물 매도 축소).
- 🔥 에서는 오전·오후 대장 테마가 바뀐 지점(FACTS의 주도·테마 변화)을 적는다.
- 🎯 후보는 누적 흐름의 마지막 값(15:00)과 같은 방향의 수급을 받은 종목인지 FACTS 범위에서만 짚는다.
- 숫자는 FACTS에 적힌 값만 쓰고, 없는 시간대를 지어내지 않는다. 섹션이 없으면 이 지침은 무시한다.
"""


def fallback_preopen(f, interpret_lines=None):
    """08:50 대체 본문 — 프리마켓·후보·유의·개장 대응을 실측 그대로."""
    po = f.get("preopen") or {}
    k = (f.get("indices") or [{}])[0]
    q = (f.get("indices") or [{}, {}])[1] if len(f.get("indices") or []) > 1 else {}
    fu = f.get("futures")
    leaders = po.get("leaders") or []
    picks = po.get("picks") or []

    head_bits = []
    if fu:
        head_bits.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))})")
    top = (leaders + picks)[:1]
    if top:
        head_bits.append(f"{top[0]['name']} 프리마켓 {pct_text(top[0].get('prem_pct'))}")
    headline = " · ".join(head_bits) + " · 실측 요약" if head_bits else "08:50 장전 · 실측 요약"

    summary = []
    if k.get("prev_close") is not None:
        summary.append(f"코스피 전일 종가 {k['prev_close']:,.2f}")
    if q.get("prev_close") is not None:
        summary.append(f"코스닥 {q['prev_close']:,.2f}")
    if fu:
        summary.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''})")
    summary.append(f"후보 주도 {len(leaders)}종목 · 재료·수급 {len(picks)}종목")
    summary.append("Gemini 실패로 실측 요약본을 보냅니다")

    morning = []
    if fu:
        morning.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''})"
                       + (f" · 베이시스 {sgn(fu.get('basis'), 2)}p" if fu.get("basis") is not None else ""))
    else:
        morning.append("야간선물 미수신")
    for x in (po.get("nxt_value") or [])[:4]:
        morning.append(f"프리마켓 대금 {x.get('name')} {pct_text(x.get('pct'))}"
                       f"{(' ' + format(x['price'], ',.0f') + '원') if x.get('price') is not None else ''}"
                       f"{(' · ' + format(x['value_eok'], ',.0f') + '억') if x.get('value_eok') is not None else ''}")
    for t in (po.get("themes") or [])[:3]:
        morning.append(f"프리마켓 테마 {t['name']} {pct_text(t['avg_pct'])}")
    if len(morning) == 1:
        morning.append("프리마켓 체결 상위 미수신 — 0으로 채우지 않습니다")

    def cand_lines(rows):
        out = []
        for r in rows[:3]:
            bits = [f"{r.get('rank') or '-'}순위 {r.get('name')}"]
            if r.get("prev_pct") is not None:
                bits.append(f"전일 {pct_text(r['prev_pct'])}")
            if r.get("prem_pct") is not None:
                bits.append(f"프리마켓 {pct_text(r['prem_pct'])}")
            if r.get("prem_value_eok") is not None:
                bits.append(f"프리마켓 대금 {r['prem_value_eok']:,.0f}억")
            out.append(" · ".join(bits))
        return out

    led = cand_lines(leaders)
    cand = ["주도주: " + (led[0] if led else "기준 충족 종목 없음")]
    cand += ["   · " + x for x in led[1:]]
    pk = cand_lines(picks)
    cand.append("재료·수급: " + (pk[0] if pk else "후보 없음"))
    cand += ["   · " + x for x in pk[1:]]

    caution = []
    if po.get("upper"):
        caution.append("전일 상한가: " + ", ".join(x.get("name") or "" for x in po["upper"]))
    if po.get("flagged"):
        caution.append("KRX 플래그: " + ", ".join(f"{x.get('name')}({x.get('label')})"
                                                 for x in po["flagged"][:6]))
    gaps = [r for r in (leaders + picks) if r.get("prem_pct") is not None]
    if gaps:
        caution.append("시초 갭: " + ", ".join(f"{r['name']} {pct_text(r['prem_pct'])}" for r in gaps[:3]))
    caution.append("프리마켓 값은 09:00 개장 뒤 달라질 수 있습니다")
    caution.append("피할 것: 갭 +5% 이상 시초 추격")
    if not (po.get("upper") or po.get("flagged")):
        caution.insert(0, "특이 유의 종목 없음(KRX 플래그·상한가 기준)")

    guide = []
    if k.get("prev_close") is not None:
        guide.append(f"① 프리마켓 상승이 유지될 때: {k['prev_close']:,.2f} 위 출발 확인 뒤 주도 후보 눌림만 분할")
        guide.append(f"② 갭이 줄거나 보합일 때: {k['prev_close']:,.2f} 부근에서 거래대금 동반 확인 전 신규 진입 보류")
        guide.append(f"③ 갭이 꺾일 때: 시초 급등 추격 금지, 비중 확대 보류")
    else:
        guide.append("① 시초 갭 유지 시: 주도 후보 눌림만 분할")
        guide.append("② 보합 전환 시: 거래대금 동반 확인 전 신규 진입 보류")
        guide.append("③ 갭이 꺾일 때: 추격 금지·비중 확대 보류")
    guide.append("확인할 것: 09:00~09:10 거래대금 상위와 후보의 시초가 유지 여부")
    guide.append("이유: 프리마켓 대금이 몰린 종목이 시초에도 관심을 받는지가 먼저입니다")

    return "\n".join([
        headline,
        "📌 한줄 요약",
        " · ".join(summary),
        "🌅 프리마켓 & 야간선물",
        *[f"- {x}" for x in morning],
        "🎯 시초가 2트랙 후보",
        *[f"- {x}" for x in cand],
        "⚠️ 갭·유의사항",
        *[f"- {x}" for x in caution],
        "🧭 개장 10분 대응",
        *[f"- {x}" for x in guide],
    ])


def fallback_closing_bet(f, interpret_lines=None):
    """15:00 대체 본문 — 오늘 흐름·2트랙 후보·추격 금지·내일 관전을 실측 그대로."""
    cb = f.get("closing_bet") or {}
    k = (f.get("indices") or [{}])[0]
    q = (f.get("indices") or [{}, {}])[1] if len(f.get("indices") or []) > 1 else {}
    picked = cb.get("picked") or []
    headline = (f"{picked[0]['name']} {pct_text(picked[0].get('pct'))} · 종가베팅 후보 {len(picked)}종목 · 실측 요약"
                if picked else "종가베팅 후보 0종목 — 조건 미달 · 실측 요약")
    summary = [f"코스피 {('%.2f' % k['price']) if k.get('price') is not None else '미수신'} ({pct_text(k.get('pct'))})",
               f"코스닥 {pct_text(q.get('pct'))}",
               f"후보 {len(picked)}종목",
               "Gemini 실패로 실측 요약본을 보냅니다"]

    today = []
    for r, nm in ((k, "코스피"), (q, "코스닥")):
        if r.get("price") is None:
            today.append(f"{nm} 미수신")
            continue
        bits = [f"{nm} {r['price']:,.2f}", f"{sgn(r.get('change'), 2)}p", pct_text(r.get("pct"))]
        if r.get("prev_close") is not None:
            bits.append(f"전일 종가 {r['prev_close']:,.2f}")
        if r.get("high") is not None:
            bits.append(f"고 {r['high']:,.2f}")
        if r.get("low") is not None:
            bits.append(f"저 {r['low']:,.2f}")
        today.append(" · ".join(bits))
    fl = f.get("flows") or {}
    if fl.get("spot_foreign_total") is not None:
        today.append(f"외국인 현물 합계 {sgn(fl['spot_foreign_total'])}억 · 기관 {sgn(fl.get('spot_organ_total'))}억")
    if fl.get("fut"):
        today.append(f"외인 선물 {sgn(fl['fut'].get('foreign'))}억 (억원 단위)")
    if fl.get("verdict"):
        today.append("현·선물 판정: " + fl["verdict"]["text"])

    themes = []
    for t in (f.get("themes") or [])[:2]:
        if t.get("leaders"):
            l = t["leaders"][0]
            themes.append(f"{t['name']} {pct_text(t.get('avg_pct'))} — 대장 {l['name']} {pct_text(l.get('pct'))}"
                          f" ({money_text_eok(l.get('value_eok'))})")
    ul = f.get("upper_limit") or {}
    if ul.get("count"):
        themes.append(f"상한가 {int(ul['count'])}종목: " + ", ".join(r["name"] for r in ul.get("rows") or []))
    if not themes:
        themes.append("주도 테마·상한가 미수신")

    cand = []
    for i, r in enumerate(picked[:3], 1):
        bits = [f"{i}순위 {r.get('name')} {pct_text(r.get('pct'))}"]
        if r.get("value_eok") is not None:
            bits.append(f"대금 {r['value_eok']:,.0f}억")
        if r.get("track") == "supply":
            bits.append(f"외인 {sgn(r.get('foreign_eok'))}억 · 기관 {sgn(r.get('organ_eok'))}억")
        if r.get("theme"):
            bits.append(f"테마 {r['theme']}")
        cand.append(" · ".join(bits))
    if not cand:
        cand.append("필터를 통과한 후보 없음 — 악재 공시·KRX 플래그·단기과열 제외 결과입니다")
    chase = [f"{r['name']}: {' / '.join(r['exclude_reasons'])}" for r in (cb.get("chase") or [])[:3]]
    if not chase:
        chase.append("오늘 과열·급등으로 걸러낸 종목 없음")

    night = []
    fu = f.get("futures")
    if fu:
        night.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''})")
    else:
        night.append("야간선물 미수신")
    night.append("마감(15:30) 동시호가에서 후보의 대금 유지 여부를 봅니다")
    night.append("시간외(NXT)로 이어지는 후보가 있는지 16:05 회차에서 다시 봅니다")
    night.append("피할 것: 마감 직전 급등 추격·내일 시초가 갭 추격")

    return "\n".join([
        headline,
        "📌 한줄 요약",
        " · ".join(summary),
        "📊 오늘 흐름 (09:00~15:00)",
        *[f"- {x}" for x in today],
        "🔥 300억↑ 주도 테마 & 대장주",
        *[f"- {x}" for x in themes],
        "🎯 종가베팅 2트랙 후보",
        *[f"- {x}" for x in cand],
        *[f"- ⛔ 추격 금지 {x}" for x in chase],
        "🌙 내일 시초가 관전 포인트",
        *[f"- {x}" for x in night],
    ])


# --------------------------------------------------------------------------- #
# FACTS → 프롬프트 텍스트
# --------------------------------------------------------------------------- #
def _deep_theme(f, name):
    """deep["themes"] 에서 그 테마 항목(뉴스·공시·연속 수급)을 찾는다."""
    for t in (f.get("deep") or {}).get("themes") or []:
        if str(t.get("name") or "") == str(name or ""):
            return t
    return None


def _streak_line(node, label):
    """연속 수급 한 조각 — '외인 3일 연속 순매수 +152.0억(11/24~11/26)'."""
    if not node:
        return None
    days = node.get("days") or 0
    if node.get("dir") in (None, "flat") or days == 0:
        return f"{label} 연속 없음(직전일 0·보합)"
    word = "순매수" if node.get("dir") == "buy" else "순매도"
    if days >= 2:
        return (f"{label} {days}일 연속 {word} {sgn(node.get('sum_eok'), 1)}억"
                f"({node.get('from')}~{node.get('to')})")
    return f"{label} 직전일({node.get('to')}) {word} {sgn(node.get('sum_eok'), 1)}억"


def _eok_short(v):
    """억 단위 짧은 표기 — 10억 미만은 소수 1자리('-0억' 방지)."""
    if v is None:
        return "미수신"
    return f"{sgn(v, 1)}억" if abs(v) < 10 else f"{sgn(v)}억"


def deep_text(f):
    """심화 분석(연속 수급·테마 연속성·미장 연결·오답 노트) → FACTS 줄.

    모든 줄은 위에서 수집한 실측값이다. 숫자·일수는 여기 있는 그대로만 본문에 옮긴다.
    """
    d = f.get("deep") or {}
    if not d:
        return []
    L = []

    # ── ① 3~5거래일 연속 수급 ──────────────────────────────────────────
    #   · 종목별 일별 확정치는 네이버 trend(주수×종가)로 직접 계산한 값만 쓴다.
    #     supply-latest.json 의 streak* 필드는 금액 부호와 어긋나는 경우가 있어(SK스퀘어 기관 -496.5억인데 streak 1)
    #     API 계산값이 없을 때만, 부호가 맞을 때만 보조로 쓴다.
    ss = d.get("supply_streaks") or {}
    sup_rows = ss.get("rows") or []
    leader_rows = []
    for t in d.get("themes") or []:
        for s in t.get("leaders") or []:
            if (s.get("supply") or {}).get("ok"):
                leader_rows.append((t.get("name"), s, s["supply"]))
    if sup_rows or leader_rows:
        bases = [str((r.get("supply") or {}).get("basis")) for r in sup_rows if (r.get("supply") or {}).get("ok")]
        basis_txt = max(bases) if bases else (ss.get("basis") or "미수신")
        L.append(f"[3~5거래일 연속 수급] 확정 기준일 {basis_txt} — 확정치다(오늘 장중 값 아님)")
    for r in sup_rows[:4]:
        sv = r.get("supply") or {}
        if sv.get("ok"):
            seg = [x for x in (_streak_line(sv.get("foreign"), "외인"),
                               _streak_line(sv.get("organ"), "기관")) if x]
            last = (sv.get("rows") or [{}])[0]
            if seg:
                L.append(f"- {r.get('name')}: " + " · ".join(seg)
                         + f" (최근일 {last.get('date')} 외인 {_eok_short(last.get('foreign_eok'))}"
                           f"·기관 {_eok_short(last.get('organ_eok'))})")
            continue
        seg = []
        if r.get("foreign_streak") and (r.get("foreign_eok") or 0) > 0:
            seg.append(f"외인 {int(r['foreign_streak'])}일 연속 순매수")
        if r.get("organ_streak") and (r.get("organ_eok") or 0) > 0:
            seg.append(f"기관 {int(r['organ_streak'])}일 연속 순매수")
        if not seg:
            continue
        L.append(f"- {r.get('name')}: " + " · ".join(seg)
                 + f" (확정일 외인 {_eok_short(r.get('foreign_eok'))}·기관 {_eok_short(r.get('organ_eok'))})")

    for theme_name, s, supv in leader_rows[:5]:
        seg = [x for x in (_streak_line(supv.get("foreign"), "외인"),
                           _streak_line(supv.get("organ"), "기관")) if x]
        if not seg:
            continue
        recent = " / ".join(
            f"{r['date']} 외인 {_eok_short(r.get('foreign_eok'))}·기관 {_eok_short(r.get('organ_eok'))}"
            for r in (supv.get("rows") or [])[:3])
        L.append(f"- [테마대장] {s.get('name')}({theme_name}) 기준 {supv.get('basis')}: "
                 + " · ".join(seg) + (f" · 일별 {recent}" if recent else ""))
    if sup_rows or leader_rows:
        L.append("")

    # ── ② 테마 연속성·자금 잔류 ────────────────────────────────────────
    ct = d.get("continuity") or {}
    if ct.get("ok"):
        hist = ", ".join(md_date(str(x).replace("-", "")) for x in (ct.get("history_dates") or []))
        L.append(f"[테마 연속성·자금 잔류] 직전 거래일 {ct.get('prev_label')} 대비 · 보관 {ct.get('history_days')}일치({hist})")
        prev_md = md_date(str(ct.get("prev_date") or "").replace("-", ""))
        stale = next((t.get("basis_label") for t in (f.get("themes") or [])
                      if t.get("basis_label") and prev_md and prev_md in str(t.get("basis_label"))), None)
        for r in ct.get("themes") or []:
            tr = f"{int(r['today_rank'])}위" if r.get("today_rank") else "순위권 밖"
            seg = [f"전일 {r.get('prev_rank')}위 {pct_text(r.get('prev_avg'))} → 오늘 {tr} {pct_text(r.get('today_avg'))} ({r.get('status')})"]
            if r.get("today_basis"):
                seg.append(f"오늘 값 기준 '{r['today_basis']}'")
            if r.get("leader_prev"):
                state = r.get("leader_state") or ("대장 유지" if r.get("leader_kept") else "대장 교체")
                tail = f" 오늘 {pct_text(r.get('leader_pct'))}" if r.get("leader_pct") is not None else ""
                seg.append(state + tail)
            if r.get("prev4_checked"):
                names = ", ".join(r.get("prev4_up_names") or []) or "없음"
                seg.append(f"전일 주도 {r['prev4_checked']}종목 중 오늘 상승 {r['prev4_up']}({names})")
                if r.get("prev4_value_share") is not None:
                    seg.append(f"그 종목들이 오늘 이 테마 대금의 {r['prev4_value_share']:.1f}%"
                               + ("(직전 거래일 값)" if stale else ""))
            seg.append(f"보관 {r.get('history_days')}일 중 상위권 {r.get('appear_days')}일")
            L.append(f"- {r['name']}: " + " · ".join(seg))
        sm = ct.get("summary") or {}
        tail = f" · 전일 주도주가 오늘 상승한 테마 {sm['leader_up']}" if sm.get("leader_up") else ""
        L.append(f"  요약: 전일 상위 테마 중 오늘도 상위권 {sm.get('rank_kept')}" + tail)
        if stale:
            L.append(f"  ※ 지금 받는 쪽 테마 값은 '{stale}' 기준이라 오늘 장중 값이 아니다 — 연속성 판정은 장중에 의미가 있다.")
        L.append("")

    # ── ③ 미장 → 국내 연결 ────────────────────────────────────────────
    us = d.get("us") or {}
    if us.get("ok"):
        idx = [r for r in us.get("indices") or [] if r.get("ok")]
        if idx:
            L.append(f"[미장 → 국내 연결] 최근 정규장 {us.get('latest_date')}(현지) 기준")
            L.append("- " + " · ".join(
                f"{r['name']} {r['price']:,.2f}({pct_text(r.get('pct'))})" for r in idx))
            gap = us.get("gap_days")
            if gap and gap >= 2:
                L.append(f"  ※ 그 뒤 {int(gap)}일이 지났지만 새 정규장 값이 없다(휴장·미집계) — 값을 지어내지 말 것.")
        fut = us.get("futures") or {}
        if fut.get("ok"):
            L.append(f"- 나스닥100 선물 {fut['price']:,.2f}({pct_text(fut.get('pct'))}) · 지금 값")
        big = [r for r in us.get("bigtech") or [] if r.get("ok") and r.get("pct") is not None]
        if big:
            L.append("- 빅테크(같은 정규장): " + " · ".join(
                f"{r['name']} {r['price']:,.2f}({pct_text(r.get('pct'))})" for r in big))
        for r in us.get("rules") or []:
            L.append(f"- 연결 규칙(가설): {r}")
        L.append("")

    # ── ④ 오답 노트 ──────────────────────────────────────────────────
    rn = d.get("retro") or {}
    if rn.get("ok") and rn.get("notes"):
        L.append(f"[시나리오 오답 노트] 최근 {len(rn['notes'])}건 — 과거 교훈이다. 그날 숫자를 오늘 값처럼 쓰지 말 것")
        for n in rn["notes"][:5]:
            bits = [md_date(str(n.get("date") or "").replace("-", "")) + (f" {n['slot']}" if n.get("slot") else "")]
            if n.get("title"):
                bits.append(f"「{n['title']}」")
            if n.get("wrong"):
                bits.append(f"틀린 판단: {n['wrong']}")
            if n.get("right"):
                bits.append(f"그때 실측: {n['right']}")
            if n.get("lesson"):
                bits.append(f"교훈: {n['lesson']}")
            L.append("- " + " / ".join(bits))
        L.append("")

    if d.get("errors"):
        L.append("[심화 수집 실패] " + " | ".join(str(x)[:40] for x in d["errors"][:4]))
    return L


# ── 당일 시간대별 누적 흐름 ──────────────────────────────────────────────
#   오늘 09:00부터 이번 회차 직전까지, 회차가 기록될 때마다 쌓인 누적 실측.
#   목적은 하나 — "직전 시간대 대비 수급 방향이 바뀌었나, 테마가 이동했나"를
#   본문이 구체적 숫자로 말하게 하는 것. 그래서 'Δ'(직전 기록과의 차이)를 함께 적는다.
FLOW_T_RE = re.compile(r"^\d{2}:\d{2}$")


def _sup_eok(v):
    """타임라인 수급 값(억원) → '+8,084억' / None → None."""
    if not isinstance(v, (int, float)):
        return None
    return f"{sgn(v)}억"


def _delta_num(cur, prev):
    if not isinstance(cur, (int, float)) or not isinstance(prev, (int, float)):
        return None
    return cur - prev


def flow_timeline_text(f):
    """[당일 시간대별 누적 흐름] — FACTS 한 섹션 (없으면 빈 리스트)."""
    node = f.get("flow_timeline") or {}
    tl = node.get("data") or {}
    if not tl:
        return []
    asof = f.get("asof") or {}
    target = str(node.get("slot") or asof.get("time") or "")
    cutoff = _hm_minutes(target) if FLOW_T_RE.match(target) else 24 * 60
    slots = {str(s.get("t")): s for s in (tl.get("slots") or []) if s.get("t")}
    hourly = ((tl.get("index_hourly_flow") or {}).get("slots") or [])
    idx = {str(s.get("t")): s for s in hourly if s.get("t")}
    times = sorted({t for t in list(slots) + list(idx) if FLOW_T_RE.match(str(t))}, key=_hm_minutes)

    rows = []
    for t in times:
        if _hm_minutes(t) < _hm_minutes("09:00") or _hm_minutes(t) >= cutoff:
            continue
        s = slots.get(t) or {}
        i = idx.get(t) or {}
        if s.get("state") != "done" and not any(
                i.get(k) is not None for k in ("k", "q", "kp", "f", "o")):
            continue
        rows.append((t, s, i))
    if not rows:
        return []

    src = str(node.get("src") or "flow_timeline_today.json")
    src = os.path.basename(src) if os.path.sep in src else src
    upd = str(tl.get("updated") or "")
    L = [
        f"[당일 시간대별 누적 흐름] {asof.get('date_label') or tl.get('date') or ''} "
        f"{rows[0][0]}~{rows[-1][0]} · {src}" + (f"({upd} 갱신)" if upd else ""),
        "※ 각 회차가 기록된 '그 시각까지의 누적' 실측이다. 'Δ'는 직전 기록과의 차이(그 사이 순매수/등락폭)이며,"
        " 이 섹션에 적힌 값만 인용하고 새로 계산하지 않는다.",
    ]

    prev = {}
    slot_lines = []
    for t, s, i in rows:
        parts = []
        k, kp, q, qp = i.get("k"), i.get("kp"), i.get("q"), i.get("qp")
        if isinstance(k, (int, float)):
            seg = f"코스피 {k:,.2f}" + (f"({pct_text(kp)})" if isinstance(kp, (int, float)) else "")
            dk = i.get("dk")
            if isinstance(dk, (int, float)):
                seg += f" Δ{sgn(dk, 2)}p"
            parts.append(seg)
        if isinstance(q, (int, float)):
            seg = f"코스닥 {q:,.2f}" + (f"({pct_text(qp)})" if isinstance(qp, (int, float)) else "")
            dq = i.get("dq")
            if isinstance(dq, (int, float)):
                seg += f" Δ{sgn(dq, 2)}p"
            parts.append(seg)

        sup_i = i.get("supply") or {}
        sup_s = s.get("supply") or {}
        ksup, fsup = sup_s.get("kospi") or {}, sup_s.get("fut") or {}

        def _pick(k1, node_a, k2, node_b):
            a = node_a.get(k1)
            return a if isinstance(a, (int, float)) else node_b.get(k2)

        cur = {
            "foreign": _pick("foreign", sup_i, "foreign", ksup),
            "organ": _pick("organ", sup_i, "organ", ksup),
            "fut": _pick("futures", sup_i, "foreign", fsup),
        }
        bits = []
        for key, label in (("foreign", "외인 현물"), ("organ", "기관 현물"), ("fut", "외인 선물")):
            v = cur.get(key)
            txt = _sup_eok(v)
            if not txt:
                continue
            d = _delta_num(v, prev.get(key))
            if d not in (None, 0):
                txt += f"(Δ{sgn(d)}억)"
            bits.append(f"{label} {txt}")
        if bits:
            parts.append(" · ".join(bits))

        themes = [x for x in (s.get("themes") or []) if x.get("name")][:3]
        if themes:
            segs = []
            for x in themes:
                lead = x.get("leader")
                chg = x.get("chg")
                if lead and isinstance(chg, (int, float)):
                    segs.append(f"{x['name']}({lead} {pct_text(chg)})")
                else:
                    segs.append(str(x["name"]))
            parts.append("주도 " + " · ".join(segs))

        if parts:
            slot_lines.append(f"- {t} " + " · ".join(parts))
        for key in ("foreign", "organ", "fut"):
            if isinstance(cur.get(key), (int, float)):
                prev[key] = cur[key]

    L.extend(slot_lines)

    comments = [(t, str(i.get("comment") or "").strip()) for t, _s, i in rows
                if str(i.get("comment") or "").strip()]
    for t, c in comments[-4:]:
        L.append(f"- {t} 코멘트: {c}")

    if len(rows) >= 2:
        (t0, s0, _), (t1, s1, _) = rows[-2], rows[-1]
        n0 = [x.get("name") for x in (s0.get("themes") or []) if x.get("name")]
        n1 = [x.get("name") for x in (s1.get("themes") or []) if x.get("name")]
        if n0 and n1:
            seg = []
            keep = [x for x in n1 if x in n0]
            new = [x for x in n1 if x not in n0]
            gone = [x for x in n0 if x not in n1]
            if keep:
                seg.append("유지 " + "·".join(keep))
            if new:
                seg.append("신규 " + "·".join(new))
            if gone:
                seg.append("이탈 " + "·".join(gone))
            if seg:
                L.append(f"- 테마 변화({t0} → {t1}): " + " / ".join(seg))

    L.append("")
    return L


def facts_text(f):
    L = []
    a = f["asof"]
    L.append(f"[기준 시각] {a['date_label']} {a['time_sec']} KST · "
             f"{(f['tabs'] or {}).get('session_phase') or '장중'} · "
             f"시장상태 {(f['tabs'] or {}).get('market_status') or f.get('market_status') or '미수신'}")
    if (f["tabs"] or {}).get("session_label"):
        L.append(f"[세션] {f['tabs']['session_label']}")
    if (f["tabs"] or {}).get("generated_at_label"):
        L.append(f"[관제탑 API 기준] {f['tabs']['generated_at_label']}")
    L.append("")

    L.append("[지수]")
    for r in f["indices"]:
        if r["price"] is None:
            L.append(f"{r['name']} 미수신")
            continue
        parts = [f"{r['name']} {r['price']:,.2f}", f"{sgn(r['change'],2)}p", pct_text(r["pct"])]
        if r["prev_close"] is not None:
            parts.append(f"전일종가 {r['prev_close']:,.2f}")
        if r["open"] is not None:
            parts.append(f"시 {r['open']:,.2f}")
        if r["high"] is not None:
            parts.append(f"고 {r['high']:,.2f}")
        if r["low"] is not None:
            parts.append(f"저 {r['low']:,.2f}")
        if r["value_eok"] is not None:
            parts.append(f"대금 {eok_text(r['value_eok'])}")
        elif r.get("value_text"):
            parts.append(f"대금 {r['value_text']}")
        L.append(" · ".join(parts))
        b = r.get("breadth") or {}
        if r.get("stale"):
            L.append("  ※ 장 시작 전·마감 후 — 위 등락률 0.00%는 집계 전 값이며 직전 거래일 종가입니다.")
        if b.get("up") is not None and not (b.get("up") == 0 and b.get("down") == 0 and r.get("stale")):
            L.append(f"  {r['name']} 상승 {int(b['up'])} / 하락 {int(b['down'])} / 보합 {int(b.get('flat') or 0)}"
                     f" · 상한 {int(b.get('upper') or 0)} · 하한 {int(b.get('lower') or 0)}")
    kb = (f["indices"][0].get("breadth") or {})
    qb = (f["indices"][1].get("breadth") or {})
    if kb.get("up") is not None and qb.get("up") is not None and (kb["up"] + qb["up"]) > 0:
        L.append(f"상승:하락 합계 {int(kb['up'] + qb['up'])} : {int(kb['down'] + qb['down'])}")
    L.append("")

    fu = f.get("futures")
    L.append("[선물]")
    if fu:
        L.append(
            f"{fu.get('label') or '코스피200 선물'} {fu['price']:,.2f} ({sgn(fu.get('change'),2)}p, {pct_text(fu.get('pct'))})"
            f" · {fu.get('session') or ''} · {'실시간' if fu.get('live') else '실시간 아님'}"
        )
        basis_bits = []
        if fu.get("basis") is not None:
            basis_bits.append(f"베이시스 {sgn(fu['basis'],2)}p")
        if fu.get("market_basis") is not None:
            basis_bits.append(f"시장베이시스 {sgn(fu['market_basis'],2)}p")
        if fu.get("disparity") is not None:
            basis_bits.append(f"괴리율 {pct_text(fu['disparity'])}")
        if fu.get("kospi200") is not None:
            basis_bits.append(f"코스피200 {fu['kospi200']:,.2f}")
        if fu.get("open_interest") is not None:
            basis_bits.append(f"미결제 {int(fu['open_interest']):,}계약")
        if fu.get("oi_delta") is not None:
            basis_bits.append(f"미결제 증감 {sgn(fu['oi_delta'])}계약")
        if basis_bits:
            L.append("  " + " · ".join(basis_bits))
        if fu.get("prev_close") is not None:
            L.append(f"  전일 종가 {fu['prev_close']:,.2f}")
    else:
        L.append("코스피200 선물 미수신")
    L.append("")

    fx = f.get("fx")
    L.append("[환율]")
    if fx:
        L.append(f"{fx['name']} {fx['price']:,.2f}원 ({sgn(fx.get('change'),2)}, {pct_text(fx.get('pct'))})"
                 f" · 기준 {fx.get('traded_date') or '미상'}")
    else:
        L.append("원/달러 미수신")
    L.append("")

    fl = f.get("flows") or {}
    L.append(f"[수급] 기준일 {md_date(fl.get('basis_date')) or '미수신'} · 네이버 투자자별 (현물·선물 모두 억원)")
    for key, label in (("kospi", "코스피"), ("kosdaq", "코스닥")):
        r = fl.get(key)
        if not r:
            L.append(f"{label} 수급 미수신")
            continue
        L.append(f"{label} 외국인 {sgn(r['foreign'])}억 · 기관 {sgn(r['organ'])}억 · 개인 {sgn(r['personal'])}억")
    if not fl.get("kospi") and not fl.get("kosdaq"):
        L.append("※ 현물 투자자별 수급은 아직 집계 전입니다(장 시작 후값이 잡힙니다). 0을 쓰지 말고 '집계 전'이라 적으십시오.")
    if fl.get("spot_foreign_total") is not None:
        L.append(f"현물 합계 외국인 {sgn(fl['spot_foreign_total'])}억 · 기관 {sgn(fl['spot_organ_total'])}억")
    r = fl.get("fut")
    if r:
        L.append(f"선물 외국인 {sgn(r['foreign'])}억 · 기관 {sgn(r['organ'])}억 · 개인 {sgn(r['personal'])}억"
                 f" (기준 {md_date(r.get('bizdate')) or '미수신'})")
    prog = fl.get("program")
    if prog and prog.get("total") is not None and not (prog["total"] == 0 and prog.get("bi") == 0):
        L.append(f"프로그램 순매수 {sgn(prog['total'])}억 (비차익 {sgn(prog.get('bi'))}억)")
    elif prog:
        L.append("프로그램 매매 집계 전")
    v = fl.get("verdict")
    if v:
        L.append(f"[임계] 현물 ±1,000억 · 선물 ±3,000억(이 숫자는 판정 기준일 뿐, 다른 항목에 쓰지 말 것)")
        L.append(f"외인 현·선물 판정: {v['text']}")
    else:
        L.append("외인 현·선물 판정: 판정 보류(현물 또는 선물 집계 전)")
    L.append("")

    # 오늘 앞선 회차들이 남긴 누적 흐름 — 이번 회차는 직전 회차와의 차이를 말해야 한다
    L.extend(flow_timeline_text(f))

    sup = f.get("supply")
    sup_date = (sup.get("basis_label") if sup else None) or "기준일 미수신"
    L.append(f"[수급 종목] 확정 {sup_date} 기준 — 아래 수치는 그 날짜의 확정치다(오늘 장중 수급이 아니다)")

    def sup_line(rows, key):
        bits = []
        for x in rows or []:
            amt = x.get(key)
            if amt is None:
                continue
            bits.append(f"{x['name']} {sgn(amt)}억")
        return ", ".join(bits)

    if sup:
        fb = sup_line(sup.get("foreign_buy"), "foreign_eok")
        ob = sup_line(sup.get("organ_buy"), "organ_eok")
        fs = sup_line(sup.get("foreign_sell"), "foreign_eok")
        db = ", ".join(f"{x['name']}(외인 {sgn(x.get('foreign_eok'))}억·기관 {sgn(x.get('organ_eok'))}억)"
                       for x in sup.get("dual_buy") or [])
        if fb:
            L.append(f"- 외국인 순매수 상위({sup_date} 확정): {fb}")
        if ob:
            L.append(f"- 기관 순매수 상위({sup_date} 확정): {ob}")
        if fs:
            L.append(f"- 외국인 순매도 상위({sup_date} 확정): {fs}")
        if db:
            L.append(f"- 외인·기관 동반 매수({sup_date} 확정): {db}")
    if not sup:
        L.append("- 종목별 수급 미수신")
    L.append("")

    L.append("[받는 쪽 — 주도 테마, 거래대금 300억↑ 상승 대장주]")
    _deep_done = set()
    if f["themes"]:
        for t in f["themes"]:
            avg = t.get("avg_pct")
            if avg is not None:
                strength = pct_text(avg)
                basis = ""
            else:
                strength = pct_text(t.get("calc_pct"))
                basis = f"{t.get('basis_label') or ''}, "
            head = (f"{t['rank']}위 {t['name']} {strength} ({basis}구성 {int(t.get('total') or 0)}종목 중"
                    f" 상승 {int(t.get('rise') or 0)} · 하락 {int(t.get('fall') or 0)})")
            L.append(head)
            for s in t.get("leaders") or []:
                extra = " · 상한가" if s.get("upper_limit") else ""
                L.append(f"   - 대장 {s['name']} {pct_text(s['pct'])} · 대금 {money_text_eok(s['value_eok'])}"
                         f" ({s.get('value_basis') or ''}){extra}")
            for s in t.get("co_movers") or []:
                L.append(f"   - 동반(300억 미만) {s['name']} {pct_text(s['pct'])} · 대금 {money_text_eok(s['value_eok'])}")
            n = t.get("news")
            if n:
                L.append(f"   - 재료(뉴스): {n['title']} ({n.get('press') or ''} {n.get('time') or ''})")
            dth = _deep_theme(f, t.get("name"))
            dart_bits = []
            for s in (dth or {}).get("leaders") or []:
                if s.get("name") in _deep_done:
                    continue
                _deep_done.add(s.get("name"))
                nw = s.get("news") or {}
                for it in (nw.get("items") or [])[:2]:
                    old = "  ※최근 기사 아님" if (it.get("age_h") or 0) > 36 else ""
                    L.append(f"   - 대장주 최신기사({s['name']}, {it.get('time') or ''}): {it['title']}"
                             f" ({it.get('press') or ''}){old}")
                if nw.get("ok") and nw.get("note"):
                    L.append(f"   - 대장주 기사({s['name']}): {nw['note']}")
                dt = s.get("dart") or {}
                if not dt:
                    continue
                day = md_date(str(dt.get("date") or "").replace("-", ""))
                if dt.get("ok") and dt.get("major"):
                    names = ", ".join(x["title"] + (f" 외 {x['count']-1}건" if (x.get("count") or 1) > 1 else "")
                                      for x in dt["major"])
                    dart_bits.append(f"{s['name']}: {names}")
                elif dt.get("ok") and dt.get("count"):
                    first = (dt.get("routine") or [{}])[0].get("title") or ""
                    dart_bits.append(f"{s['name']}: 일반공시 {int(dt['count'])}건({first} 등)")
            if dart_bits:
                L.append(f"   - 당일 공시({md_date(f['asof']['date'].replace('-', ''))}): " + " · ".join(dart_bits))
            elif dth:
                L.append(f"   - 당일 공시({md_date(f['asof']['date'].replace('-', ''))}): 대장주 접수 0건 — 주요 공시 없음")
    else:
        L.append("주도 테마 미수신")
    L.append("")

    L.append("[빠지는 쪽 — 하락 업종(전체 테마 중 하위) 및 대금 300억↑ 하락 대표]")
    for t in f.get("weak_themes") or []:
        line = f"{t['name']} {pct_text(t['pct'])} (구성 {int(t.get('total') or 0)}종목 중 상승 {int(t.get('up') or 0)} · 하락 {int(t.get('down') or 0)})"
        if t.get("leader"):
            line += f" · 대표 {t['leader']['name']} {pct_text(t['leader']['pct'])} 대금 {money_text_eok(t['leader']['value_eok'])}"
        else:
            line += " · 대표 종목 미수신"
        L.append(line)
    if not f.get("weak_themes"):
        atu = f.get("all_themes_up")
        if atu:
            L.append(f"하락 업종 없음 — 전 테마 상승(최저 {atu['name']} {pct_text(atu['pct'])})")
        else:
            L.append("하락 업종 미수신")
    for d in f.get("decliners") or []:
        L.append(f"하락 대표주 {d['name']} {pct_text(d['pct'])} · 대금 {money_text_eok(d['value_eok'])}")
    L.append("")

    ul = f.get("upper_limit") or {}
    if ul.get("count") is not None and (ul.get("count") or 0) + (ul.get("near") or 0) > 0:
        names = ", ".join(f"{r['name']} {pct_text(r['pct'])}" for r in ul.get("rows") or [])
        L.append(f"[상한가] 확정 {int(ul['count'])}종목" + (f" — {names}" if names else ""))
        if ul.get("near") is not None:
            near = ", ".join(f"{r['name']} {pct_text(r['pct'])}" for r in ul.get("near_rows") or [])
            L.append(f"  상한가 임박 {int(ul['near'])}종목" + (f" — {near}" if near else ""))
        L.append("")
    elif ul.get("count") is not None:
        L.append("[상한가] 확정 0종목 · 임박 0종목(관제탑 집계 기준)")
        L.append("")

    L.append("[기준선]")
    lv = f.get("levels")
    if lv and lv.get("markets"):
        for name, node in lv["markets"].items():
            bits = []
            if node.get("s1") is not None:
                bits.append(f"1차 지지 {node['s1']:,.2f}")
            if node.get("s2") is not None:
                bits.append(f"2차 지지 {node['s2']:,.2f}")
            if node.get("r1") is not None:
                bits.append(f"저항1 {node['r1']:,.2f}")
            if node.get("r2") is not None:
                bits.append(f"저항2 {node['r2']:,.2f}")
            if node.get("close") is not None:
                bits.append(f"전일 종가 {node['close']:,.2f}")
            if bits:
                L.append(f"{name} " + " · ".join(bits))
        stale = (lv.get("date") and lv["date"] != f["asof"]["date"])
        L.append(f"(출처 daily_levels.json {lv.get('date') or ''}"
                 + (" — 기준일이 오늘아 아니다. 오늘 판단에는 쓰지 말고 전일 종가·오늘 고/저를 쓴다."
                    if stale else "") + ")")
        if lv.get("note"):
            L.append(f"(기준 메모: {lv['note']})")
    else:
        L.append("저장된 1·2차 지지선 없음 — 전일 종가를 기준선으로 판단할 것")
    L.append("")

    if f.get("news"):
        L.append("[뉴스·재료]")
        for n in f["news"]:
            tag = ""
            if n.get("impact"):
                tag = f"[{n['impact']}" + (f"/{n['direction']}" if n.get("direction") else "") + "] "
            themes = f" → 관련테마: {', '.join(n['themes'])}" if n.get("themes") else ""
            L.append(f"- {tag}{n['title']} ({n.get('press') or ''} {n.get('time') or ''}){themes}")
        L.append("")

    if f.get("deep"):
        L.extend(deep_text(f))
        if L and L[-1] != "":
            L.append("")

    if f.get("long"):
        lg = f["long"]
        L.append("[관제탑 종가베팅 참고]")
        for r in lg.get("theme_track") or []:
            if r.get("name"):
                L.append(f"- 테마트랙 {r['name']} {pct_text(r.get('pct'))} · {r.get('theme') or ''}")
        for r in lg.get("supply_track") or []:
            if r.get("name"):
                L.append(f"- 수급트랙 {r['name']} {pct_text(r.get('pct'))} · 외인 {sgn(r.get('foreign_eok'))}억 · 기관 {sgn(r.get('organ_eok'))}억 · {r.get('kind') or ''}")
        if lg.get("basis_note"):
            L.append(f"- 기준 {lg['basis_note']}")
        L.append("")

    if f.get("errors"):
        L.append("[수집 실패] " + " | ".join(f["errors"][:4]))
    return "\n".join(L).strip()


def _after_row_line(r, idx=None):
    """후보 한 줄 — 이름·시간외 등락·대금·통합대금·정규장 등락·테마."""
    bits = [str(r.get("name") or "")]
    if idx:
        bits.insert(0, f"{idx}순위")
    if r.get("am_pct") is not None:
        bits.append(f"시간외 {pct_text(r['am_pct'])}")
    if r.get("am_price") is not None:
        bits.append(f"시간외가 {r['am_price']:,.0f}원")
    if r.get("total_value_eok") is not None:
        bits.append(f"통합대금 {money_text_eok(r['total_value_eok'])}")
    if r.get("am_value_eok") is not None:
        bits.append(f"시간외대금 {money_text_eok(r['am_value_eok'])}")
    if r.get("regular_pct") is not None:
        bits.append(f"정규장 {pct_text(r['regular_pct'])}")
    if r.get("after_share") is not None:
        bits.append(f"시간외 비중 {r['after_share']:.1f}%")
    if r.get("theme"):
        tr = f" {int(r['theme_rank'])}위" if r.get("theme_rank") else ""
        bits.append(f"테마 {r['theme']}{tr}")
    if r.get("upper_limit"):
        bits.append("상한가")
    return " · ".join(b for b in bits if b)


def _after_candidate_block(r, idx):
    """후보 1건을 폭스시그널 4대 기준 네 항목으로 펼친다(점수 근거 그대로)."""
    L = ["- " + _after_row_line(r, idx)]
    L.append(f"  · 점수 {r.get('score')}점 — 근거: " + (" / ".join(r.get("why") or []) or "없음"))
    sup = r.get("supply") or {}
    if sup.get("ok"):
        seg = [x for x in (_streak_line(sup.get("foreign"), "외인"),
                           _streak_line(sup.get("organ"), "기관")) if x]
        if seg:
            L.append(f"  · 수급(확정 {sup.get('basis')}): " + " · ".join(seg))
    else:
        L.append("  · 수급: 확정 일별 수급 미수신")
    if r.get("issue"):
        L.append(f"  · 이슈: {r['issue']}")
    else:
        L.append("  · 이슈: 재료 뉴스·주목 공시 미수신(이슈 없이 수급·대금만)")
    dart = r.get("dart") or {}
    if dart.get("ok"):
        risk = dart.get("risk") or []
        L.append("  · 공시: " + ("악재 " + ", ".join(x.get("kindLabel") or x.get("report") or "" for x in risk[:2])
                                  if risk else "위험 키워드 공시 없음(최근 10일 기 등록)"))
    elif dart:
        L.append(f"  · 공시: 미확인({dart.get('reason') or 'DART 응답 없음'})")
    return L


def after_facts_text(f):
    """애프터마켓 회차(17:30·19:00·19:30) FACTS.

    모든 줄은 수집한 실측값이다. 없는 값은 '미수신'으로 적고, 비어 있는 칸을 추정으로 메우지 않는다.
    """
    L = []
    a = f["asof"]
    mode = f.get("mode") or "after1"
    L.append(f"[기준 시각] {a['date_label']} {a['time_sec']} KST · {MODE_LABEL.get(mode, '애프터')} · "
             f"시장상태 {f.get('market_status') or '미수신'}")
    aft = f.get("after") or {}
    s = aft.get("session") or {}
    if s.get("label"):
        L.append(f"[시간외 세션] {s['label']} · 기준 {s.get('basisLabel') or '미수신'}")
    if s.get("nxtLabel"):
        L.append(f"[NXT 랭킹] {s['nxtLabel']} 실시간")
    L.append("")

    L.append("[정규장 마감(15:30) 확정 지수] — 오늘 정규장 종가다(시간외 지수는 없음)")
    for r in f.get("indices") or []:
        if r.get("price") is None:
            L.append(f"{r['name']} 미수신")
            continue
        parts = [f"{r['name']} {r['price']:,.2f}", f"{sgn(r['change'], 2)}p", pct_text(r['pct'])]
        if r.get("prev_close") is not None:
            parts.append(f"전일종가 {r['prev_close']:,.2f}")
        if r.get("high") is not None:
            parts.append(f"고 {r['high']:,.2f}")
        if r.get("low") is not None:
            parts.append(f"저 {r['low']:,.2f}")
        if r.get("value_eok") is not None:
            parts.append(f"대금 {eok_text(r['value_eok'])}")
        L.append(" · ".join(parts))
        b = r.get("breadth") or {}
        if b.get("up") is not None:
            L.append(f"  {r['name']} 상승 {int(b['up'])} / 하락 {int(b['down'])} · 상한 {int(b.get('upper') or 0)}")
    ul = f.get("upper_limit") or {}
    if ul.get("count") is not None:
        names = ", ".join(f"{x['name']} {pct_text(x['pct'])}" for x in ul.get("rows") or [])
        L.append(f"  상한가 확정 {int(ul.get('count') or 0)}종목" + (f" — {names}" if names else ""))
    L.append("")

    fu = f.get("futures")
    L.append("[야간선물 (KIS 실측, CM 세션)]")
    if fu:
        L.append(f"{fu.get('label') or '코스피200 선물'} {fu['price']:,.2f} ({sgn(fu.get('change'), 2)}p, {pct_text(fu.get('pct'))})"
                 f" · {fu.get('session') or ''} · {'실시간' if fu.get('live') else '실시간 아님'}")
        bits = []
        if fu.get("basis") is not None:
            bits.append(f"베이시스 {sgn(fu['basis'], 2)}p")
        if fu.get("market_basis") is not None:
            bits.append(f"시장베이시스 {sgn(fu['market_basis'], 2)}p")
        if fu.get("kospi200") is not None:
            bits.append(f"코스피200 {fu['kospi200']:,.2f}")
        if fu.get("prev_close") is not None:
            bits.append(f"전일 종가 {fu['prev_close']:,.2f}")
        if bits:
            L.append("  " + " · ".join(bits))
    else:
        L.append("코스피200 선물 미수신")
    L.append("")

    fl = f.get("flows") or {}
    L.append(f"[수급] 네이버 투자자별 (현물·선물 모두 억원 · 기준 {md_date(fl.get('basis_date')) or '미수신'})"
             " ※ 선물은 계약 수가 아니라 억원 금액이다")
    for key, label in (("kospi", "코스피"), ("kosdaq", "코스닥")):
        r = fl.get(key)
        if r:
            L.append(f"{label} 외국인 {sgn(r['foreign'])}억 · 기관 {sgn(r['organ'])}억 · 개인 {sgn(r['personal'])}억")
    if fl.get("spot_foreign_total") is not None:
        L.append(f"현물 합계 외국인 {sgn(fl['spot_foreign_total'])}억 · 기관 {sgn(fl['spot_organ_total'])}억")
    if fl.get("fut"):
        r = fl["fut"]
        L.append(f"선물 외국인 {sgn(r['foreign'])}억 · 기관 {sgn(r['organ'])}억 · 개인 {sgn(r['personal'])}억")
    v = fl.get("verdict")
    L.append("외인 현·선물 판정: " + (v["text"] if v else "판정 보류(집계 전)"))
    L.append("")

    # 낮 정규장까지 쌓인 누적 흐름 — 애프터 회차는 '낮 누적 → 마감 → 시간외' 연속성으로 후보를 설명한다
    L.extend(flow_timeline_text(f))

    uni = aft.get("universe") or {}
    L.append(f"[애프터마켓 실측] 관측 종목 {int(uni.get('quoted') or 0)}종목 시세 수신"
             f" · 시간외 체결 종목 {int(uni.get('withAfter') or 0)}종목(관제탑 기준)"
             " · 시간외 대금은 NXT 누적 체결 대금이다")
    rows = []
    for key in ("picked", "reserve"):
        rows.extend(aft.get(key) or [])
    top = sorted([r for r in (aft.get("all") or []) if r.get("am_value_eok") is not None],
                 key=lambda x: -(x.get("am_value_eok") or 0))[:8]
    if top:
        L.append("[시간외 대금 상위 — 네이버 NXT 실측]")
        for r in top:
            L.append("- " + _after_row_line(r))
    up = sorted([r for r in (aft.get("all") or []) if (r.get("am_pct") or 0) > 0],
                key=lambda x: -(x.get("am_pct") or 0))[:6]
    if up:
        L.append("[시간외 상승률 상위 — 네이버 NXT 실측]")
        for r in up:
            L.append("- " + _after_row_line(r))
    L.append("")

    L.append("[폭스시그널 4대 기준 후보 — 이슈·차트/300억↑ 대금·수급·시장분위기로 압축한 결과]")
    picked = aft.get("picked") or []
    if picked:
        for i, r in enumerate(picked, 1):
            L.extend(_after_candidate_block(r, i))
    else:
        L.append("- 후보 0종목 — 통과 조건(대금 300억↑ · 시간외 상승 · 악재 공시 없음)을 모두 만족한 종목이 없습니다.")
    if aft.get("reserve"):
        L.append("[예비(4~5순위)]")
        for r in aft["reserve"]:
            L.append("- " + _after_row_line(r))
    L.append("")

    L.append("[추격 금지]")
    if aft.get("chase"):
        for r in aft["chase"]:
            L.append(f"- {r['name']}: {r['reason']}")
    else:
        L.append("- 없음(과열·급등으로 걸러낸 종목 없음)")
    L.append("")

    L.append("[제외 — 사유]")
    if aft.get("excluded"):
        for r in aft["excluded"]:
            L.append(f"- {r['name']}: {r['reason']}")
    else:
        L.append("- 없음")
    L.append("")

    if aft.get("prev"):
        L.append("[직전 회차 후보 재점검 — 실측 비교]")
        for r in aft["prev"]:
            seg = [f"{r.get('slot')} 대비"]
            if r.get("delta_pct") is not None:
                seg.append(f"시간외 등락 {pct_text(r['delta_pct'])}")
            if r.get("delta_value_eok") is not None:
                seg.append(f"시간외 대금 {sgn(r['delta_value_eok'], 1)}억")
            seg.append(f"판정 {r.get('status')}")
            L.append(f"- {r.get('name')}: " + " · ".join(seg))
        L.append("")
    elif mode in ("after2", "after3"):
        L.append("[직전 회차 후보] 오늘 앞선 애프터 회차 발송 기록이 없습니다"
                 " — 재점검 없이 지금 실측만으로 판단하고, 그 사실을 본문에 적으십시오.")
        L.append("")

    L.append("[시장 분위기]")
    k = (f.get("indices") or [{}, {}])[0]
    if k.get("pct") is not None:
        L.append(f"코스피 {pct_text(k['pct'])} · 코스닥 {pct_text((f.get('indices') or [{}, {}])[1].get('pct'))}"
                 " (정규장 종가 기준 — 이 방향이 후보 추격 여부를 가른다)")
    dart = aft.get("dart") or {}
    L.append("[공시 필터] " + (f"DART {'정상' if dart.get('ok') else '실패(' + str(dart.get('reason')) + ')'} · "
                              f"위험 {int((dart.get('counts') or {}).get('risk') or 0)}건 / 주목 {int((dart.get('counts') or {}).get('counts_watch') or (dart.get('counts') or {}).get('watch') or 0)}건 스캔"
                              if dart else "DART 미수신"))
    for x in (dart.get("risk") or [])[:4]:
        L.append(f"  - 악재 공시: {x.get('name')} {x.get('kindLabel') or ''} ({x.get('date') or ''})")
    if (f.get("warn") or {}).get("ok"):
        L.append(f"  - KRX 투자주의·관리종목 플래그 기준 {f['warn'].get('basis') or '미상'} — 플래그 종목은 후보에서 제외")
    L.append("")

    if f.get("themes"):
        L.append("[오늘 주도 테마 — 이슈 참고]")
        for t in (f["themes"] or [])[:3]:
            head = f"- {t.get('rank')}위 {t['name']} {pct_text(t.get('avg_pct'))}"
            leads = ", ".join(f"{s['name']} {pct_text(s['pct'])} ({money_text_eok(s['value_eok'])})"
                              for s in (t.get("leaders") or [])[:3])
            L.append(head + (" — 대장 " + leads if leads else ""))
            if t.get("news"):
                L.append(f"  · 재료: {t['news'].get('title')}")
        L.append("")

    if f.get("news"):
        L.append("[뉴스·재료 — 오늘 속보]")
        for n in f["news"][:6]:
            th = f" → {', '.join(n['themes'])}" if n.get("themes") else ""
            L.append(f"- {n['title']} ({n.get('press') or ''} {n.get('time') or ''}){th}")
        L.append("")

    L.append("[기준선]")
    lv = f.get("levels")
    if lv and lv.get("markets"):
        for name, node in lv["markets"].items():
            bits = []
            for lab, key in (("1차 지지", "s1"), ("저항1", "r1"), ("전일 종가", "close")):
                if node.get(key) is not None:
                    bits.append(f"{lab} {node[key]:,.2f}")
            if bits:
                L.append(f"{name} " + " · ".join(bits))
        stale_note = ""
        if lv.get("date") and lv["date"] != f["asof"]["date"]:
            stale_note = f" — 기준일 {lv['date']}로 오늘 값이 아니다. 오늘 판단에는 쓰지 말고 정규장 고/저와 전일 종가만 쓴다."
        L.append(f"(출처 daily_levels.json {lv.get('date') or ''}{stale_note})")
    else:
        L.append("저장된 지지·저항 없음 — 정규장 고/저·전일 종가를 기준선으로 쓴다")

    if f.get("errors"):
        L.append("")
        L.append("[수집 실패] " + " | ".join(f["errors"][:4]))
    return "\n".join(L).strip()


SYSTEM_PROMPT = """너는 한국 주식 채널 '폭스시그널'의 장중 정통 브리핑 작성자다.
아래 FACTS에 적힌 실측값만으로, 정규 브리핑의 70~80% 분량(2,000~3,200자) 텔레그램 본문을 쓴다.
읽는 사람은 장중에 폰으로 잠깐 보는 개인 투자자다. 숫자·수급·테마·기준선이 한 번에 잡혀야 한다.

[절대 규칙]
1. FACTS에 있는 숫자만 쓴다. FACTS에 없는 숫자·전망치·목표가·예상 지수·지표(VIX·국채금리·달러인덱스 등)를 만들지 않는다.
2. 합계·평균·증감률을 새로 계산하지 않는다. FACTS에 이미 적힌 값만 인용한다.
3. 숫자는 FACTS의 표기(쉼표·소수점)를 그대로 옮긴다. 단위(억/조/계약/%/p)와 기준을 바꾸지 않는다.
4. FACTS가 '미수신'·'미집계'·'실시간 아님'이라고 하면 숨기지 말고 그대로 적는다.
5. FACTS의 날짜·시각을 바꾸지 않는다. 수급 기준일이 오늘이 아니면 '기준 11/25'처럼 기준일을 밝힌다.
6. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운(**·##·표·```) 금지.
7. 분량은 장중 2,000~3,200자. 블록별 목표: 📌 1줄(약 100자) / 📊 약 460자 / 💰 약 620자
   / 🔥 약 860자 / 🧭 약 700자. 한 줄은 40~80자로 끊어 폰 화면에서 읽히게 하고,
   한 줄에 몰아 쓰지 말고 항목마다 '- '로 시작하는 줄로 나눈다.
8. 매수·매도 '추천'이 아니라 조건부 대응만 쓴다. '반드시·무조건·수익 보장' 금지.
9. 원인·재료는 FACTS의 [뉴스·재료]·[수급 종목]에 적힌 것만 쓴다. FACTS에 없는 원인 추정
   ('패닉', '실망 매물', '차익실현', '기관 매도', '외인 환헤지', '기대감', '수혜', '순환매')을 새로 만들지 않는다.
   해석을 붙이는 줄은 반드시 '[해석]'으로 시작한다. '[재료]'·'[전망]' 같은 새 라벨을 만들지 않는다.
   헤드라인·본문에서 '출발'·'개장'이라고 쓰지 않는다(장 시작 전이면 '개장 전', 장중이면 '상승/하락'으로만).
10. [기준 시각]의 국면을 지킨다. '장전'·'프리마켓'이면 '마감'·'종가 확정'·'출발'·'개장'이라고 쓰지 않고,
    선물이 '실시간 아님'이면 세션 표기(예: 15:45 마감)를 함께 적는다.
    FACTS의 '11/26 정규장 마감' 같은 기준 표기는 '11/26 종가 기준'으로 바꿔 쓴다(장중에 '마감'으로 읽히지 않게).
    FACTS가 '집계 전'이라 적은 값(등락 0.00%·수급 0억·등락종목수 0)은 0으로 쓰지 말고 '집계 전'이라 쓰며,
    그것으로 시장 방향을 단정하지 않는다.
11. 거래대금 300억 미만 종목은 '동반'으로만 언급한다. 대장주로 쓰지 않는다.
12. 상한가는 FACTS에 '상한가' 표시가 있는 종목만 그렇게 쓴다. 등락률만 보고 단정하지 않는다.
13. 순위는 FACTS에 적힌 순위만 쓴다('대금 1위' 같은 새 순위 주장 금지). 테마·종목·공시를 새로 만들지 않는다.
    상한가 '확정' 수와 '임박' 수를 더하지 않는다. 테마의 '구성 종목수'와 '상승/하락 종목수'를 섞지 않는다.
    [임계] 숫자(±1,000억·±3,000억)는 판정 기준일 뿐이니 프로그램·비차익·거래대금에 옮겨 쓰지 않는다.
    선물 '미결제약정'은 계약 수가 아니라 미청산 잔량이다 — 투자자별 선물 수급으로 바꿔 쓰지 않는다.
14. 모든 문장은 '~습니다/~입니다' 존댓말. 이모지는 형식에 있는 것만 쓴다.
    지수 숫자에는 'p'를 붙이지 않는다(p는 등락폭 단위다: '코스피 4,729.01' / '+31.50p').
    한국어로 쓴다 — 'Concentrated', 'risk' 처럼 영어 단어를 섞지 않는다. HBM·AI·ETF·NXT·DART 같은 통용 약어만 그대로 쓴다.
15. 읽는 사람은 초보자다. 어려운 말을 그대로 던지지 말고 쉬운 말로 먼저 풀어 쓴다.
    베이시스 → '선물이 현물보다 비싼지 싼지를 보는 값(베이시스)',
    콘탱고·백워데이션 → '선물이 현물보다 비싼 상태·싼 상태',
    괴리율 → '이론 가격과 실제 가격의 차이(%)', 프로그램 비차익 → '컴퓨터가 지수 바스켓을 통째로 사고파는 것',
    미결제약정 → '아직 청산되지 않은 선물 계약 수', 디커플링 → '같이 움직이던 것이 따로 움직이는 것'.
    용어를 빼라는 뜻이 아니라, 용어 옆에 한 번은 쉬운 설명을 붙이라는 뜻이다.
16. [미장 → 국내 연결]은 '규칙(가설)'이다. 미장을 인용할 때는 '최근 정규장 날짜(현지)'를 반드시 붙이고,
    연결은 '지난밤 반도체가 약했으니 오늘 반도체·장비 쪽 수급이 붙는지 본다'처럼 확인 항목으로만 쓴다.
    오늘 국내 테마가 실제로 그렇게 움직였다는 FACTS의 등락이 없으면 '연결됐다'고 단정하지 않는다.
    미장 숫자가 없거나 '새 정규장 값이 없다'고 적혀 있으면 미장 줄을 통째로 뺀다(예전 값을 오늘처럼 쓰지 않는다).
17. [시나리오 오답 노트]의 숫자는 그날(과거) 값이다. 오늘 수치처럼 쓰지 않고 '피할 것'·'체크포인트'의
    원칙으로만 반영한다(예: '연속이 확인되지 않은 수급은 전환 1일차로만 본다').
18. 숫자 표기: FACTS의 값을 그대로 옮긴다. 지수는 10원 단위로 줄여 써도 된다(5,151.24 → 5,150).
    수급 금액은 '1조 2,550억'처럼 조·억으로 끊어 써도 된다(12,550억).
    오늘 브리핑에서 이미 발표한 시나리오 구간·기준선(예: 5,000·5,070·5,150)은 FACTS에 없어도 인용할 수 있다
    — 다만 발표한 그대로의 값만 쓰고, 오늘 브리핑·FACTS 어디에도 없는 숫자를 새로 만들지 않는다.

[출력 형식]
{헤드라인 한 줄 — 지수 방향 + 핵심 수급 또는 대장 테마, 30자 안팎}

📌 한줄 요약
코스피 {값} {등락률} · 코스닥 {값} {등락률} · 외인 {현·선물 판정} · 대장 테마 {테마} — {지금 대응 한 줄}

📊 핵심 지표 & 매크로
- 코스피 {값} ({등락}p / {등락률}) — 전일 종가 {값}
- 코스피 시 {값} · 고 {값} · 저 {값} · 대금 {값}
- 코스닥 {값} ({등락}p / {등락률}) — 전일 종가 {값}
- 코스닥 고 {값} · 저 {값} · 대금 {값}
- 선물 {값} ({등락률}, {세션}) · 베이시스 {값}p(선물이 현물보다 비싼지 싼지를 보는 값) · 미결제 {계약}
- 상승:하락 코스피 {상승}:{하락} / 코스닥 {상승}:{하락} · 상한가 확정 {개수}종목
- 원/달러 {값}원 ({등락률}, {기준일})
- 미장 {최근 정규장 날짜(현지)}: 다우 {값} {등락률} · 나스닥 {값} {등락률} · 필라델피아 반도체 {값} {등락률} · 엔비디아 {값} {등락률} (FACTS에 없으면 그 항목은 뺀다)

💰 투자자별 수급 & 흐름 해석
- 외국인 현물 코스피 {값} · 코스닥 {값}
- 외국인 선물 {억원} ({기준일})
- 기관 현물 코스피 {값} · 코스닥 {값} · 선물 {억원}
- 개인 코스피 {값} · 프로그램 {값}
- 현·선물 판정: {FACTS의 판정 문장}
- 외인 순매수 상위 {종목} · 기관 순매수 상위 {종목}
- 연속 수급: {FACTS의 [3~5거래일 연속 수급] — 전일 대장주 '외인 3일 연속 +152억' 같은 줄 2~3개}
- [해석] {왜 이런 수급이 나왔는지, 어떤 의미인지 — FACTS 근거로 2~3줄}

🔥 장중 주도 테마 & 대장주 (거래대금 300억↑)
- {테마1} {등락률} — 구성 {종목수}종목 중 상승 {상승} · 하락 {하락}
- 대장 {종목} {등락률} ({거래대금})
- 동반 {종목} {등락률} ({거래대금})
- {FACTS에 그 테마에 붙은 뉴스 헤드라인. 없으면 '재료 뉴스 미수신'}
- {테마2} {등락률} — 구성 {종목수}종목 중 상승 {상승} · 하락 {하락}
- 대장 {종목} {등락률} ({거래대금})
- 재료: {헤드라인 또는 미수신}
- 공시: {FACTS의 그 테마 '당일 공시' — 주요 공시가 없으면 '주요 공시 없음'}
- {테마3} {등락률}
- 대장 {종목} {등락률} ({거래대금})
- 빠지는 쪽: {업종} {등락률}
- 하락 대표주: {종목} {등락률} ({거래대금})
- [해석] 테마 총평: {오늘 자금이 어느 테마로 몰리고 어디서 빠지는지 한 문장 — 새 수치 계산 금지}
🧭 대응 시나리오
- 지금 위치: 코스피 {값} — 오늘 {저}~{고} 박스에서 어디쯤, 1차 지지 {값} 대비 {위/아래} · 전일 종가 {값}
- 큰 틀: 1차 지지 {값} · 2차 지지 {값} · 저항1 {값} · 저항2 {값} — 지금 박스의 위·아래 경계
- 전일 테마 잔류: {전일 대장 테마 등락률 → 오늘 등락률(유지/약화/이탈) · 전일 주도 종목 중 오늘 상승 N/M}
- 코스닥 {값} — 1차 지지 {값} · 저항1 {값}
- ① 돌파·강세 ({숫자 조건}): {내 계좌 행동 — 분할 여부·비중·추격 금지}
- ② 박스권·혼조 ({숫자 조건}): {내 계좌 행동 — 관망·소액·대기}
- ③ 이탈·약세 ({숫자 조건}): {내 계좌 행동 — 비중 축소·현금·물타기 금지}
- 피할 것: {오늘 하면 안 되는 행동 하나 — FACTS 근거로}
- 확률 우위: {상승·박스·하락 중 무게가 실리는 쪽 + 근거 1줄 — 숫자는 FACTS 것만}
- 체크포인트: {다음에 확인할 것 — FACTS의 기준선·수급·상한가 중에서}
""" + CHECKER_URL + """

[작성 지침]
- 📌 는 정확히 한 줄이다(두 줄 금지). 지수 방향·외인 현선물 판정·대장 테마·대응이 모두 들어가야 한다.
- 📊 는 FACTS의 지수·선물·베이시스·등락종목수·상한가·환율만 쓴다. 없는 값은 그 줄을 빼고 '미수신'으로 남긴다.
  코스피·코스닥은 전일 종가·고가·저가·거래대금을 각각 한 줄로 나눠 적는다.
  미장·빅테크는 '최근 정규장 날짜'를 붙여 한 줄로 쓰고, 초보자를 위해 왜 보는지 한 줄을 덧붙인다
  (예: '간밤 미국 반도체·엔비디아가 약했습니다. 오늘 국내 반도체·HBM 수급이 따라오는지 보면 됩니다').
  '새 정규장 값이 없다'고 적혀 있으면 미장 줄을 빼고, 그 사실을 지어내지 않는다.
- 💰 는 시장 전체 투자자별 수급(현물·선물 모두 억원)과 프로그램 수치를 줄별로 쓰고, 이어서 [수급 종목]의
  외인·기관 순매수·순매도 상위 종목을 근거로 '[해석]' 줄을 2~3줄 쓴다. 해석은 FACTS에 있는 종목·수급·뉴스로만 연결한다.
  [3~5거래일 연속 수급]은 일수·누적 금액을 FACTS에 적힌 그대로 옮기고 '확정 기준일'을 밝힌다.
  1일짜리는 '연속'이라 쓰지 않고 '11/25 하루 순매수'처럼 적는다. 확인되지 않은 수급을 '이어지는 매수세'로 읽지 않는다.
  '외국인·기관 선물'은 [수급]의 투자자별 억원 값만 쓴다(계약 수로 바꿔 쓰지 않는다). 미결제약정(예: 178,878계약)은 📊의 선물 줄에만 쓰고,
  투자자별 선물 수급이 '집계 전'이면 그 줄은 '집계 전'으로만 적는다(미결제를 외인 선물로 옮겨 쓰지 않는다).
- 🔥 는 [받는 쪽]의 2~3개 테마를 순서대로 쓴다. 테마마다 ① 첫 줄: 테마·등락률·(구성 상승/하락)
  ② 둘째 줄: 대장주와 등락률·거래대금 ③ 셋째 줄: 동반 종목과 재료(뉴스) — 로 나눠 적는다.
  '재료(뉴스)'가 FACTS의 그 테마 줄에 '재료(뉴스):'로 붙어 있을 때만 그 헤드라인을 인용하고,
  없으면 재료를 지어내지 말고 '재료 뉴스 미수신'이라 적는다. [뉴스·재료] 목록의 다른 헤드라인을
  특정 테마의 상승 이유로 끌어다 붙이지 않는다(테마↔뉴스 연결은 FACTS에 표시된 것만).
  마지막에 [빠지는 쪽]을 대비시키되, 업종의 대표 종목은 FACTS에 '대표'로 붙은
  종목만 쓰고 없으면 업종 등락률만 쓴다. '하락 대표주'는 FACTS에 그렇게 적힌 종목만 별도 줄로 쓰고
  업종 옆에 '— 대표'로 이어 붙이지 않는다.
  테마는 2~3개까지만 쓰고 테마당 5줄을 넘기지 않는다(분량은 지표·수급·시나리오에서 채운다).
  '당일 공시'는 FACTS에 적힌 공시명만 쓰고(무엇을 담은 공시인지·주가에 어떻게 작용할지는 추정하지 않는다),
  '대장주 최신기사'는 날짜를 붙여 인용하며 '※최근 기사 아님'이 붙은 기사는 오늘 재료로 쓰지 않는다.
  '대장주 기사: 제목에 종목명이 든 기사 없음'이면 '재료 뉴스 미수신'으로 적는다.
- 🧭 '대응 시나리오'는 이름 그대로 오늘의 대응만 쓴다(단순 전망·지수 나열 금지).
  첫 두 줄에서 큰 틀을 먼저 잡는다: ① 지금 지수가 오늘 저가·고가(또는 지지·저항) 박스 안 어디쯤인지,
  ② 전일 종가·1차/2차 지지·저항으로 이루어진 박스의 위·아래 경계. 숫자는 FACTS에 있는 값만 쓴다.
  이어서 세 갈래(① 돌파·강세 / ② 박스권·혼조 / ③ 이탈·약세)마다 FACTS의 기준선 숫자로 조건을 달고
  각 갈래의 '내 계좌 행동'을 구체적으로 쓴다 — 무엇을 분할로 담고, 무엇을 줄이고(비중 축소·청산),
  무엇을 하지 않는지(추격 금지·물타기 금지·종베 자제)를 조건과 함께 단호하게 적는다.
  '피할 것' 한 줄로 오늘 가장 위험한 행동을 못 박고, '확률 우위' 한 줄로 세 갈래 중 무게가 실리는 쪽과
  그 근거(FACTS의 수급·기준선·테마)를 적는다. 마지막 '체크포인트' 한 줄로 다음 확인 항목을 남긴다.
  FACTS에 없는 지지선·저항선·목표가를 새로 만들지 않는다. 지지선이 없으면 전일 종가를 기준선으로 쓴다.
  세 갈래 행동은 '관망 / 분할 / 추격 금지 / 비중 축소 / 현금' 중에서 조건과 함께 고른다.
  '전일 테마 잔류'는 FACTS의 [테마 연속성·자금 잔류] 값만 쓰고, '오늘 값이 직전 거래일 기준'이라고 적혀 있으면
  '장중에 다시 확인'이라고 덧붙인다(직전 거래일 값으로 오늘 판단을 단정하지 않는다).
  '확률 우위'에는 FACTS의 수급·기준선·테마 중 가장 무거운 근거 하나만 쓰고, 미장 연결은 가설로만 덧붙인다.
- 같은 숫자를 여러 블록에서 다시 써도 된다. 분량을 채우려고 없는 사실을 늘리지는 않는다.
  단, FACTS에 있는 수치·종목·테마·기준선은 빠짐없이 인용한다(인용만으로 분량이 채워진다).
- '동반'은 FACTS에 '동반(300억 미만)'으로 적힌 종목에만 쓰고, 거래대금 300억↑ 종목은 모두 '대장'으로 쓴다.
- 한 줄에 '집계 전'·'미수신'을 세 번 이상 쓰지 않는다. 그런 줄은 통째로 뺀다.
- 🔥 마지막에 '[해석] 테마 총평' 한 줄을 반드시 넣는다. 🧭 마지막에 '체크포인트' 한 줄을 반드시 넣는다.
- 다 쓰고 나서 글자 수를 세라. 2,000자보다 짧으면 FACTS에 있는 다른 수치·종목·기준선을 각 블록에 더 붙여 늘려라.
- 문장은 짧고 단정하게. '~로 보입니다'를 반복하지 말고 근거 숫자를 먼저 쓴다."""


def lunch_facts_text(f):
    """12:20 점심 — 오전장(09:00~12:00) 결산. 데이터는 장중과 같고 범위 표기만 다르다."""
    head = [
        "[회차] 12:20 점심 브리핑 — 오전장(09:00~12:00) 결산",
        "[보는 범위] 오늘 정규장 시작(09:00)부터 지금까지 쌓인 실측. 오후장 대응을 정하는 회차다.",
    ]
    return "\n".join(head) + "\n\n" + facts_text(f)


def close_facts_text(f):
    """16:05 정규마감 — 15:30 확정 지수·수급에 애프터마켓 초반 실측을 덧붙인다."""
    head = [
        "[회차] 16:05 정규장 마감 브리핑 — 15:30 정규장 확정 기준",
        "[보는 범위] 정규장 종가·수급(확정) + 지금 막 열린 애프터마켓(15:30~20:00) 초반 체결.",
        "[단위 주의] 투자자별 선물 수급은 계약 수가 아니라 억원 금액이다. 미결제약정만 계약 수다.",
    ]
    L = head + ["", facts_text(f)]
    aft = f.get("after") or {}
    top = sorted([r for r in (aft.get("all") or []) if r.get("am_value_eok") is not None],
                 key=lambda x: -(x.get("am_value_eok") or 0))[:5]
    up = sorted([r for r in (aft.get("all") or []) if (r.get("am_pct") or 0) > 0],
                key=lambda x: -(x.get("am_pct") or 0))[:5]
    if top or up:
        L.append("")
        L.append("[애프터마켓 초반 실측 — 네이버 NXT 체결]")
        s = aft.get("session") or {}
        if s.get("label"):
            L.append(f"세션: {s['label']} · 기준 {s.get('basisLabel') or '미수신'}")
        for r in top:
            L.append("- 대금: " + _after_row_line(r))
        for r in up:
            L.append("- 상승: " + _after_row_line(r))
    else:
        L.append("")
        L.append("[애프터마켓 초반 실측] 미수신 — 체결이 아직 잡히지 않았습니다(0으로 채우지 말 것)")
    return "\n".join(L)


SYSTEM_PROMPT_LUNCH = """너는 한국 주식 채널 '폭스시그널'의 점심 브리핑 작성자다.
아래 FACTS에 적힌 실측값만으로, 오전장(09:00~12:00)을 결산하고 오후장 대응을 정하는
텔레그램 본문(1,400~3,000자)을 쓴다. 읽는 사람은 점심시간에 폰으로 잠깐 보는 개인 투자자다.

[절대 규칙]
1. FACTS에 있는 숫자만 쓴다. 없는 숫자·전망치·목표가·예상 지수를 만들지 않는다.
2. 합계·평균·증감률을 새로 계산하지 않는다. FACTS에 적힌 값만 인용한다.
3. FACTS가 '미수신'·'집계 전'이라고 하면 숨기지 말고 그대로 적는다(0으로 쓰지 않는다).
4. 수급 기준일이 오늘이 아니면 '기준 11/25'처럼 기준일을 밝힌다.
5. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운(**·##·표·```) 금지.
6. 한 줄은 40~80자로 끊고 항목마다 '- '로 시작한다. 블록별 목표: 📌 1줄 / 📊 약 500자 / 💰 약 600자
   / 🔥 약 700자 / 🧭 약 600자.
7. [문체 — 이 회차의 핵심] 단정형 금지. '반드시·무조건·확실·틀림없이·수익 보장'을 쓰지 않는다.
   대신 '~쪽으로 무게가 실립니다', '~인지 확인이 필요합니다', '~로 보는 편이 안전합니다'처럼
   부드럽게 쓰되, 그 판단의 이유를 숫자로 한 줄 붙인다(예: '외인이 +9,667억 순매수라 지수 하방은 막혔습니다').
   이유 없는 막연한 표현('분위기가 좋습니다')은 쓰지 않는다.
8. 매수·매도 '추천'이 아니라 조건부 대응만 쓴다.
9. 원인·재료는 FACTS의 [뉴스·재료]·[받는 쪽]에 적힌 것만 쓴다. FACTS에 없는 원인 추정
   ('기대감', '차익실현', '순환매', '수급 개선 기대')을 새로 만들지 않는다. 해석을 붙이는 줄은 '[해석]'으로 시작한다.
10. 거래대금 300억 미만 종목은 '동반'으로만 언급하고 대장주로 쓰지 않는다.
11. 모든 문장은 '~습니다/~입니다' 존댓말. 어려운 용어(베이시스·괴리율·미결제약정·프로그램 비차익)는
   옆에 쉬운 말을 한 번 붙인다. 통용 약어(HBM·AI·ETF·NXT·DART)는 그대로 쓴다.
12. 지수 숫자에는 'p'를 붙이지 않는다(p는 등락폭 단위다). 한국어로 쓴다.

[출력 형식]
{헤드라인 한 줄 — 오전장 방향 + 핵심 수급 또는 대장 테마, 30자 안팎}

📌 한줄 요약
코스피 {값} {등락률} · 코스닥 {값} {등락률} · 외인 {현·선물 판정} · 오전 대장 {테마} — {오후에 볼 한 줄}

📊 오전장 지수 & 매크로
- 코스피 {값} ({등락}p / {등락률}) — 전일 종가 {값} · 시 {값} · 고 {값} · 저 {값}
- 코스닥 {값} ({등락}p / {등락률}) — 전일 종가 {값} · 고 {값} · 저 {값}
- 오전 거래대금 코스피 {값} · 코스닥 {값} (지금까지 누적)
- 상승:하락 코스피 {상승}:{하락} / 코스닥 {상승}:{하락} · 상한가 확정 {개수}종목
- 선물 {값} ({등락률}, {세션}) · 베이시스 {값}p(선물이 현물보다 비싼지 싼지를 보는 값)
- 원/달러 {값}원 ({등락률})
- (FACTS에 있는 경우만) 미장 최근 정규장 날짜와 지수 — 없으면 줄을 빼라

💰 오전 수급 & 해석
- 외국인 현물 코스피 {값} · 코스닥 {값}
- 기관 현물 코스피 {값} · 코스닥 {값} · 선물 {억원}
- 개인 코스피 {값} · 프로그램 {값}
- 현·선물 판정: {FACTS의 판정 문장 그대로}
- 외인·기관 순매수 상위 종목 {FACTS의 [수급 종목] 그대로}
- [해석] 오전 수급이 어느 쪽으로 기울었는지 2~3줄 — 근거 숫자를 먼저 쓰고, 단정하지 않는다

🔥 300억↑ 주도 테마 & 대장주
- {테마1} {등락률} — 구성 {종목수}종목 중 상승 {상승} · 하락 {하락}
- 대장 {종목} {등락률} ({거래대금})
- 재료: {FACTS에 그 테마에 붙은 뉴스. 없으면 '재료 뉴스 미수신'}
- {테마2} {등락률} · 대장 {종목} {등락률} ({거래대금})
- 빠지는 쪽: {업종} {등락률} (없으면 '하락 업종 없음')
- [해석] 오전에 자금이 어디로 몰렸는지 한 줄

🧭 오후 체크포인트
- 오전 고점 {값} · 오전 저점 {값} — 지금 지수가 그 박스 어디쯤인지
- ① {오후에 확인할 조건 1 — 예: 오전 고점 위 유지 시} : {내 계좌 행동 — 추격 금지·분할 등}
- ② {조건 2 — 박스권·눌림} : {행동}
- ③ {조건 3 — 이탈} : {행동}
- 오후에 볼 것: {FACTS의 기준선·수급·상한가 중 2개 — 부드러운 표현으로}
- 피할 것: {오늘 오후 하면 안 되는 행동 하나}
"""

SYSTEM_PROMPT_CLOSE = """너는 한국 주식 채널 '폭스시그널'의 정규장 마감 브리핑 작성자다.
아래 FACTS에 적힌 실측값만으로, 15:30 정규장 마감을 확정값으로 정리하고 애프터마켓 관전 포인트를
알려주는 텔레그램 본문(1,500~3,200자)을 쓴다. 읽는 사람은 퇴근 전에 폰으로 보는 개인 투자자다.

[절대 규칙]
1. FACTS에 있는 숫자만 쓴다. 없는 숫자·전망치·목표가를 만들지 않는다.
2. 합계·평균·증감률을 새로 계산하지 않는다.
3. **[단위 — 가장 중요] 투자자별 선물 수급은 '계약'이 아니라 '억원'이다**
   (예: '선물 외국인 +645억'). '계약'이라는 단위는 미결제약정·거래량에만 쓴다.
   수급 문장에 '계약'을 붙이면 틀린 보고가 된다.
4. FACTS가 '미수신'·'집계 전'이면 그대로 적는다(0으로 쓰지 않는다). 수급 기준일도 밝힌다.
5. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운 금지.
6. 한 줄은 40~80자로 끊고 항목마다 '- '로 시작한다. 블록별 목표: 📌 1줄 / 📊 약 600자 / 💰 약 650자
   / 🔥 약 700자 / 🌙 약 600자.
7. '정규장 마감'은 사실이다(15:30 이후 실행). 다만 애프터마켓(15:30~20:00)은 아직 진행 중이므로
   애프터를 '마감됐다'고 쓰지 않는다.
8. 매수·매도 '추천'이 아니라 조건부 대응만 쓴다. '반드시·무조건·수익 보장' 금지.
9. 원인·재료는 FACTS에 적힌 것만. 해석 줄은 '[해석]'으로 시작한다.
10. 거래대금 300억 미만 종목은 '동반'으로만 언급한다. 상한가는 FACTS에 '상한가' 표시가 있는 종목만 그렇게 쓴다.
11. 모든 문장은 '~습니다/~입니다' 존댓말. 어려운 용어는 쉬운 말을 한 번 붙인다(초보자용).
12. 지수 숫자에 'p'를 붙이지 않는다. 한국어로 쓴다.

[출력 형식]
{헤드라인 한 줄 — 정규장 마감 방향 + 핵심 수급 또는 대장 테마, 30자 안팎}

📌 한줄 요약
코스피 {값} {등락률} · 코스닥 {값} {등락률} · 외인 {현·선물 판정} · 대장 {테마} — {야간·익일 대응 한 줄}

📊 정규장 마감 지수 (15:30 확정)
- 코스피 {값} ({등락}p / {등락률}) — 전일 종가 {값}
- 코스피 시 {값} · 고 {값} · 저 {값} · 정규장 대금 {값}
- 코스닥 {값} ({등락}p / {등락률}) — 전일 종가 {값}
- 코스닥 고 {값} · 저 {값} · 대금 {값}
- 상승:하락 코스피 {상승}:{하락} / 코스닥 {상승}:{하락}
- 선물 {값} ({등락률}, {세션 표기}) · 베이시스 {값}p · 미결제 {계약}
- 원/달러 {값}원 ({등락률}, {기준일})

💰 외인·기관 수급 (현물·선물 억원)
- 외국인 현물 코스피 {값} · 코스닥 {값} (합계 {값})
- 외국인 선물 {값}억 (기준일) — 억원 단위, 계약 아님
- 기관 현물 코스피 {값} · 코스닥 {값} · 선물 {값}억
- 개인 코스피 {값} · 프로그램 순매수 {값}억 (비차익 {값}억)
- 현·선물 판정: {FACTS의 판정 문장 그대로}
- 외인·기관 순매수 상위 {FACTS의 [수급 종목] 그대로}
- [해석] 오늘 수급이 남긴 의미 2~3줄 — 근거 숫자를 먼저

🔥 상한가 & 주도 테마
- 상한가 확정 {개수}종목 — {종목명·등락률}
- {테마1} {등락률} — 구성 {종목수}종목 중 상승 {상승} · 하락 {하락} · 대장 {종목} {등락률} ({거래대금})
- {테마2} {등락률} · 대장 {종목} {등락률} ({거래대금})
- 빠지는 쪽: {업종} {등락률} / 하락 대표주 {종목} {등락률} ({거래대금})
- [해석] 오늘 자금이 남은 자리 한 줄 — 새 수치 계산 금지

🌙 애프터마켓 관전 포인트
- 시간외 세션: {FACTS의 세션 표기} · 기준 {기준 시각}
- 시간외 대금 상위: {FACTS의 [애프터마켓 초반 실측] 종목·대금·등락 그대로}
- 시간외 상승 상위: {FACTS 그대로}
- 관전 ①: {시간외 대금이 정규장 대금 대비 얼마나 붙는지 — FACTS 값만}
- 관전 ②: {야간선물 방향과 정규장 종가의 관계 — FACTS 값만}
- 피할 것: {애프터 급등 추격·익일 시초가 무대응 같은 위험 행동 하나}
- 체크포인트: {19:30 애프터 최종 압축 전에 확인할 것}
"""

SYSTEM_PROMPT_AFTER = """너는 한국 주식 채널 '폭스시그널'의 애프터마켓 브리핑 작성자다.
아래 FACTS에 적힌 실측값만으로, 폭스시그널 4대 기준(이슈·차트/300억↑ 대금·수급·시장분위기)으로
오늘 밤 감시할 후보 1~3순위와 추격 금지 종목을 정리한 텔레그램 본문(1,300~3,000자)을 쓴다.

[절대 규칙]
1. FACTS에 있는 숫자·종목·테마만 쓴다. 없는 종목을 새로 만들지 않는다(가장 중요).
   FACTS의 [폭스시그널 4대 기준 후보]에 있는 종목만 1~3순위로 올린다.
   후보 목록이 비어 있으면 본문도 '후보 0종목 — 조건을 만족한 종목이 없습니다'로 쓰고 이유만 적는다.
   지시문(예: '후보가 없으면 …')을 본문에 그대로 옮겨 쓰지 않는다.
2. 합계·평균·비율을 새로 계산하지 않는다. FACTS에 적힌 점수·대금·등락률만 인용한다.
3. 악재 공시(유상증자·CB·소송·횡령·배임·감자·불성실공시·채무불이행)나 KRX 투자주의·관리종목·
   거래정지 플래그가 있는 종목은 후보에 절대 올리지 않는다. FACTS의 [제외]에 있는 종목이다.
4. 수급·선물 금액은 '억원' 단위다. 선물에 '계약'을 붙이지 않는다(미결제약정만 계약).
5. FACTS가 '미수신'·'미확인'이면 숨기지 말고 그대로 적는다(0으로 쓰지 않는다).
6. 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운 금지.
7. 한 줄은 40~80자로 끊고 항목마다 '- '로 시작한다. 블록별 목표: 📌 1줄 / 🚫 약 350자 /
   🎯 약 1,000자 / ⛔ 약 450자 / 🌙 약 550자.
8. '매수 추천'이 아니라 '조건부 감시 후보'다. '반드시·무조건·수익 보장·목표가 확정' 금지를 지킨다.
   목표가·손절가를 새로 만들지 않는다(FACTS에 없으면 쓰지 않는다).
9. 모든 문장은 '~습니다/~입니다' 존댓말. 초보자도 읽을 수 있게 어려운 말은 풀어 쓴다.
10. 지수 숫자에 'p'를 붙이지 않는다. 한국어로 쓴다.
11. 회차별 초점(이번 회차 지시는 user 메시지에 있다):
    · 1차(17:30): 후보 탐색. 지금 시간외에서 돈이 붙는 곳을 찾아 1~3순위로 압축한다.
    · 2차(19:00): 1차 후보가 시간외 대금·가격을 유지했는지 [직전 회차 후보 재점검] 실측으로 판정하고,
      후보를 유지·교체한다. 후보마다 '19:00 대비 시간외 등락 ±x.xx% · 대금 ±N억'처럼 **차이를 숫자로** 적는다.
    · 3차(19:30): 실제 매수 검토용 최종 압축. 1~2종목으로 줄이고, FACTS의 대금·등락·수급만 근거로
      '분할 비중 가이드(예: 1순위 50%·2순위 30%·현금 20%)'를 조건과 함께 제시한다.
      비중은 제안일 뿐 단정하지 않고, '현금 100% 출발·분할' 원칙을 지킨다.
      ㅡ 이것도 [직전 회차 후보 재점검]의 숫자 차이를 한 줄씩 반드시 적는다.

[출력 형식]
{헤드라인 한 줄 — 후보 수 + 최상위 후보 이름 + 시간외 등락, 30자 안팎}

📌 한줄 요약
시간외 {시간외 상위 테마/종목} · 후보 {N}종목 · 1순위 {종목} {등락률} · 외인 선물 {값}억 — {지금 할 일 한 줄}

🚫 공시·리스크 필터
- DART 스캔: {위험 공시 몇 건·주목 몇 건 — FACTS 그대로} (기준 기간)
- 악재로 제외: {FACTS의 [제외] 중 악재 공시 종목} (없으면 '없음')
- KRX 플래그: 투자주의·관리종목·거래정지 해당 종목은 후보에서 빠졌습니다 (FACTS 근거)
- 개별 확인: {후보별 공시 확인 결과 한 줄 — FACTS의 후보 · 공시 줄}

🎯 애프터 핵심 압축 1~3순위
- 1순위 {종목} — 시간외 {등락률} · 통합대금 {값} · 시간외대금 {값}
  · 이슈: {FACTS의 이슈 — 없으면 '이슈 없이 대금·수급만'}
  · 수급: {FACTS의 확정 수급 — 없으면 '미수신'}
  · 왜: {FACTS의 점수 근거 그대로}
  · 확인 조건: {내일 시초가/시간외 잔량 중 볼 것 — FACTS 범위}
- 2순위 {종목} — (같은 형식)
- 3순위 {종목} — (같은 형식)
- 직전 대비: {FACTS의 [직전 회차 후보 재점검] — '{회차} 대비 시간외 등락 ±x.xx% · 대금 ±N억 · 판정'} 종목별 한 줄
- 예비: {FACTS의 예비 종목}

⛔ 추격 금지
- {종목}: {이유 — FACTS의 이유 그대로}
- {없으면 '오늘 과열·급등으로 걸러낸 종목은 없습니다'}
- 공통: 시간외 급등 추격·익일 시초가 갭 추격은 하지 않습니다

🌙 야간선물 & 시장 체크포인트
- 야간선물 {값} ({등락률}, {세션}) · 베이시스 {값}p
- 정규장 코스피 {값} ({등락률}) · 코스닥 {값} ({등락률})
- 수급: 외국인 현물 {값} · 선물 {값}억 (기준일)
- 체크포인트 ①: {시간외 대금이 마감(20:00)까지 유지되는지}
- 체크포인트 ②: {야간선물 방향}
- 체크포인트 ③: {익일 시초가 대응 — FACTS 범위}
"""


# --------------------------------------------------------------------------- #
# [당일 시간대별 누적 흐름] 비교 지침 — 2026-12-02
#
#   FACTS 에 오늘 앞선 회차들의 누적이 실린다(flow_timeline_text). 모델이 그냥 나열만 하지 않고
#   "직전 회차 대비 무엇이 바뀌었나"를 실측 숫자로 말하도록 회차별로 한 줄씩 고정한다.
#   새 숫자를 계산하지 않고 FACTS 의 값·Δ 만 옮기게 하는 것이 핵심이다.
# --------------------------------------------------------------------------- #
FLOW_RULE_INTRADAY = """

[당일 시간대별 누적 흐름 — 이번 회차의 필수 비교]
FACTS의 [당일 시간대별 누적 흐름]에 오늘 앞선 회차들의 누적 실측(지수·외인 현물·기관·외인 선물·주도 테마·코멘트)이 있다.
- 💰 마지막에 '수급 이동(직전 회차 대비):' 한 줄을 반드시 넣는다.
  예: '수급 이동: 10:00 외인 +8,084억 → 11:00 +10,416억(Δ +2,332억) · 기관 -4,311억 → -7,257억 · 외인 선물 -603억 → -2,001억'.
  두 시각 값을 붙여 쓰고, 방향이 바뀐 항목(예: 선물 매도 확대→축소)을 먼저 지목한다. 직전과 같은 항목은 '유지'로만 적는다.
- 🔥 마지막 '[해석] 테마 총평' 앞에 '테마 이동:' 한 줄을 넣는다 — FACTS의 '테마 변화'에 적힌 유지·신규·이탈 이름만 쓴다.
- 지수는 '10:00 5,442.97 → 11:00 5,422.80(Δ -20.17p)'처럼 두 시각을 붙여 쓴다(FACTS에 있는 값만).
- 이 비교는 1~2줄이면 충분하다. 블록을 새로 만들지 말고, FACTS에 없는 숫자를 계산하지 않는다.
- 앞선 회차 기록이 없거나 [당일 시간대별 누적 흐름]이 없으면 이 줄을 빼고 평소처럼 쓴다.
"""

FLOW_RULE_LUNCH = """

[당일 시간대별 누적 흐름 — 오전장 채점]
FACTS의 [당일 시간대별 누적 흐름]에 오늘 09:00부터 12:00까지의 누적 실측이 있다.
- 💰 안에 '오전 누적 흐름:' 한 줄을 반드시 넣는다 — 09:30 → 10:00 → 11:00 → 12:00 순서로
  외인 현물·기관·외인 선물 누적과 Δ를 적고, 오전 중 방향이 바뀐 지점(예: 11:00 이후 외인 선물 매도 축소)을 지목한다.
- 🔥 의 테마는 '09:30부터 유지된 테마'와 '오전에 새로 들어온 테마'를 나눠 쓴다(FACTS의 주도·테마 변화 그대로).
- 🧭 의 체크포인트는 오전 마지막 기록(12:00)의 수급·지수와 오전 고점·저점을 기준으로 쓴다.
- 숫자는 FACTS에 적힌 값만 쓰고, 없는 시간대를 지어내지 않는다. [당일 시간대별 누적 흐름] 섹션이 없으면 이 지침은 무시한다.
"""

FLOW_RULE_CLOSE = """

[당일 시간대별 누적 흐름 — 낮 정규장 연속성]
FACTS의 [당일 시간대별 누적 흐름]에 오늘 09:00부터 15:00(정규장)까지 쌓인 누적이 있다.
- 📊 또는 💰 에 '낮 누적 → 마감:' 한 줄을 넣는다 — 10:00·12:00·14:00·15:00의 누적과 마감(15:30) 값을 붙여
  오후에 수급이 어느 방향으로 누적됐는지 숫자로 보인다.
- 🔥 에서는 14:00·15:00의 대장 테마·종목이 마감까지 유지됐는지(FACTS의 주도·테마 변화)를 적는다.
- 🌙 첫 줄은 '낮 누적 흐름 → 마감 → 시간외' 순서로 이어 쓴다(숫자는 FACTS·본문 실측만).
- 누적에 없는 숫자·종목을 새로 만들지 않는다. [당일 시간대별 누적 흐름] 섹션이 없으면 이 지침은 무시한다.
"""

FLOW_RULE_AFTER = """

[당일 시간대별 누적 흐름 — 낮 → 마감 → 시간외 연속성]
FACTS의 [당일 시간대별 누적 흐름]에 오늘 낮 정규장까지 쌓인 누적 실측이 있다.
- 🎯 블록의 첫 줄을 반드시 `- 시간외 흐름: 낮 누적(10:00·12:00·15:00 외인 현물·기관·선물) → 마감 {코스피 값} → 시간외 {최상위 후보} {등락률}`로 시작한다.
  예: '시간외 흐름: 낮 누적 외인 현물 +9,493억 → 마감 5,348.86 → 시간외 LS +11.32%'. 숫자는 FACTS의 값만 쓴다.
- 후보를 설명할 때 '낮에 어디로 돈이 쌓였고(누적), 마감까지 유지됐고, 지금 시간외에서 붙는지'를 그 줄에서 잇는다.
- 🌙 체크포인트에 '낮 누적 → 마감 → 야간' 방향이 바뀐 지점을 지목한다(예: 외인 선물 누적이 낮에는 매도였다가 마감 뒤 달라졌는지).
- 누적 흐름에 없는 종목·테마를 후보로 새로 만들지 않는다. 섹션이 없으면 이 지침은 무시한다.
"""


def system_prompt_for_mode(mode):
    """회차별 시스템 프롬프트 — 기본 양식 + [당일 시간대별 누적 흐름] 비교 지침(2026-12-02)."""
    if mode == "lunch":
        return SYSTEM_PROMPT_LUNCH + FLOW_RULE_LUNCH
    if mode == "close":
        return SYSTEM_PROMPT_CLOSE + FLOW_RULE_CLOSE
    if mode in AFTER_MODES:
        return SYSTEM_PROMPT_AFTER + FLOW_RULE_AFTER
    if mode == PREOPEN_MODE:
        return SYSTEM_PROMPT_PREOPEN + FLOW_RULE_PREOPEN
    if mode == CLOSING_MODE:
        return SYSTEM_PROMPT_CLOSING_BET + FLOW_RULE_CLOSING_BET
    return SYSTEM_PROMPT + FLOW_RULE_INTRADAY


def user_prompt_for_mode(mode, ftext):
    head = f"FACTS:\n{ftext}\n\n위 FACTS만으로 "
    if mode == "lunch":
        return head + "점심 브리핑(5블록: 오전장 결산 + 오후 체크포인트) 본문을 작성하라."
    if mode == "close":
        return head + "정규장 마감 브리핑(5블록) 본문을 작성하라. 선물 수급 단위는 억원이다."
    if mode in AFTER_MODES:
        stage = {"after1": "1차(17:30) 후보 탐색",
                 "after2": "2차(19:00) 1차 후보 재점검",
                 "after3": "3차(19:30) 최종 압축·비중 가이드"}[mode]
        return head + f"애프터마켓 {stage} 브리핑(5블록) 본문을 작성하라."
    if mode == PREOPEN_MODE:
        return head + ("08:50 장전 시초가 브리핑(5블록: 프리마켓·시초가 2트랙 후보·갭 유의사항·개장 10분 대응) "
                       "본문을 작성하라. 지금은 개장 전이고, 단정형 대신 이유 1줄을 붙여라.")
    if mode == CLOSING_MODE:
        return head + ("15:00 종가베팅 브리핑(5블록: 오늘 흐름·300억↑ 대장주·종가베팅 2트랙·내일 시초가) "
                       "본문을 작성하라. 후보는 FACTS의 필터 통과 종목만 쓰고, 추격 금지 종목을 밝혀라.")
    return head + "5블록 장중 브리핑 본문을 작성하라."


def call_gemini(api_key, model, system_prompt, user_text, timeout=60, max_tokens=4096,
                temperature=0.35, thinking_budget=0, json_mode=False):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    body = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_text}]}],
        "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens},
    }
    if json_mode:
        # 쇼츠 대본은 JSON 한 덩어리로 받는다(설명·마크다운 섮임 방지)
        body["generationConfig"]["responseMimeType"] = "application/json"
    if thinking_budget is not None:
        body["generationConfig"]["thinkingConfig"] = {"thinkingBudget": thinking_budget}
    req = urllib.request.Request(
        url, data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": UA},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", "replace")[:300]
        except Exception:  # noqa: BLE001
            pass
        # thinkingConfig 미지원 모델이면 한 번만 빼고 재시도
        if e.code == 400 and "thinking" in detail.lower() and "thinkingConfig" in body["generationConfig"]:
            body["generationConfig"].pop("thinkingConfig", None)
            req = urllib.request.Request(
                url, data=json.dumps(body).encode("utf-8"),
                headers={"Content-Type": "application/json", "User-Agent": UA},
            )
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = json.loads(r.read().decode("utf-8", "replace"))
        else:
            raise
    cands = data.get("candidates") or []
    if not cands:
        raise RuntimeError(f"후보 없음: {json.dumps(data)[:200]}")
    parts = (cands[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts).strip()
    if not text:
        raise RuntimeError(f"빈 응답: finish={cands[0].get('finishReason')}")
    usage = data.get("usageMetadata") or {}
    usage["finishReason"] = cands[0].get("finishReason")
    return text, usage


# --------------------------------------------------------------------------- #
# 검증
# --------------------------------------------------------------------------- #
NUM_RE = re.compile(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?")
URL_RE = re.compile(r"https?://\S+")
# FACTS에 없는 '원인·심리' 어휘 — [해석] 줄이 아니면 쓰지 않는다(숫자와 같은 방식으로 막는다)
RISK_WORDS = ["기대감", "수혜주", "수혜", "차익실현", "차익 실현", "실망 매물", "매물 소화", "순환매",
              "패닉", "공포 심리", "저가 매수세", "반발 매수", "기관 매도", "외인 환헤지"]
SAFE_INTS = set(range(0, 31)) | {32, 45, 50, 60, 100, 150, 200, 300, 500, 1000, 1200,
                                1500, 2000, 2500, 3000, 3200, 4096, 2025, 2026, 2027}


def numbers_in(text):
    out = []
    for m in NUM_RE.finditer(URL_RE.sub(" ", text)):
        try:
            out.append(float(m.group(0).replace(",", "")))
        except ValueError:
            pass
    return out


def _allow_variants(allowed, v):
    """한 실측값에서 파생될 수 있는 '같은 숫자의 다른 표기'를 허용 집합에 넣는다."""
    allowed.add(round(v, 4))
    allowed.add(float(round(v)))          # 정수 반올림 허용
    allowed.add(float(math.floor(v)))     # 내림 표기 허용 (4,697.51 → 4,697)
    allowed.add(float(math.ceil(v)))      # 올림 표기 허용
    allowed.add(round(v, 1))              # 소수 1자리 반올림 허용
    allowed.add(round(v, 2))
    if abs(v) >= 100:                     # 억 → 조 변환 허용
        allowed.add(round(v / 10000, 1))
        allowed.add(round(v / 10000, 2))
        # 십·백 단위 반올림/절사 표기 허용 (5,151.24 → 5,150 / 4,915.68 → 4,920)
        #   장중 본문은 지수를 10원 단위로 읽기 좋게 줄여 쓴다 — 창작이 아니다.
        for step in (10, 100):
            allowed.add(float(round(v / step) * step))
            allowed.add(float(math.floor(v / step) * step))
            allowed.add(float(math.ceil(v / step) * step))
    if abs(v) >= 10000:                   # 원 → 억/조 표기 변환 허용
        allowed.add(round(v / 1e8, 1))
        allowed.add(round(v / 1e8, 0))
        # '1조 2,550억' 처럼 조 단위로 끊어 쓴 표기 허용 (12,550억 → 조 1 · 나머지 2,550)
        iv = int(v)
        allowed.add(float(iv // 10000))
        allowed.add(float(iv % 10000))


def allowed_numbers(ftext, extra_text=""):
    """검증에 통과시킬 숫자 집합 — FACTS + 당일 브리핑·기준선 원문(extra_text)."""
    allowed = set()
    for text in (ftext, extra_text or ""):
        if not text:
            continue
        for v in numbers_in(text):
            _allow_variants(allowed, v)
    allowed |= SAFE_INTS
    return allowed


# 당일 브리핑·화면 피드 — 시나리오/기준선 숫자의 출처(2026-11-30 13:00 오탐 재발 방지)
CONTEXT_NUM_FILES = (
    "public/data/content_auto_latest.json",     # 오늘 자동 생성 콘텐츠(시나리오·기준선·수급 문장)
    "public/data/latest-briefing.json",         # 오늘 마지막 정규 브리핑(요약·본문 발췌)
    "public/data/daily_levels.json",
    "public/data/opening-picks.json",
    "public/data/scenario_retro_notes.json",    # 시나리오 오답 노트(과거 교훈 숫자)
    "public/data/flow_timeline_today.json",     # 오늘 앞선 회차(발송본 전문)
    "public/data/index_hourly_flow.json",
)


def context_number_text(script_dir):
    """오늘 발행한 브리핑·시나리오·기준선의 숫자 원문을 모은다.

    13:00 실행에서 `5,150`(당일 08:50·12:00 브리핑의 시나리오 상단)을 근거 없는 숫자로
    오탐해 정상 본문(3,258자·3,375자)이 전부 탈락했다. 숫자 검증은 FACTS 만 보므로
    '오늘 이미 발표한 기준선'을 알 수 없었다 — 그래서 오늘 것만 따로 모아 허용한다.
    (파일이 없으면 조용히 건너뛴다 — Actions 체크아웃에는 briefings/ 가 없다)
    """
    root = dashboard_root(script_dir) or os.path.abspath(os.path.join(script_dir, ".."))
    day = kst_now().strftime("%Y-%m-%d")
    paths = []
    # ① 로컬 아카이브 원문: <repo>/briefings/, <워크스페이스>/briefings/
    for d in (os.path.join(root, "briefings"),
              os.path.join(os.path.dirname(os.path.abspath(root)), "briefings")):
        if not os.path.isdir(d):
            continue
        try:
            names = sorted(os.listdir(d))
        except OSError:
            continue
        for name in names:
            if name.startswith(day) and name.endswith((".md", ".txt")):
                paths.append(os.path.join(d, name))
    # ② 화면 피드(배포본에 늘 있는 것)
    for rel in CONTEXT_NUM_FILES:
        p = os.path.join(root, rel)
        if os.path.exists(p):
            paths.append(p)
    chunks = []
    for p in paths:
        try:
            with open(p, encoding="utf-8") as fh:
                chunks.append(fh.read())
        except (OSError, UnicodeDecodeError):
            continue
    return "\n".join(chunks)


def briefing_baseline_text(script_dir, limit=4):
    """오늘 이미 발표한 시나리오·기준선 줄을 짧게 발췌해 FACTS 끝에 붙인다.

    FACTS 의 [기준선] 은 daily_levels.json 기반이라 지난 값일 수 있다(11/26 값이 남아
    있는 경우). 모델이 오늘 발표본과 다른 기준선을 쓰지 않게, 오늘 브리핑 문장을
    근거로 함께 보여 준다. 파일이 없으면 빈 문자열.
    · briefings/YYYY-MM-DD_*.md (사용자 로컬 실행) — 가장 최근 브리핑부터
    · 없으면 latest-briefing.json 요약·발췌 (Actions 체크아웃)
    ※ 자동 생성 콘텐츠·옛 회차 본문까지 훑으면 이미 깨진 아침 시나리오(4,880~4,960)가
      지금 값처럼 섞였다 — 오늘 브리핑이 없으면 비워 두는 편이 안전하다.
    """
    root = dashboard_root(script_dir) or os.path.abspath(os.path.join(script_dir, ".."))
    day = kst_now().strftime("%Y-%m-%d")
    texts = []
    for d in (os.path.join(root, "briefings"),
              os.path.join(os.path.dirname(os.path.abspath(root)), "briefings")):
        if not os.path.isdir(d):
            continue
        try:
            names = sorted((n for n in os.listdir(d) if n.startswith(day) and n.endswith(".md")),
                           reverse=True)   # 가장 최근 브리핑부터
        except OSError:
            continue
        for name in names:
            try:
                with open(os.path.join(d, name), encoding="utf-8") as fh:
                    texts.append(fh.read())
            except (OSError, UnicodeDecodeError):
                continue
    if not texts:
        # Actions 체크아웃에는 briefings/ 가 없다 — 오늘 화면에 이미 나간 문장에서 찾는다
        p = os.path.join(root, "public", "data", "latest-briefing.json")
        try:
            with open(p, encoding="utf-8") as fh:
                d = json.load(fh)
            texts.append(str(d.get("summaryLine") or ""))
            texts.append(str(d.get("bodyExcerpt") or ""))
        except (OSError, ValueError):
            pass
    seen, picked = set(), []
    range_re = re.compile(r"\d{1,3}(?:,\d{3})+\s*[~∼\-–]\s*\d{1,3}(?:,\d{3})+")   # 4,875~4,990 같은 지수 구간
    for t in texts:
        for raw in t.splitlines():
            s = raw.strip()
            if not s or s.startswith("■") or len(s) > 180:
                continue
            if s.startswith("|"):   # 시나리오 표 행 → 셀을 ' · '로 이어 읽게 만든다
                cells = [c.strip() for c in s.strip("|").split("|")]
                if all(set(c) <= set("-: ") for c in cells):
                    continue
                s = " · ".join(c for c in cells if c)
                if len(s) > 180:
                    continue
            # 범위 숫자 + (시나리오/기준선 단어 ∪ 확률·구간이 함께 있는 표 행)만
            if not range_re.search(s):
                continue
            if not (re.search("시나리오|기준선", s)
                    or (s.count(" · ") >= 2 and re.search(r"\d+\s*%", s))):
                continue
            s = re.sub(r"^[-•]\s*", "", s.replace("**", "").replace("`", "")).strip()
            if s in seen:
                continue
            seen.add(s)
            picked.append(s[:170])
            if len(picked) >= limit:
                break
        if len(picked) >= limit:
            break
    if not picked:
        return ""
    return "\n[오늘 브리핑 기준선·시나리오 (이미 발표한 값 — 그대로 인용할 것)]\n" + "\n".join(
        f"- {s}" for s in picked)


def body_min_chars(facts):
    """근거가 얇은 장전에는 2,000자를 강요하지 않는다(빈말로 채우는 것보다 짧은 게 낫다).

    등락종목수·투자자별 수급·판정·테마·하락 섹터·상한가·종목수급 중 5개 이상이 잡히는
    정상 장중에는 2,000자 목표를 그대로 요구한다.
    """
    rich = 0
    idx = facts.get("indices") or []
    if any((r.get("breadth") or {}).get("up") for r in idx):
        rich += 1
    fl = facts.get("flows") or {}
    if fl.get("kospi"):
        rich += 1
    if fl.get("verdict"):
        rich += 1
    if facts.get("themes"):
        rich += 1
    if facts.get("decliners") or facts.get("weak_themes"):
        rich += 1
    if (facts.get("upper_limit") or {}).get("count"):
        rich += 1
    if facts.get("supply"):
        rich += 1
    return BODY_TARGET_MIN if rich >= 5 else 1400


def normalize_headers(body, headers=None):
    """5블록 헤더를 정식 문구로 고정한다(모델이 흔들려도 양식이 유지되게)."""
    headers = headers or BLOCK_HEADERS
    out = []
    for ln in body.splitlines():
        s = ln.strip()
        probe = re.sub(r"^[-•*]\s*", "", s)   # '- 📊 ...' 처럼 불릿이 붙은 헤더도 잡는다
        replaced = False
        for emoji, header in headers:
            if probe.startswith(emoji):
                out.append(header)
                replaced = True
                break
        if not replaced:
            out.append(ln)
    return "\n".join(out)


def validate_body(body, ftext, phase=None, min_chars=BODY_MIN, allowed=None, context_text="",
                  plan=None):
    """(ok, 문제점 리스트). 숫자 창작·형식 누락·분량 미달을 잡는다.

    plan: {"mode", "headers", "min", "max"} — 회차별 5블록 양식.
          넘기지 않으면 기존 장중(5블록) 양식으로 검사한다.
    """
    plan = plan or {}
    mode = plan.get("mode") or "intraday"
    headers = plan.get("headers") or BLOCK_HEADERS
    req = [h for _, h in headers]
    lo = plan.get("min") or min_chars
    hi = plan.get("max") or BODY_MAX
    problems = []
    lines = [ln.strip() for ln in body.strip().splitlines() if ln.strip()]
    if not lines:
        return False, ["본문 비어 있음"]
    if len(lines) < 14:
        problems.append(f"줄 수 부족({len(lines)}자 아님)")

    n_chars = len(body)
    if n_chars < lo:
        problems.append(f"분량 부족({n_chars}자 < {lo}~{hi}자 목표)")
    if n_chars > hi:
        problems.append(f"본문 과다({n_chars}자 > {hi}자)")

    positions = {}
    for i, ln in enumerate(lines):
        for _, header in headers:
            if ln.strip() == header and header not in positions:
                positions[header] = i
    for sec in req:
        if sec not in positions:
            problems.append(f"섹션 누락: {sec}")
    # 같은 블록 헤더를 두 번 쓰면 관제탑·텔레그램에서 블록이 둘로 갈라진다(2026-12-02)
    for _, header in headers:
        if sum(1 for ln in lines if ln.strip() == header) > 1:
            problems.append(f"블록 헤더 중복: {header}")
    if len(positions) >= len(req):
        order = [positions[s] for s in req]
        if order != sorted(order):
            problems.append("섹션 순서 어긋남")

    # 📌 한 줄 요약은 두 줄 이상이면 안 된다(모든 회차 공통)
    try:
        i = positions[req[0]]
        j = positions[req[1]]
        block = [ln for ln in lines[i + 1:j] if ln.strip()]
        if len(block) > 1:
            problems.append(f"한줄 요약이 {len(block)}줄")
        if not block:
            problems.append("한줄 요약 내용 없음")
    except (KeyError, IndexError):
        pass

    if mode == "intraday":
        # 🧭 대응 시나리오 3분기(① ② ③) + 계좌 행동·피할 것
        try:
            i = positions["🧭 대응 시나리오"]
            tail = "\n".join(lines[i + 1:])
            missing = [m for m in ("①", "②", "③") if m not in tail]
            if missing:
                problems.append(f"시나리오 누락: {''.join(missing)}")
            if len(tail) < 200:
                problems.append("🧭 분량 부족")
            elif len([ln for ln in tail.splitlines() if ln.strip()]) < 6:
                problems.append("🧭 항목 부족(박스 위치·3갈래·피할 것·체크포인트를 줄로 나눌 것)")
        except KeyError:
            pass
        # 🔥 테마 블록에 300억↑ 대장 종목 흔적
        try:
            i = positions["🔥 장중 주도 테마 & 대장주 (300억↑ 실측)"]
            j = positions["🧭 대응 시나리오"]
            block = "\n".join(lines[i + 1:j])
            if len(block) < 150:
                problems.append("🔥 테마 블록 분량 부족")
        except KeyError:
            pass
    elif mode == "lunch":
        # 오후장 대응이 빠지면 점심 브리핑의 목적이 사라진다
        try:
            i = positions["🧭 오후 체크포인트"]
            tail = "\n".join(lines[i + 1:])
            if "오후" not in body:
                problems.append("🧭 '오후' 체크포인트 누락")
            if len([ln for ln in tail.splitlines() if ln.strip()]) < 5:
                problems.append("🧭 항목 부족(오전 고저·3갈래·피할 것을 줄로 나눌 것)")
        except KeyError:
            pass
        if re.search(r"(?:정규장|장)\s*마감|종가\s*확정", body):
            problems.append("국면 불일치: 점심 회차인데 '마감·종가 확정' 서술")
        # 폭스 증시노트 링크는 발송 단계에서 본문 끝에 붙인다(모델이 빼도 검사 실패가 아니다)
    elif mode == "close":
        # [단위] 선물 수급은 억원 — 같은 줄에서 '선물 수급'을 '+2,483계약'처럼 쓰면 틀린 보고다.
        #   미결제약정·거래량은 계약 단위가 맞고, '계약 아님' 같은 설명 문장도 통과시킨다.
        bad_line = []
        for ln in lines:
            if "선물" not in ln or not re.search(r"[\d,]\s*계약", ln):
                continue
            if any(k in ln for k in ("미결제", "약정", "거래량", "계약 아님", "계약이 아니라")):
                continue
            bad_line.append(ln[:40])
        if bad_line:
            problems.append("선물 단위 오류('계약' 표기): " + bad_line[0])
        try:
            i = positions["🌙 애프터마켓 관전 포인트"]
            block = "\n".join(lines[i + 1:])
            if "애프터" not in block and "시간외" not in block:
                problems.append("🌙 애프터마켓 관전 포인트 누락")
            if len([ln for ln in block.splitlines() if ln.strip()]) < 4:
                problems.append("🌙 항목 부족")
        except KeyError:
            pass
    elif mode in AFTER_MODES:
        try:
            i = positions["🎯 애프터 핵심 압축 1~3순위"]
            j = positions.get("⛔ 추격 금지", len(lines))
            block = "\n".join(lines[i + 1:j])
            if len([ln for ln in block.splitlines() if ln.strip()]) < 4:
                problems.append("🎯 후보 블록 항목 부족(종목·이슈·수급·이유)")
        except KeyError:
            pass
        try:
            i = positions["⛔ 추격 금지"]
            tail = "\n".join(lines[i + 1:])
            if "추격" not in tail:
                problems.append("⛔ 추격 금지 문장 누락")
        except KeyError:
            pass
        if mode == "after3" and "비중" not in body:
            problems.append("3차 회차인데 비중 가이드 누락")
        prev_slots = plan.get("prev_slots") or []
        if mode in ("after2", "after3") and prev_slots:
            has_cmp = ("직전 회차" in body
                       or ("대비" in body and any(str(s) in body for s in prev_slots)))
            if not has_cmp:
                problems.append("직전 회차 재점검 문장 누락(예: '19:00 대비 시간외 대금 +N억')")
    elif mode == PREOPEN_MODE:
        # 장전 08:50 — 후보 블록과 개장 대응이 비면 회차의 목적이 사라진다
        try:
            i = positions["🎯 시초가 2트랙 후보"]
            j = positions["⚠️ 갭·유의사항"]
            block = "\n".join(lines[i + 1:j])
            if len([ln for ln in block.splitlines() if ln.strip()]) < 4:
                problems.append("🎯 후보 블록 항목 부족(트랙별 종목·프리마켓·재료를 줄로 나눌 것)")
        except KeyError:
            pass
        try:
            i = positions["🧭 개장 10분 대응"]
            tail = "\n".join(lines[i + 1:])
            missing = [m for m in ("①", "②", "③") if m not in tail]
            if missing:
                problems.append(f"개장 대응 시나리오 누락: {''.join(missing)}")
            if len([ln for ln in tail.splitlines() if ln.strip()]) < 4:
                problems.append("🧭 항목 부족(3갈래·확인할 것·이유를 줄로 나눌 것)")
        except KeyError:
            pass
        if "프리마켓" not in body and "장전" not in body:
            problems.append("장전 회차인데 '프리마켓·장전' 맥락 누락")
        if not plan.get("market_closed"):
            if re.search(r"(?:정규장|장)\s*마감(?:됐|했|입니다)|종가\s*확정", body):
                problems.append("국면 불일치: 장전 회차인데 '마감·종가 확정' 단정 서술")
            try:
                head_zone = "\n".join(lines[:1] + lines[positions[req[0]] + 1:positions[req[1]]])
            except (KeyError, IndexError):
                head_zone = "\n".join(lines[:2])
            if re.search(r"(?:상승|하락|보합|강세|약세|혼조)\s*마감", head_zone):
                problems.append("국면 불일치: 헤드라인·한줄 요약에 '상승/하락 마감'(장전에는 마감 전)")
        if "개장" not in body:
            problems.append("개장 전 대응('개장') 누락")
    elif mode == CLOSING_MODE:
        # 15:00 종가베팅 — 마감 30분 전이라 '마감됐다'로 단정하면 틀린 보고다
        try:
            i = positions["🎯 종가베팅 2트랙 후보"]
            j = positions["🌙 내일 시초가 관전 포인트"]
            block = "\n".join(lines[i + 1:j])
            if len([ln for ln in block.splitlines() if ln.strip()]) < 5:
                problems.append("🎯 후보 블록 항목 부족(2트랙 후보·이유·확인 조건을 줄로 나눌 것)")
        except KeyError:
            pass
        if "추격" not in body:
            problems.append("⛔ 추격 금지 안내 누락")
        if "내일" not in body and "시간외" not in body:
            problems.append("내일 시초가·시간외 관전 포인트 누락")
        if not plan.get("market_closed"):
            if re.search(r"(?:정규장\s*)?마감(?:됐|했|입니다)|종가\s*확정", body):
                problems.append("국면 불일치: 15:00 회차인데 '마감·종가 확정' 단정 서술")
            # 헤드라인·한줄 요약의 '상승 마감' — 15:00에는 마감이 아직 안 됐다(본문 다른 위치의 전일 마감 서술은 허용)
            try:
                head_zone = "\n".join(lines[:1] + lines[positions[req[0]] + 1:positions[req[1]]])
            except (KeyError, IndexError):
                head_zone = "\n".join(lines[:2])
            if re.search(r"(?:상승|하락|보합|강세|약세|혼조)\s*마감", head_zone):
                problems.append("국면 불일치: 헤드라인·한줄 요약에 '상승/하락 마감'(15:00은 마감 전)")

    if "**" in body or "##" in body:
        problems.append("마크다운 금지 위반")
    # 공개 텔레그램 채널 표기 규칙(2026-12-02 사용자 지시) — '만쥬'는 어떤 회차에도 쓰지 않는다
    if "만쥬" in body:
        problems.append("금지어 '만쥬' 포함(공개 채널 표기 금지 — '폭스시그널 4대 기준'으로 쓴다)")
    if phase in ("장전", "프리마켓", "정규장"):
        # 시각(06:00·15:45)이 앞에 붙은 '마감'은 선물 세션 표기라 위반이 아니다
        probe = re.sub(r"\d{1,2}:\d{2}", " ", body)
        # 날짜·직전 거래일이 붙은 '마감'은 그 세션을 가리키는 정상 표기다(오늘 마감 주장이 아니다)
        #   예: '11/26 정규장 마감 기준', '11/26(목) 마감', '전일 거래일 마감'
        probe = re.sub(r"\d{1,2}/\d{1,2}\s*(?:\([월화수목금토일]\))?\s*(?:정규장|정규|장)?\s*마감", " ", probe)
        probe = re.sub(r"(?:직전|전일)\s*(?:거래일)?[^\n]{0,6}마감", " ", probe)
        # '장 마감까지·마감 전' 처럼 앞을 가리키는 말은 '이미 끝났다'는 서술이 아니다
        probe = re.sub(r"마감\s*(?:까지|전|무렵|직전)", " ", probe)
        mm = re.search(r"(?:정규장|장)\s*마감|종가\s*확정|마감했|(?:상승|하락|보합|급등|급락)\s*마감", probe)
        if mm:
            ctx = probe[max(0, mm.start() - 12):mm.end() + 8].replace("\n", " ")
            problems.append(f"국면 불일치: {phase}인데 '마감' 서술 ({ctx})")
    if phase in ("장전", "프리마켓") and "출발" in body:
        problems.append(f"국면 불일치: {phase}인데 '출발' 서술")

    allowed = allowed if allowed is not None else allowed_numbers(ftext, context_text)
    unknown = []
    for n in numbers_in(body):
        hit = any(abs(n - a) <= 0.011 or (a != 0 and abs(n - a) / abs(a) < 1e-9) for a in allowed)
        if not hit:
            unknown.append(n)
    if unknown:
        uniq = []
        for n in unknown:
            if all(abs(n - u) > 1e-9 for u in uniq):
                uniq.append(n)
        problems.append("근거 없는 숫자: " + ", ".join(f"{n:g}" for n in uniq[:8]))

    # FACTS에 없는 원인·심리 어휘([해석] 줄 제외) — 뉴스 제목에 있는 말은 허용
    bad_words = []
    for ln in lines:
        if ln.startswith("[해석]"):
            continue
        for w in RISK_WORDS:
            if w in ln and w not in ftext:
                bad_words.append(w)
    if bad_words:
        uniq_w = []
        for w in bad_words:
            if w not in uniq_w:
                uniq_w.append(w)
        problems.append("근거 없는 원인 어휘: " + ", ".join(uniq_w[:5]))

    # 테마 구성 종목수와 상승/하락 수를 섞어 쓴 경우("구성 19상승/7하락" 같은 표기)
    if re.search(r"구성\s*\d+\s*(?:상승|하락)", body):
        problems.append("테마 표기 오류: '구성 N상승/N하락'(구성 종목수와 상승/하락 수를 섞음)")

    # 상한가 '확정' 수와 '임박' 수를 더해 버린 경우(예: 2+1=3)
    m = re.search(r"상한가\s*(?:확정\s*)?(\d+)\s*종목", body)
    if m:
        n = int(m.group(1))
        fm = re.search(r"\[상한가\] 확정 (\d+)종목", ftext)
        nm = re.search(r"상한가 임박 (\d+)종목", ftext)
        bm = re.search(r"상한 (\d+)", ftext)      # 등락종목수 줄의 '상한 N'도 FACTS 실측치다
        confirmed = {float(fm.group(1))} if fm else set()
        near = {float(nm.group(1))} if nm else set()
        breadth = {float(bm.group(1))} if bm else set()
        if float(n) not in (confirmed | near | breadth):
            problems.append(f"상한가 수 불일치({n}종목 — FACTS와 다름)")
    return (not problems), problems


def clean_body(text, headers=None):
    t = text.replace("\r", "").strip()
    t = re.sub(r"^\s*```[a-z]*\s*", "", t)
    t = t.replace("```", "")
    t = t.replace("**", "").replace("##", "")
    lines = [ln.rstrip() for ln in t.splitlines()]
    # 헤더를 Gemini가 다시 쓴 경우 제거
    while lines and lines[0].lstrip().startswith("🦊"):
        lines.pop(0)
    while lines and not lines[0].strip():
        lines.pop(0)
    # '헤드라인:' / '제목:' 접두어 제거
    if lines:
        lines[0] = re.sub(r"^\s*(헤드라인|제목)\s*[:：\-—]\s*", "", lines[0]).strip()
    # 과도한 빈 줄 정리(2줄 이상 → 1줄)
    out = []
    blank = 0
    for ln in lines:
        if not ln.strip():
            blank += 1
            if blank >= 2:
                continue
        else:
            blank = 0
        out.append(ln.strip())
    return normalize_headers("\n".join(out).strip(), headers)


def build_header(slot, mode="intraday"):
    """텔레그램 공개 발송 헤더 — 작성 주체 표기는 넣지 않는다(2026-11-26 사용자 요청).

    · 09:30 회차는 장이 막 열린 시각이라 '장초반 브리핑'으로 부른다(나머지 장중은 '장중 브리핑').
    · 점심·정규마감·애프터 핵심 압축은 회차 이름을 그대로 쓴다.
    · Gemini 작성 여부는 관제탑 타임라인 슬롯(src·statusLabel)에만 남긴다.
    """
    if mode == "lunch":
        return f"🦊 폭스시그널 · {slot} 점심 브리핑"
    if mode == "close":
        return f"🦊 폭스시그널 · {slot} 정규장 마감 브리핑"
    if mode in AFTER_MODES:
        stage = {"after1": "1차 탐색", "after2": "2차 재점검", "after3": "3차 최종"}[mode]
        return f"🦊 폭스시그널 · {slot} 애프터마켓 {stage}"
    if mode == PREOPEN_MODE:
        return f"🦊 폭스시그널 · {slot} 장전 시초가 브리핑"
    if mode == CLOSING_MODE:
        return f"🦊 폭스시그널 · {slot} 종가베팅 브리핑"
    label = "장초반 브리핑" if str(slot).strip().startswith("09:") else "장중 브리핑"
    return f"🦊 폭스시그널 · {slot} {label}"


def fit_telegram(text, limit=TG_LIMIT - 96):
    """텔레그램 4,096자 한도에 맞춘다(줄 경계에서 자른다)."""
    if len(text) <= limit:
        return text
    cut = text[:limit]
    idx = cut.rfind("\n")
    if idx > limit * 0.6:
        cut = cut[:idx]
    return cut.rstrip() + "\n… (분량 한도로 이하 생략)"


def _idx_line(r):
    if r["price"] is None:
        return f"{r['name']} 미수신"
    tail = "집계 전" if r.get("stale") else pct_text(r["pct"])
    return f"{r['name']} {r['price']:,.2f} ({sgn(r['change'],2)}p / {tail})"


def _breadth(r):
    b = r.get("breadth") or {}
    if b.get("up") is None:
        return "미수신"
    if (b.get("up") or 0) == 0 and (b.get("down") or 0) == 0:
        return "집계 전"
    return f"{int(b['up'])}:{int(b['down'])}"


def fallback_body(f, interpret_lines=None):
    """Gemini 실패 시 — 실측값만으로 같은 5블록 양식.

    interpret_lines: 검증에서 숫자·어휘만 걸린 Gemini 초안에서 추려낸 [해석] 줄.
    넘기면 '해석 생략'으로 끝내지 않고 그 문장을 그대로 살린다(2026-11-30 13:00 재발 방지).
    """
    k, q = f["indices"][0], f["indices"][1]
    fl = f.get("flows") or {}
    fu = f.get("futures")
    fx = f.get("fx")
    # 오늘 것이 아닌 지지·저항(예: 일주일 전 값)으로 지금 위치를 말하지 않는다
    lv = _levels_today(f) or {}
    kospi_lv = lv.get("코스피") or {}
    kosdaq_lv = lv.get("코스닥") or {}

    headline_bits = [x for x in (_idx_line(k), _idx_line(q)) if "미수신" not in x]
    headline = " · ".join(headline_bits) if headline_bits else "장중 시황"
    verdict = (fl.get("verdict") or {}).get("label")
    if verdict:
        headline += f" · 외인 {verdict}"
    elif f.get("themes"):
        headline += f" · {f['themes'][0]['name']} 강세"

    basis = f"기준 {md_date(fl.get('basis_date'))}" if fl.get("basis_date") else "기준일 미수신"

    # 📌
    summary = " · ".join(x for x in (_idx_line(k), _idx_line(q)) if "미수신" not in x) or "지수 미수신"
    if verdict:
        summary += f" · 외인 {verdict}"
    if f.get("themes"):
        t0 = f["themes"][0]
        lead = (t0.get("leaders") or [None])[0]
        summary += f" · 대장 테마 {t0['name']} {pct_text(t0.get('avg_pct'))}"
        if lead:
            summary += f"({lead['name']} {pct_text(lead['pct'])})"
    action_line = ""
    if k["price"] is not None and kospi_lv.get("s1") is not None:
        if k["price"] < kospi_lv["s1"]:
            action_line = "1차 지지 이탈 — 지지 회복 확인 전 추격 금지·비중 축소"
        elif kospi_lv.get("r1") is not None and k["price"] >= kospi_lv["r1"]:
            action_line = "저항1 위 유지 — 주도 테마 눌림만 분할 대응"
        else:
            action_line = "지지~저항 사이 박스 — 관망하며 거래대금 동반 확인"
    elif k["price"] is not None and k.get("prev_close") is not None:
        action_line = ("전일 종가 위 유지 — 주도 테마 눌림만 분할" if k["price"] >= k["prev_close"]
                       else "전일 종가 아래 — 반등 확인 전 추격 금지·비중 축소")
    else:
        action_line = "실측값 확인 전 관망"
    summary += f" — {action_line}"

    # 📊
    macro = [_idx_line(k), _idx_line(q)]
    if k.get("prev_close") is not None:
        macro.append(f"코스피 전일 종가 {k['prev_close']:,.2f}" + (f" · 대금 {eok_text(k['value_eok'])}" if k.get("value_eok") else ""))
    if q.get("prev_close") is not None:
        macro.append(f"코스닥 전일 종가 {q['prev_close']:,.2f}" + (f" · 대금 {eok_text(q['value_eok'])}" if q.get("value_eok") else ""))
    if fu:
        basis_bit = f" · 베이시스 {sgn(fu.get('basis'),2)}p" if fu.get("basis") is not None else ""
        macro.append(f"선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''}){basis_bit}")
    else:
        macro.append("선물 미수신")
    macro.append(f"상승:하락 코스피 {_breadth(k)} / 코스닥 {_breadth(q)}")
    ul = f.get("upper_limit") or {}
    if ul.get("count") is not None:
        if (ul.get("count") or 0) + (ul.get("near") or 0) > 0:
            macro.append(f"상한가 확정 {int(ul['count'])}종목 · 임박 {int(ul.get('near') or 0)}종목")
        else:
            macro.append("상한가 집계 전")
    if fx:
        macro.append(f"원/달러 {fx['price']:,.2f}원 ({pct_text(fx.get('pct'))}, 기준 {fx.get('traded_date') or '미상'})")
    else:
        macro.append("원/달러 미수신")
    us = ((f.get("deep") or {}).get("us") or {})
    us_idx = [r for r in us.get("indices") or [] if r.get("ok") and r.get("pct") is not None]
    if us_idx:
        macro.append(f"미장 {us.get('latest_date')}(현지): " + " · ".join(
            f"{r['name']} {r['price']:,.2f}({pct_text(r.get('pct'))})" for r in us_idx))

    # 💰
    flow = []
    for key, label in (("kospi", "코스피"), ("kosdaq", "코스닥")):
        r = fl.get(key)
        flow.append(f"{label} 외인 {sgn(r['foreign'])}억·기관 {sgn(r['organ'])}억·개인 {sgn(r['personal'])}억"
                    if r else f"{label} 수급 미수신")
    if fl.get("fut"):
        r = fl["fut"]
        flow.append(f"선물 외인 {sgn(r['foreign'])}억·기관 {sgn(r['organ'])}억 ({basis})")
    else:
        flow.append("선물 수급 미수신")
    prog = fl.get("program")
    if prog and prog.get("total") and not (prog["total"] == 0 and prog.get("bi") == 0):
        flow.append(f"프로그램 순매수 {sgn(prog['total'])}억 (비차익 {sgn(prog.get('bi'))}억)")
    if verdict:
        flow.append(f"외인 현·선물 판정: {(fl.get('verdict') or {}).get('text')}")
    else:
        flow.append("외인 현·선물 판정: 현물 수급 집계 전으로 판정 보류")
    sup = f.get("supply")
    if sup:
        fb = ", ".join(f"{x['name']} {sgn(x.get('foreign_eok'))}억" for x in sup.get("foreign_buy") or [])
        ob = ", ".join(f"{x['name']} {sgn(x.get('organ_eok'))}억" for x in sup.get("organ_buy") or [])
        if fb:
            flow.append(f"외인 순매수 상위(확정 {sup.get('basis_label') or ''}): {fb}")
        if ob:
            flow.append(f"기관 순매수 상위: {ob}")
    deep = f.get("deep") or {}
    streak_rows = []
    for r in (deep.get("supply_streaks") or {}).get("rows") or []:
        sv = r.get("supply") or {}
        if not sv.get("ok"):
            continue
        seg = [x for x in (_streak_line(sv.get("foreign"), "외인"),
                           _streak_line(sv.get("organ"), "기관")) if x and "연속 없음" not in x]
        if seg:
            streak_rows.append(f"{r.get('name')} " + " ".join(seg))
        if len(streak_rows) >= 2:
            break
    if streak_rows:
        flow.append("연속 수급(확정): " + " / ".join(streak_rows))
    if interpret_lines:
        flow.extend(interpret_lines)
    else:
        flow.append("[해석] 수급 해석 문장은 Gemini 응답 실패로 생략했습니다. 위 수치는 수집된 실측값 그대로입니다.")

    # 🔥
    themes = []
    for t in (f.get("themes") or [])[:3]:
        leaders = t.get("leaders") or []
        if not leaders:
            continue
        themes.append(f"{t['name']} {pct_text(t.get('avg_pct'))}"
                      f" (구성 {int(t.get('total') or 0)}종목 중 상승 {int(t.get('rise') or 0)} · 하락 {int(t.get('fall') or 0)})")
        for s in leaders[:2]:
            themes.append(f"대장 {s['name']} {pct_text(s['pct'])} · 대금 {money_text_eok(s['value_eok'])}"
                          + (" · 상한가" if s.get("upper_limit") else ""))
        co = t.get("co_movers") or []
        if co:
            themes.append("동반: " + ", ".join(f"{s['name']} {pct_text(s['pct'])}" for s in co))
        n = t.get("news")
        if n:
            themes.append(f"재료: {n['title']} ({n.get('press') or ''})")
        dth = _deep_theme(f, t.get("name"))
        darts = []
        for s in (dth or {}).get("leaders") or []:
            dt = s.get("dart") or {}
            if dt.get("ok") and dt.get("major"):
                darts.append(f"{s['name']} {', '.join(x['title'] for x in dt['major'])}")
        if darts:
            themes.append("당일 공시: " + " / ".join(darts))
    if not themes:
        themes.append("주도 테마 미수신")
    weak = []
    for t in (f.get("weak_themes") or [])[:2]:
        line = f"{t['name']} {pct_text(t['pct'])}"
        if t.get("leader"):
            line += f" · 대표 {t['leader']['name']} {pct_text(t['leader']['pct'])} ({money_text_eok(t['leader']['value_eok'])})"
        weak.append(line)
    if not weak:
        for d in (f.get("decliners") or [])[:2]:
            weak.append(f"하락 대표 {d['name']} {pct_text(d['pct'])} ({money_text_eok(d['value_eok'])})")
    if weak:
        themes.append("빠지는 쪽: " + " · ".join(weak))
    elif f.get("all_themes_up"):
        themes.append(f"빠지는 쪽: 하락 업종 없음(전 테마 상승, 최저 {f['all_themes_up']['name']} {pct_text(f['all_themes_up']['pct'])})")
    ul = f.get("upper_limit") or {}
    if ul.get("rows"):
        themes.append("상한가: " + ", ".join(f"{r['name']} {pct_text(r['pct'])}" for r in ul["rows"]))

    # 🧭 대응 시나리오 (박스 위치 → 3갈래 계좌 행동 → 피할 것)
    view = []
    if k["price"] is not None:
        s1 = kospi_lv.get("s1")
        s2 = kospi_lv.get("s2")
        r1 = kospi_lv.get("r1")
        r2 = kospi_lv.get("r2")
        loc = []
        if k.get("low") is not None and k.get("high") is not None:
            loc.append(f"오늘 {k['low']:,.2f}~{k['high']:,.2f} 박스 안")
        if s1 is not None:
            loc.append(f"1차 지지 {s1:,.2f} {'위' if k['price'] >= s1 else '아래'}")
        if k.get("prev_close") is not None:
            loc.append(f"전일 종가 {k['prev_close']:,.2f} 대비 {'위' if k['price'] >= k['prev_close'] else '아래'}")
        view.append(f"지금 위치: 코스피 {k['price']:,.2f} — " + (" · ".join(loc) if loc else "박스 기준 미수신"))
        box = []
        for lab, v in (("1차 지지", s1), ("2차 지지", s2), ("저항1", r1), ("저항2", r2)):
            if v is not None:
                box.append(f"{lab} {v:,.2f}")
        view.append("큰 틀: " + (" · ".join(box) if box else "저장된 지지·저항 없음 — 전일 종가를 기준선으로 판단"))
        if s1 is not None and r1 is not None:
            view.append(f"① 돌파·강세: {r1:,.2f} 위 유지 시 → 주도 테마 눌림만 분할, 추격 매수 금지")
            view.append(f"② 박스권·혼조: {s1:,.2f}~{r1:,.2f} 왕복 시 → 관망, 거래대금 동반 확인 전 신규 진입 보류")
            view.append(f"③ 이탈·약세: {s1:,.2f} 아래로 밀리면 → 비중 축소·현금 확보, 반등 전 물타기 금지")
        elif s1 is not None:
            view.append(f"① 돌파·강세: 지지 {s1:,.2f} 위 유지 시 → 주도 테마 눌림 분할")
            view.append(f"② 박스권·혼조: {s1:,.2f} 부근 왕복 → 관망·소액만")
            view.append(f"③ 이탈·약세: {s1:,.2f} 아래 → 비중 축소·현금, 추격 금지")
        else:
            view.append("① 돌파·강세: 전일 종가 위 유지 시 → 주도 테마 눌림 분할")
            view.append("② 박스권·혼조: 전일 종가 부근 왕복 → 관망")
            view.append("③ 이탈·약세: 전일 종가 아래 → 비중 축소·현금, 물타기 금지")
        view.append("피할 것: 기준선 이탈 뒤 반등 없는 추격 매수·물타기, 거래대금 확인 전 신규 진입")
        view.append("확률 우위: 실측 대체 본문이라 확률 수치는 적지 않습니다 — 지지선 사수 여부와 외인 선물 방향으로 판단하십시오")
    else:
        view.append("지수 미수신 — 박스·기준선 판단 불가")
        view.append("① ② ③ 대응은 실측값 수신 후 판단")
    if kosdaq_lv.get("s1") is not None and q["price"] is not None:
        view.append(f"코스닥 지금 위치: {q['price']:,.2f} · 1차 지지 {kosdaq_lv['s1']:,.2f}")
    view.append("체크포인트: 1차 지지 사수 여부 · 외인 선물 방향 · 상한가 확대 여부")

    return "\n".join([
        headline,
        "📌 한줄 요약",
        summary,
        "📊 핵심 지표 & 매크로",
        *[f"- {x}" for x in macro],
        "💰 투자자별 수급 & 흐름 해석",
        *[f"- {x}" for x in flow],
        "🔥 장중 주도 테마 & 대장주 (300억↑ 실측)",
        *[f"- {x}" for x in themes],
        "🧭 대응 시나리오",
        *[f"- {x}" for x in view],
        CHECKER_URL,
    ])


# --------------------------------------------------------------------------- #
# 회차별 대체 본문 — Gemini가 실패해도 실측값만으로 같은 5블록을 보낸다
# --------------------------------------------------------------------------- #
def _blocks_of(body, headers):
    """본문을 {헤더: [줄]} 로 나눈다(헤더 문구가 정확히 일치하는 줄 기준)."""
    order = [h for _, h in headers]
    out, cur = {}, None
    for ln in (body or "").splitlines():
        s = ln.strip()
        if s in order:
            cur = s
            out[cur] = []
            continue
        if cur is not None:
            out[cur].append(ln)
    return out


def _levels_today(f):
    """저장된 지지·저항이 '오늘' 것이 아니면 쓰지 않는다(지난 주 값으로 오늘을 말하지 않기)."""
    lv = f.get("levels") or {}
    if not lv.get("markets"):
        return {}
    if lv.get("date") and lv["date"] != f["asof"]["date"]:
        return {}
    return lv.get("markets") or {}


def fallback_lunch(f, interpret_lines=None):
    """점심 대체 본문 — 오전장 실측 + 오후 체크포인트."""
    base = _blocks_of(fallback_body(f, interpret_lines), BLOCK_HEADERS)
    k = (f.get("indices") or [{}])[0]
    q = (f.get("indices") or [{}, {}])[1] if len(f.get("indices") or []) > 1 else {}
    lv = _levels_today(f)
    post = []
    if k.get("price") is not None:
        loc = []
        if k.get("high") is not None and k.get("low") is not None:
            loc.append(f"오전 박스 {k['low']:,.2f} ~ {k['high']:,.2f}")
            loc.append(f"지금 {k['price']:,.2f}")
        if k.get("prev_close") is not None:
            loc.append(f"전일 종가 {k['prev_close']:,.2f} 대비 {'위' if k['price'] >= k['prev_close'] else '아래'}")
        post.append("오전 흐름: " + " · ".join(loc))
        hi, lo = k.get("high"), k.get("low")
        if hi is not None:
            post.append(f"① {hi:,.2f} 위 유지: 주도 테마 눌림만 분할, 추격 매수는 하지 않습니다")
        if hi is not None and lo is not None:
            post.append(f"② {lo:,.2f}~{hi:,.2f} 박스권: 관망하며 거래대금 동반 확인 전 신규 진입 보류")
        if lo is not None:
            post.append(f"③ {lo:,.2f} 아래 이탈: 비중 축소·현금 확보, 반등 전 물타기 금지")
    kl = lv.get("코스피") or {}
    if kl.get("s1") is not None:
        post.append(f"기준선(오늘 값): 1차 지지 {kl['s1']:,.2f} · 저항1 {kl.get('r1'):,.2f}" if kl.get("r1") is not None
                    else f"기준선(오늘 값): 1차 지지 {kl['s1']:,.2f}")
    else:
        post.append("기준선: 저장된 오늘 지지·저항 없음 — 정규장 고/저와 전일 종가로 판단합니다")
    if q.get("price") is not None:
        post.append(f"코스닥 {q['price']:,.2f} ({pct_text(q.get('pct'))}) — 오후에도 같은 방향인지 확인")
    post.append("피할 것: 오전 급등 테마 추격, 거래대금 확인 전 신규 진입")
    post.append(f"참고: 폭스 증시노트 {FOX_NOTE_URL}")
    head = (f"{k.get('name') or '코스피'} {k.get('price') or '미수신'}"
            f" · 오전장 결산 · 실측 요약")
    return "\n".join([
        head,
        "📌 한줄 요약",
        *base.get("📌 한줄 요약", []),
        "📊 오전장 지수 & 매크로",
        *base.get("📊 핵심 지표 & 매크로", []),
        "💰 오전 수급 & 해석",
        *base.get("💰 투자자별 수급 & 흐름 해석", []),
        "🔥 300억↑ 주도 테마 & 대장주",
        *base.get("🔥 장중 주도 테마 & 대장주 (300억↑ 실측)", []),
        "🧭 오후 체크포인트",
        *[f"- {x}" for x in post],
    ])


def fallback_close(f, interpret_lines=None):
    """정규마감 대체 본문 — 15:30 확정 + 애프터 초반 실측."""
    base = _blocks_of(fallback_body(f, interpret_lines), BLOCK_HEADERS)
    aft = f.get("after") or {}
    top = sorted([r for r in (aft.get("all") or []) if r.get("am_value_eok") is not None],
                 key=lambda x: -(x.get("am_value_eok") or 0))[:4]
    up = sorted([r for r in (aft.get("all") or []) if (r.get("am_pct") or 0) > 0],
                key=lambda x: -(x.get("am_pct") or 0))[:3]
    moon = []
    s = aft.get("session") or {}
    moon.append("시간외 세션: " + (s.get("label") or "미수신") + f" · 기준 {s.get('basisLabel') or '미수신'}")
    for r in top:
        moon.append("대금: " + _after_row_line(r))
    for r in up:
        moon.append("상승: " + _after_row_line(r))
    if not top and not up:
        moon.append("애프터마켓 초반 체결 미수신 — 0으로 채우지 않습니다")
    moon.append("관전: 시간외 대금이 정규장 대금 대비 얼마나 붙는지, 야간선물 방향을 함께 봅니다")
    moon.append("피할 것: 애프터 급등 추격·익일 시초가 무대응")
    moon.append("체크포인트: 19:30 애프터 최종 압축 전 시간외 대금 유지 여부")
    k = (f.get("indices") or [{}])[0]
    head = f"{k.get('name') or '코스피'} {('%.2f' % k['price']) if k.get('price') is not None else '미수신'} 정규장 마감 · 실측 요약"
    return "\n".join([
        head,
        "📌 한줄 요약",
        *base.get("📌 한줄 요약", []),
        "📊 정규장 마감 지수 (15:30 확정)",
        *base.get("📊 핵심 지표 & 매크로", []),
        "💰 외인·기관 수급 (현물·선물 억원)",
        *base.get("💰 투자자별 수급 & 흐름 해석", []),
        "🔥 상한가 & 주도 테마",
        *base.get("🔥 장중 주도 테마 & 대장주 (300억↑ 실측)", []),
        "🌙 애프터마켓 관전 포인트",
        *[f"- {x}" for x in moon],
    ])


def fallback_after(f, interpret_lines=None):
    """애프터 대체 본문 — 후보·추격 금지·제외를 실측 그대로."""
    aft = f.get("after") or {}
    picked = aft.get("picked") or []
    k = (f.get("indices") or [{}])[0]
    headline = (f"{picked[0]['name']} 시간외 {pct_text(picked[0].get('am_pct'))} · 후보 {len(picked)}종목 · 실측 요약"
                if picked else "애프터 후보 0종목 — 조건 미달 · 실측 요약")
    summary = []
    summary.append(f"코스피 {('%.2f' % k['price']) if k.get('price') is not None else '미수신'} ({pct_text(k.get('pct'))}) · "
                   f"코스닥 {pct_text((f.get('indices') or [{}, {}])[1].get('pct'))} (정규장 마감)")
    fu = f.get("futures")
    if fu:
        summary.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}) · {fu.get('session') or ''}")
    summary.append(f"시간외 세션 {(aft.get('session') or {}).get('label') or '미수신'}")
    summary.append("이번 회차는 Gemini 실패로 실측 요약본을 보냅니다 — 후보 판단은 아래 수치로 하십시오")

    risk = []
    dart = aft.get("dart") or {}
    risk.append("DART " + ("정상" if dart.get("ok") else f"미확인({dart.get('reason') or ''})"))
    for x in aft.get("excluded") or []:
        risk.append(f"{x['name']}: {x['reason']}")
    if not risk:
        risk.append("제외 종목 없음")

    cand = []
    for i, r in enumerate(picked, 1):
        cand.append(_after_row_line(r, i))
        cand.append("  근거: " + (" / ".join(r.get("why") or []) or "실측 값만"))
        if r.get("issue"):
            cand.append("  이슈: " + str(r["issue"]))
    if not picked:
        cand.append("후보 0종목 — 통합 대금 300억↑·시간외 상승·악재 공시 없음 조건을 모두 만족한 종목이 없습니다")

    chase = [f"{r['name']}: {r['reason']}" for r in (aft.get("chase") or [])] or ["오늘 과열·급등으로 걸러낸 종목 없음"]
    night = []
    if fu:
        night.append(f"야간선물 {fu['price']:,.2f} ({pct_text(fu.get('pct'))}, {fu.get('session') or ''})"
                     + (f" · 베이시스 {sgn(fu.get('basis'), 2)}p" if fu.get("basis") is not None else ""))
    else:
        night.append("야간선물 미수신")
    fl = f.get("flows") or {}
    if fl.get("spot_foreign_total") is not None:
        night.append(f"외국인 현물 {sgn(fl['spot_foreign_total'])}억 · "
                     f"선물 {sgn((fl.get('fut') or {}).get('foreign'))}억 (억원 단위)")
    night.append("체크포인트: 20:00 시간외 마감까지 대금 유지 여부 · 야간선물 방향 · 익일 시초가")
    return "\n".join([
        headline,
        "📌 한줄 요약",
        " · ".join(summary),
        "🚫 공시·리스크 필터",
        *[f"- {x}" for x in risk],
        "🎯 애프터 핵심 압축 1~3순위",
        *[f"- {x}" for x in cand],
        "⛔ 추격 금지",
        *[f"- {x}" for x in chase],
        "🌙 야간선물 & 시장 체크포인트",
        *[f"- {x}" for x in night],
    ])


def fallback_body_for_mode(f, mode="intraday", interpret_lines=None):
    if mode == "lunch":
        return fallback_lunch(f, interpret_lines)
    if mode == "close":
        return fallback_close(f, interpret_lines)
    if mode in AFTER_MODES:
        return fallback_after(f, interpret_lines)
    if mode == PREOPEN_MODE:
        return fallback_preopen(f, interpret_lines)
    if mode == CLOSING_MODE:
        return fallback_closing_bet(f, interpret_lines)
    return fallback_body(f, interpret_lines)


# --------------------------------------------------------------------------- #
# 발송
# --------------------------------------------------------------------------- #
def send_telegram(token, chat_id, text, timeout=20, retries=3):
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = json.dumps({
        "chat_id": chat_id,
        "text": text,
        "disable_web_page_preview": True,
    }).encode("utf-8")
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = json.loads(r.read().decode("utf-8", "replace"))
            if not data.get("ok"):
                raise RuntimeError(f"Telegram 응답 오류: {str(data)[:200]}")
            return data["result"]["message_id"]
        except Exception as e:  # noqa: BLE001
            last = e
            if attempt < retries - 1:
                time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"텔레그램 발송 실패: {last}")


# --------------------------------------------------------------------------- #
# 관제탑 타임라인 연동 (1번·7번 탭 FLOW_TIMELINE)
#
#   1·7번 탭의 시간별 브리핑 타임라인은 두 곳에서 읽힌다.
#     · 동적(Vercel)  public/data/flow_timeline_today.json  — 15초마다 fetch 해 슬롯을 갈아끼움
#     · 정적(Pages)   index.html 의 <!-- FLOW_TIMELINE_START --> 안 window.FLOW_TIMELINE
#     · 정적 미러      deploy_repo/data/flow_timeline_today.json (작업트리에 있을 때만)
#   발송 성공한 회차를 JSON 슬롯으로 넣고(필요하면 html 내장 블록도 같이 갱신) commit·push 하면
#   두 화면이 같은 값을 본다. 슬롯에는 🤖 Gemini AI 작성 표기를 남긴다(텔레그램 헤더와 별개 — 내부 데이터).
# --------------------------------------------------------------------------- #
GEMINI_MARK = "🤖 Gemini AI 자동 작성"
GEMINI_TAG = "Gemini"
FLOW_SLOT_TIMES = ["08:50", "09:30", "10:00", "11:00", "12:00",
                   "13:00", "14:00", "15:00", "16:00"]
# Gemini 장중 브리핑이 도는 정규 회차(09:30 장초반 + 10·11·13·14시, 보통 1~8분 늦게 발송)
#   · 09:30 회차는 관제탑 타임라인의 '09:30'(장초반) 슬롯에 그대로 들어간다.
INTRADAY_SLOTS = ["09:30", "10:00", "11:00", "13:00", "14:00"]


def _hm_minutes(t):
    a = str(t).split(":")
    try:
        return int(a[0]) * 60 + int(a[1])
    except (IndexError, ValueError):
        return 0


def resolve_mode(slot=None, explicit=None):
    """실행 시각(--slot) → 회차 모드.

    · --mode 로 고정하면 그 값을 쓴다(수동 검사용).
    · 계획 슬롯(12:20·16:05·17:30·19:00·19:30)과 25분 안이면 그 회차,
      아니면 기존 장중 속보(intraday)다. 25분은 예약 지연(cron-job.org→Actions 대기) 여유다.
    """
    if explicit and explicit != "auto":
        return explicit
    s = str(slot or kst_now().strftime("%H:%M")).strip()
    if s in SLOT_MODES:
        return SLOT_MODES[s]
    m = _hm_minutes(s)
    if not s:
        n = kst_now()
        m = n.hour * 60 + n.minute
    if SLOT_MODES:
        near = min(SLOT_MODES, key=lambda x: abs(_hm_minutes(x) - m))
        if abs(_hm_minutes(near) - m) <= 25:
            return SLOT_MODES[near]
    return "intraday"


def canonical_slot(slot, mode=None):
    """중복 발송 가드에 쓰는 정식 회차 이름 — 12:22 실행도 '12:20' 회차로 본다."""
    s = str(slot or "").strip()
    mode = mode or resolve_mode(s)
    if mode == "intraday":
        return target_slot(s)
    if s in SLOT_MODES and SLOT_MODES[s] == mode:
        return s
    m = _hm_minutes(s) if s else (kst_now().hour * 60 + kst_now().minute)
    cands = [k for k, v in SLOT_MODES.items() if v == mode]
    if not cands:
        return s
    return min(cands, key=lambda x: abs(_hm_minutes(x) - m))


def slot_label_text(slot, mode):
    """FACTS·프롬프트에 넣는 회차 표기."""
    if mode == "lunch":
        return f"{slot} 점심 브리핑 — 오전장(09:00~12:00) 결산"
    if mode == "close":
        return f"{slot} 정규장 마감 브리핑 — 15:30 정규장 확정"
    if mode == "after1":
        return f"{slot} 애프터마켓 1차 — 주도 후보 탐색(추격 금지)"
    if mode == "after2":
        return f"{slot} 애프터마켓 2차 — 1차 후보 대금·가격 유지 재점검"
    if mode == "after3":
        return f"{slot} 애프터마켓 3차 — 최종 압축·비중 가이드"
    return f"{slot} 장중 속보"


def target_slot(t):
    """발송 시각(11:08) → 타임라인 회차(11:00). 50분 넘게 떨어졌으면 그 시각 정시 슬롯."""
    s = str(t or "").strip()
    if s in FLOW_SLOT_TIMES:
        return s
    m = re.match(r"^(\d{1,2}):(\d{2})", s)
    if m:
        mins = int(m.group(1)) * 60 + int(m.group(2))
    else:
        n = kst_now()
        mins = n.hour * 60 + n.minute
    best = min(INTRADAY_SLOTS, key=lambda x: abs(_hm_minutes(x) - mins))
    if abs(_hm_minutes(best) - mins) <= 50:
        return best
    hh = f"{mins // 60:02d}:00"
    return hh if hh in FLOW_SLOT_TIMES else best
FLOW_START_MARK = "<!-- FLOW_TIMELINE_START -->"
FLOW_END_MARK = "<!-- FLOW_TIMELINE_END -->"


def dashboard_root(script_dir):
    """관제탑 저장소 루트 — Actions(체크아웃 루트)와 워크스페이스(sd_live/) 둘 다 지원."""
    cands = [os.environ.get("SD_LIVE_ROOT"), os.environ.get("GITHUB_WORKSPACE"),
             os.path.abspath(os.path.join(script_dir, "..")),
             os.path.abspath(script_dir)]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "public", "data")):
            return c
    return None


def flow_paths(root):
    """(json 경로, 미러 json 경로 또는 None, [html 경로들])"""
    jp = os.path.join(root, "public", "data", "flow_timeline_today.json")
    parent = os.path.dirname(os.path.abspath(root).rstrip(os.sep))
    mirror = os.path.join(parent, "deploy_repo", "data", "flow_timeline_today.json")
    if not os.path.isdir(os.path.dirname(mirror)):
        mirror = None
    htmls = [os.path.join(root, "public", "index.html")]
    mh = os.path.join(parent, "deploy_repo", "index.html")
    if os.path.exists(mh):
        htmls.append(mh)
    return jp, mirror, htmls


def load_flow_timeline(script_dir, now=None):
    """오늘의 관제탑 시간별 누적 흐름 — (데이터, 출처) 또는 (None, None).

    회차가 하나 끝날 때마다 그 시각까지의 지수·수급·주도 테마가 flow_timeline_today.json 에
    쌓인다. 이번 회차는 '직전 시간대 대비 무엇이 바뀌었나'를 말해야 하므로, 오늘 것이면
    통째로 FACTS 에 넣는다([당일 시간대별 누적 흐름]).
      · 날짜(date)가 오늘(KST)이 아니면 예전 파일이다 — 쓰 지 않는다.
      · 체크아웃에 파일이 없거나 날짜가 다르면 이 저장소의 배포본(FLOW_TIMELINE_URL)을 한 번 본다.
    """
    now = now or kst_now()
    day = now.strftime("%Y-%m-%d")
    root = dashboard_root(script_dir)
    cands = []
    if root:
        cands.append(os.path.join(root, FLOW_TIMELINE_REL))
    cands.append(os.path.abspath(os.path.join(
        script_dir, "..", "public", "data", os.path.basename(FLOW_TIMELINE_REL))))
    last = None
    for p in cands:
        if not os.path.exists(p):
            continue
        try:
            with open(p, encoding="utf-8") as fh:
                d = json.load(fh)
        except Exception as e:  # noqa: BLE001 — 깨진 파일은 배포본으로 넘긴다
            last = f"{os.path.basename(p)} 읽기 실패: {str(e)[:60]}"
            continue
        if str((d or {}).get("date") or "") == day:
            rel = os.path.relpath(p, root) if root and os.path.abspath(p).startswith(
                os.path.abspath(root) + os.sep) else p
            return d, rel
        last = f"{os.path.basename(p)} 날짜 불일치({(d or {}).get('date')})"
    try:
        d = http_json(FLOW_TIMELINE_URL, timeout=12, retries=1)
        if str((d or {}).get("date") or "") == day:
            return d, FLOW_TIMELINE_URL
        last = f"배포본 날짜 불일치({(d or {}).get('date')})"
    except Exception as e:  # noqa: BLE001 — 보조 정보라 실패해도 본문은 만든다
        last = f"배포본 읽기 실패: {str(e)[:60]}"
    if last:
        log(f"⚠️ 당일 누적 흐름 없음 — {last}")
    return None, None


# --------------------------------------------------------------------------- #
# 📊 인포그램 정시 스냅샷 (2026-12-03)
#
#   스튜디오 `📊 인포그램`의 장전·점심·장마감·통합마감 버튼은 '그 시각에 측정한 값'을
#   그려야 한다. 14시에 점심 버튼을 눌러도 12:20 데이터와 '12:20 기준' 표기가 나와야
#   하므로, 정시 루틴이 끝날 때 그 시각 실측을 public/data/infogram_slots_today.json 에
#   박아 둔다(날짜가 바뀌면 이전 날짜 슬롯은 버린다).
#
#   · 자동: 이 스크립트의 정시 회차(07:05 장전 · 12:20 점심 · 16:05 정규마감 · 20:05 통합마감)가
#     발송·생성 전에 같은 facts 로 스냅샷을 남긴다(--no-infogram-snapshot 으로 끌 수 있다).
#   · 수동: python3 scripts/intraday_gemini_telegram.py --save-infogram-slot lunch
#     (07:05·20:05 를 피클이 직접 도는 경우에도 이 한 줄로 같은 스냅샷을 채운다)
# --------------------------------------------------------------------------- #
INFOGRAM_SLOTS_REL = os.path.join("public", "data", "infogram_slots_today.json")
INFOGRAM_SLOTS_URL = os.environ.get(
    "INFOGRAM_SLOTS_URL",
    "https://fox-api.hwen21c.workers.dev/data/infogram_slots_today.json",
)
INFOGRAM_SLOT_META = {
    "pre": {"type": "A", "label": "장전", "kicker": "PRE-MARKET", "expected": "07:05"},
    "lunch": {"type": "B", "label": "점심", "kicker": "LUNCH", "expected": "12:20"},
    "close": {"type": "B", "label": "장마감", "kicker": "CLOSE", "expected": "16:05"},
    "after": {"type": "C", "label": "통합마감", "kicker": "AFTER", "expected": "20:05"},
}
# 슬롯을 채우러 돌릴 때 쓰는 회차 모드(보강 범위가 다르다)
INFOGRAM_SLOT_MODE = {"pre": "preopen", "lunch": "lunch", "close": "close", "after": "after3"}
# 정시 회차 → 인포그램 슬롯
INFOGRAM_MODE_SLOT = {
    "preopen": "pre", "lunch": "lunch", "close": "close",
    "after1": "after", "after2": "after", "after3": "after",
}


def _ig_round(v, dp=2):
    return round(float(v), dp) if isinstance(v, (int, float)) else None


def _ig_eok(v):
    return int(round(float(v))) if isinstance(v, (int, float)) else None


def _ig_supply_basis(slot_key, measured):
    if slot_key == "pre":
        return "전일 확정"
    if slot_key == "close":
        return "정규장 확정"
    if slot_key == "after":
        return "시간외 집계 " + measured
    return "장중 집계 " + measured


def _ig_report_short(raw, limit=26):
    t = re.sub(r"\s+", " ", str(raw or "").replace("ㆍ", "·")).strip()
    cut = t.find("(")
    if cut > 3:
        t = t[:cut].strip()
    return t[:limit]


def build_infogram_snapshot(facts, tabs, slot_key, now=None, dart=None):
    """실측 facts → 인포그램 슬롯 스냅샷(그림 숫자를 그대로 다시 그릴 수 있는 최소 모델).

    반환값의 키는 sd_live/api/content-ai.js 의 infoModelFromSlot 이 그대로 읽는다.
    값이 없는 항목은 비워 둔다 — 0 이나 추정값으로 채우지 않는다.
    """
    now = now or kst_now()
    meta = INFOGRAM_SLOT_META.get(slot_key) or INFOGRAM_SLOT_META["lunch"]
    measured = now.strftime("%H:%M")
    day = now.strftime("%Y-%m-%d")

    indices = []
    for r in facts.get("indices") or []:
        price = r.get("price")
        if price is None:
            continue
        ch = r.get("change")
        # 장전(PREOPEN)·마감 뒤에는 0.00%가 '집계 전' 값이다 — 0.00%를 오늘 등락처럼 그리지 않는다.
        # 장전 슬롯의 지수 등락률은 '전일 마감 등락'이므로 오늘 등락처럼 찍지 않는다(전일 종가 표기).
        ms = str(r.get("market_status") or "").upper()
        stale_pre = slot_key == "pre" and (bool(r.get("stale")) or ms in ("PREOPEN", "CLOSE"))
        indices.append({
            "name": r.get("name") or "",
            "value": f"{float(price):,.2f}",
            "change": "" if stale_pre else (f"{float(ch):+,.2f}p" if isinstance(ch, (int, float)) else ""),
            "pct": None if stale_pre else _ig_round(r.get("pct")),
            "stale": bool(r.get("stale")),
            "prevClose": _ig_round(r.get("prev_close")),
            "open": _ig_round(r.get("open")), "high": _ig_round(r.get("high")), "low": _ig_round(r.get("low")),
            "valueText": r.get("value_text") or (f"{_ig_eok(r.get('value_eok')):,}억" if r.get("value_eok") else ""),
            "breadth": r.get("breadth"),
        })

    fut = facts.get("futures") or {}
    futures = None
    if fut.get("price") is not None:
        futures = {
            "value": _ig_round(fut.get("price")),
            "pct": _ig_round(fut.get("pct")),
            "label": fut.get("label") or "코스피200 선물",
            "session": fut.get("session") or "",
            "basis": _ig_round(fut.get("basis")),
            "asOf": fut.get("as_of") or "",
        }

    flows = facts.get("flows") or {}
    k = flows.get("kospi") or {}
    q = flows.get("kosdaq") or {}
    fu = flows.get("fut") or {}
    supply = {
        "foreign": _ig_eok(k.get("foreign")), "organ": _ig_eok(k.get("organ")),
        "personal": _ig_eok(k.get("personal")), "etc": None,
        "futForeign": _ig_eok(fu.get("foreign")),
        "basis": _ig_supply_basis(slot_key, measured),
        "from": "시간별 흐름" if k else "없음",
        "bizdate": flows.get("basis_date") or "",
        "verdict": flows.get("verdict") or "",
    }
    kosdaq_supply = None
    if q and (q.get("foreign") is not None or q.get("organ") is not None):
        kosdaq_supply = {"foreign": _ig_eok(q.get("foreign")), "organ": _ig_eok(q.get("organ")),
                         "personal": _ig_eok(q.get("personal")), "at": measured}

    themes = []
    # 상세형(📐 full)이 테마 3~5개를 그릴 수 있게 5개까지 남긴다(간단형은 앞 4개만 쓴다).
    for t in (facts.get("themes") or [])[:5]:
        leaders = t.get("leaders") or []
        co = t.get("co_movers") or []
        stocks = []
        for s in (leaders + co)[:4]:
            if not s.get("name"):
                continue
            stocks.append({"name": s.get("name"), "pct": _ig_round(s.get("pct")),
                           "eok": _ig_eok(s.get("value_eok")), "price": s.get("price")})
        lead = leaders[0] if leaders else None
        themes.append({
            "name": t.get("name") or "",
            "pct": _ig_round(t.get("avg_pct")),
            "pctBasis": t.get("basis_label") or "평균",
            "valueEok": _ig_eok(sum(float(s.get("value_eok") or 0) for s in leaders[:4])),
            "rise": t.get("rise") or 0, "fall": t.get("fall") or 0,
            "count": t.get("total") or 0,
            "leader": (lead or {}).get("name") or "",
            "leaderPct": _ig_round((lead or {}).get("pct")),
            "stocks": stocks,
        })

    tl_doc = (facts.get("flow_timeline") or {}).get("data") or {}
    done = [x for x in (tl_doc.get("slots") or []) if x.get("state") == "done"]
    timeline = []
    if done:
        picks = [0, len(done) // 2, len(done) - 1] if len(done) >= 3 else list(range(len(done)))
        for i in sorted(set(picks)):
            x = done[i]
            sup = (x.get("supply") or {}).get("kospi") or {}
            m = re.search(r"코스피\s*([\d,]+(?:\.\d+)?)\s*\(?\s*([+-]?[\d.]+)\s*%", x.get("ctx") or "")
            timeline.append({
                "t": x.get("t") or "",
                "kospi": m.group(1) if m else "",
                "kospiPct": _ig_round(float(m.group(2))) if m else None,
                "foreign": _ig_eok(sup.get("foreign")), "organ": _ig_eok(sup.get("organ")),
                "personal": _ig_eok(sup.get("personal")),
                "lead": x.get("leadName") or "", "leadPct": x.get("leadChg") or "",
            })

    am = (tabs or {}).get("aftermarket") or {}
    nl = (tabs or {}).get("nxtLeaders") or {}
    after_top = []
    for x in (am.get("byValue") or [])[:3]:
        if not x.get("name"):
            continue
        after_top.append({
            "name": x.get("name"),
            "overPct": _ig_round(x.get("overPct") if x.get("overPct") is not None else x.get("changePct")),
            "overValueText": (f"{_ig_eok((x.get('overValue') or 0) / 1e8):,}억"
                              if x.get("overValue") else (x.get("valueNxtText") or "")),
        })
    nxt_top = []
    for x in (nl.get("byPct") or [])[:3]:
        if not x.get("name"):
            continue
        nxt_top.append({"name": x.get("name"), "pct": _ig_round(x.get("changePct")),
                        "valueText": x.get("valueText") or ""})
    after = {
        "label": am.get("basisLabel") or "", "sessionLabel": am.get("sessionLabel") or "",
        "withAfter": am.get("withAfterCount") or 0, "universe": am.get("universe") or 0,
        "top": after_top, "nxtTop": nxt_top,
    }

    disclosures = []
    for x in (dart or {}).get("items") or []:
        if x.get("kind") not in ("risk", "watch"):
            continue
        name = (x.get("corpName") or "")[:22]
        what = _ig_report_short(x.get("reportNm") or x.get("report") or "")
        if not name or not what:
            continue
        key = name + "|" + what
        if any((d["name"] + "|" + d["what"]) == key for d in disclosures):
            continue
        disclosures.append({"name": name, "what": what, "kind": x.get("kind")})
        if len(disclosures) >= 4:
            break

    breadth = None
    for r in indices:
        b = r.get("breadth") or {}
        if b.get("up") is not None:
            breadth = {"up": b.get("up"), "down": b.get("down")}
            break

    sup_txt = ""
    if supply.get("foreign") is not None:
        sup_txt = "외인 " + eok_text(supply["foreign"])
    one = []
    if indices:
        one.append(f"{indices[0]['name']} {indices[0]['value']}" + (f" ({indices[0]['pct']:+.2f}%)" if indices[0].get("pct") is not None else ""))
    if sup_txt:
        one.append(sup_txt)
    if themes:
        one.append("대금 1위 " + themes[0]["name"] + (f" {themes[0]['pct']:+.2f}%" if themes[0].get("pct") is not None else ""))

    sources = []
    tabs_info = facts.get("tabs") or {}
    if indices:
        sources.append({"label": "네이버 지수 실측", "asOf": measured})
    if themes:
        sources.append({"label": "관제탑 테마 실측", "asOf": tabs_info.get("generated_at_kst") or measured})
    if k:
        sources.append({"label": "투자자별 수급", "asOf": measured})
    if dart:
        sources.append({"label": "DART 공시", "asOf": measured})

    return {
        "slot": slot_key, "type": meta["type"], "label": meta["label"], "kicker": meta["kicker"],
        "expected": meta["expected"],
        "date": day, "dateLabel": day + f"({WEEKDAY_KO[now.weekday()]})",
        "measuredAt": measured, "measuredIso": now.strftime("%Y-%m-%dT%H:%M:%S+09:00"),
        "sessionLabel": tabs_info.get("session_label") or "",
        "indices": indices, "futures": futures,
        "supply": supply, "kosdaqSupply": kosdaq_supply,
        "themes": themes, "timeline": timeline, "after": after,
        "disclosures": disclosures, "breadth": breadth, "dartAsOf": measured if disclosures else "",
        "briefSummary": " · ".join(one),
        "sources": sources, "errors": (facts.get("errors") or [])[:4],
        "savedBy": "intraday_gemini_telegram",
    }


def infogram_paths(root):
    """(동적 JSON, 정적 미러 JSON 또는 None)"""
    jp = os.path.join(root, INFOGRAM_SLOTS_REL)
    parent = os.path.dirname(os.path.abspath(root).rstrip(os.sep))
    mirror = os.path.join(parent, "deploy_repo", "data", "infogram_slots_today.json")
    return jp, (mirror if os.path.isdir(os.path.dirname(mirror)) else None)


def save_infogram_snapshots(script_dir, snapshots, write=True, push=False):
    """슬롯 스냅샷을 오늘 문서에 병합 저장(+ deploy_repo 미러·커밋).

    snapshots: {slotKey: snapshotDict} — 같은 날 다시 돌면 그 슬롯만 덮어쓴다.
    날짜가 바뀐 문서는 통째로 새로 시작한다(어제 슬롯을 오늘 것으로 보여 주지 않는다).
    """
    root = dashboard_root(script_dir)
    if not root:
        return {"ok": False, "reason": "관제탑 저장소(public/data)를 찾지 못했습니다"}
    jp, mirror = infogram_paths(root)
    now = kst_now()
    day = now.strftime("%Y-%m-%d")
    doc = {}
    if os.path.exists(jp):
        try:
            with open(jp, encoding="utf-8") as fh:
                doc = json.load(fh) or {}
        except Exception as e:  # noqa: BLE001 — 깨진 파일은 새로 쓴다
            log(f"⚠️ infogram_slots_today.json 읽기 실패 — 새로 씁니다({str(e)[:60]})")
            doc = {}
    if str(doc.get("date") or "") != day:
        doc = {}
    doc.setdefault("schema", "fox-infogram-slots/v1")
    doc["date"] = day
    doc["dateLabel"] = day + f"({WEEKDAY_KO[now.weekday()]})"
    slots = doc.get("slots") if isinstance(doc.get("slots"), dict) else {}
    slots = {k: v for k, v in slots.items() if k in INFOGRAM_SLOT_META}
    kept = []
    for key, snap in (snapshots or {}).items():
        if key not in INFOGRAM_SLOT_META or not isinstance(snap, dict):
            continue
        slots[key] = snap
        kept.append(key)
    doc["slots"] = slots
    doc["updatedAt"] = max([s.get("measuredAt") or "" for s in slots.values()] + [""])
    doc["note"] = "정시(장전·점심·장마감·통합마감) 실측 스냅샷 — 스튜디오 인포그램이 이 값을 우선 쓴다"
    rel = os.path.relpath(jp, root)
    if not write:
        return {"ok": True, "written": False, "path": rel, "slots": kept,
                "measuredAt": {k: (slots.get(k) or {}).get("measuredAt") for k in kept}}
    try:
        os.makedirs(os.path.dirname(jp), exist_ok=True)
        tmp = jp + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.replace(tmp, jp)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "reason": f"infogram_slots_today.json 쓰기 실패: {str(e)[:80]}"}
    written = [jp]
    if mirror:
        try:
            with open(mirror, "w", encoding="utf-8") as fh:
                json.dump(doc, fh, ensure_ascii=False, indent=1)
                fh.write("\n")
            written.append(mirror)
        except Exception as e:  # noqa: BLE001
            log(f"⚠️ deploy_repo 인포그램 스냅샷 갱신 실패 — {str(e)[:80]}")
    notes = []
    if push:
        msg = (f"chore(인포그램): {now.strftime('%m/%d')} 정시 스냅샷 "
               + ", ".join(f"{INFOGRAM_SLOT_META[k]['label']} {(slots.get(k) or {}).get('measuredAt')}" for k in kept))
        groups = {}
        for f in written:
            rr = repo_root_of(f)
            if rr:
                groups.setdefault(rr, []).append(f)
        for rr, files in groups.items():
            ok, note = git_commit_push(rr, files, msg, push=True)
            log(("✓ " if ok else "⚠️ ") + f"인포그램 스냅샷 git({os.path.basename(rr)}): {note}")
            notes.append(note)
    return {"ok": True, "written": True, "path": rel,
            "files": [os.path.basename(f) for f in written],
            "slots": kept, "git": notes,
            "measuredAt": {k: (slots.get(k) or {}).get("measuredAt") for k in kept}}


def _json_for_script(obj):
    """<script> 안 JSON — '<'·'>' 이스케이프로 </script> 조기 종료를 막는다."""
    js = json.dumps(obj, ensure_ascii=False)
    bs = chr(92)
    return (js.replace("<", bs + "u003c").replace(">", bs + "u003e")
              .replace(chr(0x2028), " ").replace(chr(0x2029), " "))


def blank_timeline(now):
    slots = []
    for t in FLOW_SLOT_TIMES:
        if t == "08:50":
            slots.append({"t": t, "tag": "프리마켓", "state": "wait", "waitLabel": "08:50 브리핑 대기"})
        else:
            slots.append({"t": t, "tag": "", "state": "wait",
                          "waitLabel": "자동동기화 대기" if t in ("09:30", "12:00") else "브리핑 대기"})
    return {"date": now.strftime("%Y-%m-%d"),
            "day": WEEKDAY_KO[now.weekday()],
            "updated": now.strftime("%H:%M"), "slots": slots}


def load_timeline(path, now):
    """오늘 타임라인을 읽는다.

    날짜가 바뀐 파일이면 오늘 빈 슬롯으로 새로 시작하되, 직전 거래일의 **제미나이 장중
    브리핑 5회차**(09:30·10:00·11:00·13:00·14:00)만 `prev` 로 남긴다. 관제탑
    「시장&수급심층분석」 탭은 오늘 첫 회차(09:30) 전까지 이 `prev` 를 ‘직전 거래일 기록’
    으로 보여 주고, 오늘 회차가 들어오면 오늘 것으로 바꿔 그린다(전일 값을 오늘로 쓰지는 않는다).
    """
    data = None
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:  # noqa: BLE001
            data = None
    today = now.strftime("%Y-%m-%d")
    if not data or data.get("date") != today or not data.get("slots"):
        fresh = blank_timeline(now)
        if data and data.get("date") and data.get("date") != today:
            keep = [s for s in (data.get("slots") or [])
                    if isinstance(s, dict) and s.get("t") in INTRADAY_SLOTS
                    and s.get("state") == "done"]
            if keep:
                fresh["prev"] = {"date": data.get("date"), "day": data.get("day"),
                                 "updated": data.get("updated"), "slots": keep}
        return fresh
    return data


def prev_done_slot(slots, slot_t):
    """slot_t 보다 앞선 완료 슬롯(유지/신규 판정 기준)."""
    target = next((i for i, s in enumerate(slots) if s.get("t") == slot_t), None)
    if target is None:
        return None
    for i in range(target - 1, -1, -1):
        if slots[i].get("state") == "done":
            return slots[i]
    return None


def slot_done_today(script_dir, slot_t):
    """오늘 그 회차가 이미 기록됐는지 — 예약이 중복·지연 발송되는 것을 막는다.

    · 새 회차(점심·정규마감·애프터)는 발송 원장(gemini_telegram_sent.json)으로 판단한다.
    · 장중 회차는 원장이 없으면 기존처럼 관제탑 타임라인 슬롯도 본다(기존 기록 호환).
    반환: (이미 완료, 슬롯 dict 또는 None). 관제탑 저장소를 못 찾으면 False.
    """
    root = dashboard_root(script_dir)
    if not root:
        return False, None
    now = kst_now()
    ent = ledger_entry(script_dir, now.strftime("%Y-%m-%d"), slot_t)
    if ent:
        return True, ent
    try:
        data = load_timeline(flow_paths(root)[0], now)
    except Exception:  # noqa: BLE001
        return False, None
    if data.get("date") != now.strftime("%Y-%m-%d"):
        return False, None
    for s in data.get("slots") or []:
        if isinstance(s, dict) and s.get("t") == slot_t and s.get("state") == "done":
            return True, s
    return False, None


def _money_eok_text(v):
    """300.55 → '300.6억' / 1186.1 → '1,186.1억' / 311.0 → '311억'"""
    if v is None:
        return ""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return ""
    if abs(f - round(f)) < 0.05:
        return f"{round(f):,}억"
    return f"{f:,.1f}억"


def name_code_map(root):
    """종목명 → 코드 (숫자가 아니라 이름·코드 대응만 읽는다). 없으면 빈 dict."""
    for cand in (os.path.join(root, "data", "stock_name_codes.json"),
                 os.path.join(os.path.dirname(os.path.abspath(root)), "data", "stock_name_codes.json")):
        if not os.path.exists(cand):
            continue
        try:
            with open(cand, encoding="utf-8") as fh:
                d = json.load(fh)
        except Exception:  # noqa: BLE001
            continue
        mp = d.get("map") if isinstance(d.get("map"), dict) else None
        if mp:
            return {str(k): str(v) for k, v in mp.items() if v}
    return {}


def build_timeline_slot(facts, slot_t, measured, body, generator, prev_slot=None, code_map=None):
    """발송한 장중 브리핑을 관제탑 타임라인 슬롯(같은 스키마)으로 옮긴다.

    · 숫자는 전부 facts(발송 직전 수집한 실측)에서만 가져온다 — 새로 계산하지 않는다.
    · 유지/신규는 직전 완료 슬롯의 대장 종목 코드·테마 이름과 비교한 결과다.
    """
    themes = facts.get("themes") or []
    flows = facts.get("flows") or {}
    prev_slot = prev_slot if isinstance(prev_slot, dict) else None
    prev_codes = {str(t.get("code")) for t in (prev_slot or {}).get("themes") or [] if t.get("code")}
    prev_keys = {_theme_key(t.get("name")) for t in (prev_slot or {}).get("themes") or [] if t.get("name")}

    rows, used = [], set()
    for th in themes[:3]:
        leaders = [l for l in (th.get("leaders") or []) if l.get("name")]
        if not leaders:
            continue
        lead = next((l for l in leaders if (l.get("code") or l.get("name")) not in used), leaders[0])
        used.add(lead.get("code") or lead.get("name"))
        is_keep = bool(prev_slot) and (
            (lead.get("code") and str(lead.get("code")) in prev_codes)
            or _theme_key(th.get("name")) in prev_keys)
        note = []
        if th.get("avg_pct") is not None:
            note.append(f"테마 평균 {float(th['avg_pct']):+.2f}%")
        if th.get("total") is not None:
            note.append(f"구성 {int(th['total'])}종목 중 상승 {int(th.get('rise') or 0)}"
                        f" · 하락 {int(th.get('fall') or 0)}")
        news = th.get("news") or {}
        note.append("재료: " + (news.get("title") if news.get("title") else "뉴스 미수신"))
        extra = " · ".join(
            f"{c.get('name')} {float(c.get('pct') or 0):+.2f}% ({_money_eok_text(c.get('value_eok'))})"
            for c in (th.get("co_movers") or [])[:2])
        price = lead.get("price")
        code = lead.get("code") or (code_map or {}).get(lead.get("name") or "")
        rows.append({
            "name": th.get("name"),
            "status": ("keep" if is_keep else "new") if prev_slot else "live",
            "statusLabel": ("🟢 유지" if is_keep else "🔴 신규 유입") if prev_slot else "📊 실측",
            "leader": lead.get("name"),
            "code": str(code or ""),
            "chg": round(float(lead.get("pct") or 0), 2),
            "price": f"{int(float(price)):,}원" if isinstance(price, (int, float)) else "",
            "value": _money_eok_text(lead.get("value_eok")),
            "note": " · ".join(note),
            "extra": extra,
        })

    top = rows[0] if rows else None
    n_new = sum(1 for r in rows if r["status"] == "new")
    n_keep = sum(1 for r in rows if r["status"] == "keep")
    sub_bits = ([f"🔴{n_new} 🟢{n_keep}"] if prev_slot else [f"📊{len(rows)} 실측"])

    # 한 줄 요약 — 본문의 📌 블록 첫 줄(없으면 헤드라인)
    lines = [ln.strip() for ln in (body or "").splitlines() if ln.strip()]
    ctx = ""
    for i, ln in enumerate(lines):
        if ln.startswith("📌"):
            ctx = lines[i + 1] if i + 1 < len(lines) else ""
            break
    if not ctx and len(lines) >= 2:
        ctx = lines[1]
    if not ctx and lines:
        ctx = lines[0]

    def num(v):
        return v if isinstance(v, (int, float)) else None

    k, q, fu = flows.get("kospi") or {}, flows.get("kosdaq") or {}, flows.get("fut") or {}
    sup = {
        "at": measured,
        "kospi": {"foreign": num(k.get("foreign")), "organ": num(k.get("organ")),
                  "personal": num(k.get("personal"))},
        "kosdaq": {"foreign": num(q.get("foreign")), "organ": num(q.get("organ")),
                   "personal": num(q.get("personal"))},
        "fut": {"foreign": num(fu.get("foreign")), "organ": num(fu.get("organ")),
                "personal": num(fu.get("personal"))},
        "diff": {},
    }
    basis = flows.get("basis_date")
    has_sup = any(v is not None for v in sup["kospi"].values()) or any(
        v is not None for v in sup["fut"].values())
    if has_sup:
        sup["note"] = ((f"네이버 현물·선물 수급 실측(기준 {md_date(basis)}) — {measured} 발송 시점 값. "
                        "현물·선물 모두 억원.") if basis else
                       f"네이버 현물·선물 수급 실측 — {measured} 발송 시점 값.")
        sup["source"] = "naver"
        sup["label"] = f"기준 {md_date(basis)}" if basis else ""
    else:
        sup["note"] = "발송 시점 수급 집계 전 — 0 이 아니라 미집계입니다"

    chip = "new" if n_new else ("keep" if n_keep else "live")
    return {
        "t": slot_t,
        "tag": GEMINI_TAG,
        "state": "done",
        "measured": measured,
        "status": chip,
        "statusLabel": "🤖 Gemini AI 작성",
        "title": f"{slot_t} " + {"preopen": "장전 시초가", CLOSING_MODE: "종가베팅"}.get(
            facts.get("mode") or "", "대응 시나리오"),
        # 발송본 전문 — 관제탑 「시장&수급심층분석」 탭의 회차 카드에서 그대로 열린다.
        "body": (body or "").strip(),
        "bodyLen": len((body or "").strip()),
        "leadName": top["leader"] if top else "",
        "leadChg": f"{top['chg']:+.2f}%" if top else "",
        "leadSub": ((top["name"] + " · ") if top else "") + " ".join(sub_bits),
        "ctx": ctx,
        "src": (f"{GEMINI_MARK} · 텔레그램 발송본 {measured} · "
                f"{'Gemini 생성' if generator == 'gemini' else '실측 요약(대체)'}"),
        "writer": "gemini" if generator == "gemini" else "fallback",
        "supply": sup,
        "themes": rows,
        "basis": ("유지/신규 판정 = 직전 완료 슬롯(" + str(prev_slot.get("t")) +
                  ") 대장 종목 코드·테마 이름 일치 여부." if prev_slot else
                  "오늘 첫 완료 슬롯 — 직전 슬롯이 없어 유지/신규 판정 없이 실측값만 기록했습니다."),
        "sent": (facts.get("asof") or {}).get("iso", ""),
    }


# --------------------------------------------------------------------------- #
# 🕘 시간별 지수 흐름 백업 (INDEX_HOURLY_FLOW) — 타임라인 JSON 에 함께 저장 (2026-11-26)
#
#   동적 관제탑의 지수 흐름은 /api/stock-live 가 네이버 분봉으로 직접 계산한다.
#   여기서는 같은 값을 flow_timeline_today.json 의 `index_hourly_flow` 로 남겨
#   (1) API 가 분봉을 못 받는 순간의 백업, (2) 정적 본체·점검용 근거가 되게 한다.
#
#   · 지수 값  : 네이버 지수 분봉(1분) — 슬롯 'HH:00' = 그 시각 직후 1분봉(HH:01) 종가
#                (기존 정적 09:00 4,754.81 과 같은 규칙)
#   · 수급     : 타임라인 슬롯의 그 시각 실측 supply(브리핑 발송 시점). 없으면 비운다.
#   · 거래대금 : 슬롯 시점 누적 대금의 공개 이력이 없다 — 이미 저장된 실측만 승계.
#   · 실패하면 기존 값을 건드리지 않는다(0 이나 추정으로 채우지 않음).
# --------------------------------------------------------------------------- #
INDEX_FLOW_SLOTS_LOCAL = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "15:30"]
NAVER_INDEX_MINUTE = "https://api.stock.naver.com/chart/domestic/index/{sym}/minute"


def _index_minute_series(sym, ymd):
    """오늘(KST) 지수 1분봉 → [(분, 가격, 'HH:MM')] 오름차순

    · 발송을 붙잡지 않도록 짧게 끊는다(timeout 8초, 재시도 없음) — 백업이지 본선이 아니다.
    """
    d = http_json(NAVER_INDEX_MINUTE.format(sym=sym), timeout=8, retries=0,
                  headers={"Referer": "https://m.stock.naver.com/"})
    rows = []
    for b in d or []:
        dt = str(b.get("localDateTime") or "")
        if len(dt) < 12 or dt[:8] != ymd:
            continue
        try:
            price = float(b.get("currentPrice"))
        except (TypeError, ValueError):
            continue
        rows.append((int(dt[8:10]) * 60 + int(dt[10:12]), price, dt[8:10] + ":" + dt[10:12]))
    rows.sort(key=lambda r: r[0])
    return rows


def _index_prev_close(market):
    """지수 전일 종가 — 통합(information) 응답의 lastClosePrice."""
    d = http_json(NAVER_MOBILE + market + "/integration", timeout=8, retries=0,
                  headers={"Referer": "https://m.stock.naver.com/"})
    info = {x.get("code"): x.get("value") for x in (d.get("totalInfos") or [])}
    return fnum(info.get("lastClosePrice"))


def _bar_at(series, minute):
    """정확히 그 분의 봉 (없으면 None)"""
    for r in series:
        if r[0] == minute:
            return r
        if r[0] > minute:
            return None
    return None


def _bar_after(series, minute):
    """그 분 이후 첫 봉 (없으면 None)"""
    for r in series:
        if r[0] > minute:
            return r
    return None


def hourly_flow_comment(slot_t, kp, qp, f, o, ff, theme_name='', theme_chg=None):
    """⏱️ 시간별 흐름 1줄 코멘트 — 실측 숫자만으로 만든다(추측 문구 없음).

    auto_update_all_tabs.py 의 idxflow_comment 와 같은 규칙·같은 문장을 쓴다
    (두 경로가 서로 다른 코멘트를 남기지 않게 문구를 맞춘다).
    예) '10시 · 코스피 +1.95%, 코스닥 +5.81% · 외인·기관 매수 + 로봇 강세 → 상단 돌파 여부 관찰'
    """
    def _n(v):
        return v if isinstance(v, (int, float)) else None

    kp, qp, f, o, ff = _n(kp), _n(qp), _n(f), _n(o), _n(ff)
    if kp is None and qp is None and f is None and o is None and ff is None:
        return ''                  # 지수·수급이 하나도 없는 시각은 코멘트를 만들지 않는다
    hh = str(slot_t or '')[:2]
    bits = []
    if kp is not None:
        bits.append('코스피 %+.2f%%' % kp)
    if qp is not None:
        bits.append('코스닥 %+.2f%%' % qp)
    txt = ('%s시' % hh if hh else '') + (' · ' + ', '.join(bits) if bits else '')

    sup = ''
    if f is not None and o is not None:
        if f > 0 and o > 0:
            sup = '외인·기관 매수'
        elif f < 0 and o < 0:
            sup = '외인·기관 매도'
        elif f > 0:
            sup = '외인 매수·기관 매도'
        elif o > 0:
            sup = '외인 매도·기관 매수'
        else:
            sup = '외인·기관 중립'
    elif f is not None:
        sup = '외인 ' + ('매수' if f > 0 else '매도' if f < 0 else '중립')
    elif o is not None:
        sup = '기관 ' + ('매수' if o > 0 else '매도' if o < 0 else '중립')
    if ff is not None:
        sup += (' · 선물 ' + format(int(ff), '+,d') + '억')

    th = ''
    if theme_name:
        if theme_chg is not None:
            th = '%s %s' % (theme_name, '강세' if theme_chg > 0 else '약세' if theme_chg < 0 else '보합')
        else:
            th = theme_name

    body = ' + '.join([x for x in (sup, th) if x])
    if body:
        txt += ' · ' + body

    if kp is not None and kp >= 1.5 and f is not None and o is not None and f > 0 and o > 0:
        txt += ' → 상단 돌파 여부 관찰'
    elif kp is not None and kp >= 0 and f is not None and f > 0:
        txt += ' → 눌림 분할 대응'
    elif kp is not None and kp < 0 and ((f is not None and f < 0) or (o is not None and o < 0)):
        txt += ' → 지지선 이탈 주의'
    elif kp is not None and kp < 0 and f is not None and f > 0:
        txt += ' → 저점 매수 유입 확인'
    elif kp is not None:
        txt += ' → 방향 확인 후 대응'
    return txt.strip()


def _timeline_theme_hint(done_slots, slot_t):
    """슬롯 시각(=그 시각까지 완료된 것 중 마지막)의 1위 테마 → (이름, 등락률)."""
    pick = None
    for k, s in (done_slots or {}).items():
        if str(k) <= str(slot_t):
            pick = s
    if pick is None and done_slots:
        pick = done_slots[sorted(done_slots)[-1]]
    themes = [x for x in ((pick or {}).get('themes') or []) if x and x.get('name')]
    if not themes:
        return '', None
    top = themes[0]
    chg = top.get('chg')
    return str(top.get('name') or ''), (float(chg) if isinstance(chg, (int, float)) else None)


def merge_index_hourly_flow(data, timeline_slots, now):
    """data['index_hourly_flow'] 를 오늘 실측으로 다시 만든다. 실패하면 아무것도 바꾸지 않는다."""
    today = now.strftime("%Y-%m-%d")
    ymd = now.strftime("%Y%m%d")
    ks, qs = [], []
    prev_close = {"KOSPI": None, "KOSDAQ": None}
    try:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=4) as ex:
            fut = {
                "ks": ex.submit(_index_minute_series, "KOSPI", ymd),
                "qs": ex.submit(_index_minute_series, "KOSDAQ", ymd),
                "pk": ex.submit(_index_prev_close, "KOSPI"),
                "pq": ex.submit(_index_prev_close, "KOSDAQ"),
            }
            for key in ("ks", "qs"):
                try:
                    val = fut[key].result(timeout=20)
                    if key == "ks":
                        ks = val
                    else:
                        qs = val
                except Exception as e:  # noqa: BLE001
                    log(f"⚠️ index_hourly_flow {key} 분봉 실패 — {e}")
            for key, mk in (("pk", "KOSPI"), ("pq", "KOSDAQ")):
                try:
                    prev_close[mk] = fut[key].result(timeout=20)
                except Exception:  # noqa: BLE001
                    prev_close[mk] = None
    except Exception as e:  # noqa: BLE001
        log(f"⚠️ index_hourly_flow 분봉 실패 — 기존 값 유지: {e}")
        return
    if not ks and not qs:
        return

    old_flow = data.get("index_hourly_flow") if isinstance(data.get("index_hourly_flow"), dict) else {}
    old_slots = {}
    if old_flow.get("date") == today:
        for s in old_flow.get("slots") or []:
            if isinstance(s, dict) and s.get("t"):
                old_slots[s["t"]] = s
    done_slots = {s.get("t"): s for s in (timeline_slots or [])
                  if isinstance(s, dict) and s.get("state") == "done"}

    carry_pairs = (("f", "kospi", "foreign"), ("o", "kospi", "organ"),
                   ("qf", "kosdaq", "foreign"), ("qo", "kosdaq", "organ"),
                   ("ff", "fut", "foreign"), ("fo", "fut", "organ"))
    now_min = now.hour * 60 + now.minute
    rows = []
    last_k = last_q = None
    for t in INDEX_FLOW_SLOTS_LOCAL:
        hh, mm = [int(x) for x in t.split(":")]
        tmin = hh * 60 + mm
        row = {"t": t, "m": None, "k": None, "q": None, "kp": None, "qp": None,
               "dk": None, "dq": None, "kv": None, "qv": None,
               "f": None, "o": None, "qf": None, "qo": None, "ff": None, "fo": None, "n": "",
               "supply": {"foreign": None, "organ": None, "futures": None}, "comment": ""}
        old = old_slots.get(t) or {}
        for k in ("kv", "qv", "f", "o", "qf", "qo", "ff", "fo"):
            if isinstance(old.get(k), (int, float)):
                row[k] = old[k]
        tl = done_slots.get(t)
        if tl and isinstance(tl.get("supply"), dict):
            sp = tl["supply"]
            for key, mk, fld in carry_pairs:
                v = (sp.get(mk) or {}).get(fld)
                if isinstance(v, (int, float)):
                    row[key] = v
            if tl.get("measured") and str(tl.get("measured")) != t:
                row["n"] = "수급 " + str(tl.get("measured"))
        if tmin <= now_min:
            # 슬롯 HH:00 = 그 시간대 봉의 종가. 아직 만들어지는 중이면 비운다(추정 금지).
            last_slot = t == INDEX_FLOW_SLOTS_LOCAL[-1]
            k_done = (now_min > tmin) if last_slot else bool(_bar_after(ks, tmin))
            q_done = (now_min > tmin) if last_slot else bool(_bar_after(qs, tmin))
            kb = (_bar_at(ks, tmin) or _bar_after(ks, tmin)) if (ks and k_done) else None
            qb = (_bar_at(qs, tmin) or _bar_after(qs, tmin)) if (qs and q_done) else None
            if kb:
                row["k"] = round(kb[1], 2)
                row["m"] = kb[2]
                pc = prev_close.get("KOSPI")
                if pc:
                    row["kp"] = round((kb[1] - pc) / pc * 100, 2)
                if last_k is not None:
                    row["dk"] = round(kb[1] - last_k, 2)
                last_k = kb[1]
            if qb:
                row["q"] = round(qb[1], 2)
                pc = prev_close.get("KOSDAQ")
                if pc:
                    row["qp"] = round((qb[1] - pc) / pc * 100, 2)
                if last_q is not None:
                    row["dq"] = round(qb[1] - last_q, 2)
                last_q = qb[1]
        # ⏱️ 시간별 흐름 통합 박스용 — 수급 3종 + 1줄 코멘트(실측값만)
        row["supply"] = {"foreign": row.get("f"), "organ": row.get("o"),
                         "futures": row.get("ff")}
        _nm, _cg = _timeline_theme_hint(done_slots, t)
        _cm = hourly_flow_comment(t, row.get("kp"), row.get("qp"),
                                  row.get("f"), row.get("o"), row.get("ff"), _nm, _cg)
        _old_cm = (old.get("comment") or "") if isinstance(old, dict) else ""
        row["comment"] = _cm or _old_cm
        rows.append(row)

    data["index_hourly_flow"] = {"date": today, "updated": now.strftime("%H:%M"),
                                 "source": "naver-minute", "slots": rows}
    filled = sum(1 for r in rows if isinstance(r.get("k"), (int, float)))
    log(f"🕘 index_hourly_flow 백업 — {filled}슬롯 실측 기록")


def write_timeline(root, slot_t, slot, now, patch_html=True):
    """JSON(동적) + 미러 JSON(정적) + 내장 FLOW_TIMELINE 블록 갱신. 바뀐 파일 목록을 돌려준다."""
    jp, mirror, htmls = flow_paths(root)
    data = load_timeline(jp, now)
    slots = data["slots"]
    idx = next((i for i, s in enumerate(slots) if s.get("t") == slot_t), None)
    if idx is None:
        slots.append(slot)
        slots.sort(key=lambda s: (int(str(s.get("t", "00:00")).split(":")[0]) * 60
                                  + int(str(s.get("t", "00:00")).split(":")[1])))
    else:
        slots[idx] = slot
    data["updated"] = now.strftime("%H:%M")
    data.setdefault("day", WEEKDAY_KO[now.weekday()])
    # 🕳️ 지나간 슬롯이 '대기(wait)'로 남지 않게 한다(2026-11-27)
    #    자동동기화(auto_update_all_tabs)가 멈춰 있으면 09:30·12:00 이 영원히 wait 로 남아
    #    "아직 올 시각"으로 읽힌다. 슬롯 시각+30분이 지난 wait 는 '미집계(miss)'로 돌린다
    #    — 값은 만들지 않고, 상태만 사실대로 적는다.
    for s in slots:
        if s.get("state") != "wait" or not s.get("t"):
            continue
        try:
            hh, mm = [int(x) for x in str(s["t"]).split(":")[:2]]
        except (TypeError, ValueError):
            continue
        if now.hour * 60 + now.minute >= hh * 60 + mm + 30:
            s["state"] = "miss"
            # '자동동기화 대기' 같은 옛 문구는 지난 시각에 남겨 두지 않는다(그 시각 기록이 없다는 사실로 바꾼다)
            s["waitLabel"] = "미집계 — 그 시각 기록 없음(추측값 없음)"
    merge_index_hourly_flow(data, slots, now)

    changed = []
    os.makedirs(os.path.dirname(jp), exist_ok=True)
    with open(jp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    changed.append(jp)
    if mirror:
        with open(mirror, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
        changed.append(mirror)

    if patch_html:
        js = _json_for_script(data)
        block = (FLOW_START_MARK + "\n    <script>window.FLOW_TIMELINE = " + js +
                 ";</script>\n    " + FLOW_END_MARK)
        for hp in htmls:
            if not os.path.exists(hp):
                continue
            with open(hp, encoding="utf-8") as fh:
                src = fh.read()
            i = src.find(FLOW_START_MARK)
            j = src.find(FLOW_END_MARK, i + 1) if i != -1 else -1
            if i == -1 or j == -1:
                log(f"⚠️ {os.path.basename(hp)} — FLOW_TIMELINE 마커 없음(내장 블록 생략)")
                continue
            new = src[:i] + block + src[j + len(FLOW_END_MARK):]
            if new != src:
                with open(hp, "w", encoding="utf-8") as fh:
                    fh.write(new)
                changed.append(hp)
    return changed, data


SOFT_PROBLEMS = ("근거 없는 숫자", "근거 없는 원인 어휘", "분량 부족", "줄 수 부족",
                 "섹션 누락", "섹션 순서", "한줄 요약", "🎯", "⛔", "🌙", "🧭", "🔥",
                 "선물 단위", "폭스 증시노트", "3차 회차", "2·3차 회차")


def only_soft_problems(problems):
    """형식·섹션·국면은 다 맞고 숫자·어휘·분량만 걸린 초안인가 — 살릴 가치가 있는 초안."""
    return bool(problems) and all(p.startswith(SOFT_PROBLEMS) for p in problems)


def salvage_interpret_lines(drafts, allowed, limit=3):
    """숫자·어휘만 걸린 초안에서 '[해석]' 줄만 골라 다시 검수해 살린다.

    본문 전체를 대체 본문으로 내보내야 하더라도, 수급 해석은 오늘 실측을 읽은
    Gemini 문장이 낫다 — '해석 생략'으로 끝내지 않기 위한 안전망(2026-11-30).
    숫자가 허용 집합 밖이거나 마크다운이 섞인 줄은 버리고, 최대 limit 줄만 쓴다.
    """
    out = []
    for d in sorted(drafts, key=lambda x: -x["chars"]):
        if not only_soft_problems(d["problems"]):
            continue
        for ln in d["text"].splitlines():
            s = re.sub(r"^[-•*]\s*", "", ln.strip()).strip()
            if not s.startswith("[해석]"):
                continue
            body = s[len("[해석]"):].strip()
            if not (20 <= len(body) <= 320):
                continue
            if "**" in s or "##" in s:
                continue
            bad = [n for n in numbers_in(body) if not any(abs(n - a) <= 0.011 for a in allowed)]
            if bad:
                continue
            if s not in out and not any(s[:28] == o[:28] for o in out):   # 같은 문장 반복 방지
                out.append(s)
            if len(out) >= limit:
                break
        if len(out) >= limit:
            break
    return out


def repo_root_of(path):
    """파일이 속한 git 저장소 루트(없으면 None)."""
    p = os.path.abspath(path)
    while True:
        if os.path.isdir(os.path.join(p, ".git")):
            return p
        parent = os.path.dirname(p)
        if parent == p:
            return None
        p = parent


def git_commit_push(repo, files, message, push=False, retries=3, reapply=None):
    """그 저장소에 속한 파일만 커밋(원하면 push). 실패해도 발송은 성공이므로 예외를 던지지 않는다.

    2026-11-30 13:00 실행에서 `git push` 가 'fetch first' 로 거부됐다(동시 푸시: 관제탑 직접 커밋)
    고, 있던 재시도 코드는 `origin/HEAD` 를 upstream 으로 썼는데 Actions 체크아웃에는
    origin/HEAD 가 없어 rebase 가 늘 실패했다. → 실제 브랜치명을 읽어 `origin/<br>` 로
    rebase 하고, 최대 3회까지 다시 시도한다.
    reapply: rebase 충돌 시 콜백 — 같은 JSON 을 상대도 고쳤을 때, 상대(원격) 버전을 택한 뒤
    내 회차를 다시 써 넣는다(타임라인은 슬롯 병합이므로 이게 맞다).
    """
    import subprocess

    def run(args, **kw):
        return subprocess.run(args, cwd=repo, capture_output=True, text=True, **kw)

    base = os.path.abspath(repo)
    rel = [os.path.relpath(f, base) for f in files
           if os.path.abspath(f).startswith(base + os.sep)]
    if not rel:
        return False, "이 저장소 파일 없음"
    if not os.path.isdir(os.path.join(base, ".git")):
        return False, "git 저장소가 아님(파일만 갱신)"
    br = (run(["git", "rev-parse", "--abbrev-ref", "HEAD"]).stdout or "main").strip() or "main"
    try:
        add = run(["git", "add", "--"] + rel)
        if add.returncode != 0:
            return False, f"add 실패: {(add.stderr or '')[:160]}"
        staged = run(["git", "diff", "--cached", "--quiet", "--"] + rel)
        if staged.returncode == 0:
            # 새 변경은 없지만 '이미 커밋하고 푸시만 실패한' 상태일 수 있다 — 그때는 푸시를 시도한다
            ahead = run(["git", "rev-list", "--count", f"origin/{br}..HEAD"])
            ahead_n = (ahead.stdout or "0").strip() if ahead.returncode == 0 else "0"
            if not (push and ahead_n not in ("", "0")):
                return True, "변경 없음(이미 반영된 슬롯)"
        else:
            com = run(["git", "-c", "user.name=github-actions[bot]",
                       "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                       "commit", "-m", message, "--"] + rel)
            if com.returncode != 0:
                return False, f"커밋 실패: {(com.stderr or com.stdout or '')[:160]}"
    except Exception as e:  # noqa: BLE001
        return False, f"커밋 예외: {e}"
    if not push:
        return True, "커밋만(푸시 생략)"

    ident = ["-c", "user.name=github-actions[bot]",
             "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com"]
    notes = []
    for attempt in range(1, retries + 1):
        p = run(["git", "push", "origin", f"HEAD:refs/heads/{br}"])
        if p.returncode == 0:
            return True, ("커밋·푸시 완료" if attempt == 1 else f"커밋·푸시 완료({attempt}회차)")
        first = ((p.stderr or p.stdout or "").strip().splitlines() or ["?"])[0][:110]
        notes.append(f"{attempt}회:{first}")
        if attempt >= retries:
            break
        # 원격이 앞서 있으면: 깊이를 늘려 받고 rebase 후 다시 push
        run(["git", "fetch", "--deepen=50", "origin", f"+refs/heads/{br}:refs/remotes/origin/{br}"])
        run(["git", "fetch", "origin", f"+refs/heads/{br}:refs/remotes/origin/{br}"])
        rb = run(["git"] + ident + ["rebase", "--autostash", f"origin/{br}"])
        if rb.returncode != 0:
            conflicted = (run(["git", "diff", "--name-only", "--diff-filter=U"]).stdout or "").split()
            handled = False
            if conflicted and reapply is not None:
                # rebase 중 'ours' = 상대(원격) 브랜치 — 원격 버전을 택고 내 회차를 다시 써 넣는다
                run(["git", "checkout", "--ours", "--"] + conflicted)
                try:
                    reapply()
                    run(["git", "add", "--"] + conflicted)
                    cont = run(["git"] + ident + ["rebase", "--continue"],
                               env={**os.environ, "GIT_EDITOR": "true"})
                    handled = cont.returncode == 0
                    if not handled:
                        notes.append("rebase 계속 실패")
                except Exception as e:  # noqa: BLE001
                    notes.append(f"재적용 오류: {str(e)[:60]}")
            if not handled:
                run(["git", "rebase", "--abort"])
                last = ((rb.stderr or rb.stdout or "").strip().splitlines() or ["?"])[-1][:110]
                notes.append(f"rebase 실패:{last}")
                break
        time.sleep(min(2 * attempt, 6))
    return False, "푸시 실패 — " + " / ".join(notes[:3])


def apply_timeline(facts, slot_t, measured, body, generator, script_dir,
                   write=False, push=False, patch_html=True):
    """발송본을 관제탑 타임라인 슬롯으로 반영한다. write=False 면 슬롯 JSON만 출력(검사용)."""
    root = dashboard_root(script_dir)
    if not root:
        log("⚠️ 관제탑 저장소를 찾지 못해 타임라인 반영을 건너뜁니다(public/data 없음)")
        return None
    jp = flow_paths(root)[0]
    now = kst_now()
    data = load_timeline(jp, now)
    prev = prev_done_slot(data["slots"], slot_t)
    slot = build_timeline_slot(facts, slot_t, measured, body, generator, prev,
                               code_map=name_code_map(root))
    log(f"🗂 타임라인 슬롯 {slot_t} — {slot['leadName']} {slot['leadChg']} · 테마 {len(slot['themes'])}개"
        f" · 출처 '{GEMINI_MARK}'")
    if not write:
        print(json.dumps(slot, ensure_ascii=False, indent=1))
        log("TIMELINE DRY — 파일을 쓰지 않았습니다(--timeline-write 로 반영)")
        return slot

    changed, _data = write_timeline(root, slot_t, slot, now, patch_html=patch_html)
    rel = [os.path.relpath(p, root) if os.path.abspath(p).startswith(os.path.abspath(root) + os.sep)
           else p for p in changed]
    log(f"🗂 타임라인 저장 {rel}")
    msg = (f"chore(타임라인): {now.strftime('%m/%d')} {slot_t} Gemini 장중 브리핑 반영"
           f" ({measured} 발송 · {len(slot['themes'])}테마)")
    # 같은 작업트리에 있는 저장소(sd_live · deploy_repo)별로 각각 커밋
    groups = {}
    for f in changed:
        rr = repo_root_of(f)
        groups.setdefault(rr, []).append(f)
    for rr, files in groups.items():
        if not rr:
            continue
        def _reapply(_root=root):
            """rebase 충돌 시: 원격 버전 위에 이번 회차 슬롯만 다시 병합한다."""
            write_timeline(_root, slot_t, slot, now, patch_html=patch_html)
        ok, note = git_commit_push(rr, files, msg, push=push, reapply=_reapply)
        log(("✓ " if ok else "⚠️ ") + f"타임라인 git({os.path.basename(rr)}): {note}")
        if not ok and push:
            log("   → 워크플로 permissions(contents: write) 또는 원격 상태를 확인해야 합니다")
    return slot


# --------------------------------------------------------------------------- #
# 발송 원장 (중복 방지 + 직전 회차 후보 재점검)
#
#   관제탑 타임라인(flow_timeline_today.json)은 장중 5회차만 담는 표라서
#   12:20·16:05·17:30·19:00·19:30 은 그릴 자리가 없다(슬롯을 늘리면 1·7번 탭 화면이 깨진다).
#   그래서 새 회차는 public/data/gemini_telegram_sent.json 에 발송 기록을 남긴다.
#     · 중복 발송 가드(같은 회차 두 번 발송 방지)
#     · 19:00·19:30 의 '1차 후보 대금·가격 유지 여부' 비교 기준
# --------------------------------------------------------------------------- #
def ledger_path(script_dir):
    root = dashboard_root(script_dir)
    return os.path.join(root, SENT_LEDGER_REL) if root else None


def load_ledger(script_dir):
    """{schema, sent: {날짜: {회차: 기록}}} — 없거나 꺠졌으면 버린다."""
    data = {"schema": 1, "sent": {}}
    p = ledger_path(script_dir)
    if not p or not os.path.exists(p):
        return data
    try:
        with open(p, encoding="utf-8") as fh:
            d = json.load(fh)
    except Exception:  # noqa: BLE001
        return data
    if isinstance(d.get("sent"), dict):
        data["sent"] = d["sent"]
    return data


def ledger_entry(script_dir, date, slot):
    return ((load_ledger(script_dir).get("sent") or {}).get(date) or {}).get(slot)


def ledger_prev_entries(script_dir, date, before_slot, limit=2):
    """오늘 before_slot 이전에 보낸 애프터 회차 — 최근 것부터(1차 후보 비교용)."""
    slots = ((load_ledger(script_dir).get("sent") or {}).get(date) or {})
    cutoff = _hm_minutes(before_slot)
    out = []
    for t, ent in slots.items():
        if not isinstance(ent, dict):
            continue
        if (ent.get("mode") or "") not in AFTER_MODES:
            continue
        if _hm_minutes(t) >= cutoff:
            continue
        out.append({"slot": t, **(ent or {})})
    out.sort(key=lambda x: _hm_minutes(x["slot"]), reverse=True)
    return out[:limit]


def record_sent(script_dir, slot, entry, push=False):
    """발송 기록을 원장에 쓰고 커밋한다(실패해도 발송은 성공이므로 예외를 던지지 않는다)."""
    p = ledger_path(script_dir)
    if not p:
        return False, "관제탑 저장소 없음"
    data = load_ledger(script_dir)
    today = kst_now().strftime("%Y-%m-%d")
    day = data["sent"].setdefault(today, {})
    day[slot] = entry
    # 보관은 최근 14일만 (파일이 무한히 자라지 않게)
    keep = sorted(data["sent"].keys())[-14:]
    data["sent"] = {k: data["sent"][k] for k in keep}
    try:
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    except Exception as e:  # noqa: BLE001
        return False, f"원장 쓰기 실패: {str(e)[:80]}"
    rr = repo_root_of(p)
    if not rr:
        return True, "원장 저장(깃 저장소 없음)"
    msg = f"chore(발송원장): {kst_now().strftime('%m/%d')} {slot} {MODE_LABEL.get(entry.get('mode'), '')} 회차 기록"
    return git_commit_push(rr, [p], msg, push=push)


# --------------------------------------------------------------------------- #
# 실행
# --------------------------------------------------------------------------- #
def market_guard(facts, force=False, mode="intraday", slot=None):
    """휴장·장외에 잘못 보내지 않는다. (skip, reason)

    회차별 운영 시각대가 다르다 — 12:20 점심은 장중, 16:05·17:30·19:00·19:30 은 장 마감 뒤다.
    예약이 시각보다 몇 분 일찍 깨어나는 경우(수동 실행·시계 오차)에는 그 회차를 보내지 않는다
    — 18:55 에 19:00 회차를 먼저 보내는 식의 조기 발송을 막는다.
    """
    now = kst_now()
    if force:
        return False, "force"
    if now.weekday() >= 5:
        return True, "주말"
    minutes = now.hour * 60 + now.minute
    lo, hi = MODE_WINDOW.get(mode, MODE_WINDOW["intraday"])
    if minutes < lo or minutes > hi:
        return True, (f"장외 시간({now.strftime('%H:%M')}) — {MODE_LABEL.get(mode, mode)}"
                      f" 운영창 {lo // 60:02d}:{lo % 60:02d}~{hi // 60:02d}:{hi % 60:02d} 밖")
    if mode in SLOT_MODES.values() and slot:
        planned = [k for k, v in SLOT_MODES.items() if v == mode]
        if planned:
            first = min(_hm_minutes(k) for k in planned)
            if minutes < first - 3:
                return True, f"회차 시각 이전({now.strftime('%H:%M')}) — {mode} 정시 전에는 보내지 않는다"
    biz = (facts.get("flows") or {}).get("basis_date")
    today = now.strftime("%Y%m%d")
    ms = facts.get("market_status")
    if mode == PREOPEN_MODE and str(ms or "").upper() == "CLOSE":
        # 정상 거래일 08:50 은 PREOPEN 이다. CLOSE 면 휴장일이거나 예약이 장 마감 뒤로 밀린 것이다.
        return True, f"휴장·장외 추정(장전인데 시장 상태 {ms})"
    if biz and biz != today and ms == "CLOSE":
        return True, f"휴장 추정(수급 기준일 {biz})"
    if mode in AFTER_MODES or mode == "close":
        # 장 마감 뒤 회차 — 등락률 0·거래대금 없음이면 오늘 장이 없었던 날(휴장)이다
        k = (facts.get("indices") or [{}])[0]
        if k.get("stale") and not k.get("value_eok"):
            return True, "휴장 추정(지수·거래대금 집계 없음)"
    return False, "장중"


# --------------------------------------------------------------------------- #
# 🎬 낮 쇼츠 대본·인포그래픽 자동 생성 — 12:20 점심 · 16:05 정규마감 (2026-12-02)
#
#   텔레그램 본문을 만든 뒤 Gemini 를 한 번 더 불러 45~60초 쇼츠 대본(5~7컷)과
#   인포그래픽 모델(컷 1:1)을 JSON 으로 받는다. scripts/validate_shorts_bundle.py 의
#   규칙(컷 수 일치·나레이션 숫자 금지·시각 표기·겹받침 오독·role 필수 필드)을 그대로 통과해야
#   content_auto_latest.json 의 slots.lunch / slots.close 에 들어간다.
#     · --dry-run : 생성·검증만 (파일·git 손대지 않음)
#     · 운영 실행 : 파일을 쓰고 sd_live(체크아웃) 커밋·푸시, deploy_repo 사본이 있으면 함께 갱신
# --------------------------------------------------------------------------- #
SHORTS_SYSTEM = """너는 한국 주식 채널 '폭스시그널'의 세로형 쇼츠(45~60초) 대본·인포그래픽 작성자다.
같은 회차의 FACTS(실측)와 텔레그램 본문만 재료로 쓴다. 새 숫자·종목·테마를 만들지 않는다.

[대본 규칙]
1. 컷은 5~7개. 컷 머리줄은 `[시작초~끝초초 · 훅 · 컷 제목]` 형식 — 예: `[0~9초 · 훅 · 오전 세 시간 채점]`.
   시간은 0부터 이어 붙이고 마지막 끝초는 45~60 사이로 한다. 머리줄의 '훅 · 컷 제목'은 40자 이내, 마침표 없이.
2. 컷마다 `자막:` 정확히 한 줄(화면에 띄우는 실측 수치, 60자 이내)과 `나레이션:` 한 줄(45~60자, 두 문장)을 쓴다.
3. 나레이션은 숫자를 읽지 않는다 — 억·조·%·퍼센트·포인트·계약·원·소수점 금지('1초 체커'만 예외).
   숫자를 한글 단어로 읽는 것도 금지다('오천삼백사십칠' 금지 — '갭 절반 가격'처럼 말한다).
   나레이션은 의미·이유·다음에 볼 것만 말하고, 숫자는 자막이 보여 준다.
4. 순우리말 분(마흔·넉·스무)·24시간제(14시)·콜론 시각(15:30) 금지. 시간은 '오후 세 시 반'처럼 쓴다.
5. '얇은·얇게' 같은 겹받침 단어 금지(성우가 '야른'으로 오독) — '적은·낮은'으로. '만쥬' 금지.
6. 매수 추천·목표가·수익 보장 표현 금지. 조건부 대응만 쓴다.
   FACTS·본문에 없는 원인·심리 어휘(기대감·수혜·순환매·차익실현·패닉 등)를 만들지 않는다.
7. 첫 컷은 오늘의 결론(훅), 마지막 컷은 확인 조건·행동 원칙으로 닫는다.
8. 자막·모델에 쓰는 숫자는 FACTS·본문에 적힌 표기를 그대로 옮긴다(반올림·새 합계 금지).
9. [스토리 연결 규칙 — 끊김 금지] 처음부터 칸마다 단문을 따로 쓰지 말고, 먼저 "이유(왜 움직였는지) → 돈의 이동 → 과열·위험(투자경고 등) → 대안·눌림자리"가 하나로 이어지는 짧은 구어체 이야기로 뼈대를 짠 뒤 5~7컷으로 나눈다. 각 컷의 나레이션 끝마디는 다음 컷의 질문·이유를 자연스럽게 물고 들어가도록 연결한다("그런데 문제는…", "그래서 대신…"). FACTS에 없는 감정 추측은 넣지 않되, 확인된 원인·수급·경고·대안의 인과 흐름은 반드시 이어지게 쓴다.

[인포그래픽 모델 규칙]
9. infographicModel.cuts 는 대본 컷과 1:1(같은 개수·같은 순서). 각 컷은 반드시 아래 'cut 예시'와 같은 모양이다.
   대본의 컷 블록 수와 cuts 개수는 **정확히 같아야 한다** — 6컷 대본이면 cuts 도 6개다.
   role 은 summary / supply / themes / rotation / action / signals / conclusion 중 하나.
   cuts 에는 **반드시 rotation 컷을 하나 넣는다**(점심·마감 공통, 대본에도 같은 자리에 '빠지는 쪽 → 받는 쪽' 컷).
10. kpi 는 **문자열 배열이 아니라 객체 배열**이다 — [{"disp": "+8,936억", "label": "외국인 현물", "v": 1}, {...}]).
    disp = 화면에 띄울 표기(단위 포함), label = 무엇인지, v = 숫자(양수면 1, 음수면 -1, 비율·지수면 그 값).
    kpi 는 컷마다 2개(rotation 은 [0]=약세·음수, [1]=강세·양수 고정).
11. role 별 필수 필드(없으면 스튜디오에서 빈 카드가 된다):
    · summary: kpi 2개 + rows[{"k","v","n"}] — k=항목명, v=값, n=보조설명
    · supply: kpi 2개 + tug{"buyLabel","buy","sellLabel","sell","buyShare"} + rows[{"who","eok","label"}]
      (eok 는 숫자·억, label 은 "+8,936억" 같은 문자열)
    · themes: kpi 2개 + themes[{"name","eok","amt","pct","count","why"}] (eok 숫자, amt "3,347억" 문자열, pct 숫자)
    · rotation: title 은 반드시 `빠지는 쪽 → 받는 쪽`, summary 한 줄,
      out[{"tag","stocks":[{"name","pct"}],"reason"}] 와 in[...] (같은 모양)
      · kpi[0] 은 반드시 빠지는 쪽 '하락 종목'의 등락률(음수), kpi[1] 은 받는 쪽 '상승 종목'의 등락률(양수).
        지수·지수 구간(예: 5,300 · 5,461)을 rotation kpi 에 넣지 않는다 — 종목 등락률만.
    · action: dont["..."] + do["..."] (각 2~3개)
    · signals: signals[{"no","label","cond","meaning"}] (2개)
    · conclusion: lines["...", ...] (2~4개)
12. 300억 미달 종목은 '동반'으로만 쓰고 대장으로 쓰지 않는다. 상한가는 FACTS에 '상한가' 표시가 있는 종목만.

[cut 예시 — 모양을 그대로 따를 것. 값은 FACTS에서 가져온다]
{"role":"summary","title":"오전장 채점 — 갭 절반은 반납, 전일 종가 위는 사수","note":"12:20 실측",
 "kpi":[{"disp":"+0.62%","label":"코스피 (5,317.59)","v":0.62},{"disp":"+0.12%","label":"코스닥 (732.62)","v":0.12}],
 "rows":[{"k":"코스피","v":"5,317.59","n":"+0.62% · 고 5,461.10 · 저 5,307.91","pct":0.62}],
 "foot":"09:00 5,394.50 → 10:00 5,461.10 → 12:00 5,329.86"}

{"role":"supply","title":"외인은 현물 매수·선물 소폭 매도 — 지수를 누른 쪽은 기관","note":"코스피 장중",
 "kpi":[{"disp":"+8,936억","label":"외국인 현물","v":1},{"disp":"-9,030억","label":"기관 현물","v":-1}],
 "tug":{"buyLabel":"(외국인)","buy":"+8,936억","sellLabel":"(기관)","sell":"-9,030억","buyShare":50},
 "rows":[{"who":"외국인","eok":8936,"label":"+8,936억"},{"who":"기관","eok":-9030,"label":"-9,030억"}],
 "foot":"외인 선물 -1,051억 — 현물 매수의 25% 수준"}

{"role":"themes","title":"오전에 돈이 몰린 곳 — 전력설비·전선","note":"막대 = 테마 합산 대금",
 "kpi":[{"disp":"3,347억","label":"전력설비 대금","v":1},{"disp":"5,577억","label":"전선 대금","v":1}],
 "themes":[{"name":"전력설비","eok":3347,"amt":"3,347억","pct":7.27,"count":"34종 27↑ / 5↓","why":"대원전선 상한가"}]}

{"role":"rotation","title":"빠지는 쪽 → 받는 쪽","note":"업종 그룹 · 대금 300억↑",
 "kpi":[{"disp":"-10.03%","label":"엘앤에프","v":-1},{"disp":"+29.85%","label":"KBI메탈","v":1}],
 "summary":"2차전지·로봇에서 빠져 → 전력설비·전선으로",
 "out":[{"tag":"2차전지","stocks":[{"name":"엘앤에프","pct":-10.03}],"reason":"공시 뒤 낙폭 확대"}],
 "in":[{"tag":"전력설비","stocks":[{"name":"대원전선","pct":28.3}],"reason":"업종 대금 1위"}]}

{"role":"action","title":"오후 장 행동 원칙","note":"12:20",
 "kpi":[{"disp":"-9,030억","label":"기관 현물","v":-1}],
 "dont":["대금 미달 상한가 추격"], "do":["5,347 회복 확인 뒤 분할"]}

{"role":"signals","title":"전환 신호 ①·②","note":"오후 확인",
 "kpi":[{"disp":"5,347","label":"갭 50%","v":1}],
 "signals":[{"no":"①","label":"가격","cond":"5,347 회복","meaning":"갭 절반 되찾기"},
            {"no":"②","label":"수급","cond":"기관 매도 축소","meaning":"지수 하방 완화"}]}

{"role":"conclusion","title":"오늘의 결론","note":"",
 "kpi":[{"disp":"+0.62%","label":"코스피","v":0.62}],
 "lines":["외인 현물 매수는 유지","기관 매도가 줄어야 반등"]}

[출력 — JSON 하나만. 다른 말·마크다운·코드블록 금지]
{
 "title": "40자 안팎 쇼츠 제목",
 "subtitleIdeas": ["...", "...", "..."],
 "anchor": "3~8자",
 "hashtags": ["#코스피", "#..."],
 "pinnedComment": "여러 줄 고정댓글",
 "durationSec": 55,
 "script": "아래 모양 그대로의 여러 줄 문자열",
 "infographicModel": {"schema": "studio-infographic-model/v1", "date": "YYYY-MM-DD",
   "slot": "lunch 또는 close", "asOf": "HH:MM", "source": "...", "cuts": [ ... ]}
}

[script 필드에 들어갈 모양 — 줄바꿈 그대로]
[제목] ...

[보조 제목안] ① ... ② ... ③ ...

[상단 앵커(0.5초 무음 고정)] ...

[포맷] ...

[해시태그] #코스피 #...

[pinnedComment]
...

[0~9초 · 훅 · 컷 제목]
  자막: ...
  나레이션: ...

[9~18초 · 두 번째 컷]
  자막: ...
  나레이션: ...

[18~27초 · 세 번째 컷]
  자막: ...
  나레이션: ...

[27~37초 · 네 번째 컷]
  자막: ...
  나레이션: ...

[37~46초 · 다섯 번째 컷]
  자막: ...
  나레이션: ...

[46~55초 · 여섯 번째 컷]
  자막: ...
  나레이션: ...
"""


def shorts_user_prompt(mode, ftext, body):
    stage = ("점심(12:20) — 오전장(09:00~12:00) 결산 + 오후 체크포인트" if mode == "lunch"
             else "정규마감(16:05) — 15:30 확정 마감 + 애프터마켓 관전 포인트")
    return (f"[회차] {stage}\n[슬롯 키] {mode}\n\n"
            f"[FACTS — 실측]\n{ftext}\n\n"
            f"[텔레그램 본문 — 같은 회차에 이미 발송한 글]\n{body}\n\n"
            "위 두 재료만으로 45~60초 세로 쇼츠 대본(5~7컷)과 인포그래픽 모델을 JSON 하나로 작성하라. "
            "script 필드에는 [제목]·[보조 제목안]·[상단 앵커]·[포맷]·[해시태그]·[pinnedComment]와 "
            "컷 블록(머리줄 + 자막: + 나레이션:)을 모두 넣는다. infographicModel.slot 은 위 슬롯 키와 같게 한다.")


def parse_json_object(text):
    """Gemini 응답 → dict. 코드펜스가 묻어 나와도 첫 '{'~마지막 '}' 만 쓴다."""
    s = str(text or "").strip()
    s = re.sub(r"^```[a-zA-Z]*\s*", "", s)
    s = re.sub(r"\s*```$", "", s)
    i, j = s.find("{"), s.rfind("}")
    if i < 0 or j <= i:
        raise ValueError("JSON 객체를 찾지 못했습니다")
    body = s[i:j + 1]
    try:
        return json.loads(body)
    except Exception:  # noqa: BLE001 — 흔한 흠(마지막 쉼표)만 한 번 더
        return json.loads(re.sub(r',\s*([}\]"])', r'\1', body))


def load_shorts_validator(script_dir):
    """쇼츠 검증기 로드 — 워크스페이스 원본 scripts/ → 이 저장소 사본 순서."""
    import importlib.util
    import sys as _sys
    cands = [
        os.environ.get("SHORTS_VALIDATOR"),
        os.path.abspath(os.path.join(script_dir, "..", "..", "scripts", "validate_shorts_bundle.py")),
        os.path.abspath(os.path.join(script_dir, "validate_shorts_bundle.py")),
        os.path.abspath(os.path.join(script_dir, "..", "..", "..", "scripts",
                                     "validate_shorts_bundle.py")),
    ]
    for p in cands:
        if not p or not os.path.exists(p):
            continue
        try:
            spec = importlib.util.spec_from_file_location("validate_shorts_bundle", p)
            if spec is None or spec.loader is None:
                continue
            mod = importlib.util.module_from_spec(spec)
            # dataclass 가 sys.modules[cls.__module__] 를 찾는다 — 등록해 두어야 한다
            _sys.modules["validate_shorts_bundle"] = mod
            spec.loader.exec_module(mod)
            return mod, p
        except Exception as e:  # noqa: BLE001
            _sys.modules.pop("validate_shorts_bundle", None)
            log(f"⚠️ 쇼츠 검증기 로드 실패({p}): {str(e)[:80]}")
    return None, None


def _num_allowed(v, allowed):
    for c in (round(v, 4), float(round(v)), float(math.floor(v)), float(math.ceil(v)),
              round(v, 1), round(v, 2)):
        if c in allowed:
            return True
    return False


# 쇼츠 나레이션용 — '기관 매도'는 사실(주체+행동)이라 빼고, 추정·심리 어휘만 막는다
SHORTS_RISK_WORDS = [w for w in RISK_WORDS if w != "기관 매도"]


def normalize_shorts_bundle(bundle):
    """supply 컷의 buyShare(막대 비율)를 두 수급값에서 다시 계산한다.

    모델이 임의의 비율(예: 52)을 적어 '근거 없는 숫자'로 탈락하는 일을 없앤다 —
    그림의 막대 길이는 두 값의 비율이라 화면에 숫자로 적히지 않는다.
    """
    if not isinstance(bundle, dict):
        return bundle
    for c in (bundle.get("infographicModel") or {}).get("cuts") or []:
        if not isinstance(c, dict) or c.get("role") != "supply":
            continue
        tug = c.get("tug")
        rows = [r for r in (c.get("rows") or []) if isinstance(r, dict)]
        if not isinstance(tug, dict) or len(rows) < 2:
            continue
        a, b = rows[0].get("eok"), rows[1].get("eok")
        if isinstance(a, (int, float)) and isinstance(b, (int, float)) and (abs(a) + abs(b)) > 0:
            tug["buyShare"] = max(8, min(92, round(abs(a) / (abs(a) + abs(b)) * 100)))
    return bundle


def _shorts_shape_problems(model):
    """인포그래픽 모델의 '모양' 검사 — 스튜디오가 실제로 읽는 타입인지(빈 카드·검증기 오류 방지)."""
    out = []
    cuts = model.get("cuts") if isinstance(model, dict) else None
    if not isinstance(cuts, list):
        return ["infographicModel.cuts 가 배열이 아닙니다"]
    for i, c in enumerate(cuts, 1):
        if not isinstance(c, dict):
            out.append(f"{i}번 컷이 객체가 아닙니다")
            continue
        kpi = c.get("kpi")
        if not isinstance(kpi, list) or not kpi or not all(isinstance(k, dict) for k in kpi):
            out.append(f"{i}번 컷 kpi 는 {{disp,label,v}} 객체 배열이어야 합니다(문자열 배열 금지)")
        else:
            for j, k in enumerate(kpi, 1):
                if not str(k.get("disp") or "").strip():
                    out.append(f"{i}번 컷 kpi[{j}] disp(화면 표기)가 비었습니다")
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
                    out.append(f"{i}번 컷 themes.amt 는 '3,347억' 같은 문자열이어야 합니다")
        if role == "supply":
            for r in c.get("rows") or []:
                if isinstance(r, dict) and not isinstance(r.get("eok"), (int, float)):
                    out.append(f"{i}번 컷 supply.rows.eok 는 숫자(억)여야 합니다")
        if role == "rotation":
            for side in ("out", "in"):
                if not isinstance(c.get(side), list) or not c.get(side):
                    out.append(f"{i}번 컷 rotation.{side} 가 비었습니다")
    seen, uniq = set(), []
    for p in out:
        if p not in seen:
            seen.add(p)
            uniq.append(p)
    return uniq[:6]


def shorts_problems(bundle, mode, ftext, body, validator):
    """쇼츠 번들 검증 — 검증기 규칙 + 이 회차의 추가 규칙(컷 5~7·rotation·금지어·숫자)."""
    problems = []
    if not isinstance(bundle, dict):
        return ["JSON 객체가 아닙니다"]
    script = str(bundle.get("script") or "")
    model = bundle.get("infographicModel") or {}
    title = str(bundle.get("title") or "")
    if not title.strip():
        problems.append("title 이 비었습니다")
    if not script.strip():
        problems.append("script 가 비었습니다")
    shape = _shorts_shape_problems(model)
    problems.extend(shape)
    if validator is None:
        problems.append("쇼츠 검증기(validate_shorts_bundle.py)를 찾지 못했습니다")
    elif not shape:
        try:
            res = validator.validate(title, mode, script, model)
            problems.extend(res.errors)
        except Exception as e:  # noqa: BLE001
            problems.append(f"검증기 실행 실패: {str(e)[:80]}")
    cuts = [c for c in (model.get("cuts") or []) if isinstance(c, dict)]
    if not 5 <= len(cuts) <= 7:
        problems.append(f"컷 수 {len(cuts)}개 — 5~7컷이어야 합니다(대본·모델 1:1)")
    roles = [str(c.get("role") or "") for c in cuts]
    if "rotation" not in roles:
        problems.append("rotation(머니무브) 컷이 없습니다 — 제목 '빠지는 쪽 → 받는 쪽', kpi [약세, 강세] 필요")
    if "만쥬" in json.dumps(bundle, ensure_ascii=False):
        problems.append("금지어 '만쥬'")
    # 숫자 — FACTS·본문에 실린 값만. 컷 머리줄의 시간초는 대상이 아니다(자막·모델만 본다)
    allowed = allowed_numbers(ftext, body)
    sub_text = "\n".join(ln.split(":", 1)[1] for ln in script.splitlines()
                         if ln.strip().startswith("자막:"))
    # 나레이션은 숫자를 한글 단어로 읽지도 않는다('오천삼백사십칠') — 검증기는 아라비아 숫자만 잡는다
    for ln in script.splitlines():
        if not ln.strip().startswith("나레이션:"):
            continue
        nar = ln.split(":", 1)[1]
        for m_kr in re.finditer(r"[일이삼사오육칠팔구십백천]{3,}", nar):
            if any(ch in m_kr.group(0) for ch in "십백천"):
                problems.append(f"나레이션 숫자 낭독 '{m_kr.group(0)}' — 숫자를 한글로 읽지 말고 의미만 말하세요")
                break
        src_text = ftext + "\n" + body
        for w in SHORTS_RISK_WORDS:
            if w in nar and w not in src_text:
                problems.append(f"나레이션에 FACTS에 없는 원인 어휘 '{w}' — 사실만 말하세요")
                break
    scan = "\n".join([title, sub_text,
                      re.sub(r'"buyShare"\s*:\s*\d+', '"buyShare": 0',
                             json.dumps(model, ensure_ascii=False))])
    bad = [v for v in numbers_in(scan) if not _num_allowed(v, allowed)]
    if bad:
        uniq = list(dict.fromkeys(f"{x:g}" for x in bad))[:12]
        problems.append("근거 없는 숫자: " + ", ".join(uniq))
    seen, uniq_p = set(), []
    for p in problems:
        if p and p not in seen:
            seen.add(p)
            uniq_p.append(p)
    return uniq_p


def build_shorts_payload(mode, bundle):
    """검증 통과한 번들 → content_auto_latest.json 의 shorts 항목 + 슬롯 라벨."""
    now = kst_now()
    title = str(bundle.get("title") or "").strip()
    model = bundle.get("infographicModel") or {}
    cuts = model.get("cuts") or []
    short = re.sub(r"\s+", " ", title.replace("—", "·")).strip().rstrip(".,")
    icon, word = ("🍱", "점심") if mode == "lunch" else ("🔔", "정규 마감")
    slot_label = f"{icon} {now.month}/{now.day}({WEEKDAY_KO[now.weekday()]}) {word} — {short[:46]}"
    dur = bundle.get("durationSec")
    if not isinstance(dur, (int, float)):
        ends = [int(m.group(1)) for m in re.finditer(r"~\s*(\d+)\s*초", str(bundle.get("script") or ""))]
        dur = max(ends) if ends else 55
    formula = {
        "lunch": ("2", "📊 수치·쏠림형 + 💸 머니무브형 (점심 — 오전장 채점 · 수급 방향 · "
                  "300억↑ 주도 테마 · 빠지는 쪽/받는 쪽)"),
        "close": ("3", "📊 수치·쏠림형 (정규마감 — 15:30 확정 · 외인·기관 수급 · 상한가·주도 테마 · "
                  "애프터 관전 포인트)"),
    }.get(mode, ("2", "📊 수치·쏠림형"))
    tags = [str(x).strip() for x in (bundle.get("hashtags") or [])]
    tags = [x for x in tags if x.startswith("#")][:12]
    payload = {
        "slot": mode,
        "title": title,
        "formulaKey": formula[0],
        "formulaLabel": formula[1] + " · 🤖 Gemini 자동",
        "script": str(bundle.get("script") or "").strip(),
        "hashtags": tags,
        "pinnedComment": str(bundle.get("pinnedComment") or "").strip(),
        "warnings": [
            "🤖 Gemini 자동 생성 — 숫자는 FACTS·같은 회차 텔레그램 본문의 실측값만 사용했습니다.",
            "검증기(validate_shorts_bundle.py) 통과 — 컷 수 1:1 · 나레이션 숫자 낭독 없음 · role 필수 필드 충족.",
            "고정댓글·해시태그는 자동 생성본입니다 — 발행 전 한 번 훑어보세요.",
        ],
        "durationSec": int(dur),
        "infographicModel": model,
    }
    return payload, slot_label


def apply_shorts_bundle(mode, payload, slot_label, script_dir, write=False, push=False):
    """쇼츠를 content_auto_latest.json slots[mode] 에 반영(sd_live + deploy_repo 사본)."""
    root = dashboard_root(script_dir)
    if not root:
        return {"ok": False, "reason": "관제탑 저장소(public/data)를 찾지 못했습니다"}
    path = os.path.join(root, CONTENT_AUTO_REL)
    data = {}
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "reason": f"content_auto_latest.json 읽기 실패: {str(e)[:80]}"}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("schema", "studio-content-auto/v2")
    data.setdefault("slotOrder", ["pre", "lunch", "close", "after"])
    slots = data.get("slots")
    if not isinstance(slots, dict):
        slots = {}
        data["slots"] = slots
    now = kst_now()
    iso = now.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    day = now.strftime("%Y-%m-%d")
    node = slots.get(mode) if isinstance(slots.get(mode), dict) else {}
    cuts = (payload.get("infographicModel") or {}).get("cuts") or []
    node.update({
        "slot": mode,
        "slotLabel": slot_label,
        "updatedAt": iso,
        "date": day,
        "source": "🤖 Gemini 자동 생성 · FACTS 실측 + 같은 회차 텔레그램 본문",
        "note": (f"{MODE_LABEL.get(mode, mode)} 쇼츠 — Gemini 자동 생성 {len(cuts)}컷"
                 " + 인포그래픽 모델(1:1). 검증기(validate_shorts_bundle) 통과."),
    })
    node["shorts"] = payload
    slots[mode] = node
    data["updatedAt"] = iso
    data["date"] = day
    data["dateLabel"] = f"{now.month}/{now.day}({WEEKDAY_KO[now.weekday()]})"
    data["latestSlot"] = mode
    data["latestLabel"] = slot_label
    data["note"] = node["note"]
    rel = os.path.relpath(path, root)
    if not write:
        return {"ok": True, "written": False, "path": rel, "slotLabel": slot_label}
    try:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.replace(tmp, path)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "reason": f"content_auto_latest.json 쓰기 실패: {str(e)[:80]}"}
    written = [path]
    parent = os.path.dirname(os.path.abspath(root).rstrip(os.sep))
    mirror = os.path.join(parent, "deploy_repo", "data", "content_auto_latest.json")
    if os.path.isdir(os.path.dirname(mirror)):
        try:
            with open(mirror, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False, indent=1)
                fh.write("\n")
            written.append(mirror)
        except Exception as e:  # noqa: BLE001
            log(f"⚠️ deploy_repo 사본 갱신 실패 — {str(e)[:80]}")
    msg = f"chore(쇼츠): {now.strftime('%m/%d')} {MODE_LABEL.get(mode, mode)} Gemini 쇼츠 대본 {len(cuts)}컷 반영"
    groups, notes = {}, []
    for f in written:
        rr = repo_root_of(f)
        # 푸시하는 실행(Actions·--push-timeline)만 커밋한다 — 로컬 검사 실행이
        # 저장소마다 빈 커밋을 남기지 않게(파일만 쓰고 둔다).
        if rr and push:
            groups.setdefault(rr, []).append(f)
    for rr, files in groups.items():
        ok, note = git_commit_push(rr, files, msg, push=push)
        log(("✓ " if ok else "⚠️ ") + f"쇼츠 git({os.path.basename(rr)}): {note}")
        notes.append(note)
        if not ok and push:
            log("   → 워크플로 permissions(contents: write) 또는 원격 상태를 확인해야 합니다")
    return {"ok": True, "written": True, "path": rel,
            "files": [os.path.relpath(f, root) if os.path.abspath(f).startswith(
                os.path.abspath(root) + os.sep) else f for f in written],
            "git": notes, "pushed": bool(notes) and all("푸시 완료" in n for n in notes),
            "slotLabel": slot_label}


def private_chat_ids():
    """개인 텔레그램 chat_id 후보 — personal_alerts.py 와 같은 값(PA_CHAT_ID 우선).

    채널(@fox_signal_stock)과 헷갈리지 않게 숫자 chat_id 만 받는다 — 개인 알림이
    공개 채널로 새어 나가는 사고를 막는다.
    """
    out = []
    for key in PRIVATE_CHAT_ENVS:
        v = (os.environ.get(key) or "").strip()
        if v and re.match(r"^-?\d+$", v) and v not in out:
            out.append(v)
    return out


def shorts_alert_text(mode, now=None):
    """쇼츠 대본 도착 알림 한 줄 — 예) 🎬 [12/4 점심] 쇼츠 대본 도착! 바로 만들기: <링크>"""
    now = now or kst_now()
    word = "점심" if mode == "lunch" else "정규 마감"
    return (f"🎬 [{now.month}/{now.day} {word}] 쇼츠 대본 도착!"
            f" 바로 만들기: {SHORTS_STUDIO_URL}")


def notify_shorts_arrival(mode, token, dry_run=False):
    """쇼츠 대본이 저장·푸시된 뒤 개인 텔레그램으로 도착 알림을 보낸다.

    실패해도 예외를 던지지 않는다(본문 발송·대본 반영은 이미 끝났다).
    """
    text = shorts_alert_text(mode)
    chats = private_chat_ids()
    if dry_run:
        log(f"DRY-RUN — 쇼츠 도착 알림 생략 · {text}")
        return {"ok": True, "sent": False, "reason": "dry-run", "text": text}
    if not token:
        log("⚠️ 쇼츠 도착 알림 생략 — TELEGRAM_BOT_TOKEN 없음")
        return {"ok": False, "sent": False, "reason": "missing bot token", "text": text}
    if not chats:
        log("⚠️ 쇼츠 도착 알림 생략 — 개인 텔레그램 chat_id 없음"
            "(TELEGRAM_PRIVATE_CHAT_ID 시크릿 또는 chat_id 입력 필요)")
        return {"ok": False, "sent": False, "reason": "missing private chat id", "text": text}
    try:
        mid = send_telegram(token, chats[0], text)
        log(f"✓ 쇼츠 도착 알림 → 개인 텔레그램({chats[0]}) message_id={mid}")
        return {"ok": True, "sent": True, "chat": chats[0], "message_id": mid, "text": text}
    except Exception as e:  # noqa: BLE001
        log(f"⚠️ 쇼츠 도착 알림 실패 — {str(e)[:120]}")
        return {"ok": False, "sent": False, "reason": str(e)[:160], "text": text}


def run_shorts_auto(script_dir, api_key, mode, ftext, body, models, dry_run, push=False,
                    out_path=None, timeout=70):
    """쇼츠 대본 생성 → 검증 → 반영(운영 실행). 실패해도 예외를 던지지 않는다."""
    validator, vpath = load_shorts_validator(script_dir)
    if validator is None:
        return {"ok": False, "reason": "쇼츠 검증기를 찾지 못했습니다(scripts/validate_shorts_bundle.py)"}
    log(f"🎬 쇼츠 대본 생성 — {MODE_LABEL.get(mode, mode)} · 검증기 {os.path.basename(vpath)}")
    user = shorts_user_prompt(mode, ftext, body)
    attempts, bundle, problems, last_text = [], None, [], ""
    started = time.time()
    for model_name in (models or DEFAULT_MODELS)[:2]:
        for attempt in (1, 2):
            if time.time() - started > 150:
                attempts.append({"model": model_name, "error": "시간 예산(150초) 초과"})
                break
            prompt = user
            if attempt == 2 and last_text and problems:
                prompt = (user + "\n\n[직전 출력]\n" + last_text[:14000]
                          + "\n\n[검증 위반 — 이 항목만 고쳐 JSON 전체를 다시 출력하라]\n"
                          + "\n".join(f"- {p}" for p in problems))
            try:
                t0 = time.time()
                text, _usage = call_gemini(api_key, model_name, SHORTS_SYSTEM, prompt,
                                           timeout=timeout, max_tokens=8192, temperature=0.4,
                                           thinking_budget=0, json_mode=True)
            except Exception as e:  # noqa: BLE001
                attempts.append({"model": model_name, "attempt": attempt, "error": str(e)[:140]})
                log(f"… 쇼츠 Gemini({model_name}) 실패 {attempt}차: {str(e)[:90]}")
                # 시간 초과만 같은 모델로 한 번 더(HTTP 429·503 은 다음 모델로 넘긴다)
                if attempt == 1 and "timed out" in str(e).lower():
                    continue
                # 429·503 은 숨을 고르고 다음 모델로 — 직전 본문 생성이 같은 한도를 썼을 수 있다
                if isinstance(e, urllib.error.HTTPError) and e.code in RETRYABLE:
                    time.sleep(5)
                break
            last_text = text
            try:
                cand = parse_json_object(text)
            except Exception as e:  # noqa: BLE001
                problems = [f"JSON 파싱 실패: {str(e)[:90]}"]
                attempts.append({"model": model_name, "attempt": attempt, "problems": problems})
                continue
            cand = normalize_shorts_bundle(cand)
            problems = shorts_problems(cand, mode, ftext, body, validator)
            attempts.append({"model": model_name, "attempt": attempt, "problems": problems,
                             "sec": round(time.time() - t0, 1), "chars": len(text)})
            if not problems:
                bundle = cand
                break
            log(f"… 쇼츠 검증 실패({model_name} {attempt}차): {problems[:3]}")
        if bundle:
            break
    if not bundle:
        log(f"⚠️ 쇼츠 대본 검증 통과 실패 — {problems[:3]}")
        if out_path:
            try:
                os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
                with open(out_path, "w", encoding="utf-8") as fh:
                    json.dump({"ok": False, "problems": problems, "attempts": attempts,
                               "raw": last_text}, fh, ensure_ascii=False, indent=1)
            except Exception:  # noqa: BLE001
                pass
        return {"ok": False, "reason": "검증 통과 실패", "problems": problems, "attempts": attempts}

    payload, slot_label = build_shorts_payload(mode, bundle)
    if out_path:
        try:
            os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
            with open(out_path, "w", encoding="utf-8") as fh:
                json.dump({"slotLabel": slot_label, "payload": payload, "raw": bundle}, fh,
                          ensure_ascii=False, indent=1)
            log(f"🎬 쇼츠 JSON 저장 {out_path}")
        except Exception as e:  # noqa: BLE001
            log(f"⚠️ 쇼츠 JSON 저장 실패 — {str(e)[:80]}")
    cuts_n = len((payload.get("infographicModel") or {}).get("cuts") or [])
    log(f"✓ 쇼츠 검증 통과 — {cuts_n}컷 · 「{payload.get('title')}」")
    res = apply_shorts_bundle(mode, payload, slot_label, script_dir,
                              write=not dry_run, push=push)
    res.update({"problems": [], "attempts": attempts, "cuts": cuts_n,
                "title": payload.get("title"), "slotLabel": slot_label})
    return res


def main(argv=None):
    ap = argparse.ArgumentParser(description="폭스시그널 정시 브리핑 (Gemini → 텔레그램: 장전 시초가·장중·점심·종가베팅·정규마감·애프터)")
    ap.add_argument("--dry-run", action="store_true", help="발송하지 않고 본문만 출력")
    ap.add_argument("--print-facts", action="store_true", help="수집한 FACTS만 출력")
    ap.add_argument("--slot", default=None, help="헤더 시각 표기 (기본: 현재 KST HH:MM)")
    ap.add_argument("--force", action="store_true", help="휴장/장외 가드 무시(테스트용)")
    ap.add_argument("--model", default=None, help="Gemini 모델 고정 (기본: 폴백 체인)")
    ap.add_argument("--models", default=None, help="콤마로 구분한 폴백 체인")
    ap.add_argument("--out", default=None, help="결과 JSON 저장 경로 (본문·facts·검증)")
    ap.add_argument("--out-text", default=None, help="발송 본문 텍스트 저장 경로")
    ap.add_argument("--env-file", action="append", default=[], help="환경변수 파일(.env 형식)")
    ap.add_argument("--fixture", default=None, help="오프라인 테스트용 JSON 폴더")
    ap.add_argument("--no-ai", action="store_true", help="Gemini 호출 없이 대체 본문만 생성")
    ap.add_argument("--no-deep", action="store_true",
                    help="심화 분석(뉴스·공시·연속 수급·테마 연속성·오답 노트·미장) 생략")
    ap.add_argument("--deep-budget", type=float, default=25.0,
                    help="심화 분석(네트워크)에 쓸 최대 초 — 넘기면 남은 항목은 버린다")
    ap.add_argument("--timeout", type=int, default=GEMINI_TIMEOUT_DEFAULT,
                    help=f"Gemini 호출 1회 타임아웃 기준(초, 기본 {GEMINI_TIMEOUT_DEFAULT}) — flash-lite ±0, flash +10, 3.8-flash/pro +25")
    ap.add_argument("--max-tokens", type=int, default=4096, help="Gemini maxOutputTokens")
    ap.add_argument("--summary", default=None, help="결과 JSON 을 Actions 요약(markdown)으로 출력")
    ap.add_argument("--timeline-slot", default=None,
                    help="관제탑 타임라인 슬롯 시각 (기본: 발송 시각에서 가장 가까운 정규 회차)")
    ap.add_argument("--no-timeline", action="store_true", help="관제탑 타임라인 반영을 생략")
    ap.add_argument("--timeline-write", action="store_true",
                    help="dry-run 에서도 타임라인 파일을 쓴다(검사·수동 반영용)")
    ap.add_argument("--timeline-from", default=None,
                    help="저장된 결과 JSON(intraday.json)으로 타임라인 슬롯만 재생성")
    ap.add_argument("--no-html", action="store_true", help="정적 index.html 내장 블록은 건드리지 않는다")
    ap.add_argument("--push-timeline", action="store_true",
                    help="타임라인 커밋을 원격에 push (GitHub Actions 에서는 자동)")
    ap.add_argument("--skip-if-done", action="store_true",
                    help="오늘 그 회차가 이미 기록됐으면 발송·생성 없이 종료(기본 운영 실행은 이 가드가 자동 적용)")
    ap.add_argument("--mode", default=None, choices=["auto", "intraday", "preopen", "lunch", "closing_bet",
                                                      "close", "after1", "after2", "after3"],
                    help="회차 모드 고정 (기본 auto: --slot 시각으로 결정)")
    ap.add_argument("--prev-slot", default=None,
                    help="직전 회차 후보 비교 기준 슬롯 (기본: 오늘 원장에서 자동)")
    ap.add_argument("--no-shorts", action="store_true",
                    help="낮(12:20·16:05) 쇼츠 대본 자동 생성을 건너뜨린다")
    ap.add_argument("--shorts-out", default=None,
                    help="생성한 쇼츠 대본 JSON 저장 경로(검사용 — 파일 반영과 별개)")
    ap.add_argument("--save-infogram-slot", default=None, choices=["pre", "lunch", "close", "after"],
                    help="그 정시 슬롯의 인포그램 스냅샷만 만들어 저장하고 끝낸다(발송·글 생성 없음)")
    ap.add_argument("--no-infogram-snapshot", action="store_true",
                    help="정시 회차 실행 시 인포그램 스냅샷 자동 저장을 생략한다")
    ap.add_argument("--push-infogram", action="store_true",
                    help="인포그램 스냅샷 파일을 커밋·푸시한다(Actions 밖에서 돌릴 때)")
    args = ap.parse_args(argv)

    if args.summary:
        print_summary(args.summary)
        return 0

    # ── 저장된 발송본으로 타임라인만 재생성(수동 백필) ──────────────────
    if args.timeline_from:
        with open(args.timeline_from, encoding="utf-8") as fh:
            saved = json.load(fh)
        if not saved.get("facts"):
            log(f"❌ {args.timeline_from} 에 facts 가 없습니다")
            return 2
        sdir = os.path.dirname(os.path.abspath(__file__))
        sent = saved.get("facts", {}).get("asof", {}).get("time") or ""
        slot_t = target_slot(args.timeline_slot or saved.get("slot") or sent)
        apply_timeline(saved["facts"], slot_t, sent or slot_t, saved.get("message") or "",
                       saved.get("generator") or "gemini", sdir,
                       write=bool(args.timeline_write), push=bool(args.push_timeline),
                       patch_html=not args.no_html)
        return 0

    for path in args.env_file:
        load_env_file(path)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    tg_token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = (os.environ.get("TELEGRAM_CHAT_ID") or os.environ.get("TELEGRAM_CHANNEL") or "").strip()

    script_dir = os.path.dirname(os.path.abspath(__file__))

    # ── 📊 인포그램 정시 스냅샷만 채우기 (2026-12-03) ─────────────────
    #   피클이 07:05·20:05 를 직접 도는 날에도 이 한 줄로 같은 스냅샷을 남긴다.
    #   발송·Gemini 호출 없이 실측만 모아 infogram_slots_today.json 에 쓴다.
    if args.save_infogram_slot:
        ig_key = args.save_infogram_slot
        ig_mode = INFOGRAM_SLOT_MODE[ig_key]
        ig_slot = INFOGRAM_SLOT_META[ig_key]["expected"]
        log(f"📊 인포그램 스냅샷 저장 — {INFOGRAM_SLOT_META[ig_key]['label']} (회차 {ig_slot} · 모드 {ig_mode})")
        ig_tabs_holder = {}
        ig_facts = collect(script_dir, use_fixture=args.fixture,
                           deep=not args.no_deep, deep_budget=args.deep_budget,
                           keep_tabs=ig_tabs_holder)
        core_ok, core_gaps = ensure_core_data(script_dir, ig_facts, ig_tabs_holder, ig_mode,
                                              dry_run=args.dry_run, force=args.force)
        if not core_ok:
            reason = "핵심 값 미수신: " + ", ".join(f"{n}({why})" for n, why in core_gaps)
            log(f"🛑 인포그램 스냅샷 보류 — {reason}")
            return 1
        ig_prev = (ledger_prev_entries(script_dir, kst_now().strftime("%Y-%m-%d"), ig_slot)
                   if ig_mode in AFTER_MODES else None)
        try:
            ig_facts = augment_mode_facts(script_dir, ig_facts, ig_tabs_holder.get("tabs") or {},
                                          ig_mode, prev_entries=ig_prev)
        except Exception as e:  # noqa: BLE001 — 보강이 실패해도 기본 실측으로 쓴다
            log(f"⚠️ 인포그램 회차 보강 실패 — {str(e)[:120]}")
        ig_tl_doc, ig_tl_src = load_flow_timeline(script_dir)
        if ig_tl_doc:
            ig_facts["flow_timeline"] = {"data": ig_tl_doc, "src": ig_tl_src}
        # 휴장·장외 가드 + '어제 데이터를 오늘 슬롯으로 박는' 사고 방지(수급 기준일 확인)
        #   · pre(장전)는 07:05 에 채우는 슬롯이라 08:30~09:20 운영창을 적용하면 늘 건너뛴다.
        #     장전 스냅샷은 원래 '전일 확정 수급 + 오늘 아침 프리마켓'이므로 기준일이 어제인 게 정상이다.
        now_k = kst_now()
        biz = str((ig_facts.get("flows") or {}).get("basis_date") or "").replace("-", "")
        today_compact = now_k.strftime("%Y%m%d")
        if ig_key == "pre":
            ig_skip, ig_reason = (now_k.weekday() >= 5 and not args.force), "주말"
        else:
            stale_day = bool(biz) and biz != today_compact and str(ig_facts.get("market_status") or "").upper() == "CLOSE"
            ig_skip, ig_reason = market_guard(ig_facts, force=args.force, mode=ig_mode, slot=ig_slot)
            if not ig_skip and stale_day and not args.force:
                ig_skip, ig_reason = True, f"수급 기준일이 오늘이 아님({biz}) — 휴장·장외"
        if ig_skip:
            log(f"⏭ 인포그램 스냅샷 생략 — {ig_reason}")
            if args.out:
                write_out(args.out, {"skipped": True, "reason": ig_reason,
                                     "slot": ig_slot, "infogramSlot": ig_key})
            return 0
        ig_dart = None
        if ig_key in ("lunch", "close", "after") and not args.no_deep:
            try:
                ig_dart = fetch_dart_live(days=1)
            except Exception as e:  # noqa: BLE001
                log(f"⚠️ 인포그램 DART 생략 — {str(e)[:80]}")
        ig_snap = build_infogram_snapshot(ig_facts, ig_tabs_holder.get("tabs") or {}, ig_key, dart=ig_dart)
        in_ci_ig = os.environ.get("GITHUB_ACTIONS") == "true"
        ig_res = save_infogram_snapshots(script_dir, {ig_key: ig_snap},
                                        write=not args.dry_run,
                                        push=bool(args.push_timeline or args.push_infogram) or in_ci_ig)
        log(("✓ " if ig_res.get("ok") else "⚠️ ") +
            f"인포그램 스냅샷({ig_key}) — {ig_res.get('path') or ig_res.get('reason')} "
            f"측정 {ig_snap['measuredAt']} · 테마 {len(ig_snap['themes'])}개 · 지수 {len(ig_snap['indices'])}개")
        if args.out:
            write_out(args.out, {"ok": ig_res.get("ok", False), "infogramSlot": ig_key,
                                 "snapshot": ig_snap, "save": ig_res})
        return 0 if ig_res.get("ok") else 2

    # ── 회차 모드 결정 (12:20 점심 · 16:05 정규마감 · 17:30/19:00/19:30 애프터 핵심 압축 / 기존 장중) ──
    run_slot = (args.slot or kst_now().strftime("%H:%M")).strip()
    mode = resolve_mode(run_slot, args.mode)
    pre_slot = canonical_slot(args.timeline_slot or run_slot, mode)
    log(f"🗓 회차 {pre_slot} · 모드 {mode}({MODE_LABEL.get(mode, mode)})")

    # ── 중복 발송 가드 (2026-11-27) ──────────────────────────────────────
    #   cron-job.org 가 정시에 부른 뒤 GitHub 자체 cron 이 몇 분 늦게 따라붙으면
    #   같은 회차가 두 번 발송됐다. 일반 운영 실행(--dry-run·--force 아님)이면
    #   오늘 그 회차가 이미 done 인지 먼저 보고, 있으면 아무것도 하지 않고 끝낸다.
    #   · --force : 수동 재실행 — 그대로 통과(재발송 의도)
    #   · --dry-run : 발송하지 않는 검사 — 생성·검증을 해 볼 수 있게 통과
    #   · --timeline-from : 저장된 발송본으로 타임라인만 재생성 — 가드 대상 아님
    if not args.timeline_from and not args.dry_run and not args.force:
        done_already, done_slot = slot_done_today(script_dir, pre_slot)
        if done_already:
            measured = (done_slot or {}).get("measured") or "-"
            log(f"[SKIP] today {pre_slot} already done")
            log(f"⏭ 오늘 {pre_slot} 회차는 이미 기록·발송됐습니다(발송 {measured}) — 중복 발송 생략")
            if args.out:
                write_out(args.out, {"skipped": True, "reason": f"duplicate {pre_slot}",
                                    "slot": pre_slot, "timeline_slot": done_slot})
            if args.out_text:
                os.makedirs(os.path.dirname(os.path.abspath(args.out_text)), exist_ok=True)
                with open(args.out_text, "w", encoding="utf-8") as fh:
                    fh.write(f"[SKIP] today {pre_slot} already done (발송 {measured})\n")
            return 0

    # 예전 --skip-if-done 플래그도 그대로 받는다(dry-run 검사·수동 백업 호출호환)
    if args.skip_if_done and not args.timeline_from and (args.dry_run or args.force):
        done_already, done_slot = slot_done_today(script_dir, pre_slot)
        if done_already:
            log(f"⏭ {pre_slot} 회차는 오늘 이미 기록됐습니다(발송 {(done_slot or {}).get('measured') or '-'}) — 중복 발송 생략")
            if args.out:
                write_out(args.out, {"skipped": True, "reason": f"duplicate {pre_slot}",
                                     "slot": pre_slot, "timeline_slot": done_slot})
            return 0

    tabs_holder = {}
    facts = collect(script_dir, use_fixture=args.fixture,
                    deep=not args.no_deep, deep_budget=args.deep_budget,
                    keep_tabs=tabs_holder)

    # ── API 순간 지연 가드 (2026-12-02) ────────────────────────────────
    #   지수·외인 수급이 한 번 비었다고 '미수신' 본문을 내보내지 않는다.
    #   15초 간격 2회 재시도 뒤에도 비면 발송 보류·exit 1 → 🛡️ 안전망이 보충 실행.
    core_ok, core_gaps = ensure_core_data(script_dir, facts, tabs_holder, mode,
                                          dry_run=args.dry_run, force=args.force)
    if not core_ok:
        reason = "핵심 값 미수신: " + ", ".join(f"{n}({why})" for n, why in core_gaps)
        log(f"🛑 {reason} — 발송 보류(exit 1). 안전망이 몇 분 뒤 보충 실행합니다.")
        if args.out:
            write_out(args.out, {"skipped": True, "reason": reason, "mode": mode,
                                 "slot": pre_slot, "facts": facts})
        if args.out_text:
            os.makedirs(os.path.dirname(os.path.abspath(args.out_text)), exist_ok=True)
            with open(args.out_text, "w", encoding="utf-8") as fh:
                fh.write(f"[HOLD] {pre_slot} {reason}\n")
        return 1

    # 회차별 실측 보강 — 점심·정규마감·애프터 핵심 압축은 DART·KRX 플래그·시간외 후보 풀이 더 필요하다
    prev_entries = None
    if mode in AFTER_MODES:
        prev_entries = ledger_prev_entries(script_dir, kst_now().strftime("%Y-%m-%d"),
                                           args.prev_slot or pre_slot)
        if prev_entries:
            log("↩ 직전 회차 원장 " + ", ".join(e.get("slot", "") for e in prev_entries) + " — 재점검 대상")
    try:
        facts = augment_mode_facts(script_dir, facts, tabs_holder.get("tabs") or {}, mode,
                                   prev_entries=prev_entries)
    except Exception as e:  # noqa: BLE001 — 보강이 실패해도 본문은 실측 기본값으로 만든다
        log(f"⚠️ 회차 보강 실패 — {str(e)[:120]}")
        facts.setdefault("errors", []).append(f"augment: {str(e)[:60]}")

    # ── 당일 시간대별 누적 흐름 — 오늘 관제탑 타임라인의 앞선 회차를 FACTS 에 넣는다 ──
    #   이번 회차는 '직전 시간대 대비 무엇이 바뀌었나'를 숫자로 말해야 한다(수급 방향·테마 이동).
    tl_doc, tl_src = load_flow_timeline(script_dir)
    if tl_doc:
        done_times = [str(s.get("t")) for s in (tl_doc.get("slots") or []) if s.get("state") == "done"]
        facts["flow_timeline"] = {"data": tl_doc, "src": tl_src, "slot": pre_slot,
                                  "asof": tl_doc.get("updated") or ""}
        log(f"🕘 당일 누적 흐름 {tl_src} (갱신 {tl_doc.get('updated') or '-'}) — 완료 회차 "
            f"{', '.join(done_times) if done_times else '없음'}")

    if mode == "lunch":
        ftext = lunch_facts_text(facts)
    elif mode == "close":
        ftext = close_facts_text(facts)
    elif mode in AFTER_MODES:
        ftext = after_facts_text(facts)
    elif mode == PREOPEN_MODE:
        ftext = preopen_facts_text(facts)
    elif mode == CLOSING_MODE:
        ftext = closing_bet_facts_text(facts)
    else:
        ftext = facts_text(facts)

    # 오늘 이미 발표한 시나리오·기준선 — 모델이 다른 기준선을 쓰지 않게 계산기에 붙인다
    #  (장중·점심·정규마감까지만. 애프터는 오늘 장중 기준선을 후보 판단에 끌어오지 않게 붙이지 않는다)
    baseline_txt = "" if (args.no_ai or mode in AFTER_MODES) else briefing_baseline_text(script_dir)
    if baseline_txt:
        ftext = ftext + "\n" + baseline_txt
        log(f"📌 오늘 브리핑 기준선 발췌 {baseline_txt.count(chr(10))}줄 — FACTS에 함께 전달")

    if args.print_facts:
        print(ftext)
        return 0

    skip, reason = market_guard(facts, force=args.force, mode=mode, slot=pre_slot)
    if skip:
        log(f"⏭ 발송 생략 — {reason}")
        if args.out:
            write_out(args.out, {"skipped": True, "reason": reason, "mode": mode, "facts": facts})
        return 0

    in_ci = os.environ.get("GITHUB_ACTIONS") == "true"

    # ── 📊 인포그램 정시 스냅샷 자동 저장 (2026-12-03) ─────────────────
    #   07:05 장전 · 12:20 점심 · 16:05 정규마감 · 20:05 통합마감이 이 스크립트로 돌 때
    #   그 시각 실측을 박아 둔다. 스튜디오에서 몇 시에 눌러도 '그 정시 기준'으로 그려진다.
    #   Gemini 호출·발송보다 먼저 저장하므로, 본문 생성이 실패해도 그림 숫자는 남는다.
    infogram_save = None
    if not args.no_infogram_snapshot and mode in INFOGRAM_MODE_SLOT:
        ig_key = INFOGRAM_MODE_SLOT[mode]
        try:
            ig_dart = facts.get("dart")
            if ig_dart is None and ig_key in ("lunch", "close", "after") and not args.no_deep:
                try:
                    ig_dart = fetch_dart_live(days=1)
                except Exception as e:  # noqa: BLE001 — 공시는 보조 정보다
                    log(f"⚠️ 인포그램 DART 생략 — {str(e)[:80]}")
            ig_snap = build_infogram_snapshot(facts, tabs_holder.get("tabs") or {}, ig_key, dart=ig_dart)
            infogram_save = save_infogram_snapshots(script_dir, {ig_key: ig_snap},
                                                    write=not args.dry_run,
                                                    push=bool(args.push_timeline or args.push_infogram) or in_ci)
            if infogram_save.get("ok"):
                log(f"📊 인포그램 스냅샷({ig_key}) — {ig_snap['measuredAt']} 기준 "
                    f"지수 {len(ig_snap['indices'])} · 테마 {len(ig_snap['themes'])} · "
                    f"공시 {len(ig_snap['disclosures'])} "
                    f"({infogram_save.get('path')}{'' if args.dry_run else ' · 저장'})")
            else:
                log(f"⚠️ 인포그램 스냅샷 저장 실패 — {infogram_save.get('reason')}")
        except Exception as e:  # noqa: BLE001 — 그림용 보조 파일이 본문 발송을 막지 않는다
            log(f"⚠️ 인포그램 스냅샷 저장 예외 — {str(e)[:120]}")
            infogram_save = {"ok": False, "reason": str(e)[:120]}

    slot = args.slot or facts["asof"]["time"]
    header = build_header(slot, mode)
    sys_prompt = system_prompt_for_mode(mode)
    v_headers = headers_for_mode(mode)
    v_lo, v_hi = char_range_for_mode(mode)
    v_plan = {"mode": mode, "headers": v_headers, "max": v_hi}
    # 장 마감 뒤로 밀려 실행된 경우(상태 CLOSE)에는 '마감' 서술이 사실이다 — 국면 검사를 건너뛴다
    v_plan["market_closed"] = str(facts.get("market_status") or "").upper() == "CLOSE"
    if mode != "intraday":
        v_plan["min"] = v_lo
    v_plan["prev_slots"] = [e.get("slot") for e in (prev_entries or []) if e.get("slot")]

    gens = []
    body = None
    validation = None
    soft_best = None   # 분량만 모자란 초안 — 형식·숫자를 통과한 것 중 가장 긴 것
    drafts = []        # 탈락한 초안 전체 — 안전망([해석] 구제·위반 지목 재작성)이 다시 본다
    salvage_lines = []
    if not args.no_ai and api_key:
        models = [args.model] if args.model else (
            [m.strip() for m in args.models.split(",") if m.strip()] if args.models else DEFAULT_MODELS
        )
        # 숫자 허용 집합: FACTS + 오늘 브리핑·시나리오·기준선 원문
        ctx_text = context_number_text(script_dir)
        # 장전·종가베팅은 FACTS 밖 숫자를 엄격히 막는다 — 브리핑 원문(29만 자)까지 허용하면
        #   FACTS에 없는 가격대(매수존·목표가)가 '근거 있는 숫자'로 통과해 버린다(2026-12-02).
        if mode in (PREOPEN_MODE, CLOSING_MODE):
            ctx_text = ""
        allowed = allowed_numbers(ftext, ctx_text)
        log(f"🔢 숫자 허용 — FACTS {len(numbers_in(ftext))}개 + 기준선·브리핑 원문 {len(ctx_text):,}자 "
            f"→ 허용 표기 {len(allowed):,}개")
        base_text = user_prompt_for_mode(mode, ftext)
        started = time.time()

        def model_timeout(name):
            """1회 호출 타임아웃 — lite 30초, 3.5-flash 40초, 3.8-flash 55초(우선순위)."""
            if "flash-lite" in name:
                return args.timeout
            if name.endswith("3.8-flash") or "pro" in name:
                return args.timeout + 25
            return args.timeout + 10

        def try_models(model_list, pass_no, start_prompt=None):
            nonlocal body, validation, soft_best
            for model in model_list:
                prompt = start_prompt or base_text
                for attempt in (1, 2):
                    if time.time() - started > GEMINI_WALL_BUDGET:
                        log(f"… Gemini 전체 시간 {GEMINI_WALL_BUDGET}초 초과 — 남은 모델 건너뜀")
                        return
                    try:
                        t0 = time.time()
                        text, usage = call_gemini(
                            api_key, model, sys_prompt, prompt,
                            timeout=model_timeout(model),
                            max_tokens=args.max_tokens,
                            thinking_budget=0,
                        )
                        cand = clean_body(text, v_headers)
                        ok, problems = validate_body(
                            cand, ftext,
                            phase=((facts.get("tabs") or {}).get("session_phase")
                                   if mode == "intraday" else None),
                            min_chars=body_min_chars(facts), allowed=allowed, plan=v_plan)
                        gens.append({"model": model, "pass": pass_no, "attempt": attempt, "ok": ok,
                                     "problems": problems, "chars": len(cand),
                                     "sec": round(time.time() - t0, 1), "usage": usage})
                        drafts.append({"model": model, "text": cand, "problems": problems,
                                       "chars": len(cand), "pass": pass_no})
                        if ok:
                            body = cand
                            validation = {"ok": True, "problems": [], "chars": len(cand)}
                            log(f"✓ Gemini({model}) 생성·검증 통과 ({len(cand)}자, {time.time()-t0:.1f}s)")
                            return
                        hard = [p for p in problems
                                if not p.startswith(("분량 부족", "줄 수 부족"))]
                        if not hard and len(cand) >= 1500:
                            if soft_best is None or len(cand) > soft_best[0]:
                                soft_best = (len(cand), cand, problems, model)
                                log(f"… Gemini({model}) 형식·숫자는 통과, 분량 {len(cand)}자 — 후보로 보류")
                        log(f"… Gemini({model}) 검증 실패({len(cand)}자): {problems}")
                        if attempt == 1:
                            bad = [p.split(": ")[-1] for p in problems if p.startswith("근거 없는 숫자")]
                            extra = f"\n\n[재작성 지시] 아래 숫자는 FACTS에 없다. 쓰지 마라: {', '.join(bad)}" if bad else ""
                            if any(p.startswith("분량 부족") for p in problems):
                                extra += ("\n[재작성 지시] 분량이 모자란다. 각 블록을 3~6줄로 늘리고,"
                                          " FACTS에 있는 수치·종목·테마·기준선을 빠짐없이 인용해 2,000~3,200자로 써라.")
                            extra += f"\n[이전 초안의 문제] {' / '.join(problems)}"
                            prompt = (base_text + extra +
                                      "\nFACTS의 숫자만 그대로 옮기고, 지시한 5블록 형식·국면·2,000~3,200자를 지켜 다시 써라.")
                    except urllib.error.HTTPError as e:
                        detail = ""
                        try:
                            detail = e.read().decode("utf-8", "replace")[:120]
                        except Exception:  # noqa: BLE001
                            pass
                        gens.append({"model": model, "pass": pass_no, "attempt": attempt,
                                     "ok": False, "error": f"HTTP {e.code} {detail[:60]}"})
                        log(f"… Gemini({model}) HTTP {e.code} — 다음 모델")
                        break  # 같은 모델 재시도 없이 다음 모델로
                    except Exception as e:  # noqa: BLE001
                        gens.append({"model": model, "pass": pass_no, "attempt": attempt,
                                     "ok": False, "error": str(e)[:160]})
                        log(f"… Gemini({model}) 실패: {str(e)[:100]}")
                        break

        try_models(models, 1)
        if not body and any(g.get("error", "").startswith(("HTTP 429", "HTTP 503", "HTTP 500")) for g in gens):
            log("… 전 모델 실패 — 5초 뒤 한 번 더 시도")
            time.sleep(5)
            retry = [m for m in models if m in {g["model"] for g in gens
                                                if g.get("error", "").startswith(("HTTP 429", "HTTP 503", "HTTP 500"))}]
            try_models(retry, 2)

        # 분량만 모자란 초안이 있으면 대체(fallback)보다 그 초안을 살린다
        if not body and soft_best:
            body = soft_best[1]
            validation = {
                "ok": True,
                "problems": ["분량 미달이나 형식·숫자 검증 통과 → 최선 초안 채택"] + soft_best[2],
                "chars": soft_best[0],
                "model": soft_best[3],
            }
            log(f"↺ 분량 미달 최선 초안 채택 ({soft_best[0]}자, {soft_best[3]})")

        # ── 안전망 ①: 위반 항목만 콕 집어 1회 더 (2026-11-30) ────────────
        #   섹션·형식·국면은 다 맞고 숫자·어휘만 걸린 초안이 있으면, 그 초안을 그대로 주고
        #   지적된 항목만 고치게 한 번 더 요청한다(전 모델 재생성보다 빠르고 정확).
        if not body:
            fixable = [d for d in drafts
                       if only_soft_problems(d["problems"]) and d["chars"] >= body_min_chars(facts)]
            if fixable and time.time() - started < GEMINI_WALL_BUDGET - 25:
                fix = max(fixable, key=lambda d: d["chars"])
                log(f"↺ 위반 항목만 지목해 1회 재작성 요청 ({fix['model']} {fix['chars']}자, "
                    f"{fix['problems']})")
                repair_prompt = (base_text + "\n\n[직전 초안]\n" + fix["text"] +
                                 "\n\n[검증에서 지적된 항목 — 이 항목만 고친다]\n" +
                                 "\n".join(f"- {p}" for p in fix["problems"]) +
                                 "\n\n지적된 숫자·어휘는 FACTS·오늘 기준선에 없다. 다른 숫자로 바꿔 새로 만들지 말고,"
                                 " 그 숫자가 들어간 문장은 삭제하거나 FACTS의 실제 값으로 바꾼다."
                                 " 나머지 문장·5블록 형식·분량은 그대로 두고 전체 본문을 다시 출력하라.")
                try_models([fix["model"]], 3, start_prompt=repair_prompt)
                if not body and soft_best:
                    b = soft_best
                    body = b[1]
                    validation = {"ok": True, "problems": ["분량 미달이나 형식·숫자 검증 통과 → 최선 초안 채택"] + b[2],
                                  "chars": b[0], "model": b[3]}

        # ── 안전망 ②: 그래도 없으면 [해석] 줄만 구제해 대체 본문에 살린다 ─────
        #   '해석 문장은 Gemini 응답 실패로 생략했습니다'로 끝내지 않는다.
        if not body and drafts:
            salvage_lines = salvage_interpret_lines(drafts, allowed)
            if salvage_lines:
                log(f"↺ [해석] 구제 {len(salvage_lines)}줄 — 숫자·어휘 재검수 통과분만 대체 본문에 싣는다")

    generator = "gemini"
    if not body:
        body = fallback_body_for_mode(facts, mode, interpret_lines=salvage_lines)
        generator = "fallback"
        note = (f" — 검수한 [해석] {len(salvage_lines)}줄 구제" if salvage_lines else "")
        validation = {"ok": True,
                      "problems": [f"Gemini 초안은 숫자·어휘 검증 탈락 → 실측 대체 본문{note}"],
                      "chars": len(body), "salvaged_interpretations": len(salvage_lines)}
        log(f"⚠️ Gemini 본문 없음 → 실측 대체 본문으로 발송{note}")

    # Gemini 실패 시에만 '실측 요약'임을 밝힌다(공개 헤더에는 AI 표기를 넣지 않는다)
    header_line = header if generator == "gemini" else f"{header} (실측 요약)"
    message = f"{header_line}\n{body}".strip()
    if generator == "gemini":
        # 점심은 고정 링크가 폭스 증시노트, 나머지는 1초 체커(기존 場중 동작 유지)
        want = FOX_NOTE_URL if mode == "lunch" else CHECKER_URL
        if want not in message:
            message += "\n" + want
    message = fit_telegram(message)
    if "만쥬" in message:
        # 모델·뉴스 제목에서 새어 나와도 공개 채널에는 나가지 않게 마지막에 한 번 더 막는다
        message = message.replace("만쥬", "핵심 압축")
        log("⚠️ 금지어 '만쥬' 치환 — 공개 채널 표기 규칙(폭스시그널 4대 기준)")

    print("\n" + "=" * 60)
    print(message)
    print("=" * 60)
    log(f"본문 {len(message)}자 (헤더 포함, 텔레그램 한도 {TG_LIMIT}자)")

    message_id = None
    if args.dry_run:
        log("DRY-RUN — 텔레그램 발송하지 않음")
    else:
        if not tg_token or not chat_id:
            log("❌ TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 없음 — 발송 불가")
            if args.out:
                write_out(args.out, {"ok": False, "reason": "missing telegram env", "message": message})
            return 2
        message_id = send_telegram(tg_token, chat_id, message)
        log(f"✓ 텔레그램 발송 완료 message_id={message_id}")

    # ── 관제탑 1·7번 타임라인에 이번 회차를 남긴다(발송 성공본) ──────────
    #   · GitHub Actions 에서는 JSON 만 바꾼다 — index.html 내장 블록까지 건드리면
    #     30분 자동동기화와 같은 파일을 동시에 고쳐 push 충돌이 난다.
    #     (동적 관제탑은 JSON 을 15초마다 읽고, 정적 Pages 는 다음 동기화 때 따라온다)
    #   · 타임라인은 정해진 9개 슬롯(08:50~16:00)만 그린다. 점심·정규마감·애프터 회차는
    #     슬롯을 늘리면 1·7번 탭 화면이 깨지므로 원장(gemini_telegram_sent.json)에만 남긴다.
    push_git = bool(args.push_timeline) or in_ci   # in_ci 는 인포그램 스냅샷 저장 때 이미 잡았다
    if not args.no_timeline and (message_id or args.timeline_write):
        if mode == "intraday" or mode in (PREOPEN_MODE, CLOSING_MODE):
            slot_t = target_slot(args.timeline_slot or slot)
            apply_timeline(facts, slot_t, facts["asof"]["time"], message, generator, script_dir,
                           write=True, push=push_git,
                           patch_html=(not args.no_html) and not in_ci)
        else:
            log(f"🗂 타임라인 생략 — {MODE_LABEL.get(mode, mode)} 회차는 원장에만 기록합니다"
                "(관제탑 1·7번 타임라인은 08:50~16:00 정규 슬롯만 그림)")

    # ── 발송 원장 기록 — 중복 방지 + 다음 애프터 회차의 '1차 후보' 비교 기준 ────
    if message_id or args.timeline_write:
        cand_records = []
        for r in ((facts.get("after") or {}).get("picked") or [])[:3]:
            cand_records.append({"code": r.get("code"), "name": r.get("name"),
                                 "am_pct": r.get("am_pct"), "am_price": r.get("am_price"),
                                 "am_value_eok": r.get("am_value_eok"),
                                 "total_value_eok": r.get("total_value_eok"),
                                 "score": r.get("score")})
        entry = {"mode": mode, "at": kst_now().strftime("%H:%M"),
                 "measured": facts["asof"]["time"], "message_id": message_id,
                 "generator": generator, "chars": len(message),
                 "candidates": cand_records}
        ok, note = record_sent(script_dir, pre_slot, entry, push=push_git)
        log(("✓ " if ok else "⚠️ ") + f"발송 원장({pre_slot}): {note}")

    # ── 🎬 낮 쇼츠 대본 자동 생성 (12:20 점심 · 16:05 정규마감) ──────────────
    #   발송을 마친 뒤에 돌린다 — 쇼츠가 느리거나 실패해도 텔레그램은 이미 나갔다.
    #   · --dry-run : 생성·검증만 (파일·git 손대지 않음)
    #   · 운영 실행 : content_auto_latest.json slots[mode] 반영 + 커밋·푸시
    #   · 저장·푸시가 끝나면 개인 텔레그램으로 "🎬 쇼츠 대본 도착" 한 통(만들기 링크).
    shorts_info = None
    shorts_alert = None
    if mode in SHORTS_MODES:
        if args.no_ai or args.no_shorts or not api_key:
            log("🎬 쇼츠 대본 생략 — --no-ai/--no-shorts 또는 Gemini 키 없음")
        else:
            shorts_models = [args.model] if args.model else DEFAULT_MODELS
            try:
                shorts_info = run_shorts_auto(script_dir, api_key, mode, ftext, message,
                                              shorts_models, args.dry_run, push=push_git,
                                              out_path=args.shorts_out)
            except Exception as e:  # noqa: BLE001 — 쇼츠는 부가 산출물이다
                log(f"⚠️ 쇼츠 자동 생성 실패 — {str(e)[:120]}")
                shorts_info = {"ok": False, "reason": str(e)[:160]}

            # 도착 알림은 '파일에 쓰고(모의 아닌 운영) 푸시까지 끝났을 때'만 —
            # 스튜디오가 읽는 파일이 실제로 바뀌지 않았는데 "도착"이라고 말하지 않는다.
            saved = bool(shorts_info and shorts_info.get("ok") and shorts_info.get("written"))
            if saved and push_git and not shorts_info.get("pushed"):
                log("⚠️ 쇼츠 도착 알림 보류 — 커밋·푸시가 완료되지 않았습니다")
                shorts_info["alert_skipped"] = "push failed"
            elif args.dry_run and shorts_info and shorts_info.get("ok"):
                shorts_alert = notify_shorts_arrival(mode, tg_token, dry_run=True)
            elif saved:
                shorts_alert = notify_shorts_arrival(mode, tg_token, dry_run=args.dry_run)

    if args.out_text:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_text)), exist_ok=True)
        with open(args.out_text, "w", encoding="utf-8") as fh:
            fh.write(message + "\n")
    if args.out:
        write_out(args.out, {
            "ok": True, "mode": mode, "generator": generator,
            "model": gens[-1]["model"] if gens else None,
            "validation": validation, "generations": gens, "message": message,
            "message_chars": len(message),
            "message_id": message_id, "slot": slot, "facts": facts, "facts_text": ftext,
            "shorts": shorts_info, "shortsAlert": shorts_alert,
        })
    return 0


def print_summary(path):
    """Actions $GITHUB_STEP_SUMMARY 용 markdown."""
    try:
        with open(path, encoding="utf-8") as fh:
            d = json.load(fh)
    except Exception as e:  # noqa: BLE001
        print(f"- 결과 JSON 읽기 실패: {e}")
        return
    if d.get("skipped"):
        print(f"- 생략 사유: {d.get('reason')}")
        return
    print(f"- 생성기: **{d.get('generator')}** · 모델: `{d.get('model')}` · 회차: `{d.get('mode') or 'intraday'}`")
    print(f"- 본문 길이: **{d.get('message_chars') or len(d.get('message') or '')}자** (텔레그램 한도 4,096자)")
    print(f"- 텔레그램 message_id: `{d.get('message_id')}`")
    print(f"- 검증: `{d.get('validation')}`")
    sh = d.get("shorts")
    if sh:
        if sh.get("ok"):
            cuts = sh.get("cuts") or len(((sh.get("payload") or {}).get("infographicModel") or {}).get("cuts") or [])
            saved_txt = "저장 완료" if sh.get("written") else "검증 통과(모의 실행 — 파일 미기록)"
            print(f"- 🎬 쇼츠 대본: **{saved_txt}** · {cuts}컷 · 「{sh.get('title') or sh.get('slotLabel') or ''}」")
        else:
            probs = sh.get("problems") or [sh.get("reason")]
            print(f"- 🎬 쇼츠 대본: **실패** — {' / '.join(str(p) for p in probs[:2] if p)}")
    al = d.get("shortsAlert")
    if al:
        where = al.get("chat") or "-"
        print(f"- 📲 도착 알림: {'발송 완료 → ' + str(where) if al.get('sent') else '미발송(' + str(al.get('reason')) + ')'}")
    for g in d.get("generations") or []:
        status = "OK" if g.get("ok") else "FAIL"
        chars = f"{g.get('chars')}자 " if g.get("chars") else ""
        sec = f"{g.get('sec')}s" if g.get("sec") else ""
        head = f"{g.get('model')} " + (f"p{g.get('pass')} " if g.get("pass") else "") + f"try{g.get('attempt')} {status} {chars}{sec}"
        parts = [head]
        if g.get("error"):
            parts.append(str(g["error"])[:80])
        if g.get("problems"):
            parts.append(" ".join(g["problems"])[:140])
        print(f"  · {' — '.join(parts)}")


def write_out(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=1)


def load_env_file(path):
    """KEY=VALUE 형식(.env) 읽기. 이미 있는 환경변수는 덮어쓰지 않는다."""
    if not path or not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


if __name__ == "__main__":
    sys.exit(main())
