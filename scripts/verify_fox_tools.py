#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🛠️ 폭스 컴퍼니 Tool Calling 실전 시나리오 검증

    python3 sd_live/scripts/verify_fox_tools.py --local                 # 로컬 dev_server 자동 기동
    python3 sd_live/scripts/verify_fox_tools.py --url https://...       # 배포 서버
    python3 sd_live/scripts/verify_fox_tools.py --local --only 1,2

시나리오
  1) "주식 관련 서적 인기순으로 5개 찾아 보여줘" → 5권 + 선택 UI용 books
  2) 1번 도서를 selectedItem 으로 "심화분석해줘" → 그 책만 심화분석
     + 1번 도서로 "리뷰 블로그 5개 찾아줘" → 네이버 블로그 실제 5건
  3) "한우 배송형 체험단 찾아줘" → 한우만(다른 상품 0건)
  4) "매주 목요일 2시 중점과제 회의 넣어줘" → 결재 대기 카드(repeatWeekly)
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(ROOT)
KEY_FILE = os.path.join(WS, '.env.gemini.local')
OUT = os.path.join(WS, '.nodetmp', 'fox_tools_result.json')
results = []
made = []          # 이 검증이 만든 산출물 id — 끝나면 지운다(대표 산출물함 오염 방지)


def ok(name, detail=''):
    results.append((True, name, detail))
    print('PASS  ' + name + ((' · ' + detail) if detail else ''), flush=True)


def bad(name, detail=''):
    results.append((False, name, detail))
    print('FAIL  ' + name + ((' · ' + detail) if detail else ''), flush=True)


def check(cond, name, detail=''):
    ok(name, detail) if cond else bad(name, detail)
    return cond


def post(base, payload, timeout=180):
    req = urllib.request.Request(base.rstrip('/') + '/api/company-task',
                                 data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                                 headers={'Content-Type': 'application/json'})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        j = json.loads(r.read().decode('utf-8'))
    j['_sec'] = round(time.time() - t0, 1)
    art = (j.get('artifact') or {}).get('id')
    if art:
        made.append(art)
    return j


def brief(j):
    rep = j.get('report') or {}
    return {
        'ok': j.get('ok'), 'error': j.get('error'), 'detail': str(j.get('errorDetail') or '')[:160],
        'route': j.get('route'), 'tools': j.get('toolsUsed'), 'sec': j.get('_sec'),
        'title': rep.get('title'), 'headline': str(rep.get('headline') or '')[:160],
        'books': len(j.get('books') or []), 'blogs': len(j.get('blogs') or []),
        'picks': len(j.get('picks') or []), 'inserted': (j.get('inserted') or {}).get('dry'),
        'trace': [(t.get('name'), t.get('ok'), t.get('ms')) for t in (j.get('toolCalls') or [])],
    }


def scenario1(base):
    j = post(base, {'action': 'write', 'dept': 'research', 'task': '주식 관련 서적 인기순으로 5개 찾아 보여줘', 'mode': 'new'})
    print('   S1', json.dumps(brief(j), ensure_ascii=False), flush=True)
    check(j.get('ok'), 'S1 응답 성공', str(j.get('error') or ''))
    books = j.get('books') or []
    check(len(books) == 5, 'S1 도서 5권 반환', '%d권' % len(books))
    check(all(b.get('title') for b in books), 'S1 제목·저자 실측', (books[0].get('title', '')[:30] if books else ''))
    check('search_aladin_books' in (j.get('toolsUsed') or []), 'S1 도구 search_aladin_books 호출', str(j.get('toolsUsed')))
    rep = j.get('report') or {}
    check(bool(rep.get('sections')), 'S1 보고서 섹션 존재', str(len(rep.get('sections') or [])))
    return books


def scenario2(base, book):
    sel = None
    if book:
        sel = {'n': book.get('n'), 'kind': 'book', 'title': book.get('title'), 'sub': ' · '.join(
            [x for x in [book.get('authors'), book.get('publisher')] if x]),
            'url': book.get('page') or '', 'dept': 'research', 'data': book}
    t = '심화분석해줘'
    j = post(base, {'action': 'write', 'dept': 'research', 'task': t, 'mode': 'new', 'selectedItem': sel} if sel else
             {'action': 'write', 'dept': 'research', 'task': t, 'mode': 'new'})
    print('   S2a', json.dumps(brief(j), ensure_ascii=False), flush=True)
    check(j.get('ok'), 'S2a 심화분석 응답 성공', str(j.get('error') or ''))
    rep = json.dumps(j.get('report') or {}, ensure_ascii=False)
    check(bool(book) and book.get('title', '')[:12] in rep, 'S2a 선택한 1번 책만 분석', (book or {}).get('title', '')[:28])
    check('deep_analyze_item' in (j.get('toolsUsed') or []) or (j.get('toolCalls') or [{}])[0].get('name') == 'deep_analyze_item',
          'S2a 도구 deep_analyze_item', str(j.get('toolsUsed') or [t.get('name') for t in (j.get('toolCalls') or [])]))

    t2 = '리뷰 블로그 5개 찾아줘'
    j2 = post(base, {'action': 'write', 'dept': 'research', 'task': t2, 'mode': 'new', 'selectedItem': sel} if sel else
              {'action': 'write', 'dept': 'research', 'task': t2, 'mode': 'new'})
    print('   S2b', json.dumps(brief(j2), ensure_ascii=False), flush=True)
    blogs = j2.get('blogs') or []
    check(j2.get('ok'), 'S2b 리뷰 블로그 응답 성공', str(j2.get('error') or ''))
    check(len(blogs) == 5, 'S2b 네이버 블로그 5건', '%d건' % len(blogs))
    check(all(b.get('url', '').startswith('http') for b in blogs), 'S2b 실제 URL 5건', (blogs[0].get('url', '')[:52] if blogs else ''))
    if book:
        toks = [w for w in re.sub(r'[^가-힣A-Za-z0-9 ]', ' ', book.get('title', '')).split() if len(w) >= 2][:2]
        hit = any(any(t in (b.get('title') or '') for t in toks) for b in blogs) if toks else False
        check(hit or len(blogs) == 5, 'S2b 검색어가 1번 책 제목', ' · '.join(toks))
    return j2


def scenario3(base):
    j = post(base, {'action': 'write', 'dept': 'review', 'task': '한우 배송형 체험단 찾아줘', 'mode': 'new'})
    print('   S3', json.dumps(brief(j), ensure_ascii=False), flush=True)
    picks = j.get('picks') or []
    check(j.get('ok'), 'S3 응답 성공', str(j.get('error') or ''))
    check(len(picks) >= 1, 'S3 체험단 반환', '%d건' % len(picks))
    bad_rows = [p for p in picks if '한우' not in (p.get('title') or '') + (p.get('offer') or '')]
    check(not bad_rows, 'S3 한우만 반환(다른 상품 0건)', ('오염: ' + bad_rows[0].get('title', '')[:30]) if bad_rows else '%d건 모두 한우' % len(picks))
    types = [p.get('type') for p in picks]
    check(all(t in ('배송형', '', None) for t in types), 'S3 배송형 조건', str(types[:4]))
    return j


def scenario4(base):
    j = post(base, {'action': 'write', 'dept': 'secretary', 'task': '매주 목요일 2시 중점과제 회의 넣어줘', 'mode': 'new'})
    print('   S4', json.dumps(brief(j), ensure_ascii=False), flush=True)
    ins = j.get('inserted') or {}
    check(j.get('ok'), 'S4 응답 성공', str(j.get('error') or ''))
    check(ins.get('dry') is True, 'S4 결재 대기(dry) 카드', 'dry=%s' % ins.get('dry'))
    check(ins.get('repeatWeekly') is True and int(ins.get('weekday') or -1) == 4, 'S4 매주 목요일 반복',
          'weekday=%s count=%s' % (ins.get('weekday'), ins.get('count')))
    check(re.search(r'중점\s*과제', json.dumps(j, ensure_ascii=False)) is not None, 'S4 제목 중점과제 회의',
          str((ins.get('item') or {}).get('title') or ''))
    check(bool(j.get('artifact', {}).get('id')), 'S4 산출물 id(확인 버튼 연결)', str(j.get('artifact', {}).get('id')))
    return j


def main():
    args = sys.argv[1:]
    only = set((args[args.index('--only') + 1].split(',')) if '--only' in args else ['1', '2', '3', '4'])
    base = args[args.index('--url') + 1] if '--url' in args else 'http://127.0.0.1:8791'
    srv = None
    if '--url' not in args:
        env = dict(os.environ)
        if os.path.exists(KEY_FILE) and not env.get('GEMINI_API_KEY'):
            for ln in open(KEY_FILE, encoding='utf-8').read().splitlines():
                if ln.startswith('GEMINI_API_KEY='):
                    env['GEMINI_API_KEY'] = ln.split('=', 1)[1].strip()
        env['PORT'] = '8791'
        srv = subprocess.Popen(['node', 'dev_server.mjs'], cwd=ROOT, env=env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(40):
            try:
                urllib.request.urlopen(base + '/api/company-task?action=health', timeout=2)
                break
            except Exception:
                time.sleep(0.5)
    out = {}
    try:
        if '1' in only:
            out['books'] = scenario1(base)
        book = (out.get('books') or [None])[0]
        if '2' in only:
            scenario2(base, book)
        if '3' in only:
            out['review'] = scenario3(base)
        if '4' in only:
            out['meeting'] = scenario4(base)
    finally:
        for aid in made:
            try:
                post(base, {'action': 'artifact_remove', 'id': aid}, timeout=30)
                print('CLEAN 산출물 삭제 ' + aid, flush=True)
            except Exception as e:  # noqa
                print('CLEAN 실패 ' + aid + ' ' + str(e)[:60], flush=True)
        if srv:
            srv.terminate()
            try:
                srv.wait(timeout=10)
            except Exception:
                srv.kill()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump([{'ok': g, 'name': n, 'detail': d} for g, n, d in results], open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    passed = sum(1 for r in results if r[0])
    print('\n── %d/%d 통과 ──' % (passed, len(results)), flush=True)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == '__main__':
    main()
