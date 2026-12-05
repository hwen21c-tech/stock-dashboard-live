import asyncio, json
from playwright.async_api import async_playwright
BASE='https://hwen21c-tech.github.io/stock-dashboard/'
async def run():
    out={}
    async with async_playwright() as p:
        b=await p.chromium.launch()
        ctx=await b.new_context(viewport={'width':412,'height':915}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page=await ctx.new_page()
        calls=[]; errs=[]
        page.on('response', lambda r: calls.append((r.status,r.url)) if 'workers.dev' in r.url else None)
        page.on('console', lambda m: errs.append(m.type+': '+m.text[:100]) if m.type=='error' else None)
        await page.goto(BASE+'index.html', wait_until='domcontentloaded', timeout=45000)
        await page.wait_for_timeout(12000)
        await page.screenshot(path='/workspace/sd_live/cf-worker/tmp/mobile_index.png')
        out['calls']=len(calls); out['ok']=sum(1 for s,_ in calls if s==200); out['errs']=errs[:5]
        await b.close()
    print(json.dumps(out,ensure_ascii=False))
asyncio.run(run())
