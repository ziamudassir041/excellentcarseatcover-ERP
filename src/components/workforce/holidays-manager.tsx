"use client";

import { useCallback, useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  CalendarDays,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { HolidayType, JsonHolidayRecord } from "@/lib/stores/json-store";
import {
  createHolidaySchema,
  HOLIDAY_TYPES,
  type CreateHolidayInput,
} from "@/lib/validators/workforce";
import {
  formatDisplayDate,
  formatIsoDateParts,
  getDaysInMonth,
  getDayOfWeekUtc,
  getTodayIsoDate,
  isSunday,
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
import { HolidayTypeBadge } from "./status-badge";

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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface HolidaysDataPayload {
  holidays: JsonHolidayRecord[];
  allMonthHolidays: JsonHolidayRecord[];
  upcomingHolidays: JsonHolidayRecord[];
  workingDaysSummary: MonthWorkingDaysSummary;
}

interface HolidaysManagerProps {
  initialYear: number;
  initialMonth: number;
  initialData: HolidaysDataPayload;
}

export function HolidaysManager({
  initialYear,
  initialMonth,
  initialData,
}: HolidaysManagerProps) {
  const [data, setData] = useState<HolidaysDataPayload>(initialData);
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState<number | "all">(initialMonth);
  const [typeFilter, setTypeFilter] = useState<"All" | HolidayType>("All");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] =
    useState<JsonHolidayRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const calendarMonth = month === "all" ? initialMonth : month;

  const form = useForm<CreateHolidayInput>({
    resolver: zodResolver(createHolidaySchema),
    defaultValues: {
      name: "",
      date: getTodayIsoDate(),
      type: "Government Holiday",
      description: "",
    },
  });
  const watchedHolidayType = useWatch({
    control: form.control,
    name: "type",
  });

  const fetchHolidays = useCallback(
    async (
      nextYear = year,
      nextMonth: number | "all" = month,
      nextType: "All" | HolidayType = typeFilter
    ) => {
      try {
        const params = new URLSearchParams();
        params.set("year", String(nextYear));
        if (nextMonth !== "all") params.set("month", String(nextMonth));
        params.set("type", nextType);
        const response = await fetch(`/api/holidays?${params.toString()}`);
        if (!response.ok) throw new Error("Failed to load holidays");
        const json = (await response.json()) as HolidaysDataPayload;
        setData(json);
      } catch {
        toast.error("Unable to load holiday schedule");
      }
    },
    [year, month, typeFilter]
  );

  function openAddDialog(prefillDate?: string) {
    setEditingHoliday(null);
    form.reset({
      name: "",
      date: prefillDate ?? getTodayIsoDate(),
      type: "Government Holiday",
      description: "",
    });
    setDialogOpen(true);
  }

  function openEditDialog(holiday: JsonHolidayRecord) {
    setEditingHoliday(holiday);
    form.reset({
      name: holiday.name,
      date: holiday.date,
      type: holiday.type,
      description: holiday.description,
    });
    setDialogOpen(true);
  }

  async function onSubmit(values: CreateHolidayInput) {
    try {
      const url = editingHoliday
        ? `/api/holidays/${editingHoliday.id}`
        : "/api/holidays";
      const method = editingHoliday ? "PATCH" : "POST";
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error || "Unable to save holiday");
        return;
      }
      toast.success(
        editingHoliday
          ? `Updated holiday "${result.holiday.name}"`
          : `Added holiday "${result.holiday.name}"`
      );
      setDialogOpen(false);
      await fetchHolidays();
    } catch {
      toast.error("Network error while saving holiday");
    }
  }

  async function handleDelete(holiday: JsonHolidayRecord) {
    setDeletingId(holiday.id);
    try {
      const response = await fetch(`/api/holidays/${holiday.id}`, {
        method: "DELETE",
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error || "Unable to delete holiday");
        return;
      }
      toast.success(`Deleted holiday "${holiday.name}"`);
      await fetchHolidays();
    } catch {
      toast.error("Network error while deleting holiday");
    } finally {
      setDeletingId(null);
    }
  }

  const calendarCells = useMemo(() => {
    const firstDayStr = formatIsoDateParts(year, calendarMonth, 1);
    const leadingBlanks = getDayOfWeekUtc(firstDayStr);
    const totalDays = getDaysInMonth(year, calendarMonth);
    const holidayByDate = new Map(
      data.allMonthHolidays.map((h) => [h.date, h])
    );

    const cells: Array<{
      key: string;
      dayNumber: number | null;
      dateStr: string | null;
      isSun: boolean;
      holiday: JsonHolidayRecord | null;
    }> = [];

    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({
        key: `blank-${i}`,
        dayNumber: null,
        dateStr: null,
        isSun: false,
        holiday: null,
      });
    }

    for (let day = 1; day <= totalDays; day++) {
      const dateStr = formatIsoDateParts(year, calendarMonth, day);
      cells.push({
        key: dateStr,
        dayNumber: day,
        dateStr,
        isSun: isSunday(dateStr),
        holiday: holidayByDate.get(dateStr) ?? null,
      });
    }

    return cells;
  }, [year, calendarMonth, data.allMonthHolidays]);

  const yearOptions = [
    initialYear - 1,
    initialYear,
    initialYear + 1,
    initialYear + 2,
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Holiday Management"
        description="Manage paid government, festival, and company holidays. Sundays are auto-detected and never double-deducted."
        actions={
          <Button onClick={() => openAddDialog()}>
            <Plus className="size-4" />
            Add Holiday
          </Button>
        }
      />

      <div className="flex w-full gap-3 overflow-x-auto pb-1 snap-x snap-mandatory sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:pb-0 xl:grid-cols-4">
        <StatCard
          title="Calendar Days"
          value={data.workingDaysSummary.totalCalendarDays}
          subtitle={`${MONTH_NAMES[data.workingDaysSummary.month - 1]} ${data.workingDaysSummary.year}`}
          icon={CalendarDays}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Sundays (Auto)"
          value={data.workingDaysSummary.sundays}
          subtitle="Unpaid weekly offs"
          icon={CalendarDays}
          tone="warning"
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Non-Sunday Holidays"
          value={data.workingDaysSummary.nonSundayHolidays}
          subtitle={
            data.workingDaysSummary.sundayHolidays > 0
              ? `${data.workingDaysSummary.sundayHolidays} on Sunday (not double-deducted)`
              : "Paid holidays deducted from working days"
          }
          icon={CalendarDays}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Working Days"
          value={data.workingDaysSummary.workingDays}
          subtitle="Total − Sundays − Non-Sunday Holidays"
          icon={CalendarDays}
          tone="success"
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">
                Monthly Holiday Calendar — {MONTH_NAMES[calendarMonth - 1]} {year}
              </CardTitle>
              <CardDescription>
                Click any date to add a holiday, or click an existing holiday badge to edit.
              </CardDescription>
            </div>
            <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:flex-wrap sm:items-center">
              <Select
                value={String(month)}
                onValueChange={(v) => {
                  const nextMonth = v === "all" ? "all" : Number.parseInt(v, 10);
                  setMonth(nextMonth);
                  void fetchHolidays(year, nextMonth, typeFilter);
                }}
              >
                <SelectTrigger className="w-full sm:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Months</SelectItem>
                  {MONTH_NAMES.map((label, idx) => (
                    <SelectItem key={label} value={String(idx + 1)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={String(year)}
                onValueChange={(v) => {
                  const nextYear = Number.parseInt(v, 10);
                  setYear(nextYear);
                  void fetchHolidays(nextYear, month, typeFilter);
                }}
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

          <CardContent>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center text-[11px] sm:text-xs font-semibold text-muted-foreground mb-2">
              {WEEKDAYS.map((day) => (
                <div key={day} className="py-1">
                  {day}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {calendarCells.map((cell) => {
                if (!cell.dateStr || cell.dayNumber === null) {
                  return (
                    <div
                      key={cell.key}
                      className="min-h-12 sm:min-h-20 rounded-md border border-transparent bg-muted/20"
                    />
                  );
                }

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() =>
                      cell.holiday
                        ? openEditDialog(cell.holiday)
                        : openAddDialog(cell.dateStr!)
                    }
                    className={`min-h-12 sm:min-h-20 flex flex-col items-start justify-between rounded-md border p-1 sm:p-1.5 text-left transition-colors cursor-pointer ${
                      cell.holiday
                        ? "border-primary/40 bg-secondary/80 hover:bg-secondary"
                        : cell.isSun
                          ? "border-border bg-muted/60 hover:bg-muted"
                          : "border-border bg-card hover:bg-accent/50"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className={`text-[11px] sm:text-xs font-semibold ${
                          cell.isSun ? "text-warning" : "text-foreground"
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                      {cell.isSun ? (
                        <span className="hidden sm:inline text-[10px] font-medium text-warning">
                          Sun
                        </span>
                      ) : null}
                    </div>
                    {cell.holiday ? (
                      <>
                        <span
                          className="sm:hidden h-1.5 w-full rounded-full bg-primary"
                          title={cell.holiday.name}
                        />
                        <span className="hidden sm:block line-clamp-2 w-full rounded bg-primary/10 px-1 py-0.5 text-[10px] font-medium text-primary">
                          {cell.holiday.name}
                        </span>
                      </>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Upcoming Holidays</CardTitle>
            <CardDescription>
              Next scheduled paid holidays from today onward.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.upcomingHolidays.length === 0 ? (
              <EmptyState
                icon={CalendarDays}
                title="No upcoming holidays"
                description="Add government, festival, or company holidays to display upcoming dates."
              />
            ) : (
              data.upcomingHolidays.map((holiday) => (
                <div
                  key={holiday.id}
                  className="rounded-lg border border-border bg-background/70 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-primary">
                      {formatDisplayDate(holiday.date)}
                    </span>
                    <HolidayTypeBadge type={holiday.type} />
                  </div>
                  <p className="text-sm font-medium text-foreground">
                    {holiday.name}
                  </p>
                  {isSunday(holiday.date) ? (
                    <p className="text-[11px] text-warning">
                      Falls on Sunday (not double-deducted)
                    </p>
                  ) : null}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Configured Holidays</CardTitle>
            <CardDescription>
              Filter and manage holidays for {month === "all" ? `all of ${year}` : `${MONTH_NAMES[month - 1]} ${year}`}.
            </CardDescription>
          </div>
          <Select
            value={typeFilter}
            onValueChange={(v) => {
              const nextType = v as "All" | HolidayType;
              setTypeFilter(nextType);
              void fetchHolidays(year, month, nextType);
            }}
          >
            <SelectTrigger className="w-full sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All Holiday Types</SelectItem>
              {HOLIDAY_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>

        <CardContent>
          {data.holidays.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No holidays match filter"
              description="No holidays are configured for the selected month, year, and type."
              action={
                <Button onClick={() => openAddDialog()}>
                  <Plus className="size-4" />
                  Add Holiday
                </Button>
              }
            />
          ) : (
            <div>
              {/* Mobile Holiday Cards (<768px) */}
              <div className="space-y-3 md:hidden">
                {data.holidays.map((holiday) => {
                  const sun = isSunday(holiday.date);
                  return (
                    <div
                      key={holiday.id}
                      className="rounded-lg border border-border bg-background/60 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-semibold text-primary">
                            {formatDisplayDate(holiday.date)}
                          </p>
                          <p className="font-medium text-foreground">
                            {holiday.name}
                          </p>
                        </div>
                        <HolidayTypeBadge type={holiday.type} />
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {sun ? (
                          <Badge variant="warning">On Sunday</Badge>
                        ) : (
                          <Badge variant="outline">Working Day Deducted</Badge>
                        )}
                        {holiday.description ? (
                          <span className="text-muted-foreground">
                            {holiday.description}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1"
                          onClick={() => openEditDialog(holiday)}
                        >
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={deletingId === holiday.id}
                          onClick={() => void handleDelete(holiday)}
                          aria-label={`Delete ${holiday.name}`}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Holiday Table (>=768px) */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Holiday Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Sunday Overlap</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.holidays.map((holiday) => {
                      const sun = isSunday(holiday.date);
                      return (
                        <TableRow key={holiday.id}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">
                            {formatDisplayDate(holiday.date)}
                          </TableCell>
                          <TableCell className="font-medium">
                            {holiday.name}
                          </TableCell>
                          <TableCell>
                            <HolidayTypeBadge type={holiday.type} />
                          </TableCell>
                          <TableCell>
                            {sun ? (
                              <Badge variant="warning">On Sunday</Badge>
                            ) : (
                              <Badge variant="outline">
                                Working Day Deducted
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-xs truncate">
                            {holiday.description || "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEditDialog(holiday)}
                              >
                                <Pencil className="size-3.5" />
                                Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={deletingId === holiday.id}
                                onClick={() => void handleDelete(holiday)}
                                aria-label={`Delete ${holiday.name}`}
                              >
                                <Trash2 className="size-3.5 text-destructive" />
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingHoliday ? "Edit Holiday" : "Add Holiday"}
            </DialogTitle>
            <DialogDescription>
              Duplicate dates are prevented so each calendar date stays unambiguous in working-day calculations.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="holidayName">Holiday Name</Label>
              <Input
                id="holidayName"
                placeholder="Republic Day / Diwali"
                {...form.register("name")}
              />
              {form.formState.errors.name ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.name.message}
                </p>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="holidayDate">Holiday Date</Label>
                <Input
                  id="holidayDate"
                  type="date"
                  {...form.register("date")}
                />
                {form.formState.errors.date ? (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.date.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label>Holiday Type</Label>
                <Select
                  value={watchedHolidayType}
                  onValueChange={(v) =>
                    form.setValue("type", v as CreateHolidayInput["type"])
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HOLIDAY_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="holidayDescription">Description (Optional)</Label>
              <Textarea
                id="holidayDescription"
                rows={2}
                placeholder="Gazetted holiday / workshop closed"
                {...form.register("description")}
              />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="w-full sm:w-auto"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : editingHoliday ? (
                  "Save Holiday"
                ) : (
                  "Add Holiday"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
