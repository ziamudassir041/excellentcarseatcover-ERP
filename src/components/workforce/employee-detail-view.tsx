"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import {
  ArrowLeft,
  CalendarCheck2,
  Download,
  HandCoins,
  History,
  Pencil,
  UserCheck,
  UserMinus,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import type {
  JsonAdvanceRecord,
  JsonAttendanceRecord,
  JsonEmployeeRecord,
  JsonPayrollRecord,
  JsonPayrollSalaryPeriod,
  JsonSalaryHistoryRecord,
  JsonSalaryPaymentRecord,
  SalaryCalculationMode,
} from "@/lib/stores/json-store";
import {
  formatINR,
  type MonthlyAttendanceStats,
  type MonthWorkingDaysSummary,
} from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { EmptyState } from "@/components/erp/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AdvanceStatusBadge,
  AttendanceStatusBadge,
  EmployeeStatusBadge,
  PayrollStatusBadge,
} from "./status-badge";
import { EmployeeFormDialog } from "./employee-form-dialog";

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

interface EmployeeDetailViewProps {
  initialDetails: {
    employee: JsonEmployeeRecord;
    salaryHistory: JsonSalaryHistoryRecord[];
    attendanceHistory: JsonAttendanceRecord[];
    payrollHistory: JsonPayrollRecord[];
    advancesHistory: JsonAdvanceRecord[];
    salaryPayments: JsonSalaryPaymentRecord[];
    financialSummary: {
      totalEarnedInPayrolls: string;
      totalAdvancesReceived: string;
      totalAdvancesDeducted: string;
      outstandingAdvanceBalance: string;
      totalSalaryPaid: string;
      remainingSalaryPayable: string;
    };
    monthOverview: {
      year: number;
      month: number;
      workingDaysSummary: MonthWorkingDaysSummary;
      attendanceSummary: MonthlyAttendanceStats;
      salaryPreview: {
        salaryMode?: SalaryCalculationMode;
        monthlySalary: string;
        workingDays: number;
        dailySalary: string;
        payableDays: number;
        earnedSalary: string;
        isProrated: boolean;
        salaryPeriods: JsonPayrollSalaryPeriod[];
      };
    };
  };
}

export function EmployeeDetailView({
  initialDetails,
}: EmployeeDetailViewProps) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [toggling, setToggling] = useState(false);

  const {
    employee,
    salaryHistory,
    attendanceHistory,
    payrollHistory,
    advancesHistory,
    salaryPayments,
    financialSummary,
    monthOverview,
  } = initialDetails;

  async function handleToggleStatus() {
    setToggling(true);
    const nextStatus = employee.status === "Active" ? "Inactive" : "Active";
    try {
      const response = await fetch(`/api/employees/${employee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error || "Unable to update status");
        return;
      }
      toast.success(`Employee marked ${nextStatus}`);
      router.refresh();
    } catch {
      toast.error("Network error while updating status");
    } finally {
      setToggling(false);
    }
  }

  function changeOverviewPeriod(nextYear: number, nextMonth: number) {
    router.push(
      `/employees/${employee.id}?year=${nextYear}&month=${nextMonth}`
    );
  }

  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from(
    new Set([currentYear - 1, currentYear, currentYear + 1, monthOverview.year])
  ).sort((a, b) => a - b);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${employee.fullName} (${employee.employeeCode})`}
        description={`${employee.designation} · Joined ${employee.joiningDate}`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/employees">
                <ArrowLeft className="size-4" />
                Back to Employees
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" />
              Edit Profile
            </Button>
            <Button
              variant={employee.status === "Active" ? "outline" : "default"}
              disabled={toggling}
              onClick={() => void handleToggleStatus()}
            >
              {employee.status === "Active" ? (
                <>
                  <UserMinus className="size-4" />
                  Deactivate
                </>
              ) : (
                <>
                  <UserCheck className="size-4" />
                  Activate
                </>
              )}
            </Button>
          </>
        }
      />

      {/* Financial & Payroll Overview Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Payroll Earned
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold">
            {formatINR(financialSummary.totalEarnedInPayrolls)}
          </CardContent>
        </Card>
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Advances Received
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold">
            {formatINR(financialSummary.totalAdvancesReceived)}
          </CardContent>
        </Card>
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Advances Deducted
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold">
            {formatINR(financialSummary.totalAdvancesDeducted)}
          </CardContent>
        </Card>
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Outstanding Advance
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold text-warning">
            {formatINR(financialSummary.outstandingAdvanceBalance)}
          </CardContent>
        </Card>
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Salary Paid
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold text-success">
            {formatINR(financialSummary.totalSalaryPaid)}
          </CardContent>
        </Card>
        <Card className="py-3 gap-1">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-[11px] uppercase text-muted-foreground">
              Remaining Payable
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-base font-semibold text-primary">
            {formatINR(financialSummary.remainingSalaryPayable)}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Employee Profile</CardTitle>
              <EmployeeStatusBadge status={employee.status} />
            </div>
            <CardDescription>
              HR profile (separate from ERP login credentials).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Employee ID</span>
              <span className="font-mono font-semibold text-primary">
                {employee.employeeCode}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Phone</span>
              <span>{employee.phone}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Designation</span>
              <span>{employee.designation}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Joining Date</span>
              <span>{employee.joiningDate}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Current Salary</span>
              <span className="font-semibold">
                {formatINR(employee.monthlySalary)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Payment Method</span>
              <span>{employee.paymentMethod}</span>
            </div>
            <div className="space-y-1 border-b border-border pb-2">
              <span className="text-muted-foreground">Address</span>
              <p className="text-foreground">{employee.address}</p>
            </div>
            <div className="space-y-1">
              <span className="text-muted-foreground">Notes</span>
              <p className="text-foreground">
                {employee.notes || "No additional notes."}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <Wallet className="size-4 text-primary" />
                Monthly Salary Calculation (
                {MONTH_NAMES[monthOverview.month - 1]} {monthOverview.year})
                <Badge variant="outline">
                  {monthOverview.salaryPreview.salaryMode ??
                    employee.salaryMode ??
                    "Regular"}
                </Badge>
                {monthOverview.salaryPreview.isProrated ? (
                  <Badge variant="warning">Prorated</Badge>
                ) : null}
              </CardTitle>
              <CardDescription>
                {(monthOverview.salaryPreview.salaryMode ??
                  employee.salaryMode ??
                  "Regular") === "Regular"
                  ? `Regular (Full Month: ${monthOverview.workingDaysSummary.totalCalendarDays} calendar days including Sundays & holidays, deducting only Absent / Unpaid Leave).`
                  : `Irregular (Daily = Monthly Salary ÷ ${monthOverview.workingDaysSummary.totalCalendarDays} days × Present Days only).`}
              </CardDescription>
            </div>

            <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:items-center">
              <Select
                value={String(monthOverview.month)}
                onValueChange={(v) =>
                  changeOverviewPeriod(
                    monthOverview.year,
                    Number.parseInt(v, 10)
                  )
                }
              >
                <SelectTrigger className="w-full sm:w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTH_NAMES.map((label, idx) => (
                    <SelectItem key={label} value={String(idx + 1)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={String(monthOverview.year)}
                onValueChange={(v) =>
                  changeOverviewPeriod(
                    Number.parseInt(v, 10),
                    monthOverview.month
                  )
                }
              >
                <SelectTrigger className="w-full sm:w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {yearOptions.map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">Working Days</p>
                <p className="mt-1 text-lg font-semibold">
                  {monthOverview.workingDaysSummary.workingDays}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">Payable Days</p>
                <p className="mt-1 text-lg font-semibold">
                  {monthOverview.salaryPreview.payableDays}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">Daily Salary</p>
                <p className="mt-1 text-lg font-semibold">
                  {formatINR(monthOverview.salaryPreview.dailySalary)}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/60 p-3">
                <p className="text-xs text-muted-foreground">
                  Earned Salary
                </p>
                <p className="mt-1 text-lg font-semibold text-primary">
                  {formatINR(monthOverview.salaryPreview.earnedSalary)}
                </p>
              </div>
            </div>

            {monthOverview.salaryPreview.salaryPeriods.length > 1 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Monthly Rate</TableHead>
                    <TableHead>Payable</TableHead>
                    <TableHead>Earned</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monthOverview.salaryPreview.salaryPeriods.map((period) => (
                    <TableRow key={`${period.startDate}-${period.endDate}`}>
                      <TableCell className="font-mono text-xs">
                        {period.startDate} → {period.endDate}
                      </TableCell>
                      <TableCell className="text-xs">
                        {formatINR(period.monthlySalary)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {period.payableDays}
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {formatINR(period.earnedSalary)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : null}

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
              <div className="rounded border border-border px-2.5 py-2">
                <span className="text-muted-foreground">Present:</span>{" "}
                <strong className="text-foreground">
                  {monthOverview.attendanceSummary.presentDays}
                </strong>
              </div>
              <div className="rounded border border-border px-2.5 py-2">
                <span className="text-muted-foreground">Half Day:</span>{" "}
                <strong className="text-foreground">
                  {monthOverview.attendanceSummary.halfDays}
                </strong>
              </div>
              <div className="rounded border border-border px-2.5 py-2">
                <span className="text-muted-foreground">Paid Leave:</span>{" "}
                <strong className="text-foreground">
                  {monthOverview.attendanceSummary.paidLeaveDays}
                </strong>
              </div>
              <div className="rounded border border-border px-2.5 py-2">
                <span className="text-muted-foreground">Unpaid Leave:</span>{" "}
                <strong className="text-foreground">
                  {monthOverview.attendanceSummary.unpaidLeaveDays}
                </strong>
              </div>
              <div className="rounded border border-border px-2.5 py-2">
                <span className="text-muted-foreground">Absent:</span>{" "}
                <strong className="text-foreground">
                  {monthOverview.attendanceSummary.absentDays}
                </strong>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Payroll History & Advances/Payments */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Wallet className="size-4 text-primary" />
                Payroll History
              </CardTitle>
              <CardDescription>
                Monthly generated payroll records and payslips.
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/payroll">Open Payroll</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {payrollHistory.length === 0 ? (
              <EmptyState
                icon={Wallet}
                title="No payrolls generated yet"
                description="Generate monthly payroll from the Salary & Payroll module."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Earned</TableHead>
                    <TableHead>Adv Ded</TableHead>
                    <TableHead>Net</TableHead>
                    <TableHead>Remaining</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">PDF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payrollHistory.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono text-xs">
                        {p.periodKey}
                      </TableCell>
                      <TableCell className="text-xs">
                        {formatINR(p.earnedSalary)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {formatINR(p.advanceDeduction)}
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {formatINR(p.netSalary)}
                      </TableCell>
                      <TableCell className="text-xs font-semibold text-primary">
                        {formatINR(p.remainingAmount)}
                      </TableCell>
                      <TableCell>
                        <PayrollStatusBadge status={p.status} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant="ghost">
                          <a href={`/api/payroll/${p.id}/payslip`} download>
                            <Download className="size-3.5" />
                          </a>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <HandCoins className="size-4 text-primary" />
                Advances &amp; Salary Payments
              </CardTitle>
              <CardDescription>
                Separate history of advance disbursements and salary payouts.
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/advances">Open Advances</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Advances ({advancesHistory.length})
              </p>
              {advancesHistory.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No advances issued to this employee.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Amount</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {advancesHistory.map((adv) => (
                      <TableRow key={adv.id}>
                        <TableCell className="font-mono text-xs">
                          {adv.advanceCode}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {adv.advanceDate}
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {formatINR(adv.amount)}
                        </TableCell>
                        <TableCell>
                          <AdvanceStatusBadge status={adv.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Salary Payments ({salaryPayments.length})
              </p>
              {salaryPayments.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No salary payments recorded yet.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {salaryPayments.map((sp) => (
                      <TableRow key={sp.id}>
                        <TableCell className="font-mono text-xs">
                          {sp.paymentCode}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {sp.paymentDate}
                        </TableCell>
                        <TableCell className="text-xs">
                          {sp.paymentMethod}
                        </TableCell>
                        <TableCell className="text-xs font-semibold text-success">
                          {formatINR(sp.amount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="size-4 text-primary" />
              Monthly Salary Revisions
            </CardTitle>
            <CardDescription>
              Historical salary revisions logged automatically whenever monthly salary changes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {salaryHistory.length === 0 ? (
              <EmptyState
                icon={History}
                title="No salary records"
                description="Salary revisions will appear here."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Effective</TableHead>
                    <TableHead>Previous</TableHead>
                    <TableHead>New Salary</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {salaryHistory.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap text-xs">
                        {item.effectiveDate}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {item.previousSalary
                          ? formatINR(item.previousSalary)
                          : "—"}
                      </TableCell>
                      <TableCell className="font-medium whitespace-nowrap">
                        {formatINR(item.newSalary)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {item.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarCheck2 className="size-4 text-primary" />
              Attendance History
            </CardTitle>
            <CardDescription>
              Recent daily attendance marks recorded for {employee.fullName}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {attendanceHistory.length === 0 ? (
              <EmptyState
                icon={CalendarCheck2}
                title="No attendance recorded yet"
                description="Mark attendance from the Attendance module to see this employee's daily history."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Notes</TableHead>
                    <TableHead>Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attendanceHistory.slice(0, 31).map((record) => (
                    <TableRow key={record.id}>
                      <TableCell className="font-mono text-xs whitespace-nowrap">
                        {record.date}
                      </TableCell>
                      <TableCell>
                        <AttendanceStatusBadge status={record.status} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {record.notes || "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {format(new Date(record.updatedAt), "dd MMM, HH:mm")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <EmployeeFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        employee={employee}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
