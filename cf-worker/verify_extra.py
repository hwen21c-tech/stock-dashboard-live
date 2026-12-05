import asyncio, json
from playwright.async_api import async_playwright
URLS=[('foxsignal-checker','https://hwen21c-tech.github.io/foxsignal-checker/'),
      ('work-dashboard','https://hwen21c-tech.github.io/work-dashboard/'),
      ('shorts-studio-pro','https://hwen21c-tech.github.io/shorts-studio-pro/'),
      ('aura-studio-pro','https://hwen21c-tech.github.io/aura-studio-pro/')]
async def run():
    out={}
    async with async_playwright() as p:
        b=await p.chromium.launch()
        for name,url in URLS:
            ctx=await b.new_context(viewport={'width':900,'height':1200}); page=await ctx.new_page()
            api=[]; errs=[]
            page.on('response', lambda r,api=api: api.append((r.status,r.url)) if ('workers.dev' in r.url or 'vercel.app' in r.url) else None)
            page.on('console', lambda m,errs=errs: errs.append(m.type+': '+m.text[:120]) if m.type in ('error','warning') else None)
            page.on('pageerror', lambda e,errs=errs: errs.append('pageerror: '+str(e)[:120]))
            try:
                await page.goto(url, wait_until='domcontentloaded', timeout=45000)
                await page.wait_for_timeout(9000)
                await page.screenshot(path=f'/workspace/sd_live/cf-worker/tmp/x_{name}.png')
            except Exception as e: errs.append('nav:'+str(e)[:150])
            out[name]={'api':[f'{s} {u[:100]}' for s,u in api][:8],'vercel':sum(1 for s,u in api if 'vercel.app' in u),'errs':errs[:5]}
            await ctx.close()
        await b.close()
    print(json.dumps(out,ensure_ascii=False,indent=1))
asyncio.run(run())
