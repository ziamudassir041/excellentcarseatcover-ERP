import type {
  AttendanceStatus,
  JsonAttendanceRecord,
  JsonHolidayRecord,
  SalaryCalculationMode,
} from "../stores/json-store";

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function getDaysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error(`Invalid year: ${year}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${month}`);
  }
  const days = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return days[month - 1];
}

export function parseIsoDateParts(
  dateStr: string
): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_REGEX.exec(dateStr.trim());
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (month < 1 || month > 12 || year < 1900 || year > 2100) {
    return null;
  }

  const maxDay = getDaysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return null;
  }

  return { year, month, day };
}

export function isValidIsoDate(dateStr: string): boolean {
  return parseIsoDateParts(dateStr) !== null;
}

export function formatIsoDateParts(
  year: number,
  month: number,
  day: number
): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatDisplayDate(
  value: string | Date | null | undefined
): string {
  if (!value) return "";
  if (typeof value === "string") {
    const parts = parseIsoDateParts(value);
    if (parts) {
      return `${parts.day}-${parts.month}-${parts.year}`;
    }
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getDate()}-${parsed.getMonth() + 1}-${parsed.getFullYear()}`;
    }
    return value;
  }
  if (Number.isNaN(value.getTime())) return "";
  return `${value.getDate()}-${value.getMonth() + 1}-${value.getFullYear()}`;
}

export function formatDisplayDateTime(
  value: string | Date | null | undefined
): string {
  if (!value) return "";
  const dt = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(dt.getTime())) return "";
  const hours = String(dt.getHours()).padStart(2, "0");
  const minutes = String(dt.getMinutes()).padStart(2, "0");
  return `${dt.getDate()}-${dt.getMonth() + 1}-${dt.getFullYear()}, ${hours}:${minutes}`;
}

export function formatDisplayMonthYear(periodOrIso: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(periodOrIso.trim());
  if (!match) return periodOrIso;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  return `${month}-${year}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  return formatIsoDateParts(
    now.getFullYear(),
    now.getMonth() + 1,
    now.getDate()
  );
}

export function getDayOfWeekUtc(dateStr: string): number {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) {
    throw new Error(`Invalid ISO date: ${dateStr}`);
  }
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

export function addDaysIso(dateStr: string, deltaDays: number): string {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) {
    throw new Error(`Invalid ISO date: ${dateStr}`);
  }
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateParts(
    dt.getUTCFullYear(),
    dt.getUTCMonth() + 1,
    dt.getUTCDate()
  );
}

export function getPreviousDayIso(dateStr: string): string {
  return addDaysIso(dateStr, -1);
}

export function countCalendarDaysInclusive(
  startDate: string,
  endDate: string
): number {
  const startParts = parseIsoDateParts(startDate);
  const endParts = parseIsoDateParts(endDate);
  if (!startParts || !endParts) {
    throw new Error(`Invalid ISO date range: ${startDate}..${endDate}`);
  }
  const startUtc = Date.UTC(
    startParts.year,
    startParts.month - 1,
    startParts.day
  );
  const endUtc = Date.UTC(endParts.year, endParts.month - 1, endParts.day);
  if (endUtc < startUtc) return 0;
  return Math.round((endUtc - startUtc) / 86_400_000) + 1;
}

export function isSunday(dateStr: string): boolean {
  return getDayOfWeekUtc(dateStr) === 0;
}

export function listMonthDates(year: number, month: number): string[] {
  const totalDays = getDaysInMonth(year, month);
  const dates: string[] = [];
  for (let day = 1; day <= totalDays; day++) {
    dates.push(formatIsoDateParts(year, month, day));
  }
  return dates;
}

export function countSundaysInMonth(year: number, month: number): number {
  return listMonthDates(year, month).filter((dateStr) => isSunday(dateStr))
    .length;
}

export function getMonthPrefix(year: number, month: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-`;
}

export interface MonthWorkingDaysSummary {
  year: number;
  month: number;
  totalCalendarDays: number;
  sundays: number;
  totalHolidaysInMonth: number;
  sundayHolidays: number;
  nonSundayHolidays: number;
  workingDays: number;
}

export function calculateMonthWorkingDays(
  year: number,
  month: number,
  holidays: readonly Pick<JsonHolidayRecord, "date">[]
): MonthWorkingDaysSummary {
  const totalCalendarDays = getDaysInMonth(year, month);
  const sundays = countSundaysInMonth(year, month);
  const prefix = getMonthPrefix(year, month);

  const uniqueHolidayDatesInMonth = new Set<string>();
  for (const holiday of holidays) {
    if (holiday.date.startsWith(prefix) && isValidIsoDate(holiday.date)) {
      uniqueHolidayDatesInMonth.add(holiday.date);
    }
  }

  let sundayHolidays = 0;
  let nonSundayHolidays = 0;
  for (const dateStr of uniqueHolidayDatesInMonth) {
    if (isSunday(dateStr)) {
      sundayHolidays += 1;
    } else {
      nonSundayHolidays += 1;
    }
  }

  const workingDays = Math.max(
    0,
    totalCalendarDays - sundays - nonSundayHolidays
  );

  return {
    year,
    month,
    totalCalendarDays,
    sundays,
    totalHolidaysInMonth: uniqueHolidayDatesInMonth.size,
    sundayHolidays,
    nonSundayHolidays,
    workingDays,
  };
}

export function parseMoneyToPaise(value: string | number): bigint {
  const str = typeof value === "number" ? value.toString() : value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new Error(`Invalid monetary amount: ${value}`);
  }
  const [rupeesPart, paisePart = ""] = str.split(".");
  const normalizedPaise = paisePart.padEnd(2, "0");
  return BigInt(rupeesPart) * 100n + BigInt(normalizedPaise);
}

export function parseSignedMoneyToPaise(value: string | number): bigint {
  const str = typeof value === "number" ? value.toString() : value.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(str)) {
    throw new Error(`Invalid signed monetary amount: ${value}`);
  }
  const negative = str.startsWith("-");
  const unsigned = negative ? str.slice(1) : str;
  const paise = parseMoneyToPaise(unsigned);
  return negative ? -paise : paise;
}

export function formatPaiseToDecimal(paise: bigint): string {
  const sign = paise < 0n ? "-" : "";
  const abs = paise < 0n ? -paise : paise;
  const rupees = abs / 100n;
  const remainder = abs % 100n;
  return `${sign}${rupees.toString()}.${remainder.toString().padStart(2, "0")}`;
}

export function formatINR(value: bigint | string): string {
  const paise = typeof value === "bigint" ? value : parseMoneyToPaise(value);
  const sign = paise < 0n ? "-" : "";
  const abs = paise < 0n ? -paise : paise;
  const rupees = Number(abs / 100n);
  const remainder = (abs % 100n).toString().padStart(2, "0");
  const formattedRupees = new Intl.NumberFormat("en-IN").format(rupees);
  return `${sign}₹${formattedRupees}.${remainder}`;
}

export function divideAndRoundHalfUp(
  numerator: bigint,
  denominator: bigint
): bigint {
  if (denominator <= 0n) {
    return 0n;
  }
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export interface MonthlyAttendanceStats {
  presentDays: number;
  absentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  sundayOffDays: number;
  holidayMarks: number;
  recordedDays: number;
  payableDays: number;
  payableHalfDayUnits: number;
}

export function summarizeEmployeeMonthAttendance(
  records: readonly Pick<JsonAttendanceRecord, "date" | "status">[],
  year: number,
  month: number
): MonthlyAttendanceStats {
  const prefix = getMonthPrefix(year, month);
  let presentDays = 0;
  let absentDays = 0;
  const halfDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let sundayOffDays = 0;
  let holidayMarks = 0;

  for (const record of records) {
    if (!record.date.startsWith(prefix)) continue;

    switch (record.status) {
      case "Present":
        presentDays += 1;
        break;
      case "Absent":
        absentDays += 1;
        break;
      case "Paid Leave":
        paidLeaveDays += 1;
        break;
      case "Unpaid Leave":
        unpaidLeaveDays += 1;
        break;
      case "Sunday / Weekly Off":
        sundayOffDays += 1;
        break;
      case "Government Holiday":
        holidayMarks += 1;
        break;
    }
  }

  const payableDays = presentDays + paidLeaveDays;
  const payableHalfDayUnits = payableDays * 2;

  return {
    presentDays,
    absentDays,
    halfDays,
    paidLeaveDays,
    unpaidLeaveDays,
    sundayOffDays,
    holidayMarks,
    recordedDays:
      presentDays +
      absentDays +
      halfDays +
      paidLeaveDays +
      unpaidLeaveDays +
      sundayOffDays +
      holidayMarks,
    payableDays,
    payableHalfDayUnits,
  };
}

export interface EmployeeMonthlySalaryPreview {
  salaryMode?: SalaryCalculationMode;
  monthlySalary: string;
  workingDays: number;
  dailySalary: string;
  payableDays: number;
  earnedSalary: string;
}

export function calculateEmployeeMonthlySalaryPreview(params: {
  monthlySalary: string;
  workingDays: number;
  payableHalfDayUnits: number;
}): EmployeeMonthlySalaryPreview {
  const monthlyPaise = parseMoneyToPaise(params.monthlySalary);
  const workingDaysBig = BigInt(params.workingDays);
  const dailyPaise =
    workingDaysBig > 0n
      ? divideAndRoundHalfUp(monthlyPaise, workingDaysBig)
      : 0n;

  const earnedPaise =
    workingDaysBig > 0n
      ? divideAndRoundHalfUp(
          monthlyPaise * BigInt(params.payableHalfDayUnits),
          workingDaysBig * 2n
        )
      : 0n;

  return {
    monthlySalary: formatPaiseToDecimal(monthlyPaise),
    workingDays: params.workingDays,
    dailySalary: formatPaiseToDecimal(dailyPaise),
    payableDays: params.payableHalfDayUnits / 2,
    earnedSalary: formatPaiseToDecimal(earnedPaise),
  };
}

export const ATTENDANCE_STATUS_OPTIONS: readonly AttendanceStatus[] = [
  "Present",
  "Absent",
  "Paid Leave",
  "Unpaid Leave",
  "Sunday / Weekly Off",
  "Government Holiday",
];

export const WORKING_DAY_MARK_STATUSES: readonly AttendanceStatus[] = [
  "Present",
  "Absent",
  "Paid Leave",
  "Unpaid Leave",
];

