import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { updateHolidaySchema } from "@/lib/validators/workforce";
import {
  deleteHolidayRecord,
  updateHolidayRecord,
} from "@/lib/services/workforce-service";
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

  const parsed = updateHolidaySchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid holiday update",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const holiday = await updateHolidayRecord({
      holidayId: id,
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ holiday });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const metadata = await getClientMetadata();
    await deleteHolidayRecord({
      holidayId: id,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleWorkforceError(error);
  }
}

