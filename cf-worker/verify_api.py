#!/usr/bin/env python3
"""fox-api 전 엔드포인트 실호출 검증 — 상태·크기·응답 앞부분."""
import json, subprocess, sys

BASE = 'https://fox-api.hwen21c.workers.dev'
GETS = [
    '/api/health',
    '/api/stock-live',
    '/api/stock-live?mode=alerts',
    '/api/stock-live?mode=futures',
    '/api/stock-live?mode=hourly_pulse',
    '/api/stock-chart?code=005930',
    '/api/tabs-live',
    '/api/tabs-live?mode=supply_live',
    '/api/stock-trend?codes=005930,000660',
    '/api/index-chart?key=kospi',
    '/api/dart-live',
    '/api/econ-calendar',
    '/api/macro-live',
    '/api/breadth',
    '/api/live-briefing',
    '/api/content-ai',
    '/api/content-ai?ping=1',
    '/api/tts?voices=1',
    '/api/picks-search?q=%EC%82%BC%EC%84%B1',
    '/api/company-task?action=health',
    '/api/youtube-search?q=%EC%82%BC%EC%84%B1%EC%A0%84%EC%9E%90&limit=1',
    '/data/flow_timeline_today.json',
    '/data/supply-latest.json',
]
POSTS = [
    ('/api/content-ai', {'action': 'work_parse', 'text': '내일 오전 10시 회의 준비'}),
    ('/api/company-task', {'action': 'rules'}),
]

def run(method, path, body=None):
    cmd = ['curl', '-s', '-o', '/workspace/sd_live/cf-worker/tmp_out.bin', '-w', '%{http_code} %{size_download} %{time_total}',
           '-X', method, BASE + path]
    if body is not None:
        cmd += ['-H', 'Content-Type: application/json', '-d', json.dumps(body, ensure_ascii=False)]
    code, size, t = subprocess.run(cmd, capture_output=True, text=True).stdout.split()
    head = open('/workspace/sd_live/cf-worker/tmp_out.bin', 'rb').read()[:120]
    try:
        head = head.decode('utf-8', 'replace').replace('\n', ' ')
    except Exception:
        head = '(binary)'
    return code, size, t, head

fails = 0
for p in GETS:
    code, size, t, head = run('GET', p)
    ok = code == '200'
    fails += 0 if ok else 1
    print(f'{"OK " if ok else "BAD"} {code} {float(size)/1024:8.1f}KB {float(t):6.2f}s  {p:44s} {head[:70]}')
for p, b in POSTS:
    code, size, t, head = run('POST', p, b)
    ok = code == '200'
    fails += 0 if ok else 1
    print(f'{"OK " if ok else "BAD"} {code} {float(size)/1024:8.1f}KB {float(t):6.2f}s  POST {p:39s} {head[:70]}')
print('failures:', fails)
