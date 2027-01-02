"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Loader2, Plus, ShieldCheck, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import {
  formatDisplayDate,
  formatDisplayDateTime,
} from "@/lib/workforce/calculations";
import {
  changePasswordSchema,
  createUserSchema,
  type ChangePasswordInput,
  type CreateUserInput,
} from "@/lib/validators/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface AccountUserRow {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: string;
}

interface AccountManagerProps {
  currentUser: {
    id: string;
    name: string;
    email: string;
    createdAt: string;
  };
  sessionExpiresAt: string;
  initialUsers: AccountUserRow[];
}

export function AccountManager({
  currentUser,
  sessionExpiresAt,
  initialUsers,
}: AccountManagerProps) {
  const router = useRouter();
  const [users, setUsers] = useState<AccountUserRow[]>(initialUsers);
  const [dialogOpen, setDialogOpen] = useState(false);

  const passwordForm = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const createUserForm = useForm<CreateUserInput>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
    },
  });

  async function onChangePassword(values: ChangePasswordInput) {
    try {
      const response = await fetch("/api/account/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error || "Unable to update password");
        return;
      }

      toast.success(data.message || "Password updated");
      passwordForm.reset();
      router.refresh();
    } catch {
      toast.error("Network error while changing password");
    }
  }

  async function onCreateUser(values: CreateUserInput) {
    try {
      const response = await fetch("/api/account/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error || "Unable to create user account");
        return;
      }

      const created: AccountUserRow = {
        ...data.user,
        createdAt: data.user.createdAt,
      };
      setUsers((prev) => [created, ...prev]);
      createUserForm.reset();
      setDialogOpen(false);
      toast.success(`Login account created for ${created.email}`);
      router.refresh();
    } catch {
      toast.error("Network error while creating user account");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-primary" />
              Active Session &amp; Access
            </CardTitle>
            <CardDescription>
              All authenticated ERP users share identical full access. Login accounts are independent from Employee HR records.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Name</span>
              <span className="font-medium">{currentUser.name}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Email</span>
              <span className="font-medium break-all text-right">
                {currentUser.email}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Access Model</span>
              <Badge variant="success">Full ERP Access</Badge>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Session Expires</span>
              <span className="font-mono text-xs" suppressHydrationWarning>
                {formatDisplayDateTime(sessionExpiresAt)}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4 text-primary" />
              Change Password
            </CardTitle>
            <CardDescription>
              Changing your password keeps this browser signed in and revokes all other active sessions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={passwordForm.handleSubmit(onChangePassword)}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="currentPassword">Current Password</Label>
                <Input
                  id="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  {...passwordForm.register("currentPassword")}
                />
                {passwordForm.formState.errors.currentPassword ? (
                  <p className="text-xs text-destructive">
                    {passwordForm.formState.errors.currentPassword.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="newPassword">New Password</Label>
                <Input
                  id="newPassword"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Min. 8 chars with letter and number"
                  {...passwordForm.register("newPassword")}
                />
                {passwordForm.formState.errors.newPassword ? (
                  <p className="text-xs text-destructive">
                    {passwordForm.formState.errors.newPassword.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirmNewPassword">Confirm New Password</Label>
                <Input
                  id="confirmNewPassword"
                  type="password"
                  autoComplete="new-password"
                  {...passwordForm.register("confirmPassword")}
                />
                {passwordForm.formState.errors.confirmPassword ? (
                  <p className="text-xs text-destructive">
                    {passwordForm.formState.errors.confirmPassword.message}
                  </p>
                ) : null}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={passwordForm.formState.isSubmitting}
              >
                {passwordForm.formState.isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Updating...
                  </>
                ) : (
                  "Update Password"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card className="lg:col-span-3">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-primary" />
              ERP Login Accounts
            </CardTitle>
            <CardDescription>
              Authorized login accounts for accessing the ERP portal. Adding an employee in Employee Management does not create a login account.
            </CardDescription>
          </div>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="w-full sm:w-auto shrink-0">
                <Plus className="size-4" />
                Add Login Account
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create ERP Login Account</DialogTitle>
                <DialogDescription>
                  Create an email and password account with full ERP access.
                </DialogDescription>
              </DialogHeader>
              <form
                onSubmit={createUserForm.handleSubmit(onCreateUser)}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="newUserName">Full Name</Label>
                  <Input
                    id="newUserName"
                    placeholder="Accounts Operator"
                    {...createUserForm.register("name")}
                  />
                  {createUserForm.formState.errors.name ? (
                    <p className="text-xs text-destructive">
                      {createUserForm.formState.errors.name.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="newUserEmail">Email Address</Label>
                  <Input
                    id="newUserEmail"
                    type="email"
                    placeholder="accounts@company.com"
                    {...createUserForm.register("email")}
                  />
                  {createUserForm.formState.errors.email ? (
                    <p className="text-xs text-destructive">
                      {createUserForm.formState.errors.email.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="newUserPassword">Temporary Password</Label>
                  <Input
                    id="newUserPassword"
                    type="password"
                    placeholder="Min. 8 chars with letter and number"
                    {...createUserForm.register("password")}
                  />
                  {createUserForm.formState.errors.password ? (
                    <p className="text-xs text-destructive">
                      {createUserForm.formState.errors.password.message}
                    </p>
                  ) : null}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={createUserForm.formState.isSubmitting}
                >
                  {createUserForm.formState.isSubmitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Creating account...
                    </>
                  ) : (
                    <>
                      <UserPlus className="size-4" />
                      Create Account
                    </>
                  )}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent>
          <div className="space-y-2.5 md:hidden">
            {users.map((account) => (
              <div
                key={account.id}
                className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">
                      {account.name}
                      {account.id === currentUser.id ? (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          (You)
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground break-all">
                      {account.email}
                    </p>
                  </div>
                  <Badge variant={account.isActive ? "success" : "destructive"}>
                    {account.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Created{" "}
                  <span suppressHydrationWarning>
                    {formatDisplayDate(account.createdAt)}
                  </span>
                </p>
              </div>
            ))}
          </div>

          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((account) => (
                  <TableRow key={account.id}>
                    <TableCell className="font-medium">
                      {account.name}
                      {account.id === currentUser.id ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          (You)
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {account.email}
                    </TableCell>
                    <TableCell>
                      <Badge variant={account.isActive ? "success" : "destructive"}>
                        {account.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      <span suppressHydrationWarning>
                        {formatDisplayDate(account.createdAt)}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
