export const CALENDAR_PAST_DAYS = 61;
export const CALENDAR_FUTURE_DAYS = 91;

export function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
}

function addMonths(date, count) {
  const month = date.getMonth() + count;
  const last = new Date(date.getFullYear(), month + 1, 0);
  return new Date(date.getFullYear(), month, Math.min(date.getDate(), last.getDate()));
}

function dayNumber(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function calendarWindow(today, before, after, offset) {
  const initial = addDays(today, -before);
  const min = before - CALENDAR_PAST_DAYS;
  const max = CALENDAR_FUTURE_DAYS - after;
  const value = Math.max(min, Math.min(max, offset));
  const start = addDays(initial, value);
  const end = addDays(start, before + after + 1);
  const monthOffset = (delta) => dayNumber(addMonths(start, delta)) - dayNumber(initial);
  return { start, end, min, max, value, prevMonth: monthOffset(-1), nextMonth: monthOffset(1) };
}
