import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import type { CashTransferMethod } from "@/lib/stores/json-store";
import { createAdvanceSchema } from "@/lib/validators/payroll";
import {
  createAdvanceRecord,
  listAdvances,
} from "@/lib/services/payroll-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search") ?? undefined;
  const employeeId = searchParams.get("employeeId")?.trim() || undefined;
  const startDate = searchParams.get("startDate")?.trim() || undefined;
  const endDate = searchParams.get("endDate")?.trim() || undefined;
  const rawMethod = searchParams.get("paymentMethod");
  const rawYear = searchParams.get("year");
  const rawMonth = searchParams.get("month");

  const parsedYear = rawYear ? Number.parseInt(rawYear, 10) : undefined;
  const parsedMonth = rawMonth ? Number.parseInt(rawMonth, 10) : undefined;
  const year =
    parsedYear !== undefined &&
    Number.isInteger(parsedYear) &&
    parsedYear >= 2000 &&
    parsedYear <= 2100
      ? parsedYear
      : undefined;
  const month =
    parsedMonth !== undefined &&
    Number.isInteger(parsedMonth) &&
    parsedMonth >= 1 &&
    parsedMonth <= 12
      ? parsedMonth
      : undefined;

  const paymentMethod: "All" | CashTransferMethod =
    rawMethod === "Cash" ||
    rawMethod === "UPI" ||
    rawMethod === "Bank Transfer"
      ? rawMethod
      : "All";

  const result = await listAdvances({
    year,
    month,
    search,
    employeeId,
    startDate,
    endDate,
    paymentMethod,
  });

  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = createAdvanceSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid advance details",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const advance = await createAdvanceRecord({
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ advance }, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}
