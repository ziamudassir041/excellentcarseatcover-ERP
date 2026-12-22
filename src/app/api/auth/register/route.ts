import { NextResponse } from "next/server";
import { registerSchema } from "@/lib/validators/auth";
import { getClientMetadata, setSessionCookie } from "@/lib/auth";
import {
  EmailAlreadyExistsError,
  RegistrationClosedError,
  registerUserAccount,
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

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid registration details",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const result = await registerUserAccount({
      name: parsed.data.name,
      email: parsed.data.email,
      password: parsed.data.password,
      metadata,
      createSessionAfterRegister: true,
    });

    if (result.session) {
      await setSessionCookie(
        result.session.signedCookie,
        result.session.expiresAt
      );
    }

    return NextResponse.json({ user: result.user }, { status: 201 });
  } catch (error) {
    if (error instanceof RegistrationClosedError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof EmailAlreadyExistsError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Registration error:", error);
    return NextResponse.json(
      { error: "Unable to create account right now. Please try again." },
      { status: 500 }
    );
  }
}
