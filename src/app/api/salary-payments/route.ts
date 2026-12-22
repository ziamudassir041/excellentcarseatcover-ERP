import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { createSalaryPaymentSchema } from "@/lib/validators/payroll";
import { recordSalaryPayment } from "@/lib/services/payroll-service";
import {
  handleWorkforceError,
  parseJsonBody,
  requireApiSession,
} from "@/lib/workforce/api-helpers";

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const json = await parseJsonBody(request);
  if (!json.ok) return json.response;

  const parsed = createSalaryPaymentSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid payment details",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const result = await recordSalaryPayment({
      input: parsed.data,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}
