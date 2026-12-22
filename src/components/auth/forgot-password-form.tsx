"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Loader2, Mail } from "lucide-react";
import { toast } from "sonner";
import {
  forgotPasswordSchema,
  type ForgotPasswordInput,
} from "@/lib/validators/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface ForgotPasswordFormProps {
  emailConfigured: boolean;
}

export function ForgotPasswordForm({ emailConfigured }: ForgotPasswordFormProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  async function onSubmit(values: ForgotPasswordInput) {
    setServerError(null);
    setSuccessMessage(null);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await response.json();

      if (!response.ok) {
        const message = data.error || "Unable to process password reset request";
        setServerError(message);
        toast.error(message);
        return;
      }

      setSuccessMessage(data.message);
      toast.success("Password reset request processed");
      form.reset();
    } catch {
      const message = "Network error while requesting password reset.";
      setServerError(message);
      toast.error(message);
    }
  }

  return (
    <Card className="border-border shadow-sm">
      <CardHeader>
        <CardTitle className="text-xl">Reset Password</CardTitle>
        <CardDescription>
          Enter your account email and we will send a single-use reset link if your account exists.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!emailConfigured ? (
          <div className="rounded-md border border-warning/30 bg-warning-bg px-3 py-2.5 text-xs text-warning leading-relaxed">
            SMTP email delivery is not configured on this server yet. Configure{" "}
            <code className="font-mono font-semibold">SMTP_HOST</code>,{" "}
            <code className="font-mono font-semibold">SMTP_PORT</code>,{" "}
            <code className="font-mono font-semibold">SMTP_USER</code>,{" "}
            <code className="font-mono font-semibold">SMTP_PASS</code>, and{" "}
            <code className="font-mono font-semibold">EMAIL_FROM</code> in{" "}
            <code className="font-mono font-semibold">.env</code> to send reset emails.
          </div>
        ) : null}

        {serverError ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {serverError}
          </div>
        ) : null}

        {successMessage ? (
          <div className="rounded-md border border-success/30 bg-success-bg px-3 py-2.5 text-sm text-success">
            {successMessage}
          </div>
        ) : null}

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email Address</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="owner@company.com"
              {...form.register("email")}
            />
            {form.formState.errors.email ? (
              <p className="text-xs text-destructive">
                {form.formState.errors.email.message}
              </p>
            ) : null}
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={form.formState.isSubmitting}
          >
            {form.formState.isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Sending reset link...
              </>
            ) : (
              <>
                <Mail className="size-4" />
                Send Reset Link
              </>
            )}
          </Button>
        </form>
      </CardContent>
      <CardFooter className="border-t border-border pt-4 justify-center">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft className="size-3.5" />
          Back to sign in
        </Link>
      </CardFooter>
    </Card>
  );
}
