import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { updateEmployeeSchema } from "@/lib/validators/workforce";
import {
  getEmployeeDetails,
  updateEmployeeRecord,
} from "@/lib/services/workforce-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const rawYear = searchParams.get("year");
  const rawMonth = searchParams.get("month");

  const year = rawYear ? Number.parseInt(rawYear, 10) : undefined;
  const month = rawMonth ? Number.parseInt(rawMonth, 10) : undefined;

  if (
    (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) ||
    (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12))
  ) {
    return NextResponse.json(
      { error: "Invalid month or year filter" },
      { status: 400 }
    );
  }

  try {
    const details = await getEmployeeDetails({
      employeeId: id,
      year,
      month,
    });
    return NextResponse.json(details);
  } catch (error) {
    return handleWorkforceError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = updateEmployeeSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid employee update",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const updated = await updateEmployeeRecord({
      employeeId: id,
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json(updated);
  } catch (error) {
    return handleWorkforceError(error);
  }
}

