import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import type { EmployeeStatus } from "@/lib/stores/json-store";
import { createAttendanceSchema } from "@/lib/validators/workforce";
import {
  getDailyAttendanceView,
  getEmployeeDetails,
  getMonthlyAttendanceView,
  recordSingleAttendance,
} from "@/lib/services/workforce-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";
import { getTodayIsoDate, isValidIsoDate } from "@/lib/workforce/calculations";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode") || "daily";
  const search = searchParams.get("search") ?? undefined;
  const rawStatus = searchParams.get("status");
  const statusFilter: "All" | EmployeeStatus =
    rawStatus === "Active" || rawStatus === "Inactive" || rawStatus === "All"
      ? rawStatus
      : mode === "daily"
        ? "Active"
        : "All";

  if (mode === "history") {
    const employeeId = searchParams.get("employeeId")?.trim();
    if (!employeeId) {
      return NextResponse.json(
        { error: "employeeId is required for history mode" },
        { status: 400 }
      );
    }
    try {
      const rawYear = searchParams.get("year");
      const rawMonth = searchParams.get("month");
      const year = rawYear ? Number.parseInt(rawYear, 10) : undefined;
      const month = rawMonth ? Number.parseInt(rawMonth, 10) : undefined;
      const details = await getEmployeeDetails({ employeeId, year, month });
      return NextResponse.json(details);
    } catch (error) {
      return handleWorkforceError(error);
    }
  }

  if (mode === "monthly") {
    const now = new Date();
    const year = Number.parseInt(
      searchParams.get("year") ?? String(now.getFullYear()),
      10
    );
    const month = Number.parseInt(
      searchParams.get("month") ?? String(now.getMonth() + 1),
      10
    );
    if (
      !Number.isInteger(year) ||
      year < 1900 ||
      year > 2100 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      return NextResponse.json(
        { error: "Invalid month or year" },
        { status: 400 }
      );
    }

    const monthly = await getMonthlyAttendanceView({
      year,
      month,
      search,
      statusFilter,
    });
    return NextResponse.json(monthly);
  }

  const date = searchParams.get("date")?.trim() || getTodayIsoDate();
  if (!isValidIsoDate(date)) {
    return NextResponse.json(
      { error: "Enter a valid date (YYYY-MM-DD)" },
      { status: 400 }
    );
  }

  const daily = await getDailyAttendanceView({
    date,
    search,
    statusFilter,
  });
  return NextResponse.json(daily);
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = createAttendanceSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid attendance payload",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const record = await recordSingleAttendance({
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ record }, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

