/**
 * China statutory holiday / makeup-workday calendar (2026–2027).
 *
 * Source: 国务院办公厅关于2026年部分节假日安排的通知（国办发明电〔2025〕7号）
 *   https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
 * Source: 国务院办公厅关于2027年部分节假日安排的通知（国办发明电〔2026〕10号）
 *   https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm
 *
 * A prompt with `skipHolidays: true` evaluates its schedule against this
 * calendar: holidays are skipped, and makeup workdays (调休补班, usually a
 * weekend) count as working days. Years without a notice fall back to the
 * plain weekday rule — extend this file when the next notice is published.
 */
export const CN_HOLIDAYS: ReadonlySet<string> = new Set([
  // 2026 元旦
  '2026-01-01', '2026-01-02', '2026-01-03',
  // 2026 春节
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  // 2026 清明节
  '2026-04-04', '2026-04-05', '2026-04-06',
  // 2026 劳动节
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  // 2026 端午节
  '2026-06-19', '2026-06-20', '2026-06-21',
  // 2026 中秋节
  '2026-09-25', '2026-09-26', '2026-09-27',
  // 2026 国庆节
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
  '2026-10-06', '2026-10-07',
  // 2027 元旦
  '2027-01-01', '2027-01-02', '2027-01-03',
  // 2027 春节
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  // 2027 清明节
  '2027-04-03', '2027-04-04', '2027-04-05',
  // 2027 劳动节
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
  // 2027 端午节
  '2027-06-09',
  // 2027 中秋节
  '2027-09-15',
  // 2027 国庆节
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04', '2027-10-05',
  '2027-10-06', '2027-10-07',
]);

export const CN_MAKEUP_WORKDAYS: ReadonlySet<string> = new Set([
  // 2026: 1/4(日), 2/14(六), 2/28(六), 5/9(六), 9/20(日), 10/10(六)
  '2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10',
  // 2027: 1/31(日), 2/14(日), 5/8(六), 9/26(日), 10/9(六)
  '2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09',
]);

export function isCnHoliday(day: string): boolean {
  return CN_HOLIDAYS.has(day);
}

export function isCnMakeupWorkday(day: string): boolean {
  return CN_MAKEUP_WORKDAYS.has(day);
}

const YEAR_RE = /^(\d{4})-/;

/** Years the statutory calendar has entries for, derived from the data itself. */
export interface CnCalendarCoverage {
  firstYear: number;
  lastYear: number;
}

/** First and last year present in either the holiday or the makeup-workday set. */
export function cnCalendarCoverage(): CnCalendarCoverage {
  let firstYear = Number.POSITIVE_INFINITY;
  let lastYear = Number.NEGATIVE_INFINITY;
  for (const day of [...CN_HOLIDAYS, ...CN_MAKEUP_WORKDAYS]) {
    const match = YEAR_RE.exec(day);
    if (!match) continue;
    const year = Number(match[1]);
    if (year < firstYear) firstYear = year;
    if (year > lastYear) lastYear = year;
  }
  return { firstYear, lastYear };
}

/**
 * True when the statutory calendar carries any entry for `year`. A year past
 * the last published notice returns false — the signal that `skipHolidays`
 * prompts have silently degraded to the plain weekday rule and this file needs
 * extending for the next notice.
 */
export function cnCalendarCovers(year: number): boolean {
  const prefix = `${year}-`;
  for (const day of CN_HOLIDAYS) {
    if (day.startsWith(prefix)) return true;
  }
  for (const day of CN_MAKEUP_WORKDAYS) {
    if (day.startsWith(prefix)) return true;
  }
  return false;
}