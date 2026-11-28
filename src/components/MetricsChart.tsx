import { useState, useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceArea,
  ReferenceLine,
  Legend,
  DefaultZIndexes
} from 'recharts';
import { useMetricsStore } from '../store/useMetricsStore';
import { getChartAxis } from './chartAxis';
import { formatGoal, MALE_WAIST_THRESHOLD_CM, metricZones } from '../metrics';
import type { MetricKey } from '../metrics';

const metricsOptions = [
  { key: 'weight', label: '体重 (kg)' },
  { key: 'bodyFat', label: '体脂肪率 (%)' },
  { key: 'visceralFat', label: '内臓脂肪レベル' },
  { key: 'skeletalMuscle', label: '骨格筋率 (%)' },
  { key: 'bodyAge', label: '体年齢 (才)' },
  { key: 'restingMetabolism', label: '基礎代謝 (kcal)' },
  { key: 'bmi', label: 'BMI' },
  { key: 'waist', label: '腹囲 (cm)' }
] as const;

const toDateInput = (timestamp: number) => {
  const date = new Date(timestamp);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};

export default function MetricsChart() {
  const entries = useMetricsStore((state) => state.entries);
  const targetWeight = useMetricsStore((state) => state.targetWeight);
  const targetBodyFat = useMetricsStore((state) => state.targetBodyFat);
  const targetWaist = useMetricsStore((state) => state.targetWaist);
  const [selectedMetric, setSelectedMetric] = useState<MetricKey>('weight');
  const [secretMetric, setSecretMetric] = useState<MetricKey>('weight');
  const [dateRange, setDateRange] = useState({ start: '', end: '' });
  const chartGoals = {
    weight: targetWeight,
    bodyFat: targetBodyFat,
    waist: targetWaist,
  };

  const chartData = useMemo(() => {
    const reversed = [...entries].sort((a, b) => a.timestamp - b.timestamp);
    return reversed.map((entry, idx) => {
      const d = new Date(entry.timestamp);

      const calcMA = (key: keyof typeof entry) => {
        const start = Math.max(0, idx - 6);
        const windowSlice = reversed.slice(start, idx + 1);
        const sum = windowSlice.reduce((acc, curr) => acc + (Number(curr[key]) || 0), 0);
        return Number((sum / windowSlice.length).toFixed(1));
      };

      const calcWaistMA = () => {
        if (entry.waist === undefined) return null;

        const measuredValues = reversed
          .slice(0, idx + 1)
          .map(item => item.waist)
          .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
          .slice(-7);

        const sum = measuredValues.reduce((acc, value) => acc + value, 0);
        return Number((sum / measuredValues.length).toFixed(1));
      };

      return {
        ...entry,
        waist: entry.waist ?? null,
        displayDate: `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        weight_ma: calcMA('weight'),
        waist_ma: calcWaistMA(),
        bodyFat_ma: calcMA('bodyFat'),
        visceralFat_ma: calcMA('visceralFat'),
        skeletalMuscle_ma: calcMA('skeletalMuscle'),
        bodyAge_ma: calcMA('bodyAge'),
        restingMetabolism_ma: calcMA('restingMetabolism'),
        bmi_ma: calcMA('bmi'),
      };
    });
  }, [entries]);

  const firstTimestamp = chartData[0]?.timestamp ?? 0;
  const lastTimestamp = chartData.at(-1)?.timestamp ?? 0;
  const firstDate = toDateInput(firstTimestamp);
  const lastDate = toDateInput(lastTimestamp);
  const rangeStart = dateRange.start
    ? new Date(`${dateRange.start}T00:00:00`).getTime()
    : firstTimestamp;
  const rangeEnd = dateRange.end
    ? new Date(`${dateRange.end}T23:59:59.999`).getTime()
    : lastTimestamp;
  const invalidRange = rangeStart > rangeEnd;
  const showingAll = !dateRange.start && !dateRange.end;

  // 移動平均は全履歴から計算し、表示期間の直前の測定値も含める。
  const visibleChartData = useMemo(() =>
    chartData.filter(entry => entry.timestamp >= rangeStart && entry.timestamp <= rangeEnd),
    [chartData, rangeStart, rangeEnd]
  );
  const xAxis = useMemo(() => getChartAxis(
    visibleChartData.map(entry => entry.timestamp),
    showingAll ? undefined : [rangeStart, Math.min(rangeEnd, lastTimestamp)]
  ), [visibleChartData, showingAll, rangeStart, rangeEnd, lastTimestamp]);

  const selectRecentDays = (days: number) => {
    const start = new Date(lastTimestamp);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);
    setDateRange({
      start: toDateInput(Math.max(start.getTime(), firstTimestamp)),
      end: lastDate,
    });
  };

  if (entries.length === 0) return null;

  const renderChart = (metric: MetricKey, showTitle: boolean, isSecret = false) => {
    const currentZones = metricZones[metric];
    const metricInfo = metricsOptions.find(o => o.key === metric);
    const goalMetric = metric === 'weight' || metric === 'bodyFat' || metric === 'waist' ? metric : null;
    const goal = goalMetric === null ? null : chartGoals[goalMetric];
    const goalColor = metric === 'waist' ? '#7b1fa2' : '#ff5252';

    const [minX, maxX] = xAxis.domain;
    const emptyMessage = invalidRange
      ? '表示期間を確認してください。'
      : visibleChartData.length === 0
        ? '選択した期間には記録がありません。'
        : metric === 'waist' && !visibleChartData.some(entry => entry.waist !== null)
          ? '腹囲 (cm)：この期間には記録がありません。'
          : null;

    return (
      <div className={showTitle ? 'metrics-chart-overview' : undefined}>
        {showTitle && (
          <h3 className="metrics-chart-title">
            {metricInfo?.label}
          </h3>
        )}
        {emptyMessage ? (
          <p className="metrics-chart-empty" role="status">{emptyMessage}</p>
        ) : (
          <div
            className="metrics-chart-plot"
            role={isSecret ? 'img' : undefined}
            aria-label={isSecret ? `${metricInfo?.label}の推移（数値非表示）` : undefined}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={visibleChartData}
                margin={{ top: 5, right: 10, left: isSecret ? 0 : -20, bottom: 0 }}
                accessibilityLayer={!isSecret}
              >
                {currentZones.map((zone, idx) => (
                  <ReferenceArea
                    key={idx}
                    x1={minX}
                    x2={maxX}
                    y1={zone.y1}
                    y2={zone.y2}
                    fill={zone.color}
                    strokeOpacity={0}
                    ifOverflow="hidden"
                  />
                ))}
                {goalMetric !== null && goal !== null && (
                  <ReferenceLine
                    y={goal}
                    stroke={goalColor}
                    strokeDasharray="5 5"
                    label={isSecret ? undefined : { position: 'top', value: `目標: ${formatGoal(goalMetric, goal)}`, fill: goalColor, fontSize: 12, fontWeight: 'bold' }}
                    ifOverflow="extendDomain"
                  />
                )}
                {metric === 'waist' && (
                  <ReferenceLine
                    y={MALE_WAIST_THRESHOLD_CM}
                    stroke="#e53935"
                    strokeDasharray="5 5"
                    label={isSecret ? undefined : { position: 'top', value: `男性基準: ${MALE_WAIST_THRESHOLD_CM}cm`, fill: '#e53935', fontSize: 12, fontWeight: 'bold' }}
                    ifOverflow="extendDomain"
                  />
                )}
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.5)" vertical={false} />
                <XAxis
                  dataKey="timestamp"
                  type="number"
                  domain={xAxis.domain}
                  ticks={xAxis.ticks}
                  interval="preserveStartEnd"
                  minTickGap={4}
                  allowDataOverflow
                  tickFormatter={(unixTime) => {
                    const d = new Date(unixTime);
                    if (maxX - minX < 86400000) {
                      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                    }
                    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
                  }}
                  tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  hide={isSecret}
                  domain={['auto', 'auto']}
                  tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                {!isSecret && <Tooltip
                  itemSorter={(item) => (String(item.dataKey).endsWith('_ma') ? 1 : -1)}
                  labelFormatter={(label) => {
                    const d = new Date(label as number);
                    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                  }}
                  contentStyle={{
                    background: 'rgba(255, 255, 255, 0.85)',
                    backdropFilter: 'blur(10px)',
                    border: '1px solid rgba(255, 255, 255, 0.6)',
                    borderRadius: '12px',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
                    color: 'var(--text-main)'
                  }}
                  itemStyle={{ color: 'var(--primary-dark)', fontWeight: 'bold' }}
                />}
                <Legend
                  verticalAlign="top"
                  height={28}
                  content={(props) => {
                    const payload = props.payload as Array<{
                      value?: string;
                      id?: string;
                      dataKey?: string;
                      color?: string;
                    }> | undefined;
                    if (!payload) return null;

                    const sortedPayload = [...payload].sort((a, b) => {
                      const aIsMa = String(a.dataKey || a.id || a.value).endsWith('_ma') || a.value === '移動平均';
                      const bIsMa = String(b.dataKey || b.id || b.value).endsWith('_ma') || b.value === '移動平均';
                      if (aIsMa && !bIsMa) return 1;
                      if (!aIsMa && bIsMa) return -1;
                      return 0;
                    });

                    return (
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '1.5rem', fontSize: '0.8rem', paddingBottom: '4px' }}>
                        {sortedPayload.map((entry, index) => (
                          <div key={`item-${index}`} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{
                              display: 'inline-block',
                              width: '14px',
                              height: entry.value === '移動平均' ? '4px' : '3px',
                              backgroundColor: entry.color || 'var(--primary-color)',
                              borderRadius: '2px'
                            }} />
                            <span style={{ color: 'var(--text-main)', fontWeight: 500 }}>
                              {entry.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey={metric}
                  name={metricInfo?.label}
                  connectNulls={metric === 'waist'}
                  stroke="var(--primary-color)"
                  strokeWidth={1.5}
                  dot={{ fill: 'var(--primary-color)', strokeWidth: 1, r: 3 }}
                  activeDot={{ r: 4, stroke: '#fff', strokeWidth: 1.5 }}
                />
                <Line
                  type="monotone"
                  dataKey={`${metric}_ma`}
                  name="移動平均"
                  connectNulls={metric === 'waist'}
                  stroke="#1e88e5"
                  strokeWidth={2.5}
                  zIndex={DefaultZIndexes.scatter + 1}
                  dot={false}
                  activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <section className="glass-panel metrics-chart-panel" aria-labelledby="chart-period-title">
        <h2 id="chart-period-title" className="metrics-chart-heading">グラフの表示期間</h2>
        <div className="chart-period-presets">
          <button type="button" className="chart-period-button chart-period-reset" onClick={() => setDateRange({ start: '', end: '' })}>
            全期間に戻す
          </button>
          {[7, 30, 90].map(days => (
            <button key={days} type="button" className="chart-period-button" onClick={() => selectRecentDays(days)}>
              直近{days}日
            </button>
          ))}
        </div>
        <div className="chart-period-dates">
          <div>
            <label className="form-label" htmlFor="chart-start-date">開始日</label>
            <input
              type="date"
              id="chart-start-date"
              className="form-input"
              value={dateRange.start || firstDate}
              min={firstDate}
              max={dateRange.end || lastDate}
              onChange={event => setDateRange({ ...dateRange, start: event.target.value })}
            />
          </div>
          <div>
            <label className="form-label" htmlFor="chart-end-date">終了日</label>
            <input
              type="date"
              id="chart-end-date"
              className="form-input"
              value={dateRange.end || lastDate}
              min={dateRange.start || firstDate}
              max={lastDate}
              onChange={event => setDateRange({ ...dateRange, end: event.target.value })}
            />
          </div>
        </div>
        {invalidRange ? (
          <p className="chart-period-error" role="alert">開始日は終了日以前にしてください。</p>
        ) : (
          <p className="form-hint" role="status">
            {showingAll ? '全期間（最初の記録から）' : '指定した期間'}：{visibleChartData.length}件 ／ 全{chartData.length}件
            <br />日付の指定はすべてのグラフに反映されます。直近の期間は最新記録を基準にします。
          </p>
        )}
      </section>

      {/* 選択式のメイングラフ */}
      <section className="glass-panel metrics-chart-panel" aria-labelledby="main-chart-title">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
          <h2 id="main-chart-title" style={{ fontSize: '1.25rem', color: 'var(--primary-dark)', margin: 0 }}>メイングラフ</h2>
          <select
            className="form-input"
            style={{ width: 'auto', padding: '0.5rem', fontSize: '0.9rem' }}
            value={selectedMetric}
            aria-label="メイングラフの項目"
            onChange={(e) => setSelectedMetric(e.target.value as MetricKey)}
          >
            {metricsOptions.map(opt => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </div>
        {renderChart(selectedMetric, false)}
        <p style={{ marginTop: '0.75rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          最新記録：{new Date(lastTimestamp).toLocaleString('ja-JP')} ／ 移動平均：直近7回
        </p>
      </section>

      {/* 常時表示の全項目グラフ */}
      <section className="glass-panel metrics-chart-panel">
        <h2 className="metrics-chart-heading">すべての項目の推移</h2>
        <div className="metrics-chart-grid">
          {metricsOptions.map(opt => (
            <div key={opt.key} className="metrics-chart-card">
              {renderChart(opt.key, true)}
            </div>
          ))}
        </div>
      </section>

      <section className="glass-panel metrics-chart-panel" aria-labelledby="secret-chart-title">
        <div className="metrics-chart-selector">
          <h2 id="secret-chart-title" className="metrics-chart-heading">シークレットグラフ</h2>
          <select
            className="form-input"
            value={secretMetric}
            onChange={event => setSecretMetric(event.target.value as MetricKey)}
            aria-label="シークレットグラフの項目"
          >
            {metricsOptions.map(option => (
              <option key={option.key} value={option.key}>{option.label}</option>
            ))}
          </select>
        </div>
        {renderChart(secretMetric, false, true)}
        <p className="form-hint">
          数値を隠して推移を表示します。
          {secretMetric === 'waist' && '紫の点線は目標、赤は男性基準です。'}
          {(secretMetric === 'bodyFat' || (secretMetric === 'weight' && targetWeight !== null)) && '赤い点線は目標です。'}
        </p>
      </section>
    </>
  );
}
