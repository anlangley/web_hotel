export const TAX_RATE = 0.1;
export const WEEKEND_DISCOUNT_RATE = 0.3;

export function formatLocalDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function calculateNightsSafe(startStr: string, endStr: string): number {
  if (!startStr || !endStr) return 1;
  const start = new Date(`${startStr}T00:00:00Z`);
  const end = new Date(`${endStr}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
  const diff = (end.getTime() - start.getTime()) / (1000 * 3600 * 24);
  if (!Number.isFinite(diff) || diff <= 0) return 1;
  return Math.max(1, Math.round(diff));
}

export function isWeekendRange(startStr: string, endStr: string): boolean {
  if (!startStr || !endStr) return false;
  const start = new Date(`${startStr}T00:00:00Z`);
  const end = new Date(`${endStr}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return false;
  }

  const cur = new Date(start);
  while (cur < end) {
    const day = cur.getUTCDay();
    if (day === 0 || day === 6) return true;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return false;
}
