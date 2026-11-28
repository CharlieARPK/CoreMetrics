export const HEIGHT_CM = 175;
const HEIGHT_SQUARED = (HEIGHT_CM / 100) ** 2;

export const calculateBmi = (weight: number) =>
  Number((weight / HEIGHT_SQUARED).toFixed(1));

export const MALE_WAIST_THRESHOLD_CM = 85;
const MALE_WAIST_HIGH_RISK_CM = 90;

// グラフの基準帯と入力欄の色分けで同じ境界・色を使う。
export const metricZones = {
  weight: [
    { y1: 0, y2: Number((18.5 * HEIGHT_SQUARED).toFixed(1)), color: 'rgba(255, 235, 59, 0.2)' },
    { y1: Number((18.5 * HEIGHT_SQUARED).toFixed(1)), y2: Number((25 * HEIGHT_SQUARED).toFixed(1)), color: 'rgba(76, 175, 80, 0.2)' },
    { y1: Number((25 * HEIGHT_SQUARED).toFixed(1)), y2: Number((30 * HEIGHT_SQUARED).toFixed(1)), color: 'rgba(255, 152, 0, 0.2)' },
    { y1: Number((30 * HEIGHT_SQUARED).toFixed(1)), y2: 300, color: 'rgba(244, 67, 54, 0.2)' },
  ],
  waist: [
    { y1: 0, y2: MALE_WAIST_THRESHOLD_CM, color: 'rgba(76, 175, 80, 0.2)' },
    { y1: MALE_WAIST_THRESHOLD_CM, y2: MALE_WAIST_HIGH_RISK_CM, color: 'rgba(255, 235, 59, 0.25)' },
    { y1: MALE_WAIST_HIGH_RISK_CM, y2: 200, color: 'rgba(244, 67, 54, 0.2)' },
  ],
  bodyFat: [
    { y1: 0, y2: 10, color: 'rgba(255, 235, 59, 0.2)' },
    { y1: 10, y2: 20, color: 'rgba(76, 175, 80, 0.2)' },
    { y1: 20, y2: 25, color: 'rgba(255, 152, 0, 0.2)' },
    { y1: 25, y2: 100, color: 'rgba(244, 67, 54, 0.2)' },
  ],
  visceralFat: [
    { y1: 0, y2: 10, color: 'rgba(76, 175, 80, 0.2)' },
    { y1: 10, y2: 15, color: 'rgba(255, 152, 0, 0.2)' },
    { y1: 15, y2: 100, color: 'rgba(244, 67, 54, 0.2)' },
  ],
  skeletalMuscle: [
    { y1: 0, y2: 30, color: 'rgba(244, 67, 54, 0.2)' },
    { y1: 30, y2: 32.8, color: 'rgba(255, 235, 59, 0.2)' },
    { y1: 32.8, y2: 100, color: 'rgba(76, 175, 80, 0.2)' },
  ],
  bodyAge: [
    { y1: 0, y2: 36, color: 'rgba(76, 175, 80, 0.2)' },
    { y1: 36, y2: 200, color: 'rgba(255, 152, 0, 0.2)' },
  ],
  restingMetabolism: [
    { y1: 0, y2: 1400, color: 'rgba(244, 67, 54, 0.2)' },
    { y1: 1400, y2: 1530, color: 'rgba(255, 235, 59, 0.2)' },
    { y1: 1530, y2: 5000, color: 'rgba(76, 175, 80, 0.2)' },
  ],
  bmi: [
    { y1: 0, y2: 18.5, color: 'rgba(255, 235, 59, 0.2)' },
    { y1: 18.5, y2: 25, color: 'rgba(76, 175, 80, 0.2)' },
    { y1: 25, y2: 30, color: 'rgba(255, 152, 0, 0.2)' },
    { y1: 30, y2: 100, color: 'rgba(244, 67, 54, 0.2)' },
  ],
};

export type MetricKey = keyof typeof metricZones;

export const metricGoals = {
  weight: { field: 'targetWeight', label: '体重', unit: 'kg', strict: false },
  bodyFat: { field: 'targetBodyFat', label: '体脂肪率', unit: '%', strict: false },
  waist: { field: 'targetWaist', label: '腹囲', unit: 'cm', strict: true },
} as const;

export type GoalMetric = keyof typeof metricGoals;

export const formatGoal = (metric: GoalMetric, value: number) => {
  const { unit, strict } = metricGoals[metric];
  return `${value}${unit === '%' ? '' : ' '}${unit}${strict ? '未満' : ''}`;
};

export const getMetricInputColor = (metric: MetricKey, input: string) => {
  if (input.trim() === '') return undefined;

  const value = Number(input);
  if (!Number.isFinite(value)) return undefined;

  const zones = metricZones[metric];
  return zones.find((zone, index) =>
    value >= zone.y1
    && (value < zone.y2 || (index === zones.length - 1 && value === zone.y2))
  )?.color;
};
