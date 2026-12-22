import { requireAuth } from "@/lib/auth";
import { getAuthStore } from "@/lib/stores/auth-store";
import { PageHeader } from "@/components/erp/page-header";
import { AccountManager } from "@/components/account/account-manager";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const session = await requireAuth();
  const users = await getAuthStore().listUsers();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account & Security"
        description="Manage your ERP authentication credentials and authorized login accounts."
      />

      <AccountManager
        currentUser={{
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          createdAt: session.user.createdAt.toISOString(),
        }}
        sessionExpiresAt={session.expiresAt.toISOString()}
        initialUsers={users.map((user) => ({
          ...user,
          createdAt: user.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
