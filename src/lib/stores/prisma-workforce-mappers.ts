import type {
  Advance,
  AdvanceAdjustment,
  Attendance,
  Employee,
  EmployeeSalaryHistory,
  Holiday,
  Payroll,
  PayrollAdjustment,
  Prisma,
  SalaryPayment,
} from "@/generated/prisma/client";
import type {
  AdvanceAdjustmentType,
  AdvanceStatus,
  AttendanceStatus,
  CashTransferMethod,
  EmployeePaymentMethod,
  EmployeeStatus,
  HolidayType,
  JsonAdvanceAdjustmentRecord,
  JsonAdvanceRecord,
  JsonAttendanceRecord,
  JsonEmployeeRecord,
  JsonHolidayRecord,
  JsonPayrollAdjustmentRecord,
  JsonPayrollRecord,
  JsonPayrollSalaryPeriod,
  JsonSalaryHistoryRecord,
  JsonSalaryPaymentRecord,
  PayrollAdjustmentType,
  PayrollStatus,
  SalaryCalculationMode,
} from "./json-store";

export function decimalToMoneyString(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

export function decimalToSignedMoneyString(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

export function generateSequentialCode(
  existingCodes: readonly string[],
  prefix: string
): string {
  let maxNumber = 0;
  const used = new Set<string>();
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);

  for (const code of existingCodes) {
    const normalized = code.trim().toUpperCase();
    used.add(normalized);
    const match = pattern.exec(normalized);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }

  let candidateNum = maxNumber + 1;
  let candidate = `${prefix}-${String(candidateNum).padStart(4, "0")}`;
  while (used.has(candidate)) {
    candidateNum += 1;
    candidate = `${prefix}-${String(candidateNum).padStart(4, "0")}`;
  }
  return candidate;
}

export function toEmployeeRecord(row: Employee): JsonEmployeeRecord {
  return {
    id: row.id,
    employeeCode: row.employeeCode,
    fullName: row.fullName,
    phone: row.phone,
    address: row.address,
    joiningDate: row.joiningDate,
    designation: row.designation,
    monthlySalary: decimalToMoneyString(row.monthlySalary),
    paymentMethod: row.paymentMethod as EmployeePaymentMethod,
    salaryMode: (row.salaryMode || "Regular") as SalaryCalculationMode,
    status: row.status as EmployeeStatus,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toSalaryHistoryRecord(
  row: EmployeeSalaryHistory
): JsonSalaryHistoryRecord {
  return {
    id: row.id,
    employeeId: row.employeeId,
    previousSalary: row.previousSalary
      ? decimalToMoneyString(row.previousSalary)
      : null,
    newSalary: decimalToMoneyString(row.newSalary),
    effectiveDate: row.effectiveDate,
    reason: row.reason,
    changedByUserId: row.changedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toAttendanceRecord(row: Attendance): JsonAttendanceRecord {
  return {
    id: row.id,
    employeeId: row.employeeId,
    date: row.date,
    status: row.status as AttendanceStatus,
    notes: row.notes,
    recordedByUserId: row.recordedByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toHolidayRecord(row: Holiday): JsonHolidayRecord {
  return {
    id: row.id,
    name: row.name,
    date: row.date,
    type: row.type as HolidayType,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdvanceRecord(row: Advance): JsonAdvanceRecord {
  return {
    id: row.id,
    advanceCode: row.advanceCode,
    employeeId: row.employeeId,
    advanceDate: row.advanceDate,
    originalAmount: decimalToMoneyString(row.originalAmount),
    amount: decimalToMoneyString(row.amount),
    paymentMethod: row.paymentMethod as CashTransferMethod,
    referenceNumber: row.referenceNumber,
    reason: row.reason,
    status: row.status as AdvanceStatus,
    recordedByUserId: row.recordedByUserId,
    reversedAt: row.reversedAt ? row.reversedAt.toISOString() : null,
    reversedByUserId: row.reversedByUserId,
    reversalReason: row.reversalReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdvanceAdjustmentRecord(
  row: AdvanceAdjustment
): JsonAdvanceAdjustmentRecord {
  return {
    id: row.id,
    advanceId: row.advanceId,
    employeeId: row.employeeId,
    adjustmentType: row.adjustmentType as AdvanceAdjustmentType,
    previousAmount: decimalToMoneyString(row.previousAmount),
    newAmount: decimalToMoneyString(row.newAmount),
    reason: row.reason,
    performedByUserId: row.performedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toPayrollRecord(row: Payroll): JsonPayrollRecord {
  return {
    id: row.id,
    payrollCode: row.payrollCode,
    employeeId: row.employeeId,
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    designation: row.designation,
    year: row.year,
    month: row.month,
    periodKey: row.periodKey,
    salaryMode: (row.salaryMode || "Regular") as SalaryCalculationMode,
    monthlySalary: decimalToMoneyString(row.monthlySalary),
    isProrated: row.isProrated,
    salaryPeriods: (Array.isArray(row.salaryPeriods)
      ? row.salaryPeriods
      : []) as unknown as JsonPayrollSalaryPeriod[],
    totalCalendarDays: row.totalCalendarDays,
    sundays: row.sundays,
    nonSundayHolidays: row.nonSundayHolidays,
    sundayHolidays: row.sundayHolidays,
    workingDays: row.workingDays,
    presentDays: row.presentDays,
    halfDays: row.halfDays,
    paidLeaveDays: row.paidLeaveDays,
    unpaidLeaveDays: row.unpaidLeaveDays,
    absentDays: row.absentDays,
    payableDays: row.payableDays,
    dailySalary: decimalToMoneyString(row.dailySalary),
    earnedSalary: decimalToMoneyString(row.earnedSalary),
    previousAdvanceBalance: decimalToMoneyString(row.previousAdvanceBalance),
    currentMonthAdvances: decimalToMoneyString(row.currentMonthAdvances),
    availableAdvanceBalance: decimalToMoneyString(row.availableAdvanceBalance),
    advanceDeduction: decimalToMoneyString(row.advanceDeduction),
    adjustmentTotal: decimalToSignedMoneyString(row.adjustmentTotal),
    netSalary: decimalToMoneyString(row.netSalary),
    paidAmount: decimalToMoneyString(row.paidAmount),
    remainingAmount: decimalToMoneyString(row.remainingAmount),
    status: row.status as PayrollStatus,
    reviewNotes: row.reviewNotes,
    generatedByUserId: row.generatedByUserId,
    finalizedAt: row.finalizedAt ? row.finalizedAt.toISOString() : null,
    finalizedByUserId: row.finalizedByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPayrollAdjustmentRecord(
  row: PayrollAdjustment
): JsonPayrollAdjustmentRecord {
  return {
    id: row.id,
    payrollId: row.payrollId,
    employeeId: row.employeeId,
    adjustmentType: row.adjustmentType as PayrollAdjustmentType,
    amountDelta: decimalToSignedMoneyString(row.amountDelta),
    previousNetSalary: decimalToMoneyString(row.previousNetSalary),
    newNetSalary: decimalToMoneyString(row.newNetSalary),
    previousAdvanceDeduction: decimalToMoneyString(row.previousAdvanceDeduction),
    newAdvanceDeduction: decimalToMoneyString(row.newAdvanceDeduction),
    reason: row.reason,
    performedByUserId: row.performedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toSalaryPaymentRecord(
  row: SalaryPayment
): JsonSalaryPaymentRecord {
  return {
    id: row.id,
    paymentCode: row.paymentCode,
    payrollId: row.payrollId,
    employeeId: row.employeeId,
    paymentDate: row.paymentDate,
    amount: decimalToMoneyString(row.amount),
    paymentMethod: row.paymentMethod as CashTransferMethod,
    referenceNumber: row.referenceNumber,
    notes: row.notes,
    recordedByUserId: row.recordedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function isPrismaUniqueConstraintError(
  error: unknown
): error is Prisma.PrismaClientKnownRequestError {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
