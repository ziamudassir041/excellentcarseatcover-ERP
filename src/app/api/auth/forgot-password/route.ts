import { NextResponse } from "next/server";
import { forgotPasswordSchema } from "@/lib/validators/auth";
import { getClientMetadata } from "@/lib/auth";
import { EmailNotConfiguredError } from "@/lib/email";
import { initiatePasswordReset } from "@/lib/services/auth-service";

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

  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Enter a valid email address",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    await initiatePasswordReset({
      email: parsed.data.email,
      metadata,
    });

    return NextResponse.json({
      message:
        "If an account exists for that email address, password reset instructions have been sent.",
    });
  } catch (error) {
    if (error instanceof EmailNotConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("Password reset delivery error:", error);
    return NextResponse.json(
      {
        error:
          "Failed to send password reset email. Verify SMTP credentials and try again.",
      },
      { status: 502 }
    );
  }
}
