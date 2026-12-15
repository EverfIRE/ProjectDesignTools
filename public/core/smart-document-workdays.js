// 中国大陆年度放假调休安排。国办发明电〔2024〕12号、〔2025〕7号、〔2026〕10号。
// https://www.gov.cn/gongbao/2024/issue_11726/material/gwygb202433.pdf
// https://www.beijing.gov.cn/cs/gncs/zcwj/202603/t20260327_4568275.html
// https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml
const schedules = {
  2025: {
    rest: [['01-01', '01-01'], ['01-28', '02-04'], ['04-04', '04-06'], ['05-01', '05-05'], ['05-31', '06-02'], ['10-01', '10-08']],
    work: ['01-26', '02-08', '04-27', '09-28', '10-11'],
  },
  2026: {
    rest: [['01-01', '01-03'], ['02-15', '02-23'], ['04-04', '04-06'], ['05-01', '05-05'], ['06-19', '06-21'], ['09-25', '09-27'], ['10-01', '10-07']],
    work: ['01-04', '02-14', '02-28', '05-09', '09-20', '10-10'],
  },
  2027: {
    rest: [['01-01', '01-03'], ['02-05', '02-13'], ['04-03', '04-05'], ['05-01', '05-05'], ['06-09', '06-09'], ['09-15', '09-15'], ['10-01', '10-07']],
    work: ['01-31', '02-14', '05-08', '09-26', '10-09'],
  },
};

const epochDay = day => Date.parse(day) / 86400000;
const utcWeekday = day => ((day + 4) % 7 + 7) % 7;
export const DEFAULT_SMART_WORKDAY_CALENDAR = Object.freeze({
  statutoryHolidays: true,
  weekendDays: Object.freeze([0, 6]),
  workdays: Object.freeze([]),
  restDays: Object.freeze([]),
});
export const SMART_WORKDAY_EXCEPTION_LIMIT = 2000;
const defaultWeekend = new Set(DEFAULT_SMART_WORKDAY_CALENDAR.weekendDays);
const statutorySchedule = new Map();
for (const [year, { rest, work }] of Object.entries(schedules)) {
  for (const [start, end] of rest) {
    const last = epochDay(`${year}-${end}`);
    for (let day = epochDay(`${year}-${start}`); day <= last; day++) statutorySchedule.set(day, false);
  }
  for (const day of work) statutorySchedule.set(epochDay(`${year}-${day}`), true);
}

export const hasSmartWorkdaySchedule = year => Object.hasOwn(schedules, year);

export function smartRestDay(day, settings = DEFAULT_SMART_WORKDAY_CALENDAR, { includeOverrides = true } = {}) {
  if (includeOverrides && settings.workdays.includes(day)) return '';
  if (includeOverrides && settings.restDays.includes(day)) return 'custom';
  const index = epochDay(day);
  const statutory = settings.statutoryHolidays ? statutorySchedule.get(index) : undefined;
  if (statutory !== undefined) return statutory ? '' : 'holiday';
  return settings.weekendDays.includes(utcWeekday(index)) ? 'weekend' : '';
}

export function isSmartCalendarWorkday(day, settings, options) {
  return !smartRestDay(day, settings, options);
}

function countWeekdays(first, last, weekend) {
  const days = last - first + 1;
  let count = Math.floor(days / 7) * (7 - weekend.size);
  for (let offset = 0; offset < days % 7; offset++) {
    if (!weekend.has(utcWeekday(first + offset))) count++;
  }
  return count;
}

function signedDateCount(from, to, countRange) {
  const fromDay = epochDay(from), toDay = epochDay(to);
  const first = Math.min(fromDay, toDay), last = Math.max(fromDay, toDay);
  const count = countRange(first, last);
  return fromDay > toDay && count ? -count : count;
}

export function createSmartWorkdayCounter(settings = DEFAULT_SMART_WORKDAY_CALENDAR) {
  const weekend = new Set(settings.weekendDays);
  const exceptions = new Map(settings.statutoryHolidays ? statutorySchedule : undefined);
  for (const day of settings.workdays) exceptions.set(epochDay(day), true);
  for (const day of settings.restDays) exceptions.set(epochDay(day), false);

  // Compute each exception's adjustment once so formula rows only search the range boundaries.
  const adjustments = [...exceptions].sort(([left], [right]) => left - right);
  const cumulative = [0];
  for (const [day, working] of adjustments) {
    cumulative.push(cumulative.at(-1) + Number(working) - Number(!weekend.has(utcWeekday(day))));
  }
  function adjustmentBefore(day) {
    let start = 0, end = adjustments.length;
    while (start < end) {
      const mid = (start + end) >>> 1;
      if (adjustments[mid][0] < day) start = mid + 1;
      else end = mid;
    }
    return cumulative[start];
  }
  return (from, to) => signedDateCount(from, to,
    (first, last) => countWeekdays(first, last, weekend) + adjustmentBefore(last + 1) - adjustmentBefore(first));
}

const countDefaultSmartWorkdays = createSmartWorkdayCounter();

export function countSmartWorkdays(from, to, holidays) {
  if (!holidays) return countDefaultSmartWorkdays(from, to);
  return signedDateCount(from, to, (first, last) => {
    let count = countWeekdays(first, last, defaultWeekend);
    for (const holiday of new Set(holidays)) {
      const day = epochDay(holiday);
      if (day >= first && day <= last && !defaultWeekend.has(utcWeekday(day))) count--;
    }
    return count;
  });
}

export function shiftSmartWorkday(start, offset, weekdaysOff, holidays) {
  const from = epochDay(start);
  const earliest = epochDay('1900-01-01'), latest = epochDay('9999-12-31');
  if (from < earliest || from > latest || Math.abs(offset) > latest - earliest) return;
  if (!offset) return start;
  const direction = Math.sign(offset);
  const works = day => !weekdaysOff[(utcWeekday(day) + 6) % 7];
  const workdaysPerWeek = weekdaysOff.filter(off => !off).length;
  const fullWeeks = Math.floor((Math.abs(offset) - 1) / workdaysPerWeek);
  let target = from + direction * fullWeeks * 7;
  let remaining = Math.abs(offset) - fullWeeks * workdaysPerWeek;
  while (remaining) {
    target += direction;
    if (works(target)) remaining--;
  }
  const holidayDays = [...new Set(holidays.map(epochDay))].sort((a, b) => (a - b) * direction);
  for (const holiday of holidayDays) {
    if ((holiday - target) * direction > 0) break;
    if ((holiday - from) * direction <= 0 || !works(holiday)) continue;
    do { target += direction; } while (!works(target));
  }
  if (target >= earliest && target <= latest) return new Date(target * 86400000).toISOString().slice(0, 10);
}
