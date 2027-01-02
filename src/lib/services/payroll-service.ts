import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "../db";
import { getDataStorageMode } from "../env";
import {
  mutateJsonStore,
  readJsonStore,
  type CashTransferMethod,
  type JsonAdvanceAdjustmentRecord,
  type JsonAdvanceRecord,
  type JsonErpDataFile,
  type JsonPayrollAdjustmentRecord,
  type JsonPayrollRecord,
  type JsonSalaryPaymentRecord,
  type PayrollAdjustmentType,
  type PayrollStatus,
  type SalaryCalculationMode,
} from "../stores/json-store";
import {
  generateSequentialCode,
  isPrismaUniqueConstraintError,
  toAdvanceAdjustmentRecord,
  toAdvanceRecord,
  toAttendanceRecord,
  toEmployeeRecord,
  toHolidayRecord,
  toPayrollAdjustmentRecord,
  toPayrollRecord,
  toSalaryHistoryRecord,
  toSalaryPaymentRecord,
} from "../stores/prisma-workforce-mappers";
import {
  formatIsoDateParts,
  formatPaiseToDecimal,
  getDaysInMonth,
  getMonthPrefix,
  getTodayIsoDate,
  parseMoneyToPaise,
  parseSignedMoneyToPaise,
} from "../workforce/calculations";
import { calculateEmployeeMonthlySalary } from "../workforce/salary-engine";
import {
  WorkforceConflictError,
  WorkforceNotFoundError,
  WorkforceRuleError,
} from "../workforce/workforce-errors";

function isPrismaMode(): boolean {
  return getDataStorageMode() === "prisma";
}

export function getPayrollPeriodBounds(year: number, month: number) {
  const days = getDaysInMonth(year, month);
  return {
    periodKey: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`,
    monthStart: formatIsoDateParts(year, month, 1),
    monthEnd: formatIsoDateParts(year, month, days),
  };
}

export function computeEmployeeAdvanceMetrics(
  data: Pick<JsonErpDataFile, "advances" | "payrolls">,
  employeeId: string,
  period?: { year: number; month: number }
): {
  totalEffectiveAdvancesPaise: bigint;
  totalDeductedInPayrollsPaise: bigint;
  outstandingBalancePaise: bigint;
  advanceCount: number;
} {
  const monthPrefix = period
    ? getMonthPrefix(period.year, period.month)
    : null;
  const periodKey = period
    ? getPayrollPeriodBounds(period.year, period.month).periodKey
    : null;

  let totalEffectiveAdvancesPaise = 0n;
  let advanceCount = 0;
  for (const adv of data.advances) {
    if (adv.employeeId !== employeeId) continue;
    if (monthPrefix && !adv.advanceDate.startsWith(monthPrefix)) continue;
    advanceCount += 1;
    if (adv.status !== "Reversed") {
      totalEffectiveAdvancesPaise += parseMoneyToPaise(adv.amount);
    }
  }

  let totalDeductedInPayrollsPaise = 0n;
  for (const payroll of data.payrolls) {
    if (payroll.employeeId !== employeeId || payroll.status === "Draft") {
      continue;
    }
    if (periodKey && payroll.periodKey !== periodKey) {
      continue;
    }
    totalDeductedInPayrollsPaise += parseMoneyToPaise(payroll.advanceDeduction);
  }

  const outstandingBalancePaise =
    totalEffectiveAdvancesPaise > totalDeductedInPayrollsPaise
      ? totalEffectiveAdvancesPaise - totalDeductedInPayrollsPaise
      : 0n;

  return {
    totalEffectiveAdvancesPaise,
    totalDeductedInPayrollsPaise,
    outstandingBalancePaise,
    advanceCount,
  };
}

export function computeMonthlyAdvanceSnapshotForEmployee(params: {
  data: Pick<JsonErpDataFile, "advances" | "payrolls">;
  employeeId: string;
  year: number;
  month: number;
  excludePayrollId?: string;
}): {
  previousAdvanceBalancePaise: bigint;
  currentMonthAdvancesPaise: bigint;
  availableAdvanceBalancePaise: bigint;
  globalRemainingUnallocatedPaise: bigint;
} {
  const { periodKey, monthStart, monthEnd } = getPayrollPeriodBounds(
    params.year,
    params.month
  );

  let currentMonthAdvancesPaise = 0n;

  for (const adv of params.data.advances) {
    if (adv.employeeId !== params.employeeId || adv.status === "Reversed") {
      continue;
    }
    if (adv.advanceDate >= monthStart && adv.advanceDate <= monthEnd) {
      currentMonthAdvancesPaise += parseMoneyToPaise(adv.amount);
    }
  }

  let deductionsInSameMonthOtherPayrollsPaise = 0n;

  for (const payroll of params.data.payrolls) {
    if (payroll.employeeId !== params.employeeId) continue;
    if (payroll.status === "Draft") continue;
    if (payroll.periodKey !== periodKey) continue;
    if (params.excludePayrollId && payroll.id === params.excludePayrollId) {
      continue;
    }
    deductionsInSameMonthOtherPayrollsPaise += parseMoneyToPaise(
      payroll.advanceDeduction
    );
  }

  // Each payroll month only considers advances taken within that same month (no prior-month carry-forward).
  const globalRemainingUnallocatedPaise =
    currentMonthAdvancesPaise > deductionsInSameMonthOtherPayrollsPaise
      ? currentMonthAdvancesPaise - deductionsInSameMonthOtherPayrollsPaise
      : 0n;

  return {
    previousAdvanceBalancePaise: 0n,
    currentMonthAdvancesPaise,
    availableAdvanceBalancePaise: currentMonthAdvancesPaise,
    globalRemainingUnallocatedPaise,
  };
}

function computeDefaultAdvanceDeductionPaise(params: {
  earnedSalaryPaise: bigint;
  availableAdvanceBalancePaise: bigint;
  globalRemainingUnallocatedPaise: bigint;
}): bigint {
  const maxAllowedByAdvance =
    params.availableAdvanceBalancePaise <
    params.globalRemainingUnallocatedPaise
      ? params.availableAdvanceBalancePaise
      : params.globalRemainingUnallocatedPaise;
  return maxAllowedByAdvance < params.earnedSalaryPaise
    ? maxAllowedByAdvance
    : params.earnedSalaryPaise;
}

type PayrollResolutionDataset = Pick<
  JsonErpDataFile,
  | "employees"
  | "employeeSalaryHistory"
  | "attendance"
  | "holidays"
  | "advances"
  | "payrolls"
>;

function resolveDraftPayrollLiveAdvances(
  data: PayrollResolutionDataset,
  payroll: JsonPayrollRecord
): JsonPayrollRecord {
  const employee = data.employees.find((e) => e.id === payroll.employeeId);
  const salaryMode: SalaryCalculationMode =
    payroll.salaryMode ?? employee?.salaryMode ?? "Regular";

  if (payroll.status !== "Draft") {
    return payroll.salaryMode ? payroll : { ...payroll, salaryMode };
  }

  let syncedPayroll = payroll;
  if (employee) {
    const calc = calculateEmployeeMonthlySalary({
      employee,
      salaryHistory: data.employeeSalaryHistory.filter(
        (s) => s.employeeId === employee.id
      ),
      attendance: data.attendance.filter((a) => a.employeeId === employee.id),
      holidays: data.holidays,
      year: payroll.year,
      month: payroll.month,
      salaryMode,
    });

    syncedPayroll = {
      ...payroll,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      designation: employee.designation,
      salaryMode: calc.salaryMode,
      monthlySalary: calc.applicableMonthlySalary,
      isProrated: calc.isProrated,
      salaryPeriods: calc.salaryPeriods,
      totalCalendarDays: calc.workingDaysSummary.totalCalendarDays,
      sundays: calc.workingDaysSummary.sundays,
      nonSundayHolidays: calc.workingDaysSummary.nonSundayHolidays,
      sundayHolidays: calc.workingDaysSummary.sundayHolidays,
      workingDays: calc.workingDaysSummary.workingDays,
      presentDays: calc.presentDays,
      halfDays: calc.halfDays,
      paidLeaveDays: calc.paidLeaveDays,
      unpaidLeaveDays: calc.unpaidLeaveDays,
      absentDays: calc.absentDays,
      payableDays: calc.payableDays,
      dailySalary: calc.dailySalary,
      earnedSalary: calc.earnedSalary,
    };
  }

  const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
    data,
    employeeId: syncedPayroll.employeeId,
    year: syncedPayroll.year,
    month: syncedPayroll.month,
    excludePayrollId: syncedPayroll.id,
  });
  const earnedPaise = parseMoneyToPaise(syncedPayroll.earnedSalary);
  const adjPaise = parseSignedMoneyToPaise(syncedPayroll.adjustmentTotal);
  const autoDeductionPaise = computeDefaultAdvanceDeductionPaise({
    earnedSalaryPaise: earnedPaise,
    availableAdvanceBalancePaise: advSnapshot.availableAdvanceBalancePaise,
    globalRemainingUnallocatedPaise:
      advSnapshot.globalRemainingUnallocatedPaise,
  });
  const netPaise = earnedPaise + adjPaise - autoDeductionPaise;
  const safeNetPaise = netPaise > 0n ? netPaise : 0n;
  const netFormatted = formatPaiseToDecimal(safeNetPaise);

  return {
    ...syncedPayroll,
    salaryMode,
    previousAdvanceBalance: formatPaiseToDecimal(
      advSnapshot.previousAdvanceBalancePaise
    ),
    currentMonthAdvances: formatPaiseToDecimal(
      advSnapshot.currentMonthAdvancesPaise
    ),
    availableAdvanceBalance: formatPaiseToDecimal(
      advSnapshot.availableAdvanceBalancePaise
    ),
    advanceDeduction: formatPaiseToDecimal(autoDeductionPaise),
    netSalary: netFormatted,
    remainingAmount: netFormatted,
  };
}

export interface AdvanceListFilters {
  year?: number;
  month?: number;
  search?: string;
  employeeId?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: "All" | CashTransferMethod;
}

function buildListAdvancesResult(
  data: Pick<
    JsonErpDataFile,
    "employees" | "advances" | "advanceAdjustments" | "payrolls"
  >,
  filters: AdvanceListFilters
) {
  const periodFilter =
    filters.year !== undefined && filters.month !== undefined
      ? { year: filters.year, month: filters.month }
      : undefined;
  const periodMonthPrefix = periodFilter
    ? getMonthPrefix(periodFilter.year, periodFilter.month)
    : null;
  const periodKey = periodFilter
    ? getPayrollPeriodBounds(periodFilter.year, periodFilter.month).periodKey
    : null;

  const scopedAdvances = periodMonthPrefix
    ? data.advances.filter((adv) =>
        adv.advanceDate.startsWith(periodMonthPrefix)
      )
    : data.advances;
  const scopedPayrolls = periodKey
    ? data.payrolls.filter((p) => p.periodKey === periodKey)
    : data.payrolls;

  const employeesById = new Map(data.employees.map((e) => [e.id, e]));
  const adjustmentsByAdvanceId = new Map<
    string,
    JsonAdvanceAdjustmentRecord[]
  >();

  for (const adj of data.advanceAdjustments) {
    const list = adjustmentsByAdvanceId.get(adj.advanceId) ?? [];
    list.push(adj);
    adjustmentsByAdvanceId.set(adj.advanceId, list);
  }

  const query = filters.search?.trim().toLowerCase() || "";

  const advances = [...scopedAdvances]
    .filter((adv) => {
      if (filters.employeeId && adv.employeeId !== filters.employeeId) {
        return false;
      }
      if (
        filters.paymentMethod &&
        filters.paymentMethod !== "All" &&
        adv.paymentMethod !== filters.paymentMethod
      ) {
        return false;
      }
      if (filters.startDate && adv.advanceDate < filters.startDate) {
        return false;
      }
      if (filters.endDate && adv.advanceDate > filters.endDate) {
        return false;
      }
      if (query) {
        const emp = employeesById.get(adv.employeeId);
        const matchesAdv =
          adv.advanceCode.toLowerCase().includes(query) ||
          adv.reason.toLowerCase().includes(query) ||
          adv.referenceNumber.toLowerCase().includes(query);
        const matchesEmp = emp
          ? emp.fullName.toLowerCase().includes(query) ||
            emp.employeeCode.toLowerCase().includes(query)
          : false;
        if (!matchesAdv && !matchesEmp) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.advanceDate.localeCompare(a.advanceDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    })
    .map((adv) => {
      const emp = employeesById.get(adv.employeeId);
      const adjustments = [...(adjustmentsByAdvanceId.get(adv.id) ?? [])].sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt)
      );
      return {
        ...adv,
        employeeCode: emp?.employeeCode ?? "—",
        employeeName: emp?.fullName ?? "Unknown Employee",
        employeeStatus: emp?.status ?? "Inactive",
        adjustments,
      };
    });

  let totalActiveAdvancesPaise = 0n;
  let totalFilteredAdvancesPaise = 0n;
  let totalReversedCount = 0;

  for (const adv of scopedAdvances) {
    if (adv.status === "Reversed") {
      totalReversedCount += 1;
    } else {
      totalActiveAdvancesPaise += parseMoneyToPaise(adv.amount);
    }
  }
  for (const adv of advances) {
    if (adv.status !== "Reversed") {
      totalFilteredAdvancesPaise += parseMoneyToPaise(adv.amount);
    }
  }

  let totalDeductedInPayrollsPaise = 0n;
  for (const p of scopedPayrolls) {
    if (p.status === "Draft") continue;
    totalDeductedInPayrollsPaise += parseMoneyToPaise(p.advanceDeduction);
  }
  const totalOutstandingBalancePaise =
    totalActiveAdvancesPaise > totalDeductedInPayrollsPaise
      ? totalActiveAdvancesPaise - totalDeductedInPayrollsPaise
      : 0n;

  const allAdvancesByEmployeeId = new Map<
    string,
    Array<
      JsonAdvanceRecord & {
        employeeCode: string;
        employeeName: string;
        employeeStatus: "Active" | "Inactive";
        adjustments: JsonAdvanceAdjustmentRecord[];
      }
    >
  >();

  const sortedAllAdvances = [...scopedAdvances].sort((a, b) => {
    const dateCmp = b.advanceDate.localeCompare(a.advanceDate);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAt.localeCompare(a.createdAt);
  });

  for (const adv of sortedAllAdvances) {
    const emp = employeesById.get(adv.employeeId);
    const adjustments = [...(adjustmentsByAdvanceId.get(adv.id) ?? [])].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt)
    );
    const enriched = {
      ...adv,
      employeeCode: emp?.employeeCode ?? "—",
      employeeName: emp?.fullName ?? "Unknown Employee",
      employeeStatus: emp?.status ?? ("Inactive" as const),
      adjustments,
    };
    const list = allAdvancesByEmployeeId.get(adv.employeeId) ?? [];
    list.push(enriched);
    allAdvancesByEmployeeId.set(adv.employeeId, list);
  }

  const allEmployeeBalances = [...data.employees]
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
    .map((emp) => {
      const metrics = computeEmployeeAdvanceMetrics(
        { advances: scopedAdvances, payrolls: scopedPayrolls },
        emp.id,
        periodFilter
      );
      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        designation: emp.designation,
        status: emp.status,
        totalAdvances: formatPaiseToDecimal(metrics.totalEffectiveAdvancesPaise),
        totalDeducted: formatPaiseToDecimal(
          metrics.totalDeductedInPayrollsPaise
        ),
        outstandingBalance: formatPaiseToDecimal(
          metrics.outstandingBalancePaise
        ),
        advanceCount: metrics.advanceCount,
      };
    });

  const employeeBalances = allEmployeeBalances.filter(
    (b) => b.advanceCount > 0 || parseMoneyToPaise(b.outstandingBalance) > 0n
  );

  const employeeLedger = allEmployeeBalances
    .filter((row) => {
      if (filters.employeeId && row.employeeId !== filters.employeeId) {
        return false;
      }
      if (query) {
        return (
          row.fullName.toLowerCase().includes(query) ||
          row.employeeCode.toLowerCase().includes(query) ||
          row.designation.toLowerCase().includes(query)
        );
      }
      return true;
    })
    .map((row) => ({
      ...row,
      advances: allAdvancesByEmployeeId.get(row.employeeId) ?? [],
    }));

  const monthlyMap = new Map<
    string,
    { periodKey: string; totalPaise: bigint; count: number }
  >();
  for (const adv of data.advances) {
    if (adv.status === "Reversed") continue;
    const periodKey = adv.advanceDate.slice(0, 7);
    const existing = monthlyMap.get(periodKey) ?? {
      periodKey,
      totalPaise: 0n,
      count: 0,
    };
    existing.totalPaise += parseMoneyToPaise(adv.amount);
    existing.count += 1;
    monthlyMap.set(periodKey, existing);
  }

  const monthlySummaries = Array.from(monthlyMap.values())
    .sort((a, b) => b.periodKey.localeCompare(a.periodKey))
    .map((item) => ({
      periodKey: item.periodKey,
      totalAmount: formatPaiseToDecimal(item.totalPaise),
      count: item.count,
    }));

  return {
    advances,
    summary: {
      totalActiveAdvances: formatPaiseToDecimal(totalActiveAdvancesPaise),
      filteredActiveAdvances: formatPaiseToDecimal(totalFilteredAdvancesPaise),
      totalDeductedInPayrolls: formatPaiseToDecimal(
        totalDeductedInPayrollsPaise
      ),
      totalOutstandingBalance: formatPaiseToDecimal(
        totalOutstandingBalancePaise
      ),
      totalReversedCount,
    },
    employeeBalances,
    employeeLedger,
    monthlySummaries,
    employees: [...data.employees].sort((a, b) =>
      a.employeeCode.localeCompare(b.employeeCode)
    ),
  };
}

export async function listAdvances(filters: AdvanceListFilters = {}) {
  if (isPrismaMode()) {
    const db = getDb();
    const monthPrefix =
      filters.year !== undefined && filters.month !== undefined
        ? getMonthPrefix(filters.year, filters.month)
        : undefined;
    const periodKey =
      filters.year !== undefined && filters.month !== undefined
        ? getPayrollPeriodBounds(filters.year, filters.month).periodKey
        : undefined;

    const [employeeRows, advanceRows, adjustmentRows, payrollRows] =
      await Promise.all([
        db.employee.findMany({ orderBy: { employeeCode: "asc" } }),
        db.advance.findMany({
          where: monthPrefix
            ? { advanceDate: { startsWith: monthPrefix } }
            : undefined,
          orderBy: [{ advanceDate: "desc" }, { createdAt: "desc" }],
        }),
        db.advanceAdjustment.findMany({ orderBy: { createdAt: "desc" } }),
        db.payroll.findMany({
          where: {
            ...(periodKey ? { periodKey } : {}),
            status: { not: "Draft" },
          },
        }),
      ]);

    return buildListAdvancesResult(
      {
        employees: employeeRows.map(toEmployeeRecord),
        advances: advanceRows.map(toAdvanceRecord),
        advanceAdjustments: adjustmentRows.map(toAdvanceAdjustmentRecord),
        payrolls: payrollRows.map(toPayrollRecord),
      },
      filters
    );
  }

  const data = await readJsonStore();
  return buildListAdvancesResult(data, filters);
}

export async function createAdvanceRecord(params: {
  input: {
    employeeId: string;
    advanceDate: string;
    amount: string;
    paymentMethod: CashTransferMethod;
    referenceNumber: string;
    reason: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonAdvanceRecord> {
  const normalizedAmount = formatPaiseToDecimal(
    parseMoneyToPaise(params.input.amount)
  );
  const trimmedRef = params.input.referenceNumber.trim();

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const employee = await tx.employee.findUnique({
          where: { id: params.input.employeeId },
        });
        if (!employee) {
          throw new WorkforceNotFoundError("Employee not found.");
        }

        if (trimmedRef) {
          const dupRef = await tx.advance.findFirst({
            where: {
              status: { not: "Reversed" },
              referenceNumber: { equals: trimmedRef, mode: "insensitive" },
            },
          });
          if (dupRef) {
            throw new WorkforceConflictError(
              `Reference number "${trimmedRef}" is already used on advance ${dupRef.advanceCode}.`
            );
          }
        }

        const existingCodes = await tx.advance.findMany({
          select: { advanceCode: true },
        });
        const advanceCode = generateSequentialCode(
          existingCodes.map((a) => a.advanceCode),
          "ADV"
        );

        const advance = await tx.advance.create({
          data: {
            advanceCode,
            employeeId: employee.id,
            advanceDate: params.input.advanceDate,
            originalAmount: normalizedAmount,
            amount: normalizedAmount,
            paymentMethod: params.input.paymentMethod,
            referenceNumber: trimmedRef,
            reason: params.input.reason.trim(),
            status: "Active",
            recordedByUserId: params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "ADVANCE_CREATED",
            entityType: "Advance",
            entityId: advance.id,
            details: {
              advanceCode: advance.advanceCode,
              employeeCode: employee.employeeCode,
              amount: normalizedAmount,
              paymentMethod: advance.paymentMethod,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return toAdvanceRecord(advance);
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError("Duplicate advance ID generated.");
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const employee = data.employees.find(
      (e) => e.id === params.input.employeeId
    );
    if (!employee) {
      throw new WorkforceNotFoundError("Employee not found.");
    }

    if (trimmedRef) {
      const dupRef = data.advances.find(
        (a) =>
          a.status !== "Reversed" &&
          a.referenceNumber.toLowerCase() === trimmedRef.toLowerCase()
      );
      if (dupRef) {
        throw new WorkforceConflictError(
          `Reference number "${trimmedRef}" is already used on advance ${dupRef.advanceCode}.`
        );
      }
    }

    const nowIso = new Date().toISOString();
    const advanceCode = generateSequentialCode(
      data.advances.map((a) => a.advanceCode),
      "ADV"
    );

    const advance: JsonAdvanceRecord = {
      id: randomUUID(),
      advanceCode,
      employeeId: employee.id,
      advanceDate: params.input.advanceDate,
      originalAmount: normalizedAmount,
      amount: normalizedAmount,
      paymentMethod: params.input.paymentMethod,
      referenceNumber: trimmedRef,
      reason: params.input.reason.trim(),
      status: "Active",
      recordedByUserId: params.actorUserId,
      reversedAt: null,
      reversedByUserId: null,
      reversalReason: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    data.advances.push(advance);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "ADVANCE_CREATED",
      entityType: "Advance",
      entityId: advance.id,
      details: {
        advanceCode: advance.advanceCode,
        employeeCode: employee.employeeCode,
        amount: advance.amount,
        paymentMethod: advance.paymentMethod,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return advance;
  });
}

export async function correctOrReverseAdvance(params: {
  advanceId: string;
  input: {
    action: "Correction" | "Reversal";
    newAmount?: string;
    advanceDate?: string;
    paymentMethod?: CashTransferMethod;
    referenceNumber?: string;
    reason?: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<{
  advance: JsonAdvanceRecord;
  adjustment: JsonAdvanceAdjustmentRecord;
}> {
  if (isPrismaMode()) {
    const db = getDb();
    return db.$transaction(async (tx) => {
      const advance = await tx.advance.findUnique({
        where: { id: params.advanceId },
      });
      if (!advance) {
        throw new WorkforceNotFoundError("Advance record not found.");
      }

      if (advance.status === "Reversed") {
        throw new WorkforceConflictError(
          `Advance ${advance.advanceCode} has already been deleted and cannot be modified again.`
        );
      }

      const previousAmountStr = advance.amount.toFixed(2);
      const oldAmountPaise = parseMoneyToPaise(previousAmountStr);
      const newAmountPaise =
        params.input.action === "Reversal"
          ? 0n
          : params.input.newAmount !== undefined
            ? parseMoneyToPaise(params.input.newAmount)
            : oldAmountPaise;

      const [empAdvances, empPayrolls] = await Promise.all([
        tx.advance.findMany({ where: { employeeId: advance.employeeId } }),
        tx.payroll.findMany({
          where: {
            employeeId: advance.employeeId,
            status: { not: "Draft" },
          },
        }),
      ]);

      const [advYearStr, advMonthStr] = advance.advanceDate.split("-");
      const advPeriod = {
        year: Number.parseInt(advYearStr, 10),
        month: Number.parseInt(advMonthStr, 10),
      };

      const metrics = computeEmployeeAdvanceMetrics(
        {
          advances: empAdvances.map(toAdvanceRecord),
          payrolls: empPayrolls.map(toPayrollRecord),
        },
        advance.employeeId,
        advPeriod
      );
      const movesToDifferentMonth =
        params.input.action === "Correction" &&
        params.input.advanceDate !== undefined &&
        params.input.advanceDate.slice(0, 7) !== advance.advanceDate.slice(0, 7);
      const replacementInSameMonthPaise = movesToDifferentMonth
        ? 0n
        : newAmountPaise;
      const projectedTotalAdvances =
        metrics.totalEffectiveAdvancesPaise -
        oldAmountPaise +
        replacementInSameMonthPaise;

      if (projectedTotalAdvances < metrics.totalDeductedInPayrollsPaise) {
        throw new WorkforceRuleError(
          `Cannot ${params.input.action === "Reversal" ? "delete" : "correct"} this advance because ₹${formatPaiseToDecimal(metrics.totalDeductedInPayrollsPaise)} has already been deducted in ${advance.advanceDate.slice(0, 7)} payrolls. Adjust payroll deductions first.`
        );
      }

      let nextRef = advance.referenceNumber;
      if (params.input.referenceNumber !== undefined) {
        const trimmedRef = params.input.referenceNumber.trim();
        if (trimmedRef) {
          const dupRef = await tx.advance.findFirst({
            where: {
              id: { not: advance.id },
              status: { not: "Reversed" },
              referenceNumber: { equals: trimmedRef, mode: "insensitive" },
            },
          });
          if (dupRef) {
            throw new WorkforceConflictError(
              `Reference number "${trimmedRef}" is already used on advance ${dupRef.advanceCode}.`
            );
          }
        }
        nextRef = trimmedRef;
      }

      const now = new Date();
      const newAmountFormatted = formatPaiseToDecimal(newAmountPaise);
      const trimmedReason = (params.input.reason ?? "").trim();

      const updatedAdvance = await tx.advance.update({
        where: { id: advance.id },
        data: {
          amount: newAmountFormatted,
          referenceNumber: nextRef,
          status: params.input.action === "Reversal" ? "Reversed" : "Corrected",
          reversedAt: params.input.action === "Reversal" ? now : advance.reversedAt,
          reversedByUserId:
            params.input.action === "Reversal"
              ? params.actorUserId
              : advance.reversedByUserId,
          reversalReason:
            params.input.action === "Reversal"
              ? trimmedReason || null
              : advance.reversalReason,
          advanceDate:
            params.input.action === "Correction" &&
            params.input.advanceDate !== undefined
              ? params.input.advanceDate
              : undefined,
          paymentMethod:
            params.input.action === "Correction" &&
            params.input.paymentMethod !== undefined
              ? params.input.paymentMethod
              : undefined,
        },
      });

      const createdAdj = await tx.advanceAdjustment.create({
        data: {
          advanceId: advance.id,
          employeeId: advance.employeeId,
          adjustmentType: params.input.action,
          previousAmount: previousAmountStr,
          newAmount: newAmountFormatted,
          reason: trimmedReason,
          performedByUserId: params.actorUserId,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action:
            params.input.action === "Reversal"
              ? "ADVANCE_REVERSED"
              : "ADVANCE_CORRECTED",
          entityType: "Advance",
          entityId: advance.id,
          details: {
            advanceCode: advance.advanceCode,
            previousAmount: previousAmountStr,
            newAmount: newAmountFormatted,
            reason: trimmedReason,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });

      return {
        advance: toAdvanceRecord(updatedAdvance),
        adjustment: toAdvanceAdjustmentRecord(createdAdj),
      };
    });
  }

  return mutateJsonStore((data) => {
    const advance = data.advances.find((a) => a.id === params.advanceId);
    if (!advance) {
      throw new WorkforceNotFoundError("Advance record not found.");
    }

    if (advance.status === "Reversed") {
      throw new WorkforceConflictError(
        `Advance ${advance.advanceCode} has already been deleted and cannot be modified again.`
      );
    }

    const oldAmountPaise = parseMoneyToPaise(advance.amount);
    const newAmountPaise =
      params.input.action === "Reversal"
        ? 0n
        : params.input.newAmount !== undefined
          ? parseMoneyToPaise(params.input.newAmount)
          : oldAmountPaise;

    const [advYearStr, advMonthStr] = advance.advanceDate.split("-");
    const advPeriod = {
      year: Number.parseInt(advYearStr, 10),
      month: Number.parseInt(advMonthStr, 10),
    };

    const metrics = computeEmployeeAdvanceMetrics(
      data,
      advance.employeeId,
      advPeriod
    );
    const movesToDifferentMonth =
      params.input.action === "Correction" &&
      params.input.advanceDate !== undefined &&
      params.input.advanceDate.slice(0, 7) !== advance.advanceDate.slice(0, 7);
    const replacementInSameMonthPaise = movesToDifferentMonth
      ? 0n
      : newAmountPaise;
    const projectedTotalAdvances =
      metrics.totalEffectiveAdvancesPaise -
      oldAmountPaise +
      replacementInSameMonthPaise;

    if (projectedTotalAdvances < metrics.totalDeductedInPayrollsPaise) {
      throw new WorkforceRuleError(
        `Cannot ${params.input.action === "Reversal" ? "delete" : "correct"} this advance because ₹${formatPaiseToDecimal(metrics.totalDeductedInPayrollsPaise)} has already been deducted in ${advance.advanceDate.slice(0, 7)} payrolls. Adjust payroll deductions first.`
      );
    }

    if (params.input.referenceNumber !== undefined) {
      const trimmedRef = params.input.referenceNumber.trim();
      if (trimmedRef) {
        const dupRef = data.advances.find(
          (a) =>
            a.id !== advance.id &&
            a.status !== "Reversed" &&
            a.referenceNumber.toLowerCase() === trimmedRef.toLowerCase()
        );
        if (dupRef) {
          throw new WorkforceConflictError(
            `Reference number "${trimmedRef}" is already used on advance ${dupRef.advanceCode}.`
          );
        }
      }
      advance.referenceNumber = trimmedRef;
    }

    const nowIso = new Date().toISOString();
    const newAmountFormatted = formatPaiseToDecimal(newAmountPaise);
    const previousAmountFormatted = advance.amount;
    const trimmedReason = (params.input.reason ?? "").trim();

    const adjustment: JsonAdvanceAdjustmentRecord = {
      id: randomUUID(),
      advanceId: advance.id,
      employeeId: advance.employeeId,
      adjustmentType: params.input.action,
      previousAmount: previousAmountFormatted,
      newAmount: newAmountFormatted,
      reason: trimmedReason,
      performedByUserId: params.actorUserId,
      createdAt: nowIso,
    };

    advance.amount = newAmountFormatted;
    if (params.input.action === "Reversal") {
      advance.status = "Reversed";
      advance.reversedAt = nowIso;
      advance.reversedByUserId = params.actorUserId;
      advance.reversalReason = trimmedReason || null;
    } else {
      advance.status = "Corrected";
      if (params.input.advanceDate !== undefined) {
        advance.advanceDate = params.input.advanceDate;
      }
      if (params.input.paymentMethod !== undefined) {
        advance.paymentMethod = params.input.paymentMethod;
      }
    }
    advance.updatedAt = nowIso;

    data.advanceAdjustments.push(adjustment);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action:
        params.input.action === "Reversal"
          ? "ADVANCE_REVERSED"
          : "ADVANCE_CORRECTED",
      entityType: "Advance",
      entityId: advance.id,
      details: {
        advanceCode: advance.advanceCode,
        previousAmount: previousAmountFormatted,
        newAmount: newAmountFormatted,
        reason: adjustment.reason,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return { advance, adjustment };
  });
}

export interface PayrollListFilters {
  year: number;
  month: number;
  search?: string;
  status?: "All" | PayrollStatus;
}

function buildListPayrollsResult(
  data: Pick<
    JsonErpDataFile,
    | "employees"
    | "employeeSalaryHistory"
    | "attendance"
    | "holidays"
    | "advances"
    | "payrolls"
    | "salaryPayments"
    | "payrollAdjustments"
  >,
  filters: PayrollListFilters
) {
  const { periodKey, monthEnd } = getPayrollPeriodBounds(
    filters.year,
    filters.month
  );
  const query = filters.search?.trim().toLowerCase() || "";
  const statusFilter = filters.status ?? "All";
  const monthPrefix = getMonthPrefix(filters.year, filters.month);

  const paymentsByPayrollId = new Map<string, JsonSalaryPaymentRecord[]>();
  for (const payment of data.salaryPayments) {
    const list = paymentsByPayrollId.get(payment.payrollId) ?? [];
    list.push(payment);
    paymentsByPayrollId.set(payment.payrollId, list);
  }

  const adjustmentsByPayrollId = new Map<
    string,
    JsonPayrollAdjustmentRecord[]
  >();
  for (const adj of data.payrollAdjustments) {
    const list = adjustmentsByPayrollId.get(adj.payrollId) ?? [];
    list.push(adj);
    adjustmentsByPayrollId.set(adj.payrollId, list);
  }

  const allPeriodPayrolls = data.payrolls
    .filter((p) => p.periodKey === periodKey)
    .map((p) => resolveDraftPayrollLiveAdvances(data, p));
  const existingEmployeeIds = new Set(
    allPeriodPayrolls.map((p) => p.employeeId)
  );

  let missingEligibleCount = 0;
  const eligibleEmployeesForDropdown = [];
  for (const emp of data.employees) {
    const hasMonthAttendance = data.attendance.some(
      (a) => a.employeeId === emp.id && a.date.startsWith(monthPrefix)
    );
    const advMetrics = computeEmployeeAdvanceMetrics(data, emp.id, {
      year: filters.year,
      month: filters.month,
    });
    const isEligible =
      emp.status === "Active"
        ? emp.joiningDate <= monthEnd ||
          hasMonthAttendance ||
          advMetrics.outstandingBalancePaise > 0n
        : hasMonthAttendance || advMetrics.outstandingBalancePaise > 0n;

    if (isEligible) {
      eligibleEmployeesForDropdown.push({
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        status: emp.status,
        hasPayroll: existingEmployeeIds.has(emp.id),
      });
      if (!existingEmployeeIds.has(emp.id)) {
        missingEligibleCount += 1;
      }
    }
  }

  let totalEarnedPaise = 0n;
  let totalDeductionPaise = 0n;
  let totalPaidPaise = 0n;
  let totalRemainingPaise = 0n;

  for (const p of allPeriodPayrolls) {
    totalEarnedPaise += parseMoneyToPaise(p.earnedSalary);
    totalDeductionPaise += parseMoneyToPaise(p.advanceDeduction);
    totalPaidPaise += parseMoneyToPaise(p.paidAmount);
    totalRemainingPaise += parseMoneyToPaise(p.remainingAmount);
  }

  const payrolls = [...allPeriodPayrolls]
    .filter((p) => {
      if (statusFilter !== "All" && p.status !== statusFilter) return false;
      if (query) {
        return (
          p.employeeName.toLowerCase().includes(query) ||
          p.employeeCode.toLowerCase().includes(query) ||
          p.payrollCode.toLowerCase().includes(query)
        );
      }
      return true;
    })
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
    .map((p) => ({
      ...p,
      payments: [...(paymentsByPayrollId.get(p.id) ?? [])].sort((a, b) =>
        b.paymentDate.localeCompare(a.paymentDate)
      ),
      adjustments: [...(adjustmentsByPayrollId.get(p.id) ?? [])].sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt)
      ),
    }));

  return {
    year: filters.year,
    month: filters.month,
    periodKey,
    payrolls,
    summary: {
      totalEmployees: allPeriodPayrolls.length,
      totalEarnedSalary: formatPaiseToDecimal(totalEarnedPaise),
      totalAdvancesDeducted: formatPaiseToDecimal(totalDeductionPaise),
      totalSalaryPaid: formatPaiseToDecimal(totalPaidPaise),
      totalRemainingPayable: formatPaiseToDecimal(totalRemainingPaise),
      missingEligibleCount,
    },
    eligibleEmployees: eligibleEmployeesForDropdown.sort((a, b) =>
      a.employeeCode.localeCompare(b.employeeCode)
    ),
  };
}

export async function listPayrolls(filters: PayrollListFilters) {
  if (isPrismaMode()) {
    const db = getDb();
    const { periodKey, monthEnd } = getPayrollPeriodBounds(
      filters.year,
      filters.month
    );
    const monthPrefix = getMonthPrefix(filters.year, filters.month);

    const [
      employeeRows,
      periodPayrollRows,
      otherNonDraftPayrollRows,
      attendanceRows,
      holidayRows,
      salaryHistoryRows,
      advanceRows,
    ] = await Promise.all([
      db.employee.findMany({ orderBy: { employeeCode: "asc" } }),
      db.payroll.findMany({
        where: { periodKey },
        orderBy: { employeeCode: "asc" },
      }),
      db.payroll.findMany({
        where: { periodKey: { not: periodKey }, status: { not: "Draft" } },
      }),
      db.attendance.findMany({
        where: { date: { startsWith: monthPrefix } },
      }),
      db.holiday.findMany({
        where: { date: { startsWith: monthPrefix } },
      }),
      db.employeeSalaryHistory.findMany({
        where: { effectiveDate: { lte: monthEnd } },
        orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
      }),
      db.advance.findMany({ where: { status: { not: "Reversed" } } }),
    ]);

    const periodPayrollIds = periodPayrollRows.map((p) => p.id);
    const [paymentRows, adjustmentRows] =
      periodPayrollIds.length > 0
        ? await Promise.all([
            db.salaryPayment.findMany({
              where: { payrollId: { in: periodPayrollIds } },
            }),
            db.payrollAdjustment.findMany({
              where: { payrollId: { in: periodPayrollIds } },
            }),
          ])
        : [[], []];

    return buildListPayrollsResult(
      {
        employees: employeeRows.map(toEmployeeRecord),
        employeeSalaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
        attendance: attendanceRows.map(toAttendanceRecord),
        holidays: holidayRows.map(toHolidayRecord),
        advances: advanceRows.map(toAdvanceRecord),
        payrolls: [
          ...periodPayrollRows.map(toPayrollRecord),
          ...otherNonDraftPayrollRows.map(toPayrollRecord),
        ],
        salaryPayments: paymentRows.map(toSalaryPaymentRecord),
        payrollAdjustments: adjustmentRows.map(toPayrollAdjustmentRecord),
      },
      filters
    );
  }

  const data = await readJsonStore();
  return buildListPayrollsResult(data, filters);
}

export async function generateMonthlyPayrolls(params: {
  year: number;
  month: number;
  employeeId?: string;
  actorUserId: string;
  ipAddress: string | null;
}) {
  const { periodKey, monthEnd } = getPayrollPeriodBounds(
    params.year,
    params.month
  );
  const monthPrefix = getMonthPrefix(params.year, params.month);

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const targetEmployeeRows = params.employeeId
          ? await tx.employee.findMany({ where: { id: params.employeeId } })
          : await tx.employee.findMany({ orderBy: { employeeCode: "asc" } });

        if (params.employeeId && targetEmployeeRows.length === 0) {
          throw new WorkforceNotFoundError("Employee not found.");
        }

        const targetEmployees = targetEmployeeRows.map(toEmployeeRecord);
        const targetIds = targetEmployees.map((e) => e.id);

        const [
          existingPeriodRows,
          allCodeRows,
          attendanceRows,
          holidayRows,
          salaryHistoryRows,
          advanceRows,
          nonDraftPayrollRows,
        ] = await Promise.all([
          tx.payroll.findMany({
            where: { periodKey, employeeId: { in: targetIds } },
          }),
          tx.payroll.findMany({ select: { payrollCode: true } }),
          tx.attendance.findMany({
            where: {
              employeeId: { in: targetIds },
              date: { startsWith: monthPrefix },
            },
          }),
          tx.holiday.findMany({
            where: { date: { startsWith: monthPrefix } },
          }),
          tx.employeeSalaryHistory.findMany({
            where: {
              employeeId: { in: targetIds },
              effectiveDate: { lte: monthEnd },
            },
            orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
          }),
          tx.advance.findMany({
            where: {
              employeeId: { in: targetIds },
              status: { not: "Reversed" },
            },
          }),
          tx.payroll.findMany({
            where: {
              employeeId: { in: targetIds },
              status: { not: "Draft" },
            },
          }),
        ]);

        const existingByEmpId = new Map(
          existingPeriodRows.map((p) => [p.employeeId, toPayrollRecord(p)])
        );
        const knownCodes = allCodeRows.map((r) => r.payrollCode);
        const mappedHolidays = holidayRows.map(toHolidayRecord);
        const mappedAdvances = advanceRows.map(toAdvanceRecord);
        const mappedNonDraftPayrolls = nonDraftPayrollRows.map(toPayrollRecord);
        const mappedAttendance = attendanceRows.map(toAttendanceRecord);
        const mappedSalaryHistory = salaryHistoryRows.map(
          toSalaryHistoryRecord
        );

        const generated: JsonPayrollRecord[] = [];
        const skippedExisting: JsonPayrollRecord[] = [];

        for (const emp of targetEmployees) {
          const existing = existingByEmpId.get(emp.id);
          if (existing) {
            if (params.employeeId) {
              throw new WorkforceConflictError(
                `Payroll ${existing.payrollCode} already exists for ${emp.fullName} in ${periodKey}.`
              );
            }
            skippedExisting.push(existing);
            continue;
          }

          const empAttendance = mappedAttendance.filter(
            (a) => a.employeeId === emp.id
          );
          const hasMonthAttendance = empAttendance.length > 0;
          const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
            data: { advances: mappedAdvances, payrolls: mappedNonDraftPayrolls },
            employeeId: emp.id,
            year: params.year,
            month: params.month,
          });

          const isEligible =
            emp.status === "Active"
              ? emp.joiningDate <= monthEnd ||
                hasMonthAttendance ||
                advSnapshot.availableAdvanceBalancePaise > 0n
              : hasMonthAttendance ||
                advSnapshot.availableAdvanceBalancePaise > 0n;

          if (!isEligible) {
            if (params.employeeId) {
              throw new WorkforceRuleError(
                `${emp.fullName} is ${emp.status} with no attendance or outstanding advance balance for ${periodKey}.`
              );
            }
            continue;
          }

          const empSalaryHistory = mappedSalaryHistory.filter(
            (s) => s.employeeId === emp.id
          );
          const salaryMode: SalaryCalculationMode = emp.salaryMode ?? "Regular";
          const calc = calculateEmployeeMonthlySalary({
            employee: emp,
            salaryHistory: empSalaryHistory,
            attendance: empAttendance,
            holidays: mappedHolidays,
            year: params.year,
            month: params.month,
            salaryMode,
          });

          const payrollCode = generateSequentialCode(knownCodes, "PRL");
          knownCodes.push(payrollCode);

          const earnedPaise = parseMoneyToPaise(calc.earnedSalary);
          const autoDeductionPaise = computeDefaultAdvanceDeductionPaise({
            earnedSalaryPaise: earnedPaise,
            availableAdvanceBalancePaise:
              advSnapshot.availableAdvanceBalancePaise,
            globalRemainingUnallocatedPaise:
              advSnapshot.globalRemainingUnallocatedPaise,
          });
          const netSalaryFormatted = formatPaiseToDecimal(
            earnedPaise - autoDeductionPaise
          );

          const createdRow = await tx.payroll.create({
            data: {
              payrollCode,
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.fullName,
              designation: emp.designation,
              year: params.year,
              month: params.month,
              periodKey,
              salaryMode: calc.salaryMode,
              monthlySalary: calc.applicableMonthlySalary,
              isProrated: calc.isProrated,
              salaryPeriods:
                calc.salaryPeriods as unknown as Prisma.InputJsonValue,
              totalCalendarDays: calc.workingDaysSummary.totalCalendarDays,
              sundays: calc.workingDaysSummary.sundays,
              nonSundayHolidays: calc.workingDaysSummary.nonSundayHolidays,
              sundayHolidays: calc.workingDaysSummary.sundayHolidays,
              workingDays: calc.workingDaysSummary.workingDays,
              presentDays: calc.presentDays,
              halfDays: calc.halfDays,
              paidLeaveDays: calc.paidLeaveDays,
              unpaidLeaveDays: calc.unpaidLeaveDays,
              absentDays: calc.absentDays,
              payableDays: calc.payableDays,
              dailySalary: calc.dailySalary,
              earnedSalary: calc.earnedSalary,
              previousAdvanceBalance: formatPaiseToDecimal(
                advSnapshot.previousAdvanceBalancePaise
              ),
              currentMonthAdvances: formatPaiseToDecimal(
                advSnapshot.currentMonthAdvancesPaise
              ),
              availableAdvanceBalance: formatPaiseToDecimal(
                advSnapshot.availableAdvanceBalancePaise
              ),
              advanceDeduction: formatPaiseToDecimal(autoDeductionPaise),
              adjustmentTotal: "0.00",
              netSalary: netSalaryFormatted,
              paidAmount: "0.00",
              remainingAmount: netSalaryFormatted,
              status: "Draft",
              reviewNotes: "",
              generatedByUserId: params.actorUserId,
            },
          });

          const record = toPayrollRecord(createdRow);
          generated.push(record);

          await tx.auditLog.create({
            data: {
              userId: params.actorUserId,
              action: "PAYROLL_GENERATED",
              entityType: "Payroll",
              entityId: record.id,
              details: {
                payrollCode: record.payrollCode,
                employeeCode: record.employeeCode,
                periodKey: record.periodKey,
                earnedSalary: record.earnedSalary,
              } as Prisma.InputJsonValue,
              ipAddress: params.ipAddress,
            },
          });
        }

        if (generated.length === 0 && skippedExisting.length > 0) {
          throw new WorkforceConflictError(
            `Payroll has already been generated for all ${skippedExisting.length} eligible employee(s) in ${periodKey}.`
          );
        }

        return {
          generatedCount: generated.length,
          skippedExistingCount: skippedExisting.length,
          payrolls: generated,
        };
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError(
          `Payroll already exists for one or more selected employees in ${periodKey}.`
        );
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const targetEmployees = params.employeeId
      ? data.employees.filter((e) => e.id === params.employeeId)
      : [...data.employees].sort((a, b) =>
          a.employeeCode.localeCompare(b.employeeCode)
        );

    if (params.employeeId && targetEmployees.length === 0) {
      throw new WorkforceNotFoundError("Employee not found.");
    }

    const generated: JsonPayrollRecord[] = [];
    const skippedExisting: JsonPayrollRecord[] = [];

    for (const emp of targetEmployees) {
      const existing = data.payrolls.find(
        (p) => p.employeeId === emp.id && p.periodKey === periodKey
      );
      if (existing) {
        if (params.employeeId) {
          throw new WorkforceConflictError(
            `Payroll ${existing.payrollCode} already exists for ${emp.fullName} in ${periodKey}.`
          );
        }
        skippedExisting.push(existing);
        continue;
      }

      const empAttendance = data.attendance.filter(
        (a) => a.employeeId === emp.id
      );
      const hasMonthAttendance = empAttendance.some((a) =>
        a.date.startsWith(monthPrefix)
      );
      const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
        data,
        employeeId: emp.id,
        year: params.year,
        month: params.month,
      });

      const isEligible =
        emp.status === "Active"
          ? emp.joiningDate <= monthEnd ||
            hasMonthAttendance ||
            advSnapshot.availableAdvanceBalancePaise > 0n
          : hasMonthAttendance || advSnapshot.availableAdvanceBalancePaise > 0n;

      if (!isEligible) {
        if (params.employeeId) {
          throw new WorkforceRuleError(
            `${emp.fullName} is ${emp.status} with no attendance or outstanding advance balance for ${periodKey}.`
          );
        }
        continue;
      }

      const empSalaryHistory = data.employeeSalaryHistory.filter(
        (s) => s.employeeId === emp.id
      );

      const salaryMode: SalaryCalculationMode = emp.salaryMode ?? "Regular";
      const calc = calculateEmployeeMonthlySalary({
        employee: emp,
        salaryHistory: empSalaryHistory,
        attendance: empAttendance,
        holidays: data.holidays,
        year: params.year,
        month: params.month,
        salaryMode,
      });

      const nowIso = new Date().toISOString();
      const payrollCode = generateSequentialCode(
        data.payrolls.map((p) => p.payrollCode),
        "PRL"
      );

      const earnedPaise = parseMoneyToPaise(calc.earnedSalary);
      const autoDeductionPaise = computeDefaultAdvanceDeductionPaise({
        earnedSalaryPaise: earnedPaise,
        availableAdvanceBalancePaise: advSnapshot.availableAdvanceBalancePaise,
        globalRemainingUnallocatedPaise:
          advSnapshot.globalRemainingUnallocatedPaise,
      });
      const netSalaryFormatted = formatPaiseToDecimal(
        earnedPaise - autoDeductionPaise
      );

      const record: JsonPayrollRecord = {
        id: randomUUID(),
        payrollCode,
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        designation: emp.designation,
        year: params.year,
        month: params.month,
        periodKey,
        salaryMode: calc.salaryMode,
        monthlySalary: calc.applicableMonthlySalary,
        isProrated: calc.isProrated,
        salaryPeriods: calc.salaryPeriods,
        totalCalendarDays: calc.workingDaysSummary.totalCalendarDays,
        sundays: calc.workingDaysSummary.sundays,
        nonSundayHolidays: calc.workingDaysSummary.nonSundayHolidays,
        sundayHolidays: calc.workingDaysSummary.sundayHolidays,
        workingDays: calc.workingDaysSummary.workingDays,
        presentDays: calc.presentDays,
        halfDays: calc.halfDays,
        paidLeaveDays: calc.paidLeaveDays,
        unpaidLeaveDays: calc.unpaidLeaveDays,
        absentDays: calc.absentDays,
        payableDays: calc.payableDays,
        dailySalary: calc.dailySalary,
        earnedSalary: calc.earnedSalary,
        previousAdvanceBalance: formatPaiseToDecimal(
          advSnapshot.previousAdvanceBalancePaise
        ),
        currentMonthAdvances: formatPaiseToDecimal(
          advSnapshot.currentMonthAdvancesPaise
        ),
        availableAdvanceBalance: formatPaiseToDecimal(
          advSnapshot.availableAdvanceBalancePaise
        ),
        advanceDeduction: formatPaiseToDecimal(autoDeductionPaise),
        adjustmentTotal: "0.00",
        netSalary: netSalaryFormatted,
        paidAmount: "0.00",
        remainingAmount: netSalaryFormatted,
        status: "Draft",
        reviewNotes: "",
        generatedByUserId: params.actorUserId,
        finalizedAt: null,
        finalizedByUserId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      data.payrolls.push(record);
      generated.push(record);

      data.auditLogs.push({
        id: randomUUID(),
        userId: params.actorUserId,
        action: "PAYROLL_GENERATED",
        entityType: "Payroll",
        entityId: record.id,
        details: {
          payrollCode: record.payrollCode,
          employeeCode: record.employeeCode,
          periodKey: record.periodKey,
          earnedSalary: record.earnedSalary,
        },
        ipAddress: params.ipAddress,
        createdAt: nowIso,
      });
    }

    if (generated.length === 0 && skippedExisting.length > 0) {
      throw new WorkforceConflictError(
        `Payroll has already been generated for all ${skippedExisting.length} eligible employee(s) in ${periodKey}.`
      );
    }

    return {
      generatedCount: generated.length,
      skippedExistingCount: skippedExisting.length,
      payrolls: generated,
    };
  });
}

export async function getPayrollDetails(payrollId: string) {
  if (isPrismaMode()) {
    const db = getDb();
    const rawRow = await db.payroll.findUnique({ where: { id: payrollId } });
    if (!rawRow) {
      throw new WorkforceNotFoundError("Payroll record not found.");
    }

    const rawPayroll = toPayrollRecord(rawRow);
    const [employeeRow, paymentRows, adjustmentRows] = await Promise.all([
      db.employee.findUnique({ where: { id: rawPayroll.employeeId } }),
      db.salaryPayment.findMany({
        where: { payrollId: rawPayroll.id },
        orderBy: { paymentDate: "desc" },
      }),
      db.payrollAdjustment.findMany({
        where: { payrollId: rawPayroll.id },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const employee = employeeRow ? toEmployeeRecord(employeeRow) : null;
    let payroll = rawPayroll;

    if (rawPayroll.status === "Draft") {
      const monthPrefix = getMonthPrefix(rawPayroll.year, rawPayroll.month);
      const { monthEnd } = getPayrollPeriodBounds(
        rawPayroll.year,
        rawPayroll.month
      );
      const [
        salaryHistoryRows,
        attendanceRows,
        holidayRows,
        advanceRows,
        otherPayrolls,
      ] = await Promise.all([
        db.employeeSalaryHistory.findMany({
          where: {
            employeeId: rawPayroll.employeeId,
            effectiveDate: { lte: monthEnd },
          },
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
        }),
        db.attendance.findMany({
          where: {
            employeeId: rawPayroll.employeeId,
            date: { startsWith: monthPrefix },
          },
        }),
        db.holiday.findMany({
          where: { date: { startsWith: monthPrefix } },
        }),
        db.advance.findMany({
          where: {
            employeeId: rawPayroll.employeeId,
            status: { not: "Reversed" },
          },
        }),
        db.payroll.findMany({
          where: {
            employeeId: rawPayroll.employeeId,
            status: { not: "Draft" },
          },
        }),
      ]);

      payroll = resolveDraftPayrollLiveAdvances(
        {
          employees: employee ? [employee] : [],
          employeeSalaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
          attendance: attendanceRows.map(toAttendanceRecord),
          holidays: holidayRows.map(toHolidayRecord),
          advances: advanceRows.map(toAdvanceRecord),
          payrolls: [rawPayroll, ...otherPayrolls.map(toPayrollRecord)],
        },
        rawPayroll
      );
    }

    return {
      payroll,
      employee,
      payments: paymentRows.map(toSalaryPaymentRecord),
      adjustments: adjustmentRows.map(toPayrollAdjustmentRecord),
    };
  }

  const data = await readJsonStore();
  const rawPayroll = data.payrolls.find((p) => p.id === payrollId);
  if (!rawPayroll) {
    throw new WorkforceNotFoundError("Payroll record not found.");
  }
  const payroll = resolveDraftPayrollLiveAdvances(data, rawPayroll);

  const employee =
    data.employees.find((e) => e.id === payroll.employeeId) ?? null;
  const payments = data.salaryPayments
    .filter((sp) => sp.payrollId === payroll.id)
    .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
  const adjustments = data.payrollAdjustments
    .filter((adj) => adj.payrollId === payroll.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    payroll,
    employee,
    payments,
    adjustments,
  };
}

function toCashTransferMethod(paymentMethod: string): CashTransferMethod {
  return paymentMethod === "UPI" || paymentMethod === "Bank Transfer"
    ? paymentMethod
    : "Cash";
}

export async function markPayrollAsPaid(params: {
  payrollId: string;
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonPayrollRecord> {
  const paymentDate = getTodayIsoDate();

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const payrollRow = await tx.payroll.findUnique({
          where: { id: params.payrollId },
        });
        if (!payrollRow) {
          throw new WorkforceNotFoundError("Payroll record not found.");
        }

        const payroll = toPayrollRecord(payrollRow);
        if (payroll.status === "Paid") {
          throw new WorkforceRuleError(
            `Payroll ${payroll.payrollCode} is already marked Paid.`
          );
        }

        const empRow = await tx.employee.findUnique({
          where: { id: payroll.employeeId },
        });
        if (!empRow) {
          throw new WorkforceNotFoundError("Employee for payroll not found.");
        }
        const employee = toEmployeeRecord(empRow);
        const payMethod = toCashTransferMethod(employee.paymentMethod);

        let effectiveFields: Partial<JsonPayrollRecord> = {};
        let workingPayroll = payroll;

        if (payroll.status === "Draft" || payroll.status === "Under Review") {
          const monthPrefix = getMonthPrefix(payroll.year, payroll.month);
          const { monthEnd } = getPayrollPeriodBounds(
            payroll.year,
            payroll.month
          );
          const [empAdvances, empNonDraftPayrolls] = await Promise.all([
            tx.advance.findMany({
              where: { employeeId: employee.id, status: { not: "Reversed" } },
            }),
            tx.payroll.findMany({
              where: { employeeId: employee.id, status: { not: "Draft" } },
            }),
          ]);

          const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
            data: {
              advances: empAdvances.map(toAdvanceRecord),
              payrolls: empNonDraftPayrolls.map(toPayrollRecord),
            },
            employeeId: payroll.employeeId,
            year: payroll.year,
            month: payroll.month,
            excludePayrollId: payroll.id,
          });

          if (payroll.status === "Draft") {
            const effectiveSalaryMode: SalaryCalculationMode =
              payroll.salaryMode ?? employee.salaryMode ?? "Regular";
            const [salaryHistoryRows, attendanceRows, holidayRows] =
              await Promise.all([
                tx.employeeSalaryHistory.findMany({
                  where: {
                    employeeId: employee.id,
                    effectiveDate: { lte: monthEnd },
                  },
                  orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
                }),
                tx.attendance.findMany({
                  where: {
                    employeeId: employee.id,
                    date: { startsWith: monthPrefix },
                  },
                }),
                tx.holiday.findMany({
                  where: { date: { startsWith: monthPrefix } },
                }),
              ]);

            const calc = calculateEmployeeMonthlySalary({
              employee,
              salaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
              attendance: attendanceRows.map(toAttendanceRecord),
              holidays: holidayRows.map(toHolidayRecord),
              year: payroll.year,
              month: payroll.month,
              salaryMode: effectiveSalaryMode,
            });

            effectiveFields = {
              employeeCode: employee.employeeCode,
              employeeName: employee.fullName,
              designation: employee.designation,
              salaryMode: calc.salaryMode,
              monthlySalary: calc.applicableMonthlySalary,
              isProrated: calc.isProrated,
              salaryPeriods: calc.salaryPeriods,
              totalCalendarDays: calc.workingDaysSummary.totalCalendarDays,
              sundays: calc.workingDaysSummary.sundays,
              nonSundayHolidays: calc.workingDaysSummary.nonSundayHolidays,
              sundayHolidays: calc.workingDaysSummary.sundayHolidays,
              workingDays: calc.workingDaysSummary.workingDays,
              presentDays: calc.presentDays,
              halfDays: calc.halfDays,
              paidLeaveDays: calc.paidLeaveDays,
              unpaidLeaveDays: calc.unpaidLeaveDays,
              absentDays: calc.absentDays,
              payableDays: calc.payableDays,
              dailySalary: calc.dailySalary,
              earnedSalary: calc.earnedSalary,
            };
          }

          const nextEarned =
            effectiveFields.earnedSalary ?? payroll.earnedSalary;
          const earnedPaise = parseMoneyToPaise(nextEarned);
          const maxAllowed =
            advSnapshot.availableAdvanceBalancePaise <
            advSnapshot.globalRemainingUnallocatedPaise
              ? advSnapshot.availableAdvanceBalancePaise
              : advSnapshot.globalRemainingUnallocatedPaise;
          const maxCap = maxAllowed < earnedPaise ? maxAllowed : earnedPaise;
          const nextDedPaise =
            payroll.status === "Draft"
              ? computeDefaultAdvanceDeductionPaise({
                  earnedSalaryPaise: earnedPaise,
                  availableAdvanceBalancePaise:
                    advSnapshot.availableAdvanceBalancePaise,
                  globalRemainingUnallocatedPaise:
                    advSnapshot.globalRemainingUnallocatedPaise,
                })
              : parseMoneyToPaise(payroll.advanceDeduction) < maxCap
                ? parseMoneyToPaise(payroll.advanceDeduction)
                : maxCap;

          const netPaise = earnedPaise - nextDedPaise;
          const netFormatted = formatPaiseToDecimal(netPaise);

          effectiveFields = {
            ...effectiveFields,
            previousAdvanceBalance: formatPaiseToDecimal(
              advSnapshot.previousAdvanceBalancePaise
            ),
            currentMonthAdvances: formatPaiseToDecimal(
              advSnapshot.currentMonthAdvancesPaise
            ),
            availableAdvanceBalance: formatPaiseToDecimal(
              advSnapshot.availableAdvanceBalancePaise
            ),
            advanceDeduction: formatPaiseToDecimal(nextDedPaise),
            netSalary: netFormatted,
            remainingAmount: netFormatted,
          };
          workingPayroll = { ...payroll, ...effectiveFields };
        }

        const remainingPaise = parseMoneyToPaise(workingPayroll.remainingAmount);
        const now = new Date();
        let paymentCode: string | null = null;

        if (remainingPaise > 0n) {
          const existingCodes = await tx.salaryPayment.findMany({
            select: { paymentCode: true },
          });
          paymentCode = generateSequentialCode(
            existingCodes.map((sp) => sp.paymentCode),
            "SAL"
          );
          await tx.salaryPayment.create({
            data: {
              paymentCode,
              payrollId: workingPayroll.id,
              employeeId: workingPayroll.employeeId,
              paymentDate,
              amount: formatPaiseToDecimal(remainingPaise),
              paymentMethod: payMethod,
              referenceNumber: "",
              notes: "Marked Paid from Payroll Register",
              recordedByUserId: params.actorUserId,
            },
          });
        }

        const netFormatted = workingPayroll.netSalary;
        const updatedRow = await tx.payroll.update({
          where: { id: workingPayroll.id },
          data: {
            employeeCode: effectiveFields.employeeCode,
            employeeName: effectiveFields.employeeName,
            designation: effectiveFields.designation,
            salaryMode: effectiveFields.salaryMode,
            monthlySalary: effectiveFields.monthlySalary,
            isProrated: effectiveFields.isProrated,
            salaryPeriods: effectiveFields.salaryPeriods
              ? (effectiveFields.salaryPeriods as unknown as Prisma.InputJsonValue)
              : undefined,
            totalCalendarDays: effectiveFields.totalCalendarDays,
            sundays: effectiveFields.sundays,
            nonSundayHolidays: effectiveFields.nonSundayHolidays,
            sundayHolidays: effectiveFields.sundayHolidays,
            workingDays: effectiveFields.workingDays,
            presentDays: effectiveFields.presentDays,
            halfDays: effectiveFields.halfDays,
            paidLeaveDays: effectiveFields.paidLeaveDays,
            unpaidLeaveDays: effectiveFields.unpaidLeaveDays,
            absentDays: effectiveFields.absentDays,
            payableDays: effectiveFields.payableDays,
            dailySalary: effectiveFields.dailySalary,
            earnedSalary: effectiveFields.earnedSalary,
            previousAdvanceBalance: effectiveFields.previousAdvanceBalance,
            currentMonthAdvances: effectiveFields.currentMonthAdvances,
            availableAdvanceBalance: effectiveFields.availableAdvanceBalance,
            advanceDeduction: effectiveFields.advanceDeduction,
            netSalary: netFormatted,
            paidAmount: netFormatted,
            remainingAmount: "0.00",
            status: "Paid",
            finalizedAt: payroll.finalizedAt ? undefined : now,
            finalizedByUserId: payroll.finalizedByUserId
              ? undefined
              : params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: paymentCode
              ? "SALARY_PAYMENT_RECORDED"
              : "PAYROLL_FINALIZED",
            entityType: paymentCode ? "SalaryPayment" : "Payroll",
            entityId: updatedRow.id,
            details: {
              payrollCode: updatedRow.payrollCode,
              employeeCode: updatedRow.employeeCode,
              paymentCode,
              amountPaid: formatPaiseToDecimal(remainingPaise),
              netSalary: netFormatted,
              payrollStatus: "Paid",
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return toPayrollRecord(updatedRow);
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError("Duplicate salary payment ID.");
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const payroll = data.payrolls.find((p) => p.id === params.payrollId);
    if (!payroll) {
      throw new WorkforceNotFoundError("Payroll record not found.");
    }
    if (payroll.status === "Paid") {
      throw new WorkforceRuleError(
        `Payroll ${payroll.payrollCode} is already marked Paid.`
      );
    }

    const employee = data.employees.find((e) => e.id === payroll.employeeId);
    if (!employee) {
      throw new WorkforceNotFoundError("Employee for payroll not found.");
    }

    const nowIso = new Date().toISOString();
    const payMethod = toCashTransferMethod(employee.paymentMethod);

    if (payroll.status === "Draft" || payroll.status === "Under Review") {
      const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
        data,
        employeeId: payroll.employeeId,
        year: payroll.year,
        month: payroll.month,
        excludePayrollId: payroll.id,
      });

      if (payroll.status === "Draft") {
        const effectiveSalaryMode: SalaryCalculationMode =
          payroll.salaryMode ?? employee.salaryMode ?? "Regular";
        const calc = calculateEmployeeMonthlySalary({
          employee,
          salaryHistory: data.employeeSalaryHistory.filter(
            (s) => s.employeeId === employee.id
          ),
          attendance: data.attendance.filter(
            (a) => a.employeeId === employee.id
          ),
          holidays: data.holidays,
          year: payroll.year,
          month: payroll.month,
          salaryMode: effectiveSalaryMode,
        });

        payroll.employeeCode = employee.employeeCode;
        payroll.employeeName = employee.fullName;
        payroll.designation = employee.designation;
        payroll.salaryMode = calc.salaryMode;
        payroll.monthlySalary = calc.applicableMonthlySalary;
        payroll.isProrated = calc.isProrated;
        payroll.salaryPeriods = calc.salaryPeriods;
        payroll.totalCalendarDays = calc.workingDaysSummary.totalCalendarDays;
        payroll.sundays = calc.workingDaysSummary.sundays;
        payroll.nonSundayHolidays = calc.workingDaysSummary.nonSundayHolidays;
        payroll.sundayHolidays = calc.workingDaysSummary.sundayHolidays;
        payroll.workingDays = calc.workingDaysSummary.workingDays;
        payroll.presentDays = calc.presentDays;
        payroll.halfDays = calc.halfDays;
        payroll.paidLeaveDays = calc.paidLeaveDays;
        payroll.unpaidLeaveDays = calc.unpaidLeaveDays;
        payroll.absentDays = calc.absentDays;
        payroll.payableDays = calc.payableDays;
        payroll.dailySalary = calc.dailySalary;
        payroll.earnedSalary = calc.earnedSalary;
      }

      const earnedPaise = parseMoneyToPaise(payroll.earnedSalary);
      const maxAllowed =
        advSnapshot.availableAdvanceBalancePaise <
        advSnapshot.globalRemainingUnallocatedPaise
          ? advSnapshot.availableAdvanceBalancePaise
          : advSnapshot.globalRemainingUnallocatedPaise;
      const maxCap = maxAllowed < earnedPaise ? maxAllowed : earnedPaise;
      const nextDedPaise =
        payroll.status === "Draft"
          ? computeDefaultAdvanceDeductionPaise({
              earnedSalaryPaise: earnedPaise,
              availableAdvanceBalancePaise:
                advSnapshot.availableAdvanceBalancePaise,
              globalRemainingUnallocatedPaise:
                advSnapshot.globalRemainingUnallocatedPaise,
            })
          : parseMoneyToPaise(payroll.advanceDeduction) < maxCap
            ? parseMoneyToPaise(payroll.advanceDeduction)
            : maxCap;

      const netPaise = earnedPaise - nextDedPaise;
      const netFormatted = formatPaiseToDecimal(netPaise);

      payroll.previousAdvanceBalance = formatPaiseToDecimal(
        advSnapshot.previousAdvanceBalancePaise
      );
      payroll.currentMonthAdvances = formatPaiseToDecimal(
        advSnapshot.currentMonthAdvancesPaise
      );
      payroll.availableAdvanceBalance = formatPaiseToDecimal(
        advSnapshot.availableAdvanceBalancePaise
      );
      payroll.advanceDeduction = formatPaiseToDecimal(nextDedPaise);
      payroll.netSalary = netFormatted;
      payroll.remainingAmount = netFormatted;
      payroll.finalizedAt = payroll.finalizedAt ?? nowIso;
      payroll.finalizedByUserId =
        payroll.finalizedByUserId ?? params.actorUserId;
    }

    const remainingPaise = parseMoneyToPaise(payroll.remainingAmount);
    let paymentCode: string | null = null;
    if (remainingPaise > 0n) {
      paymentCode = generateSequentialCode(
        data.salaryPayments.map((sp) => sp.paymentCode),
        "SAL"
      );
      data.salaryPayments.push({
        id: randomUUID(),
        paymentCode,
        payrollId: payroll.id,
        employeeId: payroll.employeeId,
        paymentDate,
        amount: formatPaiseToDecimal(remainingPaise),
        paymentMethod: payMethod,
        referenceNumber: "",
        notes: "Marked Paid from Payroll Register",
        recordedByUserId: params.actorUserId,
        createdAt: nowIso,
      });
    }

    payroll.paidAmount = payroll.netSalary;
    payroll.remainingAmount = "0.00";
    payroll.status = "Paid";
    payroll.updatedAt = nowIso;

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: paymentCode ? "SALARY_PAYMENT_RECORDED" : "PAYROLL_FINALIZED",
      entityType: paymentCode ? "SalaryPayment" : "Payroll",
      entityId: payroll.id,
      details: {
        payrollCode: payroll.payrollCode,
        employeeCode: payroll.employeeCode,
        paymentCode,
        amountPaid: formatPaiseToDecimal(remainingPaise),
        netSalary: payroll.netSalary,
        payrollStatus: "Paid",
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return payroll;
  });
}

export async function reviewOrFinalizePayroll(params: {
  payrollId: string;
  input: {
    action: "review" | "recalculate" | "finalize" | "setSalaryMode" | "markPaid";
    salaryMode?: SalaryCalculationMode;
    advanceDeduction?: string;
    reviewNotes?: string;
    status?: "Draft" | "Under Review";
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonPayrollRecord> {
  if (params.input.action === "markPaid") {
    return markPayrollAsPaid({
      payrollId: params.payrollId,
      actorUserId: params.actorUserId,
      ipAddress: params.ipAddress,
    });
  }
  if (isPrismaMode()) {
    const db = getDb();
    return db.$transaction(async (tx) => {
      const payrollRow = await tx.payroll.findUnique({
        where: { id: params.payrollId },
      });
      if (!payrollRow) {
        throw new WorkforceNotFoundError("Payroll record not found.");
      }

      const payroll = toPayrollRecord(payrollRow);
      if (
        payroll.status === "Finalized" ||
        payroll.status === "Partially Paid" ||
        payroll.status === "Paid"
      ) {
        throw new WorkforceRuleError(
          `Payroll ${payroll.payrollCode} is locked (${payroll.status}). Use Controlled Adjustment to modify finalized payrolls.`
        );
      }

      const empRow = await tx.employee.findUnique({
        where: { id: payroll.employeeId },
      });
      if (!empRow) {
        throw new WorkforceNotFoundError("Employee for payroll not found.");
      }
      const employee = toEmployeeRecord(empRow);

      if (params.input.action === "setSalaryMode" && !params.input.salaryMode) {
        throw new WorkforceRuleError(
          "Salary mode (Regular or Irregular) is required."
        );
      }

      const effectiveSalaryMode: SalaryCalculationMode =
        params.input.salaryMode ??
        payroll.salaryMode ??
        employee.salaryMode ??
        "Regular";

      if (params.input.salaryMode) {
        employee.salaryMode = effectiveSalaryMode;
        await tx.employee.update({
          where: { id: employee.id },
          data: { salaryMode: effectiveSalaryMode },
        });
      }

      const monthPrefix = getMonthPrefix(payroll.year, payroll.month);
      const { monthEnd } = getPayrollPeriodBounds(payroll.year, payroll.month);

      const [empAdvances, empNonDraftPayrolls] = await Promise.all([
        tx.advance.findMany({
          where: { employeeId: employee.id, status: { not: "Reversed" } },
        }),
        tx.payroll.findMany({
          where: { employeeId: employee.id, status: { not: "Draft" } },
        }),
      ]);

      const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
        data: {
          advances: empAdvances.map(toAdvanceRecord),
          payrolls: empNonDraftPayrolls.map(toPayrollRecord),
        },
        employeeId: payroll.employeeId,
        year: payroll.year,
        month: payroll.month,
        excludePayrollId: payroll.id,
      });

      const shouldRecalc =
        params.input.action === "recalculate" ||
        params.input.action === "setSalaryMode" ||
        params.input.salaryMode !== undefined ||
        payroll.status === "Draft";

      let updatedFields: Partial<JsonPayrollRecord> = {
        salaryMode: effectiveSalaryMode,
      };

      if (shouldRecalc) {
        const [salaryHistoryRows, attendanceRows, holidayRows] =
          await Promise.all([
            tx.employeeSalaryHistory.findMany({
              where: {
                employeeId: employee.id,
                effectiveDate: { lte: monthEnd },
              },
              orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
            }),
            tx.attendance.findMany({
              where: {
                employeeId: employee.id,
                date: { startsWith: monthPrefix },
              },
            }),
            tx.holiday.findMany({
              where: { date: { startsWith: monthPrefix } },
            }),
          ]);

        const calc = calculateEmployeeMonthlySalary({
          employee,
          salaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
          attendance: attendanceRows.map(toAttendanceRecord),
          holidays: holidayRows.map(toHolidayRecord),
          year: payroll.year,
          month: payroll.month,
          salaryMode: effectiveSalaryMode,
        });

        updatedFields = {
          employeeCode: employee.employeeCode,
          employeeName: employee.fullName,
          designation: employee.designation,
          salaryMode: calc.salaryMode,
          monthlySalary: calc.applicableMonthlySalary,
          isProrated: calc.isProrated,
          salaryPeriods: calc.salaryPeriods,
          totalCalendarDays: calc.workingDaysSummary.totalCalendarDays,
          sundays: calc.workingDaysSummary.sundays,
          nonSundayHolidays: calc.workingDaysSummary.nonSundayHolidays,
          sundayHolidays: calc.workingDaysSummary.sundayHolidays,
          workingDays: calc.workingDaysSummary.workingDays,
          presentDays: calc.presentDays,
          halfDays: calc.halfDays,
          paidLeaveDays: calc.paidLeaveDays,
          unpaidLeaveDays: calc.unpaidLeaveDays,
          absentDays: calc.absentDays,
          payableDays: calc.payableDays,
          dailySalary: calc.dailySalary,
          earnedSalary: calc.earnedSalary,
        };
      }

      const nextEarnedSalary = updatedFields.earnedSalary ?? payroll.earnedSalary;
      const earnedPaise = parseMoneyToPaise(nextEarnedSalary);
      const maxAllowedByAdvance =
        advSnapshot.availableAdvanceBalancePaise <
        advSnapshot.globalRemainingUnallocatedPaise
          ? advSnapshot.availableAdvanceBalancePaise
          : advSnapshot.globalRemainingUnallocatedPaise;

      let nextDeductionPaise: bigint;
      if (params.input.advanceDeduction !== undefined) {
        nextDeductionPaise = parseMoneyToPaise(params.input.advanceDeduction);
      } else if (payroll.status === "Draft") {
        nextDeductionPaise = computeDefaultAdvanceDeductionPaise({
          earnedSalaryPaise: earnedPaise,
          availableAdvanceBalancePaise:
            advSnapshot.availableAdvanceBalancePaise,
          globalRemainingUnallocatedPaise:
            advSnapshot.globalRemainingUnallocatedPaise,
        });
      } else {
        const existingDeductionPaise = parseMoneyToPaise(
          payroll.advanceDeduction
        );
        const maxCap =
          maxAllowedByAdvance < earnedPaise ? maxAllowedByAdvance : earnedPaise;
        nextDeductionPaise =
          existingDeductionPaise < maxCap ? existingDeductionPaise : maxCap;
      }

      if (nextDeductionPaise > maxAllowedByAdvance) {
        throw new WorkforceRuleError(
          `Advance deduction (₹${formatPaiseToDecimal(nextDeductionPaise)}) cannot exceed available advance balance (₹${formatPaiseToDecimal(maxAllowedByAdvance)}).`
        );
      }

      if (nextDeductionPaise > earnedPaise) {
        throw new WorkforceRuleError(
          `Advance deduction (₹${formatPaiseToDecimal(nextDeductionPaise)}) cannot exceed earned salary (₹${nextEarnedSalary}) because net salary cannot be negative.`
        );
      }

      const netPaise = earnedPaise - nextDeductionPaise;
      const netFormatted = formatPaiseToDecimal(netPaise);
      const deductionFormatted = formatPaiseToDecimal(nextDeductionPaise);
      const nextStatus: PayrollStatus =
        params.input.action === "finalize"
          ? "Finalized"
          : params.input.status
            ? params.input.status
            : params.input.action === "review"
              ? "Under Review"
              : payroll.status;

      const updatedRow = await tx.payroll.update({
        where: { id: payroll.id },
        data: {
          employeeCode: updatedFields.employeeCode,
          employeeName: updatedFields.employeeName,
          designation: updatedFields.designation,
          salaryMode: updatedFields.salaryMode,
          monthlySalary: updatedFields.monthlySalary,
          isProrated: updatedFields.isProrated,
          salaryPeriods: updatedFields.salaryPeriods
            ? (updatedFields.salaryPeriods as unknown as Prisma.InputJsonValue)
            : undefined,
          totalCalendarDays: updatedFields.totalCalendarDays,
          sundays: updatedFields.sundays,
          nonSundayHolidays: updatedFields.nonSundayHolidays,
          sundayHolidays: updatedFields.sundayHolidays,
          workingDays: updatedFields.workingDays,
          presentDays: updatedFields.presentDays,
          halfDays: updatedFields.halfDays,
          paidLeaveDays: updatedFields.paidLeaveDays,
          unpaidLeaveDays: updatedFields.unpaidLeaveDays,
          absentDays: updatedFields.absentDays,
          payableDays: updatedFields.payableDays,
          dailySalary: updatedFields.dailySalary,
          earnedSalary: updatedFields.earnedSalary,
          previousAdvanceBalance: formatPaiseToDecimal(
            advSnapshot.previousAdvanceBalancePaise
          ),
          currentMonthAdvances: formatPaiseToDecimal(
            advSnapshot.currentMonthAdvancesPaise
          ),
          availableAdvanceBalance: formatPaiseToDecimal(
            advSnapshot.availableAdvanceBalancePaise
          ),
          advanceDeduction: deductionFormatted,
          netSalary: netFormatted,
          remainingAmount: netFormatted,
          reviewNotes:
            params.input.reviewNotes !== undefined
              ? params.input.reviewNotes.trim()
              : undefined,
          status: nextStatus,
          finalizedAt:
            params.input.action === "finalize" ? new Date() : undefined,
          finalizedByUserId:
            params.input.action === "finalize"
              ? params.actorUserId
              : undefined,
        },
      });

      const auditAction =
        params.input.action === "finalize"
          ? "PAYROLL_FINALIZED"
          : params.input.action === "setSalaryMode"
            ? "PAYROLL_SALARY_MODE_UPDATED"
            : params.input.action === "recalculate"
              ? "PAYROLL_RECALCULATED"
              : "PAYROLL_REVIEWED";

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action: auditAction,
          entityType: "Payroll",
          entityId: updatedRow.id,
          details: {
            payrollCode: updatedRow.payrollCode,
            employeeCode: updatedRow.employeeCode,
            periodKey: updatedRow.periodKey,
            salaryMode: updatedRow.salaryMode,
            earnedSalary: updatedRow.earnedSalary.toFixed(2),
            advanceDeduction: updatedRow.advanceDeduction.toFixed(2),
            netSalary: updatedRow.netSalary.toFixed(2),
            status: updatedRow.status,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });

      return toPayrollRecord(updatedRow);
    });
  }

  return mutateJsonStore((data) => {
    const payroll = data.payrolls.find((p) => p.id === params.payrollId);
    if (!payroll) {
      throw new WorkforceNotFoundError("Payroll record not found.");
    }

    if (
      payroll.status === "Finalized" ||
      payroll.status === "Partially Paid" ||
      payroll.status === "Paid"
    ) {
      throw new WorkforceRuleError(
        `Payroll ${payroll.payrollCode} is locked (${payroll.status}). Use Controlled Adjustment to modify finalized payrolls.`
      );
    }

    const employee = data.employees.find((e) => e.id === payroll.employeeId);
    if (!employee) {
      throw new WorkforceNotFoundError("Employee for payroll not found.");
    }

    if (params.input.action === "setSalaryMode" && !params.input.salaryMode) {
      throw new WorkforceRuleError(
        "Salary mode (Regular or Irregular) is required."
      );
    }

    const nowIso = new Date().toISOString();
    const effectiveSalaryMode: SalaryCalculationMode =
      params.input.salaryMode ??
      payroll.salaryMode ??
      employee.salaryMode ??
      "Regular";

    if (params.input.salaryMode) {
      payroll.salaryMode = effectiveSalaryMode;
      employee.salaryMode = effectiveSalaryMode;
      employee.updatedAt = nowIso;
    } else if (!payroll.salaryMode) {
      payroll.salaryMode = effectiveSalaryMode;
    }

    const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
      data,
      employeeId: payroll.employeeId,
      year: payroll.year,
      month: payroll.month,
      excludePayrollId: payroll.id,
    });

    if (
      params.input.action === "recalculate" ||
      params.input.action === "setSalaryMode" ||
      params.input.salaryMode !== undefined ||
      payroll.status === "Draft"
    ) {
      const calc = calculateEmployeeMonthlySalary({
        employee,
        salaryHistory: data.employeeSalaryHistory.filter(
          (s) => s.employeeId === employee.id
        ),
        attendance: data.attendance.filter((a) => a.employeeId === employee.id),
        holidays: data.holidays,
        year: payroll.year,
        month: payroll.month,
        salaryMode: effectiveSalaryMode,
      });

      payroll.employeeCode = employee.employeeCode;
      payroll.employeeName = employee.fullName;
      payroll.designation = employee.designation;
      payroll.salaryMode = calc.salaryMode;
      payroll.monthlySalary = calc.applicableMonthlySalary;
      payroll.isProrated = calc.isProrated;
      payroll.salaryPeriods = calc.salaryPeriods;
      payroll.totalCalendarDays = calc.workingDaysSummary.totalCalendarDays;
      payroll.sundays = calc.workingDaysSummary.sundays;
      payroll.nonSundayHolidays = calc.workingDaysSummary.nonSundayHolidays;
      payroll.sundayHolidays = calc.workingDaysSummary.sundayHolidays;
      payroll.workingDays = calc.workingDaysSummary.workingDays;
      payroll.presentDays = calc.presentDays;
      payroll.halfDays = calc.halfDays;
      payroll.paidLeaveDays = calc.paidLeaveDays;
      payroll.unpaidLeaveDays = calc.unpaidLeaveDays;
      payroll.absentDays = calc.absentDays;
      payroll.payableDays = calc.payableDays;
      payroll.dailySalary = calc.dailySalary;
      payroll.earnedSalary = calc.earnedSalary;
    }

    payroll.previousAdvanceBalance = formatPaiseToDecimal(
      advSnapshot.previousAdvanceBalancePaise
    );
    payroll.currentMonthAdvances = formatPaiseToDecimal(
      advSnapshot.currentMonthAdvancesPaise
    );
    payroll.availableAdvanceBalance = formatPaiseToDecimal(
      advSnapshot.availableAdvanceBalancePaise
    );

    const earnedPaise = parseMoneyToPaise(payroll.earnedSalary);
    const maxAllowedByAdvance =
      advSnapshot.availableAdvanceBalancePaise <
      advSnapshot.globalRemainingUnallocatedPaise
        ? advSnapshot.availableAdvanceBalancePaise
        : advSnapshot.globalRemainingUnallocatedPaise;

    let nextDeductionPaise: bigint;
    if (params.input.advanceDeduction !== undefined) {
      nextDeductionPaise = parseMoneyToPaise(params.input.advanceDeduction);
    } else if (payroll.status === "Draft") {
      nextDeductionPaise = computeDefaultAdvanceDeductionPaise({
        earnedSalaryPaise: earnedPaise,
        availableAdvanceBalancePaise: advSnapshot.availableAdvanceBalancePaise,
        globalRemainingUnallocatedPaise:
          advSnapshot.globalRemainingUnallocatedPaise,
      });
    } else {
      const existingDeductionPaise = parseMoneyToPaise(payroll.advanceDeduction);
      const maxCap =
        maxAllowedByAdvance < earnedPaise ? maxAllowedByAdvance : earnedPaise;
      nextDeductionPaise =
        existingDeductionPaise < maxCap ? existingDeductionPaise : maxCap;
    }

    if (nextDeductionPaise > maxAllowedByAdvance) {
      throw new WorkforceRuleError(
        `Advance deduction (₹${formatPaiseToDecimal(nextDeductionPaise)}) cannot exceed available advance balance (₹${formatPaiseToDecimal(maxAllowedByAdvance)}).`
      );
    }

    if (nextDeductionPaise > earnedPaise) {
      throw new WorkforceRuleError(
        `Advance deduction (₹${formatPaiseToDecimal(nextDeductionPaise)}) cannot exceed earned salary (₹${payroll.earnedSalary}) because net salary cannot be negative.`
      );
    }

    const netPaise = earnedPaise - nextDeductionPaise;

    payroll.advanceDeduction = formatPaiseToDecimal(nextDeductionPaise);
    payroll.netSalary = formatPaiseToDecimal(netPaise);
    payroll.remainingAmount = formatPaiseToDecimal(netPaise);

    if (params.input.reviewNotes !== undefined) {
      payroll.reviewNotes = params.input.reviewNotes.trim();
    }

    if (params.input.action === "finalize") {
      payroll.status = "Finalized";
      payroll.finalizedAt = nowIso;
      payroll.finalizedByUserId = params.actorUserId;
    } else if (params.input.status) {
      payroll.status = params.input.status;
    } else if (params.input.action === "review") {
      payroll.status = "Under Review";
    }

    payroll.updatedAt = nowIso;

    const auditAction =
      params.input.action === "finalize"
        ? "PAYROLL_FINALIZED"
        : params.input.action === "setSalaryMode"
          ? "PAYROLL_SALARY_MODE_UPDATED"
          : params.input.action === "recalculate"
            ? "PAYROLL_RECALCULATED"
            : "PAYROLL_REVIEWED";

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: auditAction,
      entityType: "Payroll",
      entityId: payroll.id,
      details: {
        payrollCode: payroll.payrollCode,
        employeeCode: payroll.employeeCode,
        periodKey: payroll.periodKey,
        salaryMode: payroll.salaryMode,
        earnedSalary: payroll.earnedSalary,
        advanceDeduction: payroll.advanceDeduction,
        netSalary: payroll.netSalary,
        status: payroll.status,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return payroll;
  });
}

export async function adjustFinalizedPayroll(params: {
  payrollId: string;
  input: {
    adjustmentType: PayrollAdjustmentType;
    amountDelta?: string;
    newAdvanceDeduction?: string;
    reason: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<{
  payroll: JsonPayrollRecord;
  adjustment: JsonPayrollAdjustmentRecord;
}> {
  if (isPrismaMode()) {
    const db = getDb();
    return db.$transaction(async (tx) => {
      const payrollRow = await tx.payroll.findUnique({
        where: { id: params.payrollId },
      });
      if (!payrollRow) {
        throw new WorkforceNotFoundError("Payroll record not found.");
      }

      const payroll = toPayrollRecord(payrollRow);
      if (payroll.status === "Draft" || payroll.status === "Under Review") {
        throw new WorkforceRuleError(
          "Draft and Under Review payrolls can be updated directly without creating a post-finalization adjustment."
        );
      }

      const earnedPaise = parseMoneyToPaise(payroll.earnedSalary);
      const currentAdjTotalPaise = parseSignedMoneyToPaise(
        payroll.adjustmentTotal
      );
      const currentDeductionPaise = parseMoneyToPaise(payroll.advanceDeduction);
      const paidPaise = parseMoneyToPaise(payroll.paidAmount);
      const previousNetSalary = payroll.netSalary;
      const previousAdvanceDeduction = payroll.advanceDeduction;
      const trimmedReason = params.input.reason.trim();

      if (params.input.adjustmentType === "Finalization Reversal") {
        if (paidPaise > 0n) {
          throw new WorkforceRuleError(
            "Cannot reverse finalization because salary payments have already been recorded."
          );
        }

        const updatedPayroll = await tx.payroll.update({
          where: { id: payroll.id },
          data: {
            status: "Under Review",
            finalizedAt: null,
            finalizedByUserId: null,
          },
        });

        const adjustment = await tx.payrollAdjustment.create({
          data: {
            payrollId: payroll.id,
            employeeId: payroll.employeeId,
            adjustmentType: "Finalization Reversal",
            amountDelta: "0.00",
            previousNetSalary,
            newNetSalary: payroll.netSalary,
            previousAdvanceDeduction,
            newAdvanceDeduction: payroll.advanceDeduction,
            reason: trimmedReason,
            performedByUserId: params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "PAYROLL_FINALIZATION_REVERSED",
            entityType: "Payroll",
            entityId: payroll.id,
            details: {
              payrollCode: payroll.payrollCode,
              reason: trimmedReason,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return {
          payroll: toPayrollRecord(updatedPayroll),
          adjustment: toPayrollAdjustmentRecord(adjustment),
        };
      }

      if (params.input.adjustmentType === "Earnings Adjustment") {
        if (params.input.amountDelta === undefined) {
          throw new WorkforceRuleError("Adjustment delta amount is required.");
        }
        const deltaPaise = parseSignedMoneyToPaise(params.input.amountDelta);
        if (deltaPaise === 0n) {
          throw new WorkforceRuleError("Adjustment delta cannot be zero.");
        }

        const nextAdjTotalPaise = currentAdjTotalPaise + deltaPaise;
        const nextNetPaise =
          earnedPaise - currentDeductionPaise + nextAdjTotalPaise;

        if (nextNetPaise < 0n) {
          throw new WorkforceRuleError(
            "Adjustment cannot cause net salary to become negative."
          );
        }
        if (nextNetPaise < paidPaise) {
          throw new WorkforceRuleError(
            `Adjustment cannot reduce net salary below already-paid amount (₹${payroll.paidAmount}).`
          );
        }

        const nextRemainingPaise = nextNetPaise - paidPaise;
        const nextStatus: PayrollStatus =
          nextRemainingPaise === 0n && paidPaise > 0n
            ? "Paid"
            : paidPaise > 0n
              ? "Partially Paid"
              : "Finalized";
        const newNetFormatted = formatPaiseToDecimal(nextNetPaise);

        const updatedPayroll = await tx.payroll.update({
          where: { id: payroll.id },
          data: {
            adjustmentTotal: formatPaiseToDecimal(nextAdjTotalPaise),
            netSalary: newNetFormatted,
            remainingAmount: formatPaiseToDecimal(nextRemainingPaise),
            status: nextStatus,
          },
        });

        const adjustment = await tx.payrollAdjustment.create({
          data: {
            payrollId: payroll.id,
            employeeId: payroll.employeeId,
            adjustmentType: "Earnings Adjustment",
            amountDelta: formatPaiseToDecimal(deltaPaise),
            previousNetSalary,
            newNetSalary: newNetFormatted,
            previousAdvanceDeduction,
            newAdvanceDeduction: payroll.advanceDeduction,
            reason: trimmedReason,
            performedByUserId: params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "PAYROLL_ADJUSTED",
            entityType: "Payroll",
            entityId: payroll.id,
            details: {
              payrollCode: payroll.payrollCode,
              adjustmentType: "Earnings Adjustment",
              amountDelta: formatPaiseToDecimal(deltaPaise),
              newNetSalary: newNetFormatted,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return {
          payroll: toPayrollRecord(updatedPayroll),
          adjustment: toPayrollAdjustmentRecord(adjustment),
        };
      }

      if (params.input.newAdvanceDeduction === undefined) {
        throw new WorkforceRuleError(
          "New advance deduction amount is required."
        );
      }

      const nextDeductionPaise = parseMoneyToPaise(
        params.input.newAdvanceDeduction
      );
      const [empAdvances, empNonDraftPayrolls] = await Promise.all([
        tx.advance.findMany({
          where: { employeeId: payroll.employeeId, status: { not: "Reversed" } },
        }),
        tx.payroll.findMany({
          where: { employeeId: payroll.employeeId, status: { not: "Draft" } },
        }),
      ]);

      const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
        data: {
          advances: empAdvances.map(toAdvanceRecord),
          payrolls: empNonDraftPayrolls.map(toPayrollRecord),
        },
        employeeId: payroll.employeeId,
        year: payroll.year,
        month: payroll.month,
        excludePayrollId: payroll.id,
      });
      const maxAllowedByAdvance =
        advSnapshot.availableAdvanceBalancePaise <
        advSnapshot.globalRemainingUnallocatedPaise
          ? advSnapshot.availableAdvanceBalancePaise
          : advSnapshot.globalRemainingUnallocatedPaise;

      if (nextDeductionPaise > maxAllowedByAdvance) {
        throw new WorkforceRuleError(
          `Advance deduction cannot exceed available advance balance (₹${formatPaiseToDecimal(maxAllowedByAdvance)}).`
        );
      }

      const nextNetPaise =
        earnedPaise + currentAdjTotalPaise - nextDeductionPaise;
      if (nextNetPaise < 0n) {
        throw new WorkforceRuleError(
          "Advance deduction adjustment cannot make net salary negative."
        );
      }
      if (nextNetPaise < paidPaise) {
        throw new WorkforceRuleError(
          `Advance deduction cannot reduce net salary below already-paid amount (₹${payroll.paidAmount}).`
        );
      }

      const nextRemainingPaise = nextNetPaise - paidPaise;
      const nextStatus: PayrollStatus =
        nextRemainingPaise === 0n && paidPaise > 0n
          ? "Paid"
          : paidPaise > 0n
            ? "Partially Paid"
            : "Finalized";
      const nextDeductionFormatted = formatPaiseToDecimal(nextDeductionPaise);
      const nextNetFormatted = formatPaiseToDecimal(nextNetPaise);

      const updatedPayroll = await tx.payroll.update({
        where: { id: payroll.id },
        data: {
          advanceDeduction: nextDeductionFormatted,
          netSalary: nextNetFormatted,
          remainingAmount: formatPaiseToDecimal(nextRemainingPaise),
          status: nextStatus,
        },
      });

      const adjustment = await tx.payrollAdjustment.create({
        data: {
          payrollId: payroll.id,
          employeeId: payroll.employeeId,
          adjustmentType: "Advance Deduction Adjustment",
          amountDelta: formatPaiseToDecimal(
            currentDeductionPaise - nextDeductionPaise
          ),
          previousNetSalary,
          newNetSalary: nextNetFormatted,
          previousAdvanceDeduction,
          newAdvanceDeduction: nextDeductionFormatted,
          reason: trimmedReason,
          performedByUserId: params.actorUserId,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action: "PAYROLL_ADJUSTED",
          entityType: "Payroll",
          entityId: payroll.id,
          details: {
            payrollCode: payroll.payrollCode,
            adjustmentType: "Advance Deduction Adjustment",
            previousAdvanceDeduction,
            newAdvanceDeduction: nextDeductionFormatted,
            newNetSalary: nextNetFormatted,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });

      return {
        payroll: toPayrollRecord(updatedPayroll),
        adjustment: toPayrollAdjustmentRecord(adjustment),
      };
    });
  }

  return mutateJsonStore((data) => {
    const payroll = data.payrolls.find((p) => p.id === params.payrollId);
    if (!payroll) {
      throw new WorkforceNotFoundError("Payroll record not found.");
    }

    if (payroll.status === "Draft" || payroll.status === "Under Review") {
      throw new WorkforceRuleError(
        "Draft and Under Review payrolls can be updated directly without creating a post-finalization adjustment."
      );
    }

    const nowIso = new Date().toISOString();
    const earnedPaise = parseMoneyToPaise(payroll.earnedSalary);
    const currentAdjTotalPaise = parseSignedMoneyToPaise(
      payroll.adjustmentTotal
    );
    const currentDeductionPaise = parseMoneyToPaise(payroll.advanceDeduction);
    const paidPaise = parseMoneyToPaise(payroll.paidAmount);
    const previousNetSalary = payroll.netSalary;
    const previousAdvanceDeduction = payroll.advanceDeduction;

    if (params.input.adjustmentType === "Finalization Reversal") {
      if (paidPaise > 0n) {
        throw new WorkforceRuleError(
          "Cannot reverse finalization because salary payments have already been recorded."
        );
      }

      const adjustment: JsonPayrollAdjustmentRecord = {
        id: randomUUID(),
        payrollId: payroll.id,
        employeeId: payroll.employeeId,
        adjustmentType: "Finalization Reversal",
        amountDelta: "0.00",
        previousNetSalary,
        newNetSalary: payroll.netSalary,
        previousAdvanceDeduction,
        newAdvanceDeduction: payroll.advanceDeduction,
        reason: params.input.reason.trim(),
        performedByUserId: params.actorUserId,
        createdAt: nowIso,
      };

      payroll.status = "Under Review";
      payroll.finalizedAt = null;
      payroll.finalizedByUserId = null;
      payroll.updatedAt = nowIso;

      data.payrollAdjustments.push(adjustment);
      data.auditLogs.push({
        id: randomUUID(),
        userId: params.actorUserId,
        action: "PAYROLL_FINALIZATION_REVERSED",
        entityType: "Payroll",
        entityId: payroll.id,
        details: {
          payrollCode: payroll.payrollCode,
          reason: adjustment.reason,
        },
        ipAddress: params.ipAddress,
        createdAt: nowIso,
      });

      return { payroll, adjustment };
    }

    if (params.input.adjustmentType === "Earnings Adjustment") {
      if (params.input.amountDelta === undefined) {
        throw new WorkforceRuleError("Adjustment delta amount is required.");
      }
      const deltaPaise = parseSignedMoneyToPaise(params.input.amountDelta);
      if (deltaPaise === 0n) {
        throw new WorkforceRuleError("Adjustment delta cannot be zero.");
      }

      const nextAdjTotalPaise = currentAdjTotalPaise + deltaPaise;
      const nextNetPaise =
        earnedPaise - currentDeductionPaise + nextAdjTotalPaise;

      if (nextNetPaise < 0n) {
        throw new WorkforceRuleError(
          "Adjustment cannot cause net salary to become negative."
        );
      }
      if (nextNetPaise < paidPaise) {
        throw new WorkforceRuleError(
          `Adjustment cannot reduce net salary below already-paid amount (₹${payroll.paidAmount}).`
        );
      }

      const nextRemainingPaise = nextNetPaise - paidPaise;
      payroll.adjustmentTotal = formatPaiseToDecimal(nextAdjTotalPaise);
      payroll.netSalary = formatPaiseToDecimal(nextNetPaise);
      payroll.remainingAmount = formatPaiseToDecimal(nextRemainingPaise);
      payroll.status =
        nextRemainingPaise === 0n && paidPaise > 0n
          ? "Paid"
          : paidPaise > 0n
            ? "Partially Paid"
            : "Finalized";
      payroll.updatedAt = nowIso;

      const adjustment: JsonPayrollAdjustmentRecord = {
        id: randomUUID(),
        payrollId: payroll.id,
        employeeId: payroll.employeeId,
        adjustmentType: "Earnings Adjustment",
        amountDelta: formatPaiseToDecimal(deltaPaise),
        previousNetSalary,
        newNetSalary: payroll.netSalary,
        previousAdvanceDeduction,
        newAdvanceDeduction: payroll.advanceDeduction,
        reason: params.input.reason.trim(),
        performedByUserId: params.actorUserId,
        createdAt: nowIso,
      };

      data.payrollAdjustments.push(adjustment);
      data.auditLogs.push({
        id: randomUUID(),
        userId: params.actorUserId,
        action: "PAYROLL_ADJUSTED",
        entityType: "Payroll",
        entityId: payroll.id,
        details: {
          payrollCode: payroll.payrollCode,
          adjustmentType: adjustment.adjustmentType,
          amountDelta: adjustment.amountDelta,
          newNetSalary: payroll.netSalary,
        },
        ipAddress: params.ipAddress,
        createdAt: nowIso,
      });

      return { payroll, adjustment };
    }

    if (params.input.newAdvanceDeduction === undefined) {
      throw new WorkforceRuleError("New advance deduction amount is required.");
    }

    const nextDeductionPaise = parseMoneyToPaise(
      params.input.newAdvanceDeduction
    );
    const advSnapshot = computeMonthlyAdvanceSnapshotForEmployee({
      data,
      employeeId: payroll.employeeId,
      year: payroll.year,
      month: payroll.month,
      excludePayrollId: payroll.id,
    });
    const maxAllowedByAdvance =
      advSnapshot.availableAdvanceBalancePaise <
      advSnapshot.globalRemainingUnallocatedPaise
        ? advSnapshot.availableAdvanceBalancePaise
        : advSnapshot.globalRemainingUnallocatedPaise;

    if (nextDeductionPaise > maxAllowedByAdvance) {
      throw new WorkforceRuleError(
        `Advance deduction cannot exceed available advance balance (₹${formatPaiseToDecimal(maxAllowedByAdvance)}).`
      );
    }

    const nextNetPaise =
      earnedPaise + currentAdjTotalPaise - nextDeductionPaise;
    if (nextNetPaise < 0n) {
      throw new WorkforceRuleError(
        "Advance deduction adjustment cannot make net salary negative."
      );
    }
    if (nextNetPaise < paidPaise) {
      throw new WorkforceRuleError(
        `Advance deduction cannot reduce net salary below already-paid amount (₹${payroll.paidAmount}).`
      );
    }

    const nextRemainingPaise = nextNetPaise - paidPaise;
    payroll.advanceDeduction = formatPaiseToDecimal(nextDeductionPaise);
    payroll.netSalary = formatPaiseToDecimal(nextNetPaise);
    payroll.remainingAmount = formatPaiseToDecimal(nextRemainingPaise);
    payroll.status =
      nextRemainingPaise === 0n && paidPaise > 0n
        ? "Paid"
        : paidPaise > 0n
          ? "Partially Paid"
          : "Finalized";
    payroll.updatedAt = nowIso;

    const adjustment: JsonPayrollAdjustmentRecord = {
      id: randomUUID(),
      payrollId: payroll.id,
      employeeId: payroll.employeeId,
      adjustmentType: "Advance Deduction Adjustment",
      amountDelta: formatPaiseToDecimal(
        currentDeductionPaise - nextDeductionPaise
      ),
      previousNetSalary,
      newNetSalary: payroll.netSalary,
      previousAdvanceDeduction,
      newAdvanceDeduction: payroll.advanceDeduction,
      reason: params.input.reason.trim(),
      performedByUserId: params.actorUserId,
      createdAt: nowIso,
    };

    data.payrollAdjustments.push(adjustment);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "PAYROLL_ADJUSTED",
      entityType: "Payroll",
      entityId: payroll.id,
      details: {
        payrollCode: payroll.payrollCode,
        adjustmentType: adjustment.adjustmentType,
        previousAdvanceDeduction,
        newAdvanceDeduction: payroll.advanceDeduction,
        newNetSalary: payroll.netSalary,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return { payroll, adjustment };
  });
}

export async function recordSalaryPayment(params: {
  input: {
    payrollId: string;
    paymentDate: string;
    amount: string;
    paymentMethod: CashTransferMethod;
    referenceNumber: string;
    notes: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<{
  payment: JsonSalaryPaymentRecord;
  payroll: JsonPayrollRecord;
}> {
  const amountPaise = parseMoneyToPaise(params.input.amount);
  const trimmedRef = params.input.referenceNumber.trim();

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const payrollRow = await tx.payroll.findUnique({
          where: { id: params.input.payrollId },
        });
        if (!payrollRow) {
          throw new WorkforceNotFoundError("Payroll record not found.");
        }

        const payroll = toPayrollRecord(payrollRow);
        if (
          payroll.status !== "Finalized" &&
          payroll.status !== "Partially Paid"
        ) {
          if (payroll.status === "Paid") {
            throw new WorkforceRuleError(
              `Payroll ${payroll.payrollCode} is already marked Paid.`
            );
          }
          throw new WorkforceRuleError(
            `Finalize payroll ${payroll.payrollCode} before recording salary payments.`
          );
        }

        const remainingPaise = parseMoneyToPaise(payroll.remainingAmount);
        if (remainingPaise <= 0n) {
          throw new WorkforceRuleError(
            `Payroll ${payroll.payrollCode} has no remaining balance payable.`
          );
        }
        if (amountPaise > remainingPaise) {
          throw new WorkforceRuleError(
            `Payment amount (₹${formatPaiseToDecimal(amountPaise)}) exceeds remaining salary payable (₹${payroll.remainingAmount}).`
          );
        }

        if (trimmedRef) {
          const dupRef = await tx.salaryPayment.findFirst({
            where: {
              referenceNumber: { equals: trimmedRef, mode: "insensitive" },
            },
          });
          if (dupRef) {
            throw new WorkforceConflictError(
              `Reference number "${trimmedRef}" is already used on payment ${dupRef.paymentCode}.`
            );
          }
        }

        const existingCodes = await tx.salaryPayment.findMany({
          select: { paymentCode: true },
        });
        const paymentCode = generateSequentialCode(
          existingCodes.map((sp) => sp.paymentCode),
          "SAL"
        );

        const nextPaidPaise =
          parseMoneyToPaise(payroll.paidAmount) + amountPaise;
        const netPaise = parseMoneyToPaise(payroll.netSalary);
        const nextRemainingPaise = netPaise - nextPaidPaise;
        const nextStatus: PayrollStatus =
          nextRemainingPaise === 0n ? "Paid" : "Partially Paid";
        const amountFormatted = formatPaiseToDecimal(amountPaise);
        const remainingFormatted = formatPaiseToDecimal(nextRemainingPaise);

        const payment = await tx.salaryPayment.create({
          data: {
            paymentCode,
            payrollId: payroll.id,
            employeeId: payroll.employeeId,
            paymentDate: params.input.paymentDate,
            amount: amountFormatted,
            paymentMethod: params.input.paymentMethod,
            referenceNumber: trimmedRef,
            notes: params.input.notes.trim(),
            recordedByUserId: params.actorUserId,
          },
        });

        const updatedPayroll = await tx.payroll.update({
          where: { id: payroll.id },
          data: {
            paidAmount: formatPaiseToDecimal(nextPaidPaise),
            remainingAmount: remainingFormatted,
            status: nextStatus,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "SALARY_PAYMENT_RECORDED",
            entityType: "SalaryPayment",
            entityId: payment.id,
            details: {
              paymentCode: payment.paymentCode,
              payrollCode: payroll.payrollCode,
              employeeCode: payroll.employeeCode,
              amount: amountFormatted,
              remainingAmount: remainingFormatted,
              payrollStatus: nextStatus,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return {
          payment: toSalaryPaymentRecord(payment),
          payroll: toPayrollRecord(updatedPayroll),
        };
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError("Duplicate salary payment ID.");
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const payroll = data.payrolls.find((p) => p.id === params.input.payrollId);
    if (!payroll) {
      throw new WorkforceNotFoundError("Payroll record not found.");
    }

    if (payroll.status !== "Finalized" && payroll.status !== "Partially Paid") {
      if (payroll.status === "Paid") {
        throw new WorkforceRuleError(
          `Payroll ${payroll.payrollCode} is already marked Paid.`
        );
      }
      throw new WorkforceRuleError(
        `Finalize payroll ${payroll.payrollCode} before recording salary payments.`
      );
    }

    const remainingPaise = parseMoneyToPaise(payroll.remainingAmount);
    if (remainingPaise <= 0n) {
      throw new WorkforceRuleError(
        `Payroll ${payroll.payrollCode} has no remaining balance payable.`
      );
    }
    if (amountPaise > remainingPaise) {
      throw new WorkforceRuleError(
        `Payment amount (₹${formatPaiseToDecimal(amountPaise)}) exceeds remaining salary payable (₹${payroll.remainingAmount}).`
      );
    }

    if (trimmedRef) {
      const dupRef = data.salaryPayments.find(
        (sp) => sp.referenceNumber.toLowerCase() === trimmedRef.toLowerCase()
      );
      if (dupRef) {
        throw new WorkforceConflictError(
          `Reference number "${trimmedRef}" is already used on payment ${dupRef.paymentCode}.`
        );
      }
    }

    const nowIso = new Date().toISOString();
    const paymentCode = generateSequentialCode(
      data.salaryPayments.map((sp) => sp.paymentCode),
      "SAL"
    );

    const payment: JsonSalaryPaymentRecord = {
      id: randomUUID(),
      paymentCode,
      payrollId: payroll.id,
      employeeId: payroll.employeeId,
      paymentDate: params.input.paymentDate,
      amount: formatPaiseToDecimal(amountPaise),
      paymentMethod: params.input.paymentMethod,
      referenceNumber: trimmedRef,
      notes: params.input.notes.trim(),
      recordedByUserId: params.actorUserId,
      createdAt: nowIso,
    };

    const nextPaidPaise = parseMoneyToPaise(payroll.paidAmount) + amountPaise;
    const netPaise = parseMoneyToPaise(payroll.netSalary);
    const nextRemainingPaise = netPaise - nextPaidPaise;
    const nextStatus: PayrollStatus =
      nextRemainingPaise === 0n ? "Paid" : "Partially Paid";

    payroll.paidAmount = formatPaiseToDecimal(nextPaidPaise);
    payroll.remainingAmount = formatPaiseToDecimal(nextRemainingPaise);
    payroll.status = nextStatus;
    payroll.updatedAt = nowIso;

    data.salaryPayments.push(payment);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "SALARY_PAYMENT_RECORDED",
      entityType: "SalaryPayment",
      entityId: payment.id,
      details: {
        paymentCode: payment.paymentCode,
        payrollCode: payroll.payrollCode,
        employeeCode: payroll.employeeCode,
        amount: payment.amount,
        remainingAmount: payroll.remainingAmount,
        payrollStatus: payroll.status,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return { payment, payroll };
  });
}
