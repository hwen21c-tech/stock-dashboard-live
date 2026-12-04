#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""📸 폭스 컴퍼니 Tool Calling · 선택 항목 후속 — 400px 스크린샷

    python3 sd_live/scripts/shots_fox_tools.py            # 로컬 dev_server 자동 기동(실제 Gemini·알라딘)
    python3 sd_live/scripts/shots_fox_tools.py --url https://stock-dashboard-live-bice.vercel.app/fox-company.html

산출물
  downloads/_fc_shots/fc_tool_calling_400.png          — 도서 5권 + 🎯 항목 선택 목록
  downloads/_fc_shots/fc_tool_calling_followup_400.png — 1번 선택 후 후속 버튼 · 블로그 5건 실행 결과
"""
import os
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(ROOT)
OUTDIR = os.path.join(WS, 'downloads', '_fc_shots')
KEY_FILE = os.path.join(WS, '.env.gemini.local')


def main():
    args = sys.argv[1:]
    live = '--url' in args
    url = args[args.index('--url') + 1] if live else 'http://127.0.0.1:8793/fox-company.html'
    os.makedirs(OUTDIR, exist_ok=True)
    srv = None
    if not live:
        env = dict(os.environ)
        if os.path.exists(KEY_FILE) and not env.get('GEMINI_API_KEY'):
            for ln in open(KEY_FILE, encoding='utf-8').read().splitlines():
                if ln.startswith('GEMINI_API_KEY='):
                    env['GEMINI_API_KEY'] = ln.split('=', 1)[1].strip()
        env['PORT'] = '8793'
        srv = subprocess.Popen(['node', 'dev_server.mjs'], cwd=ROOT, env=env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(40):
            try:
                urllib.request.urlopen('http://127.0.0.1:8793/api/company-task?action=health', timeout=2)
                break
            except Exception:
                time.sleep(0.5)
    from playwright.sync_api import sync_playwright
    p1 = os.path.join(OUTDIR, 'fc_tool_calling_400.png')
    p2 = os.path.join(OUTDIR, 'fc_tool_calling_followup_400.png')
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            ctx = b.new_context(viewport={'width': 400, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True)
            pg = ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(url, wait_until='domcontentloaded', timeout=90000)
            pg.wait_for_timeout(2500)
            # 리서치팀 선택
            pg.click('#pills button:has-text("리서치")')
            pg.fill('#taskInput', '주식 관련 서적 인기순으로 5개 찾아 보여줘')
            pg.click('#runBtn')
            pg.wait_for_selector('.selrow', timeout=90000)
            pg.wait_for_timeout(4800)              # 완료 토스트가 사라진 뒤
            pg.evaluate("() => { const h=document.querySelector('.sellist-sec h4'); if(h){h.style.scrollMarginTop='196px'; h.scrollIntoView({block:'start'});} }")
            pg.wait_for_timeout(500)
            pg.screenshot(path=p1)
            print('shot1', p1, pg.locator('.selrow').count(), 'rows', flush=True)
            # 1번 행 선택 → 후속 버튼
            pg.locator('.selrow').first.click()
            pg.wait_for_selector('.sfollow', timeout=15000)
            pg.wait_for_timeout(800)
            pg.evaluate("() => { const s=document.querySelector('.selrow.on'); if(s){s.style.scrollMarginTop='196px'; s.scrollIntoView({block:'start'});} }")
            pg.wait_for_timeout(400)
            pg.screenshot(path=p2)
            print('shot2(selected)', p2, flush=True)
            # 📝 리뷰 블로그 5개 실행 → 결과까지 한 장 더(같은 파일 덮어쓰기: 후속 실행 결과)
            pg.locator('.sfollow button:has-text("리뷰 블로그")').first.click()
            pg.wait_for_function("document.querySelectorAll('#reportBox .selrow').length >= 5 && !document.querySelector('#repWorking')", timeout=120000)
            pg.wait_for_timeout(4800)
            p3 = os.path.join(OUTDIR, 'fc_tool_calling_blog_400.png')
            pg.evaluate("() => { const h=document.querySelector('.sellist-sec h4'); if(h){h.style.scrollMarginTop='196px'; h.scrollIntoView({block:'start'});} }")
            pg.wait_for_timeout(400)
            pg.screenshot(path=p3)
            print('shot3(followup result)', p3, 'rows', pg.locator('#reportBox .selrow').count(), flush=True)
            rows = pg.eval_on_selector_all('#reportBox .selrow .st', 'els => els.map(e => e.textContent.slice(0,40))')
            chip = pg.inner_text('#selChip')
            print('rows:', rows, flush=True)
            print('chip:', chip.replace('\n', ' ')[:80], flush=True)
            print('pageerrors:', errs[:3], flush=True)
            b.close()
    finally:
        if srv:
            srv.terminate()
            try:
                srv.wait(timeout=10)
            except Exception:
                srv.kill()


if __name__ == '__main__':
    main()
