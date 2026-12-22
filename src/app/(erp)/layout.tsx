import { requireAuth } from "@/lib/auth";
import { ErpShell } from "@/components/erp/erp-shell";

export const dynamic = "force-dynamic";

export default async function ProtectedErpLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireAuth();

  return (
    <ErpShell
      user={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      }}
    >
      {children}
    </ErpShell>
  );
}
