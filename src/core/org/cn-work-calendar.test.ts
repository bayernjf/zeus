import { describe, expect, it } from 'vitest';
import { cnCalendarCoverage, cnCalendarCovers } from './cn-work-calendar.js';

describe('cn-work-calendar coverage', () => {
  it('reports the first and last years present in the data', () => {
    expect(cnCalendarCoverage()).toEqual({ firstYear: 2026, lastYear: 2027 });
  });

  it('covers the years that carry entries and rejects the rest', () => {
    expect(cnCalendarCovers(2026)).toBe(true);
    expect(cnCalendarCovers(2027)).toBe(true);
    expect(cnCalendarCovers(2025)).toBe(false);
    expect(cnCalendarCovers(2028)).toBe(false);
  });
});
