import { randomUUID } from "node:crypto";
import {
  mutateJsonStore,
  readJsonStore,
  type AttendanceStatus,
  type EmployeePaymentMethod,
  type EmployeeStatus,
  type HolidayType,
  type JsonAttendanceRecord,
  type JsonEmployeeRecord,
  type JsonHolidayRecord,
  type JsonSalaryHistoryRecord,
} from "../stores/json-store";
import {
  calculateMonthWorkingDays,
  formatPaiseToDecimal,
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

function generateNextEmployeeCode(
  employees: readonly Pick<JsonEmployeeRecord, "employeeCode">[]
): string {
  let maxNumber = 0;
  const used = new Set<string>();
  for (const emp of employees) {
    const normalized = emp.employeeCode.trim().toUpperCase();
    used.add(normalized);
    const match = /^EMP-(\d+)$/.exec(normalized);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }

  let candidateNumber = maxNumber + 1;
  let candidateCode = `EMP-${String(candidateNumber).padStart(4, "0")}`;
  while (used.has(candidateCode)) {
    candidateNumber += 1;
    candidateCode = `EMP-${String(candidateNumber).padStart(4, "0")}`;
  }
  return candidateCode;
}

export async function listEmployees(filters: EmployeeListFilters = {}) {
  const data = await readJsonStore();
  const totalCount = data.employees.length;
  const activeCount = data.employees.filter((e) => e.status === "Active").length;
  const inactiveCount = totalCount - activeCount;

  const query = filters.search?.trim().toLowerCase() || "";
  const statusFilter = filters.status ?? "All";

  const employees = [...data.employees]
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

  return mutateJsonStore((data) => {
    const employeeCode = generateNextEmployeeCode(data.employees);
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
  const data = await readJsonStore();
  const employee = data.employees.find((e) => e.id === params.employeeId);
  if (!employee) {
    throw new WorkforceNotFoundError("Employee not found.");
  }

  const now = new Date();
  const year = params.year ?? now.getFullYear();
  const month = params.month ?? now.getMonth() + 1;

  const salaryHistory = data.employeeSalaryHistory
    .filter((entry) => entry.employeeId === employee.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const attendanceHistory = data.attendance
    .filter((entry) => entry.employeeId === employee.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const workingDaysSummary = calculateMonthWorkingDays(
    year,
    month,
    data.holidays
  );
  const attendanceSummary = summarizeEmployeeMonthAttendance(
    attendanceHistory,
    year,
    month
  );
  const salaryCalc = calculateEmployeeMonthlySalary({
    employee,
    salaryHistory,
    attendance: attendanceHistory,
    holidays: data.holidays,
    year,
    month,
  });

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

  let totalEarnedInPayrollsPaise = 0n;
  let totalSalaryPaidPaise = 0n;
  let remainingSalaryPayablePaise = 0n;
  for (const p of payrollHistory) {
    totalEarnedInPayrollsPaise += parseMoneyToPaise(p.earnedSalary);
    totalSalaryPaidPaise += parseMoneyToPaise(p.paidAmount);
    remainingSalaryPayablePaise += parseMoneyToPaise(p.remainingAmount);
  }

  return {
    employee,
    salaryHistory,
    attendanceHistory,
    payrollHistory,
    advancesHistory,
    salaryPayments,
    financialSummary: {
      totalEarnedInPayrolls: formatPaiseToDecimal(totalEarnedInPayrollsPaise),
      totalAdvancesReceived: formatPaiseToDecimal(
        advMetrics.totalEffectiveAdvancesPaise
      ),
      totalAdvancesDeducted: formatPaiseToDecimal(
        advMetrics.totalDeductedInPayrollsPaise
      ),
      outstandingAdvanceBalance: formatPaiseToDecimal(
        advMetrics.outstandingBalancePaise
      ),
      totalSalaryPaid: formatPaiseToDecimal(totalSalaryPaidPaise),
      remainingSalaryPayable: formatPaiseToDecimal(remainingSalaryPayablePaise),
    },
    monthOverview: {
      year,
      month,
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
  const data = await readJsonStore();
  const now = new Date();
  const year = filters.year ?? now.getFullYear();
  const month = filters.month;
  const typeFilter = filters.type ?? "All";

  const filtered = [...data.holidays]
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
  const upcomingHolidays = [...data.holidays]
    .filter((h) => h.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 8);

  const summaryMonth = month ?? now.getMonth() + 1;
  const workingDaysSummary = calculateMonthWorkingDays(
    year,
    summaryMonth,
    data.holidays
  );

  return {
    holidays: filtered,
    allMonthHolidays: data.holidays
      .filter((h) => h.date.startsWith(getMonthPrefix(year, summaryMonth)))
      .sort((a, b) => a.date.localeCompare(b.date)),
    upcomingHolidays,
    workingDaysSummary,
  };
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
  return mutateJsonStore((data) => {
    const duplicate = data.holidays.find((h) => h.date === params.input.date);
    if (duplicate) {
      throw new WorkforceConflictError(
        `A holiday (${duplicate.name}) is already scheduled on ${params.input.date}.`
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
          `Another holiday (${collision.name}) already exists on ${params.input.date}.`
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
      `${date} is a Sunday (weekly off). Sundays cannot be marked as "${status}".`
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
        `Attendance is already recorded for ${employee.fullName} on ${params.input.date}. Edit the existing entry instead.`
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

  return mutateJsonStore((data) => {
    const employeesById = new Map(data.employees.map((e) => [e.id, e]));
    const selectedEmployees: JsonEmployeeRecord[] = [];

    for (const id of uniqueIds) {
      const emp = employeesById.get(id);
      if (!emp) {
        throw new WorkforceNotFoundError("One or more selected employees do not exist.");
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
          `${conflicts.length} selected employee(s) already have attendance on ${params.input.date}. Enable "Update existing records" or edit individually.`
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
  const data = await readJsonStore();
  const query = params.search?.trim().toLowerCase() || "";
  const statusFilter = params.statusFilter ?? "Active";

  const holidayOnDate =
    data.holidays.find((h) => h.date === params.date) ?? null;
  const sundayFlag = isSunday(params.date);

  const recordsByEmployeeId = new Map<string, JsonAttendanceRecord>();
  for (const record of data.attendance) {
    if (record.date === params.date) {
      recordsByEmployeeId.set(record.employeeId, record);
    }
  }

  const allEmployees = [...data.employees].sort((a, b) =>
    a.employeeCode.localeCompare(b.employeeCode)
  );

  const summary = {
    totalActiveEmployees: allEmployees.filter((e) => e.status === "Active")
      .length,
    present: 0,
    absent: 0,
    halfDay: 0,
    paidLeave: 0,
    unpaidLeave: 0,
    sundayOff: 0,
    governmentHoliday: 0,
    unmarkedActive: 0,
  };

  for (const emp of allEmployees) {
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
      case "Half Day":
        summary.halfDay += 1;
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

  const rows = allEmployees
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
    holiday: holidayOnDate,
    summary,
    rows,
  };
}

export async function getMonthlyAttendanceView(params: {
  year: number;
  month: number;
  search?: string;
  statusFilter?: "All" | EmployeeStatus;
}) {
  const data = await readJsonStore();
  const query = params.search?.trim().toLowerCase() || "";
  const statusFilter = params.statusFilter ?? "All";

  const workingDaysSummary = calculateMonthWorkingDays(
    params.year,
    params.month,
    data.holidays
  );
  const monthPrefix = getMonthPrefix(params.year, params.month);
  const holidaysByDate = new Map(data.holidays.map((h) => [h.date, h]));

  const days = listMonthDates(params.year, params.month).map((dateStr) => ({
    date: dateStr,
    day: Number.parseInt(dateStr.slice(8, 10), 10),
    isSunday: isSunday(dateStr),
    holiday: holidaysByDate.get(dateStr) ?? null,
  }));

  const attendanceByEmployee = new Map<string, JsonAttendanceRecord[]>();
  for (const record of data.attendance) {
    if (!record.date.startsWith(monthPrefix)) continue;
    const list = attendanceByEmployee.get(record.employeeId) ?? [];
    list.push(record);
    attendanceByEmployee.set(record.employeeId, list);
  }

  const salaryHistoryByEmployee = new Map<string, JsonSalaryHistoryRecord[]>();
  for (const item of data.employeeSalaryHistory) {
    const list = salaryHistoryByEmployee.get(item.employeeId) ?? [];
    list.push(item);
    salaryHistoryByEmployee.set(item.employeeId, list);
  }

  const employees = [...data.employees]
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
        holidays: data.holidays,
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
