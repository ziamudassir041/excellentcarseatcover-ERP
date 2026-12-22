export class RegistrationClosedError extends Error {
  constructor() {
    super(
      "Self-registration is disabled because an account already exists. Sign in or ask an existing team member to create your account."
    );
    this.name = "RegistrationClosedError";
  }
}

export class EmailAlreadyExistsError extends Error {
  constructor() {
    super("An account with this email address already exists.");
    this.name = "EmailAlreadyExistsError";
  }
}

export class InvalidResetTokenError extends Error {
  constructor() {
    super("This password reset link is invalid or has expired.");
    this.name = "InvalidResetTokenError";
  }
}

export class InvalidCurrentPasswordError extends Error {
  constructor() {
    super("Your current password is incorrect.");
    this.name = "InvalidCurrentPasswordError";
  }
}
