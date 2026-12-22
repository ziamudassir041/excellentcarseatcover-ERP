import { NextResponse } from "next/server";
import { getPayrollDetails } from "@/lib/services/payroll-service";
import {
  handleWorkforceError,
  requireApiSession,
} from "@/lib/workforce/api-helpers";
import { generatePayslipPdfBuffer } from "@/lib/workforce/payslip-pdf";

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
    const pdfBuffer = generatePayslipPdfBuffer(
      details.payroll,
      details.payments
    );
    const safeFileName = `payslip-${details.payroll.employeeCode}-${details.payroll.periodKey}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleWorkforceError(error);
  }
}
