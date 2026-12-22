import { requireAuth } from "@/lib/auth";
import { listPayrolls } from "@/lib/services/payroll-service";
import { PayrollManager } from "@/components/payroll/payroll-manager";

export const dynamic = "force-dynamic";

export default async function PayrollPage() {
  await requireAuth();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const initialData = await listPayrolls({ year, month, status: "All" });

  return (
    <PayrollManager
      initialYear={year}
      initialMonth={month}
      initialData={initialData}
    />
  );
}
