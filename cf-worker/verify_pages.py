"""GitHub Pages 실서버 ↔ Cloudflare Workers(fox-api) 연결 검증.
   · 각 페이지를 실제로 열어 /api/* 호출을 가로채 상태·CORS·콘솔 오류를 기록한다.
   · 옛 Vercel 호스트로 나가는 요청이 남아 있으면 실패로 표시한다.
"""
import asyncio, json, sys, time
from playwright.async_api import async_playwright

BASE = 'https://hwen21c-tech.github.io/stock-dashboard/'
PAGES = [
    ('index', BASE + 'index.html', 12000),
    ('preview-content-v2', BASE + 'preview-content-v2.html', 16000),
    ('fox-company', BASE + 'fox-company.html', 14000),
    ('fox-note', BASE + 'fox-note.html', 12000),
    ('checker', BASE + 'checker.html', 12000),
    ('preview-bijoong', BASE + 'preview-bijoong.html', 9000),
    ('preview-honginki', BASE + 'preview-honginki.html', 9000),
    ('study-3d', BASE + 'study-3d.html', 9000),
    ('deals', BASE + 'deals.html', 9000),
    ('picks', BASE + 'picks.html', 9000),
]

async def run():
    report = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        for name, url, wait_ms in PAGES:
            ctx = await browser.new_context(viewport={'width': 900, 'height': 1400}, device_scale_factor=1)
            page = await ctx.new_page()
            api = []
            console = []
            page.on('console', lambda m: console.append(m.type + ': ' + m.text[:180]))
            page.on('pageerror', lambda e: console.append('pageerror: ' + str(e)[:180]))

            async def on_response(resp):
                u = resp.url
                if '/api/' in u or 'workers.dev' in u or 'vercel.app' in u:
                    kind = 'workers' if 'fox-api.hwen21c.workers.dev' in u else ('vercel' if 'vercel.app' in u else 'other')
                    if 'hwen21c-tech.github.io/stock-dashboard/api/' in u:
                        kind = 'pages_api_404'
                    try:
                        body = await resp.text()
                        ln = len(body)
                        head = body[:90].replace('\n', ' ')
                    except Exception:
                        ln, head = -1, '(binary)'
                    api.append({'kind': kind, 'status': resp.status, 'url': u.split('?')[0], 'len': ln, 'head': head})

            page.on('response', lambda r: asyncio.create_task(on_response(r)))
            try:
                await page.goto(url, wait_until='domcontentloaded', timeout=45000)
                await page.wait_for_timeout(wait_ms)
                # 체커·관제탑은 스크롤/탭 상호작용 없이 초기 로드만 본다
                shot = f'/workspace/sd_live/cf-worker/tmp/live_{name}.png'
                await page.screenshot(path=shot, full_page=False)
            except Exception as e:
                console.append('nav-error: ' + str(e)[:200])
                shot = None
            vercel_hits = [a for a in api if a['kind'] == 'vercel']
            pagesapi_hits = [a for a in api if a['kind'] == 'pages_api_404']
            workers_hits = [a for a in api if a['kind'] == 'workers']
            report[name] = {
                'url': url,
                'shot': shot,
                'workers_requests': len(workers_hits),
                'workers_200': sum(1 for a in workers_hits if a['status'] == 200),
                'workers_status': sorted({a['status'] for a in workers_hits}),
                'vercel_requests': len(vercel_hits),
                'pages_api_hits': [{'s': a['status'], 'u': a['url'][:120]} for a in pagesapi_hits[:6]],
                'sample': [{'s': a['status'], 'u': a['url'].replace('https://fox-api.hwen21c.workers.dev', ''), 'len': a['len'], 'head': a['head']} for a in workers_hits[:8]],
                'cors_or_api_errors': [c for c in console if ('CORS' in c or 'Failed to fetch' in c or 'net::ERR' in c or 'pageerror' in c)][:8],
                'console_sample': console[:10],
            }
            await ctx.close()
        await browser.close()
    print(json.dumps(report, ensure_ascii=False, indent=1))

asyncio.run(run())
