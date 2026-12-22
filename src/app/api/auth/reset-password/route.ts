import { NextResponse } from "next/server";
import { resetPasswordSchema } from "@/lib/validators/auth";
import { clearSessionCookie, getClientMetadata } from "@/lib/auth";
import {
  completePasswordReset,
  InvalidResetTokenError,
} from "@/lib/services/auth-service";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid reset password input",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    await completePasswordReset({
      token: parsed.data.token,
      newPassword: parsed.data.password,
      metadata,
    });

    await clearSessionCookie();

    return NextResponse.json({
      message: "Your password has been updated. Please sign in with your new password.",
    });
  } catch (error) {
    if (error instanceof InvalidResetTokenError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Reset password error:", error);
    return NextResponse.json(
      { error: "Unable to reset password right now. Please try again." },
      { status: 500 }
    );
  }
}
