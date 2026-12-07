const TAB_NAME = 'CoreMetrics';
const COLUMNS = [
  ['timestamp', '測定日時 (JST)'],
  ['weight', '体重 (kg)'],
  ['bodyFat', '体脂肪率 (%)'],
  ['waist', '腹囲 (cm)'],
  ['visceralFat', '内臓脂肪レベル'],
  ['skeletalMuscle', '骨格筋率 (%)'],
  ['bodyAge', '体年齢 (歳)'],
  ['restingMetabolism', '基礎代謝 (kcal)'],
  ['bmi', 'BMI'],
  ['id', '記録ID'],
];
const ID_COLUMN = COLUMNS.length;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

// 対象のスプレッドシートにバインドしたエディタで一度実行する。
function setupCoreMetrics() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('対象のシートから Apps Script を開いてください。');

  const sheet = spreadsheet.getSheetByName(TAB_NAME) || spreadsheet.insertSheet(TAB_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS.map(([, header]) => header)]);
  }
  const layout = coreMetricsLayout_(sheet);
  if (!layout) {
    throw new Error('CoreMetrics タブの1行目が連携用の見出しと一致しません。');
  }

  sheet.setFrozenRows(1);
  sheet.getRange(2, layout.firstColumn, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sheet.getRange(2, layout.idColumn, sheet.getMaxRows() - 1, 1).setNumberFormat('@');

  const properties = PropertiesService.getScriptProperties();
  const key = properties.getProperty('COREMETRICS_KEY')
    || (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  properties.setProperties({
    COREMETRICS_KEY: key,
    COREMETRICS_SHEET_ID: spreadsheet.getId(),
  });
  console.log('CoreMetrics 接続キー: ' + key);
}

function coreMetricsLayout_(sheet) {
  if (!sheet || sheet.getMaxColumns() < COLUMNS.length) return null;
  const width = Math.min(COLUMNS.length + 1, sheet.getMaxColumns());
  const [headers] = sheet.getRange(1, 1, 1, width).getValues();
  const indexed = headers[0] === 'index';
  const offset = indexed ? 1 : 0;
  if (!COLUMNS.every(([, header], index) => headers[index + offset] === header)) return null;
  return { indexed, firstColumn: offset + 1, idColumn: offset + ID_COLUMN };
}

function jsonResponse_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function recordToRow_(entry) {
  if (!entry || typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) return null;
  if (!Number.isSafeInteger(entry.timestamp) || !Number.isFinite(new Date(entry.timestamp).getTime())) return null;
  for (const [field] of COLUMNS.slice(1, -1)) {
    if (field === 'waist' && entry.waist === undefined) continue;
    if (!Number.isFinite(entry[field])) return null;
  }

  // シート全体のタイムゾーン設定を変えずに日本時間の日時セルを作る。
  const localDateSerial = 25569 + (entry.timestamp + 9 * 3600000) / 86400000;
  return COLUMNS.map(([field]) => field === 'timestamp' ? localDateSerial : entry[field] ?? '');
}

function doPost(event) {
  let request;
  try {
    const contents = event.postData.contents;
    if (contents.length > 300000) return jsonResponse_({ ok: false, code: 'records' });
    request = JSON.parse(contents);
  } catch {
    return jsonResponse_({ ok: false, code: 'request' });
  }

  const properties = PropertiesService.getScriptProperties();
  const key = properties.getProperty('COREMETRICS_KEY');
  const spreadsheetId = properties.getProperty('COREMETRICS_SHEET_ID');
  if (!key || !spreadsheetId || request?.key !== key) {
    return jsonResponse_({ ok: false, code: 'key' });
  }

  let rows = [];
  if (request.action === 'write') {
    if (request.destination?.spreadsheetId !== spreadsheetId) {
      return jsonResponse_({ ok: false, code: 'destination' });
    }
    if (!Array.isArray(request.entries) || request.entries.length === 0 || request.entries.length > 200) {
      return jsonResponse_({ ok: false, code: 'records' });
    }
    rows = request.entries.map(recordToRow_);
    if (rows.some(row => row === null)) return jsonResponse_({ ok: false, code: 'records' });
  } else if (request.action !== 'check') {
    return jsonResponse_({ ok: false, code: 'request' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return jsonResponse_({ ok: false, code: 'busy' });
  try {
    const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(TAB_NAME);
    const layout = coreMetricsLayout_(sheet);
    if (!layout) return jsonResponse_({ ok: false, code: 'headers' });
    if (rows.length > 0) {
      if (request.destination.tabId !== sheet.getSheetId()) {
        return jsonResponse_({ ok: false, code: 'destination' });
      }
      writeCoreMetricsRows_(sheet, rows, layout);
      SpreadsheetApp.flush();
    }
    return jsonResponse_({ ok: true, spreadsheetId, tabId: sheet.getSheetId(), written: rows.length });
  } catch {
    return jsonResponse_({ ok: false, code: 'sheet' });
  } finally {
    lock.releaseLock();
  }
}

function writeCoreMetricsRows_(sheet, rows, layout) {
  const lastRow = sheet.getLastRow();
  const ids = lastRow > 1 ? sheet.getRange(2, layout.idColumn, lastRow - 1, 1).getValues() : [];
  const existing = new Map(ids.map(([id], index) => [String(id), index + 2]));
  const toAdd = [];
  for (const [id, row] of new Map(rows.map(row => [row[ID_COLUMN - 1], row]))) {
    const rowNumber = existing.get(id);
    if (rowNumber) {
      // Never overwrite the existing index or any unrelated columns.
      sheet.getRange(rowNumber, layout.firstColumn, 1, COLUMNS.length).setValues([row]);
    } else {
      toAdd.push(row);
    }
  }
  if (toAdd.length === 0) return;

  const extraRows = lastRow + toAdd.length - sheet.getMaxRows();
  if (extraRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extraRows);
  sheet.getRange(lastRow + 1, layout.firstColumn, toAdd.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sheet.getRange(lastRow + 1, layout.idColumn, toAdd.length, 1).setNumberFormat('@');
  if (layout.indexed) {
    const indexes = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 1).getValues() : [];
    const maxIndex = indexes.reduce((max, [value]) =>
      Number.isSafeInteger(value) && value >= 0 ? Math.max(max, value) : max, -1);
    // Store the index and measurement in one write.
    sheet.getRange(lastRow + 1, 1, toAdd.length, COLUMNS.length + 1)
      .setValues(toAdd.map((row, index) => [maxIndex + 1 + index, ...row]));
  } else {
    sheet.getRange(lastRow + 1, 1, toAdd.length, COLUMNS.length).setValues(toAdd);
  }
}
