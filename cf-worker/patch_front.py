import os, re, sys

ROOTS = ['/workspace/deploy_repo', '/workspace/sd_live/public']
HOST = 'https://stock-dashboard-live-bice.vercel.app'
WORKERS = 'https://fox-api.hwen21c.workers.dev'
PAGES = 'https://hwen21c-tech.github.io/stock-dashboard'

# 순서 중요: 구체적인 규칙을 먼저 적용한다.
RULES = [
    (HOST + '/api/', WORKERS + '/api/'),
    (HOST + '/data/', PAGES + '/data/'),
    ('href="' + HOST + '/"', 'href="' + PAGES + '/"'),
    ('\\"' + HOST + '/\\"', '\\"' + PAGES + '/\\"'),
    ("href='" + HOST + "/'", "href='" + PAGES + "/'"),
]

# 정적 페이지·오디오 링크는 그대로 둔다(워커는 /api 만 서빙).
KEEP_SUFFIX = ('/content-v2.html', '/pokemon-battle.html', '/audio/')

dry = '--apply' not in sys.argv

budget = {}
for root in ROOTS:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ('.git', 'node_modules')]
        for fn in filenames:
            if not fn.endswith(('.js', '.html', '.json', '.mjs')):
                continue
            p = os.path.join(dirpath, fn)
            try:
                if os.path.getsize(p) > 12 * 1024 * 1024:
                    continue
                txt = open(p, encoding='utf-8').read()
            except Exception:
                continue
            if 'stock-dashboard-live-bice' not in txt:
                continue
            orig = txt
            for a, b in RULES:
                txt = txt.replace(a, b)

            # 남은 bare origin → 워커 (단, 정적 페이지/오디오 suffix 는 보존)
            out = []
            i = 0
            kept = 0
            while True:
                j = txt.find(HOST, i)
                if j < 0:
                    out.append(txt[i:])
                    break
                out.append(txt[i:j])
                tail = txt[j + len(HOST):]
                if any(tail.startswith(s) for s in KEEP_SUFFIX):
                    out.append(HOST)
                    kept += 1
                else:
                    out.append(WORKERS)
                i = j + len(HOST)
            txt = ''.join(out)
            if txt != orig:
                n = orig.count('stock-dashboard-live-bice') - txt.count('stock-dashboard-live-bice')
                budget[p] = (n, kept)
                if not dry:
                    open(p, 'w', encoding='utf-8').write(txt)

for p, (n, kept) in sorted(budget.items()):
    print(('APPLY ' if not dry else 'DRY   ') + p.replace('/workspace/', '') + f'  changed={n} kept_static={kept}')
print('files:', len(budget), 'mode:', 'apply' if not dry else 'dry')
