import { requireAuth } from "@/lib/auth";
import { listEmployees } from "@/lib/services/workforce-service";
import { EmployeesManager } from "@/components/workforce/employees-manager";

export const dynamic = "force-dynamic";

export default async function EmployeesPage() {
  await requireAuth();
  const initialData = await listEmployees();

  return <EmployeesManager initialData={initialData} />;
}

