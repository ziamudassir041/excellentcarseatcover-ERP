import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { correctAdvanceSchema } from "@/lib/validators/payroll";
import { correctOrReverseAdvance } from "@/lib/services/payroll-service";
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

  const parsed = correctAdvanceSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message || "Invalid advance adjustment input",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const result = await correctOrReverseAdvance({
      advanceId: id,
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleWorkforceError(error);
  }
}
