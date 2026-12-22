"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { JsonEmployeeRecord } from "@/lib/stores/json-store";
import {
  createEmployeeSchema,
  EMPLOYEE_STATUSES,
  PAYMENT_METHODS,
  type CreateEmployeeInput,
} from "@/lib/validators/workforce";
import { getTodayIsoDate } from "@/lib/workforce/calculations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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

interface EmployeeFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee?: JsonEmployeeRecord | null;
  onSuccess: () => void;
}

export function EmployeeFormDialog({
  open,
  onOpenChange,
  employee,
  onSuccess,
}: EmployeeFormDialogProps) {
  const isEditing = Boolean(employee);
  const [salaryReason, setSalaryReason] = useState("");
  const [salaryEffectiveDate, setSalaryEffectiveDate] = useState(
    getTodayIsoDate()
  );

  const form = useForm<CreateEmployeeInput>({
    resolver: zodResolver(createEmployeeSchema),
    defaultValues: {
      fullName: "",
      phone: "",
      address: "",
      joiningDate: getTodayIsoDate(),
      designation: "",
      monthlySalary: "",
      paymentMethod: "Cash",
      status: "Active",
      notes: "",
    },
  });

  useEffect(() => {
    if (!open) return;
    if (employee) {
      form.reset({
        fullName: employee.fullName,
        phone: employee.phone,
        address: employee.address,
        joiningDate: employee.joiningDate,
        designation: employee.designation,
        monthlySalary: employee.monthlySalary,
        paymentMethod: employee.paymentMethod,
        status: employee.status,
        notes: employee.notes,
      });
    } else {
      form.reset({
        fullName: "",
        phone: "",
        address: "",
        joiningDate: getTodayIsoDate(),
        designation: "",
        monthlySalary: "",
        paymentMethod: "Cash",
        status: "Active",
        notes: "",
      });
    }
  }, [open, employee, form]);

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setSalaryReason("");
      setSalaryEffectiveDate(getTodayIsoDate());
    }
    onOpenChange(nextOpen);
  }

  const watchedSalary = useWatch({
    control: form.control,
    name: "monthlySalary",
  });
  const watchedPaymentMethod = useWatch({
    control: form.control,
    name: "paymentMethod",
  });
  const watchedStatus = useWatch({
    control: form.control,
    name: "status",
  });
  const salaryChanged =
    isEditing &&
    employee &&
    String(watchedSalary ?? "").trim() !== "" &&
    Number(watchedSalary) !== Number(employee.monthlySalary);

  async function onSubmit(values: CreateEmployeeInput) {
    try {
      const url = isEditing
        ? `/api/employees/${employee!.id}`
        : "/api/employees";
      const method = isEditing ? "PATCH" : "POST";
      const payload = isEditing
        ? {
            ...values,
            salaryChangeReason: salaryChanged ? salaryReason : undefined,
            salaryEffectiveDate: salaryChanged
              ? salaryEffectiveDate
              : undefined,
          }
        : values;

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (!response.ok) {
        toast.error(data.error || "Unable to save employee");
        return;
      }

      toast.success(
        isEditing
          ? `Updated ${data.employee.fullName} (${data.employee.employeeCode})`
          : `Added ${data.employee.fullName} (${data.employee.employeeCode})`
      );
      handleDialogOpenChange(false);
      onSuccess();
    } catch {
      toast.error("Network error while saving employee");
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {isEditing
              ? `Edit Employee (${employee?.employeeCode})`
              : "Add New Employee"}
          </DialogTitle>
          <DialogDescription>
            {isEditing
              ? "Update employee profile, status, or monthly salary. Salary changes are automatically logged in salary history."
              : "Employee ID is automatically generated. Employee profiles are independent from ERP login accounts."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fullName">Full Name</Label>
              <Input
                id="fullName"
                placeholder="Rajesh Kumar"
                {...form.register("fullName")}
              />
              {form.formState.errors.fullName ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.fullName.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone Number</Label>
              <Input
                id="phone"
                placeholder="+91 98765 43210"
                {...form.register("phone")}
              />
              {form.formState.errors.phone ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.phone.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="designation">Job Role / Designation</Label>
              <Input
                id="designation"
                placeholder="Master Tailor"
                {...form.register("designation")}
              />
              {form.formState.errors.designation ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.designation.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="joiningDate">Joining Date</Label>
              <Input
                id="joiningDate"
                type="date"
                {...form.register("joiningDate")}
              />
              {form.formState.errors.joiningDate ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.joiningDate.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="monthlySalary">Monthly Salary (₹)</Label>
              <Input
                id="monthlySalary"
                type="text"
                inputMode="decimal"
                placeholder="15000.00"
                {...form.register("monthlySalary")}
              />
              {form.formState.errors.monthlySalary ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.monthlySalary.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label>Payment Method</Label>
              <Select
                value={watchedPaymentMethod}
                onValueChange={(value) =>
                  form.setValue(
                    "paymentMethod",
                    value as CreateEmployeeInput["paymentMethod"]
                  )
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select method" />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((method) => (
                    <SelectItem key={method} value={method}>
                      {method}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select
                value={watchedStatus ?? "Active"}
                onValueChange={(value) =>
                  form.setValue(
                    "status",
                    value as NonNullable<CreateEmployeeInput["status"]>
                  )
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  {EMPLOYEE_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {salaryChanged ? (
            <div className="grid gap-4 rounded-lg border border-border bg-secondary/40 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="salaryEffectiveDate">
                  Salary Effective Date
                </Label>
                <Input
                  id="salaryEffectiveDate"
                  type="date"
                  value={salaryEffectiveDate}
                  onChange={(e) => setSalaryEffectiveDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salaryReason">Salary Change Reason</Label>
                <Input
                  id="salaryReason"
                  placeholder="Annual increment / role upgrade"
                  value={salaryReason}
                  onChange={(e) => setSalaryReason(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="address">Address</Label>
            <Textarea
              id="address"
              rows={2}
              placeholder="Workshop / residential address"
              {...form.register("address")}
            />
            {form.formState.errors.address ? (
              <p className="text-xs text-destructive">
                {form.formState.errors.address.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes (Optional)</Label>
            <Textarea
              id="notes"
              rows={2}
              placeholder="Shift, stitching specialization, bank note, etc."
              {...form.register("notes")}
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => handleDialogOpenChange(false)}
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
              ) : isEditing ? (
                "Save Changes"
              ) : (
                "Create Employee"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
