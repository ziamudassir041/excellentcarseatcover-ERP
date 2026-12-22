"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CalendarCheck2,
  CalendarDays,
  CheckSquare,
  History,
  Loader2,
  Pencil,
  Search,
  Sun,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type {
  AttendanceStatus,
  EmployeeStatus,
  JsonAttendanceRecord,
  JsonEmployeeRecord,
  JsonHolidayRecord,
} from "@/lib/stores/json-store";
import { ATTENDANCE_STATUSES } from "@/lib/validators/workforce";
import {
  formatINR,
  getTodayIsoDate,
  type EmployeeMonthlySalaryPreview,
  type MonthlyAttendanceStats,
  type MonthWorkingDaysSummary,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AttendanceStatusBadge, EmployeeStatusBadge } from "./status-badge";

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

interface DailyAttendancePayload {
  date: string;
  isSunday: boolean;
  holiday: JsonHolidayRecord | null;
  summary: {
    totalActiveEmployees: number;
    present: number;
    absent: number;
    halfDay: number;
    paidLeave: number;
    unpaidLeave: number;
    sundayOff: number;
    governmentHoliday: number;
    unmarkedActive: number;
  };
  rows: Array<{
    employee: JsonEmployeeRecord;
    attendance: JsonAttendanceRecord | null;
  }>;
}

interface MonthlyAttendancePayload {
  year: number;
  month: number;
  workingDaysSummary: MonthWorkingDaysSummary;
  days: Array<{
    date: string;
    day: number;
    isSunday: boolean;
    holiday: JsonHolidayRecord | null;
  }>;
  employees: Array<{
    employee: JsonEmployeeRecord;
    summary: MonthlyAttendanceStats;
    salaryPreview: EmployeeMonthlySalaryPreview;
    recordsByDate: Record<string, JsonAttendanceRecord>;
  }>;
}

interface AttendanceManagerProps {
  initialDate: string;
  initialDaily: DailyAttendancePayload;
  initialMonthly: MonthlyAttendancePayload;
}

export function AttendanceManager({
  initialDate,
  initialDaily,
  initialMonthly,
}: AttendanceManagerProps) {
  const [activeTab, setActiveTab] = useState("daily");

  // Daily tab state
  const [date, setDate] = useState(initialDate);
  const [dailySearch, setDailySearch] = useState("");
  const [dailyStatusFilter, setDailyStatusFilter] = useState<
    "All" | EmployeeStatus
  >("Active");
  const [dailyData, setDailyData] =
    useState<DailyAttendancePayload>(initialDaily);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<AttendanceStatus>("Present");
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkOverwrite, setBulkOverwrite] = useState(false);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  // Single mark / edit dialog state
  const [markDialogOpen, setMarkDialogOpen] = useState(false);
  const [targetEmployee, setTargetEmployee] =
    useState<JsonEmployeeRecord | null>(null);
  const [targetExistingRecord, setTargetExistingRecord] =
    useState<JsonAttendanceRecord | null>(null);
  const [markDate, setMarkDate] = useState(initialDate);
  const [markStatus, setMarkStatus] = useState<AttendanceStatus>("Present");
  const [markNotes, setMarkNotes] = useState("");
  const [markSaving, setMarkSaving] = useState(false);

  // Monthly tab state
  const [month, setMonth] = useState(initialMonthly.month);
  const [year, setYear] = useState(initialMonthly.year);
  const [monthlySearch, setMonthlySearch] = useState("");
  const [monthlyStatusFilter, setMonthlyStatusFilter] = useState<
    "All" | EmployeeStatus
  >("All");
  const [monthlyData, setMonthlyData] =
    useState<MonthlyAttendancePayload>(initialMonthly);

  // Employee history dialog
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyEmployee, setHistoryEmployee] =
    useState<JsonEmployeeRecord | null>(null);
  const [historyRecords, setHistoryRecords] = useState<JsonAttendanceRecord[]>(
    []
  );

  const fetchDaily = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        mode: "daily",
        date,
        status: dailyStatusFilter,
      });
      if (dailySearch.trim()) params.set("search", dailySearch.trim());
      const res = await fetch(`/api/attendance?${params.toString()}`);
      if (!res.ok) throw new Error("Failed");
      const json = (await res.json()) as DailyAttendancePayload;
      setDailyData(json);
      setSelectedIds([]);
      if (json.isSunday) {
        setBulkStatus("Sunday / Weekly Off");
      } else if (json.holiday) {
        setBulkStatus("Government Holiday");
      } else {
        setBulkStatus("Present");
      }
    } catch {
      toast.error("Unable to load daily attendance");
    }
  }, [date, dailySearch, dailyStatusFilter]);

  const fetchMonthly = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        mode: "monthly",
        year: String(year),
        month: String(month),
        status: monthlyStatusFilter,
      });
      if (monthlySearch.trim()) params.set("search", monthlySearch.trim());
      const res = await fetch(`/api/attendance?${params.toString()}`);
      if (!res.ok) throw new Error("Failed");
      const json = (await res.json()) as MonthlyAttendancePayload;
      setMonthlyData(json);
    } catch {
      toast.error("Unable to load monthly attendance summary");
    }
  }, [year, month, monthlySearch, monthlyStatusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchDaily();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchDaily]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchMonthly();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchMonthly]);

  async function quickMark(
    employee: JsonEmployeeRecord,
    status: AttendanceStatus
  ) {
    try {
      const res = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: employee.id,
          date,
          status,
          notes: "",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Unable to record attendance");
        return;
      }
      toast.success(`Marked ${employee.fullName} as ${status}`);
      await Promise.all([fetchDaily(), fetchMonthly()]);
    } catch {
      toast.error("Network error while recording attendance");
    }
  }

  function openMarkDialog(
    employee: JsonEmployeeRecord,
    existing: JsonAttendanceRecord | null,
    overrideDate?: string
  ) {
    setTargetEmployee(employee);
    setTargetExistingRecord(existing);
    setMarkDate(overrideDate ?? existing?.date ?? date);
    setMarkStatus(
      existing?.status ??
        (dailyData.isSunday ? "Sunday / Weekly Off" : "Present")
    );
    setMarkNotes(existing?.notes ?? "");
    setMarkDialogOpen(true);
  }

  async function saveMarkDialog() {
    if (!targetEmployee) return;
    setMarkSaving(true);
    try {
      const isEdit = Boolean(targetExistingRecord);
      const res = await fetch(
        isEdit
          ? `/api/attendance/${targetExistingRecord!.id}`
          : "/api/attendance",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isEdit
              ? { status: markStatus, notes: markNotes }
              : {
                  employeeId: targetEmployee.id,
                  date: markDate,
                  status: markStatus,
                  notes: markNotes,
                }
          ),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Unable to save attendance");
        return;
      }
      toast.success(
        isEdit
          ? `Updated attendance for ${targetEmployee.fullName}`
          : `Recorded attendance for ${targetEmployee.fullName}`
      );
      setMarkDialogOpen(false);
      await Promise.all([fetchDaily(), fetchMonthly()]);
      if (historyOpen && historyEmployee?.id === targetEmployee.id) {
        await openEmployeeHistory(targetEmployee);
      }
    } catch {
      toast.error("Network error while saving attendance");
    } finally {
      setMarkSaving(false);
    }
  }

  async function submitBulkMark() {
    if (selectedIds.length === 0) return;
    setBulkSubmitting(true);
    try {
      const res = await fetch("/api/attendance/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeIds: selectedIds,
          date,
          status: bulkStatus,
          notes: bulkNotes,
          overwriteExisting: bulkOverwrite,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Bulk attendance failed");
        return;
      }
      toast.success(
        `Bulk attendance saved (${json.createdCount} created, ${json.updatedCount} updated)`
      );
      setBulkNotes("");
      setSelectedIds([]);
      await Promise.all([fetchDaily(), fetchMonthly()]);
    } catch {
      toast.error("Network error while saving bulk attendance");
    } finally {
      setBulkSubmitting(false);
    }
  }

  async function openEmployeeHistory(employee: JsonEmployeeRecord) {
    setHistoryEmployee(employee);
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await fetch(
        `/api/attendance?mode=history&employeeId=${employee.id}&year=${year}&month=${month}`
      );
      if (!res.ok) throw new Error("Failed");
      const json = await res.json();
      setHistoryRecords(json.attendanceHistory ?? []);
    } catch {
      toast.error("Unable to load attendance history");
    } finally {
      setHistoryLoading(false);
    }
  }

  const selectableActiveIds = dailyData.rows
    .filter((row) => row.employee.status === "Active")
    .map((row) => row.employee.id);

  const allActiveSelected =
    selectableActiveIds.length > 0 &&
    selectableActiveIds.every((id) => selectedIds.includes(id));

  function toggleSelectAll() {
    if (allActiveSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableActiveIds);
    }
  }

  function toggleSelectOne(employeeId: string) {
    setSelectedIds((prev) =>
      prev.includes(employeeId)
        ? prev.filter((id) => id !== employeeId)
        : [...prev, employeeId]
    );
  }

  const yearOptions = [
    initialMonthly.year - 1,
    initialMonthly.year,
    initialMonthly.year + 1,
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Management"
        description="Mark daily attendance, detect Sundays and holidays automatically, and review monthly payable days."
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="daily">
            <CalendarCheck2 className="size-4" />
            Daily Attendance
          </TabsTrigger>
          <TabsTrigger value="monthly">
            <CalendarDays className="size-4" />
            Monthly Summary &amp; History
          </TabsTrigger>
        </TabsList>

        <TabsContent value="daily" className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Active Staff"
              value={dailyData.summary.totalActiveEmployees}
              subtitle={`${dailyData.summary.unmarkedActive} unmarked on ${dailyData.date}`}
              icon={Users}
            />
            <StatCard
              title="Present"
              value={dailyData.summary.present}
              subtitle={`${dailyData.summary.halfDay} half day(s)`}
              icon={CalendarCheck2}
              tone="success"
            />
            <StatCard
              title="Paid Leave"
              value={dailyData.summary.paidLeave}
              subtitle="Preserves daily salary value"
              icon={CalendarDays}
            />
            <StatCard
              title="Absent / Unpaid"
              value={dailyData.summary.absent + dailyData.summary.unpaidLeave}
              subtitle={`${dailyData.summary.absent} absent · ${dailyData.summary.unpaidLeave} unpaid leave`}
              icon={CalendarDays}
              tone="warning"
            />
          </div>

          {dailyData.isSunday ? (
            <div className="flex items-start gap-3 rounded-xl border border-warning/35 bg-warning-bg px-4 py-3 text-sm text-warning">
              <Sun className="size-4 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">
                  Sunday Detected ({dailyData.date}) — Weekly Off
                </p>
                <p className="text-xs mt-0.5">
                  Sundays are unpaid weekly holidays automatically excluded from working days. Working-day statuses (Present/Absent/Half Day/Leave) are disabled on Sundays.
                </p>
              </div>
            </div>
          ) : dailyData.holiday ? (
            <div className="flex items-start gap-3 rounded-xl border border-primary/30 bg-secondary/70 px-4 py-3 text-sm text-foreground">
              <CalendarDays className="size-4 mt-0.5 text-primary shrink-0" />
              <div>
                <p className="font-semibold">
                  Configured Holiday: {dailyData.holiday.name} (
                  {dailyData.holiday.type})
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Non-Sunday paid holidays are excluded from working days while preserving monthly salary value. Employees are never automatically marked Present on holidays.
                </p>
              </div>
            </div>
          ) : null}

          <Card>
            <CardHeader className="gap-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <CardTitle className="text-base">
                    Daily Attendance Register — {dailyData.date}
                  </CardTitle>
                  <CardDescription>
                    Inactive employees cannot receive new attendance records.
                  </CardDescription>
                </div>

                <div className="grid grid-cols-[1fr_auto] gap-2 sm:flex sm:flex-wrap sm:items-center">
                  <Input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full sm:w-40"
                    aria-label="Attendance date"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={() => setDate(getTodayIsoDate())}
                  >
                    Today
                  </Button>
                  <div className="relative col-span-2 w-full sm:w-56">
                    <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
                    <Input
                      value={dailySearch}
                      onChange={(e) => setDailySearch(e.target.value)}
                      placeholder="Search employee..."
                      className="pl-9"
                    />
                  </div>
                  <div className="col-span-2 sm:w-auto">
                    <Select
                      value={dailyStatusFilter}
                      onValueChange={(v) =>
                        setDailyStatusFilter(v as "All" | EmployeeStatus)
                      }
                    >
                      <SelectTrigger className="w-full sm:w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Active">Active Only</SelectItem>
                        <SelectItem value="All">All Staff</SelectItem>
                        <SelectItem value="Inactive">Inactive Only</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {selectedIds.length > 0 ? (
                <div className="flex flex-col gap-3 rounded-lg border border-primary/30 bg-secondary/55 p-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CheckSquare className="size-4 text-primary" />
                    <span>{selectedIds.length} active employee(s) selected</span>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                    <Select
                      value={bulkStatus}
                      onValueChange={(v) =>
                        setBulkStatus(v as AttendanceStatus)
                      }
                    >
                      <SelectTrigger className="w-full sm:w-48 bg-card">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ATTENDANCE_STATUSES.map((status) => (
                          <SelectItem
                            key={status}
                            value={status}
                            disabled={
                              dailyData.isSunday &&
                              status !== "Sunday / Weekly Off"
                            }
                          >
                            {status}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={bulkNotes}
                      onChange={(e) => setBulkNotes(e.target.value)}
                      placeholder="Optional bulk note..."
                      className="w-full sm:w-44 bg-card"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer px-1">
                      <input
                        type="checkbox"
                        checked={bulkOverwrite}
                        onChange={(e) => setBulkOverwrite(e.target.checked)}
                        className="accent-primary"
                      />
                      Update existing
                    </label>
                    <Button
                      size="sm"
                      className="w-full sm:w-auto"
                      disabled={bulkSubmitting}
                      onClick={() => void submitBulkMark()}
                    >
                      {bulkSubmitting ? (
                        <>
                          <Loader2 className="size-3.5 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        "Apply Bulk Mark"
                      )}
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardHeader>

            <CardContent>
              {dailyData.rows.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No employees found"
                  description="Add active employees in Employee Management or adjust your filters."
                  action={
                    <Button asChild variant="outline">
                      <Link href="/employees">Go to Employee Management</Link>
                    </Button>
                  }
                />
              ) : (
                <div>
                  {/* Mobile Daily Attendance Cards (<768px) */}
                  <div className="space-y-3 md:hidden">
                    <div className="flex items-center justify-between rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs">
                      <label className="inline-flex items-center gap-2 font-medium text-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allActiveSelected}
                          onChange={toggleSelectAll}
                          aria-label="Select all active employees"
                          className="accent-primary"
                        />
                        Select all active employees
                      </label>
                      <span className="text-muted-foreground">
                        {dailyData.rows.length} staff
                      </span>
                    </div>

                    {dailyData.rows.map(({ employee, attendance }) => {
                      const isInactive = employee.status !== "Active";
                      return (
                        <div
                          key={employee.id}
                          className="rounded-lg border border-border bg-background/60 p-3.5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                disabled={isInactive}
                                checked={selectedIds.includes(employee.id)}
                                onChange={() => toggleSelectOne(employee.id)}
                                aria-label={`Select ${employee.fullName}`}
                                className="mt-1 accent-primary disabled:opacity-40"
                              />
                              <div className="min-w-0">
                                <Link
                                  href={`/employees/${employee.id}`}
                                  className="font-semibold text-foreground hover:text-primary hover:underline block truncate"
                                >
                                  {employee.fullName}
                                </Link>
                                <p className="font-mono text-xs text-muted-foreground">
                                  {employee.employeeCode} · {employee.designation}
                                </p>
                              </div>
                            </div>
                            <EmployeeStatusBadge status={employee.status} />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-2 text-xs">
                            <div>
                              {attendance ? (
                                <AttendanceStatusBadge
                                  status={attendance.status}
                                />
                              ) : dailyData.isSunday ? (
                                <Badge variant="secondary">
                                  Sunday (Auto Weekly Off)
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground">
                                  Not Marked
                                </span>
                              )}
                            </div>
                            {attendance?.notes ? (
                              <span className="text-muted-foreground truncate max-w-full">
                                {attendance.notes}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!attendance && !isInactive && !dailyData.isSunday ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void quickMark(employee, "Present")
                                  }
                                >
                                  Present
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void quickMark(employee, "Half Day")
                                  }
                                >
                                  Half Day
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void quickMark(employee, "Absent")
                                  }
                                >
                                  Absent
                                </Button>
                              </>
                            ) : null}

                            {attendance ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  openMarkDialog(employee, attendance)
                                }
                              >
                                <Pencil className="size-3.5" />
                                Edit
                              </Button>
                            ) : isInactive ? (
                              <span className="text-xs text-muted-foreground px-1">
                                Inactive (Blocked)
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => openMarkDialog(employee, null)}
                              >
                                More...
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              className="ml-auto"
                              onClick={() => void openEmployeeHistory(employee)}
                              title="View attendance history"
                            >
                              <History className="size-3.5" />
                              History
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Daily Register Table (>=768px) */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">
                            <input
                              type="checkbox"
                              checked={allActiveSelected}
                              onChange={toggleSelectAll}
                              aria-label="Select all active employees"
                              className="accent-primary"
                            />
                          </TableHead>
                          <TableHead>Employee</TableHead>
                          <TableHead>Designation</TableHead>
                          <TableHead>Staff Status</TableHead>
                          <TableHead>Attendance ({dailyData.date})</TableHead>
                          <TableHead>Notes</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {dailyData.rows.map(({ employee, attendance }) => {
                          const isInactive = employee.status !== "Active";
                          return (
                            <TableRow key={employee.id}>
                              <TableCell>
                                <input
                                  type="checkbox"
                                  disabled={isInactive}
                                  checked={selectedIds.includes(employee.id)}
                                  onChange={() => toggleSelectOne(employee.id)}
                                  aria-label={`Select ${employee.fullName}`}
                                  className="accent-primary disabled:opacity-40"
                                />
                              </TableCell>
                              <TableCell>
                                <Link
                                  href={`/employees/${employee.id}`}
                                  className="font-medium hover:text-primary hover:underline"
                                >
                                  {employee.fullName}
                                </Link>
                                <p className="font-mono text-xs text-muted-foreground">
                                  {employee.employeeCode}
                                </p>
                              </TableCell>
                              <TableCell className="text-sm">
                                {employee.designation}
                              </TableCell>
                              <TableCell>
                                <EmployeeStatusBadge status={employee.status} />
                              </TableCell>
                              <TableCell>
                                {attendance ? (
                                  <AttendanceStatusBadge
                                    status={attendance.status}
                                  />
                                ) : dailyData.isSunday ? (
                                  <Badge variant="secondary">
                                    Sunday (Auto Weekly Off)
                                  </Badge>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    Not Marked
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground max-w-48 truncate">
                                {attendance?.notes || "—"}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  {!attendance &&
                                  !isInactive &&
                                  !dailyData.isSunday ? (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          void quickMark(employee, "Present")
                                        }
                                      >
                                        Present
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          void quickMark(employee, "Half Day")
                                        }
                                      >
                                        Half Day
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          void quickMark(employee, "Absent")
                                        }
                                      >
                                        Absent
                                      </Button>
                                    </>
                                  ) : null}

                                  {attendance ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        openMarkDialog(employee, attendance)
                                      }
                                    >
                                      <Pencil className="size-3.5" />
                                      Edit
                                    </Button>
                                  ) : isInactive ? (
                                    <span className="text-xs text-muted-foreground px-2">
                                      Inactive (Blocked)
                                    </span>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() =>
                                        openMarkDialog(employee, null)
                                      }
                                    >
                                      More...
                                    </Button>
                                  )}

                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() =>
                                      void openEmployeeHistory(employee)
                                    }
                                    title="View attendance history"
                                  >
                                    <History className="size-3.5" />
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
        </TabsContent>

        <TabsContent value="monthly" className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Calendar Days"
              value={monthlyData.workingDaysSummary.totalCalendarDays}
              subtitle={`${MONTH_NAMES[monthlyData.month - 1]} ${monthlyData.year}`}
              icon={CalendarDays}
            />
            <StatCard
              title="Sundays"
              value={monthlyData.workingDaysSummary.sundays}
              subtitle="Excluded from working days"
              icon={Sun}
              tone="warning"
            />
            <StatCard
              title="Non-Sunday Holidays"
              value={monthlyData.workingDaysSummary.nonSundayHolidays}
              subtitle="Paid holidays from Holiday Manager"
              icon={CalendarDays}
            />
            <StatCard
              title="Effective Working Days"
              value={monthlyData.workingDaysSummary.workingDays}
              subtitle="Used as Daily Salary divisor"
              icon={CalendarCheck2}
              tone="success"
            />
          </div>

          <Card>
            <CardHeader className="gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle className="text-base">
                  Monthly Attendance &amp; Payroll Compatibility —{" "}
                  {MONTH_NAMES[month - 1]} {year}
                </CardTitle>
                <CardDescription>
                  Payable Days = Present + (Half Days × 0.5) + Paid Leave. Daily Salary = Monthly Salary / Working Days.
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

                <Input
                  value={monthlySearch}
                  onChange={(e) => setMonthlySearch(e.target.value)}
                  placeholder="Search employee..."
                  className="col-span-2 w-full sm:w-48"
                />

                <div className="col-span-2 sm:w-auto">
                  <Select
                    value={monthlyStatusFilter}
                    onValueChange={(v) =>
                      setMonthlyStatusFilter(v as "All" | EmployeeStatus)
                    }
                  >
                    <SelectTrigger className="w-full sm:w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="All">All Staff</SelectItem>
                      <SelectItem value="Active">Active</SelectItem>
                      <SelectItem value="Inactive">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              {monthlyData.employees.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No employees match filter"
                  description="Add employees or change month/search filters."
                />
              ) : (
                <div>
                  {/* Mobile Monthly Cards (<768px) */}
                  <div className="space-y-3 md:hidden">
                    {monthlyData.employees.map(
                      ({ employee, summary, salaryPreview }) => (
                        <div
                          key={employee.id}
                          className="rounded-lg border border-border bg-background/60 p-3.5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <Link
                                href={`/employees/${employee.id}`}
                                className="font-semibold text-foreground hover:text-primary hover:underline block truncate"
                              >
                                {employee.fullName}
                              </Link>
                              <p className="font-mono text-xs text-muted-foreground">
                                {employee.employeeCode}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              {employee.status === "Inactive" ? (
                                <Badge variant="destructive" className="mb-1">
                                  Inactive
                                </Badge>
                              ) : null}
                              <p className="text-sm font-semibold text-primary">
                                {formatINR(salaryPreview.earnedSalary)}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-card p-2 text-xs">
                            <div>
                              <span className="text-muted-foreground">
                                Present
                              </span>
                              <p className="font-medium">{summary.presentDays}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">Half</span>
                              <p className="font-medium">{summary.halfDays}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">
                                Paid Leave
                              </span>
                              <p className="font-medium">
                                {summary.paidLeaveDays}
                              </p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">
                                Unpaid
                              </span>
                              <p className="font-medium">
                                {summary.unpaidLeaveDays}
                              </p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">
                                Absent
                              </span>
                              <p className="font-medium">{summary.absentDays}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">
                                Payable
                              </span>
                              <p className="font-semibold">
                                {summary.payableDays} d
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground">
                              Daily: {formatINR(salaryPreview.dailySalary)}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void openEmployeeHistory(employee)}
                            >
                              <History className="size-3.5" />
                              History
                            </Button>
                          </div>
                        </div>
                      )
                    )}
                  </div>

                  {/* Desktop Monthly Summary Table (>=768px) */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead>Present</TableHead>
                          <TableHead>Half</TableHead>
                          <TableHead>Paid Leave</TableHead>
                          <TableHead>Unpaid</TableHead>
                          <TableHead>Absent</TableHead>
                          <TableHead>Payable Days</TableHead>
                          <TableHead>Daily Salary</TableHead>
                          <TableHead>Earned Preview</TableHead>
                          <TableHead className="text-right">History</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {monthlyData.employees.map(
                          ({ employee, summary, salaryPreview }) => (
                            <TableRow key={employee.id}>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <div>
                                    <Link
                                      href={`/employees/${employee.id}`}
                                      className="font-medium hover:text-primary hover:underline"
                                    >
                                      {employee.fullName}
                                    </Link>
                                    <p className="font-mono text-xs text-muted-foreground">
                                      {employee.employeeCode}
                                    </p>
                                  </div>
                                  {employee.status === "Inactive" ? (
                                    <Badge variant="destructive">Inactive</Badge>
                                  ) : null}
                                </div>
                              </TableCell>
                              <TableCell>{summary.presentDays}</TableCell>
                              <TableCell>{summary.halfDays}</TableCell>
                              <TableCell>{summary.paidLeaveDays}</TableCell>
                              <TableCell>{summary.unpaidLeaveDays}</TableCell>
                              <TableCell>{summary.absentDays}</TableCell>
                              <TableCell className="font-semibold">
                                {summary.payableDays}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-xs">
                                {formatINR(salaryPreview.dailySalary)}
                              </TableCell>
                              <TableCell className="font-semibold text-primary whitespace-nowrap">
                                {formatINR(salaryPreview.earnedSalary)}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void openEmployeeHistory(employee)
                                  }
                                >
                                  <History className="size-3.5" />
                                  History
                                </Button>
                              </TableCell>
                            </TableRow>
                          )
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Mark / Edit Single Attendance Dialog */}
      <Dialog open={markDialogOpen} onOpenChange={setMarkDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {targetExistingRecord ? "Edit Attendance" : "Record Attendance"} —{" "}
              {targetEmployee?.fullName}
            </DialogTitle>
            <DialogDescription>
              Date: <span className="font-mono">{markDate}</span>. Duplicate entries for the same employee and date are blocked.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Attendance Status</Label>
              <Select
                value={markStatus}
                onValueChange={(v) => setMarkStatus(v as AttendanceStatus)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ATTENDANCE_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="attendanceNotes">Notes (Optional)</Label>
              <Textarea
                id="attendanceNotes"
                rows={2}
                value={markNotes}
                onChange={(e) => setMarkNotes(e.target.value)}
                placeholder="Late arrival, approved medical leave, etc."
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setMarkDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={markSaving}
                onClick={() => void saveMarkDialog()}
              >
                {markSaving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Attendance"
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Employee Attendance History Dialog */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Attendance History — {historyEmployee?.fullName} (
              {historyEmployee?.employeeCode})
            </DialogTitle>
            <DialogDescription>
              Complete attendance log recorded for this employee.
            </DialogDescription>
          </DialogHeader>

          {historyLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              Loading attendance history...
            </div>
          ) : historyRecords.length === 0 ? (
            <EmptyState
              icon={CalendarCheck2}
              title="No attendance history"
              description="No attendance records have been recorded for this employee yet."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead className="text-right">Edit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historyRecords.map((record) => (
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
                    <TableCell className="text-right">
                      {historyEmployee ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            openMarkDialog(historyEmployee, record)
                          }
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

