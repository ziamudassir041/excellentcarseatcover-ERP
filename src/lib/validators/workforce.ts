import { z } from "zod";
import { isValidIsoDate, parseMoneyToPaise } from "../workforce/calculations";

const isoDateField = z
  .string()
  .trim()
  .refine((val) => isValidIsoDate(val), {
    message: "Enter a valid calendar date (YYYY-MM-DD)",
  });

const salaryField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? val.toString() : val.trim()))
  .superRefine((val, ctx) => {
    if (!/^\d+(\.\d{1,2})?$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid monthly salary with up to 2 decimal places",
      });
      return;
    }
    const paise = parseMoneyToPaise(val);
    if (paise <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Monthly salary must be greater than zero",
      });
    } else if (paise > 100_000_000n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Monthly salary exceeds allowed limit",
      });
    }
  });

export const PAYMENT_METHODS = [
  "Cash",
  "UPI",
  "Bank Transfer",
  "Cheque",
] as const;

export const EMPLOYEE_STATUSES = ["Active", "Inactive"] as const;

export const ATTENDANCE_STATUSES = [
  "Present",
  "Absent",
  "Half Day",
  "Paid Leave",
  "Unpaid Leave",
  "Sunday / Weekly Off",
  "Government Holiday",
] as const;

export const HOLIDAY_TYPES = [
  "Government Holiday",
  "Festival Holiday",
  "Company Holiday",
] as const;

export const createEmployeeSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be at most 100 characters"),
  phone: z
    .string()
    .trim()
    .min(7, "Phone number must be at least 7 characters")
    .max(20, "Phone number must be at most 20 characters")
    .refine((val) => /^[+\d\s()-]+$/.test(val), {
      message: "Phone number contains invalid characters",
    }),
  address: z
    .string()
    .trim()
    .min(3, "Address must be at least 3 characters")
    .max(300, "Address must be at most 300 characters"),
  joiningDate: isoDateField,
  designation: z
    .string()
    .trim()
    .min(2, "Job role / designation is required")
    .max(80, "Designation must be at most 80 characters"),
  monthlySalary: salaryField,
  paymentMethod: z.enum(PAYMENT_METHODS),
  status: z.enum(EMPLOYEE_STATUSES).default("Active"),
  notes: z.string().trim().max(500).optional().default(""),
});

export const updateEmployeeSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100)
    .optional(),
  phone: z
    .string()
    .trim()
    .min(7, "Phone number must be at least 7 characters")
    .max(20)
    .refine((val) => /^[+\d\s()-]+$/.test(val), {
      message: "Phone number contains invalid characters",
    })
    .optional(),
  address: z
    .string()
    .trim()
    .min(3, "Address must be at least 3 characters")
    .max(300)
    .optional(),
  joiningDate: isoDateField.optional(),
  designation: z.string().trim().min(2).max(80).optional(),
  monthlySalary: salaryField.optional(),
  salaryChangeReason: z.string().trim().max(200).optional(),
  salaryEffectiveDate: isoDateField.optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const createAttendanceSchema = z.object({
  employeeId: z.string().trim().min(1, "Employee is required"),
  date: isoDateField,
  status: z.enum(ATTENDANCE_STATUSES),
  notes: z.string().trim().max(300).optional().default(""),
});

export const bulkAttendanceSchema = z.object({
  employeeIds: z
    .array(z.string().trim().min(1))
    .min(1, "Select at least one employee"),
  date: isoDateField,
  status: z.enum(ATTENDANCE_STATUSES),
  notes: z.string().trim().max(300).optional().default(""),
  overwriteExisting: z.boolean().optional().default(false),
});

export const updateAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES),
  notes: z.string().trim().max(300).optional().default(""),
});

export const createHolidaySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Holiday name must be at least 2 characters")
    .max(120, "Holiday name must be at most 120 characters"),
  date: isoDateField,
  type: z.enum(HOLIDAY_TYPES),
  description: z.string().trim().max(400).optional().default(""),
});

export const updateHolidaySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  date: isoDateField.optional(),
  type: z.enum(HOLIDAY_TYPES).optional(),
  description: z.string().trim().max(400).optional(),
});

export type CreateEmployeeInput = z.input<typeof createEmployeeSchema>;
export type UpdateEmployeeInput = z.input<typeof updateEmployeeSchema>;
export type CreateAttendanceInput = z.input<typeof createAttendanceSchema>;
export type BulkAttendanceInput = z.input<typeof bulkAttendanceSchema>;
export type UpdateAttendanceInput = z.input<typeof updateAttendanceSchema>;
export type CreateHolidayInput = z.input<typeof createHolidaySchema>;
export type UpdateHolidayInput = z.input<typeof updateHolidaySchema>;

