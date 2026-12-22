import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { updateAttendanceSchema } from "@/lib/validators/workforce";
import { updateAttendanceRecord } from "@/lib/services/workforce-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = updateAttendanceSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid attendance update",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const record = await updateAttendanceRecord({
      attendanceId: id,
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ record });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

