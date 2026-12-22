import { ShieldCheck } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col lg:flex-row">
      <aside className="hidden lg:flex lg:w-[42%] xl:w-[38%] flex-col justify-between bg-sidebar text-sidebar-foreground p-10 border-r border-sidebar-border">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground font-bold text-base tracking-tight">
            EC
          </div>
          <div>
            <p className="text-sm font-semibold tracking-wide uppercase text-sidebar-foreground">
              Excellent Car Seat Cover
            </p>
            <p className="text-xs text-sidebar-muted">
              Manufacturing &amp; Business ERP
            </p>
          </div>
        </div>

        <div className="space-y-6 max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight leading-tight text-sidebar-foreground">
            Centralized operations for upholstery craftsmanship and daily factory finance.
          </h1>
          <p className="text-sm leading-relaxed text-sidebar-muted">
            Manage attendance, government holidays, employee advances, monthly payroll, production batches, inventory, and expenses from a single verified system.
          </p>
          <div className="grid gap-3 pt-2 text-sm text-sidebar-foreground/90">
            <div className="flex items-start gap-2.5 rounded-lg border border-sidebar-border bg-sidebar-accent/40 p-3.5">
              <ShieldCheck className="size-4 mt-0.5 text-sidebar-primary shrink-0" />
              <div>
                <p className="font-medium">Database-Backed Security</p>
                <p className="text-xs text-sidebar-muted mt-0.5">
                  Encrypted sessions, strict validation, and complete audit logging separated cleanly from employee HR records.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-sidebar-muted">
          Excellent Car Seat Cover ERP &middot; Internal Operations Portal
        </p>
      </aside>

      <main className="flex-1 flex flex-col justify-center items-center p-4 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="flex lg:hidden items-center justify-center gap-2.5 mb-2">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground font-bold text-sm">
              EC
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                Excellent Car Seat Cover ERP
              </p>
            </div>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
