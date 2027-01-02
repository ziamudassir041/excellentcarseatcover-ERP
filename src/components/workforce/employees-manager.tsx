"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type {
  EmployeeStatus,
  JsonEmployeeRecord,
} from "@/lib/stores/json-store";
import { formatDisplayDate, formatINR } from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { EmptyState } from "@/components/erp/empty-state";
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
import { EmployeeStatusBadge } from "./status-badge";
import { EmployeeFormDialog } from "./employee-form-dialog";

interface EmployeesManagerProps {
  initialData: {
    employees: JsonEmployeeRecord[];
    totalCount: number;
    activeCount: number;
    inactiveCount: number;
  };
}

export function EmployeesManager({ initialData }: EmployeesManagerProps) {
  const [data, setData] = useState(initialData);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | EmployeeStatus>(
    "All"
  );
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] =
    useState<JsonEmployeeRecord | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const fetchEmployees = useCallback(
    async (nextSearch = search, nextStatus = statusFilter) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (nextSearch.trim()) params.set("search", nextSearch.trim());
        params.set("status", nextStatus);
        const response = await fetch(`/api/employees?${params.toString()}`);
        if (!response.ok) {
          throw new Error("Failed to load employees");
        }
        const json = await response.json();
        setData(json);
      } catch {
        toast.error("Unable to refresh employee directory");
      } finally {
        setLoading(false);
      }
    },
    [search, statusFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchEmployees(search, statusFilter);
    }, 180);
    return () => clearTimeout(timer);
  }, [search, statusFilter, fetchEmployees]);

  async function handleToggleStatus(employee: JsonEmployeeRecord) {
    const nextStatus: EmployeeStatus =
      employee.status === "Active" ? "Inactive" : "Active";
    setTogglingId(employee.id);
    try {
      const response = await fetch(`/api/employees/${employee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error || "Unable to update employee status");
        return;
      }
      toast.success(
        `${employee.fullName} marked ${nextStatus}. Historical attendance records preserved.`
      );
      await fetchEmployees();
    } catch {
      toast.error("Network error while updating status");
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Management"
        description="Maintain workshop staff directory, designations, monthly salary history, and active employment status."
        actions={
          <Button
            onClick={() => {
              setEditingEmployee(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="size-4" />
            Add Employee
          </Button>
        }
      />

      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Staff Directory</CardTitle>
            <CardDescription>
              Search by full name, employee ID, phone number, or job role.
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ID, phone..."
                className="pl-9"
              />
            </div>
            <Select
              value={statusFilter}
              onValueChange={(value) =>
                setStatusFilter(value as "All" | EmployeeStatus)
              }
            >
              <SelectTrigger className="w-full sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All Statuses</SelectItem>
                <SelectItem value="Active">Active</SelectItem>
                <SelectItem value="Inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent>
          {data.employees.length === 0 ? (
            <EmptyState
              icon={Users}
              title={
                search || statusFilter !== "All"
                  ? "No matching employees"
                  : "No employees added yet"
              }
              description={
                search || statusFilter !== "All"
                  ? "Adjust your search term or status filter."
                  : "Add your tailors, cutters, stitching operators, and helpers to begin tracking attendance."
              }
              action={
                !search && statusFilter === "All" ? (
                  <Button
                    onClick={() => {
                      setEditingEmployee(null);
                      setDialogOpen(true);
                    }}
                  >
                    <Plus className="size-4" />
                    Add First Employee
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className={loading ? "opacity-70 transition-opacity" : ""}>
              {/* Mobile Staff Cards (<768px) */}
              <div className="space-y-2 md:hidden">
                {data.employees.map((employee) => (
                  <Link
                    key={employee.id}
                    href={`/employees/${employee.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-4 py-3.5 transition-colors hover:bg-accent/50 active:bg-accent"
                  >
                    <span className="font-semibold text-foreground truncate">
                      {employee.fullName}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                ))}
              </div>

              {/* Desktop Staff Table (>=768px) */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee ID</TableHead>
                      <TableHead>Full Name</TableHead>
                      <TableHead>Role / Designation</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Monthly Salary</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.employees.map((employee) => (
                      <TableRow key={employee.id}>
                        <TableCell className="font-mono text-xs font-semibold text-primary">
                          {employee.employeeCode}
                        </TableCell>
                        <TableCell>
                          <div className="min-w-0">
                            <Link
                              href={`/employees/${employee.id}`}
                              className="font-medium text-foreground hover:text-primary hover:underline"
                            >
                              {employee.fullName}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              Joined {formatDisplayDate(employee.joiningDate)}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>{employee.designation}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {employee.phone}
                        </TableCell>
                        <TableCell className="font-medium whitespace-nowrap">
                          {formatINR(employee.monthlySalary)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {employee.paymentMethod}
                        </TableCell>
                        <TableCell>
                          <EmployeeStatusBadge status={employee.status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button asChild size="sm" variant="outline">
                              <Link href={`/employees/${employee.id}`}>
                                <Eye className="size-3.5" />
                                Details
                              </Link>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingEmployee(employee);
                                setDialogOpen(true);
                              }}
                            >
                              <Pencil className="size-3.5" />
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={togglingId === employee.id}
                              onClick={() => void handleToggleStatus(employee)}
                              title={
                                employee.status === "Active"
                                  ? "Deactivate employee"
                                  : "Activate employee"
                              }
                            >
                              {employee.status === "Active" ? (
                                <UserMinus className="size-3.5 text-destructive" />
                              ) : (
                                <UserCheck className="size-3.5 text-success" />
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <EmployeeFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        employee={editingEmployee}
        onSuccess={() => void fetchEmployees()}
      />
    </div>
  );
}

