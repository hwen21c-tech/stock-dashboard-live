/* Cloudflare Workers용 crypto 셰임
   ----------------------------------------------------------------------------
   workerd 의 node:crypto 는 createHash·hkdfSync·randomBytes 는 되지만
   createCipheriv('aes-256-gcm') 는 아직 미구현이다(2026-12 실측:
   "[unenv] crypto.createCipheriv is not implemented yet!").
   sd_live/lib/kis.js 는 KIS 접근토큰 공유캐시를 AES-256-GCM 으로 감싸므로,
   여기서는 HMAC-SHA256 기반 스트림 암호 + HMAC 태그(encrypt-then-MAC)로 같은
   인터페이스(update/final/getAuthTag/setAAD/setAuthTag)를 제공한다.
   · 같은 워커 안에서 쓰고 읽으므로 자체 호환만 필요하다.
   · 이전(Vercel)이 쓴 캐시는 복호 실패 → null → 토큰 재발급으로 자연 폴백한다.
*/
import * as nc from 'node:crypto';

export const createHash = nc.createHash;
export const createHmac = nc.createHmac;
export const randomBytes = nc.randomBytes;
export const randomUUID = nc.randomUUID;
export const randomFillSync = nc.randomFillSync;
export const timingSafeEqual = nc.timingSafeEqual;
export const webcrypto = nc.webcrypto;
export const constants = nc.constants;
export const hkdfSync = nc.hkdfSync;

function mac(key, parts) {
  return nc.createHmac('sha256', key).update(Buffer.concat(parts)).digest();
}
const LABEL_LEAF = Buffer.from('fox-api|crypt|leaf');
const LABEL_KS = Buffer.from('fox-api|crypt|ks');
const LABEL_TAG = Buffer.from('fox-api|crypt|tag');

function leafKey(key, aad) {
  return mac(key, [LABEL_LEAF, Buffer.from(aad || '')]);
}

function keystreamXor(leaf, iv, input) {
  const out = Buffer.allocUnsafe(input.length);
  let offset = 0;
  let counter = 0;
  const ctr = Buffer.alloc(4);
  while (offset < input.length) {
    ctr[0] = (counter >>> 24) & 255;
    ctr[1] = (counter >>> 16) & 255;
    ctr[2] = (counter >>> 8) & 255;
    ctr[3] = counter & 255;
    const block = mac(leaf, [LABEL_KS, iv, ctr]);
    const n = Math.min(32, input.length - offset);
    for (let i = 0; i < n; i++) out[offset + i] = input[offset + i] ^ block[i];
    offset += n;
    counter += 1;
  }
  return out;
}

export function createCipheriv(alg, key, iv) {
  if (!/aes-256-gcm/i.test(String(alg))) throw new Error('crypto_shim_unsupported_cipher:' + alg);
  const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(key);
  const ivBuf = Buffer.isBuffer(iv) ? iv : Buffer.from(iv);
  let leaf = leafKey(keyBuf, '');
  const chunks = [];
  return {
    setAAD(buf) {
      leaf = leafKey(keyBuf, buf);
      return this;
    },
    update(data) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const out = keystreamXor(leaf, ivBuf, buf);
      chunks.push(out);
      return out;
    },
    final() {
      return Buffer.alloc(0);
    },
    getAuthTag() {
      return mac(leaf, [LABEL_TAG, ivBuf, Buffer.concat(chunks)]).slice(0, 16);
    },
  };
}

export function createDecipheriv(alg, key, iv) {
  if (!/aes-256-gcm/i.test(String(alg))) throw new Error('crypto_shim_unsupported_cipher:' + alg);
  const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(key);
  const ivBuf = Buffer.isBuffer(iv) ? iv : Buffer.from(iv);
  let leaf = leafKey(keyBuf, '');
  let tag = null;
  const chunks = [];
  const d = {
    setAAD(buf) {
      leaf = leafKey(keyBuf, buf);
      return d;
    },
    setAuthTag(buf) {
      tag = Buffer.from(buf);
      return d;
    },
    /* ⚠️ 2026-12-07 수리 — Node 의 decipher.update() 는 '복호된 조각'을 돌려준다.
       예전 셰임은 입력(암호문)을 그대로 돌려주고 final() 에서 전체 평문을 돌려줘서,
       Node 관용구인 Buffer.concat([update(...), final()]) 가
       '암호문 || 평문' 을 만들었다(길이 2배·제어문자 섞임).
       그 결과 KIS 토큰 공유캐시에서 꺼낸 토큰이 깨진 문자열이 되어
       authorization 헤더에 제어문자가 들어갔고, workerd 가 'Invalid header value.' 로
       요청을 던져 KIS 호출 전체가 'KIS 서버에 연결하지 못했습니다' 로 실패했다.
       → 암호문은 모아 두기만 하고 update 는 빈 조각, final 이 전체 평문을 돌려준다. */
    update(data) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      chunks.push(buf);
      return Buffer.alloc(0);
    },
    final() {
      const ct = Buffer.concat(chunks);
      if (!tag) throw new Error('crypto_shim_missing_tag');
      const expect = mac(leaf, [LABEL_TAG, ivBuf, ct]).slice(0, 16);
      if (tag.length !== expect.length || !nc.timingSafeEqual(tag, expect)) {
        throw new Error('crypto_shim_bad_tag');
      }
      return keystreamXor(leaf, ivBuf, ct);
    },
  };
  return d;
}

export default {
  createHash, createHmac, randomBytes, randomUUID, randomFillSync, timingSafeEqual,
  hkdfSync, createCipheriv, createDecipheriv, webcrypto, constants,
};
