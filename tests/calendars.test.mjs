import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHijri, formatHijriMonthRange, toGregorian, toHijri } from '../yanmu/shared/calendars.mjs';

test('Gregorian and Umm al-Qura dates round-trip including the supported boundaries', () => {
  for (const [gregorian, hijri] of [
    ['1882-11-12', '1300-01-01'],
    ['2024-02-29', '1445-08-19'],
    ['2025-03-29', '1446-09-29'],
    ['2025-03-30', '1446-10-01'],
    ['2026-12-07', '1448-06-27'],
    ['2174-11-25', '1600-12-30'],
  ]) {
    assert.equal(toHijri(gregorian), hijri);
    assert.equal(toGregorian(hijri), gregorian);
    assert.equal(toGregorian(formatHijri(gregorian)), gregorian);
  }
  assert.equal(formatHijri('2025-03-30'), '01/10/1446 هـ');
  assert.equal(toGregorian('١/١٠/١٤٤٦ هـ'), '2025-03-30');
  assert.equal(toGregorian('۱۴۴۶-۱۰-۰۱'), '2025-03-30');
  assert.equal(toGregorian('١٤٤٦١٠٠١'), '2025-03-30');
  assert.equal(formatHijriMonthRange('2025-03'), '01/09/1446 هـ إلى 02/10/1446 هـ');
});

test('calendar conversion rejects nonexistent dates and civil-calendar fallback values', () => {
  for (const gregorian of ['', '2023-02-29', '2025-04-31', '1882-11-11', '2174-11-26', null]) {
    assert.equal(toHijri(gregorian), null);
    assert.equal(formatHijri(gregorian), '');
  }
  for (const hijri of ['', '1446-09-30', '1446-13-01', '00/09/1446', '1299-12-29', '1601-01-01', null]) {
    assert.equal(toGregorian(hijri), null);
  }
  assert.equal(formatHijriMonthRange('2025-13'), '');
});
