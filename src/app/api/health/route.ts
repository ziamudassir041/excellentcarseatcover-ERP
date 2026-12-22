import { NextResponse } from "next/server";
import { isEmailDeliveryConfigured } from "@/lib/email";
import { getAuthStore } from "@/lib/stores/auth-store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await getAuthStore().checkHealth();
    return NextResponse.json({
      status: "ok",
      storage: result.mode,
      database: result.mode === "prisma" ? "connected" : "local-json",
      emailConfigured: isEmailDeliveryConfigured(),
    });
  } catch (error) {
    console.error("Health check storage error:", error);
    return NextResponse.json(
      {
        status: "degraded",
        database: "disconnected",
        emailConfigured: isEmailDeliveryConfigured(),
      },
      { status: 503 }
    );
  }
}
