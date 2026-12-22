import { requireAuth } from "@/lib/auth";
import { listAdvances } from "@/lib/services/payroll-service";
import { AdvancesManager } from "@/components/payroll/advances-manager";

export const dynamic = "force-dynamic";

export default async function AdvancesPage() {
  await requireAuth();
  const initialData = await listAdvances();

  return <AdvancesManager initialData={initialData} />;
}
