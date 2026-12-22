import { NextResponse } from "next/server";
import { loginSchema } from "@/lib/validators/auth";
import { getClientMetadata, setSessionCookie } from "@/lib/auth";
import { authenticateWithPassword } from "@/lib/services/auth-service";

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

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid login input",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const result = await authenticateWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
      metadata,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 401 });
    }

    await setSessionCookie(result.session.signedCookie, result.session.expiresAt);

    return NextResponse.json({
      user: result.user,
    });
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      { error: "Unable to sign in right now. Please try again." },
      { status: 500 }
    );
  }
}
