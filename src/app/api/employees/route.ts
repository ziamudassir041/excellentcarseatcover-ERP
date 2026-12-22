import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import type { EmployeeStatus } from "@/lib/stores/json-store";
import { createEmployeeSchema } from "@/lib/validators/workforce";
import {
  createEmployeeRecord,
  listEmployees,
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
  const search = searchParams.get("search") ?? undefined;
  const rawStatus = searchParams.get("status");
  const status: "All" | EmployeeStatus =
    rawStatus === "Active" || rawStatus === "Inactive" ? rawStatus : "All";

  const result = await listEmployees({ search, status });
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = createEmployeeSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid employee input",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const created = await createEmployeeRecord({
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

