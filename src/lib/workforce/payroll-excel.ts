import ExcelJS from "exceljs";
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

function moneyAsNumber(decimalString: string): number {
  return Number.parseFloat(decimalString);
}

export async function generatePayrollExcelBuffer(params: {
  payrolls: readonly JsonPayrollRecord[];
  payments: readonly JsonSalaryPaymentRecord[];
  year: number;
  month: number;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Excellent Car Seat Cover ERP";
  workbook.created = new Date();

  const monthName = MONTH_NAMES[params.month - 1] ?? String(params.month);

  const sheet = workbook.addWorksheet("Payroll Summary");
  sheet.addRow([
    `Excellent Car Seat Cover ERP - Monthly Payroll Report (${monthName} ${params.year})`,
  ]);
  sheet.getRow(1).font = { bold: true, size: 13 };
  sheet.addRow([]);

  const headerRow = sheet.addRow([
    "Payroll Code",
    "Employee ID",
    "Employee Name",
    "Designation",
    "Pay Type",
    "Monthly Salary (INR)",
    "Prorated",
    "Working Days",
    "Present",
    "Half Days",
    "Paid Leave",
    "Absent / Unpaid",
    "Payable Days",
    "Earned Salary (INR)",
    "Advance (INR)",
    "Adjustments (INR)",
    "Net Salary (INR)",
    "Paid Amount (INR)",
    "Remaining (INR)",
    "Status",
  ]);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFEFE7DB" },
    };
  });

  let totalEarned = 0n;
  let totalDeduction = 0n;
  let totalNet = 0n;
  let totalPaid = 0n;
  let totalRemaining = 0n;

  for (const p of params.payrolls) {
    totalEarned += parseMoneyToPaise(p.earnedSalary);
    totalDeduction += parseMoneyToPaise(p.advanceDeduction);
    totalNet += parseMoneyToPaise(p.netSalary);
    totalPaid += parseMoneyToPaise(p.paidAmount);
    totalRemaining += parseMoneyToPaise(p.remainingAmount);

    sheet.addRow([
      p.payrollCode,
      p.employeeCode,
      p.employeeName,
      p.designation,
      p.salaryMode ?? "Regular",
      moneyAsNumber(p.monthlySalary),
      p.isProrated ? "Yes" : "No",
      p.workingDays,
      p.presentDays,
      p.halfDays,
      p.paidLeaveDays,
      p.absentDays + p.unpaidLeaveDays,
      p.payableDays,
      moneyAsNumber(p.earnedSalary),
      moneyAsNumber(p.advanceDeduction),
      moneyAsNumber(p.adjustmentTotal),
      moneyAsNumber(p.netSalary),
      moneyAsNumber(p.paidAmount),
      moneyAsNumber(p.remainingAmount),
      p.status,
    ]);
  }

  const totalsRow = sheet.addRow([
    "TOTAL",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    moneyAsNumber(formatPaiseToDecimal(totalEarned)),
    moneyAsNumber(formatPaiseToDecimal(totalDeduction)),
    "",
    moneyAsNumber(formatPaiseToDecimal(totalNet)),
    moneyAsNumber(formatPaiseToDecimal(totalPaid)),
    moneyAsNumber(formatPaiseToDecimal(totalRemaining)),
    "",
  ]);
  totalsRow.font = { bold: true };

  sheet.columns.forEach((col) => {
    col.width = 16;
  });

  // Second sheet: Salary Payment Transactions
  const paymentsSheet = workbook.addWorksheet("Salary Payments");
  paymentsSheet.addRow([
    `Salary Payments - ${monthName} ${params.year}`,
  ]);
  paymentsSheet.getRow(1).font = { bold: true, size: 12 };
  paymentsSheet.addRow([]);
  const pHeader = paymentsSheet.addRow([
    "Payment Code",
    "Payroll Code",
    "Employee ID",
    "Employee Name",
    "Payment Date",
    "Method",
    "Reference",
    "Amount (INR)",
    "Notes",
  ]);
  pHeader.font = { bold: true };

  const payrollById = new Map(params.payrolls.map((p) => [p.id, p]));
  for (const sp of params.payments) {
    const p = payrollById.get(sp.payrollId);
    paymentsSheet.addRow([
      sp.paymentCode,
      p?.payrollCode ?? "",
      p?.employeeCode ?? "",
      p?.employeeName ?? "",
      sp.paymentDate,
      sp.paymentMethod,
      sp.referenceNumber || "-",
      moneyAsNumber(sp.amount),
      sp.notes,
    ]);
  }
  paymentsSheet.columns.forEach((col) => {
    col.width = 18;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
