import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { connectSheets, dedicatedWorkerUrl, pendingSheetEntries, syncPendingSheetEntries, useSheetsSyncStore } from '../sheetsSync';
import { useMetricsStore } from '../store/useMetricsStore';

export default function SheetsSync() {
  const { connection, acknowledged, recoveryPending, sending, error } = useSheetsSyncStore();
  const entries = useMetricsStore(state => state.entries);
  const [endpoint, setEndpoint] = useState(dedicatedWorkerUrl);
  const [key, setKey] = useState('');
  const [startDate, setStartDate] = useState(() => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10));
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    const stopEntries = useMetricsStore.subscribe((state, previous) => {
      if (state.entries !== previous.entries) void syncPendingSheetEntries();
    });
    const stopConnection = useSheetsSyncStore.subscribe((state, previous) => {
      if (state.connection !== previous.connection) void syncPendingSheetEntries();
    });
    const retryTimer = window.setInterval(syncPendingSheetEntries, 60000);
    window.addEventListener('online', syncPendingSheetEntries);
    void syncPendingSheetEntries();
    return () => {
      stopEntries();
      stopConnection();
      window.clearInterval(retryTimer);
      window.removeEventListener('online', syncPendingSheetEntries);
    };
  }, []);

  const pendingCount = useMemo(
    () => pendingSheetEntries(entries, connection, acknowledged).length,
    [entries, connection, acknowledged]
  );
  const awaitingRecovery = recoveryPending && pendingSheetEntries(entries, connection, {}).length > pendingCount;

  const handleConnect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setConnecting(true);
    setConnectionError('');
    try {
      await connectSheets(endpoint, key, startDate);
      setEndpoint(dedicatedWorkerUrl);
      setKey('');
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : 'シートに接続できませんでした。');
    } finally {
      setConnecting(false);
    }
  };

  return (
    <details className="glass-panel sheets-panel">
      <summary>
        Google スプレッドシート連携
        {connection && (
          <span className="sheets-status" role="status">
            {sending ? '送信中' : pendingCount > 0 ? `未送信 ${pendingCount}件` : awaitingRecovery ? '再送確認待ち' : '接続済み'}
          </span>
        )}
      </summary>
      {connection ? (
        <div className="sheets-content">
          <p className="form-hint">同期開始日 {connection.startDate}（日本時間）</p>
          <a
            href={`https://docs.google.com/spreadsheets/d/${connection.spreadsheetId}/edit#gid=${connection.tabId}`}
            target="_blank"
            rel="noreferrer"
          >
            連携先の CoreMetrics タブを開く
          </a>
          {error && <p className="sheets-error" role="status">{error}</p>}
          <div className="sheets-actions">
            {(pendingCount > 0 || awaitingRecovery) && (
              <button type="button" className="btn btn-primary" disabled={sending} onClick={() => void syncPendingSheetEntries()}>
                再送する
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={sending}
              onClick={() => useSheetsSyncStore.setState({ connection: null, acknowledged: {}, recoveryPending: false, error: null })}
            >
              連携を解除
            </button>
          </div>
        </div>
      ) : (
        <form className="sheets-content" onSubmit={handleConnect}>
          <p className="form-hint">開始日以降の記録を送ります。すでに端末に保存した未送信の記録も含まれます。</p>
          <details className="sheets-instructions">
            <summary>初回の設定手順</summary>
            <p>専用の連携 URL は入力済みです。接続キーと同期開始日を確認して接続します。</p>
            <details><summary>従来の Apps Script 連携の手順</summary>
            <ol>
              <li>
                連携先のシートで「拡張機能 → Apps Script」を開き、
                <a href={`${import.meta.env.BASE_URL}coremetrics-sheets.gs`} download>連携スクリプト</a>
                の内容を貼り付けて保存します。
              </li>
              <li><code>setupCoreMetrics</code> を実行し、Google の権限を許可して、実行ログの接続キーを控えます。</li>
              <li>「デプロイ → 新しいデプロイ → ウェブアプリ」で、実行ユーザーを「自分」、アクセスできるユーザーを「全員」にし、ウェブアプリ URL を控えます。</li>
              <li>下の欄に URL・接続キー・同期開始日を入力します。シート自体の共有は「制限付き」のままで使えます。接続キーは他の人に共有しないでください。</li>
            </ol>
            </details>
          </details>
          <div>
            <label className="form-label" htmlFor="sheets-endpoint">連携 URL</label>
            <input id="sheets-endpoint" className="form-input" type="url" value={endpoint} onChange={event => setEndpoint(event.target.value)} required />
          </div>
          <div>
            <label className="form-label" htmlFor="sheets-key">接続キー</label>
            <input id="sheets-key" className="form-input" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} required />
          </div>
          <div>
            <label className="form-label" htmlFor="sheets-start">同期開始日（日本時間）</label>
            <input id="sheets-start" className="form-input" type="date" value={startDate} onChange={event => setStartDate(event.target.value)} required />
          </div>
          {connectionError && <p className="sheets-error" role="alert">{connectionError}</p>}
          <button type="submit" className="btn btn-primary" disabled={connecting}>
            {connecting ? '確認中…' : '接続して同期'}
          </button>
        </form>
      )}
    </details>
  );
}
