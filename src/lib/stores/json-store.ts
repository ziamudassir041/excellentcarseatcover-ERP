import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDataJsonPath } from "../env";

export interface JsonUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JsonSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JsonPasswordResetRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface JsonAuditRecord {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export type EmployeePaymentMethod =
  | "Cash"
  | "UPI"
  | "Bank Transfer"
  | "Cheque";

export type EmployeeStatus = "Active" | "Inactive";

export type SalaryCalculationMode = "Regular" | "Irregular";

export interface JsonEmployeeRecord {
  id: string;
  employeeCode: string;
  fullName: string;
  phone: string;
  address: string;
  joiningDate: string; // YYYY-MM-DD
  designation: string;
  monthlySalary: string; // 2-decimal string e.g. "15000.00"
  paymentMethod: EmployeePaymentMethod;
  salaryMode?: SalaryCalculationMode;
  status: EmployeeStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface JsonSalaryHistoryRecord {
  id: string;
  employeeId: string;
  previousSalary: string | null;
  newSalary: string;
  effectiveDate: string; // YYYY-MM-DD
  reason: string;
  changedByUserId: string | null;
  createdAt: string;
}

export type AttendanceStatus =
  | "Present"
  | "Absent"
  | "Half Day"
  | "Paid Leave"
  | "Unpaid Leave"
  | "Sunday / Weekly Off"
  | "Government Holiday";

export interface JsonAttendanceRecord {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  notes: string;
  recordedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type HolidayType =
  | "Government Holiday"
  | "Festival Holiday"
  | "Company Holiday";

export interface JsonHolidayRecord {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  type: HolidayType;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export type CashTransferMethod = "Cash" | "UPI" | "Bank Transfer";

export type AdvanceStatus = "Active" | "Corrected" | "Reversed";

export interface JsonAdvanceRecord {
  id: string;
  advanceCode: string;
  employeeId: string;
  advanceDate: string; // YYYY-MM-DD
  originalAmount: string;
  amount: string;
  paymentMethod: CashTransferMethod;
  referenceNumber: string;
  reason: string;
  status: AdvanceStatus;
  recordedByUserId: string;
  reversedAt: string | null;
  reversedByUserId: string | null;
  reversalReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdvanceAdjustmentType = "Correction" | "Reversal";

export interface JsonAdvanceAdjustmentRecord {
  id: string;
  advanceId: string;
  employeeId: string;
  adjustmentType: AdvanceAdjustmentType;
  previousAmount: string;
  newAmount: string;
  reason: string;
  performedByUserId: string;
  createdAt: string;
}

export type PayrollStatus =
  | "Draft"
  | "Under Review"
  | "Finalized"
  | "Partially Paid"
  | "Paid";

export interface JsonPayrollSalaryPeriod {
  startDate: string;
  endDate: string;
  monthlySalary: string;
  dailySalary: string;
  presentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  sundayOffDays: number;
  holidayMarks: number;
  payableDays: number;
  payableHalfDayUnits: number;
  earnedSalary: string;
}

export interface JsonPayrollRecord {
  id: string;
  payrollCode: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string;
  year: number;
  month: number;
  periodKey: string; // YYYY-MM
  salaryMode?: SalaryCalculationMode;
  monthlySalary: string;
  isProrated: boolean;
  salaryPeriods: JsonPayrollSalaryPeriod[];
  totalCalendarDays: number;
  sundays: number;
  nonSundayHolidays: number;
  sundayHolidays: number;
  workingDays: number;
  presentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  payableDays: number;
  dailySalary: string;
  earnedSalary: string;
  previousAdvanceBalance: string;
  currentMonthAdvances: string;
  availableAdvanceBalance: string;
  advanceDeduction: string;
  adjustmentTotal: string;
  netSalary: string;
  paidAmount: string;
  remainingAmount: string;
  status: PayrollStatus;
  reviewNotes: string;
  generatedByUserId: string;
  finalizedAt: string | null;
  finalizedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PayrollAdjustmentType =
  | "Earnings Adjustment"
  | "Advance Deduction Adjustment"
  | "Finalization Reversal";

export interface JsonPayrollAdjustmentRecord {
  id: string;
  payrollId: string;
  employeeId: string;
  adjustmentType: PayrollAdjustmentType;
  amountDelta: string;
  previousNetSalary: string;
  newNetSalary: string;
  previousAdvanceDeduction: string;
  newAdvanceDeduction: string;
  reason: string;
  performedByUserId: string;
  createdAt: string;
}

export interface JsonSalaryPaymentRecord {
  id: string;
  paymentCode: string;
  payrollId: string;
  employeeId: string;
  paymentDate: string; // YYYY-MM-DD
  amount: string;
  paymentMethod: CashTransferMethod;
  referenceNumber: string;
  notes: string;
  recordedByUserId: string;
  createdAt: string;
}

export interface JsonErpDataFile {
  users: JsonUserRecord[];
  sessions: JsonSessionRecord[];
  passwordResetTokens: JsonPasswordResetRecord[];
  auditLogs: JsonAuditRecord[];
  employees: JsonEmployeeRecord[];
  employeeSalaryHistory: JsonSalaryHistoryRecord[];
  attendance: JsonAttendanceRecord[];
  holidays: JsonHolidayRecord[];
  advances: JsonAdvanceRecord[];
  advanceAdjustments: JsonAdvanceAdjustmentRecord[];
  payrolls: JsonPayrollRecord[];
  payrollAdjustments: JsonPayrollAdjustmentRecord[];
  salaryPayments: JsonSalaryPaymentRecord[];
}

function emptyErpData(): JsonErpDataFile {
  return {
    users: [],
    sessions: [],
    passwordResetTokens: [],
    auditLogs: [],
    employees: [],
    employeeSalaryHistory: [],
    attendance: [],
    holidays: [],
    advances: [],
    advanceAdjustments: [],
    payrolls: [],
    payrollAdjustments: [],
    salaryPayments: [],
  };
}

let jsonStoreMutex: Promise<unknown> = Promise.resolve();

export function withJsonStoreLock<T>(operation: () => Promise<T>): Promise<T> {
  const next = jsonStoreMutex.then(operation, operation);
  jsonStoreMutex = next.catch(() => undefined);
  return next;
}

export async function writeJsonStoreFile(
  filePath: string,
  data: JsonErpDataFile
): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(tempPath, filePath);
}

export async function readJsonStoreFile(
  filePath = getDataJsonPath()
): Promise<JsonErpDataFile> {
  try {
    const content = await readFile(filePath, "utf8");
    const parsed = JSON.parse(content) as Partial<JsonErpDataFile>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      passwordResetTokens: Array.isArray(parsed.passwordResetTokens)
        ? parsed.passwordResetTokens
        : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      employees: Array.isArray(parsed.employees) ? parsed.employees : [],
      employeeSalaryHistory: Array.isArray(parsed.employeeSalaryHistory)
        ? parsed.employeeSalaryHistory
        : [],
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      holidays: Array.isArray(parsed.holidays) ? parsed.holidays : [],
      advances: Array.isArray(parsed.advances) ? parsed.advances : [],
      advanceAdjustments: Array.isArray(parsed.advanceAdjustments)
        ? parsed.advanceAdjustments
        : [],
      payrolls: Array.isArray(parsed.payrolls) ? parsed.payrolls : [],
      payrollAdjustments: Array.isArray(parsed.payrollAdjustments)
        ? parsed.payrollAdjustments
        : [],
      salaryPayments: Array.isArray(parsed.salaryPayments)
        ? parsed.salaryPayments
        : [],
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: string }).code === "ENOENT"
    ) {
      const initial = emptyErpData();
      await writeJsonStoreFile(filePath, initial);
      return initial;
    }
    throw error;
  }
}

export async function readJsonStore(): Promise<JsonErpDataFile> {
  return withJsonStoreLock(() => readJsonStoreFile(getDataJsonPath()));
}

export async function mutateJsonStore<T>(
  mutator: (data: JsonErpDataFile) => Promise<T> | T
): Promise<T> {
  return withJsonStoreLock(async () => {
    const filePath = getDataJsonPath();
    const data = await readJsonStoreFile(filePath);
    const result = await mutator(data);
    await writeJsonStoreFile(filePath, data);
    return result;
  });
}

