import { NextResponse } from "next/server";
import { getClientMetadata, revokeSessionByCookie } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";

export async function POST() {
  try {
    const metadata = await getClientMetadata();
    const userId = await revokeSessionByCookie();

    if (userId) {
      await recordAuditLog({
        userId,
        action: "AUTH_LOGOUT",
        entityType: "Session",
        entityId: userId,
        ipAddress: metadata.ipAddress,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Logout error:", error);
    return NextResponse.json({ ok: true });
  }
}
