import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import type { HolidayType } from "@/lib/stores/json-store";
import { createHolidaySchema } from "@/lib/validators/workforce";
import {
  createHolidayRecord,
  listHolidays,
} from "@/lib/services/workforce-service";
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
  const rawYear = searchParams.get("year");
  const rawMonth = searchParams.get("month");
  const rawType = searchParams.get("type");

  const year = rawYear ? Number.parseInt(rawYear, 10) : undefined;
  const month = rawMonth ? Number.parseInt(rawMonth, 10) : undefined;

  if (
    (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) ||
    (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12))
  ) {
    return NextResponse.json(
      { error: "Invalid month or year parameter" },
      { status: 400 }
    );
  }

  const type: "All" | HolidayType =
    rawType === "Government Holiday" ||
    rawType === "Festival Holiday" ||
    rawType === "Company Holiday"
      ? rawType
      : "All";

  const result = await listHolidays({ year, month, type });
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = createHolidaySchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid holiday details",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const holiday = await createHolidayRecord({
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ holiday }, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

