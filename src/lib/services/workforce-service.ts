import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "../db";
import { getDataStorageMode } from "../env";
import {
  mutateJsonStore,
  readJsonStore,
  type AttendanceStatus,
  type EmployeePaymentMethod,
  type EmployeeStatus,
  type HolidayType,
  type JsonAdvanceRecord,
  type JsonAttendanceRecord,
  type JsonEmployeeRecord,
  type JsonHolidayRecord,
  type JsonPayrollRecord,
  type JsonSalaryHistoryRecord,
  type JsonSalaryPaymentRecord,
} from "../stores/json-store";
import {
  generateSequentialCode,
  isPrismaUniqueConstraintError,
  toAdvanceRecord,
  toAttendanceRecord,
  toEmployeeRecord,
  toHolidayRecord,
  toPayrollRecord,
  toSalaryHistoryRecord,
  toSalaryPaymentRecord,
} from "../stores/prisma-workforce-mappers";
import {
  calculateMonthWorkingDays,
  formatDisplayDate,
  formatIsoDateParts,
  formatPaiseToDecimal,
  getDaysInMonth,
  getMonthPrefix,
  getTodayIsoDate,
  isSunday,
  listMonthDates,
  parseMoneyToPaise,
  summarizeEmployeeMonthAttendance,
} from "../workforce/calculations";
import { calculateEmployeeMonthlySalary } from "../workforce/salary-engine";
import {
  WorkforceConflictError,
  WorkforceNotFoundError,
  WorkforceRuleError,
} from "../workforce/workforce-errors";
import { computeEmployeeAdvanceMetrics } from "./payroll-service";

export interface EmployeeListFilters {
  search?: string;
  status?: "All" | EmployeeStatus;
}

export interface HolidayListFilters {
  year?: number;
  month?: number;
  type?: "All" | HolidayType;
}

function isPrismaMode(): boolean {
  return getDataStorageMode() === "prisma";
}

function buildEmployeeListResult(
  allEmployees: readonly JsonEmployeeRecord[],
  filters: EmployeeListFilters
) {
  const totalCount = allEmployees.length;
  const activeCount = allEmployees.filter((e) => e.status === "Active").length;
  const inactiveCount = totalCount - activeCount;

  const query = filters.search?.trim().toLowerCase() || "";
  const statusFilter = filters.status ?? "All";

  const employees = [...allEmployees]
    .filter((employee) => {
      if (statusFilter !== "All" && employee.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        employee.fullName.toLowerCase().includes(query) ||
        employee.employeeCode.toLowerCase().includes(query) ||
        employee.phone.toLowerCase().includes(query) ||
        employee.designation.toLowerCase().includes(query)
      );
    })
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

  return {
    employees,
    totalCount,
    activeCount,
    inactiveCount,
  };
}

function buildEmployeeDetailsResult(params: {
  employee: JsonEmployeeRecord;
  salaryHistory: JsonSalaryHistoryRecord[];
  attendanceHistory: JsonAttendanceRecord[];
  holidays: JsonHolidayRecord[];
  payrollHistory: JsonPayrollRecord[];
  advancesHistory: JsonAdvanceRecord[];
  salaryPayments: JsonSalaryPaymentRecord[];
  advMetrics: ReturnType<typeof computeEmployeeAdvanceMetrics>;
  year: number;
  month: number;
}) {
  const workingDaysSummary = calculateMonthWorkingDays(
    params.year,
    params.month,
    params.holidays
  );
  const attendanceSummary = summarizeEmployeeMonthAttendance(
    params.attendanceHistory,
    params.year,
    params.month
  );
  const salaryCalc = calculateEmployeeMonthlySalary({
    employee: params.employee,
    salaryHistory: params.salaryHistory,
    attendance: params.attendanceHistory,
    holidays: params.holidays,
    year: params.year,
    month: params.month,
  });

  let totalEarnedInPayrollsPaise = 0n;
  let totalSalaryPaidPaise = 0n;
  let remainingSalaryPayablePaise = 0n;
  for (const p of params.payrollHistory) {
    totalEarnedInPayrollsPaise += parseMoneyToPaise(p.earnedSalary);
    totalSalaryPaidPaise += parseMoneyToPaise(p.paidAmount);
    remainingSalaryPayablePaise += parseMoneyToPaise(p.remainingAmount);
  }

  return {
    employee: params.employee,
    salaryHistory: params.salaryHistory,
    attendanceHistory: params.attendanceHistory,
    payrollHistory: params.payrollHistory,
    advancesHistory: params.advancesHistory,
    salaryPayments: params.salaryPayments,
    financialSummary: {
      totalEarnedInPayrolls: formatPaiseToDecimal(totalEarnedInPayrollsPaise),
      totalAdvancesReceived: formatPaiseToDecimal(
        params.advMetrics.totalEffectiveAdvancesPaise
      ),
      totalAdvancesDeducted: formatPaiseToDecimal(
        params.advMetrics.totalDeductedInPayrollsPaise
      ),
      outstandingAdvanceBalance: formatPaiseToDecimal(
        params.advMetrics.outstandingBalancePaise
      ),
      totalSalaryPaid: formatPaiseToDecimal(totalSalaryPaidPaise),
      remainingSalaryPayable: formatPaiseToDecimal(remainingSalaryPayablePaise),
    },
    monthOverview: {
      year: params.year,
      month: params.month,
      workingDaysSummary,
      attendanceSummary,
      salaryPreview: {
        salaryMode: salaryCalc.salaryMode,
        monthlySalary: salaryCalc.applicableMonthlySalary,
        workingDays: salaryCalc.workingDaysSummary.workingDays,
        dailySalary: salaryCalc.dailySalary,
        payableDays: salaryCalc.payableDays,
        earnedSalary: salaryCalc.earnedSalary,
        isProrated: salaryCalc.isProrated,
        salaryPeriods: salaryCalc.salaryPeriods,
      },
    },
  };
}

function buildHolidayListResult(
  allHolidays: readonly JsonHolidayRecord[],
  filters: HolidayListFilters
) {
  const now = new Date();
  const year = filters.year ?? now.getFullYear();
  const month = filters.month;
  const typeFilter = filters.type ?? "All";

  const filtered = [...allHolidays]
    .filter((holiday) => {
      if (typeFilter !== "All" && holiday.type !== typeFilter) {
        return false;
      }
      if (filters.year && !holiday.date.startsWith(`${filters.year}-`)) {
        return false;
      }
      if (filters.year && month) {
        if (!holiday.date.startsWith(getMonthPrefix(filters.year, month))) {
          return false;
        }
      } else if (month) {
        const parts = holiday.date.split("-");
        if (Number.parseInt(parts[1] ?? "0", 10) !== month) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const todayIso = getTodayIsoDate();
  const upcomingHolidays = [...allHolidays]
    .filter((h) => h.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 8);

  const summaryMonth = month ?? now.getMonth() + 1;
  const workingDaysSummary = calculateMonthWorkingDays(
    year,
    summaryMonth,
    allHolidays
  );

  return {
    holidays: filtered,
    allMonthHolidays: allHolidays
      .filter((h) => h.date.startsWith(getMonthPrefix(year, summaryMonth)))
      .sort((a, b) => a.date.localeCompare(b.date)),
    upcomingHolidays,
    workingDaysSummary,
  };
}

function buildDailyAttendanceViewResult(params: {
  date: string;
  holidayOnDate: JsonHolidayRecord | null;
  allEmployees: readonly JsonEmployeeRecord[];
  recordsOnDate: readonly JsonAttendanceRecord[];
  search?: string;
  statusFilter?: "All" | EmployeeStatus;
}) {
  const query = params.search?.trim().toLowerCase() || "";
  const statusFilter = params.statusFilter ?? "Active";
  const sundayFlag = isSunday(params.date);

  const recordsByEmployeeId = new Map<string, JsonAttendanceRecord>();
  for (const record of params.recordsOnDate) {
    recordsByEmployeeId.set(record.employeeId, record);
  }

  const sortedEmployees = [...params.allEmployees].sort((a, b) =>
    a.employeeCode.localeCompare(b.employeeCode)
  );

  const summary = {
    totalActiveEmployees: sortedEmployees.filter((e) => e.status === "Active")
      .length,
    present: 0,
    absent: 0,
    paidLeave: 0,
    unpaidLeave: 0,
    sundayOff: 0,
    governmentHoliday: 0,
    unmarkedActive: 0,
  };

  for (const emp of sortedEmployees) {
    const rec = recordsByEmployeeId.get(emp.id);
    if (!rec) {
      if (emp.status === "Active") {
        summary.unmarkedActive += 1;
      }
      continue;
    }
    switch (rec.status) {
      case "Present":
        summary.present += 1;
        break;
      case "Absent":
        summary.absent += 1;
        break;
      case "Paid Leave":
        summary.paidLeave += 1;
        break;
      case "Unpaid Leave":
        summary.unpaidLeave += 1;
        break;
      case "Sunday / Weekly Off":
        summary.sundayOff += 1;
        break;
      case "Government Holiday":
        summary.governmentHoliday += 1;
        break;
    }
  }

  const rows = sortedEmployees
    .filter((emp) => {
      if (statusFilter !== "All" && emp.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        emp.fullName.toLowerCase().includes(query) ||
        emp.employeeCode.toLowerCase().includes(query) ||
        emp.phone.toLowerCase().includes(query) ||
        emp.designation.toLowerCase().includes(query)
      );
    })
    .map((emp) => ({
      employee: emp,
      attendance: recordsByEmployeeId.get(emp.id) ?? null,
    }));

  return {
    date: params.date,
    isSunday: sundayFlag,
    holiday: params.holidayOnDate,
    summary,
    rows,
  };
}

function buildMonthlyAttendanceViewResult(params: {
  year: number;
  month: number;
  allEmployees: readonly JsonEmployeeRecord[];
  holidaysInMonth: readonly JsonHolidayRecord[];
  attendanceInMonth: readonly JsonAttendanceRecord[];
  allSalaryHistory: readonly JsonSalaryHistoryRecord[];
  search?: string;
  statusFilter?: "All" | EmployeeStatus;
}) {
  const query = params.search?.trim().toLowerCase() || "";
  const statusFilter = params.statusFilter ?? "All";

  const workingDaysSummary = calculateMonthWorkingDays(
    params.year,
    params.month,
    params.holidaysInMonth
  );
  const holidaysByDate = new Map(
    params.holidaysInMonth.map((h) => [h.date, h])
  );

  const days = listMonthDates(params.year, params.month).map((dateStr) => ({
    date: dateStr,
    day: Number.parseInt(dateStr.slice(8, 10), 10),
    isSunday: isSunday(dateStr),
    holiday: holidaysByDate.get(dateStr) ?? null,
  }));

  const attendanceByEmployee = new Map<string, JsonAttendanceRecord[]>();
  for (const record of params.attendanceInMonth) {
    const list = attendanceByEmployee.get(record.employeeId) ?? [];
    list.push(record);
    attendanceByEmployee.set(record.employeeId, list);
  }

  const salaryHistoryByEmployee = new Map<string, JsonSalaryHistoryRecord[]>();
  for (const item of params.allSalaryHistory) {
    const list = salaryHistoryByEmployee.get(item.employeeId) ?? [];
    list.push(item);
    salaryHistoryByEmployee.set(item.employeeId, list);
  }

  const employees = [...params.allEmployees]
    .filter((emp) => {
      if (statusFilter !== "All" && emp.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        emp.fullName.toLowerCase().includes(query) ||
        emp.employeeCode.toLowerCase().includes(query) ||
        emp.phone.toLowerCase().includes(query) ||
        emp.designation.toLowerCase().includes(query)
      );
    })
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
    .map((emp) => {
      const records = attendanceByEmployee.get(emp.id) ?? [];
      const summary = summarizeEmployeeMonthAttendance(
        records,
        params.year,
        params.month
      );
      const salaryCalc = calculateEmployeeMonthlySalary({
        employee: emp,
        salaryHistory: salaryHistoryByEmployee.get(emp.id) ?? [],
        attendance: records,
        holidays: params.holidaysInMonth,
        year: params.year,
        month: params.month,
      });
      const salaryPreview = {
        salaryMode: salaryCalc.salaryMode,
        monthlySalary: salaryCalc.applicableMonthlySalary,
        workingDays: salaryCalc.workingDaysSummary.workingDays,
        dailySalary: salaryCalc.dailySalary,
        payableDays: salaryCalc.payableDays,
        earnedSalary: salaryCalc.earnedSalary,
      };

      const recordsByDate: Record<string, JsonAttendanceRecord> = {};
      for (const rec of records) {
        recordsByDate[rec.date] = rec;
      }

      return {
        employee: emp,
        summary,
        salaryPreview,
        recordsByDate,
      };
    });

  return {
    year: params.year,
    month: params.month,
    workingDaysSummary,
    days,
    employees,
  };
}

export async function listEmployees(filters: EmployeeListFilters = {}) {
  if (isPrismaMode()) {
    const db = getDb();
    const rows = await db.employee.findMany({
      orderBy: { employeeCode: "asc" },
    });
    return buildEmployeeListResult(rows.map(toEmployeeRecord), filters);
  }

  const data = await readJsonStore();
  return buildEmployeeListResult(data.employees, filters);
}

export async function createEmployeeRecord(params: {
  input: {
    fullName: string;
    phone: string;
    address: string;
    joiningDate: string;
    designation: string;
    monthlySalary: string;
    paymentMethod: EmployeePaymentMethod;
    status: EmployeeStatus;
    notes: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<{
  employee: JsonEmployeeRecord;
  salaryHistory: JsonSalaryHistoryRecord;
}> {
  const normalizedSalary = formatPaiseToDecimal(
    parseMoneyToPaise(params.input.monthlySalary)
  );

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const existingCodes = await tx.employee.findMany({
          select: { employeeCode: true },
        });
        const employeeCode = generateSequentialCode(
          existingCodes.map((e) => e.employeeCode),
          "EMP"
        );

        const createdEmp = await tx.employee.create({
          data: {
            employeeCode,
            fullName: params.input.fullName.trim(),
            phone: params.input.phone.trim(),
            address: params.input.address.trim(),
            joiningDate: params.input.joiningDate,
            designation: params.input.designation.trim(),
            monthlySalary: normalizedSalary,
            paymentMethod: params.input.paymentMethod,
            salaryMode: "Regular",
            status: params.input.status,
            notes: params.input.notes.trim(),
          },
        });

        const createdHistory = await tx.employeeSalaryHistory.create({
          data: {
            employeeId: createdEmp.id,
            previousSalary: null,
            newSalary: normalizedSalary,
            effectiveDate: params.input.joiningDate,
            reason: "Initial salary on onboarding",
            changedByUserId: params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "EMPLOYEE_CREATED",
            entityType: "Employee",
            entityId: createdEmp.id,
            details: {
              employeeCode: createdEmp.employeeCode,
              fullName: createdEmp.fullName,
              monthlySalary: normalizedSalary,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return {
          employee: toEmployeeRecord(createdEmp),
          salaryHistory: toSalaryHistoryRecord(createdHistory),
        };
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError("Duplicate employee ID generated.");
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const employeeCode = generateSequentialCode(
      data.employees.map((e) => e.employeeCode),
      "EMP"
    );
    if (
      data.employees.some(
        (e) => e.employeeCode.toUpperCase() === employeeCode.toUpperCase()
      )
    ) {
      throw new WorkforceConflictError("Duplicate employee ID generated.");
    }

    const nowIso = new Date().toISOString();
    const employee: JsonEmployeeRecord = {
      id: randomUUID(),
      employeeCode,
      fullName: params.input.fullName.trim(),
      phone: params.input.phone.trim(),
      address: params.input.address.trim(),
      joiningDate: params.input.joiningDate,
      designation: params.input.designation.trim(),
      monthlySalary: normalizedSalary,
      paymentMethod: params.input.paymentMethod,
      status: params.input.status,
      notes: params.input.notes.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const salaryHistory: JsonSalaryHistoryRecord = {
      id: randomUUID(),
      employeeId: employee.id,
      previousSalary: null,
      newSalary: normalizedSalary,
      effectiveDate: params.input.joiningDate,
      reason: "Initial salary on onboarding",
      changedByUserId: params.actorUserId,
      createdAt: nowIso,
    };

    data.employees.push(employee);
    data.employeeSalaryHistory.push(salaryHistory);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "EMPLOYEE_CREATED",
      entityType: "Employee",
      entityId: employee.id,
      details: {
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        monthlySalary: employee.monthlySalary,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return { employee, salaryHistory };
  });
}

export async function getEmployeeDetails(params: {
  employeeId: string;
  year?: number;
  month?: number;
}) {
  const now = new Date();
  const year = params.year ?? now.getFullYear();
  const month = params.month ?? now.getMonth() + 1;

  if (isPrismaMode()) {
    const db = getDb();
    const empRow = await db.employee.findUnique({
      where: { id: params.employeeId },
    });
    if (!empRow) {
      throw new WorkforceNotFoundError("Employee not found.");
    }

    const monthPrefix = getMonthPrefix(year, month);
    const [
      salaryHistoryRows,
      attendanceRows,
      holidayRows,
      payrollRows,
      advanceRows,
      paymentRows,
    ] = await Promise.all([
      db.employeeSalaryHistory.findMany({
        where: { employeeId: empRow.id },
        orderBy: { createdAt: "desc" },
      }),
      db.attendance.findMany({
        where: { employeeId: empRow.id },
        orderBy: { date: "desc" },
      }),
      db.holiday.findMany({
        where: { date: { startsWith: monthPrefix } },
        orderBy: { date: "asc" },
      }),
      db.payroll.findMany({
        where: { employeeId: empRow.id },
        orderBy: { periodKey: "desc" },
      }),
      db.advance.findMany({
        where: { employeeId: empRow.id },
        orderBy: { advanceDate: "desc" },
      }),
      db.salaryPayment.findMany({
        where: { employeeId: empRow.id },
        orderBy: { paymentDate: "desc" },
      }),
    ]);

    const payrollHistory = payrollRows.map(toPayrollRecord);
    const advancesHistory = advanceRows.map(toAdvanceRecord);
    const advMetrics = computeEmployeeAdvanceMetrics(
      { advances: advancesHistory, payrolls: payrollHistory },
      empRow.id
    );

    return buildEmployeeDetailsResult({
      employee: toEmployeeRecord(empRow),
      salaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
      attendanceHistory: attendanceRows.map(toAttendanceRecord),
      holidays: holidayRows.map(toHolidayRecord),
      payrollHistory,
      advancesHistory,
      salaryPayments: paymentRows.map(toSalaryPaymentRecord),
      advMetrics,
      year,
      month,
    });
  }

  const data = await readJsonStore();
  const employee = data.employees.find((e) => e.id === params.employeeId);
  if (!employee) {
    throw new WorkforceNotFoundError("Employee not found.");
  }

  const salaryHistory = data.employeeSalaryHistory
    .filter((entry) => entry.employeeId === employee.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const attendanceHistory = data.attendance
    .filter((entry) => entry.employeeId === employee.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const payrollHistory = data.payrolls
    .filter((p) => p.employeeId === employee.id)
    .sort((a, b) => b.periodKey.localeCompare(a.periodKey));

  const advancesHistory = data.advances
    .filter((a) => a.employeeId === employee.id)
    .sort((a, b) => b.advanceDate.localeCompare(a.advanceDate));

  const salaryPayments = data.salaryPayments
    .filter((sp) => sp.employeeId === employee.id)
    .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));

  const advMetrics = computeEmployeeAdvanceMetrics(data, employee.id);

  return buildEmployeeDetailsResult({
    employee,
    salaryHistory,
    attendanceHistory,
    holidays: data.holidays,
    payrollHistory,
    advancesHistory,
    salaryPayments,
    advMetrics,
    year,
    month,
  });
}

export async function updateEmployeeRecord(params: {
  employeeId: string;
  input: {
    fullName?: string;
    phone?: string;
    address?: string;
    joiningDate?: string;
    designation?: string;
    monthlySalary?: string;
    salaryChangeReason?: string;
    salaryEffectiveDate?: string;
    paymentMethod?: EmployeePaymentMethod;
    status?: EmployeeStatus;
    notes?: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}) {
  if (isPrismaMode()) {
    const db = getDb();
    return db.$transaction(async (tx) => {
      const existing = await tx.employee.findUnique({
        where: { id: params.employeeId },
      });
      if (!existing) {
        throw new WorkforceNotFoundError("Employee not found.");
      }

      const prevSalaryStr = existing.monthlySalary.toFixed(2);
      const prevSalaryPaise = parseMoneyToPaise(prevSalaryStr);
      let salaryChanged = false;
      let salaryHistoryEntry: JsonSalaryHistoryRecord | null = null;
      let nextMonthlySalary = prevSalaryStr;

      if (params.input.monthlySalary !== undefined) {
        const nextSalaryPaise = parseMoneyToPaise(params.input.monthlySalary);
        const formattedNext = formatPaiseToDecimal(nextSalaryPaise);
        if (nextSalaryPaise !== prevSalaryPaise) {
          salaryChanged = true;
          nextMonthlySalary = formattedNext;
          const historyRow = await tx.employeeSalaryHistory.create({
            data: {
              employeeId: existing.id,
              previousSalary: prevSalaryStr,
              newSalary: formattedNext,
              effectiveDate:
                params.input.salaryEffectiveDate ?? getTodayIsoDate(),
              reason:
                params.input.salaryChangeReason?.trim() ||
                "Monthly salary updated",
              changedByUserId: params.actorUserId,
            },
          });
          salaryHistoryEntry = toSalaryHistoryRecord(historyRow);
        }
      }

      const nextStatus = params.input.status ?? (existing.status as EmployeeStatus);
      const updated = await tx.employee.update({
        where: { id: existing.id },
        data: {
          fullName:
            params.input.fullName !== undefined
              ? params.input.fullName.trim()
              : undefined,
          phone:
            params.input.phone !== undefined
              ? params.input.phone.trim()
              : undefined,
          address:
            params.input.address !== undefined
              ? params.input.address.trim()
              : undefined,
          joiningDate: params.input.joiningDate,
          designation:
            params.input.designation !== undefined
              ? params.input.designation.trim()
              : undefined,
          monthlySalary: salaryChanged ? nextMonthlySalary : undefined,
          paymentMethod: params.input.paymentMethod,
          status: params.input.status,
          notes:
            params.input.notes !== undefined
              ? params.input.notes.trim()
              : undefined,
        },
      });

      const action = salaryChanged
        ? "EMPLOYEE_SALARY_UPDATED"
        : existing.status !== nextStatus
          ? nextStatus === "Inactive"
            ? "EMPLOYEE_DEACTIVATED"
            : "EMPLOYEE_ACTIVATED"
          : "EMPLOYEE_UPDATED";

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action,
          entityType: "Employee",
          entityId: updated.id,
          details: {
            employeeCode: updated.employeeCode,
            fullName: updated.fullName,
            status: updated.status,
            monthlySalary: updated.monthlySalary.toFixed(2),
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });

      return {
        employee: toEmployeeRecord(updated),
        salaryHistoryEntry,
      };
    });
  }

  return mutateJsonStore((data) => {
    const employee = data.employees.find((e) => e.id === params.employeeId);
    if (!employee) {
      throw new WorkforceNotFoundError("Employee not found.");
    }

    const nowIso = new Date().toISOString();
    const prevSalaryPaise = parseMoneyToPaise(employee.monthlySalary);
    let salaryChanged = false;
    let salaryHistoryEntry: JsonSalaryHistoryRecord | null = null;

    if (params.input.monthlySalary !== undefined) {
      const nextSalaryPaise = parseMoneyToPaise(params.input.monthlySalary);
      const formattedNext = formatPaiseToDecimal(nextSalaryPaise);
      if (nextSalaryPaise !== prevSalaryPaise) {
        salaryChanged = true;
        salaryHistoryEntry = {
          id: randomUUID(),
          employeeId: employee.id,
          previousSalary: employee.monthlySalary,
          newSalary: formattedNext,
          effectiveDate:
            params.input.salaryEffectiveDate ?? getTodayIsoDate(),
          reason:
            params.input.salaryChangeReason?.trim() || "Monthly salary updated",
          changedByUserId: params.actorUserId,
          createdAt: nowIso,
        };
        data.employeeSalaryHistory.push(salaryHistoryEntry);
        employee.monthlySalary = formattedNext;
      }
    }

    const previousStatus = employee.status;
    if (params.input.fullName !== undefined) {
      employee.fullName = params.input.fullName.trim();
    }
    if (params.input.phone !== undefined) {
      employee.phone = params.input.phone.trim();
    }
    if (params.input.address !== undefined) {
      employee.address = params.input.address.trim();
    }
    if (params.input.joiningDate !== undefined) {
      employee.joiningDate = params.input.joiningDate;
    }
    if (params.input.designation !== undefined) {
      employee.designation = params.input.designation.trim();
    }
    if (params.input.paymentMethod !== undefined) {
      employee.paymentMethod = params.input.paymentMethod;
    }
    if (params.input.status !== undefined) {
      employee.status = params.input.status;
    }
    if (params.input.notes !== undefined) {
      employee.notes = params.input.notes.trim();
    }
    employee.updatedAt = nowIso;

    const action = salaryChanged
      ? "EMPLOYEE_SALARY_UPDATED"
      : previousStatus !== employee.status
        ? employee.status === "Inactive"
          ? "EMPLOYEE_DEACTIVATED"
          : "EMPLOYEE_ACTIVATED"
        : "EMPLOYEE_UPDATED";

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action,
      entityType: "Employee",
      entityId: employee.id,
      details: {
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        status: employee.status,
        monthlySalary: employee.monthlySalary,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return { employee, salaryHistoryEntry };
  });
}

export async function listHolidays(filters: HolidayListFilters = {}) {
  if (isPrismaMode()) {
    const db = getDb();
    const rows = await db.holiday.findMany({ orderBy: { date: "asc" } });
    return buildHolidayListResult(rows.map(toHolidayRecord), filters);
  }

  const data = await readJsonStore();
  return buildHolidayListResult(data.holidays, filters);
}

export async function createHolidayRecord(params: {
  input: {
    name: string;
    date: string;
    type: HolidayType;
    description: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonHolidayRecord> {
  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const duplicate = await tx.holiday.findUnique({
          where: { date: params.input.date },
        });
        if (duplicate) {
          throw new WorkforceConflictError(
            `A holiday (${duplicate.name}) is already scheduled on ${formatDisplayDate(params.input.date)}.`
          );
        }

        const holiday = await tx.holiday.create({
          data: {
            name: params.input.name.trim(),
            date: params.input.date,
            type: params.input.type,
            description: params.input.description.trim(),
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "HOLIDAY_CREATED",
            entityType: "Holiday",
            entityId: holiday.id,
            details: {
              name: holiday.name,
              date: holiday.date,
              type: holiday.type,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return toHolidayRecord(holiday);
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError(
          `A holiday is already scheduled on ${formatDisplayDate(params.input.date)}.`
        );
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const duplicate = data.holidays.find((h) => h.date === params.input.date);
    if (duplicate) {
      throw new WorkforceConflictError(
        `A holiday (${duplicate.name}) is already scheduled on ${formatDisplayDate(params.input.date)}.`
      );
    }

    const nowIso = new Date().toISOString();
    const holiday: JsonHolidayRecord = {
      id: randomUUID(),
      name: params.input.name.trim(),
      date: params.input.date,
      type: params.input.type,
      description: params.input.description.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    data.holidays.push(holiday);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "HOLIDAY_CREATED",
      entityType: "Holiday",
      entityId: holiday.id,
      details: {
        name: holiday.name,
        date: holiday.date,
        type: holiday.type,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return holiday;
  });
}

export async function updateHolidayRecord(params: {
  holidayId: string;
  input: {
    name?: string;
    date?: string;
    type?: HolidayType;
    description?: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonHolidayRecord> {
  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const holiday = await tx.holiday.findUnique({
          where: { id: params.holidayId },
        });
        if (!holiday) {
          throw new WorkforceNotFoundError("Holiday not found.");
        }

        if (params.input.date !== undefined && params.input.date !== holiday.date) {
          const collision = await tx.holiday.findFirst({
            where: {
              date: params.input.date,
              id: { not: holiday.id },
            },
          });
          if (collision) {
            throw new WorkforceConflictError(
              `Another holiday (${collision.name}) already exists on ${formatDisplayDate(params.input.date)}.`
            );
          }
        }

        const updated = await tx.holiday.update({
          where: { id: holiday.id },
          data: {
            name:
              params.input.name !== undefined
                ? params.input.name.trim()
                : undefined,
            date: params.input.date,
            type: params.input.type,
            description:
              params.input.description !== undefined
                ? params.input.description.trim()
                : undefined,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "HOLIDAY_UPDATED",
            entityType: "Holiday",
            entityId: updated.id,
            details: {
              name: updated.name,
              date: updated.date,
              type: updated.type,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return toHolidayRecord(updated);
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError(
          `Another holiday already exists on ${formatDisplayDate(params.input.date)}.`
        );
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const holiday = data.holidays.find((h) => h.id === params.holidayId);
    if (!holiday) {
      throw new WorkforceNotFoundError("Holiday not found.");
    }

    if (params.input.date !== undefined && params.input.date !== holiday.date) {
      const collision = data.holidays.find(
        (h) => h.date === params.input.date && h.id !== holiday.id
      );
      if (collision) {
        throw new WorkforceConflictError(
          `Another holiday (${collision.name}) already exists on ${formatDisplayDate(params.input.date)}.`
        );
      }
      holiday.date = params.input.date;
    }

    if (params.input.name !== undefined) {
      holiday.name = params.input.name.trim();
    }
    if (params.input.type !== undefined) {
      holiday.type = params.input.type;
    }
    if (params.input.description !== undefined) {
      holiday.description = params.input.description.trim();
    }
    const nowIso = new Date().toISOString();
    holiday.updatedAt = nowIso;

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "HOLIDAY_UPDATED",
      entityType: "Holiday",
      entityId: holiday.id,
      details: {
        name: holiday.name,
        date: holiday.date,
        type: holiday.type,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return holiday;
  });
}

export async function deleteHolidayRecord(params: {
  holidayId: string;
  actorUserId: string;
  ipAddress: string | null;
}): Promise<void> {
  if (isPrismaMode()) {
    const db = getDb();
    await db.$transaction(async (tx) => {
      const existing = await tx.holiday.findUnique({
        where: { id: params.holidayId },
      });
      if (!existing) {
        throw new WorkforceNotFoundError("Holiday not found.");
      }

      await tx.holiday.delete({ where: { id: existing.id } });
      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action: "HOLIDAY_DELETED",
          entityType: "Holiday",
          entityId: existing.id,
          details: {
            name: existing.name,
            date: existing.date,
            type: existing.type,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });
    });
    return;
  }

  return mutateJsonStore((data) => {
    const index = data.holidays.findIndex((h) => h.id === params.holidayId);
    if (index === -1) {
      throw new WorkforceNotFoundError("Holiday not found.");
    }

    const [removed] = data.holidays.splice(index, 1);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "HOLIDAY_DELETED",
      entityType: "Holiday",
      entityId: removed.id,
      details: {
        name: removed.name,
        date: removed.date,
        type: removed.type,
      },
      ipAddress: params.ipAddress,
      createdAt: new Date().toISOString(),
    });
  });
}

function assertValidStatusForDate(date: string, status: AttendanceStatus) {
  if (isSunday(date) && status !== "Sunday / Weekly Off") {
    throw new WorkforceRuleError(
      `${formatDisplayDate(date)} is a Sunday (weekly off). Sundays cannot be marked as "${status}".`
    );
  }
}

export async function recordSingleAttendance(params: {
  input: {
    employeeId: string;
    date: string;
    status: AttendanceStatus;
    notes: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonAttendanceRecord> {
  assertValidStatusForDate(params.input.date, params.input.status);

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
        if (employee.status !== "Active") {
          throw new WorkforceRuleError(
            `${employee.fullName} (${employee.employeeCode}) is Inactive and cannot receive new attendance records.`
          );
        }

        const duplicate = await tx.attendance.findUnique({
          where: {
            employeeId_date: {
              employeeId: employee.id,
              date: params.input.date,
            },
          },
        });
        if (duplicate) {
          throw new WorkforceConflictError(
            `Attendance is already recorded for ${employee.fullName} on ${formatDisplayDate(params.input.date)}. Edit the existing entry instead.`
          );
        }

        const created = await tx.attendance.create({
          data: {
            employeeId: employee.id,
            date: params.input.date,
            status: params.input.status,
            notes: params.input.notes.trim(),
            recordedByUserId: params.actorUserId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "ATTENDANCE_RECORDED",
            entityType: "Attendance",
            entityId: created.id,
            details: {
              employeeCode: employee.employeeCode,
              date: created.date,
              status: created.status,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return toAttendanceRecord(created);
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError(
          `Attendance is already recorded on ${formatDisplayDate(params.input.date)}. Edit the existing entry instead.`
        );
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

    if (employee.status !== "Active") {
      throw new WorkforceRuleError(
        `${employee.fullName} (${employee.employeeCode}) is Inactive and cannot receive new attendance records.`
      );
    }

    const duplicate = data.attendance.find(
      (a) =>
        a.employeeId === params.input.employeeId &&
        a.date === params.input.date
    );
    if (duplicate) {
      throw new WorkforceConflictError(
        `Attendance is already recorded for ${employee.fullName} on ${formatDisplayDate(params.input.date)}. Edit the existing entry instead.`
      );
    }

    const nowIso = new Date().toISOString();
    const record: JsonAttendanceRecord = {
      id: randomUUID(),
      employeeId: employee.id,
      date: params.input.date,
      status: params.input.status,
      notes: params.input.notes.trim(),
      recordedByUserId: params.actorUserId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    data.attendance.push(record);
    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "ATTENDANCE_RECORDED",
      entityType: "Attendance",
      entityId: record.id,
      details: {
        employeeCode: employee.employeeCode,
        date: record.date,
        status: record.status,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return record;
  });
}

export async function bulkRecordAttendance(params: {
  input: {
    employeeIds: string[];
    date: string;
    status: AttendanceStatus;
    notes: string;
    overwriteExisting: boolean;
  };
  actorUserId: string;
  ipAddress: string | null;
}) {
  assertValidStatusForDate(params.input.date, params.input.status);
  const uniqueIds = Array.from(new Set(params.input.employeeIds));

  if (isPrismaMode()) {
    const db = getDb();
    try {
      return await db.$transaction(async (tx) => {
        const fetchedEmployees = await tx.employee.findMany({
          where: { id: { in: uniqueIds } },
        });
        const employeesById = new Map(fetchedEmployees.map((e) => [e.id, e]));
        const selectedEmployees = uniqueIds.map((id) => {
          const emp = employeesById.get(id);
          if (!emp) {
            throw new WorkforceNotFoundError(
              "One or more selected employees do not exist."
            );
          }
          if (emp.status !== "Active") {
            throw new WorkforceRuleError(
              `Cannot mark attendance for inactive employee ${emp.fullName} (${emp.employeeCode}).`
            );
          }
          return emp;
        });

        const existingRecords = await tx.attendance.findMany({
          where: {
            date: params.input.date,
            employeeId: { in: uniqueIds },
          },
        });
        const existingByEmpId = new Map(
          existingRecords.map((r) => [r.employeeId, r])
        );

        if (!params.input.overwriteExisting && existingRecords.length > 0) {
          throw new WorkforceConflictError(
            `${existingRecords.length} selected employee(s) already have attendance on ${formatDisplayDate(params.input.date)}. Enable "Update existing records" or edit individually.`
          );
        }

        let createdCount = 0;
        let updatedCount = 0;
        const affectedRecords: JsonAttendanceRecord[] = [];
        const trimmedNotes = params.input.notes.trim();

        for (const emp of selectedEmployees) {
          const existing = existingByEmpId.get(emp.id);
          if (existing) {
            const updated = await tx.attendance.update({
              where: { id: existing.id },
              data: {
                status: params.input.status,
                notes: trimmedNotes,
                recordedByUserId: params.actorUserId,
              },
            });
            updatedCount += 1;
            affectedRecords.push(toAttendanceRecord(updated));
          } else {
            const created = await tx.attendance.create({
              data: {
                employeeId: emp.id,
                date: params.input.date,
                status: params.input.status,
                notes: trimmedNotes,
                recordedByUserId: params.actorUserId,
              },
            });
            createdCount += 1;
            affectedRecords.push(toAttendanceRecord(created));
          }
        }

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            action: "ATTENDANCE_BULK_RECORDED",
            entityType: "Attendance",
            entityId: null,
            details: {
              date: params.input.date,
              status: params.input.status,
              createdCount,
              updatedCount,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress,
          },
        });

        return {
          createdCount,
          updatedCount,
          records: affectedRecords,
        };
      });
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new WorkforceConflictError(
          `Attendance already exists for one or more employees on ${formatDisplayDate(params.input.date)}.`
        );
      }
      throw error;
    }
  }

  return mutateJsonStore((data) => {
    const employeesById = new Map(data.employees.map((e) => [e.id, e]));
    const selectedEmployees: JsonEmployeeRecord[] = [];

    for (const id of uniqueIds) {
      const emp = employeesById.get(id);
      if (!emp) {
        throw new WorkforceNotFoundError(
          "One or more selected employees do not exist."
        );
      }
      if (emp.status !== "Active") {
        throw new WorkforceRuleError(
          `Cannot mark attendance for inactive employee ${emp.fullName} (${emp.employeeCode}).`
        );
      }
      selectedEmployees.push(emp);
    }

    const existingOnDate = new Map<string, JsonAttendanceRecord>();
    for (const record of data.attendance) {
      if (record.date === params.input.date) {
        existingOnDate.set(record.employeeId, record);
      }
    }

    if (!params.input.overwriteExisting) {
      const conflicts = selectedEmployees.filter((emp) =>
        existingOnDate.has(emp.id)
      );
      if (conflicts.length > 0) {
        throw new WorkforceConflictError(
          `${conflicts.length} selected employee(s) already have attendance on ${formatDisplayDate(params.input.date)}. Enable "Update existing records" or edit individually.`
        );
      }
    }

    const nowIso = new Date().toISOString();
    let createdCount = 0;
    let updatedCount = 0;
    const affectedRecords: JsonAttendanceRecord[] = [];

    for (const emp of selectedEmployees) {
      const existing = existingOnDate.get(emp.id);
      if (existing) {
        existing.status = params.input.status;
        existing.notes = params.input.notes.trim();
        existing.recordedByUserId = params.actorUserId;
        existing.updatedAt = nowIso;
        updatedCount += 1;
        affectedRecords.push(existing);
      } else {
        const created: JsonAttendanceRecord = {
          id: randomUUID(),
          employeeId: emp.id,
          date: params.input.date,
          status: params.input.status,
          notes: params.input.notes.trim(),
          recordedByUserId: params.actorUserId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        data.attendance.push(created);
        createdCount += 1;
        affectedRecords.push(created);
      }
    }

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "ATTENDANCE_BULK_RECORDED",
      entityType: "Attendance",
      entityId: null,
      details: {
        date: params.input.date,
        status: params.input.status,
        createdCount,
        updatedCount,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return {
      createdCount,
      updatedCount,
      records: affectedRecords,
    };
  });
}

export async function updateAttendanceRecord(params: {
  attendanceId: string;
  input: {
    status: AttendanceStatus;
    notes: string;
  };
  actorUserId: string;
  ipAddress: string | null;
}): Promise<JsonAttendanceRecord> {
  if (isPrismaMode()) {
    const db = getDb();
    return db.$transaction(async (tx) => {
      const existing = await tx.attendance.findUnique({
        where: { id: params.attendanceId },
      });
      if (!existing) {
        throw new WorkforceNotFoundError("Attendance record not found.");
      }

      assertValidStatusForDate(existing.date, params.input.status);

      const updated = await tx.attendance.update({
        where: { id: existing.id },
        data: {
          status: params.input.status,
          notes: params.input.notes.trim(),
          recordedByUserId: params.actorUserId,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action: "ATTENDANCE_UPDATED",
          entityType: "Attendance",
          entityId: updated.id,
          details: {
            employeeId: updated.employeeId,
            date: updated.date,
            status: updated.status,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });

      return toAttendanceRecord(updated);
    });
  }

  return mutateJsonStore((data) => {
    const record = data.attendance.find((a) => a.id === params.attendanceId);
    if (!record) {
      throw new WorkforceNotFoundError("Attendance record not found.");
    }

    assertValidStatusForDate(record.date, params.input.status);

    const nowIso = new Date().toISOString();
    record.status = params.input.status;
    record.notes = params.input.notes.trim();
    record.recordedByUserId = params.actorUserId;
    record.updatedAt = nowIso;

    data.auditLogs.push({
      id: randomUUID(),
      userId: params.actorUserId,
      action: "ATTENDANCE_UPDATED",
      entityType: "Attendance",
      entityId: record.id,
      details: {
        employeeId: record.employeeId,
        date: record.date,
        status: record.status,
      },
      ipAddress: params.ipAddress,
      createdAt: nowIso,
    });

    return record;
  });
}

export async function getDailyAttendanceView(params: {
  date: string;
  search?: string;
  statusFilter?: "All" | EmployeeStatus;
}) {
  if (isPrismaMode()) {
    const db = getDb();
    const [holidayRow, employeeRows, attendanceRows] = await Promise.all([
      db.holiday.findUnique({ where: { date: params.date } }),
      db.employee.findMany({ orderBy: { employeeCode: "asc" } }),
      db.attendance.findMany({ where: { date: params.date } }),
    ]);

    return buildDailyAttendanceViewResult({
      date: params.date,
      holidayOnDate: holidayRow ? toHolidayRecord(holidayRow) : null,
      allEmployees: employeeRows.map(toEmployeeRecord),
      recordsOnDate: attendanceRows.map(toAttendanceRecord),
      search: params.search,
      statusFilter: params.statusFilter,
    });
  }

  const data = await readJsonStore();
  return buildDailyAttendanceViewResult({
    date: params.date,
    holidayOnDate: data.holidays.find((h) => h.date === params.date) ?? null,
    allEmployees: data.employees,
    recordsOnDate: data.attendance.filter((a) => a.date === params.date),
    search: params.search,
    statusFilter: params.statusFilter,
  });
}

export async function getMonthlyAttendanceView(params: {
  year: number;
  month: number;
  search?: string;
  statusFilter?: "All" | EmployeeStatus;
}) {
  const monthPrefix = getMonthPrefix(params.year, params.month);

  if (isPrismaMode()) {
    const db = getDb();
    const monthEnd = formatIsoDateParts(
      params.year,
      params.month,
      getDaysInMonth(params.year, params.month)
    );
    const [employeeRows, holidayRows, attendanceRows, salaryHistoryRows] =
      await Promise.all([
        db.employee.findMany({ orderBy: { employeeCode: "asc" } }),
        db.holiday.findMany({
          where: { date: { startsWith: monthPrefix } },
          orderBy: { date: "asc" },
        }),
        db.attendance.findMany({
          where: { date: { startsWith: monthPrefix } },
        }),
        db.employeeSalaryHistory.findMany({
          where: { effectiveDate: { lte: monthEnd } },
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }],
        }),
      ]);

    return buildMonthlyAttendanceViewResult({
      year: params.year,
      month: params.month,
      allEmployees: employeeRows.map(toEmployeeRecord),
      holidaysInMonth: holidayRows.map(toHolidayRecord),
      attendanceInMonth: attendanceRows.map(toAttendanceRecord),
      allSalaryHistory: salaryHistoryRows.map(toSalaryHistoryRecord),
      search: params.search,
      statusFilter: params.statusFilter,
    });
  }

  const data = await readJsonStore();
  return buildMonthlyAttendanceViewResult({
    year: params.year,
    month: params.month,
    allEmployees: data.employees,
    holidaysInMonth: data.holidays,
    attendanceInMonth: data.attendance.filter((a) =>
      a.date.startsWith(monthPrefix)
    ),
    allSalaryHistory: data.employeeSalaryHistory,
    search: params.search,
    statusFilter: params.statusFilter,
  });
}
