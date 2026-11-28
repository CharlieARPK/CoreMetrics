import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { metricGoals } from '../metrics';
import type { GoalMetric } from '../metrics';

export interface MetricEntry {
  id: string;
  timestamp: number;
  weight: number;
  bodyFat: number;
  skeletalMuscle: number;
  bmi: number;
  restingMetabolism: number;
  bodyAge: number;
  visceralFat: number;
  waist?: number;
}

export interface MetricGoals {
  targetWeight: number | null;
  targetBodyFat: number;
  targetWaist: number;
}

const defaultGoals: MetricGoals = {
  targetWeight: null,
  targetBodyFat: 23,
  targetWaist: 87.5,
};

interface MetricsState extends MetricGoals {
  entries: MetricEntry[];
  addEntry: (entry: Omit<MetricEntry, 'id'>) => void;
  updateEntry: (id: string, entry: Omit<MetricEntry, 'id'>) => void;
  deleteEntry: (id: string) => void;
  setGoal: (metric: GoalMetric, value: number) => void;
  restoreData: (entries: MetricEntry[], goals: Partial<MetricGoals>) => void;
}

export const useMetricsStore = create<MetricsState>()(
  persist(
    (set) => ({
      entries: [],
      ...defaultGoals,
      addEntry: (data) =>
        set((state) => ({
          entries: [
            {
              ...data,
              id: crypto.randomUUID(),
            },
            ...state.entries,
          ].sort((a, b) => b.timestamp - a.timestamp),
        })),
      updateEntry: (id, updatedData) =>
        set((state) => ({
          entries: state.entries.map((entry) =>
            entry.id === id ? { ...updatedData, id } : entry
          ).sort((a, b) => b.timestamp - a.timestamp),
        })),
      deleteEntry: (id) =>
        set((state) => ({
          entries: state.entries.filter((entry) => entry.id !== id),
        })),
      setGoal: (metric, value) => set({ [metricGoals[metric].field]: value }),
      restoreData: (entries, goals) =>
        set(() => ({
          entries: [...entries].sort((a, b) => b.timestamp - a.timestamp),
          targetWeight: goals.targetWeight ?? defaultGoals.targetWeight,
          targetBodyFat: goals.targetBodyFat ?? defaultGoals.targetBodyFat,
          targetWaist: goals.targetWaist ?? defaultGoals.targetWaist,
        })),
    }),
    {
      name: 'omron-metrics-storage',
    }
  )
);
