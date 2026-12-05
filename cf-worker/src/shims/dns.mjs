/* Cloudflare Workers용 dns 셰임
   ----------------------------------------------------------------------------
   sd_live/api/content-ai.js 는 사진·페이지 프록시의 SSRF 방어를 위해
   dns.promises.lookup(host, { all:true }) 로 실제 IP 를 확인한다.
   workerd 에는 raw DNS 가 없으므로 Cloudflare DoH(JSON) 로 같은 정보를 얻는다.
   · A/AAAA 레코드가 하나도 없으면 기존 코드가 '주소를 찾지 못했습니다' 로 처리한다.
*/

async function doh(name, type) {
  const url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type;
  const res = await fetch(url, { headers: { accept: 'application/dns-json' } });
  if (!res.ok) throw new Error('doh_' + res.status);
  const j = await res.json();
  const answers = Array.isArray(j.Answer) ? j.Answer : [];
  // CNAME 체인 뒤의 A/AAAA 만 취한다 (type 1 = A, 28 = AAAA)
  return answers
    .filter((a) => (type === 'A' ? a.type === 1 : a.type === 28))
    .map((a) => ({ address: String(a.data || ''), family: type === 'A' ? 4 : 6 }))
    .filter((a) => a.address);
}

const promises = {
  async lookup(host, opts) {
    const name = String(host || '').trim();
    if (!name) throw new Error('dns_lookup_empty');
    const out = [];
    try {
      out.push(...(await doh(name, 'A')));
    } catch (_) {}
    if (!out.length) {
      try {
        out.push(...(await doh(name, 'AAAA')));
      } catch (_) {}
    }
    if (!out.length) {
      const err = new Error('getaddrinfo ENOTFOUND ' + name);
      err.code = 'ENOTFOUND';
      throw err;
    }
    if (opts && opts.all) return out;
    return out[0];
  },
  async resolve(host) {
    const rows = await promises.lookup(host, { all: true });
    return rows.map((r) => r.address);
  },
  async resolve4(host) {
    return (await doh(String(host), 'A')).map((r) => r.address);
  },
  async resolve6(host) {
    return (await doh(String(host), 'AAAA')).map((r) => r.address);
  },
};

export { promises };
export default { promises };
