const HEADERS = ['測定日時 (JST)', '体重 (kg)', '体脂肪率 (%)', '腹囲 (cm)', '内臓脂肪レベル', '骨格筋率 (%)', '体年齢 (歳)', '基礎代謝 (kcal)', 'BMI', '記録ID'];
const FIELDS = ['timestamp', 'weight', 'bodyFat', 'waist', 'visceralFat', 'skeletalMuscle', 'bodyAge', 'restingMetabolism', 'bmi'];
const DATE_FORMAT = { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm:ss' };
const DAY_MS = 86400000;
const JST_OFFSET_MS = 9 * 3600000;
const MAX_BODY = 300000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ID = /^[\w-]{1,128}$/;
const KEY = /^[a-f0-9]{64}$/i;
const encoder = new TextEncoder();

function cors(env) {
  return { 'Access-Control-Allow-Origin': env.APP_ORIGIN, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store', Vary: 'Origin' };
}
function result(env, data, status = 200) {
  return Response.json(data, { status, headers: cors(env) });
}
function fail(env, code, status = 200) { return result(env, { ok: false, code }, status); }
function matches(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !KEY.test(a) || !KEY.test(b)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function boundedJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('body');
  let n = 0;
  let text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_BODY) { await reader.cancel(); throw new Error('body'); }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}
function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function pack(value) { return base64url(encoder.encode(JSON.stringify(value))); }
function rowFor(entry) {
  if (!entry || typeof entry.id !== 'string' || !ID.test(entry.id) || !Number.isSafeInteger(entry.timestamp)) return null;
  const d = new Date(entry.timestamp + JST_OFFSET_MS);
  if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 1900 || d.getUTCFullYear() > 9999) return null;
  if (FIELDS.some(field => field === 'waist' && entry[field] === undefined ? false : !Number.isFinite(entry[field]))) return null;
  return FIELDS.map(field => field === 'timestamp' ? 25569 + d.getTime() / DAY_MS : entry[field] ?? '');
}

function cellTag(id, field) {
  return `N("CoreMetrics:${id}:${field}")`;
}

function cellFormula(id, field, value) {
  const tag = cellTag(id, field);
  if (value === '') return `=T(${tag})`;
  // An integer mantissa avoids depending on the spreadsheet's decimal separator.
  const [mantissa, exponent] = value.toExponential().split('e');
  const decimals = mantissa.split('.')[1]?.length ?? 0;
  const power = Number(exponent) - decimals;
  const digits = mantissa.replace('.', '');
  const number = power === 0 ? digits : `${digits}*10^(${power})`;
  return `=${number}+${tag}`;
}

function legacyValueMatches(previous, value, field) {
  if ((previous ?? '') === value) return true;
  if (field !== 'timestamp') return false;
  const serial = typeof previous === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(previous)
    ? 25569 + Date.parse(previous.replace(' ', 'T') + 'Z') / DAY_MS
    : previous;
  return typeof serial === 'number' && Math.abs(serial - value) < 1e-8;
}

function appendRow(id, row, index) {
  const values = FIELDS.map((field, column) => ({
    userEnteredValue: { formulaValue: cellFormula(id, field, row[column]) },
    ...(field === 'timestamp' ? { userEnteredFormat: { numberFormat: DATE_FORMAT } } : {}),
  }));
  values.push({ userEnteredValue: { stringValue: id } });
  if (index !== undefined) values.unshift({ userEnteredValue: { numberValue: index } });
  return { values };
}

// Update only formulas marked with this record's ID. Their values and formats
// travel with the cells when a user sorts rows, so no row number is used here.
function editRequests(id, row, previous, tabId, shift) {
  const edits = [];
  for (const [column, field] of FIELDS.entries()) {
    const oldCell = previous[column + shift];
    const formula = cellFormula(id, field, row[column]);
    if (oldCell === formula || legacyValueMatches(oldCell, row[column], field)) continue;
    const tag = cellTag(id, field);
    if (typeof oldCell !== 'string' || !oldCell.startsWith('=')
      || (!oldCell.endsWith(`+${tag}`) && oldCell !== `=T(${tag})`)) return null;

    edits.push({
      id,
      request: { findReplace: {
        find: oldCell,
        replacement: formula,
        matchCase: true,
        matchEntireCell: true,
        includeFormulas: true,
        range: { sheetId: tabId, startRowIndex: 1, startColumnIndex: column + shift, endColumnIndex: column + shift + 1 },
      } },
    });
  }
  return edits;
}

export class Sync {
  constructor(_state, env) { this.env = env; this.last = Promise.resolve(); }
  async token() {
    if (this.access && this.until > Date.now() + 60000) return this.access;
    const { client_email, private_key } = JSON.parse(this.env.SHEETS_CREDENTIALS);
    if (typeof client_email !== 'string' || !client_email.endsWith('.iam.gserviceaccount.com')) throw new Error('credentials');
    const bytes = Uint8Array.from(atob(private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
    const signingKey = await crypto.subtle.importKey('pkcs8', bytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const now = Math.floor(Date.now() / 1000);
    const jwt = pack({ alg: 'RS256', typ: 'JWT' }) + '.' + pack({ iss: client_email, aud: TOKEN_URL, iat: now, exp: now + 3600,
      scope: 'https://www.googleapis.com/auth/spreadsheets' });
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signingKey, encoder.encode(jwt));
    const response = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt + '.' + base64url(sig)
    }), signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error('token');
    const payload = await response.json();
    if (typeof payload.access_token !== 'string' || !Number.isFinite(payload.expires_in)) throw new Error('token');
    this.access = payload.access_token;
    this.until = Date.now() + payload.expires_in * 1000;
    return this.access;
  }
  async sheets(path, body) {
    const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + this.env.SHEET_ID + path;
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + await this.token(), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) {
      if (response.status === 401) this.access = undefined;
      throw new Error('sheets');
    }
    return response.json();
  }
  async fetch(request) {
    const env = this.env;
    const tabId = Number(env.TAB_ID);
    if (!ID.test(env.SHEET_ID ?? '') || !/^\d+$/.test(env.TAB_ID ?? '') || !Number.isSafeInteger(tabId)) return fail(env, 'sheet');
    let p;
    try { p = await boundedJson(request); } catch { return fail(env, 'request'); }
    if (!matches(p?.key, env.SYNC_KEY)) return fail(env, 'key');
    if (p.action !== 'check' && p.action !== 'write') return fail(env, 'request');
    const isWrite = p.action === 'write';
    if (isWrite && (p.destination?.spreadsheetId !== env.SHEET_ID || p.destination?.tabId !== tabId)) return fail(env, 'destination');
    if (isWrite && (!Array.isArray(p.entries) || p.entries.length < 1 || p.entries.length > 200)) return fail(env, 'records');
    const entries = isWrite ? p.entries : [];
    const rows = entries.map(rowFor);
    if (rows.some(r => r === null) || new Set(entries.map(entry => entry.id)).size !== entries.length) return fail(env, 'records');
    if (this.waiting >= 8) return fail(env, 'busy');
    this.waiting = (this.waiting ?? 0) + 1;
    const next = this.last.then(async () => {
      const [meta, values] = await Promise.all([
        this.sheets('?fields=sheets(properties(sheetId,title))'),
        this.sheets('/values/' + encodeURIComponent(isWrite ? 'CoreMetrics!A:K' : 'CoreMetrics!A1:K1') + '?valueRenderOption=FORMULA')
      ]);
      if (!meta.sheets?.some(s => s.properties?.sheetId === tabId && s.properties?.title === 'CoreMetrics')) return fail(env, 'destination');
      const [headers, ...past] = values.values ?? [];
      const shift = headers?.[0] === 'index' ? 1 : 0;
      if (!HEADERS.every((h, i) => headers?.[i + shift] === h)) return fail(env, 'headers');
      const rejected = isWrite ? await this.writeRows(tabId, shift, past, entries, rows) : [];
      return result(env, {
        ok: true, spreadsheetId: env.SHEET_ID, tabId, written: rows.length - rejected.length, rejected, protocol: 2,
      });
    }).catch(() => fail(env, 'sheet')).finally(() => { this.waiting--; });
    this.last = next.then(() => undefined);
    return next;
  }

  async writeRows(tabId, shift, past, entries, rows) {
    const existing = new Map();
    for (const row of past) {
      const id = String(row[shift + HEADERS.length - 1] ?? '');
      if (ID.test(id)) existing.set(id, existing.has(id) ? null : row);
    }
    let index = past.reduce((max, row) => Number.isSafeInteger(row[0]) ? Math.max(max, row[0]) : max, -1);
    const edits = [];
    const append = [];
    const rejected = new Set();
    for (const [i, { id }] of entries.entries()) {
      if (!existing.has(id)) {
        append.push(appendRow(id, rows[i], shift ? ++index : undefined));
        continue;
      }
      const previous = existing.get(id);
      const changes = previous && editRequests(id, rows[i], previous, tabId, shift);
      if (changes) edits.push(...changes);
      else rejected.add(id);
    }

    const requests = edits.map(edit => edit.request);
    if (append.length) requests.push({
      appendCells: { sheetId: tabId, rows: append, fields: 'userEnteredValue,userEnteredFormat.numberFormat' },
    });
    if (requests.length > 0) {
      const { replies } = await this.sheets(':batchUpdate', { requests });
      for (const [i, { id }] of edits.entries()) {
        if (replies?.[i]?.findReplace?.formulasChanged !== 1) rejected.add(id);
      }
    }
    return [...rejected];
  }
}
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/sync' || url.search) return new Response(null, { status: 404 });
    if (!env.APP_ORIGIN || request.headers.get('Origin') !== env.APP_ORIGIN) return new Response(null, { status: 403 });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    return env.SYNC.get(env.SYNC.idFromName('only-destination')).fetch(request);
  }
};
