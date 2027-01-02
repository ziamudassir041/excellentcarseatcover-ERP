"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  Search,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import type {
  EmployeeStatus,
  JsonPayrollAdjustmentRecord,
  JsonPayrollRecord,
  JsonSalaryPaymentRecord,
  PayrollStatus,
  SalaryCalculationMode,
} from "@/lib/stores/json-store";
import { cn } from "@/lib/utils";
import {
  PAYROLL_STATUSES,
  SALARY_CALCULATION_MODES,
} from "@/lib/validators/payroll";
import { formatINR } from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { EmptyState } from "@/components/erp/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  const [payingId, setPayingId] = useState<string | null>(null);
  const [selectedMobilePayrollId, setSelectedMobilePayrollId] = useState<
    string | null
  >(null);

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
      toast.info("Payroll is already settled and locked.");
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

  async function handleMarkPaid(payroll: EnrichedPayrollRow) {
    setPayingId(payroll.id);
    try {
      const res = await fetch(`/api/payroll/${payroll.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "markPaid" }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to mark payroll as paid");
        return;
      }

      toast.success(
        `${payroll.employeeName} (${payroll.payrollCode}) marked as Paid`
      );
      await fetchPayrolls(year, month, search, statusFilter);
    } catch {
      toast.error("Network error while marking payroll as paid");
    } finally {
      setPayingId(null);
    }
  }

  useEffect(() => {
    const mql = window.matchMedia("(min-width: 768px)");
    const handleChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setSelectedMobilePayrollId(null);
      }
    };
    mql.addEventListener("change", handleChange);
    return () => mql.removeEventListener("change", handleChange);
  }, []);

  const selectedMobilePayroll =
    selectedMobilePayrollId !== null
      ? (data.payrolls.find((row) => row.id === selectedMobilePayrollId) ?? null)
      : null;

  const yearOptions = [initialYear - 1, initialYear, initialYear + 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Salary & Payroll Management"
        description="Generate monthly payrolls from attendance and holidays, deduct advances, and mark employee salaries paid."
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

      <Card>
        <CardHeader className="gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="text-base">
              Monthly Payroll Register — {MONTH_NAMES[month - 1]} {year}
            </CardTitle>
              <CardDescription>
                Advance balances are fetched automatically from Advance Payments and deducted from Net Salary (up to Earned Salary). Click Pay to settle an employee&apos;s salary.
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
              <div className="space-y-2 md:hidden">
                {data.payrolls.map((p) => {
                  const isPaid = p.status === "Paid";

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedMobilePayrollId(p.id)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-4 py-3 text-left transition-colors hover:bg-accent/50 active:bg-accent cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground truncate">
                          {p.employeeName}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {p.employeeCode} · {p.payrollCode}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {isPaid ? <Badge variant="success">Paid</Badge> : null}
                        <ChevronRight className="size-4 text-muted-foreground" />
                      </div>
                    </button>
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
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.payrolls.map((p) => {
                      const isEditable =
                        p.status === "Draft" || p.status === "Under Review";
                      const isPaid = p.status === "Paid";
                      const isPaying = payingId === p.id;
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
                                      : "Payroll is already settled and locked"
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
                                : p.absentDays + p.unpaidLeaveDays === 0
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
                          <TableCell className="whitespace-nowrap">
                            {isPaid ? (
                              <Badge variant="success">Paid</Badge>
                            ) : (
                              <Button
                                size="sm"
                                disabled={isPaying}
                                onClick={() => void handleMarkPaid(p)}
                              >
                                {isPaying ? (
                                  <>
                                    <Loader2 className="size-3.5 animate-spin" />
                                    Paying...
                                  </>
                                ) : (
                                  "Pay"
                                )}
                              </Button>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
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

      {/* Mobile Employee Payroll Detail Dialog (<768px) */}
      <Dialog
        open={Boolean(selectedMobilePayroll)}
        onOpenChange={(open) => {
          if (!open) setSelectedMobilePayrollId(null);
        }}
      >
        <DialogContent className="p-0 overflow-hidden sm:max-w-md md:hidden">
          {selectedMobilePayroll
            ? (() => {
                const p = selectedMobilePayroll;
                const isEditable =
                  p.status === "Draft" || p.status === "Under Review";
                const isPaid = p.status === "Paid";
                const isPaying = payingId === p.id;
                const salaryMode: SalaryCalculationMode =
                  p.salaryMode ?? "Regular";
                const isSwitching = switchingModeId === p.id;
                const absentTotal = p.absentDays + p.unpaidLeaveDays;

                return (
                  <div className="divide-y divide-border text-sm">
                    <DialogHeader className="p-4 pb-3">
                      <DialogTitle className="text-base">
                        <Link
                          href={`/employees/${p.employeeId}`}
                          className="hover:text-primary hover:underline"
                        >
                          {p.employeeName}
                        </Link>
                      </DialogTitle>
                      <DialogDescription className="font-mono text-xs">
                        {p.employeeCode} · {p.payrollCode}
                      </DialogDescription>
                    </DialogHeader>

                    <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                      <span className="text-xs font-semibold text-muted-foreground">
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

                    <div className="grid grid-cols-3 divide-x divide-border text-center">
                      <div className="px-2 py-3">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Working
                        </span>
                        <p className="mt-1 text-base font-semibold text-foreground">
                          {p.workingDays}
                        </p>
                      </div>
                      <div className="px-2 py-3">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Present
                        </span>
                        <p className="mt-1 text-base font-semibold text-foreground">
                          {p.presentDays}
                        </p>
                      </div>
                      <div className="px-2 py-3">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Absent
                        </span>
                        <p className="mt-1 text-base font-semibold text-foreground">
                          {absentTotal}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-border">
                      <div className="p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Monthly Salary
                        </span>
                        <p className="mt-1 font-semibold text-foreground">
                          {formatINR(p.monthlySalary)}
                        </p>
                        {p.isProrated ? (
                          <Badge
                            variant="warning"
                            className="mt-1 text-[10px]"
                          >
                            Prorated
                          </Badge>
                        ) : null}
                      </div>
                      <div className="p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Payable
                        </span>
                        <p className="mt-1 font-semibold text-foreground">
                          {p.payableDays}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-border">
                      <div className="p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Earned Salary
                        </span>
                        <p className="mt-1 font-semibold text-foreground">
                          {formatINR(p.earnedSalary)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {salaryMode === "Irregular"
                            ? `${formatINR(p.dailySalary)}/day × ${p.presentDays}d`
                            : absentTotal === 0
                              ? "Full month"
                              : `${formatINR(p.dailySalary)}/day × ${p.payableDays}d`}
                        </p>
                      </div>
                      <div className="p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Advance
                        </span>
                        <p className="mt-1 font-semibold text-foreground">
                          {formatINR(p.advanceDeduction)}
                        </p>
                        {p.availableAdvanceBalance !== p.advanceDeduction ? (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Taken: {formatINR(p.availableAdvanceBalance)}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-border">
                      <div className="p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Net Salary
                        </span>
                        <p className="mt-1 text-base font-bold text-foreground">
                          {formatINR(p.netSalary)}
                        </p>
                        {p.adjustmentTotal !== "0.00" ? (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Adj: {p.adjustmentTotal}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-col justify-between p-3.5">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Paid
                        </span>
                        <div className="mt-1.5">
                          {isPaid ? (
                            <Badge variant="success">Paid</Badge>
                          ) : (
                            <Button
                              size="sm"
                              className="w-full"
                              disabled={isPaying}
                              onClick={() => void handleMarkPaid(p)}
                            >
                              {isPaying ? (
                                <>
                                  <Loader2 className="size-3.5 animate-spin" />
                                  Paying...
                                </>
                              ) : (
                                "Pay"
                              )}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="p-3.5">
                      <Button
                        asChild
                        size="sm"
                        variant="outline"
                        className="w-full"
                      >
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
              })()
            : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
