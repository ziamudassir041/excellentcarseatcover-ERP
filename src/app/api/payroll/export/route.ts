import { NextResponse } from "next/server";
import { listPayrolls } from "@/lib/services/payroll-service";
import { requireApiSession } from "@/lib/workforce/api-helpers";
import { generatePayrollExcelBuffer } from "@/lib/workforce/payroll-excel";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const now = new Date();
  const year = Number.parseInt(
    searchParams.get("year") ?? String(now.getFullYear()),
    10
  );
  const month = Number.parseInt(
    searchParams.get("month") ?? String(now.getMonth() + 1),
    10
  );

  if (
    !Number.isInteger(year) ||
    year < 1900 ||
    year > 2100 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return NextResponse.json(
      { error: "Invalid month or year" },
      { status: 400 }
    );
  }

  const data = await listPayrolls({ year, month });
  const payments = data.payrolls.flatMap((p) => p.payments);
  const xlsxBuffer = await generatePayrollExcelBuffer({
    payrolls: data.payrolls,
    payments,
    year,
    month,
  });

  const fileName = `payroll-${data.periodKey}.xlsx`;
  return new NextResponse(new Uint8Array(xlsxBuffer), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
