import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { Sync } from '../worker/index.mjs';

const env = { APP_ORIGIN:'https://charliearpk.github.io', SHEET_ID:'single-file', TAB_ID:'7', SYNC_KEY:'a'.repeat(64) };
const headers = ['index','測定日時 (JST)','体重 (kg)','体脂肪率 (%)','腹囲 (cm)','内臓脂肪レベル','骨格筋率 (%)','体年齢 (歳)','基礎代謝 (kcal)','BMI','記録ID'];
const entry = { id:'test-1',timestamp:Date.parse('2026-12-07T01:02:00Z'),weight:80,bodyFat:25,visceralFat:5,skeletalMuscle:32,bodyAge:38,restingMetabolism:1720,bmi:26 };
const imported = { ...entry, id:'historical', timestamp:Date.parse('2026-12-06T01:02:00Z'), weight:81, bodyFat:25, skeletalMuscle:31, bodyAge:39, restingMetabolism:1710 };
const write = { key:env.SYNC_KEY, action:'write', destination:{spreadsheetId:'single-file',tabId:7}, entries:[entry] };
const request = (body, origin=env.APP_ORIGIN) => new Request('https://coremetrics-sync.example.workers.dev/sync', { method:'POST', headers:{ Origin:origin }, body:JSON.stringify(body) });

class MockSync extends Sync {
  constructor() {
    super(null, env);
    this.rows = [headers, [0, '2026-12-06 10:02:00', 81, 25, '', 5, 31, 39, 1710, 26, 'historical']];
    this.writes = 0;
    this.appended = [];
  }
  async sheets(path, body) {
    if (path.startsWith('?')) return {sheets:[{properties:{title:'CoreMetrics',sheetId:7}}]};
    if (path.startsWith('/values/')) {
      assert.match(path, /valueRenderOption=FORMULA/);
      return { values:structuredClone(this.rows) };
    }
    assert.equal(path, ':batchUpdate'); this.writes++;
    if (this.sortBeforeWrite) {
      this.rows.splice(1, this.rows.length - 1, ...this.rows.slice(1).reverse());
      this.sortBeforeWrite = false;
    }
    const replies = [];
    for (const action of body.requests) {
      if (action.findReplace) {
        const { find, replacement, range, matchCase, includeFormulas, matchEntireCell } = action.findReplace;
        assert.ok(matchCase && includeFormulas && matchEntireCell);
        assert.equal(range.sheetId, 7);
        assert.equal(range.endRowIndex, undefined);
        let changed = 0;
        for (const row of this.rows.slice(range.startRowIndex)) {
          if (row[range.startColumnIndex] === find) {
            row[range.startColumnIndex] = replacement;
            changed++;
          }
        }
        replies.push({findReplace: {formulasChanged: changed}});
      } else if (action.appendCells) {
        assert.equal(action.appendCells.sheetId,7);
        this.appended.push(...action.appendCells.rows);
        this.rows.push(...action.appendCells.rows.map(({ values }) => values.map(({ userEnteredValue: val }) =>
          val.numberValue ?? val.stringValue ?? val.formulaValue)));
        replies.push({});
      } else {
        assert.fail('Sync must never write using a cached row number');
      }
    }
    return { replies };
  }
}
const edge = backend => ({ ...env, SYNC:{idFromName:n=>n,get:()=>backend} });
test('incorrect key/origin/destination and invalid rows never write', async () => {
  const s = new MockSync();
  const fetch = q => worker.fetch(q, edge(s));
  assert.equal((await fetch(request(write,'https://example.org'))).status,403);
  for (const [payload,expected] of [
    [{...write,key:'b'.repeat(64)},'key'],
    [{...write,destination:{spreadsheetId:'other',tabId:7}},'destination'],
    [{...write,entries:[{...entry,weight:'=formula'}]},'records'],
    [{...write,entries:[{...entry,id:'=formula'}]},'records'],
    [{...write,pad:'!'.repeat(300001)},'request']
  ]) assert.deepEqual(await (await fetch(request(payload))).json(),{ok:false,code:expected});
  assert.equal(s.writes,0);
});
test('check discloses no measurements and valid concurrent retries upsert exactly one row', async () => {
  const s = new MockSync();
  const fetch = q => worker.fetch(q, edge(s));
  const response = await fetch(request({action:'check',key:env.SYNC_KEY}));
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{ok:true,spreadsheetId:'single-file',tabId:7,written:0,rejected:[],protocol:2});
  const answers = await Promise.all([fetch(request(write)),fetch(request(write))]);
  for (const result of answers) assert.equal((await result.json()).written,1);
  assert.equal(s.rows.length,3);
  assert.equal(s.writes,1);
  const date = s.appended[0].values[1];
  assert.deepEqual(date.userEnteredFormat?.numberFormat, {type:'DATE_TIME',pattern:'yyyy-mm-dd hh:mm:ss'});
  const [, mantissa, exponent] = date.userEnteredValue.formulaValue.match(/^=(\d+)\*10\^\((-?\d+)\)\+N\("CoreMetrics:test-1:timestamp"\)$/);
  assert.ok(Math.abs(Number(mantissa) * 10 ** Number(exponent) - (25569 + Date.parse('2026-12-07T10:02:00Z') / 86400000)) < 1e-8);
  assert.equal(s.rows[2][10], 'test-1');
  assert.equal(s.rows[1][10],'historical');
});

test('editing follows a record when the sheet is sorted between the read and write', async () => {
  const s = new MockSync();
  const fetch = q => worker.fetch(q, edge(s));
  await fetch(request(write));
  const old = [...s.rows[1]];
  s.sortBeforeWrite = true;
  const response = await fetch(request({...write,entries:[{...entry,weight:77,waist:87}]}));
  assert.equal((await response.json()).written, 1);
  assert.equal(s.rows.length,3);
  assert.deepEqual(s.rows[2], old);
  assert.equal(s.rows[1][10], 'test-1');
  assert.equal(s.rows[1][2], '=77+N("CoreMetrics:test-1:weight")');
  assert.equal(s.rows[1][4], '=87+N("CoreMetrics:test-1:waist")');
});

test('acknowledges exact legacy matches without writing and isolates unsafe edits from new records', async () => {
  const s = new MockSync();
  const fetch = q => worker.fetch(q, edge(s));
  assert.equal((await (await fetch(request({...write,entries:[imported]}))).json()).written, 1);
  assert.equal(s.writes, 0);
  const old = [...s.rows[1]];
  const response = await fetch(request({...write,entries:[{...imported,weight:77},entry]}));
  assert.deepEqual(await response.json(), {ok:true, spreadsheetId:'single-file', tabId:7, written:1, rejected:['historical'], protocol:2});
  assert.deepEqual(s.rows[1], old);
  assert.equal(s.rows[2][10], 'test-1');
});
