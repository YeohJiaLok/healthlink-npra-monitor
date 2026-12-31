/** Clinic times are always shown in Malaysian time, wherever the browser is. */
const timeZone = 'Asia/Kuala_Lumpur';
const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
const date = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: '2-digit', month: 'short' });

export const timeLabel = (iso: string) => time.format(new Date(iso)).replace(/\u202f/g, ' ');

export function dayLabel(iso: string, now = new Date(), long = true): string {
  const d = new Date(iso), key = date.format(d);
  if (key === date.format(now)) return 'Today';
  if (key === date.format(new Date(now.getTime() + 86_400_000))) return 'Tomorrow';
  return long ? key : weekday.format(d);
}
export const whenLabel = (iso: string, now = new Date()) => `${dayLabel(iso, now)}, ${timeLabel(iso)}`;
export const hourLabel = (h: number) => `${h % 12 || 12}${h % 24 < 12 ? 'am' : 'pm'}`;

export interface SlotGroup { day: string; slots: { value: string; label: string }[] }
export function groupSlots(slots: string[], now = new Date()): SlotGroup[] {
  const groups = new Map<string, SlotGroup>();
  for (const value of slots) {
    const day = dayLabel(value, now, false);
    if (!groups.has(day)) groups.set(day, { day, slots: [] });
    groups.get(day)!.slots.push({ value, label: `${day}, ${timeLabel(value)}` });
  }
  return [...groups.values()];
}

/** Whole days: "29 Dec 2026" or "29 Dec 2026 to 30 Dec 2026". `start` is YYYY-MM-DD. */
export function periodLabel(start: string, days: number): string {
  const at = (n: number) => date.format(new Date(Date.parse(`${start}T00:00:00+08:00`) + n * 86_400_000));
  return days === 1 ? at(0) : `${at(0)} to ${at(days - 1)}`;
}
/** YYYY-MM-DD in Malaysia. */
export const clinicDate = (iso: string, plusDays = 0) => new Date(Date.parse(iso) + 8 * 3_600_000 + plusDays * 86_400_000).toISOString().slice(0, 10);
