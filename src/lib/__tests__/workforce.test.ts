import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { hashPassword } from "../crypto";
import { registerUserAccount } from "../services/auth-service";
import {
  bulkRecordAttendance,
  createEmployeeRecord,
  createHolidayRecord,
  deleteHolidayRecord,
  getDailyAttendanceView,
  getEmployeeDetails,
  getMonthlyAttendanceView,
  listEmployees,
  listHolidays,
  recordSingleAttendance,
  updateAttendanceRecord,
  updateEmployeeRecord,
  updateHolidayRecord,
} from "../services/workforce-service";
import { readJsonStoreFile } from "../stores/json-store";
import {
  createEmployeeSchema,
  createHolidaySchema,
} from "../validators/workforce";
import {
  calculateEmployeeMonthlySalaryPreview,
  calculateMonthWorkingDays,
  countSundaysInMonth,
  formatDisplayDate,
  formatDisplayMonthYear,
  getDaysInMonth,
  isLeapYear,
  isSunday,
  isValidIsoDate,
  parseMoneyToPaise,
  summarizeEmployeeMonthAttendance,
} from "../workforce/calculations";
import {
  WorkforceConflictError,
  WorkforceRuleError,
} from "../workforce/workforce-errors";

test("calendar utilities handle leap years, month lengths, and Sunday detection accurately", () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2026), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);

  assert.equal(getDaysInMonth(2024, 2), 29);
  assert.equal(getDaysInMonth(2026, 2), 28);
  assert.equal(getDaysInMonth(2026, 1), 31);
  assert.equal(getDaysInMonth(2026, 4), 30);

  assert.equal(isValidIsoDate("2024-02-29"), true);
  assert.equal(isValidIsoDate("2026-02-29"), false);
  assert.equal(isValidIsoDate("2026-04-31"), false);

  // December 2026 has 4 Sundays (6, 13, 20, 27)
  assert.equal(isSunday("2026-12-06"), true);
  assert.equal(isSunday("2026-12-07"), false);
  assert.equal(countSundaysInMonth(2026, 12), 4);
  // March 2026 has 5 Sundays (1, 8, 15, 22, 29)
  assert.equal(countSundaysInMonth(2026, 3), 5);

  // Display date format D-M-YYYY across application
  assert.equal(formatDisplayDate("2027-01-01"), "1-1-2027");
  assert.equal(formatDisplayDate("2027-01-02"), "2-1-2027");
  assert.equal(formatDisplayDate("2026-12-29"), "29-12-2026");
  assert.equal(formatDisplayMonthYear("2027-01"), "1-2027");
  assert.equal(formatDisplayMonthYear("2026-12-29"), "12-2026");
});

test("working days and decimal-safe salary preview match ERP formulas without Sunday double deduction", () => {
  // March 2026 has 31 days and 5 Sundays (1, 8, 15, 22, 29).
  // Use July 2026: 31 days and 4 Sundays (5, 12, 19, 26).
  const holidays = [
    { date: "2026-07-05" }, // Sunday - must NOT be deducted twice
    { date: "2026-07-15" }, // Wednesday - non-Sunday holiday
    { date: "2026-07-24" }, // Friday - non-Sunday holiday
  ];

  const workingSummary = calculateMonthWorkingDays(2026, 7, holidays);
  assert.equal(workingSummary.totalCalendarDays, 31);
  assert.equal(workingSummary.sundays, 4);
  assert.equal(workingSummary.sundayHolidays, 1);
  assert.equal(workingSummary.nonSundayHolidays, 2);
  assert.equal(workingSummary.workingDays, 25);

  // Build 23 Present + 1 Paid Leave + 1 Unpaid Leave + 1 Absent
  const records = [
    ...Array.from({ length: 23 }, (_, i) => ({
      date: `2026-07-${String(i + 1).padStart(2, "0")}`,
      status: "Present" as const,
    })),
    { date: "2026-07-25", status: "Paid Leave" as const },
    { date: "2026-07-27", status: "Unpaid Leave" as const },
    { date: "2026-07-28", status: "Absent" as const },
    { date: "2026-07-15", status: "Government Holiday" as const },
  ];

  const attendanceSummary = summarizeEmployeeMonthAttendance(records, 2026, 7);
  assert.equal(attendanceSummary.presentDays, 23);
  assert.equal(attendanceSummary.halfDays, 0);
  assert.equal(attendanceSummary.paidLeaveDays, 1);
  assert.equal(attendanceSummary.unpaidLeaveDays, 1);
  assert.equal(attendanceSummary.absentDays, 1);
  assert.equal(attendanceSummary.payableDays, 24);

  const preview = calculateEmployeeMonthlySalaryPreview({
    monthlySalary: "15000.00",
    workingDays: workingSummary.workingDays,
    payableHalfDayUnits: attendanceSummary.payableHalfDayUnits,
  });

  assert.equal(preview.dailySalary, "600.00");
  assert.equal(preview.payableDays, 24);
  assert.equal(preview.earnedSalary, "14400.00");

  // Verify decimal-safe rounding on repeating division (10000 / 26)
  const fractionalPreview = calculateEmployeeMonthlySalaryPreview({
    monthlySalary: "10000.00",
    workingDays: 26,
    payableHalfDayUnits: 25 * 2, // 25 days
  });
  assert.equal(fractionalPreview.dailySalary, "384.62");
  assert.equal(fractionalPreview.earnedSalary, "9615.38");
  assert.equal(parseMoneyToPaise("15000.5"), 1500050n);
});

test("workforce Zod validators reject invalid dates, negative salaries, and malformed phones", () => {
  assert.equal(
    createEmployeeSchema.safeParse({
      fullName: "Ramesh Tailor",
      phone: "9876543210",
      address: "Workshop Lane 4",
      joiningDate: "2026-02-29", // invalid non-leap date
      designation: "Tailor",
      monthlySalary: "15000",
      paymentMethod: "Cash",
      status: "Active",
    }).success,
    false
  );

  assert.equal(
    createEmployeeSchema.safeParse({
      fullName: "Ramesh Tailor",
      phone: "9876543210",
      address: "Workshop Lane 4",
      joiningDate: "2026-07-01",
      designation: "Tailor",
      monthlySalary: "-1500",
      paymentMethod: "UPI",
      status: "Active",
    }).success,
    false
  );

  assert.equal(
    createEmployeeSchema.safeParse({
      fullName: "Ramesh Tailor",
      phone: "9876543210",
      address: "Workshop Lane 4",
      joiningDate: "2026-07-01",
      designation: "Tailor",
      monthlySalary: "0",
      paymentMethod: "UPI",
      status: "Active",
    }).success,
    false
  );

  assert.equal(
    createHolidaySchema.safeParse({
      name: "Independence Day",
      date: "2026-08-15",
      type: "Government Holiday",
      description: "National holiday",
    }).success,
    true
  );
});

test("Phase 2 services persist employees, salary history, holidays, and attendance in data.json while preserving Phase 1 auth data", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "erp-phase2-"));
  const testDataPath = path.join(tempDir, "data.json");

  const prevStorage = process.env.DATA_STORAGE;
  const prevPath = process.env.DATA_JSON_PATH;
  const prevSecret = process.env.AUTH_SECRET;

  process.env.DATA_STORAGE = "json";
  process.env.DATA_JSON_PATH = testDataPath;
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

  try {
    // 1. Seed a Phase 1 user to verify Phase 1 + Phase 2 share data.json cleanly
    const authUser = await registerUserAccount({
      name: "excellentcarseatcover",
      email: "excellent@gmail.com",
      password: "Password123",
      metadata: { ipAddress: "127.0.0.1", userAgent: "test" },
      createSessionAfterRegister: false,
    });

    // 2. Employee creation with auto-generated unique IDs + initial salary history
    const emp1 = await createEmployeeRecord({
      input: {
        fullName: "Imran Shaikh",
        phone: "9876500001",
        address: "Unit 2, Seat Cover Workshop",
        joiningDate: "2026-06-01",
        designation: "Master Cutter",
        monthlySalary: "15000",
        paymentMethod: "Bank Transfer",
        status: "Active",
        notes: "Primary leather cutter",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    const emp2 = await createEmployeeRecord({
      input: {
        fullName: "Suresh Verma",
        phone: "9876500002",
        address: "Unit 1, Stitching Floor",
        joiningDate: "2026-06-05",
        designation: "Stitching Operator",
        monthlySalary: "12000",
        paymentMethod: "Cash",
        status: "Active",
        notes: "",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    assert.equal(emp1.employee.employeeCode, "EMP-0001");
    assert.equal(emp2.employee.employeeCode, "EMP-0002");
    assert.equal(emp1.salaryHistory.newSalary, "15000.00");

    // 3. Employee editing & salary history tracking
    await updateEmployeeRecord({
      employeeId: emp1.employee.id,
      input: {
        monthlySalary: "16500",
        salaryChangeReason: "Mid-year increment",
        salaryEffectiveDate: "2026-07-01",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    const emp1Details = await getEmployeeDetails({
      employeeId: emp1.employee.id,
      year: 2026,
      month: 7,
    });
    assert.equal(emp1Details.employee.monthlySalary, "16500.00");
    assert.equal(emp1Details.salaryHistory.length, 2);
    assert.equal(emp1Details.salaryHistory[0].previousSalary, "15000.00");
    assert.equal(emp1Details.salaryHistory[0].newSalary, "16500.00");

    // 4. Holiday creation, duplicate prevention, edit, and deletion
    const h1 = await createHolidayRecord({
      input: {
        name: "Workshop Foundation Day",
        date: "2026-07-15",
        type: "Company Holiday",
        description: "Annual closed day",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });
    const h2 = await createHolidayRecord({
      input: {
        name: "Sunday Festival",
        date: "2026-07-05", // Sunday
        type: "Festival Holiday",
        description: "Falls on Sunday",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    await assert.rejects(
      () =>
        createHolidayRecord({
          input: {
            name: "Duplicate Date Holiday",
            date: "2026-07-15",
            type: "Government Holiday",
            description: "",
          },
          actorUserId: authUser.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceConflictError
    );

    const h3 = await createHolidayRecord({
      input: {
        name: "Temp Holiday",
        date: "2026-07-22",
        type: "Government Holiday",
        description: "",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });
    await updateHolidayRecord({
      holidayId: h3.id,
      input: { name: "Updated Regional Holiday" },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });
    await deleteHolidayRecord({
      holidayId: h3.id,
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    const holidayView = await listHolidays({ year: 2026, month: 7 });
    assert.equal(holidayView.holidays.length, 2);
    assert.equal(holidayView.workingDaysSummary.sundays, 4);
    assert.equal(holidayView.workingDaysSummary.sundayHolidays, 1);
    assert.equal(holidayView.workingDaysSummary.nonSundayHolidays, 1);
    assert.equal(holidayView.workingDaysSummary.workingDays, 26); // 31 - 4 - 1

    // 5. Attendance recording, duplicate prevention, Sunday guard, bulk mark & edit
    // On holiday 2026-07-15, employees are NOT automatically marked Present
    const dailyHolidayView = await getDailyAttendanceView({
      date: "2026-07-15",
    });
    assert.equal(dailyHolidayView.holiday?.id, h1.id);
    assert.equal(dailyHolidayView.summary.present, 0);
    assert.equal(dailyHolidayView.summary.unmarkedActive, 2);

    // Working-day mark on Sunday is rejected
    await assert.rejects(
      () =>
        recordSingleAttendance({
          input: {
            employeeId: emp1.employee.id,
            date: "2026-07-05",
            status: "Present",
            notes: "",
          },
          actorUserId: authUser.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    const att1 = await recordSingleAttendance({
      input: {
        employeeId: emp1.employee.id,
        date: "2026-07-01",
        status: "Present",
        notes: "On time",
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    // Duplicate attendance prevented
    await assert.rejects(
      () =>
        recordSingleAttendance({
          input: {
            employeeId: emp1.employee.id,
            date: "2026-07-01",
            status: "Paid Leave",
            notes: "",
          },
          actorUserId: authUser.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceConflictError
    );

    // Edit existing attendance record
    await updateAttendanceRecord({
      attendanceId: att1.id,
      input: { status: "Paid Leave", notes: "Approved leave" },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    // Bulk mark both active employees on 2026-07-02
    const bulkResult = await bulkRecordAttendance({
      input: {
        employeeIds: [emp1.employee.id, emp2.employee.id],
        date: "2026-07-02",
        status: "Present",
        notes: "Full shift",
        overwriteExisting: false,
      },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(bulkResult.createdCount, 2);

    // Duplicate bulk mark without overwrite rejected
    await assert.rejects(
      () =>
        bulkRecordAttendance({
          input: {
            employeeIds: [emp1.employee.id],
            date: "2026-07-02",
            status: "Absent",
            notes: "",
            overwriteExisting: false,
          },
          actorUserId: authUser.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceConflictError
    );

    // 6. Deactivate emp2: historical attendance preserved, new attendance blocked
    await updateEmployeeRecord({
      employeeId: emp2.employee.id,
      input: { status: "Inactive" },
      actorUserId: authUser.user.id,
      ipAddress: "127.0.0.1",
    });

    await assert.rejects(
      () =>
        recordSingleAttendance({
          input: {
            employeeId: emp2.employee.id,
            date: "2026-07-03",
            status: "Present",
            notes: "",
          },
          actorUserId: authUser.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    const emp2Details = await getEmployeeDetails({
      employeeId: emp2.employee.id,
      year: 2026,
      month: 7,
    });
    assert.equal(emp2Details.attendanceHistory.length, 1);

    // 7. Verify raw data.json on disk retains both Phase 1 & Phase 2 records across fresh reads
    const persisted = await readJsonStoreFile(testDataPath);
    assert.equal(persisted.users.length, 1);
    assert.equal(persisted.users[0].email, "excellent@gmail.com");
    assert.ok(persisted.users[0].passwordHash.startsWith("scrypt$"));
    assert.equal(persisted.employees.length, 2);
    assert.equal(persisted.employeeSalaryHistory.length, 3);
    assert.equal(persisted.holidays.length, 2);
    assert.equal(persisted.attendance.length, 3);

    // Verify search & status filters + monthly calculation view
    const activeSearch = await listEmployees({
      search: "EMP-0001",
      status: "Active",
    });
    assert.equal(activeSearch.totalCount, 2);
    assert.equal(activeSearch.activeCount, 1);
    assert.equal(activeSearch.inactiveCount, 1);
    assert.equal(activeSearch.employees.length, 1);

    const monthlyView = await getMonthlyAttendanceView({
      year: 2026,
      month: 7,
    });
    const emp1Monthly = monthlyView.employees.find(
      (e) => e.employee.id === emp1.employee.id
    );
    assert.ok(emp1Monthly);
    // 2026-07-01 (Paid Leave) + 2026-07-02 (Present) = 2 payable days
    assert.equal(emp1Monthly.summary.payableDays, 2);
    assert.ok(
      await hashPassword("check") // sanity check Phase 1 crypto undisturbed
    );
    assert.ok(h2.id);
  } finally {
    if (prevStorage === undefined) delete process.env.DATA_STORAGE;
    else process.env.DATA_STORAGE = prevStorage;
    if (prevPath === undefined) delete process.env.DATA_JSON_PATH;
    else process.env.DATA_JSON_PATH = prevPath;
    if (prevSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevSecret;

    await rm(tempDir, { recursive: true, force: true });
  }
});

