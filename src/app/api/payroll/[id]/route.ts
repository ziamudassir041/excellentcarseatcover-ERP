import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { updatePayrollReviewSchema } from "@/lib/validators/payroll";
import {
  getPayrollDetails,
  reviewOrFinalizePayroll,
} from "@/lib/services/payroll-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const details = await getPayrollDetails(id);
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

  const parsed = updatePayrollReviewSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid payroll update",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const payroll = await reviewOrFinalizePayroll({
      payrollId: id,
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json({ payroll });
  } catch (error) {
    return handleWorkforceError(error);
  }
}
