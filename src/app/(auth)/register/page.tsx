import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import {
  describeDatabaseConnectionError,
  type DatabaseConnectionIssue,
} from "@/lib/db";
import { canSelfRegister } from "@/lib/services/auth-service";
import { RegisterForm } from "@/components/auth/register-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  let registrationOpen = false;
  let dbIssue: DatabaseConnectionIssue | null = null;

  try {
    const session = await getCurrentSession();
    if (session) {
      redirect("/");
    }
    registrationOpen = await canSelfRegister();
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "digest" in error &&
      typeof (error as { digest?: unknown }).digest === "string" &&
      (error as { digest: string }).digest.startsWith("NEXT_REDIRECT")
    ) {
      throw error;
    }
    console.error("Register database check failed:", error);
    dbIssue = describeDatabaseConnectionError(error);
  }

  if (dbIssue) {
    return (
      <Card className="border-warning/40 bg-warning-bg">
        <CardHeader>
          <CardTitle className="text-lg text-warning">
            {dbIssue.title}
          </CardTitle>
          <CardDescription className="text-warning/90">
            {dbIssue.description}
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Back to Sign In</Link>
          </Button>
        </CardFooter>
      </Card>
    );
  }

  if (!registrationOpen) {
    return (
      <Card className="border-border shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl">Registration Closed</CardTitle>
          <CardDescription>
            Initial ERP workspace setup is already complete. Sign in with an existing account, or ask a signed-in team member to add your login from Account Security.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link href="/login">Go to Sign In</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return <RegisterForm />;
}
