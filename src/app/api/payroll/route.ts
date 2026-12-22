import { NextResponse } from "next/server";
import type { PayrollStatus } from "@/lib/stores/json-store";
import { listPayrolls } from "@/lib/services/payroll-service";
import { requireApiSession } from "@/lib/workforce/api-helpers";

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

  const search = searchParams.get("search") ?? undefined;
  const rawStatus = searchParams.get("status");
  const status: "All" | PayrollStatus =
    rawStatus === "Draft" ||
    rawStatus === "Under Review" ||
    rawStatus === "Finalized" ||
    rawStatus === "Partially Paid" ||
    rawStatus === "Paid"
      ? rawStatus
      : "All";

  const result = await listPayrolls({ year, month, search, status });
  return NextResponse.json(result);
}
