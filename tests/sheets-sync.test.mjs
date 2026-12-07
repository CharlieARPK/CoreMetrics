import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const script = readFileSync(new URL('../public/coremetrics-sheets.gs', import.meta.url), 'utf8');
const headers = ['測定日時 (JST)', '体重 (kg)', '体脂肪率 (%)', '腹囲 (cm)', '内臓脂肪レベル',
  '骨格筋率 (%)', '体年齢 (歳)', '基礎代謝 (kcal)', 'BMI', '記録ID'];
const key = 'fixture-not-a-secret';
const entry = { timestamp: Date.parse('2026-12-07T00:00:00Z'), weight: 80, bodyFat: 24,
  visceralFat: 10, skeletalMuscle: 33, bodyAge: 40, restingMetabolism: 1790, bmi: 26, id: 'new-id' };

function makeScript(data) {
  const formats = [];
  let maxRows = 3;
  const sheet = {
    getSheetId: () => 73, getLastRow: () => data.length, getMaxColumns: () => 26,
    getMaxRows: () => maxRows, insertRowsAfter: (_, extra) => { maxRows += extra; },
    setFrozenRows: () => {},
    getRange(row, col, height, width) {
      return {
        getValues: () => Array.from({ length: height }, (_, r) =>
          Array.from({ length: width }, (_, c) => data[row + r - 1]?.[col + c - 1] ?? '')),
        setValues: (rows) => rows.forEach((values, r) => values.forEach((value, c) => {
          (data[row + r - 1] ??= [])[col + c - 1] = value;
        })),
        setNumberFormat: (format) => formats.push([row, col, format]),
      };
    },
  };
  const properties = new Map([['COREMETRICS_KEY', key], ['COREMETRICS_SHEET_ID', 'fixture-sheet']]);
  const spreadsheet = { getSheetByName: () => sheet, getId: () => 'fixture-sheet' };
  const ctx = vm.createContext({
    console: { log: () => {} },
    SpreadsheetApp: { openById: () => spreadsheet, getActiveSpreadsheet: () => spreadsheet, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (name) => properties.get(name), setProperties: (items) =>
        Object.entries(items).forEach(([name, value]) => properties.set(name, value)),
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (str) => ({
      setMimeType: () => JSON.parse(str),
    }) },
  });
  vm.runInContext(script, ctx);
  return {
    formats, setup: () => ctx.setupCoreMetrics(),
    post: (payload) => ctx.doPost({ postData: { contents: JSON.stringify({ key, ...payload }) } }),
  };
}
const write = (entries) => ({ action: 'write', destination: { spreadsheetId: 'fixture-sheet', tabId: 73 }, entries });

test('syncs to imported header, preserves index/history, handles retries and edits, and rejects wrong credentials', () => {
  const historic = [137, '2026-12-06 09:00:00', 81, 25, '', 11, 32, 41, 1780, 26.4, 'old-id'];
  const data = [['index', ...headers], [...historic]];
  const f = makeScript(data);
  f.setup();
  assert.ok(f.formats.some(([r, c, format]) => r === 2 && c === 2 && format.startsWith('yyyy')));
  assert.deepEqual(f.post({ action: 'check' }), { ok: true, tabId: 73, spreadsheetId: 'fixture-sheet', written: 0 });
  assert.equal(f.post({ ...write([entry]), key: 'wrong' }).code, 'key');
  assert.equal(f.post({ ...write([entry]), destination: { spreadsheetId: 'fixture-sheet', tabId: 74 } }).code, 'destination');
  assert.equal(data.length, 2);
  assert.equal(f.post(write([entry])).written, 1);
  assert.equal(f.post(write([entry])).written, 1);
  assert.equal(f.post(write([{ ...entry, weight: 79.5 }])).written, 1);
  assert.deepEqual(data[1], historic);
  assert.equal(data.length, 3);
  assert.equal(data[2][0], 138);
  assert.equal(data[2][1], 46363.375);
  assert.equal(data[2][2], 79.5);
  assert.equal(data[2][10], 'new-id');
});

test('continues to support the original 10-column header', () => {
  const data = [[...headers]];
  const f = makeScript(data);
  f.setup();
  assert.equal(f.post(write([entry])).written, 1);
  assert.equal(data[1].length, 10);
  assert.equal(data[1][1], 80);
  assert.equal(data[1][9], 'new-id');
});
