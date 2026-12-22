import { NextResponse } from "next/server";
import { getCurrentSession, type AuthenticatedSession } from "../auth";
import {
  WorkforceConflictError,
  WorkforceNotFoundError,
  WorkforceRuleError,
} from "./workforce-errors";

export async function requireApiSession(): Promise<
  | { ok: true; session: AuthenticatedSession }
  | { ok: false; response: NextResponse }
> {
  const session = await getCurrentSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, session };
}

export async function parseJsonBody(
  request: Request
): Promise<
  | { ok: true; body: unknown }
  | { ok: false; response: NextResponse }
> {
  try {
    const body = await request.json();
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      ),
    };
  }
}

export function handleWorkforceError(error: unknown): NextResponse {
  if (error instanceof WorkforceNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof WorkforceConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof WorkforceRuleError) {
    return NextResponse.json({ error: error.message }, { status: 422 });
  }
  console.error("Workforce API error:", error);
  return NextResponse.json(
    { error: "An unexpected server error occurred." },
    { status: 500 }
  );
}

