/** Clinic time is Malaysia (UTC+8, no daylight saving). Everything is stored in UTC. */
const OFFSET = 8 * 3_600_000;
const DAY = 86_400_000;
export const SLOT_MINUTES = 30;
export const BOOKING_DAYS = 7;

export const localHour = (now: Date) => {
  const d = new Date(now.getTime() + OFFSET);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
};

/** Calendar date in Malaysia, YYYY-MM-DD. */
export const clinicDate = (at: Date) => new Date(at.getTime() + OFFSET).toISOString().slice(0, 10);

/** UTC instant for a clinic-local time, `days` from today. */
export const clinicTime = (now: Date, days: number, hour: number, minute = 0) => {
  const midnight = Math.floor((now.getTime() + OFFSET) / DAY) * DAY - OFFSET;
  return new Date(midnight + days * DAY + (hour * 60 + minute) * 60_000);
};

export function slotsFor(startHour: number, endHour: number, now: Date): string[] {
  const out: string[] = [];
  for (let day = 0; day < BOOKING_DAYS; day++)
    for (let m = startHour * 60; m + SLOT_MINUTES <= endHour * 60; m += SLOT_MINUTES) {
      const at = clinicTime(now, day, 0, m);
      if (at > now) out.push(at.toISOString());
    }
  return out;
}
