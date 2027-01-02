import { requireAuth } from "@/lib/auth";
import { listAdvances } from "@/lib/services/payroll-service";
import { AdvancesManager } from "@/components/payroll/advances-manager";

export const dynamic = "force-dynamic";

export default async function AdvancesPage() {
  await requireAuth();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const initialData = await listAdvances({ year, month });

  return (
    <AdvancesManager
      initialYear={year}
      initialMonth={month}
      initialData={initialData}
    />
  );
}
