import { useRef, useState } from 'react';
import { useMetricsStore } from './store/useMetricsStore';
import type { MetricEntry } from './store/useMetricsStore';
import MetricsChart from './components/MetricsChart';
import SheetsSync from './components/SheetsSync';
import { calculateBmi, getMetricInputColor, HEIGHT_CM, metricGoals } from './metrics';
import type { GoalMetric } from './metrics';

const goalMetrics: GoalMetric[] = ['weight', 'bodyFat', 'waist'];

const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const getRemainingGoalProgress = (metric: 'bodyFat' | 'waist', latest: number, target: number) => {
  // 測定値は0.1刻み。未満の目標では基準値と同じ値を達成としない。
  const targetTenths = target * 10;
  const highestAchievingTenths = metricGoals[metric].strict
    ? Math.ceil(targetTenths) - 1
    : Math.floor(targetTenths);
  const remaining = Math.max(1, Math.ceil(latest * 10) - highestAchievingTenths) / 10;
  const unit = metric === 'bodyFat' ? 'ポイント' : 'cm';
  return `目標まであと ${remaining.toFixed(1)} ${unit}`;
};

interface CoreMetricsBackup {
  format: 'coremetrics-backup';
  version: 1;
  exportedAt: string;
  data: {
    entries: MetricEntry[];
    targetWeight: number | null;
    targetBodyFat?: number;
    targetWaist?: number;
  };
}

const isMetricEntry = (value: unknown): value is MetricEntry => {
  if (!value || typeof value !== 'object') return false;

  const entry = value as Record<string, unknown>;
  const numberFields = [
    'timestamp',
    'weight',
    'bodyFat',
    'skeletalMuscle',
    'bmi',
    'restingMetabolism',
    'bodyAge',
    'visceralFat',
  ];

  return typeof entry.id === 'string'
    && entry.id.length > 0
    && numberFields.every(
      (field) => typeof entry[field] === 'number' && Number.isFinite(entry[field])
    )
    && (entry.waist === undefined
      || (typeof entry.waist === 'number' && Number.isFinite(entry.waist)));
};

const isCoreMetricsBackup = (value: unknown): value is CoreMetricsBackup => {
  if (!value || typeof value !== 'object') return false;

  const backup = value as Record<string, unknown>;
  if (backup.format !== 'coremetrics-backup' || backup.version !== 1) return false;
  if (typeof backup.exportedAt !== 'string' || Number.isNaN(Date.parse(backup.exportedAt))) return false;
  if (!backup.data || typeof backup.data !== 'object') return false;

  const data = backup.data as Record<string, unknown>;
  const validTarget = data.targetWeight === null
    || (typeof data.targetWeight === 'number' && Number.isFinite(data.targetWeight));

  return Array.isArray(data.entries)
    && data.entries.every(isMetricEntry)
    && validTarget
    && (data.targetBodyFat === undefined || (isPositiveNumber(data.targetBodyFat) && data.targetBodyFat <= 100))
    && (data.targetWaist === undefined || isPositiveNumber(data.targetWaist));
};

function App() {
  const { entries, targetWeight, targetBodyFat, targetWaist, setGoal, addEntry, updateEntry, deleteEntry, restoreData } = useMetricsStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<GoalMetric | null>(null);
  const [tempTarget, setTempTarget] = useState('');
  const [displayCount, setDisplayCount] = useState(10);
  const importInputRef = useRef<HTMLInputElement>(null);
  const goals = { targetWeight, targetBodyFat, targetWaist };
  const latestWaist = entries.find(entry => entry.waist !== undefined)?.waist;

  const handleExport = () => {
    const backup = {
      format: 'coremetrics-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: {
        entries,
        ...goals,
      },
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const localDate = new Date();
    localDate.setMinutes(localDate.getMinutes() - localDate.getTimezoneOffset());

    link.href = url;
    link.download = `coremetrics-backup-${localDate.toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isCoreMetricsBackup(parsed)) {
        window.alert('CoreMetricsの有効なバックアップファイルではありません。');
        return;
      }

      const confirmed = window.confirm(
        `現在の${entries.length}件の記録を、バックアップの${parsed.data.entries.length}件で置き換えます。\nこの操作を続けますか？`
      );
      if (!confirmed) return;

      const { entries: restoredEntries, targetWeight, targetBodyFat, targetWaist } = parsed.data;
      restoreData(restoredEntries, { targetWeight, targetBodyFat, targetWaist });
      setDisplayCount(10);
      setEditingId(null);
      setEditingTarget(null);
      window.alert(`${parsed.data.entries.length}件の記録を復元しました。`);
    } catch {
      window.alert('ファイルを読み込めませんでした。JSONバックアップを選択してください。');
    } finally {
      event.target.value = '';
    }
  };

  const handleSaveTarget = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = Number(tempTarget);
    if (editingTarget && isPositiveNumber(value)) {
      setGoal(editingTarget, value);
      setEditingTarget(null);
    }
  };

  const getDistanceToTarget = () => {
    if (!targetWeight || entries.length === 0) return null;
    const latestWeight = entries[0].weight;
    const diff = latestWeight - targetWeight;
    if (diff > 0) {
      return `目標まであと ${diff.toFixed(1)} kg`;
    } else if (diff < 0) {
      return `目標を ${Math.abs(diff).toFixed(1)} kg クリア！`;
    } else {
      return `目標体重クリア！🎉`;
    }
  };

  const getLocalNow = () => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  };

  const getLocalDateString = (timestamp: number) => {
    const now = new Date(timestamp);
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  };

  const [formData, setFormData] = useState({
    date: getLocalNow(),
    weight: '',
    waist: '',
    bodyFat: '',
    visceralFat: '',
    skeletalMuscle: '',
    bodyAge: '',
    restingMetabolism: ''
  });

  const latestEntry = entries.length > 0 ? entries[0] : null;
  const weight = Number(formData.weight);
  const bmi = Number.isFinite(weight) && weight > 0
    ? calculateBmi(weight).toFixed(1)
    : '';

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    const newEntry = {
      timestamp: new Date(formData.date).getTime(),
      weight: Number(formData.weight) || 0,
      waist: formData.waist === '' ? undefined : Number(formData.waist),
      bodyFat: Number(formData.bodyFat) || 0,
      visceralFat: Number(formData.visceralFat) || 0,
      skeletalMuscle: Number(formData.skeletalMuscle) || 0,
      bodyAge: Number(formData.bodyAge) || 0,
      restingMetabolism: Number(formData.restingMetabolism) || 0,
      bmi: Number(bmi),
    };

    if (editingId) {
      updateEntry(editingId, newEntry);
      setEditingId(null);
    } else {
      addEntry(newEntry);
    }
    
    setFormData({
      date: getLocalNow(),
      weight: '',
      waist: '',
      bodyFat: '',
      visceralFat: '',
      skeletalMuscle: '',
      bodyAge: '',
      restingMetabolism: ''
    });
  };

  const handleEdit = (entry: MetricEntry) => {
    setEditingId(entry.id);
    setFormData({
      date: getLocalDateString(entry.timestamp),
      weight: String(entry.weight),
      waist: entry.waist === undefined ? '' : String(entry.waist),
      bodyFat: String(entry.bodyFat),
      visceralFat: String(entry.visceralFat),
      skeletalMuscle: String(entry.skeletalMuscle),
      bodyAge: String(entry.bodyAge),
      restingMetabolism: String(entry.restingMetabolism)
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setFormData({
      date: getLocalNow(),
      weight: '',
      waist: '',
      bodyFat: '',
      visceralFat: '',
      skeletalMuscle: '',
      bodyAge: '',
      restingMetabolism: ''
    });
  };

  const formatDate = (timestamp: number) => {
    const d = new Date(timestamp);
    return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  return (
    <div className="container animate-fade-in">
      <header className="app-header">
        <h1 className="app-title">CoreMetrics</h1>
        <p className="app-subtitle">Omron HBF-214-W Data Logger</p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExport}
            style={{ width: 'auto' }}
          >
            データをエクスポート
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImport}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            className="btn"
            onClick={() => importInputRef.current?.click()}
            style={{ background: 'rgba(255,255,255,0.7)', color: 'var(--primary-dark)', border: '1px solid var(--glass-border)' }}
          >
            データをインポート
          </button>
        </div>
      </header>

      <main>
        <section className="glass-panel goals-panel" aria-labelledby="goals-title">
          <h2 id="goals-title" className="metrics-chart-heading">目標値</h2>
          <div className="goals-grid">
            {goalMetrics.map(metric => {
              const { field, label, unit, strict } = metricGoals[metric];
              const target = goals[field];
              const latest = metric === 'waist' ? latestWaist : entries[0]?.[metric];
              const achieved = target !== null && latest !== undefined
                && (strict ? latest < target : latest <= target);
              let progress: string | null = null;
              if (metric === 'weight') progress = getDistanceToTarget();
              else if (latest === undefined) progress = '記録なし';
              else if (achieved) progress = '達成';
              else if (target !== null) progress = getRemainingGoalProgress(metric, latest, target);

              return (
                <div className="goal-card" key={metric}>
                  <h3>{label}</h3>
                  <div className="goal-value">
                    {target ? (
                      <>{target}<span className="goal-unit">{unit === '%' ? '' : ' '}{unit}{strict && '未満'}</span></>
                    ) : '未設定'}
                  </div>
                  {progress && <p className="goal-status" data-achieved={achieved}>{progress}</p>}
                  <button
                    type="button"
                    className="goal-edit"
                    aria-label={`${label}の目標を設定`}
                    aria-expanded={editingTarget === metric}
                    onClick={() => {
                      setTempTarget(target === null ? '' : String(target));
                      setEditingTarget(metric);
                    }}
                  >
                    設定
                  </button>
                </div>
              );
            })}
          </div>
          {editingTarget && (
            <form className="goal-form" onSubmit={handleSaveTarget}>
              <label className="form-label" htmlFor="goal-value">
                {metricGoals[editingTarget].label}の目標 ({metricGoals[editingTarget].unit})
              </label>
              <input
                id="goal-value"
                type="number"
                min="0.1"
                max={editingTarget === 'bodyFat' ? 100 : undefined}
                step="any"
                className="form-input"
                value={tempTarget}
                onChange={event => setTempTarget(event.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary">保存</button>
              <button type="button" className="btn" onClick={() => setEditingTarget(null)}>取消</button>
            </form>
          )}
        </section>

        <section className="glass-panel" style={{ padding: '2rem', marginBottom: '2rem' }}>
          <h2 style={{ marginBottom: '1.5rem', fontSize: '1.25rem', color: 'var(--primary-dark)' }}>
            {editingId ? '記録の修正' : '新規記録'}
          </h2>
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label" htmlFor="date">測定日時</label>
              <input type="datetime-local" id="date" name="date" className="form-input" value={formData.date} onChange={handleChange} required />
            </div>

            <div className="metric-input-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="weight">体重 (kg)</label>
                <input type="number" step="0.1" min="0.1" id="weight" name="weight" className="form-input" style={{ backgroundColor: getMetricInputColor('weight', formData.weight) }} value={formData.weight} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.weight) : "0.0"} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="bmi">BMI</label>
                <input type="number" step="0.1" id="bmi" name="bmi" className="form-input" style={{ backgroundColor: getMetricInputColor('bmi', bmi) }} value={bmi} placeholder="自動計算" readOnly aria-describedby="bmi-help" />
                <p id="bmi-help" className="form-hint">身長{HEIGHT_CM}cmで自動計算</p>
              </div>
            </div>

            <div className="metric-input-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="bodyFat">体脂肪率 (%)</label>
                <input type="number" step="0.1" id="bodyFat" name="bodyFat" className="form-input" style={{ backgroundColor: getMetricInputColor('bodyFat', formData.bodyFat) }} value={formData.bodyFat} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.bodyFat) : "0.0"} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="visceralFat">内臓脂肪レベル</label>
                <input type="number" id="visceralFat" name="visceralFat" className="form-input" style={{ backgroundColor: getMetricInputColor('visceralFat', formData.visceralFat) }} value={formData.visceralFat} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.visceralFat) : "0"} required />
              </div>
            </div>

            <div className="metric-input-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="skeletalMuscle">骨格筋率 (%)</label>
                <input type="number" step="0.1" id="skeletalMuscle" name="skeletalMuscle" className="form-input" style={{ backgroundColor: getMetricInputColor('skeletalMuscle', formData.skeletalMuscle) }} value={formData.skeletalMuscle} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.skeletalMuscle) : "0.0"} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="bodyAge">体年齢 (才)</label>
                <input type="number" id="bodyAge" name="bodyAge" className="form-input" style={{ backgroundColor: getMetricInputColor('bodyAge', formData.bodyAge) }} value={formData.bodyAge} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.bodyAge) : "0"} required />
              </div>
            </div>

            <div className="metric-input-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="restingMetabolism">基礎代謝 (kcal)</label>
                <input type="number" id="restingMetabolism" name="restingMetabolism" className="form-input" style={{ backgroundColor: getMetricInputColor('restingMetabolism', formData.restingMetabolism) }} value={formData.restingMetabolism} onChange={handleChange} placeholder={latestEntry ? String(latestEntry.restingMetabolism) : "0"} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="waist">腹囲 (cm)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  id="waist"
                  name="waist"
                  className="form-input"
                  style={{ backgroundColor: getMetricInputColor('waist', formData.waist) }}
                  value={formData.waist}
                  onChange={handleChange}
                  placeholder={latestEntry?.waist === undefined ? "未測定" : String(latestEntry.waist)}
                  required
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
              <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                {editingId ? '更新する' : '保存する'}
              </button>
              {editingId && (
                <button type="button" onClick={cancelEdit} className="btn" style={{ background: 'rgba(255,255,255,0.7)', color: 'var(--text-main)', border: '1px solid var(--glass-border)' }}>
                  キャンセル
                </button>
              )}
            </div>
          </form>
        </section>

        <SheetsSync />
        <MetricsChart />

        {entries.length > 0 && (
          <section className="glass-panel" style={{ padding: '2rem' }}>
            <h2 style={{ marginBottom: '1.5rem', fontSize: '1.25rem', color: 'var(--primary-dark)' }}>最近の記録</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {entries.slice(0, displayCount).map(entry => (
                <div key={entry.id} style={{ 
                  background: 'rgba(255,255,255,0.4)', 
                  padding: '1rem', 
                  borderRadius: '12px',
                  position: 'relative'
                }}>
                  <div style={{ position: 'absolute', top: '0.5rem', right: '0.5rem', display: 'flex', gap: '0.5rem' }}>
                    <button 
                      onClick={() => handleEdit(entry)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', padding: '0.25rem', opacity: 0.7 }}
                      title="編集"
                    >
                      ✏️
                    </button>
                    <button 
                      onClick={() => deleteEntry(entry.id)}
                      style={{ background: 'none', border: 'none', color: '#ff5252', cursor: 'pointer', fontSize: '1.2rem', padding: '0.25rem', opacity: 0.8 }}
                      title="削除"
                    >
                      &times;
                    </button>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>{formatDate(entry.timestamp)}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                    <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--primary-dark)' }}>
                      {entry.weight} <span style={{ fontSize: '0.9rem', fontWeight: 'normal' }}>kg</span>
                    </div>
                    <div style={{ fontSize: '0.9rem', textAlign: 'right' }}>
                      体脂肪 {entry.bodyFat}% | 骨格筋 {entry.skeletalMuscle}%<br/>
                      内臓脂肪 {entry.visceralFat} | BMI {entry.bmi}
                      {entry.waist !== undefined && <><br/>腹囲 {entry.waist} cm</>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {entries.length > displayCount && (
              <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
                <button 
                  onClick={() => setDisplayCount(prev => prev + 10)} 
                  className="btn" 
                  style={{ background: 'rgba(255,255,255,0.7)', color: 'var(--primary-dark)', padding: '0.75rem 2rem', borderRadius: '24px', border: '1px solid var(--glass-border)', fontSize: '0.9rem', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  もっと見る（さらに10件表示）
                </button>
              </div>
            )}
          </section>
        )}
      </main>
      <footer style={{ textAlign: 'center', marginTop: '1.5rem', color: 'var(--text-muted)', fontSize: '0.7rem', opacity: 0.55 }}>
        ver {__APP_VERSION__}
      </footer>
    </div>
  );
}

export default App;
