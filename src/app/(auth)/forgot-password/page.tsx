import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth";
import { isEmailDeliveryConfigured } from "@/lib/email";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  try {
    const session = await getCurrentSession();
    if (session) {
      redirect("/");
    }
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
  }

  const emailConfigured = isEmailDeliveryConfigured();
  return <ForgotPasswordForm emailConfigured={emailConfigured} />;
}
