export function parseWpsSnapshotCaptureTime(value) {
  if (value === undefined) return undefined;
  const seconds = typeof value === 'string'
    && /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value);
  if (seconds) {
    const time = Date.parse(value);
    const withMilliseconds = value.length === 20 ? value.replace('Z', '.000Z') : value;
    if (Number.isFinite(time) && new Date(time).toISOString() === withMilliseconds) return time;
  }
  throw new Error('WPS 快照的采集时点须为有效的 ISO UTC 时间（例如 2027-01-03T16:00:00Z）');
}
