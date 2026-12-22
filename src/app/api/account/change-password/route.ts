import { NextResponse } from "next/server";
import { changePasswordSchema } from "@/lib/validators/auth";
import { getClientMetadata, getCurrentSession } from "@/lib/auth";
import {
  changeAuthenticatedPassword,
  InvalidCurrentPasswordError,
} from "@/lib/services/auth-service";

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid password update input",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    await changeAuthenticatedPassword({
      userId: session.user.id,
      currentSessionId: session.sessionId,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword,
      metadata,
    });

    return NextResponse.json({
      message: "Password changed and other active sessions signed out.",
    });
  } catch (error) {
    if (error instanceof InvalidCurrentPasswordError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Change password error:", error);
    return NextResponse.json(
      { error: "Unable to change password right now." },
      { status: 500 }
    );
  }
}
