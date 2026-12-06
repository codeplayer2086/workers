import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCalendarDate, formatDate, formatDateTime } from './date-format';

test('dates use day, month and a four-digit year', () => {
  assert.equal(formatDate('2026-04-09'), '09/04/2026');
  assert.equal(formatDate(new Date(2026, 10, 27, 15, 30)), '27/11/2026');
  assert.equal(formatCalendarDate('2026-04-09T00:00:00Z'), '09/04/2026');
});

test('timestamps retain local time and calendar dates do not gain a time', () => {
  const time = new Date(2026, 3, 9, 15, 30);
  assert.equal(formatDateTime(time), '09/04/2026, ' + time.toLocaleTimeString());
  assert.equal(formatDateTime('2026-04-09'), '09/04/2026');
});

test('missing and invalid dates use the supplied fallback', () => {
  assert.equal(formatDate('2026-02-30'), '—');
  assert.equal(formatDateTime('invalid'), '—');
  assert.equal(formatCalendarDate(null, 'Not specified'), 'Not specified');
});
