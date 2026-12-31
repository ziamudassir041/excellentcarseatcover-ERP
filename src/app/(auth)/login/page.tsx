import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import {
  describeDatabaseConnectionError,
  type DatabaseConnectionIssue,
} from "@/lib/db";
import { canSelfRegister } from "@/lib/services/auth-service";
import { LoginForm } from "@/components/auth/login-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  let allowRegisterLink = false;
  let dbIssue: DatabaseConnectionIssue | null = null;

  try {
    const session = await getCurrentSession();
    if (session) {
      redirect("/");
    }
    allowRegisterLink = await canSelfRegister();
  } catch (error) {
    // Re-throw Next.js redirect errors untouched
    if (
      error &&
      typeof error === "object" &&
      "digest" in error &&
      typeof (error as { digest?: unknown }).digest === "string" &&
      (error as { digest: string }).digest.startsWith("NEXT_REDIRECT")
    ) {
      throw error;
    }
    console.error("Login database check failed:", error);
    dbIssue = describeDatabaseConnectionError(error);
  }

  return (
    <div className="space-y-4">
      {dbIssue ? (
        <Card className="border-warning/40 bg-warning-bg">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-warning">
              {dbIssue.title}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-warning leading-relaxed">
            {dbIssue.description}
          </CardContent>
        </Card>
      ) : null}
      <Suspense fallback={null}>
        <LoginForm allowRegisterLink={allowRegisterLink} />
      </Suspense>
    </div>
  );
}
