export class WorkforceNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkforceNotFoundError";
  }
}

export class WorkforceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkforceConflictError";
  }
}

export class WorkforceRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkforceRuleError";
  }
}

