import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { Sync } from '../worker/index.mjs';

const env = { APP_ORIGIN:'https://charliearpk.github.io', SHEET_ID:'single-file', TAB_ID:'7', SYNC_KEY:'a'.repeat(64) };
const headers = ['index','測定日時 (JST)','体重 (kg)','体脂肪率 (%)','腹囲 (cm)','内臓脂肪レベル','骨格筋率 (%)','体年齢 (歳)','基礎代謝 (kcal)','BMI','記録ID'];
const entry = { id:'test-1',timestamp:Date.parse('2026-12-07T01:02:00Z'),weight:80,bodyFat:25,visceralFat:5,skeletalMuscle:32,bodyAge:38,restingMetabolism:1720,bmi:26 };
const write = { key:env.SYNC_KEY, action:'write', destination:{spreadsheetId:'single-file',tabId:7}, entries:[entry] };
const request = (body, origin=env.APP_ORIGIN) => new Request('https://coremetrics-sync.example.workers.dev/sync', { method:'POST', headers:{ Origin:origin }, body:JSON.stringify(body) });

class MockSync extends Sync {
  constructor() { super(null, env); this.rows = [headers, [0, 'before', 81, 25, '', 5, 31, 39, 1710, 26, 'historical']]; this.writes = 0; }
  async sheets(path, body) {
    if (path.startsWith('?')) return {sheets:[{properties:{title:'CoreMetrics',sheetId:7}}]};
    if (path.startsWith('/values/')) return { values:structuredClone(this.rows) };
    assert.equal(path, ':batchUpdate'); this.writes++;
    const values = item => item.values.map(c => c.userEnteredValue.numberValue ?? c.userEnteredValue.stringValue);
    for (const action of body.requests) {
      if (action.updateCells) {
        const patch = action.updateCells;
        assert.equal(patch.start.sheetId,7);
        this.rows[patch.start.rowIndex].splice(patch.start.columnIndex,10,...values(patch.rows[0]));
      } else {
        assert.equal(action.appendCells.sheetId,7);
        this.rows.push(...action.appendCells.rows.map(values));
      }
    }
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
  assert.deepEqual(await response.json(),{ok:true,spreadsheetId:'single-file',tabId:7,written:0});
  const answers = await Promise.all([fetch(request(write)),fetch(request(write))]);
  for (const result of answers) assert.equal((await result.json()).written,1);
  assert.equal(s.rows.length,3);
  assert.deepEqual(s.rows[2],[1,'2026-12-07 10:02:00',80,25,'',5,32,38,1720,26,'test-1']);
  assert.equal(s.rows[1][10],'historical');
  await fetch(request({...write,entries:[{...entry,id:'historical',weight:77}]}));
  assert.equal(s.rows.length,3);
  assert.equal(s.rows[1][0],0);
  assert.equal(s.rows[1][2],77);
});
