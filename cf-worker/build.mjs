import { build } from 'esbuild';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const RAW_BASE = 'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/data/';
const RAW_REPO = 'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/';
fs.mkdirSync(DATA_DIR, { recursive: true });

/* ── 빌드 시점 데이터 새로고침 ─────────────────────────────────────────────
   Vercel 은 빌드할 때 저장소의 public/data/*.json 을 함수에 넣었다.
   워커는 fs 가 없으므로 빌드할 때 원격(공개 저장소 raw)에서 최신본을 받아
   번들에 넣는다 — Vercel 빌드와 같은 시점 스냅샷이다. */
async function fetchJsonTo(name, relPath) {
  const target = path.join(DATA_DIR, name);
  /* ① 워크스페이스의 로컬 사본(sd_live/public/data)이 가장 최신이다 — 재스캔 직후 이 스크립트를 돌리기 때문.
     raw.githubusercontent 는 분기 캐시가 몇 분 늦게 따라와, 방금 커밋한 스캔 결과를 놓칠 수 있다(2026-12-07). */
  const localFirst = path.join(ROOT, '..', 'public', 'data', relPath);
  if (fs.existsSync(localFirst)) {
    try {
      const text = fs.readFileSync(localFirst, 'utf8');
      JSON.parse(text);
      fs.writeFileSync(target, text);
      console.log('  · data ' + name + ' ← 로컬 ' + localFirst + ' (' + text.length + ' bytes)');
      return;
    } catch (e) {
      console.log('  ! data ' + name + ' 로컬 사본 읽기 실패(' + e.message + ') → 원격 시도');
    }
  }
  const url = RAW_BASE + relPath + '?v=' + Date.now();   /* raw CDN 캐시 회피 */
  try {
    const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    JSON.parse(text);
    fs.writeFileSync(target, text);
    console.log('  · data ' + name + ' ← ' + url + ' (' + text.length + ' bytes)');
  } catch (e) {
    if (fs.existsSync(target)) {
      console.log('  ! data ' + name + ' fetch 실패(' + e.message + ') → 기존 캐시 사용');
    } else {
      const local = path.join(ROOT, '..', 'public', 'data', relPath);
      if (fs.existsSync(local)) {
        fs.copyFileSync(local, target);
        console.log('  ! data ' + name + ' 원격 실패 → 로컬 sd_live 사본 사용');
      } else {
        console.log('  !! data ' + name + ' 없음 (건너뜀)');
      }
    }
  }
}

const MODS_DIR = path.join(ROOT, '.data-mods');
fs.mkdirSync(MODS_DIR, { recursive: true });

/* 데이터 JSON 은 '등록 래퍼'를 거쳐 번들된다.
   래퍼는 파싱된 객체를 globalThis.__FOX_DATA__ 에 등록해 두어,
   워커가 런타임에 같은 객체를 제자리에서 갱신(최신 raw)할 수 있게 한다. */
function dataModuleSource(name) {
  return [
    "'use strict';",
    "const data = require('../data/" + name + "');",
    "const reg = (globalThis.__FOX_DATA__ || (globalThis.__FOX_DATA__ = { list: [] }));",
    "if (!reg.list.some((e) => e.name === " + JSON.stringify(name) + ")) reg.list.push({ name: " + JSON.stringify(name) + ", obj: data });",
    "module.exports = data;",
  ].join('\n');
}

const dataPlugin = {
  name: 'fox-data',
  setup(b) {
    b.onResolve({ filter: /public\/data\/[^/]+\.json$/ }, (args) => {
      const name = path.basename(args.path);
      const modPath = path.join(MODS_DIR, name.replace(/\.json$/, '') + '.cjs');
      fs.writeFileSync(modPath, dataModuleSource(name));
      return { path: modPath, namespace: 'file' };
    });
  },
};

const shimPlugin = {
  name: 'fox-node-shims',
  setup(b) {
    const map = {
      crypto: path.join(ROOT, 'src/shims/crypto.mjs'),
      https: path.join(ROOT, 'src/shims/https.mjs'),
      dns: path.join(ROOT, 'src/shims/dns.mjs'),
    };
    b.onResolve({ filter: /^(crypto|https|dns)$/ }, (args) => {
      if (args.importer.includes(path.join('src', 'shims'))) return undefined;
      return { path: map[args.path] };
    });
    b.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, external: true }));
  },
};

const targets = [
  ['last-dynamic-themes.json', 'last-dynamic-themes.json'],
  ['supply-latest.json', 'supply-latest.json'],
  ['theme-membership.json', 'theme-membership.json'],
  ['stockeasy_live_themes.json', 'stockeasy_live_themes.json'],
  ['rnzone-latest.json', 'rnzone-latest.json'],
  ['krx-warn-latest.json', 'krx-warn-latest.json'],
  ['kkangto-latest.json', 'kkangto-latest.json'],
  ['jongbe-latest.json', 'jongbe-latest.json'],
  ['namseok-summary.json', 'namseok-summary.json'],
  ['honginki-latest.json', 'honginki-latest.json'],
  ['bijoong-latest.json', 'bijoong-latest.json'],
  ['hamburger_base_cache.json', 'hamburger_base_cache.json'],
];

console.log('◆ 데이터 스냅샷');
for (const [name, rel] of targets) await fetchJsonTo(name, rel);

console.log('◆ 번들');
const result = await build({
  entryPoints: [path.join(ROOT, 'src/worker.cjs')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: path.join(ROOT, 'dist/index.mjs'),
  minify: true,
  legalComments: 'none',
  plugins: [dataPlugin, shimPlugin],
  logLevel: 'info',
  metafile: true,
});

fs.writeFileSync(path.join(ROOT, 'dist/meta.json'), JSON.stringify(result.metafile, null, 1));
const size = fs.statSync(path.join(ROOT, 'dist/index.mjs')).size;
console.log('◆ dist/index.mjs ' + (size / 1024 / 1024).toFixed(2) + ' MB');
