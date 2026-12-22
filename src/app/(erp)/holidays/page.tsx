import { requireAuth } from "@/lib/auth";
import { listHolidays } from "@/lib/services/workforce-service";
import { HolidaysManager } from "@/components/workforce/holidays-manager";

export const dynamic = "force-dynamic";

export default async function HolidaysPage() {
  await requireAuth();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const initialData = await listHolidays({ year, month });

  return (
    <HolidaysManager
      initialYear={year}
      initialMonth={month}
      initialData={initialData}
    />
  );
}

