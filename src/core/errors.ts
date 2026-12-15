export class HoshinError extends Error {
  readonly code: string;
  readonly next: string | undefined;

  constructor(code: string, message: string, next?: string) {
    super(message);
    this.name = "HoshinError";
    this.code = code;
    this.next = next;
  }
}

export interface ActionableErrorPayload {
  readonly error: string;
  readonly code: string;
  readonly next?: string;
}

export function formatActionableError(error: unknown): ActionableErrorPayload {
  if (error instanceof HoshinError) {
    return {
      error: error.message,
      code: error.code,
      ...(error.next ? { next: error.next } : {}),
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    error: message,
    code: "INTERNAL_ERROR",
    next: "Check the input parameters and retry.",
  };
}
