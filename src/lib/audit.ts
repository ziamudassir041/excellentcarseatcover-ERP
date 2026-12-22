import { getAuthStore, type AuditInput } from "./stores/auth-store";
import type { DbClient, DbTransaction } from "./db";
import type { Prisma } from "@/generated/prisma/client";

export type AuditLogInput = AuditInput;

export async function recordAuditLog(
  input: AuditLogInput,
  client?: DbClient | DbTransaction
): Promise<void> {
  if (client) {
    await client.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        details: input.details as Prisma.InputJsonValue | undefined,
        ipAddress: input.ipAddress ?? null,
      },
    });
    return;
  }

  await getAuthStore().recordAudit(input);
}
