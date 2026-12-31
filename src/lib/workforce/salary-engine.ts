import type {
  JsonAttendanceRecord,
  JsonEmployeeRecord,
  JsonHolidayRecord,
  JsonPayrollSalaryPeriod,
  JsonSalaryHistoryRecord,
  SalaryCalculationMode,
} from "../stores/json-store";
import {
  calculateMonthWorkingDays,
  divideAndRoundHalfUp,
  formatIsoDateParts,
  formatPaiseToDecimal,
  getDaysInMonth,
  getMonthPrefix,
  getPreviousDayIso,
  parseMoneyToPaise,
  type MonthWorkingDaysSummary,
} from "./calculations";

export const STANDARD_SALARY_DAYS = 30;

function mapCalendarDayToStandard30(
  dayIndex: number,
  totalCalendarDays: number
): number {
  if (dayIndex <= 0) return 0;
  if (totalCalendarDays <= 0 || dayIndex >= totalCalendarDays) {
    return STANDARD_SALARY_DAYS;
  }
  return Math.round((dayIndex * STANDARD_SALARY_DAYS) / totalCalendarDays);
}

export interface EmployeeSalaryCalculationResult {
  year: number;
  month: number;
  periodKey: string;
  salaryMode: SalaryCalculationMode;
  workingDaysSummary: MonthWorkingDaysSummary;
  applicableMonthlySalary: string;
  isProrated: boolean;
  salaryPeriods: JsonPayrollSalaryPeriod[];
  presentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  sundayOffDays: number;
  holidayMarks: number;
  payableDays: number;
  payableHalfDayUnits: number;
  dailySalary: string;
  earnedSalary: string;
}

interface ResolvedSalarySegment {
  startDate: string;
  endDate: string;
  monthlySalary: string;
}

/**
 * Resolves contiguous salary segments across [monthStart .. monthEnd] using employeeSalaryHistory.
 * If a salary revision occurs mid-month, the previous salary applies strictly before effectiveDate
 * and the new salary applies from effectiveDate onward.
 * Returns an empty array if the employee has no salary active on or before monthEnd.
 */
export function resolveMonthSalarySegments(params: {
  employee: Pick<JsonEmployeeRecord, "monthlySalary" | "joiningDate">;
  salaryHistory: readonly JsonSalaryHistoryRecord[];
  year: number;
  month: number;
}): ResolvedSalarySegment[] {
  const totalDays = getDaysInMonth(params.year, params.month);
  const monthStart = formatIsoDateParts(params.year, params.month, 1);
  const monthEnd = formatIsoDateParts(params.year, params.month, totalDays);

  const sortedHistory = [...params.salaryHistory].sort((a, b) => {
    const dateCmp = a.effectiveDate.localeCompare(b.effectiveDate);
    if (dateCmp !== 0) return dateCmp;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const upToMonthEnd = sortedHistory.filter(
    (entry) => entry.effectiveDate <= monthEnd
  );

  if (upToMonthEnd.length === 0) {
    if (sortedHistory.length > 0) {
      // All recorded salary revisions start in a future month; employee had no active salary here.
      return [];
    }
    if (params.employee.joiningDate > monthEnd) {
      return [];
    }
    return [
      {
        startDate: monthStart,
        endDate: monthEnd,
        monthlySalary: formatPaiseToDecimal(
          parseMoneyToPaise(params.employee.monthlySalary)
        ),
      },
    ];
  }

  // Latest revision effective on or before the 1st of the month defines the baseline rate.
  let baselineEntry: JsonSalaryHistoryRecord | null = null;
  const midMonthByDate = new Map<string, JsonSalaryHistoryRecord>();

  for (const entry of upToMonthEnd) {
    if (entry.effectiveDate <= monthStart) {
      baselineEntry = entry;
    } else {
      // Later entry on the same effectiveDate supersedes earlier same-day entries.
      midMonthByDate.set(entry.effectiveDate, entry);
    }
  }

  const midMonthEntries = Array.from(midMonthByDate.values()).sort((a, b) =>
    a.effectiveDate.localeCompare(b.effectiveDate)
  );

  const segments: ResolvedSalarySegment[] = [];

  if (baselineEntry) {
    let currentStart = monthStart;
    let currentSalary = formatPaiseToDecimal(
      parseMoneyToPaise(baselineEntry.newSalary)
    );

    for (const change of midMonthEntries) {
      const nextSalary = formatPaiseToDecimal(
        parseMoneyToPaise(change.newSalary)
      );
      if (nextSalary === currentSalary) {
        continue;
      }
      segments.push({
        startDate: currentStart,
        endDate: getPreviousDayIso(change.effectiveDate),
        monthlySalary: currentSalary,
      });
      currentStart = change.effectiveDate;
      currentSalary = nextSalary;
    }

    segments.push({
      startDate: currentStart,
      endDate: monthEnd,
      monthlySalary: currentSalary,
    });
  } else {
    // Employee's earliest salary effectiveDate begins mid-month (e.g., mid-month onboarding).
    const first = midMonthEntries[0];
    let currentStart = first.effectiveDate;
    let currentSalary = formatPaiseToDecimal(parseMoneyToPaise(first.newSalary));

    for (let i = 1; i < midMonthEntries.length; i++) {
      const change = midMonthEntries[i];
      const nextSalary = formatPaiseToDecimal(
        parseMoneyToPaise(change.newSalary)
      );
      if (nextSalary === currentSalary) {
        continue;
      }
      segments.push({
        startDate: currentStart,
        endDate: getPreviousDayIso(change.effectiveDate),
        monthlySalary: currentSalary,
      });
      currentStart = change.effectiveDate;
      currentSalary = nextSalary;
    }

    segments.push({
      startDate: currentStart,
      endDate: monthEnd,
      monthlySalary: currentSalary,
    });
  }

  return segments;
}

/**
 * Calculates an employee's monthly salary using historical salary effective dates
 * and integer-paise arithmetic on a fixed 30-day monthly salary basis:
 * - Regular: full 30-day month basis (including Sundays and paid holidays), deducting only Absent (1) and Unpaid Leave (1) using monthlySalary / 30.
 * - Irregular: strictly (monthlySalary / 30) × Present Days only (ignoring Paid Leave).
 */
export function calculateEmployeeMonthlySalary(params: {
  employee: Pick<
    JsonEmployeeRecord,
    "monthlySalary" | "joiningDate" | "salaryMode"
  >;
  salaryHistory: readonly JsonSalaryHistoryRecord[];
  attendance: readonly JsonAttendanceRecord[];
  holidays: readonly JsonHolidayRecord[];
  year: number;
  month: number;
  salaryMode?: SalaryCalculationMode;
}): EmployeeSalaryCalculationResult {
  const workingDaysSummary = calculateMonthWorkingDays(
    params.year,
    params.month,
    params.holidays
  );
  const salaryMode: SalaryCalculationMode =
    params.salaryMode ?? params.employee.salaryMode ?? "Regular";
  const salaryBasisDaysBig = BigInt(STANDARD_SALARY_DAYS);
  const monthPrefix = getMonthPrefix(params.year, params.month);
  const periodKey = `${String(params.year).padStart(4, "0")}-${String(params.month).padStart(2, "0")}`;

  const monthAttendance = params.attendance.filter((a) =>
    a.date.startsWith(monthPrefix)
  );
  const resolvedSegments = resolveMonthSalarySegments({
    employee: params.employee,
    salaryHistory: params.salaryHistory,
    year: params.year,
    month: params.month,
  });

  if (resolvedSegments.length === 0) {
    return {
      year: params.year,
      month: params.month,
      periodKey,
      salaryMode,
      workingDaysSummary,
      applicableMonthlySalary: "0.00",
      isProrated: false,
      salaryPeriods: [],
      presentDays: 0,
      halfDays: 0,
      paidLeaveDays: 0,
      unpaidLeaveDays: 0,
      absentDays: 0,
      sundayOffDays: 0,
      holidayMarks: 0,
      payableDays: 0,
      payableHalfDayUnits: 0,
      dailySalary: "0.00",
      earnedSalary: "0.00",
    };
  }

  const salaryPeriods: JsonPayrollSalaryPeriod[] = [];
  let totalPresent = 0;
  let totalHalf = 0;
  let totalPaidLeave = 0;
  let totalUnpaidLeave = 0;
  let totalAbsent = 0;
  let totalSundayOff = 0;
  let totalHolidayMarks = 0;
  let totalPayableHalfUnits = 0;
  let totalEarnedPaise = 0n;

  for (const seg of resolvedSegments) {
    let presentDays = 0;
    const halfDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let absentDays = 0;
    let sundayOffDays = 0;
    let holidayMarks = 0;

    for (const rec of monthAttendance) {
      if (rec.date < seg.startDate || rec.date > seg.endDate) continue;
      switch (rec.status) {
        case "Present":
          presentDays += 1;
          break;
        case "Paid Leave":
          paidLeaveDays += 1;
          break;
        case "Unpaid Leave":
          unpaidLeaveDays += 1;
          break;
        case "Absent":
          absentDays += 1;
          break;
        case "Sunday / Weekly Off":
          sundayOffDays += 1;
          break;
        case "Government Holiday":
          // Paid holidays are already removed from workingDays denominator; never add to payable days.
          holidayMarks += 1;
          break;
      }
    }

    const monthlyPaise = parseMoneyToPaise(seg.monthlySalary);
    const startDayNum = Number.parseInt(seg.startDate.slice(8, 10), 10);
    const endDayNum = Number.parseInt(seg.endDate.slice(8, 10), 10);
    const segmentStandardDays =
      mapCalendarDayToStandard30(
        endDayNum,
        workingDaysSummary.totalCalendarDays
      ) -
      mapCalendarDayToStandard30(
        startDayNum - 1,
        workingDaysSummary.totalCalendarDays
      );
    let payableHalfDayUnits = 0;

    if (salaryMode === "Irregular") {
      // Strictly Present Days only (monthlySalary / 30 * presentDays)
      payableHalfDayUnits = presentDays * 2;
    } else {
      // Regular: 30-day monthly basis including Sundays & holidays, deducting only Absent and Unpaid Leave
      const deductHalfUnits = absentDays * 2 + unpaidLeaveDays * 2;
      payableHalfDayUnits = Math.max(
        0,
        segmentStandardDays * 2 - deductHalfUnits
      );
    }

    const dailyPaise =
      salaryBasisDaysBig > 0n
        ? divideAndRoundHalfUp(monthlyPaise, salaryBasisDaysBig)
        : 0n;
    const earnedPaise =
      salaryBasisDaysBig > 0n
        ? divideAndRoundHalfUp(
            monthlyPaise * BigInt(payableHalfDayUnits),
            salaryBasisDaysBig * 2n
          )
        : 0n;

    salaryPeriods.push({
      startDate: seg.startDate,
      endDate: seg.endDate,
      monthlySalary: seg.monthlySalary,
      dailySalary: formatPaiseToDecimal(dailyPaise),
      presentDays,
      halfDays,
      paidLeaveDays,
      unpaidLeaveDays,
      absentDays,
      sundayOffDays,
      holidayMarks,
      payableDays: payableHalfDayUnits / 2,
      payableHalfDayUnits,
      earnedSalary: formatPaiseToDecimal(earnedPaise),
    });

    totalPresent += presentDays;
    totalHalf += halfDays;
    totalPaidLeave += paidLeaveDays;
    totalUnpaidLeave += unpaidLeaveDays;
    totalAbsent += absentDays;
    totalSundayOff += sundayOffDays;
    totalHolidayMarks += holidayMarks;
    totalPayableHalfUnits += payableHalfDayUnits;
    totalEarnedPaise += earnedPaise;
  }

  const endOfPeriod = salaryPeriods[salaryPeriods.length - 1];

  return {
    year: params.year,
    month: params.month,
    periodKey,
    salaryMode,
    workingDaysSummary,
    applicableMonthlySalary: endOfPeriod.monthlySalary,
    isProrated: salaryPeriods.length > 1,
    salaryPeriods,
    presentDays: totalPresent,
    halfDays: totalHalf,
    paidLeaveDays: totalPaidLeave,
    unpaidLeaveDays: totalUnpaidLeave,
    absentDays: totalAbsent,
    sundayOffDays: totalSundayOff,
    holidayMarks: totalHolidayMarks,
    payableDays: totalPayableHalfUnits / 2,
    payableHalfDayUnits: totalPayableHalfUnits,
    dailySalary: endOfPeriod.dailySalary,
    earnedSalary: formatPaiseToDecimal(totalEarnedPaise),
  };
}
