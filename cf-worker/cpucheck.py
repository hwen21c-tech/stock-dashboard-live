import json, os, subprocess, datetime

def load_env():
    vals = {}
    for line in open('/workspace/.env.cloudflare.local'):
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals

env = load_env()
acc = env['CLOUDFLARE_ACCOUNT_ID']
tok = env['CLOUDFLARE_API_TOKEN']
now = datetime.datetime.utcnow()
since = (now - datetime.timedelta(days=1)).strftime('%Y-%m-%d')
until = (now + datetime.timedelta(days=1)).strftime('%Y-%m-%d')
q = """
query($acc:String!,$since:Time!,$until:Time!){
  viewer{accounts(filter:{accountTag:$acc}){
    workersInvocationsAdaptive(filter:{date_geq:$since,date_leq:$until,scriptName:"fox-api"},limit:100,orderBy:[datetime_ASC]){
      sum{requests,errors,subrequests}
      quantiles{cpuTimeP50,cpuTimeP99,cpuTimeP999}
      dimensions{datetime,scriptName}
    }
  }}
}
"""
payload = json.dumps({'query': q, 'variables': {'acc': acc, 'since': since, 'until': until}})
res = subprocess.run(['curl', '-s', '-X', 'POST', 'https://api.cloudflare.com/client/v4/graphql',
                      '-H', 'Authorization: Bearer ' + tok, '-H', 'Content-Type: application/json',
                      '--data-binary', payload], capture_output=True, text=True)
data = json.loads(res.stdout)
rows = (((data.get('data') or {}).get('viewer') or {}).get('accounts') or [{}])[0].get('workersInvocationsAdaptive') or []
if not rows:
    print(json.dumps(data)[:800])
for r in rows:
    s = r['sum']
    qq = r.get('quantiles') or {}
    print(r['dimensions']['datetime'], 'req=', s['requests'], 'err=', s['errors'],
          'p50=', round(qq.get('cpuTimeP50') or 0, 2), 'p99=', round(qq.get('cpuTimeP99') or 0, 2),
          'sub=', s.get('subrequests'))
