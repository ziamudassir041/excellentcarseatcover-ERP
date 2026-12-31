import { z } from "zod";
import { isValidIsoDate, parseMoneyToPaise } from "../workforce/calculations";

const isoDateField = z
  .string()
  .trim()
  .refine((val) => isValidIsoDate(val), {
    message: "Enter a valid calendar date (YYYY-MM-DD)",
  });

const positiveMoneyField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? val.toString() : val.trim()))
  .superRefine((val, ctx) => {
    if (!/^\d+(\.\d{1,2})?$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid amount with up to 2 decimal places",
      });
      return;
    }
    const paise = parseMoneyToPaise(val);
    if (paise <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Amount must be greater than zero",
      });
    } else if (paise > 100_000_000n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Amount exceeds allowed limit",
      });
    }
  });

const nonNegativeMoneyField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? val.toString() : val.trim()))
  .superRefine((val, ctx) => {
    if (!/^\d+(\.\d{1,2})?$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid amount with up to 2 decimal places",
      });
      return;
    }
    const paise = parseMoneyToPaise(val);
    if (paise < 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Amount cannot be negative",
      });
    } else if (paise > 100_000_000n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Amount exceeds allowed limit",
      });
    }
  });

const signedMoneyField = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === "number" ? val.toString() : val.trim()))
  .refine((val) => /^-?\d+(\.\d{1,2})?$/.test(val), {
    message: "Enter a valid signed adjustment amount (e.g. 500.00 or -250.00)",
  });

export const CASH_TRANSFER_METHODS = [
  "Cash",
  "UPI",
  "Bank Transfer",
] as const;

export const PAYROLL_STATUSES = [
  "Draft",
  "Under Review",
  "Finalized",
  "Partially Paid",
  "Paid",
] as const;

export const createAdvanceSchema = z.object({
  employeeId: z.string().trim().min(1, "Employee is required"),
  advanceDate: isoDateField,
  amount: positiveMoneyField,
  paymentMethod: z.enum(CASH_TRANSFER_METHODS),
  referenceNumber: z.string().trim().max(80).optional().default(""),
  reason: z
    .string()
    .trim()
    .min(2, "Provide a reason or note for the advance")
    .max(300, "Reason must be at most 300 characters"),
});

export const correctAdvanceSchema = z.object({
  action: z.enum(["Correction", "Reversal"]),
  newAmount: positiveMoneyField.optional(),
  advanceDate: isoDateField.optional(),
  paymentMethod: z.enum(CASH_TRANSFER_METHODS).optional(),
  referenceNumber: z.string().trim().max(80).optional(),
  reason: z
    .string()
    .trim()
    .max(300, "Reason must be at most 300 characters")
    .optional()
    .default(""),
});

export const generatePayrollSchema = z.object({
  year: z.number().int().min(1900).max(2100),
  month: z.number().int().min(1).max(12),
  employeeId: z.string().trim().optional(),
});

export const SALARY_CALCULATION_MODES = ["Regular", "Irregular"] as const;

export const updatePayrollReviewSchema = z.object({
  action: z.enum([
    "review",
    "recalculate",
    "finalize",
    "setSalaryMode",
    "markPaid",
  ]),
  salaryMode: z.enum(SALARY_CALCULATION_MODES).optional(),
  advanceDeduction: nonNegativeMoneyField.optional(),
  reviewNotes: z.string().trim().max(400).optional(),
  status: z.enum(["Draft", "Under Review"]).optional(),
});

export const adjustPayrollSchema = z.object({
  adjustmentType: z.enum([
    "Earnings Adjustment",
    "Advance Deduction Adjustment",
    "Finalization Reversal",
  ]),
  amountDelta: signedMoneyField.optional(),
  newAdvanceDeduction: nonNegativeMoneyField.optional(),
  reason: z
    .string()
    .trim()
    .min(3, "Adjustment or reversal reason is required")
    .max(300),
});

export const createSalaryPaymentSchema = z.object({
  payrollId: z.string().trim().min(1, "Payroll record is required"),
  paymentDate: isoDateField,
  amount: positiveMoneyField,
  paymentMethod: z.enum(CASH_TRANSFER_METHODS),
  referenceNumber: z.string().trim().max(80).optional().default(""),
  notes: z.string().trim().max(300).optional().default(""),
});

export type CreateAdvanceInput = z.input<typeof createAdvanceSchema>;
export type CorrectAdvanceInput = z.input<typeof correctAdvanceSchema>;
export type GeneratePayrollInput = z.input<typeof generatePayrollSchema>;
export type UpdatePayrollReviewInput = z.input<typeof updatePayrollReviewSchema>;
export type AdjustPayrollInput = z.input<typeof adjustPayrollSchema>;
export type CreateSalaryPaymentInput = z.input<typeof createSalaryPaymentSchema>;
