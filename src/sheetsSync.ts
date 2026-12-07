import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useMetricsStore } from './store/useMetricsStore';
import type { MetricEntry } from './store/useMetricsStore';

interface SheetsSettings {
  endpoint: string;
  key: string;
  startDate: string;
}

interface SheetDestination {
  spreadsheetId: string;
  tabId: number;
}

type SheetsConnection = SheetsSettings & SheetDestination;

interface SheetsSyncState {
  connection: SheetsConnection | null;
  acknowledged: Record<string, string>;
  sending: boolean;
  error: string | null;
}

export const useSheetsSyncStore = create<SheetsSyncState>()(persist(
  (): SheetsSyncState => ({ connection: null, acknowledged: {}, sending: false, error: null }),
  {
    name: 'coremetrics-sheets-connection',
    partialize: ({ connection, acknowledged }) => ({ connection, acknowledged }),
  }
));

const webAppUrl = /^https:\/\/script\.google\.com\/(?:a\/macros\/[-.\w]+\/|macros\/)s\/[\w-]+\/exec$/;
export const dedicatedWorkerUrl = 'https://coremetrics-sync.soramoyo-weather.workers.dev/sync';
const scriptErrors: Record<string, string> = {
  key: '接続キーを確認してください。',
  headers: 'CoreMetrics タブの見出しを確認してください。',
  records: '送信する記録に無効な値があります。',
  busy: 'シートが処理中です。しばらくすると再送します。',
  sheet: '書き込み先のシートと編集権限を確認してください。',
  destination: '接続先のタブが変わりました。設定を解除して接続し直してください。',
};

function sheetRecord(entry: MetricEntry): MetricEntry {
  const { id, timestamp, weight, bodyFat, waist, visceralFat, skeletalMuscle, bodyAge, restingMetabolism, bmi } = entry;
  return { id, timestamp, weight, bodyFat, waist, visceralFat, skeletalMuscle, bodyAge, restingMetabolism, bmi };
}

async function sendToSheet(
  settings: SheetsSettings,
  write?: { destination: SheetDestination; entries: MetricEntry[] }
): Promise<SheetDestination> {
  let response: Response;
  try {
    // 単純リクエストとして送り、Apps Script の応答で書き込みを確認する。
    response = await fetch(settings.endpoint, {
      method: 'POST',
      credentials: 'omit',
      body: JSON.stringify(write
        ? { key: settings.key, action: 'write', destination: write.destination, entries: write.entries.map(sheetRecord) }
        : { key: settings.key, action: 'check' }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error('シートに接続できません。通信状況とウェブアプリの公開設定を確認してください。');
  }

  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error('連携 URL と連携サービスの設定を確認してください。');
  }
  if (result.ok === false) {
    throw new Error(Object.hasOwn(scriptErrors, result.code) ? scriptErrors[result.code] : 'シートへの送信に失敗しました。');
  }
  if (result.ok !== true || typeof result.spreadsheetId !== 'string' || !/^[\w-]+$/.test(result.spreadsheetId)
    || !Number.isSafeInteger(result.tabId) || result.tabId < 0 || result.written !== (write?.entries.length ?? 0)) {
    throw new Error('CoreMetrics の連携スクリプトから応答を確認できませんでした。');
  }
  return { spreadsheetId: result.spreadsheetId, tabId: result.tabId };
}

export async function connectSheets(endpointValue: string, keyValue: string, startDate: string) {
  const endpoint = endpointValue.trim();
  const key = keyValue.trim();
  const isDedicatedWorker = endpoint === dedicatedWorkerUrl;
  if (!webAppUrl.test(endpoint) && !isDedicatedWorker) throw new Error('CoreMetrics 専用の連携 URL または Apps Script のウェブアプリ URL を入力してください。');
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('連携用の接続キーを入力してください。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isFinite(startTimestamp(startDate))) {
    throw new Error('同期開始日を入力してください。');
  }

  // This destination already contains the historical import. Baseline records already on this device.
  const acknowledged = isDedicatedWorker
    ? Object.fromEntries(useMetricsStore.getState().entries.map(entry => [entry.id, recordSignature(entry)]))
    : {};
  const settings = { endpoint, key, startDate };
  const destination = await sendToSheet(settings);
  useSheetsSyncStore.setState({ connection: { ...settings, ...destination }, acknowledged, error: null });
}

function startTimestamp(startDate: string) {
  return Date.parse(`${startDate}T00:00:00+09:00`);
}

function recordSignature(entry: MetricEntry) {
  return JSON.stringify(sheetRecord(entry));
}

export function pendingSheetEntries(
  entries: MetricEntry[],
  connection: SheetsConnection | null,
  acknowledged: Record<string, string>
) {
  if (!connection) return [];
  const start = startTimestamp(connection.startDate);
  return entries.filter(entry => entry.timestamp >= start && acknowledged[entry.id] !== recordSignature(entry));
}

export async function syncPendingSheetEntries() {
  const { connection, acknowledged, sending } = useSheetsSyncStore.getState();
  if (!connection || sending || !navigator.onLine) return;
  if (pendingSheetEntries(useMetricsStore.getState().entries, connection, acknowledged).length === 0) return;

  useSheetsSyncStore.setState({ sending: true, error: null });
  try {
    while (useSheetsSyncStore.getState().connection === connection) {
      const state = useSheetsSyncStore.getState();
      const batch = pendingSheetEntries(useMetricsStore.getState().entries, connection, state.acknowledged)
        .slice(-200).reverse();
      if (batch.length === 0) break;

      const { spreadsheetId, tabId } = connection;
      const destination = await sendToSheet(connection, { destination: { spreadsheetId, tabId }, entries: batch });
      if (destination.spreadsheetId !== connection.spreadsheetId || destination.tabId !== connection.tabId) {
        throw new Error('接続先のタブが変わりました。設定を解除して接続し直してください。');
      }
      if (useSheetsSyncStore.getState().connection === connection) {
        const sent = Object.fromEntries(batch.map(entry => [entry.id, recordSignature(entry)]));
        useSheetsSyncStore.setState({ acknowledged: { ...state.acknowledged, ...sent } });
      }
    }
  } catch (error) {
    useSheetsSyncStore.setState({ error: error instanceof Error ? error.message : 'シートへの送信に失敗しました。' });
  } finally {
    useSheetsSyncStore.setState({ sending: false });
  }
}
