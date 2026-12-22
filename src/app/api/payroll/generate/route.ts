import { NextResponse } from "next/server";
import { getClientMetadata } from "@/lib/auth";
import { generatePayrollSchema } from "@/lib/validators/payroll";
import { generateMonthlyPayrolls } from "@/lib/services/payroll-service";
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

  const parsed = generatePayrollSchema.safeParse(json.body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid payroll period",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const result = await generateMonthlyPayrolls({
      year: parsed.data.year,
      month: parsed.data.month,
      employeeId: parsed.data.employeeId || undefined,
      actorUserId: auth.session.user.id,
      ipAddress: metadata.ipAddress,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleWorkforceError(error);
  }
}
