import Link from "next/link";
import {
  Activity,
  CheckCircle2,
  Database,
  KeyRound,
  Mail,
  ShieldCheck,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { isEmailDeliveryConfigured } from "@/lib/email";
import { getDataStorageMode } from "@/lib/env";
import { listEmployees } from "@/lib/services/workforce-service";
import { getAuthStore } from "@/lib/stores/auth-store";
import { formatDisplayDateTime } from "@/lib/workforce/calculations";
import { PageHeader } from "@/components/erp/page-header";
import { StatCard } from "@/components/erp/stat-card";
import { EmptyState } from "@/components/erp/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const dynamic = "force-dynamic";

const PHASE_ROADMAP = [
  {
    phase: "Phase 1",
    title: "Foundation, Storage, Auth & Layout",
    status: "Active",
    description:
      "Next.js App Router, Tailwind CSS, Prisma schema, session authentication, password reset, and brown-and-cream dashboard shell.",
  },
  {
    phase: "Phase 2",
    title: "Employees, Attendance & Holidays",
    status: "Upcoming",
    description:
      "Employee HR directory, Sunday auto-detection, holiday calendar, and daily/bulk attendance tracking.",
  },
  {
    phase: "Phase 3",
    title: "Advances, Salary Engine & Payroll",
    status: "Upcoming",
    description:
      "Decimal-safe salary calculations, advance carry-forward, payroll finalization locks, and PDF/Excel salary slips.",
  },
  {
    phase: "Phase 4",
    title: "Customers, Orders, Inventory, Production & Expenses",
    status: "Upcoming",
    description:
      "Full car seat cover manufacturing, stock, customer orders, and daily expense tracking.",
  },
  {
    phase: "Phase 5",
    title: "Reports, Analytics & Deployment Prep",
    status: "Upcoming",
    description:
      "Cross-module reporting, business charts, security checks, and Vercel production readiness.",
  },
] as const;

export default async function DashboardPage() {
  const session = await requireAuth();
  const store = getAuthStore();
  const now = new Date();
  const emailConfigured = isEmailDeliveryConfigured();
  const storageMode = getDataStorageMode();

  const [
    totalUsers,
    activeSessions,
    totalAuditEvents,
    recentLogs,
    employeeStats,
  ] = await Promise.all([
    store.countUsers({ activeOnly: true }),
    store.countActiveSessions(now),
    store.countAuditLogs(),
    store.listRecentAuditLogs(8),
    listEmployees(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${session.user.name}`}
        description={
          storageMode === "json"
            ? "Phase 1 ERP workspace running in temporary local data.json test mode with database-style session tracking."
            : "Phase 1 ERP workspace connected to Neon PostgreSQL with database-backed sessions and audit logging."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={storageMode === "json" ? "warning" : "success"}>
              {storageMode === "json"
                ? "Local Test Store (data.json)"
                : "Neon PostgreSQL"}
            </Badge>
            <Button asChild variant="outline">
              <Link href="/account">
                <ShieldCheck className="size-4" />
                Account &amp; Security
              </Link>
            </Button>
          </div>
        }
      />

      <div className="flex w-full gap-3 overflow-x-auto pb-1 snap-x snap-mandatory sm:grid sm:grid-cols-3 sm:gap-4 sm:overflow-visible sm:pb-0">
        <StatCard
          title="Total Employees"
          value={employeeStats.totalCount}
          subtitle="All staff profiles recorded"
          icon={Users}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Active Employees"
          value={employeeStats.activeCount}
          subtitle="Eligible for daily attendance"
          icon={UserCheck}
          tone="success"
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Inactive Employees"
          value={employeeStats.inactiveCount}
          subtitle="History retained; blocked from new marks"
          icon={UserX}
          tone="warning"
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
      </div>

      <div className="flex w-full gap-3 overflow-x-auto pb-1 snap-x snap-mandatory sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:pb-0 xl:grid-cols-4">
        <StatCard
          title="ERP Login Accounts"
          value={totalUsers}
          subtitle="Unified ERP access (no RBAC)"
          icon={Users}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Active Sessions"
          value={activeSessions}
          subtitle={
            storageMode === "json"
              ? "Verified sessions in data.json"
              : "Verified PostgreSQL sessions"
          }
          icon={KeyRound}
          tone="success"
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Security Audit Events"
          value={totalAuditEvents}
          subtitle="Recorded authentication events"
          icon={Activity}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
        <StatCard
          title="Password Reset Email"
          value={emailConfigured ? "Configured" : "Not Configured"}
          subtitle={
            emailConfigured
              ? "SMTP credentials active"
              : "Set SMTP_* vars in .env"
          }
          icon={Mail}
          tone={emailConfigured ? "success" : "warning"}
          className="min-w-[220px] shrink-0 snap-start sm:min-w-0"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="size-4 text-primary" />
              Recent Security &amp; Audit Activity
            </CardTitle>
            <CardDescription>
              Live entries recorded for sign-ins, account changes, and password resets.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {recentLogs.length === 0 ? (
              <EmptyState
                icon={Database}
                title="No audit events yet"
                description="Authentication and security actions will appear here automatically."
              />
            ) : (
              <div>
                <div className="space-y-2.5 md:hidden">
                  {recentLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          variant="secondary"
                          className="font-mono text-[11px]"
                        >
                          {entry.action}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground">
                          {formatDisplayDateTime(entry.createdAt)}
                        </span>
                      </div>
                      <div className="text-xs">
                        {entry.user ? (
                          <p className="font-medium text-foreground truncate">
                            {entry.user.name}{" "}
                            <span className="font-normal text-muted-foreground">
                              ({entry.user.email})
                            </span>
                          </p>
                        ) : (
                          <span className="text-muted-foreground">
                            System / Unauthenticated
                          </span>
                        )}
                        <p className="text-muted-foreground">
                          Entity: {entry.entityType}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Action</TableHead>
                        <TableHead>User</TableHead>
                        <TableHead>Entity</TableHead>
                        <TableHead>Timestamp</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recentLogs.map((entry) => (
                        <TableRow key={entry.id}>
                          <TableCell>
                            <Badge
                              variant="secondary"
                              className="font-mono text-[11px]"
                            >
                              {entry.action}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm">
                            {entry.user ? (
                              <div className="min-w-0">
                                <p className="font-medium text-foreground truncate">
                                  {entry.user.name}
                                </p>
                                <p className="text-xs text-muted-foreground truncate">
                                  {entry.user.email}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                System / Unauthenticated
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {entry.entityType}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {formatDisplayDateTime(entry.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="size-4 text-primary" />
              ERP Implementation Phases
            </CardTitle>
            <CardDescription>
              Modules roll out systematically with database migrations and calculation verification per phase.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {PHASE_ROADMAP.map((item) => (
              <div
                key={item.phase}
                className="rounded-lg border border-border bg-background/70 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-primary">
                    {item.phase}
                  </span>
                  <Badge
                    variant={item.status === "Active" ? "success" : "outline"}
                  >
                    {item.status}
                  </Badge>
                </div>
                <p className="mt-1 text-sm font-medium text-foreground">
                  {item.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
