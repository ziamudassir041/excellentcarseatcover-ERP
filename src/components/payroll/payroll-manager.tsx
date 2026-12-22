"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  HandCoins,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import type {
  CashTransferMethod,
  EmployeeStatus,
  JsonPayrollAdjustmentRecord,
  JsonPayrollRecord,
  JsonSalaryPaymentRecord,
  PayrollAdjustmentType,
  PayrollStatus,
  SalaryCalculationMode,
} from "@/lib/stores/json-store";
import { cn } from "@/lib/utils";
import {
  CASH_TRANSFER_METHODS,
  PAYROLL_STATUSES,
  SALARY_CALCULATION_MODES,
} from "@/lib/validators/payroll";
import {
  formatINR,
  formatPaiseToDecimal,
  getTodayIsoDate,
  parseMoneyToPaise,
} from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { StatCard } from "@/components/erp/stat-card";
import { EmptyState } from "@/components/erp/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { PayrollStatusBadge } from "@/components/workforce/status-badge";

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

export interface EnrichedPayrollRow extends JsonPayrollRecord {
  payments: JsonSalaryPaymentRecord[];
  adjustments: JsonPayrollAdjustmentRecord[];
}

export interface PayrollsPayload {
  year: number;
  month: number;
  periodKey: string;
  payrolls: EnrichedPayrollRow[];
  summary: {
    totalEmployees: number;
    totalEarnedSalary: string;
    totalAdvancesDeducted: string;
    totalSalaryPaid: string;
    totalRemainingPayable: string;
    missingEligibleCount: number;
  };
  eligibleEmployees: Array<{
    id: string;
    employeeCode: string;
    fullName: string;
    status: EmployeeStatus;
    hasPayroll: boolean;
  }>;
}

interface PayrollManagerProps {
  initialYear: number;
  initialMonth: number;
  initialData: PayrollsPayload;
}

export function PayrollManager({
  initialYear,
  initialMonth,
  initialData,
}: PayrollManagerProps) {
  const [data, setData] = useState<PayrollsPayload>(initialData);
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | PayrollStatus>(
    "All"
  );
  const [generating, setGenerating] = useState(false);
  const [switchingModeId, setSwitchingModeId] = useState<string | null>(null);

  // Review / Finalize Dialog
  const [reviewPayroll, setReviewPayroll] = useState<EnrichedPayrollRow | null>(
    null
  );
  const [deductionInput, setDeductionInput] = useState("0.00");
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // Payment Dialog
  const [paymentPayroll, setPaymentPayroll] =
    useState<EnrichedPayrollRow | null>(null);
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDate());
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] =
    useState<CashTransferMethod>("Cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);

  // Controlled Adjustment Dialog
  const [adjustPayroll, setAdjustPayroll] = useState<EnrichedPayrollRow | null>(
    null
  );
  const [adjustType, setAdjustType] = useState<PayrollAdjustmentType>(
    "Earnings Adjustment"
  );
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustNewDeduction, setAdjustNewDeduction] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);

  const fetchPayrolls = useCallback(
    async (
      nextYear = year,
      nextMonth = month,
      nextSearch = search,
      nextStatus = statusFilter
    ) => {
      try {
        const params = new URLSearchParams({
          year: String(nextYear),
          month: String(nextMonth),
          status: nextStatus,
        });
        if (nextSearch.trim()) params.set("search", nextSearch.trim());
        const res = await fetch(`/api/payroll?${params.toString()}`);
        if (!res.ok) throw new Error("Failed");
        const json = (await res.json()) as PayrollsPayload;
        setData(json);
      } catch {
        toast.error("Unable to load payroll records");
      }
    },
    [year, month, search, statusFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPayrolls(year, month, search, statusFilter);
    }, 180);
    return () => clearTimeout(timer);
  }, [year, month, search, statusFilter, fetchPayrolls]);

  async function handleGenerateAll() {
    setGenerating(true);
    try {
      const res = await fetch("/api/payroll/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, month }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to generate monthly payroll");
        return;
      }
      toast.success(`Generated ${json.generatedCount} payroll(s)`);
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while generating payroll");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSalaryModeChange(
    payroll: EnrichedPayrollRow,
    nextMode: SalaryCalculationMode
  ) {
    const currentMode: SalaryCalculationMode = payroll.salaryMode ?? "Regular";
    if (currentMode === nextMode) return;

    if (payroll.status !== "Draft" && payroll.status !== "Under Review") {
      toast.info(
        "Payroll is finalized. Click Adjust → Finalization Reversal first to switch Regular / Irregular."
      );
      return;
    }

    setSwitchingModeId(payroll.id);
    try {
      const res = await fetch(`/api/payroll/${payroll.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "setSalaryMode",
          salaryMode: nextMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to update salary mode");
        return;
      }

      if (reviewPayroll?.id === payroll.id) {
        setReviewPayroll({
          ...json.payroll,
          payments: reviewPayroll.payments,
          adjustments: reviewPayroll.adjustments,
        });
        setDeductionInput(json.payroll.advanceDeduction);
      }

      toast.success(
        `${payroll.employeeName} switched to ${nextMode} (${nextMode === "Regular" ? "Full Month" : "Per Day × Present"})`
      );
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while changing salary mode");
    } finally {
      setSwitchingModeId(null);
    }
  }

  function openReviewDialog(payroll: EnrichedPayrollRow) {
    setReviewPayroll(payroll);
    setDeductionInput(payroll.advanceDeduction);
    setReviewNotes(payroll.reviewNotes);
  }

  async function submitReviewAction(
    action: "review" | "recalculate" | "finalize"
  ) {
    if (!reviewPayroll) return;
    setReviewSubmitting(true);
    try {
      const payload =
        action === "recalculate"
          ? { action: "recalculate" }
          : {
              action,
              advanceDeduction: deductionInput,
              reviewNotes,
            };
      const res = await fetch(`/api/payroll/${reviewPayroll.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to update payroll");
        return;
      }

      if (action === "recalculate") {
        toast.success("Recalculated payroll from attendance and holidays");
        setReviewPayroll({
          ...json.payroll,
          payments: reviewPayroll.payments,
          adjustments: reviewPayroll.adjustments,
        });
        setDeductionInput(json.payroll.advanceDeduction);
      } else if (action === "finalize") {
        toast.success(
          `Payroll ${reviewPayroll.payrollCode} finalized and snapshot locked`
        );
        setReviewPayroll(null);
      } else {
        toast.success("Payroll review saved");
        setReviewPayroll(null);
      }
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while updating payroll");
    } finally {
      setReviewSubmitting(false);
    }
  }

  function openPaymentDialog(payroll: EnrichedPayrollRow) {
    setPaymentPayroll(payroll);
    setPaymentDate(getTodayIsoDate());
    setPaymentAmount(payroll.remainingAmount);
    setPaymentMethod("Cash");
    setPaymentRef("");
    setPaymentNotes("");
  }

  async function submitSalaryPayment() {
    if (!paymentPayroll) return;
    setPaymentSubmitting(true);
    try {
      const res = await fetch("/api/salary-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payrollId: paymentPayroll.id,
          paymentDate,
          amount: paymentAmount,
          paymentMethod,
          referenceNumber: paymentRef,
          notes: paymentNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to record salary payment");
        return;
      }
      toast.success(
        `Payment ${json.payment.paymentCode} recorded. Status: ${json.payroll.status}`
      );
      setPaymentPayroll(null);
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while recording salary payment");
    } finally {
      setPaymentSubmitting(false);
    }
  }

  function openAdjustDialog(payroll: EnrichedPayrollRow) {
    setAdjustPayroll(payroll);
    setAdjustType("Earnings Adjustment");
    setAdjustDelta("");
    setAdjustNewDeduction(payroll.advanceDeduction);
    setAdjustReason("");
  }

  async function submitControlledAdjustment() {
    if (!adjustPayroll) return;
    setAdjustSubmitting(true);
    try {
      const payload =
        adjustType === "Finalization Reversal"
          ? { adjustmentType: adjustType, reason: adjustReason }
          : adjustType === "Earnings Adjustment"
            ? {
                adjustmentType: adjustType,
                amountDelta: adjustDelta,
                reason: adjustReason,
              }
            : {
                adjustmentType: adjustType,
                newAdvanceDeduction: adjustNewDeduction,
                reason: adjustReason,
              };

      const res = await fetch(`/api/payroll/${adjustPayroll.id}/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Adjustment rejected");
        return;
      }
      toast.success(`Controlled adjustment saved for ${adjustPayroll.payrollCode}`);
      setAdjustPayroll(null);
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while applying adjustment");
    } finally {
      setAdjustSubmitting(false);
    }
  }

  function applyMaxAdvanceDeduction() {
    if (!reviewPayroll) return;
    const avail = parseMoneyToPaise(reviewPayroll.availableAdvanceBalance);
    const earned = parseMoneyToPaise(reviewPayroll.earnedSalary);
    const maxPaise = avail < earned ? avail : earned;
    setDeductionInput(formatPaiseToDecimal(maxPaise));
  }

  function getPreviewNetSalary(): string {
    if (!reviewPayroll) return "0.00";
    try {
      const earned = parseMoneyToPaise(reviewPayroll.earnedSalary);
      const ded = parseMoneyToPaise(deductionInput || "0");
      if (ded > earned) return "0.00";
      return formatPaiseToDecimal(earned - ded);
    } catch {
      return reviewPayroll.netSalary;
    }
  }

  const yearOptions = [initialYear - 1, initialYear, initialYear + 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Salary & Payroll Management"
        description="Generate monthly payrolls from attendance and holidays, confirm advance deductions, lock finalized snapshots, and record salary payments."
        actions={
          <>
            <Button asChild variant="outline">
              <a
                href={`/api/payroll/export?year=${year}&month=${month}`}
                download
              >
                <FileSpreadsheet className="size-4" />
                Export Excel (.xlsx)
              </a>
            </Button>
            <Button
              onClick={() => void handleGenerateAll()}
              disabled={generating || data.summary.missingEligibleCount === 0}
            >
              {generating ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Plus className="size-4" />
                  Generate Payroll ({data.summary.missingEligibleCount} Eligible)
                </>
              )}
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          title="Payroll Employees"
          value={data.summary.totalEmployees}
          subtitle={`${MONTH_NAMES[month - 1]} ${year}`}
          icon={Users}
        />
        <StatCard
          title="Total Earned Salary"
          value={formatINR(data.summary.totalEarnedSalary)}
          subtitle="Before advance deductions"
          icon={Wallet}
        />
        <StatCard
          title="Advances Deducted"
          value={formatINR(data.summary.totalAdvancesDeducted)}
          subtitle="Total advances deducted in period"
          icon={HandCoins}
        />
        <StatCard
          title="Total Salary Paid"
          value={formatINR(data.summary.totalSalaryPaid)}
          subtitle="Settled payments"
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          title="Remaining Payable"
          value={formatINR(data.summary.totalRemainingPayable)}
          subtitle="Pending net disbursement"
          icon={Wallet}
          tone="warning"
        />
      </div>

      <Card>
        <CardHeader className="gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="text-base">
              Monthly Payroll Register — {MONTH_NAMES[month - 1]} {year}
            </CardTitle>
              <CardDescription>
                Advance balances are fetched automatically from Advance Payments and deducted from Net Salary (up to Earned Salary). Review or adjust before finalizing.
              </CardDescription>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Select
              value={String(month)}
              onValueChange={(v) => setMonth(Number.parseInt(v, 10))}
            >
              <SelectTrigger className="w-full sm:w-36">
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
              value={String(year)}
              onValueChange={(v) => setYear(Number.parseInt(v, 10))}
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

            <div className="relative col-span-2 w-full sm:w-52">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee..."
                className="pl-9"
              />
            </div>

            <div className="col-span-2 sm:w-auto">
              <Select
                value={statusFilter}
                onValueChange={(v) => setStatusFilter(v as "All" | PayrollStatus)}
              >
                <SelectTrigger className="w-full sm:w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Statuses</SelectItem>
                  {PAYROLL_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {data.payrolls.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title={`No payrolls generated for ${MONTH_NAMES[month - 1]} ${year}`}
              description="Generate monthly payrolls from attendance, holiday, and historical salary records."
              action={
                data.summary.missingEligibleCount > 0 ? (
                  <Button
                    onClick={() => void handleGenerateAll()}
                    disabled={generating}
                  >
                    <Plus className="size-4" />
                    Generate Payroll ({data.summary.missingEligibleCount} Eligible)
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div>
              {/* Mobile Payroll Cards (<768px) */}
              <div className="space-y-3 md:hidden">
                {data.payrolls.map((p) => {
                  const isEditable =
                    p.status === "Draft" || p.status === "Under Review";
                  const canPay =
                    p.status === "Finalized" || p.status === "Partially Paid";
                  const salaryMode: SalaryCalculationMode =
                    p.salaryMode ?? "Regular";
                  const isSwitching = switchingModeId === p.id;

                  return (
                    <div
                      key={p.id}
                      className="rounded-lg border border-border bg-background/60 p-3.5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/employees/${p.employeeId}`}
                            className="font-semibold text-foreground hover:text-primary hover:underline block truncate"
                          >
                            {p.employeeName}
                          </Link>
                          <p className="font-mono text-xs text-muted-foreground">
                            {p.employeeCode} · {p.payrollCode}
                          </p>
                        </div>
                        <PayrollStatusBadge status={p.status} />
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
                        <span className="text-muted-foreground font-medium">
                          Salary Mode
                        </span>
                        <div
                          className="inline-flex rounded-md border border-border bg-secondary/60 p-0.5"
                          role="group"
                          aria-label={`Salary mode for ${p.employeeName}`}
                        >
                          {SALARY_CALCULATION_MODES.map((modeOption) => (
                            <button
                              key={modeOption}
                              type="button"
                              disabled={isSwitching}
                              onClick={() =>
                                void handleSalaryModeChange(p, modeOption)
                              }
                              className={cn(
                                "rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60",
                                salaryMode === modeOption
                                  ? "bg-primary text-primary-foreground shadow-xs"
                                  : "text-muted-foreground hover:text-foreground",
                                !isEditable && salaryMode !== modeOption
                                  ? "opacity-50"
                                  : ""
                              )}
                            >
                              {modeOption}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-card p-2.5 text-xs">
                        <div>
                          <span className="text-muted-foreground">
                            Monthly Rate
                          </span>
                          <p className="font-medium text-foreground">
                            {formatINR(p.monthlySalary)}
                            {p.isProrated ? " (Prorated)" : ""}
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">
                            {salaryMode === "Irregular"
                              ? "Present / Month Days"
                              : "Payable / Month Days"}
                          </span>
                          <p className="font-medium text-foreground">
                            {p.payableDays} / {p.totalCalendarDays} d
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">
                            Earned Salary
                          </span>
                          <p className="font-medium text-foreground">
                            {formatINR(p.earnedSalary)}
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Advance</span>
                          <p className="font-medium text-foreground">
                            {formatINR(p.advanceDeduction)}
                            {p.availableAdvanceBalance !==
                            p.advanceDeduction ? (
                              <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                                (of {formatINR(p.availableAdvanceBalance)})
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">
                            Net Salary
                          </span>
                          <p className="font-semibold text-foreground">
                            {formatINR(p.netSalary)}
                          </p>
                        </div>
                        <div>
                          <span className="text-muted-foreground">
                            Remaining
                          </span>
                          <p className="font-semibold text-primary">
                            {formatINR(p.remainingAmount)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {isEditable ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1"
                            onClick={() => openReviewDialog(p)}
                          >
                            Review / Finalize
                          </Button>
                        ) : (
                          <>
                            {canPay ? (
                              <Button
                                size="sm"
                                className="flex-1"
                                onClick={() => openPaymentDialog(p)}
                              >
                                Record Payment
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openAdjustDialog(p)}
                              title="Controlled post-finalization adjustment"
                            >
                              <SlidersHorizontal className="size-3.5" />
                              Adjust
                            </Button>
                          </>
                        )}
                        <Button asChild size="sm" variant="outline">
                          <a
                            href={`/api/payroll/${p.id}/payslip`}
                            download
                            title="Download PDF Payslip"
                          >
                            <Download className="size-3.5" />
                            PDF
                          </a>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Register Table (>=768px) */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee ID</TableHead>
                      <TableHead>Employee Name</TableHead>
                      <TableHead>Pay Type</TableHead>
                      <TableHead>Monthly Salary</TableHead>
                      <TableHead>Working</TableHead>
                      <TableHead>Present</TableHead>
                      <TableHead>Absent/Unpaid</TableHead>
                      <TableHead>Payable</TableHead>
                      <TableHead>Earned Salary</TableHead>
                      <TableHead>Advance</TableHead>
                      <TableHead>Net Salary</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Remaining</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.payrolls.map((p) => {
                      const isEditable =
                        p.status === "Draft" || p.status === "Under Review";
                      const canPay =
                        p.status === "Finalized" ||
                        p.status === "Partially Paid";
                      const salaryMode: SalaryCalculationMode =
                        p.salaryMode ?? "Regular";
                      const isSwitching = switchingModeId === p.id;

                      return (
                        <TableRow key={p.id}>
                          <TableCell className="font-mono text-xs font-semibold text-primary whitespace-nowrap">
                            {p.employeeCode}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Link
                              href={`/employees/${p.employeeId}`}
                              className="font-medium hover:text-primary hover:underline"
                            >
                              {p.employeeName}
                            </Link>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {p.payrollCode}
                            </p>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div
                              className="inline-flex rounded-md border border-border bg-secondary/60 p-0.5"
                              role="group"
                              aria-label={`Salary mode for ${p.employeeName}`}
                            >
                              {SALARY_CALCULATION_MODES.map((modeOption) => (
                                <button
                                  key={modeOption}
                                  type="button"
                                  disabled={isSwitching}
                                  title={
                                    isEditable
                                      ? modeOption === "Regular"
                                        ? "Full month salary including Sundays & holidays (deducts only Absent / Unpaid)"
                                        : "Monthly salary ÷ total days in month × Present days"
                                      : "Unlock finalized payroll via Adjust → Finalization Reversal to switch mode"
                                  }
                                  onClick={() =>
                                    void handleSalaryModeChange(p, modeOption)
                                  }
                                  className={cn(
                                    "rounded px-2 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60",
                                    salaryMode === modeOption
                                      ? "bg-primary text-primary-foreground shadow-xs"
                                      : "text-muted-foreground hover:text-foreground",
                                    !isEditable && salaryMode !== modeOption
                                      ? "opacity-50"
                                      : ""
                                  )}
                                >
                                  {modeOption}
                                </button>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {formatINR(p.monthlySalary)}
                            {p.isProrated ? (
                              <Badge
                                variant="warning"
                                className="ml-1 text-[10px]"
                              >
                                Prorated
                              </Badge>
                            ) : null}
                          </TableCell>
                          <TableCell>{p.workingDays}</TableCell>
                          <TableCell>{p.presentDays}</TableCell>
                          <TableCell>
                            {p.absentDays + p.unpaidLeaveDays}
                          </TableCell>
                          <TableCell className="font-medium">
                            {p.payableDays}
                          </TableCell>
                          <TableCell className="font-medium whitespace-nowrap">
                            {formatINR(p.earnedSalary)}
                            <p className="text-[11px] font-normal text-muted-foreground">
                              {salaryMode === "Irregular"
                                ? `${formatINR(p.dailySalary)}/day × ${p.presentDays}d`
                                : p.absentDays +
                                      p.unpaidLeaveDays +
                                      p.halfDays ===
                                    0
                                  ? "Full month"
                                  : `${formatINR(p.dailySalary)}/day × ${p.payableDays}d`}
                            </p>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <span className="font-medium text-foreground">
                              {formatINR(p.advanceDeduction)}
                            </span>
                            {p.availableAdvanceBalance !==
                            p.advanceDeduction ? (
                              <p className="text-[11px] text-muted-foreground">
                                Taken: {formatINR(p.availableAdvanceBalance)}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="font-semibold text-foreground whitespace-nowrap">
                            {formatINR(p.netSalary)}
                            {p.adjustmentTotal !== "0.00" ? (
                              <p className="text-[11px] font-normal text-muted-foreground">
                                Adj: {p.adjustmentTotal}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {formatINR(p.paidAmount)}
                          </TableCell>
                          <TableCell className="font-semibold text-primary whitespace-nowrap">
                            {formatINR(p.remainingAmount)}
                          </TableCell>
                          <TableCell>
                            <PayrollStatusBadge status={p.status} />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {isEditable ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openReviewDialog(p)}
                                >
                                  Review / Finalize
                                </Button>
                              ) : (
                                <>
                                  {canPay ? (
                                    <Button
                                      size="sm"
                                      onClick={() => openPaymentDialog(p)}
                                    >
                                      Record Payment
                                    </Button>
                                  ) : null}
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openAdjustDialog(p)}
                                    title="Controlled post-finalization adjustment"
                                  >
                                    <SlidersHorizontal className="size-3.5" />
                                    Adjust
                                  </Button>
                                </>
                              )}
                              <Button asChild size="sm" variant="ghost">
                                <a
                                  href={`/api/payroll/${p.id}/payslip`}
                                  download
                                  title="Download PDF Payslip"
                                >
                                  <Download className="size-3.5" />
                                  PDF
                                </a>
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Review & Finalize Dialog */}
      <Dialog
        open={Boolean(reviewPayroll)}
        onOpenChange={(open) => {
          if (!open) setReviewPayroll(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Review Payroll — {reviewPayroll?.employeeName} (
              {reviewPayroll?.payrollCode})
            </DialogTitle>
            <DialogDescription>
              Confirm attendance calculation and set advance deduction before finalizing and locking this payroll snapshot.
            </DialogDescription>
          </DialogHeader>

          {reviewPayroll ? (
            <div className="space-y-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2">
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Pay Type:{" "}
                    {reviewPayroll.salaryMode ?? "Regular"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {(reviewPayroll.salaryMode ?? "Regular") === "Regular"
                      ? "Full month including Sundays & holidays (deducts only Absent / Unpaid)"
                      : `Daily Salary (${formatINR(reviewPayroll.dailySalary)}) × Present Days (${reviewPayroll.presentDays})`}
                  </p>
                </div>
                <div className="inline-flex rounded-md border border-border bg-card p-0.5">
                  {SALARY_CALCULATION_MODES.map((modeOption) => (
                    <button
                      key={modeOption}
                      type="button"
                      disabled={switchingModeId === reviewPayroll.id}
                      onClick={() =>
                        void handleSalaryModeChange(reviewPayroll, modeOption)
                      }
                      className={cn(
                        "rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                        (reviewPayroll.salaryMode ?? "Regular") === modeOption
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {modeOption}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-background/70 p-3 sm:grid-cols-4">
                <div>
                  <span className="text-xs text-muted-foreground">
                    Month Days
                  </span>
                  <p className="font-semibold">
                    {reviewPayroll.totalCalendarDays}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Payable Days
                  </span>
                  <p className="font-semibold">{reviewPayroll.payableDays}</p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Earned Salary
                  </span>
                  <p className="font-semibold text-primary">
                    {formatINR(reviewPayroll.earnedSalary)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Available Advance
                  </span>
                  <p className="font-semibold">
                    {formatINR(reviewPayroll.availableAdvanceBalance)}
                  </p>
                </div>
              </div>

              {reviewPayroll.salaryPeriods.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Effective-Date Salary Breakdown
                  </p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Period</TableHead>
                        <TableHead>Monthly Rate</TableHead>
                        <TableHead>Daily Rate</TableHead>
                        <TableHead>Payable Days</TableHead>
                        <TableHead>Earned</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {reviewPayroll.salaryPeriods.map((period) => (
                        <TableRow key={`${period.startDate}-${period.endDate}`}>
                          <TableCell className="font-mono text-xs">
                            {period.startDate} → {period.endDate}
                          </TableCell>
                          <TableCell>{formatINR(period.monthlySalary)}</TableCell>
                          <TableCell>{formatINR(period.dailySalary)}</TableCell>
                          <TableCell>{period.payableDays}</TableCell>
                          <TableCell className="font-medium">
                            {formatINR(period.earnedSalary)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}

              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <Label htmlFor="advDedInput">
                    Confirm Advance Deduction (₹)
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={applyMaxAdvanceDeduction}
                  >
                    Deduct Max Allowed
                  </Button>
                </div>
                <Input
                  id="advDedInput"
                  inputMode="decimal"
                  value={deductionInput}
                  onChange={(e) => setDeductionInput(e.target.value)}
                />
                <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:justify-between">
                  <span>
                    Total Advance Taken:{" "}
                    {formatINR(reviewPayroll.availableAdvanceBalance)}
                  </span>
                  <span>
                    Preview Net Salary:{" "}
                    <strong className="text-foreground">
                      {formatINR(getPreviewNetSalary())}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reviewNotes">Review Notes</Label>
                <Textarea
                  id="reviewNotes"
                  rows={2}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Optional verification notes"
                />
              </div>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={reviewSubmitting}
                  onClick={() => void submitReviewAction("recalculate")}
                >
                  <RefreshCw className="size-4" />
                  Recalculate Attendance
                </Button>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-auto"
                    disabled={reviewSubmitting}
                    onClick={() => void submitReviewAction("review")}
                  >
                    Save as Under Review
                  </Button>
                  <Button
                    type="button"
                    className="w-full sm:w-auto"
                    disabled={reviewSubmitting}
                    onClick={() => void submitReviewAction("finalize")}
                  >
                    {reviewSubmitting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <Lock className="size-4" />
                        Finalize Payroll
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Record Salary Payment Dialog */}
      <Dialog
        open={Boolean(paymentPayroll)}
        onOpenChange={(open) => {
          if (!open) setPaymentPayroll(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Record Salary Payment — {paymentPayroll?.employeeName}
            </DialogTitle>
            <DialogDescription>
              Supports multiple partial payments up to the remaining net salary payable.
            </DialogDescription>
          </DialogHeader>

          {paymentPayroll ? (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-background/70 p-3 sm:grid-cols-3">
                <div>
                  <span className="text-xs text-muted-foreground">
                    Net Salary
                  </span>
                  <p className="font-semibold">
                    {formatINR(paymentPayroll.netSalary)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Paid to Date
                  </span>
                  <p className="font-medium">
                    {formatINR(paymentPayroll.paidAmount)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Remaining
                  </span>
                  <p className="font-semibold text-primary">
                    {formatINR(paymentPayroll.remainingAmount)}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="payDate">Payment Date</Label>
                  <Input
                    id="payDate"
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="payAmount">Amount (₹)</Label>
                  <Input
                    id="payAmount"
                    inputMode="decimal"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Payment Method</Label>
                  <Select
                    value={paymentMethod}
                    onValueChange={(v) =>
                      setPaymentMethod(v as CashTransferMethod)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CASH_TRANSFER_METHODS.map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="payRef">Reference Number (Optional)</Label>
                  <Input
                    id="payRef"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="UTR / Txn ID"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="payNotes">Note</Label>
                <Input
                  id="payNotes"
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                  placeholder="First installment / final settlement"
                />
              </div>

              {paymentPayroll.payments.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Previous Salary Payments
                  </p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Code</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead>Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paymentPayroll.payments.map((sp) => (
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
                          <TableCell className="font-medium">
                            {formatINR(sp.amount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => setPaymentPayroll(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  disabled={paymentSubmitting}
                  onClick={() => void submitSalaryPayment()}
                >
                  {paymentSubmitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Record Salary Payment"
                  )}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Controlled Adjustment Dialog */}
      <Dialog
        open={Boolean(adjustPayroll)}
        onOpenChange={(open) => {
          if (!open) setAdjustPayroll(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Controlled Payroll Adjustment — {adjustPayroll?.payrollCode}
            </DialogTitle>
            <DialogDescription>
              Finalized snapshots remain locked. Post-finalization changes require a reason and are permanently logged.
            </DialogDescription>
          </DialogHeader>

          {adjustPayroll ? (
            <div className="space-y-4 text-sm">
              <div className="space-y-1.5">
                <Label>Adjustment Type</Label>
                <Select
                  value={adjustType}
                  onValueChange={(v) =>
                    setAdjustType(v as PayrollAdjustmentType)
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Earnings Adjustment">
                      Earnings Adjustment (+/- Amount)
                    </SelectItem>
                    <SelectItem value="Advance Deduction Adjustment">
                      Advance Deduction Adjustment
                    </SelectItem>
                    <SelectItem value="Finalization Reversal">
                      Finalization Reversal (Return to Under Review)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {adjustType === "Earnings Adjustment" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="adjDelta">
                    Amount Delta (₹, e.g. 500.00 or -250.00)
                  </Label>
                  <Input
                    id="adjDelta"
                    value={adjustDelta}
                    onChange={(e) => setAdjustDelta(e.target.value)}
                    placeholder="500.00"
                  />
                </div>
              ) : null}

              {adjustType === "Advance Deduction Adjustment" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="adjDed">
                    New Advance Deduction (Available:{" "}
                    {formatINR(adjustPayroll.availableAdvanceBalance)})
                  </Label>
                  <Input
                    id="adjDed"
                    value={adjustNewDeduction}
                    onChange={(e) => setAdjustNewDeduction(e.target.value)}
                  />
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="adjReason">Mandatory Reason</Label>
                <Textarea
                  id="adjReason"
                  rows={2}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Explain why this finalized payroll is being adjusted"
                />
              </div>

              {adjustPayroll.adjustments.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <FileText className="size-3.5" />
                    Adjustment Audit Trail
                  </p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead>Delta</TableHead>
                        <TableHead>New Net</TableHead>
                        <TableHead>Reason</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {adjustPayroll.adjustments.map((adj) => (
                        <TableRow key={adj.id}>
                          <TableCell className="text-xs">
                            {adj.adjustmentType}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {adj.amountDelta}
                          </TableCell>
                          <TableCell className="text-xs font-medium">
                            {formatINR(adj.newNetSalary)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {adj.reason}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => setAdjustPayroll(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  disabled={adjustSubmitting}
                  onClick={() => void submitControlledAdjustment()}
                >
                  {adjustSubmitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Applying...
                    </>
                  ) : (
                    "Apply Adjustment"
                  )}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
