import os, re, sys

ROOTS = ['/workspace/deploy_repo', '/workspace/sd_live/public']
PAT = re.compile(r'stock-dashboard-live-bice\.vercel\.app')

for root in ROOTS:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ('.git', 'node_modules')]
        for fn in filenames:
            if not fn.endswith(('.js', '.html', '.json', '.mjs', '.css')):
                continue
            p = os.path.join(dirpath, fn)
            try:
                if os.path.getsize(p) > 12 * 1024 * 1024:
                    continue
                txt = open(p, encoding='utf-8', errors='replace').read()
            except Exception:
                continue
            if 'stock-dashboard-live-bice' not in txt:
                continue
            hits = []
            for m in PAT.finditer(txt):
                s = max(0, m.start() - 70)
                e = min(len(txt), m.end() + 90)
                frag = txt[s:e].replace('\n', ' ')
                hits.append(frag)
            print('###', p.replace('/workspace/', ''), len(hits))
            for h in hits[:12]:
                print('   ', h)
