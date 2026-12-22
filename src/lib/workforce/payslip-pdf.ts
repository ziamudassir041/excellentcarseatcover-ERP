import { jsPDF } from "jspdf";
import type {
  JsonPayrollRecord,
  JsonSalaryPaymentRecord,
} from "../stores/json-store";
import { formatPaiseToDecimal, parseMoneyToPaise } from "./calculations";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function formatCurrencyAscii(amount: string): string {
  const paise = parseMoneyToPaise(amount.startsWith("-") ? amount.slice(1) : amount);
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(paise) / 100);
  const prefix = amount.startsWith("-") ? "-" : "";
  return `${prefix}INR ${formatted}`;
}

export function generatePayslipPdfBuffer(
  payroll: JsonPayrollRecord,
  payments: readonly JsonSalaryPaymentRecord[]
): Buffer {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const monthName = MONTH_NAMES[payroll.month - 1] ?? String(payroll.month);
  let y = 16;

  // Header Banner
  doc.setFillColor(42, 28, 20); // Deep espresso brown
  doc.rect(14, y, 182, 22, "F");
  doc.setTextColor(250, 246, 240); // Cream text
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("Excellent Car Seat Cover", 18, y + 9);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(
    `Monthly Salary Payslip - ${monthName} ${payroll.year}`,
    18,
    y + 16
  );
  doc.setFont("helvetica", "bold");
  doc.text(`${payroll.payrollCode} | ${payroll.status}`, 192, y + 12, {
    align: "right",
  });

  y += 28;
  doc.setTextColor(36, 23, 16);

  // Employee Details Box
  doc.setDrawColor(227, 214, 198);
  doc.setFillColor(255, 253, 249);
  doc.rect(14, y, 182, 28, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Employee Details", 18, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(`Employee Name: ${payroll.employeeName}`, 18, y + 13);
  doc.text(`Employee ID: ${payroll.employeeCode}`, 110, y + 13);
  doc.text(`Designation: ${payroll.designation}`, 18, y + 19);
  doc.text(`Payroll Month: ${monthName} ${payroll.year}`, 110, y + 19);
  doc.text(
    `Monthly Salary: ${formatCurrencyAscii(payroll.monthlySalary)}${payroll.isProrated ? " (Prorated)" : ""}`,
    18,
    y + 25
  );
  doc.text(
    `Pay Type: ${payroll.salaryMode ?? "Regular"}   |   Month Days: ${payroll.totalCalendarDays}`,
    110,
    y + 25
  );

  y += 34;

  // Attendance Breakdown Box
  doc.setFillColor(255, 253, 249);
  doc.rect(14, y, 182, 26, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Attendance & Working-Days Breakdown", 18, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Calendar Days: ${payroll.totalCalendarDays}   |   Sundays: ${payroll.sundays}   |   Non-Sunday Holidays: ${payroll.nonSundayHolidays}   |   Working Days: ${payroll.workingDays}`,
    18,
    y + 13
  );
  doc.text(
    `Present: ${payroll.presentDays}   |   Half Days: ${payroll.halfDays}   |   Paid Leave: ${payroll.paidLeaveDays}   |   Unpaid Leave: ${payroll.unpaidLeaveDays}   |   Absent: ${payroll.absentDays}`,
    18,
    y + 19
  );
  doc.setFont("helvetica", "bold");
  doc.text(`Total Payable Days: ${payroll.payableDays}`, 18, y + 24);

  y += 32;

  // Prorated Salary Periods Breakdown (when salary changed mid-month)
  if (payroll.salaryPeriods.length > 0) {
    const boxHeight = 14 + payroll.salaryPeriods.length * 6;
    doc.setFillColor(255, 253, 249);
    doc.rect(14, y, 182, boxHeight, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(
      payroll.isProrated
        ? "Effective-Date Prorated Salary Periods"
        : "Salary Period Calculation",
      18,
      y + 6
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    let rowY = y + 12;
    for (const period of payroll.salaryPeriods) {
      doc.text(
        `${period.startDate} to ${period.endDate}: Rate ${formatCurrencyAscii(period.monthlySalary)} (Daily ${formatCurrencyAscii(period.dailySalary)}) x ${period.payableDays} days = ${formatCurrencyAscii(period.earnedSalary)}`,
        18,
        rowY
      );
      rowY += 6;
    }
    y += boxHeight + 6;
  }

  // Earnings, Deductions & Balances Box
  const hasAdjustments = payroll.adjustmentTotal !== "0.00";
  const summaryHeight = hasAdjustments ? 50 : 44;
  doc.setFillColor(242, 234, 224);
  doc.rect(14, y, 182, summaryHeight, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Salary & Balance Summary", 18, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const labelX = 18;
  const valX = 190;
  let lineY = y + 13;

  doc.text("Earned Salary", labelX, lineY);
  doc.text(formatCurrencyAscii(payroll.earnedSalary), valX, lineY, {
    align: "right",
  });
  lineY += 6;

  doc.text(
    `Advance Deduction (Available: ${formatCurrencyAscii(payroll.availableAdvanceBalance)})`,
    labelX,
    lineY
  );
  doc.text(`- ${formatCurrencyAscii(payroll.advanceDeduction)}`, valX, lineY, {
    align: "right",
  });
  lineY += 6;

  if (hasAdjustments) {
    doc.text("Controlled Post-Finalization Adjustments", labelX, lineY);
    doc.text(formatCurrencyAscii(payroll.adjustmentTotal), valX, lineY, {
      align: "right",
    });
    lineY += 6;
  }

  doc.setFont("helvetica", "bold");
  doc.text("Net Salary Payable", labelX, lineY);
  doc.text(formatCurrencyAscii(payroll.netSalary), valX, lineY, {
    align: "right",
  });
  lineY += 6;

  doc.setFont("helvetica", "normal");
  doc.text("Salary Paid to Date", labelX, lineY);
  doc.text(formatCurrencyAscii(payroll.paidAmount), valX, lineY, {
    align: "right",
  });
  lineY += 6;

  doc.setFont("helvetica", "bold");
  doc.text("Remaining Salary Payable", labelX, lineY);
  doc.text(formatCurrencyAscii(payroll.remainingAmount), valX, lineY, {
    align: "right",
  });

  y += summaryHeight + 6;

  // Salary Payments History
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Salary Payment Transactions", 14, y + 4);
  y += 8;

  if (payments.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No salary payments recorded yet.", 14, y + 4);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Payment ID", 14, y + 4);
    doc.text("Date", 44, y + 4);
    doc.text("Method", 74, y + 4);
    doc.text("Reference", 108, y + 4);
    doc.text("Amount", 190, y + 4, { align: "right" });
    doc.line(14, y + 6, 196, y + 6);
    y += 11;

    doc.setFont("helvetica", "normal");
    for (const payment of payments) {
      if (y > 272) {
        doc.addPage();
        y = 20;
      }
      doc.text(payment.paymentCode, 14, y);
      doc.text(payment.paymentDate, 44, y);
      doc.text(payment.paymentMethod, 74, y);
      doc.text(payment.referenceNumber || "-", 108, y);
      doc.text(formatCurrencyAscii(payment.amount), 190, y, {
        align: "right",
      });
      y += 6;
    }
  }

  // Carry-forward advance notice at bottom
  const availPaise = parseMoneyToPaise(payroll.availableAdvanceBalance);
  const dedPaise = parseMoneyToPaise(payroll.advanceDeduction);
  const carryForward =
    availPaise > dedPaise ? availPaise - dedPaise : 0n;

  doc.setFontSize(8.5);
  doc.setTextColor(110, 90, 75);
  doc.text(
    `Advance Balance Carried Forward: ${formatCurrencyAscii(formatPaiseToDecimal(carryForward))}   |   Generated by Excellent Car Seat Cover ERP`,
    14,
    285
  );

  const arrayBuffer = doc.output("arraybuffer");
  return Buffer.from(arrayBuffer);
}
