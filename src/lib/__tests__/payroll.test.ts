import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { registerUserAccount } from "../services/auth-service";
import {
  adjustFinalizedPayroll,
  correctOrReverseAdvance,
  createAdvanceRecord,
  generateMonthlyPayrolls,
  getPayrollDetails,
  listAdvances,
  listPayrolls,
  recordSalaryPayment,
  reviewOrFinalizePayroll,
} from "../services/payroll-service";
import {
  createEmployeeRecord,
  createHolidayRecord,
  recordSingleAttendance,
  updateEmployeeRecord,
} from "../services/workforce-service";
import { readJsonStoreFile } from "../stores/json-store";
import {
  createAdvanceSchema,
  createSalaryPaymentSchema,
} from "../validators/payroll";
import { generatePayrollExcelBuffer } from "../workforce/payroll-excel";
import { generatePayslipPdfBuffer } from "../workforce/payslip-pdf";
import { calculateEmployeeMonthlySalary } from "../workforce/salary-engine";
import {
  WorkforceConflictError,
  WorkforceRuleError,
} from "../workforce/workforce-errors";

test("salary calculation engine verifies June 2026 prompt example and zero-working-day protection", () => {
  // June 2026: 30 days, 4 Sundays (7, 14, 21, 28)
  const holidays = [
    {
      id: "h1",
      name: "Non-Sunday Holiday",
      date: "2026-06-15",
      type: "Government Holiday" as const,
      description: "",
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "h2",
      name: "Sunday Holiday",
      date: "2026-06-07", // Sunday - must not double-deduct
      type: "Festival Holiday" as const,
      description: "",
      createdAt: "",
      updatedAt: "",
    },
  ];

  // 20 Present + 1 Paid Leave + 2 Absent + 1 Unpaid Leave
  const attendance = [
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `p-${i}`,
      employeeId: "e1",
      date: `2026-06-${String(i + 1).padStart(2, "0")}`,
      status: "Present" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    })),
    {
      id: "ab-0",
      employeeId: "e1",
      date: "2026-06-22",
      status: "Absent" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "pl-1",
      employeeId: "e1",
      date: "2026-06-24",
      status: "Paid Leave" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "ab-1",
      employeeId: "e1",
      date: "2026-06-25",
      status: "Absent" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "ul-1",
      employeeId: "e1",
      date: "2026-06-26",
      status: "Unpaid Leave" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "gh-1",
      employeeId: "e1",
      date: "2026-06-15",
      status: "Government Holiday" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
  ];

  const fullRegularCalc = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "30000.00", joiningDate: "2026-01-01" },
    salaryHistory: [
      {
        id: "sh1",
        employeeId: "e1",
        previousSalary: null,
        newSalary: "30000.00",
        effectiveDate: "2026-01-01",
        reason: "Onboarding",
        changedByUserId: null,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        // Future raise in July MUST NOT affect June 2026!
        id: "sh2",
        employeeId: "e1",
        previousSalary: "30000.00",
        newSalary: "35000.00",
        effectiveDate: "2026-07-01",
        reason: "Future raise",
        changedByUserId: null,
        createdAt: "2026-07-01T00:00:00Z",
      },
    ],
    attendance: [],
    holidays,
    year: 2026,
    month: 6,
    salaryMode: "Regular",
  });

  // Regular with 0 absences pays full calendar month (30 days including Sundays & holidays)
  assert.equal(fullRegularCalc.salaryMode, "Regular");
  assert.equal(fullRegularCalc.workingDaysSummary.totalCalendarDays, 30);
  assert.equal(fullRegularCalc.workingDaysSummary.sundays, 4);
  assert.equal(fullRegularCalc.workingDaysSummary.nonSundayHolidays, 1);
  assert.equal(fullRegularCalc.workingDaysSummary.workingDays, 25);
  assert.equal(fullRegularCalc.applicableMonthlySalary, "30000.00");
  assert.equal(fullRegularCalc.dailySalary, "1000.00");
  assert.equal(fullRegularCalc.payableDays, 30);
  assert.equal(fullRegularCalc.earnedSalary, "30000.00");
  assert.equal(fullRegularCalc.isProrated, false);

  // Regular with 2 Absent (-2) + 1 Unpaid Leave (-1) = 27 payable days
  const regularWithAbsences = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "30000.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance,
    holidays,
    year: 2026,
    month: 6,
    salaryMode: "Regular",
  });
  assert.equal(regularWithAbsences.payableDays, 27);
  assert.equal(regularWithAbsences.earnedSalary, "27000.00");

  // Irregular strictly uses (monthlySalary / totalCalendarDays) × Present Days only (ignores Paid Leave)
  const irregularCalc = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "30000.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance,
    holidays,
    year: 2026,
    month: 6,
    salaryMode: "Irregular",
  });
  assert.equal(irregularCalc.salaryMode, "Irregular");
  assert.equal(irregularCalc.dailySalary, "1000.00");
  assert.equal(irregularCalc.payableDays, 20);
  assert.equal(irregularCalc.earnedSalary, "20000.00");

  // Irregular in Dec 2026 (31 calendar days): always divided by 30 -> ₹20,000 / 30 = ₹666.67/day × 2 Present = ₹1,333.33
  const decIrregular = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "20000.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance: [
      {
        id: "dec-1",
        employeeId: "e1",
        date: "2026-12-15",
        status: "Present",
        notes: "",
        recordedByUserId: null,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "dec-2",
        employeeId: "e1",
        date: "2026-12-16",
        status: "Present",
        notes: "",
        recordedByUserId: null,
        createdAt: "",
        updatedAt: "",
      },
    ],
    holidays: [],
    year: 2026,
    month: 12,
    salaryMode: "Irregular",
  });
  assert.equal(decIrregular.workingDaysSummary.totalCalendarDays, 31);
  assert.equal(decIrregular.dailySalary, "666.67");
  assert.equal(decIrregular.payableDays, 2);
  assert.equal(decIrregular.earnedSalary, "1333.33");

  // Regular in Dec 2026 (31 calendar days): base 30 days -> 0 Absent = 30/30 full salary, 1 Absent = 29/30
  const decRegularFull = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "22500.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance: [],
    holidays: [],
    year: 2026,
    month: 12,
    salaryMode: "Regular",
  });
  assert.equal(decRegularFull.dailySalary, "750.00");
  assert.equal(decRegularFull.payableDays, 30);
  assert.equal(decRegularFull.earnedSalary, "22500.00");

  const decRegularOneAbsent = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "22500.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance: [
      {
        id: "dec-ab-1",
        employeeId: "e1",
        date: "2026-12-18",
        status: "Absent",
        notes: "",
        recordedByUserId: null,
        createdAt: "",
        updatedAt: "",
      },
    ],
    holidays: [],
    year: 2026,
    month: 12,
    salaryMode: "Regular",
  });
  assert.equal(decRegularOneAbsent.dailySalary, "750.00");
  assert.equal(decRegularOneAbsent.payableDays, 29);
  assert.equal(decRegularOneAbsent.earnedSalary, "21750.00");

  // Feb 2026 (28 calendar days): Regular full = 30/30 (₹30,000), Irregular = monthlySalary / 30 × Present Days
  const febRegular = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "30000.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance: [],
    holidays: [],
    year: 2026,
    month: 2,
    salaryMode: "Regular",
  });
  assert.equal(febRegular.workingDaysSummary.totalCalendarDays, 28);
  assert.equal(febRegular.dailySalary, "1000.00");
  assert.equal(febRegular.payableDays, 30);
  assert.equal(febRegular.earnedSalary, "30000.00");

  const febIrregular = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "30000.00", joiningDate: "2026-01-01" },
    salaryHistory: [],
    attendance: [
      {
        id: "feb-1",
        employeeId: "e1",
        date: "2026-02-02",
        status: "Present",
        notes: "",
        recordedByUserId: null,
        createdAt: "",
        updatedAt: "",
      },
    ],
    holidays: [],
    year: 2026,
    month: 2,
    salaryMode: "Irregular",
  });
  assert.equal(febIrregular.dailySalary, "1000.00");
  assert.equal(febIrregular.payableDays, 1);
  assert.equal(febIrregular.earnedSalary, "1000.00");

  // Pre-joining future month protection (0 payable / 0 earned when joining in future)
  const preJoinCalc = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "20000.00", joiningDate: "2026-05-01" },
    salaryHistory: [],
    attendance: [],
    holidays: [],
    year: 2026,
    month: 2,
  });
  assert.equal(preJoinCalc.dailySalary, "0.00");
  assert.equal(preJoinCalc.earnedSalary, "0.00");
});

test("salary calculation engine handles mid-month effective-date proration without double-counting paid holidays", () => {
  // July 2026: 31 days, 4 Sundays (5, 12, 19, 26), 1 non-Sunday holiday on 2026-07-15 -> workingDays = 26
  const holidays = [
    {
      id: "hol-1",
      name: "Mid-Month Holiday",
      date: "2026-07-15",
      type: "Government Holiday" as const,
      description: "",
      createdAt: "",
      updatedAt: "",
    },
  ];

  // July 2026: 31 calendar days mapped onto 30-day salary basis ->
  // Period 1 (07-01..07-15 -> 15 basis days): ₹30,000 (₹1,000/day)
  // Period 2 (07-16..07-31 -> 15 basis days): ₹36,000 (₹1,200/day)
  const salaryHistory = [
    {
      id: "s1",
      employeeId: "emp-prorated",
      previousSalary: null,
      newSalary: "30000.00",
      effectiveDate: "2026-01-01",
      reason: "Initial",
      changedByUserId: null,
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "s2",
      employeeId: "emp-prorated",
      previousSalary: "30000.00",
      newSalary: "36000.00",
      effectiveDate: "2026-07-16",
      reason: "Mid-month promotion",
      changedByUserId: null,
      createdAt: "2026-07-16T00:00:00Z",
    },
  ];

  // Before July 16: 10 Present days + 1 Government Holiday mark on July 15 (must count 0 extra days!)
  // From July 16: 12 Present days + 1 Absent
  const attendance = [
    ...["01", "02", "03", "04", "06", "07", "08", "09", "10", "11"].map(
      (d) => ({
        id: `b-${d}`,
        employeeId: "emp-prorated",
        date: `2026-07-${d}`,
        status: "Present" as const,
        notes: "",
        recordedByUserId: null,
        createdAt: "",
        updatedAt: "",
      })
    ),
    {
      id: "hol-mark",
      employeeId: "emp-prorated",
      date: "2026-07-15",
      status: "Government Holiday" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
    ...[
      "16",
      "17",
      "18",
      "20",
      "21",
      "22",
      "23",
      "24",
      "25",
      "27",
      "28",
      "29",
    ].map((d) => ({
      id: `a-${d}`,
      employeeId: "emp-prorated",
      date: `2026-07-${d}`,
      status: "Present" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    })),
    {
      id: "ab-30",
      employeeId: "emp-prorated",
      date: "2026-07-30",
      status: "Absent" as const,
      notes: "",
      recordedByUserId: null,
      createdAt: "",
      updatedAt: "",
    },
  ];

  const regularProrated = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "36000.00", joiningDate: "2026-01-01" },
    salaryHistory,
    attendance,
    holidays,
    year: 2026,
    month: 7,
    salaryMode: "Regular",
  });

  assert.equal(regularProrated.isProrated, true);
  assert.equal(regularProrated.salaryPeriods.length, 2);
  // Period 1: 15 basis days (no absences) = ₹15,000.00; Period 2: 15 - 1 Absent = 14 basis days = ₹16,800.00
  assert.equal(regularProrated.salaryPeriods[0].earnedSalary, "15000.00");
  assert.equal(regularProrated.salaryPeriods[1].earnedSalary, "16800.00");
  assert.equal(regularProrated.payableDays, 29);
  assert.equal(regularProrated.earnedSalary, "31800.00");

  const irregularProrated = calculateEmployeeMonthlySalary({
    employee: { monthlySalary: "36000.00", joiningDate: "2026-01-01" },
    salaryHistory,
    attendance,
    holidays,
    year: 2026,
    month: 7,
    salaryMode: "Irregular",
  });
  // Irregular: 10 Present × ₹1,000 + 12 Present × ₹1,200 (ignoring holiday & absent)
  assert.equal(irregularProrated.salaryPeriods[0].earnedSalary, "10000.00");
  assert.equal(irregularProrated.salaryPeriods[1].earnedSalary, "14400.00");
  assert.equal(irregularProrated.payableDays, 22);
  assert.equal(irregularProrated.earnedSalary, "24400.00");
});

test("Phase 3 validators reject invalid advance and payment amounts", () => {
  assert.equal(
    createAdvanceSchema.safeParse({
      employeeId: "emp-1",
      advanceDate: "2026-07-10",
      amount: "0",
      paymentMethod: "Cash",
      reason: "Test",
    }).success,
    false
  );
  assert.equal(
    createAdvanceSchema.safeParse({
      employeeId: "emp-1",
      advanceDate: "2026-02-29", // invalid leap date
      amount: "1000",
      paymentMethod: "UPI",
      reason: "Test",
    }).success,
    false
  );
  assert.equal(
    createSalaryPaymentSchema.safeParse({
      payrollId: "prl-1",
      paymentDate: "2026-07-31",
      amount: "-500",
      paymentMethod: "Bank Transfer",
    }).success,
    false
  );
});

test("Phase 3 advances, carry-forward, payroll lifecycle, finalization locks, partial payments, exports, and data.json persistence work end-to-end", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "erp-phase3-"));
  const testDataPath = path.join(tempDir, "data.json");

  const prevStorage = process.env.DATA_STORAGE;
  const prevPath = process.env.DATA_JSON_PATH;
  const prevSecret = process.env.AUTH_SECRET;

  process.env.DATA_STORAGE = "json";
  process.env.DATA_JSON_PATH = testDataPath;
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

  try {
    const auth = await registerUserAccount({
      name: "excellentcarseatcover",
      email: "excellent@gmail.com",
      password: "Password123",
      metadata: { ipAddress: "127.0.0.1", userAgent: "test" },
      createSessionAfterRegister: false,
    });

    const emp1 = await createEmployeeRecord({
      input: {
        fullName: "Karan Tailor",
        phone: "9876543211",
        address: "Workshop 1",
        joiningDate: "2026-01-01",
        designation: "Master Tailor",
        monthlySalary: "26000",
        paymentMethod: "Bank Transfer",
        status: "Active",
        notes: "",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Inactive employee with NO attendance and NO advances -> excluded from payroll generation
    const empInactiveExcluded = await createEmployeeRecord({
      input: {
        fullName: "Former Helper",
        phone: "9876543212",
        address: "Workshop 2",
        joiningDate: "2026-01-01",
        designation: "Helper",
        monthlySalary: "10000",
        paymentMethod: "Cash",
        status: "Inactive",
        notes: "",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Inactive employee who HAS attendance in June 2026 -> included in payroll generation
    const empInactiveIncluded = await createEmployeeRecord({
      input: {
        fullName: "Departed Cutter",
        phone: "9876543213",
        address: "Workshop 2",
        joiningDate: "2026-01-01",
        designation: "Cutter",
        monthlySalary: "15000",
        paymentMethod: "Cash",
        status: "Active",
        notes: "",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    await createHolidayRecord({
      input: {
        name: "June Holiday",
        date: "2026-06-15",
        type: "Government Holiday",
        description: "",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Record 25 working days of Present for emp1 in June 2026 -> Earned ₹26,000.00
    for (let d = 1; d <= 30; d++) {
      const dateStr = `2026-06-${String(d).padStart(2, "0")}`;
      if ([7, 14, 21, 28, 15].includes(d)) continue; // 4 Sundays + 1 holiday
      await recordSingleAttendance({
        input: {
          employeeId: emp1.employee.id,
          date: dateStr,
          status: "Present",
          notes: "",
        },
        actorUserId: auth.user.id,
        ipAddress: "127.0.0.1",
      });
    }

    // Give empInactiveIncluded 5 Present days then deactivate
    for (let d = 1; d <= 5; d++) {
      await recordSingleAttendance({
        input: {
          employeeId: empInactiveIncluded.employee.id,
          date: `2026-06-${String(d).padStart(2, "0")}`,
          status: "Present",
          notes: "",
        },
        actorUserId: auth.user.id,
        ipAddress: "127.0.0.1",
      });
    }
    await updateEmployeeRecord({
      employeeId: empInactiveIncluded.employee.id,
      input: { status: "Inactive" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Advances: ₹5,000 + ₹3,000 = ₹8,000 (plus ₹1,000 created & reversed, plus ₹500 corrected)
    const adv1 = await createAdvanceRecord({
      input: {
        employeeId: emp1.employee.id,
        advanceDate: "2026-06-05",
        amount: "5000",
        paymentMethod: "Cash",
        referenceNumber: "",
        reason: "First advance",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    const adv2 = await createAdvanceRecord({
      input: {
        employeeId: emp1.employee.id,
        advanceDate: "2026-06-12",
        amount: "2500",
        paymentMethod: "UPI",
        referenceNumber: "UPI-123",
        reason: "Second advance",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    // Controlled correction to ₹3,000
    await correctOrReverseAdvance({
      advanceId: adv2.id,
      input: {
        action: "Correction",
        newAmount: "3000",
        reason: "Actual UPI transfer was 3000",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    const advWrong = await createAdvanceRecord({
      input: {
        employeeId: emp1.employee.id,
        advanceDate: "2026-06-18",
        amount: "1000",
        paymentMethod: "Cash",
        referenceNumber: "",
        reason: "Duplicate entry",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    await correctOrReverseAdvance({
      advanceId: advWrong.id,
      input: { action: "Reversal", reason: "Entered twice by mistake" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Duplicate reversal rejected
    await assert.rejects(
      () =>
        correctOrReverseAdvance({
          advanceId: advWrong.id,
          input: { action: "Reversal", reason: "Try reversing again" },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceConflictError
    );

    const advList = await listAdvances({ employeeId: emp1.employee.id });
    assert.equal(advList.summary.totalActiveAdvances, "8000.00");
    assert.equal(advList.summary.totalOutstandingBalance, "8000.00");
    assert.equal(advList.employeeLedger.length, 1);
    assert.equal(advList.employeeLedger[0].outstandingBalance, "8000.00");
    assert.equal(advList.employeeLedger[0].advances.length, 3);
    assert.equal(advList.employeeLedger[0].advances[0].advanceDate, "2026-06-18");
    assert.equal(advList.employeeLedger[0].advances[2].advanceDate, "2026-06-05");

    const allLedgerList = await listAdvances();
    assert.equal(allLedgerList.employeeLedger.length, 3);
    const zeroEmpLedger = allLedgerList.employeeLedger.find(
      (r) => r.employeeId === empInactiveExcluded.employee.id
    );
    assert.equal(zeroEmpLedger?.outstandingBalance, "0.00");

    // Generate June 2026 payrolls
    const genResult = await generateMonthlyPayrolls({
      year: 2026,
      month: 6,
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    // emp1 (Active) + empInactiveIncluded (Inactive with June attendance) = 2; empInactiveExcluded skipped
    assert.equal(genResult.generatedCount, 2);
    assert.equal(
      genResult.payrolls.some(
        (p) => p.employeeId === empInactiveExcluded.employee.id
      ),
      false
    );

    const emp1Payroll = genResult.payrolls.find(
      (p) => p.employeeId === emp1.employee.id
    )!;
    // Draft defaults to Regular (full month) and automatically fetches total advance taken
    assert.equal(emp1Payroll.status, "Draft");
    assert.equal(emp1Payroll.salaryMode, "Regular");
    assert.equal(emp1Payroll.availableAdvanceBalance, "8000.00");
    assert.equal(emp1Payroll.advanceDeduction, "8000.00");
    assert.equal(emp1Payroll.earnedSalary, "26000.00");
    assert.equal(emp1Payroll.netSalary, "18000.00");

    // Switching empInactiveIncluded (5 Present days in June) from Regular to Irregular pays 15000 / 30 * 5 = ₹2,500.00
    const inactivePayroll = genResult.payrolls.find(
      (p) => p.employeeId === empInactiveIncluded.employee.id
    )!;
    assert.equal(inactivePayroll.earnedSalary, "15000.00");
    const switchedInactive = await reviewOrFinalizePayroll({
      payrollId: inactivePayroll.id,
      input: { action: "setSalaryMode", salaryMode: "Irregular" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(switchedInactive.salaryMode, "Irregular");
    assert.equal(switchedInactive.payableDays, 5);
    assert.equal(switchedInactive.earnedSalary, "2500.00");

    // Adding an extra advance while June payroll is Draft dynamically reflects in listPayrolls without losing /advances balance
    const advDraftExtra = await createAdvanceRecord({
      input: {
        employeeId: emp1.employee.id,
        advanceDate: "2026-06-20",
        amount: "500",
        paymentMethod: "Cash",
        referenceNumber: "",
        reason: "Draft sync test",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    const draftSyncedList = await listPayrolls({ year: 2026, month: 6 });
    const syncedEmp1 = draftSyncedList.payrolls.find(
      (p) => p.employeeId === emp1.employee.id
    )!;
    assert.equal(syncedEmp1.advanceDeduction, "8500.00");
    assert.equal(syncedEmp1.netSalary, "17500.00");
    // Reverse temporary extra advance while June is still Draft (allowed because Draft is not committed yet)
    await correctOrReverseAdvance({
      advanceId: advDraftExtra.id,
      input: { action: "Reversal", reason: "Clean up Draft sync test" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    // Duplicate monthly payroll generation prevented
    await assert.rejects(
      () =>
        generateMonthlyPayrolls({
          year: 2026,
          month: 6,
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceConflictError
    );

    // Prevent deducting more than available advance balance (₹8,000)
    await assert.rejects(
      () =>
        reviewOrFinalizePayroll({
          payrollId: emp1Payroll.id,
          input: { action: "review", advanceDeduction: "9000.00" },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    // Deduct ₹6,000 (carrying ₹2,000 forward) and finalize -> Net Salary = ₹20,000
    const finalized = await reviewOrFinalizePayroll({
      payrollId: emp1Payroll.id,
      input: {
        action: "finalize",
        advanceDeduction: "6000.00",
        reviewNotes: "Approved deduction of 6000",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(finalized.status, "Finalized");
    assert.equal(finalized.advanceDeduction, "6000.00");
    assert.equal(finalized.netSalary, "20000.00");
    assert.equal(finalized.remainingAmount, "20000.00");

    // Finalized payroll is locked against ordinary recalculate/review
    await assert.rejects(
      () =>
        reviewOrFinalizePayroll({
          payrollId: finalized.id,
          input: { action: "recalculate" },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    // Updating employee salary later does NOT silently modify finalized June payroll
    await updateEmployeeRecord({
      employeeId: emp1.employee.id,
      input: {
        monthlySalary: "30000",
        salaryEffectiveDate: "2026-07-01",
        salaryChangeReason: "July increment",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    const lockedAfterRaise = await getPayrollDetails(finalized.id);
    assert.equal(lockedAfterRaise.payroll.netSalary, "20000.00");

    // Partial salary payments: 8,000 + 7,000 + 5,000 = 20,000
    const pay1 = await recordSalaryPayment({
      input: {
        payrollId: finalized.id,
        paymentDate: "2026-07-01",
        amount: "8000",
        paymentMethod: "Cash",
        referenceNumber: "",
        notes: "Part 1",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(pay1.payroll.status, "Partially Paid");
    assert.equal(pay1.payroll.remainingAmount, "12000.00");

    // Prevent overpayment
    await assert.rejects(
      () =>
        recordSalaryPayment({
          input: {
            payrollId: finalized.id,
            paymentDate: "2026-07-02",
            amount: "13000",
            paymentMethod: "UPI",
            referenceNumber: "UTR-OVER",
            notes: "",
          },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    const pay2 = await recordSalaryPayment({
      input: {
        payrollId: finalized.id,
        paymentDate: "2026-07-02",
        amount: "7000",
        paymentMethod: "UPI",
        referenceNumber: "UTR-002",
        notes: "Part 2",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(pay2.payroll.remainingAmount, "5000.00");

    const pay3 = await recordSalaryPayment({
      input: {
        payrollId: finalized.id,
        paymentDate: "2026-07-05",
        amount: "5000",
        paymentMethod: "Bank Transfer",
        referenceNumber: "NEFT-003",
        notes: "Final part",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(pay3.payroll.status, "Paid");
    assert.equal(pay3.payroll.remainingAmount, "0.00");

    // Controlled adjustment after payment (e.g. +1,000 bonus) updates net/remaining cleanly
    const adjRes = await adjustFinalizedPayroll({
      payrollId: finalized.id,
      input: {
        adjustmentType: "Earnings Adjustment",
        amountDelta: "1000.00",
        reason: "Festival productivity bonus",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(adjRes.payroll.netSalary, "21000.00");
    assert.equal(adjRes.payroll.remainingAmount, "1000.00");
    assert.equal(adjRes.payroll.status, "Partially Paid");

    const advAfterJune = await listAdvances({
      employeeId: emp1.employee.id,
      year: 2026,
      month: 6,
    });
    assert.equal(advAfterJune.employeeLedger[0].outstandingBalance, "2000.00");

    // July 2026 advances page is isolated from June (starts at ₹0.00)
    const advJulyEmpty = await listAdvances({
      employeeId: emp1.employee.id,
      year: 2026,
      month: 7,
    });
    assert.equal(advJulyEmpty.employeeLedger[0].totalAdvances, "0.00");
    assert.equal(advJulyEmpty.employeeLedger[0].outstandingBalance, "0.00");
    assert.equal(advJulyEmpty.employeeLedger[0].advances.length, 0);

    // Verify June's remaining advance does NOT carry forward into July 2026 payroll
    const julyGen = await generateMonthlyPayrolls({
      year: 2026,
      month: 7,
      employeeId: emp1.employee.id,
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(julyGen.payrolls[0].salaryMode, "Regular");
    assert.equal(julyGen.payrolls[0].previousAdvanceBalance, "0.00");
    assert.equal(julyGen.payrolls[0].availableAdvanceBalance, "0.00");
    assert.equal(julyGen.payrolls[0].earnedSalary, "30000.00");
    assert.equal(julyGen.payrolls[0].advanceDeduction, "0.00");

    // Add ₹1,500 advance specifically in July 2026
    await createAdvanceRecord({
      input: {
        employeeId: emp1.employee.id,
        advanceDate: "2026-07-10",
        amount: "1500",
        paymentMethod: "Cash",
        referenceNumber: "",
        reason: "July advance",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    const advJulyOnly = await listAdvances({
      employeeId: emp1.employee.id,
      year: 2026,
      month: 7,
    });
    assert.equal(advJulyOnly.employeeLedger[0].totalAdvances, "1500.00");
    assert.equal(advJulyOnly.employeeLedger[0].outstandingBalance, "1500.00");
    assert.equal(advJulyOnly.employeeLedger[0].advances.length, 1);

    // Switching July to Irregular with 0 Present days gives ₹0.00 earned and safely caps deduction at ₹0.00
    const julyIrregularZero = await reviewOrFinalizePayroll({
      payrollId: julyGen.payrolls[0].id,
      input: { action: "setSalaryMode", salaryMode: "Irregular" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(julyIrregularZero.salaryMode, "Irregular");
    assert.equal(julyIrregularZero.earnedSalary, "0.00");
    assert.equal(julyIrregularZero.advanceDeduction, "0.00");

    // Recording 3 Present days in July under Irregular: 30000 * 3 / 30 = ₹3,000.00 -> deducts ONLY July's ₹1,500.00!
    for (const d of ["2026-07-01", "2026-07-02", "2026-07-03"]) {
      await recordSingleAttendance({
        input: {
          employeeId: emp1.employee.id,
          date: d,
          status: "Present",
          notes: "",
        },
        actorUserId: auth.user.id,
        ipAddress: "127.0.0.1",
      });
    }
    const julyRecalc = await reviewOrFinalizePayroll({
      payrollId: julyGen.payrolls[0].id,
      input: { action: "recalculate" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(julyRecalc.salaryMode, "Irregular");
    assert.equal(julyRecalc.earnedSalary, "3000.00");
    assert.equal(julyRecalc.advanceDeduction, "1500.00");
    assert.equal(julyRecalc.netSalary, "1500.00");

    // Cannot reverse adv1 (₹5,000) when ₹6,000 was already deducted in June!
    await assert.rejects(
      () =>
        correctOrReverseAdvance({
          advanceId: adv1.id,
          input: {
            action: "Reversal",
            reason: "Should fail due to payroll deduction",
          },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );

    // Verify PDF Payslip & Excel Workbook generation
    const juneDetails = await getPayrollDetails(finalized.id);
    const pdfBuf = generatePayslipPdfBuffer(
      juneDetails.payroll,
      juneDetails.payments
    );
    assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(pdfBuf.length > 1000);

    const juneList = await listPayrolls({ year: 2026, month: 6 });
    const xlsxBuf = await generatePayrollExcelBuffer({
      payrolls: juneList.payrolls,
      payments: juneList.payrolls.flatMap((p) => p.payments),
      year: 2026,
      month: 6,
    });
    const loadedWb = new ExcelJS.Workbook();
    await loadedWb.xlsx.load(new Uint8Array(xlsxBuf).buffer);
    const summarySheet = loadedWb.getWorksheet("Payroll Summary");
    const paymentsSheet = loadedWb.getWorksheet("Salary Payments");
    assert.ok(summarySheet);
    assert.ok(paymentsSheet);
    assert.ok(summarySheet.rowCount >= 5);
    assert.ok(paymentsSheet.rowCount >= 5);

    // Verify raw data.json retains Phase 1, Phase 2 & Phase 3 records
    const raw = await readJsonStoreFile(testDataPath);
    assert.equal(raw.users.length, 1);
    assert.equal(raw.employees.length, 3);
    assert.equal(raw.advances.length, 5);
    assert.equal(raw.advanceAdjustments.length, 3);
    assert.equal(raw.payrolls.length, 3);
    assert.equal(raw.payrollAdjustments.length, 1);
    assert.equal(raw.salaryPayments.length, 3);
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

test("one-click markPaid finalizes Draft payroll, settles remaining salary, deducts advances, and rejects duplicate markPaid", async () => {
  const prevStorage = process.env.DATA_STORAGE;
  const prevPath = process.env.DATA_JSON_PATH;
  const prevSecret = process.env.AUTH_SECRET;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "erp-markpaid-test-"));
  const testDataPath = path.join(tempDir, "data.json");

  process.env.DATA_STORAGE = "json";
  process.env.DATA_JSON_PATH = testDataPath;
  process.env.AUTH_SECRET = "test-secret-for-markpaid-0123456789";

  try {
    const auth = await registerUserAccount({
      name: "MarkPaid Tester",
      email: "markpaid@example.com",
      password: "Password123!",
      metadata: { ipAddress: "127.0.0.1", userAgent: "test" },
      createSessionAfterRegister: false,
    });

    const emp = await createEmployeeRecord({
      input: {
        fullName: "Kiran Verma",
        phone: "9876501234",
        address: "Pune",
        joiningDate: "2026-08-01",
        designation: "Tailor",
        monthlySalary: "24000",
        paymentMethod: "UPI",
        status: "Active",
        notes: "",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    await createAdvanceRecord({
      input: {
        employeeId: emp.employee.id,
        advanceDate: "2026-08-10",
        amount: "4000",
        paymentMethod: "Cash",
        referenceNumber: "",
        reason: "Festival advance",
      },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    const generated = await generateMonthlyPayrolls({
      year: 2026,
      month: 8,
      employeeId: emp.employee.id,
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });
    assert.equal(generated.payrolls.length, 1);
    const draftPayroll = generated.payrolls[0];
    assert.equal(draftPayroll.status, "Draft");

    const paidPayroll = await reviewOrFinalizePayroll({
      payrollId: draftPayroll.id,
      input: { action: "markPaid" },
      actorUserId: auth.user.id,
      ipAddress: "127.0.0.1",
    });

    assert.equal(paidPayroll.status, "Paid");
    assert.ok(paidPayroll.finalizedAt);
    assert.equal(paidPayroll.finalizedByUserId, auth.user.id);
    assert.equal(paidPayroll.earnedSalary, "24000.00");
    assert.equal(paidPayroll.advanceDeduction, "4000.00");
    assert.equal(paidPayroll.netSalary, "20000.00");
    assert.equal(paidPayroll.paidAmount, "20000.00");
    assert.equal(paidPayroll.remainingAmount, "0.00");

    const details = await getPayrollDetails(paidPayroll.id);
    assert.equal(details.payments.length, 1);
    assert.equal(details.payments[0].amount, "20000.00");
    assert.equal(details.payments[0].paymentMethod, "UPI");
    assert.ok(details.payments[0].paymentCode.startsWith("SAL-"));

    const advList = await listAdvances({ employeeId: emp.employee.id });
    assert.equal(advList.employeeLedger[0].totalDeducted, "4000.00");
    assert.equal(advList.employeeLedger[0].outstandingBalance, "0.00");

    // Duplicate markPaid on an already Paid payroll must be rejected
    await assert.rejects(
      () =>
        reviewOrFinalizePayroll({
          payrollId: paidPayroll.id,
          input: { action: "markPaid" },
          actorUserId: auth.user.id,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) => err instanceof WorkforceRuleError
    );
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
