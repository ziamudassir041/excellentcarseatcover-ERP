"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  History,
  Loader2,
  PencilLine,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type {
  CashTransferMethod,
  EmployeeStatus,
  JsonAdvanceAdjustmentRecord,
  JsonAdvanceRecord,
  JsonEmployeeRecord,
} from "@/lib/stores/json-store";
import {
  CASH_TRANSFER_METHODS,
  correctAdvanceSchema,
  createAdvanceSchema,
  type CorrectAdvanceInput,
} from "@/lib/validators/payroll";
import {
  formatDisplayDate,
  formatDisplayMonthYear,
  formatINR,
  formatIsoDateParts,
  getDaysInMonth,
  getMonthPrefix,
  getTodayIsoDate,
} from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { EmptyState } from "@/components/erp/empty-state";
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
import {
  AdvanceStatusBadge,
  EmployeeStatusBadge,
} from "@/components/workforce/status-badge";

export interface EnrichedAdvanceRow extends JsonAdvanceRecord {
  employeeCode: string;
  employeeName: string;
  employeeStatus: EmployeeStatus;
  adjustments: JsonAdvanceAdjustmentRecord[];
}

export interface EmployeeBalanceRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  designation: string;
  status: EmployeeStatus;
  totalAdvances: string;
  totalDeducted: string;
  outstandingBalance: string;
  advanceCount: number;
}

export interface EmployeeAdvanceLedgerRow extends EmployeeBalanceRow {
  advances: EnrichedAdvanceRow[];
}

export interface AdvancesPayload {
  advances: EnrichedAdvanceRow[];
  summary: {
    totalActiveAdvances: string;
    filteredActiveAdvances: string;
    totalDeductedInPayrolls: string;
    totalOutstandingBalance: string;
    totalReversedCount: number;
  };
  employeeBalances: EmployeeBalanceRow[];
  employeeLedger: EmployeeAdvanceLedgerRow[];
  monthlySummaries: Array<{
    periodKey: string;
    totalAmount: string;
    count: number;
  }>;
  employees: JsonEmployeeRecord[];
}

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

function getPeriodDefaultDate(targetYear: number, targetMonth: number): string {
  const now = new Date();
  if (
    targetYear === now.getFullYear() &&
    targetMonth === now.getMonth() + 1
  ) {
    return formatIsoDateParts(targetYear, targetMonth, now.getDate());
  }
  return formatIsoDateParts(
    targetYear,
    targetMonth,
    getDaysInMonth(targetYear, targetMonth)
  );
}

interface AdvancesManagerProps {
  initialYear: number;
  initialMonth: number;
  initialData: AdvancesPayload;
}

export function AdvancesManager({
  initialYear,
  initialMonth,
  initialData,
}: AdvancesManagerProps) {
  const [data, setData] = useState<AdvancesPayload>(initialData);
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [search, setSearch] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("all");

  // Per-row inline advance entry state (defaults to selected period date and Cash)
  const [defaultDate, setDefaultDate] = useState(getTodayIsoDate);
  const [inlineDates, setInlineDates] = useState<Record<string, string>>({});
  const [inlineMethods, setInlineMethods] = useState<
    Record<string, CashTransferMethod>
  >({});
  const [inlineAmounts, setInlineAmounts] = useState<Record<string, string>>(
    {}
  );
  const [submittingEmployeeIds, setSubmittingEmployeeIds] = useState<
    Record<string, boolean>
  >({});

  // Employee History dialog
  const [historyEmployeeId, setHistoryEmployeeId] = useState<string | null>(
    null
  );

  // Correction / Reversal dialog (scoped to an employee and selectable advance)
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustEmployee, setAdjustEmployee] =
    useState<EmployeeAdvanceLedgerRow | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<EnrichedAdvanceRow | null>(
    null
  );

  const adjustForm = useForm<CorrectAdvanceInput>({
    resolver: zodResolver(correctAdvanceSchema),
    defaultValues: {
      action: "Correction",
      newAmount: "",
      advanceDate: getTodayIsoDate(),
      paymentMethod: "Cash",
      reason: "",
    },
  });

  const adjustAction = useWatch({
    control: adjustForm.control,
    name: "action",
  });
  const adjustMethod = useWatch({
    control: adjustForm.control,
    name: "paymentMethod",
  });

  const fetchAdvances = useCallback(
    async (overrides?: {
      year?: number;
      month?: number;
      search?: string;
      employeeId?: string;
    }) => {
      try {
        const y = overrides?.year ?? year;
        const m = overrides?.month ?? month;
        const s = overrides?.search ?? search;
        const eId = overrides?.employeeId ?? employeeFilter;

        const params = new URLSearchParams({
          year: String(y),
          month: String(m),
        });
        if (s.trim()) params.set("search", s.trim());
        if (eId !== "all") params.set("employeeId", eId);

        const res = await fetch(`/api/advances?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Failed");
        const json = (await res.json()) as AdvancesPayload;
        setData(json);
      } catch {
        toast.error("Unable to load advances");
      }
    },
    [year, month, search, employeeFilter]
  );

  function handlePeriodChange(nextYear: number, nextMonth: number) {
    setYear(nextYear);
    setMonth(nextMonth);
    setDefaultDate(getPeriodDefaultDate(nextYear, nextMonth));
    setInlineDates({});
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchAdvances({ year, month });
    }, 180);
    return () => clearTimeout(timer);
  }, [year, month, fetchAdvances]);

  const historyEmployee =
    historyEmployeeId !== null
      ? data.employeeLedger.find(
          (row) => row.employeeId === historyEmployeeId
        ) ?? null
      : null;

  function loadAdvanceIntoAdjustForm(
    advance: EnrichedAdvanceRow,
    mode: "Correction" | "Reversal"
  ) {
    setAdjustTarget(advance);
    adjustForm.reset({
      action: mode,
      newAmount: advance.amount,
      advanceDate: advance.advanceDate,
      paymentMethod: advance.paymentMethod,
      reason: "",
    });
  }

  function openEmployeeCorrectDialog(
    row: EmployeeAdvanceLedgerRow,
    specificAdvance?: EnrichedAdvanceRow,
    mode: "Correction" | "Reversal" = "Correction"
  ) {
    const editableAdvances = row.advances.filter(
      (adv) => adv.status !== "Reversed"
    );
    const chosen = specificAdvance ?? editableAdvances[0] ?? null;

    if (!chosen || chosen.status === "Reversed") {
      toast.error(
        `No active advance transactions to correct for ${row.fullName}.`
      );
      return;
    }

    setAdjustEmployee(row);
    loadAdvanceIntoAdjustForm(chosen, mode);
    setAdjustOpen(true);
  }

  async function handleInlineAdvanceSubmit(row: EmployeeAdvanceLedgerRow) {
    if (submittingEmployeeIds[row.employeeId]) return;

    const rawAmount = (inlineAmounts[row.employeeId] ?? "").trim();
    if (!rawAmount) {
      toast.error("Enter an advance amount greater than zero.");
      return;
    }

    const rowDate = inlineDates[row.employeeId] ?? defaultDate;
    const rowMethod = inlineMethods[row.employeeId] ?? "Cash";

    const candidatePayload = {
      employeeId: row.employeeId,
      advanceDate: rowDate,
      amount: rawAmount,
      paymentMethod: rowMethod,
      referenceNumber: "",
      reason: "Staff advance",
    };

    const validated = createAdvanceSchema.safeParse(candidatePayload);
    if (!validated.success) {
      toast.error(
        validated.error.issues[0]?.message ||
          "Enter an advance amount greater than zero."
      );
      return;
    }

    setSubmittingEmployeeIds((prev) => ({ ...prev, [row.employeeId]: true }));
    try {
      const res = await fetch("/api/advances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to record advance");
        return;
      }

      setInlineAmounts((prev) => ({ ...prev, [row.employeeId]: "" }));
      const selectedPrefix = getMonthPrefix(year, month);
      if (json.advance.advanceDate.slice(0, 7) !== selectedPrefix) {
        toast.success(
          `Added ${formatINR(json.advance.amount)} (${json.advance.advanceCode}) under ${formatDisplayMonthYear(json.advance.advanceDate)} for ${row.fullName}`
        );
      } else {
        toast.success(
          `Added ${formatINR(json.advance.amount)} (${json.advance.advanceCode}) for ${row.fullName}`
        );
      }
      await fetchAdvances();
    } catch {
      toast.error("Network error while recording advance");
    } finally {
      setSubmittingEmployeeIds((prev) => ({
        ...prev,
        [row.employeeId]: false,
      }));
    }
  }

  async function onAdjustSubmit(values: CorrectAdvanceInput) {
    if (!adjustTarget) return;
    try {
      const trimmedReason = (values.reason ?? "").trim();
      const payload =
        values.action === "Reversal"
          ? { action: "Reversal", reason: trimmedReason }
          : {
              action: "Correction",
              newAmount: values.newAmount,
              advanceDate: values.advanceDate,
              paymentMethod: values.paymentMethod,
              reason: trimmedReason,
            };
      const res = await fetch(`/api/advances/${adjustTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to update advance");
        return;
      }
      toast.success(
        values.action === "Reversal"
          ? `Advance ${adjustTarget.advanceCode} deleted with audit record`
          : `Advance ${adjustTarget.advanceCode} corrected`
      );
      setAdjustOpen(false);
      await fetchAdvances();
    } catch {
      toast.error("Network error while updating advance");
    }
  }

  const editableAdjustAdvances =
    adjustEmployee?.advances.filter((adv) => adv.status !== "Reversed") ?? [];
  const yearOptions = [initialYear - 1, initialYear, initialYear + 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Advance Payments"
        description="Showing each month's advances separately with no cross-month carry-forward. Enter an amount in any row to record an advance."
      />

      <Card>
            <CardHeader className="gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle className="text-base">
                  Employee Advance Entry &amp; Balances — {MONTH_NAMES[month - 1]} {year}
                </CardTitle>
                <CardDescription>
                  Showing advances only for {MONTH_NAMES[month - 1]} {year}. Type an amount in an employee row and press Enter (or click Add).
                </CardDescription>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <Select
                  value={String(month)}
                  onValueChange={(v) =>
                    handlePeriodChange(year, Number.parseInt(v, 10))
                  }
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
                  onValueChange={(v) =>
                    handlePeriodChange(Number.parseInt(v, 10), month)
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

                <div className="relative col-span-2 w-full sm:w-52">
                  <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name or ID..."
                    className="pl-9"
                  />
                </div>

                <div className="col-span-2 sm:w-auto">
                  <Select
                    value={employeeFilter}
                    onValueChange={(v) => setEmployeeFilter(v)}
                  >
                    <SelectTrigger className="w-full sm:w-48">
                      <SelectValue placeholder="All Employees" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Employees</SelectItem>
                      {data.employees.map((emp) => (
                        <SelectItem key={emp.id} value={emp.id}>
                          {emp.employeeCode} — {emp.fullName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              {data.employeeLedger.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No employees found"
                  description="Add employees in Employee Management or adjust your search filter to record advances."
                  action={
                    data.employees.length === 0 ? (
                      <Button asChild variant="outline">
                        <Link href="/employees">Go to Employee Management</Link>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="space-y-4">
                  {/* Mobile Cards (<768px) */}
                  <div className="space-y-3 md:hidden">
                    {data.employeeLedger.map((row) => {
                      const isSubmitting = Boolean(
                        submittingEmployeeIds[row.employeeId]
                      );
                      const hasEditableAdvances = row.advances.some(
                        (adv) => adv.status !== "Reversed"
                      );
                      const rowDate = inlineDates[row.employeeId] ?? defaultDate;
                      const rowMethod = inlineMethods[row.employeeId] ?? "Cash";

                      return (
                        <div
                          key={row.employeeId}
                          className="overflow-hidden rounded-lg border border-border bg-background/60 divide-y divide-border"
                        >
                          <div className="flex items-start justify-between gap-2 p-3.5">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={`/employees/${row.employeeId}`}
                                  className="font-semibold text-foreground hover:text-primary hover:underline truncate"
                                >
                                  {row.fullName}
                                </Link>
                                {row.status === "Inactive" ? (
                                  <EmployeeStatusBadge status={row.status} />
                                ) : null}
                              </div>
                              <p className="font-mono text-xs text-muted-foreground">
                                {row.employeeCode}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                Total Amount
                              </p>
                              <p className="text-sm font-semibold text-foreground">
                                {formatINR(row.outstandingBalance)}
                              </p>
                            </div>
                          </div>

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleInlineAdvanceSubmit(row);
                            }}
                            className="divide-y divide-border"
                          >
                            <div className="flex items-center gap-2 p-3.5">
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={inlineAmounts[row.employeeId] ?? ""}
                                onChange={(e) =>
                                  setInlineAmounts((prev) => ({
                                    ...prev,
                                    [row.employeeId]: e.target.value,
                                  }))
                                }
                                placeholder="Enter amount"
                                disabled={isSubmitting}
                                aria-label={`Add advance amount for ${row.fullName}`}
                                className="h-9 bg-card"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                variant="outline"
                                className="shrink-0"
                                disabled={
                                  isSubmitting ||
                                  !(inlineAmounts[row.employeeId] ?? "").trim()
                                }
                              >
                                {isSubmitting ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  "Add"
                                )}
                              </Button>
                            </div>

                            <div className="grid grid-cols-2 divide-x divide-border">
                              <div className="space-y-1 p-3">
                                <Label
                                  htmlFor={`mobileAdvDate-${row.employeeId}`}
                                  className="text-[11px] font-medium text-muted-foreground"
                                >
                                  Advance date
                                </Label>
                                <Input
                                  id={`mobileAdvDate-${row.employeeId}`}
                                  type="date"
                                  value={rowDate}
                                  disabled={isSubmitting}
                                  onChange={(e) =>
                                    setInlineDates((prev) => ({
                                      ...prev,
                                      [row.employeeId]: e.target.value,
                                    }))
                                  }
                                  className="h-8 bg-card px-2 text-xs"
                                />
                              </div>

                              <div className="space-y-1 p-3">
                                <Label className="text-[11px] font-medium text-muted-foreground">
                                  Payment method
                                </Label>
                                <Select
                                  value={rowMethod}
                                  disabled={isSubmitting}
                                  onValueChange={(v) =>
                                    setInlineMethods((prev) => ({
                                      ...prev,
                                      [row.employeeId]: v as CashTransferMethod,
                                    }))
                                  }
                                >
                                  <SelectTrigger className="h-8 bg-card text-xs">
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
                            </div>
                          </form>

                          <div className="grid grid-cols-2 gap-2 p-3.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="w-full"
                              disabled={!hasEditableAdvances}
                              onClick={() => openEmployeeCorrectDialog(row)}
                            >
                              <PencilLine className="size-3.5" />
                              Correct
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="w-full"
                              onClick={() =>
                                setHistoryEmployeeId(row.employeeId)
                              }
                            >
                              <History className="size-3.5" />
                              History
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop & Tablet Table (>=768px) */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee Name</TableHead>
                          <TableHead>Add Advance</TableHead>
                          <TableHead>Total Amount</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.employeeLedger.map((row) => {
                          const isSubmitting = Boolean(
                            submittingEmployeeIds[row.employeeId]
                          );
                          const hasEditableAdvances = row.advances.some(
                            (adv) => adv.status !== "Reversed"
                          );
                          const rowDate =
                            inlineDates[row.employeeId] ?? defaultDate;
                          const rowMethod =
                            inlineMethods[row.employeeId] ?? "Cash";

                          return (
                            <TableRow key={row.employeeId}>
                              <TableCell className="min-w-44">
                                <div className="flex items-center gap-2">
                                  <Link
                                    href={`/employees/${row.employeeId}`}
                                    className="font-semibold text-foreground hover:text-primary hover:underline"
                                  >
                                    {row.fullName}
                                  </Link>
                                  {row.status === "Inactive" ? (
                                    <EmployeeStatusBadge status={row.status} />
                                  ) : null}
                                </div>
                                <p className="font-mono text-xs text-muted-foreground">
                                  {row.employeeCode}
                                </p>
                              </TableCell>

                              <TableCell className="min-w-64">
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void handleInlineAdvanceSubmit(row);
                                  }}
                                  className="space-y-2 max-w-sm"
                                >
                                  <div className="flex items-center gap-2">
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      value={
                                        inlineAmounts[row.employeeId] ?? ""
                                      }
                                      onChange={(e) =>
                                        setInlineAmounts((prev) => ({
                                          ...prev,
                                          [row.employeeId]: e.target.value,
                                        }))
                                      }
                                      placeholder="Enter amount"
                                      disabled={isSubmitting}
                                      aria-label={`Add advance amount for ${row.fullName}`}
                                      className="h-9"
                                    />
                                    <Button
                                      type="submit"
                                      size="sm"
                                      variant="outline"
                                      disabled={
                                        isSubmitting ||
                                        !(
                                          inlineAmounts[row.employeeId] ?? ""
                                        ).trim()
                                      }
                                    >
                                      {isSubmitting ? (
                                        <Loader2 className="size-3.5 animate-spin" />
                                      ) : (
                                        "Add"
                                      )}
                                    </Button>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2">
                                    <Input
                                      type="date"
                                      value={rowDate}
                                      disabled={isSubmitting}
                                      aria-label={`Advance date for ${row.fullName}`}
                                      onChange={(e) =>
                                        setInlineDates((prev) => ({
                                          ...prev,
                                          [row.employeeId]: e.target.value,
                                        }))
                                      }
                                      className="h-8 px-2 text-xs"
                                    />
                                    <Select
                                      value={rowMethod}
                                      disabled={isSubmitting}
                                      onValueChange={(v) =>
                                        setInlineMethods((prev) => ({
                                          ...prev,
                                          [row.employeeId]:
                                            v as CashTransferMethod,
                                        }))
                                      }
                                    >
                                      <SelectTrigger
                                        aria-label={`Payment method for ${row.fullName}`}
                                        className="h-8 text-xs"
                                      >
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
                                </form>
                              </TableCell>

                              <TableCell className="font-semibold text-foreground whitespace-nowrap">
                                {formatINR(row.outstandingBalance)}
                              </TableCell>

                              <TableCell className="text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={!hasEditableAdvances}
                                    onClick={() => openEmployeeCorrectDialog(row)}
                                  >
                                    <PencilLine className="size-3.5" />
                                    Correct
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      setHistoryEmployeeId(row.employeeId)
                                    }
                                  >
                                    <History className="size-3.5" />
                                    History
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

      {/* Employee Advance History Dialog (Newest First) */}
      <Dialog
        open={Boolean(historyEmployee)}
        onOpenChange={(open) => {
          if (!open) setHistoryEmployeeId(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              Advance History — {historyEmployee?.fullName} (
              {historyEmployee?.employeeCode})
            </DialogTitle>
            <DialogDescription>
              All advance transactions for this employee, newest first.
            </DialogDescription>
          </DialogHeader>

          {historyEmployee ? (
            <div className="space-y-4 text-sm">
              {/* Mobile Summary Card (<768px) */}
              <div className="flex items-center justify-between rounded-lg border border-border bg-background/70 p-3 md:hidden">
                <div>
                  <span className="text-xs text-muted-foreground">
                    Total Advance
                  </span>
                  <p className="text-base font-semibold text-foreground">
                    {formatINR(historyEmployee.totalAdvances)}
                  </p>
                </div>
                {historyEmployee.totalDeducted !== "0.00" ? (
                  <div className="text-right">
                    <span className="text-xs text-muted-foreground">
                      Balance
                    </span>
                    <p className="text-sm font-semibold text-primary">
                      {formatINR(historyEmployee.outstandingBalance)}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Desktop Summary Grid (>=768px) */}
              <div className="hidden gap-3 rounded-lg border border-border bg-background/70 p-3 md:grid md:grid-cols-3">
                <div>
                  <span className="text-xs text-muted-foreground">
                    Total Advances
                  </span>
                  <p className="font-semibold">
                    {formatINR(historyEmployee.totalAdvances)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Deducted in Payrolls
                  </span>
                  <p className="font-medium">
                    {formatINR(historyEmployee.totalDeducted)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">
                    Current Balance
                  </span>
                  <p className="font-semibold text-primary">
                    {formatINR(historyEmployee.outstandingBalance)}
                  </p>
                </div>
              </div>

              {historyEmployee.advances.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No advance transactions yet"
                  description="Enter an amount in the table row and press Enter to record the first advance."
                />
              ) : (
                <>
                  {/* Mobile History Cards (<768px) */}
                  <div className="space-y-3 md:hidden">
                    {historyEmployee.advances.map((adv) => (
                      <div
                        key={adv.id}
                        className="overflow-hidden rounded-lg border border-border bg-background/60 divide-y divide-border"
                      >
                        <div className="grid grid-cols-3 divide-x divide-border text-center">
                          <div className="px-1.5 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Date
                            </span>
                            <p className="mt-1 font-mono text-xs text-foreground">
                              {formatDisplayDate(adv.advanceDate)}
                            </p>
                          </div>
                          <div className="px-1.5 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Advance ID
                            </span>
                            <p className="mt-1 font-mono text-xs font-semibold text-primary">
                              {adv.advanceCode}
                            </p>
                          </div>
                          <div className="px-1.5 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Amount
                            </span>
                            <p className="mt-1 text-xs font-semibold text-foreground">
                              {formatINR(adv.amount)}
                            </p>
                            {adv.originalAmount !== adv.amount ? (
                              <p className="text-[10px] text-muted-foreground line-through">
                                {formatINR(adv.originalAmount)}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 divide-x divide-border text-center">
                          <div className="flex flex-col items-center justify-center px-2 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Method
                            </span>
                            <p className="mt-1 text-xs font-medium text-foreground">
                              {adv.paymentMethod}
                            </p>
                            {adv.status === "Corrected" ? (
                              <div className="mt-1">
                                <AdvanceStatusBadge status={adv.status} />
                              </div>
                            ) : null}
                          </div>
                          <div className="flex flex-col items-center justify-center px-2 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Action
                            </span>
                            <div className="mt-1">
                              {adv.status !== "Reversed" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setHistoryEmployeeId(null);
                                    openEmployeeCorrectDialog(
                                      historyEmployee,
                                      adv,
                                      "Correction"
                                    );
                                  }}
                                >
                                  Correct
                                </Button>
                              ) : (
                                <AdvanceStatusBadge status={adv.status} />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop & Tablet Table (>=768px) */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Advance ID</TableHead>
                          <TableHead>Amount</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {historyEmployee.advances.map((adv) => (
                          <TableRow key={adv.id}>
                            <TableCell className="font-mono text-xs whitespace-nowrap">
                              {formatDisplayDate(adv.advanceDate)}
                            </TableCell>
                            <TableCell className="font-mono text-xs font-semibold text-primary whitespace-nowrap">
                              {adv.advanceCode}
                            </TableCell>
                            <TableCell className="font-medium whitespace-nowrap">
                              {formatINR(adv.amount)}
                              {adv.originalAmount !== adv.amount ? (
                                <p className="text-[11px] font-normal text-muted-foreground line-through">
                                  {formatINR(adv.originalAmount)}
                                </p>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-xs">
                              {adv.paymentMethod}
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1">
                                <AdvanceStatusBadge status={adv.status} />
                                {adv.adjustments.length > 0 ? (
                                  <p className="text-[11px] text-warning">
                                    {adv.adjustments.length} audit adjustment(s)
                                  </p>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              {adv.status !== "Reversed" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setHistoryEmployeeId(null);
                                    openEmployeeCorrectDialog(
                                      historyEmployee,
                                      adv,
                                      "Correction"
                                    );
                                  }}
                                >
                                  Correct
                                </Button>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Controlled Correction / Delete Dialog */}
      <Dialog open={adjustOpen} onOpenChange={setAdjustOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {adjustAction === "Reversal"
                ? `Delete Advance ${adjustTarget?.advanceCode}`
                : `Correct Advance ${adjustTarget?.advanceCode}`}
            </DialogTitle>
            <DialogDescription>
              {adjustEmployee
                ? `${adjustEmployee.fullName} (${adjustEmployee.employeeCode}) — `
                : ""}
              Original advance entries remain preserved in audit history. Deleted entries have ₹0.00 effective balance and cannot be modified again.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={adjustForm.handleSubmit(onAdjustSubmit)}
            className="space-y-4"
          >
            {editableAdjustAdvances.length > 1 && adjustTarget ? (
              <div className="space-y-1.5">
                <Label>Select Advance Transaction</Label>
                <Select
                  value={adjustTarget.id}
                  onValueChange={(id) => {
                    const selected = editableAdjustAdvances.find(
                      (a) => a.id === id
                    );
                    if (selected) {
                      loadAdvanceIntoAdjustForm(selected, adjustAction);
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {editableAdjustAdvances.map((adv) => (
                      <SelectItem key={adv.id} value={adv.id}>
                        {adv.advanceCode} · {formatDisplayDate(adv.advanceDate)} ·{" "}
                        {formatINR(adv.amount)} ({adv.paymentMethod})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label>Action</Label>
              <Select
                value={adjustAction}
                onValueChange={(v) =>
                  adjustForm.setValue(
                    "action",
                    v as "Correction" | "Reversal"
                  )
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Correction">
                    Correction (Update Amount/Details)
                  </SelectItem>
                  <SelectItem value="Reversal">
                    Deleted
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {adjustAction === "Correction" ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="corrAmount">Corrected Amount (₹)</Label>
                    <Input
                      id="corrAmount"
                      inputMode="decimal"
                      {...adjustForm.register("newAmount")}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="corrDate">Advance Date</Label>
                    <Input
                      id="corrDate"
                      type="date"
                      {...adjustForm.register("advanceDate")}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Payment Method</Label>
                  <Select
                    value={adjustMethod ?? "Cash"}
                    onValueChange={(v) =>
                      adjustForm.setValue(
                        "paymentMethod",
                        v as CashTransferMethod
                      )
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
              </>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="corrReason">Audit Reason (Optional)</Label>
              <Textarea
                id="corrReason"
                rows={2}
                placeholder="Optional note explaining why this advance is being corrected or deleted"
                {...adjustForm.register("reason")}
              />
              {adjustForm.formState.errors.reason ? (
                <p className="text-xs text-destructive">
                  {adjustForm.formState.errors.reason.message}
                </p>
              ) : null}
            </div>

            {adjustTarget && adjustTarget.adjustments.length > 0 ? (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Previous Adjustments on {adjustTarget.advanceCode}
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Previous</TableHead>
                      <TableHead>New</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {adjustTarget.adjustments.map((adj) => (
                      <TableRow key={adj.id}>
                        <TableCell className="text-xs font-medium">
                          {adj.adjustmentType === "Reversal"
                            ? "Deleted"
                            : adj.adjustmentType}
                        </TableCell>
                        <TableCell className="text-xs">
                          {formatINR(adj.previousAmount)}
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {formatINR(adj.newAmount)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {adj.reason || "—"}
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
                onClick={() => setAdjustOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="w-full sm:w-auto"
                variant={adjustAction === "Reversal" ? "destructive" : "default"}
                disabled={adjustForm.formState.isSubmitting}
              >
                {adjustForm.formState.isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Applying...
                  </>
                ) : adjustAction === "Reversal" ? (
                  "Confirm Delete"
                ) : (
                  "Save Correction"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
