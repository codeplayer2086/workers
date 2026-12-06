type DateValue = string | Date | null | undefined;

const dateOptions = { day: '2-digit', month: '2-digit', year: 'numeric' } as const;
const localDate = new Intl.DateTimeFormat('en-GB', dateOptions);
const calendarDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, timeZone: 'UTC' });
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: DateValue): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (typeof value === 'string' && dateOnly.test(value) && date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function formatDate(value: DateValue, fallback = '—'): string {
  const date = validDate(value);
  if (!date) return fallback;
  return (typeof value === 'string' && dateOnly.test(value) ? calendarDate : localDate).format(date);
}

// Birth and passport dates are stored as UTC calendar values.
export function formatCalendarDate(value: DateValue, fallback = '—'): string {
  const date = validDate(value);
  return date ? calendarDate.format(date) : fallback;
}

export function formatDateTime(value: DateValue, fallback = '—'): string {
  if (typeof value === 'string' && dateOnly.test(value)) return formatDate(value, fallback);
  const date = validDate(value);
  return date ? `${localDate.format(date)}, ${date.toLocaleTimeString()}` : fallback;
}
