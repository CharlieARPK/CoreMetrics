import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('dedicated setup checks the relay, skips existing entries, and sends each fresh save once', async () => {
  const v = await createServer({ configFile: false, server: { middlewareMode: true, watch: null }, appType: 'custom' });
  const origFetch = globalThis.fetch;
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => mem.get(key) ?? null, setItem: (key, value) => mem.set(key, value), removeItem: key => mem.delete(key),
  } });
  const sent = [];
  try {
    const m = await v.ssrLoadModule('/src/sheetsSync.ts');
    const { useMetricsStore } = await v.ssrLoadModule('/src/store/useMetricsStore.ts');
    const fake = { timestamp: Date.parse('2026-01-01T09:00:00+09:00'), weight: 70, bodyFat: 21, skeletalMuscle: 33, bmi: 23, restingMetabolism: 1600, bodyAge: 35, visceralFat: 6 };
    useMetricsStore.getState().restoreData([{ ...fake, id: 'already-imported' }], {});
    globalThis.fetch = async (url, opts) => {
      assert.equal(url, m.dedicatedWorkerUrl);
      assert.equal(opts.credentials, 'omit');
      const payload = JSON.parse(opts.body);
      sent.push(payload);
      return Response.json({ ok: true, spreadsheetId: 'mock-sheet', tabId: 1, written: payload.entries?.length ?? 0 });
    };
    await assert.rejects(m.connectSheets('https://coremetrics-sync.fake.workers.dev/sync', 'a'.repeat(64), '2026-01-01'));
    await m.connectSheets(m.dedicatedWorkerUrl, 'a'.repeat(64), '2026-01-01');
    await m.syncPendingSheetEntries();
    assert.deepEqual(sent.map(r => r.action), ['check']);
    useMetricsStore.getState().addEntry({ ...fake, timestamp: fake.timestamp + 60000 });
    await m.syncPendingSheetEntries();
    await m.syncPendingSheetEntries();
    assert.deepEqual(sent.map(r => r.action), ['check','write']);
    assert.equal(sent[1].entries.length, 1);
    assert.notEqual(sent[1].entries[0].id,'already-imported');
  } finally {
    globalThis.fetch = origFetch;
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
    else delete globalThis.navigator;
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage);
    else delete globalThis.localStorage;
    await v.close();
  }
});
