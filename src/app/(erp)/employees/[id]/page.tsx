import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { getEmployeeDetails } from "@/lib/services/workforce-service";
import { WorkforceNotFoundError } from "@/lib/workforce/workforce-errors";
import { EmployeeDetailView } from "@/components/workforce/employee-detail-view";

export const dynamic = "force-dynamic";

export default async function EmployeeDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  await requireAuth();
  const { id } = await params;
  const sp = await searchParams;

  const parsedYear = sp.year ? Number.parseInt(sp.year, 10) : undefined;
  const parsedMonth = sp.month ? Number.parseInt(sp.month, 10) : undefined;
  const year =
    parsedYear && Number.isInteger(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
      ? parsedYear
      : undefined;
  const month =
    parsedMonth && Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12
      ? parsedMonth
      : undefined;

  let details: Awaited<ReturnType<typeof getEmployeeDetails>>;
  try {
    details = await getEmployeeDetails({ employeeId: id, year, month });
  } catch (error) {
    if (error instanceof WorkforceNotFoundError) {
      notFound();
    }
    throw error;
  }

  return <EmployeeDetailView initialDetails={details} />;
}
