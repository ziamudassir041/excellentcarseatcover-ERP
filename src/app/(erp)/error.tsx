"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function ErpErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("ERP route error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-4">
      <Card className="w-full max-w-lg border-destructive/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg text-destructive">
            <AlertTriangle className="size-5" />
            Unable to Load Workspace View
          </CardTitle>
          <CardDescription>
            An unexpected server or database error occurred. Ensure Neon PostgreSQL is reachable and retry.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" onClick={reset} variant="outline">
            <RotateCcw className="size-4" />
            Try Again
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
