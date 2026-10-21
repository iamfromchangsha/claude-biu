// Netease Cloud Music web API client — Node built-ins only.
// Ported faithfully from NeteaseCloudMusicApi/util/crypto.js.
const crypto = require('node:crypto');

const IV = Buffer.from('0102030405060708');
const PRESET_KEY = Buffer.from('0CoJUm6Qyw8W8jud');
const LINUXAPI_KEY = Buffer.from('rFgB&h#%2?^eDg:Q');
const EAPI_KEY = 'e82ckenh8dichen8';
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB\n-----END PUBLIC KEY-----';

const BASE = 'https://music.163.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function aesEncrypt(buffer, mode, key, iv) {
  const cipher = crypto.createCipheriv('aes-128-' + mode, key, iv);
  return Buffer.concat([cipher.update(buffer), cipher.final()]);
}

function rsaEncrypt(buffer, key) {
  const padded = Buffer.concat([Buffer.alloc(128 - buffer.length), buffer]);
  return crypto.publicEncrypt({ key, padding: crypto.constants.RSA_NO_PADDING }, padded);
}

function weapi(object) {
  const text = JSON.stringify(object);
  const secretKey = crypto.randomBytes(16).map((n) => BASE62.charAt(n % 62).charCodeAt());
  return {
    params: aesEncrypt(
      Buffer.from(aesEncrypt(Buffer.from(text), 'cbc', PRESET_KEY, IV).toString('base64')),
      'cbc', secretKey, IV,
    ).toString('base64'),
    encSecKey: rsaEncrypt(secretKey.reverse(), PUBLIC_KEY).toString('hex'),
  };
}

function eapi(url, object) {
  const text = typeof object === 'object' ? JSON.stringify(object) : object;
  const message = `nobody${url}use${text}md5forencrypt`;
  const digest = crypto.createHash('md5').update(message).digest('hex');
  const data = `${url}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  return { params: aesEncrypt(Buffer.from(data), 'ecb', EAPI_KEY, '').toString('hex').toUpperCase() };
}

function linuxapi(object) {
  return {
    eparams: aesEncrypt(Buffer.from(JSON.stringify(object)), 'ecb', LINUXAPI_KEY, '').toString('hex').toUpperCase(),
  };
}

function eapiDecrypt(buffer) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', EAPI_KEY, '');
  return Buffer.concat([decipher.update(buffer), decipher.final()]);
}

function cookieString(cookie) {
  if (!cookie) return '';
  if (typeof cookie === 'string') return cookie;
  return Object.entries(cookie).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * @param {string} pathname  e.g. '/weapi/v3/playlist/detail'
 * @param {object} opts
 *   params  – request parameters
 *   cookie  – cookie string or object (MUSIC_U for login)
 *   crypto  – 'weapi' (default) | 'eapi' | 'linuxapi' | 'api' (plain form)
 *   method  – 'POST' (default) | 'GET'
 */
async function request(pathname, opts = {}) {
  const { params = {}, cookie, crypto: mode = 'weapi', timeout = 20000, method = 'POST', base = BASE } = opts;
  const headers = {
    'User-Agent': UA,
    'Referer': 'https://music.163.com/',
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': '*/*',
    'Origin': 'https://music.163.com',
  };
  const ck = cookieString(cookie);
  if (ck) headers.Cookie = ck;

  const url = base + pathname;
  let body = undefined;
  if (method === 'GET') {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) q.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    return fetchJson(url + '?' + q.toString(), { method: 'GET', headers, timeout });
  }
  if (mode === 'weapi') {
    const enc = weapi(params);
    body = `params=${encodeURIComponent(enc.params)}&encSecKey=${encodeURIComponent(enc.encSecKey)}`;
  } else if (mode === 'eapi') {
    body = `params=${eapi(pathname, params).params}`;
  } else if (mode === 'linuxapi') {
    body = `eparams=${encodeURIComponent(linuxapi(params).eparams)}`;
  } else {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    body = form.toString();
  }
  return fetchJson(url, { method, headers, body, timeout });
}

async function fetchJson(url, { method, headers, body, timeout }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { method, headers, body, signal: ctrl.signal });
    const text = await res.text();
    try { return JSON.parse(text); } catch { return { code: -2, message: `HTTP ${res.status} non-json`, raw: text.slice(0, 300) }; }
  } catch (e) {
    return { code: -1, message: e.name === 'AbortError' ? 'timeout' : String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  request, weapi, eapi, linuxapi, eapiDecrypt, cookieString, BASE, UA,
};
