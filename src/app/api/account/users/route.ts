import { NextResponse } from "next/server";
import { getClientMetadata, getCurrentSession } from "@/lib/auth";
import { createUserSchema } from "@/lib/validators/auth";
import {
  EmailAlreadyExistsError,
  registerUserAccount,
} from "@/lib/services/auth-service";
import { getAuthStore } from "@/lib/stores/auth-store";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const users = await getAuthStore().listUsers();
  return NextResponse.json({ users });
}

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

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Invalid user details",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const metadata = await getClientMetadata();
    const { user } = await registerUserAccount({
      name: parsed.data.name,
      email: parsed.data.email,
      password: parsed.data.password,
      metadata,
      createSessionAfterRegister: false,
      createdByUserId: session.user.id,
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof EmailAlreadyExistsError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Create user error:", error);
    return NextResponse.json(
      { error: "Unable to create user account right now." },
      { status: 500 }
    );
  }
}
