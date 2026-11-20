/** Use the full history by default; an explicit range sets the visible bounds. */
export function getChartAxis(timestamps: number[], range?: [number, number]) {
  const valid = timestamps.filter(Number.isFinite);
  if (!valid.length) return { domain: [0, 1] as [number, number], ticks: [0, 1] };
  const first = range?.[0] ?? valid.reduce((a, b) => Math.min(a, b));
  const last = range?.[1] ?? valid.reduce((a, b) => Math.max(a, b));
  const start = first === last ? last - 86400000 : first;
  const span = last - start;
  // Space up to seven ticks at least a day (or a minute for time labels) apart.
  const labelUnit = span < 86400000 ? 60000 : 86400000;
  const intervals = Math.min(6, Math.max(1, Math.floor(span / labelUnit)));
  const ticks = Array.from({ length: intervals + 1 }, (_, index) =>
    index === intervals ? last : start + span * index / intervals
  );
  return { domain: [start, last] as [number, number], ticks };
}
