import "dotenv/config";
import { Prisma } from "../src/generated/prisma/client";
import { getDb } from "../src/lib/db";
import { getDataJsonPath } from "../src/lib/env";
import { readJsonStoreFile } from "../src/lib/stores/json-store";

async function main() {
  const jsonPath = getDataJsonPath();
  const data = await readJsonStoreFile(jsonPath);
  const db = getDb();

  try {
    await db.$transaction(
      async (tx) => {
        if (data.users.length > 0) {
          await tx.user.createMany({
            data: data.users.map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
              passwordHash: u.passwordHash,
              isActive: u.isActive,
              createdAt: new Date(u.createdAt),
              updatedAt: new Date(u.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.sessions.length > 0) {
          await tx.session.createMany({
            data: data.sessions.map((s) => ({
              id: s.id,
              tokenHash: s.tokenHash,
              userId: s.userId,
              expiresAt: new Date(s.expiresAt),
              ipAddress: s.ipAddress,
              userAgent: s.userAgent,
              createdAt: new Date(s.createdAt),
              updatedAt: new Date(s.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.passwordResetTokens.length > 0) {
          await tx.passwordResetToken.createMany({
            data: data.passwordResetTokens.map((t) => ({
              id: t.id,
              tokenHash: t.tokenHash,
              userId: t.userId,
              expiresAt: new Date(t.expiresAt),
              usedAt: t.usedAt ? new Date(t.usedAt) : null,
              createdAt: new Date(t.createdAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.employees.length > 0) {
          await tx.employee.createMany({
            data: data.employees.map((e) => ({
              id: e.id,
              employeeCode: e.employeeCode,
              fullName: e.fullName,
              phone: e.phone,
              address: e.address,
              joiningDate: e.joiningDate,
              designation: e.designation,
              monthlySalary: e.monthlySalary,
              paymentMethod: e.paymentMethod,
              salaryMode: e.salaryMode ?? "Regular",
              status: e.status,
              notes: e.notes,
              createdAt: new Date(e.createdAt),
              updatedAt: new Date(e.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.employeeSalaryHistory.length > 0) {
          await tx.employeeSalaryHistory.createMany({
            data: data.employeeSalaryHistory.map((h) => ({
              id: h.id,
              employeeId: h.employeeId,
              previousSalary: h.previousSalary,
              newSalary: h.newSalary,
              effectiveDate: h.effectiveDate,
              reason: h.reason,
              changedByUserId: h.changedByUserId,
              createdAt: new Date(h.createdAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.holidays.length > 0) {
          await tx.holiday.createMany({
            data: data.holidays.map((h) => ({
              id: h.id,
              name: h.name,
              date: h.date,
              type: h.type,
              description: h.description,
              createdAt: new Date(h.createdAt),
              updatedAt: new Date(h.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.attendance.length > 0) {
          await tx.attendance.createMany({
            data: data.attendance.map((a) => ({
              id: a.id,
              employeeId: a.employeeId,
              date: a.date,
              status: a.status,
              notes: a.notes,
              recordedByUserId: a.recordedByUserId,
              createdAt: new Date(a.createdAt),
              updatedAt: new Date(a.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.advances.length > 0) {
          await tx.advance.createMany({
            data: data.advances.map((a) => ({
              id: a.id,
              advanceCode: a.advanceCode,
              employeeId: a.employeeId,
              advanceDate: a.advanceDate,
              originalAmount: a.originalAmount,
              amount: a.amount,
              paymentMethod: a.paymentMethod,
              referenceNumber: a.referenceNumber,
              reason: a.reason,
              status: a.status,
              recordedByUserId: a.recordedByUserId,
              reversedAt: a.reversedAt ? new Date(a.reversedAt) : null,
              reversedByUserId: a.reversedByUserId,
              reversalReason: a.reversalReason,
              createdAt: new Date(a.createdAt),
              updatedAt: new Date(a.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.advanceAdjustments.length > 0) {
          await tx.advanceAdjustment.createMany({
            data: data.advanceAdjustments.map((adj) => ({
              id: adj.id,
              advanceId: adj.advanceId,
              employeeId: adj.employeeId,
              adjustmentType: adj.adjustmentType,
              previousAmount: adj.previousAmount,
              newAmount: adj.newAmount,
              reason: adj.reason,
              performedByUserId: adj.performedByUserId,
              createdAt: new Date(adj.createdAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.payrolls.length > 0) {
          await tx.payroll.createMany({
            data: data.payrolls.map((p) => ({
              id: p.id,
              payrollCode: p.payrollCode,
              employeeId: p.employeeId,
              employeeCode: p.employeeCode,
              employeeName: p.employeeName,
              designation: p.designation,
              year: p.year,
              month: p.month,
              periodKey: p.periodKey,
              salaryMode: p.salaryMode ?? "Regular",
              monthlySalary: p.monthlySalary,
              isProrated: p.isProrated,
              salaryPeriods: (Array.isArray(p.salaryPeriods)
                ? p.salaryPeriods
                : []) as unknown as Prisma.InputJsonValue,
              totalCalendarDays: p.totalCalendarDays,
              sundays: p.sundays,
              nonSundayHolidays: p.nonSundayHolidays,
              sundayHolidays: p.sundayHolidays,
              workingDays: p.workingDays,
              presentDays: p.presentDays,
              halfDays: p.halfDays,
              paidLeaveDays: p.paidLeaveDays,
              unpaidLeaveDays: p.unpaidLeaveDays,
              absentDays: p.absentDays,
              payableDays: Math.round(p.payableDays),
              dailySalary: p.dailySalary,
              earnedSalary: p.earnedSalary,
              previousAdvanceBalance: p.previousAdvanceBalance,
              currentMonthAdvances: p.currentMonthAdvances,
              availableAdvanceBalance: p.availableAdvanceBalance,
              advanceDeduction: p.advanceDeduction,
              adjustmentTotal: p.adjustmentTotal,
              netSalary: p.netSalary,
              paidAmount: p.paidAmount,
              remainingAmount: p.remainingAmount,
              status: p.status,
              reviewNotes: p.reviewNotes,
              generatedByUserId: p.generatedByUserId,
              finalizedAt: p.finalizedAt ? new Date(p.finalizedAt) : null,
              finalizedByUserId: p.finalizedByUserId,
              createdAt: new Date(p.createdAt),
              updatedAt: new Date(p.updatedAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.payrollAdjustments.length > 0) {
          await tx.payrollAdjustment.createMany({
            data: data.payrollAdjustments.map((adj) => ({
              id: adj.id,
              payrollId: adj.payrollId,
              employeeId: adj.employeeId,
              adjustmentType: adj.adjustmentType,
              amountDelta: adj.amountDelta,
              previousNetSalary: adj.previousNetSalary,
              newNetSalary: adj.newNetSalary,
              previousAdvanceDeduction: adj.previousAdvanceDeduction,
              newAdvanceDeduction: adj.newAdvanceDeduction,
              reason: adj.reason,
              performedByUserId: adj.performedByUserId,
              createdAt: new Date(adj.createdAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.salaryPayments.length > 0) {
          await tx.salaryPayment.createMany({
            data: data.salaryPayments.map((sp) => ({
              id: sp.id,
              paymentCode: sp.paymentCode,
              payrollId: sp.payrollId,
              employeeId: sp.employeeId,
              paymentDate: sp.paymentDate,
              amount: sp.amount,
              paymentMethod: sp.paymentMethod,
              referenceNumber: sp.referenceNumber,
              notes: sp.notes,
              recordedByUserId: sp.recordedByUserId,
              createdAt: new Date(sp.createdAt),
            })),
            skipDuplicates: true,
          });
        }

        if (data.auditLogs.length > 0) {
          await tx.auditLog.createMany({
            data: data.auditLogs.map((log) => ({
              id: log.id,
              userId: log.userId,
              action: log.action,
              entityType: log.entityType,
              entityId: log.entityId,
              details:
                log.details === null
                  ? Prisma.DbNull
                  : (log.details as Prisma.InputJsonValue),
              ipAddress: log.ipAddress,
              createdAt: new Date(log.createdAt),
            })),
            skipDuplicates: true,
          });
        }
      },
      { maxWait: 10000, timeout: 60000 }
    );

    const [
      usersCount,
      sessionsCount,
      resetsCount,
      employeesCount,
      salaryHistoryCount,
      holidaysCount,
      attendanceCount,
      advancesCount,
      advanceAdjCount,
      payrollsCount,
      payrollAdjCount,
      salaryPaymentsCount,
      auditLogsCount,
    ] = await Promise.all([
      db.user.count(),
      db.session.count(),
      db.passwordResetToken.count(),
      db.employee.count(),
      db.employeeSalaryHistory.count(),
      db.holiday.count(),
      db.attendance.count(),
      db.advance.count(),
      db.advanceAdjustment.count(),
      db.payroll.count(),
      db.payrollAdjustment.count(),
      db.salaryPayment.count(),
      db.auditLog.count(),
    ]);

    const checks = [
      ["users", data.users.length, usersCount],
      ["sessions", data.sessions.length, sessionsCount],
      ["passwordResetTokens", data.passwordResetTokens.length, resetsCount],
      ["employees", data.employees.length, employeesCount],
      ["employeeSalaryHistory", data.employeeSalaryHistory.length, salaryHistoryCount],
      ["holidays", data.holidays.length, holidaysCount],
      ["attendance", data.attendance.length, attendanceCount],
      ["advances", data.advances.length, advancesCount],
      ["advanceAdjustments", data.advanceAdjustments.length, advanceAdjCount],
      ["payrolls", data.payrolls.length, payrollsCount],
      ["payrollAdjustments", data.payrollAdjustments.length, payrollAdjCount],
      ["salaryPayments", data.salaryPayments.length, salaryPaymentsCount],
      ["auditLogs", data.auditLogs.length, auditLogsCount],
    ] as const;

    console.log("Migration summary (source JSON -> Neon PostgreSQL):");
    for (const [table, sourceCount, dbCount] of checks) {
      console.log(`  ${table}: json=${sourceCount}, neon=${dbCount}`);
      if (dbCount < sourceCount) {
        throw new Error(
          `Row count mismatch for ${table}: expected at least ${sourceCount}, found ${dbCount}`
        );
      }
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(
    "JSON-to-Neon migration failed:",
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
