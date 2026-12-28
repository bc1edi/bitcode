// The usage ledger lists only the days with a run. A chart over time needs the quiet days too, as zeros.
const DAY_MS = 86_400_000;
const startOfDay = time => Math.floor(time / DAY_MS) * DAY_MS;

// byDay keys and the days returned are UTC dates, like the ledger.
export function everyUsageDay({ byDay, since }, now = Date.now()) {
  const usageByDay = new Map(byDay.map(day => [Date.parse(day.key), day]));
  const lastDay = Math.max(startOfDay(now), ...usageByDay.keys());
  const firstDay = since > 0 ? startOfDay(since) : Math.min(...usageByDay.keys());
  const chartStart = Math.min(firstDay, lastDay - DAY_MS);
  const days = [];
  for (let time = chartStart; time <= lastDay; time += DAY_MS) {
    const { inputTokens = 0, outputTokens = 0, runs = 0 } = usageByDay.get(time) || {};
    days.push({ time, totalTokens: inputTokens + outputTokens, outputTokens, runs });
  }
  return days;
}
