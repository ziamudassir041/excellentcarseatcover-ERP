import { requireAuth } from "@/lib/auth";
import {
  getDailyAttendanceView,
  getMonthlyAttendanceView,
} from "@/lib/services/workforce-service";
import { getTodayIsoDate } from "@/lib/workforce/calculations";
import { AttendanceManager } from "@/components/workforce/attendance-manager";

export const dynamic = "force-dynamic";

export default async function AttendancePage() {
  await requireAuth();
  const today = getTodayIsoDate();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const [initialDaily, initialMonthly] = await Promise.all([
    getDailyAttendanceView({ date: today, statusFilter: "Active" }),
    getMonthlyAttendanceView({ year, month, statusFilter: "All" }),
  ]);

  return (
    <AttendanceManager
      initialDate={today}
      initialDaily={initialDaily}
      initialMonthly={initialMonthly}
    />
  );
}

