import { z } from "zod";

export const OPENCODE_SESSION_META_KEY = "ai.opencode/sessionID";

export interface SessionPointer {
  readonly harness: string;
  readonly session_id: string;
}

export const sessionPointerSchema = z.object({
  harness: z.string().trim().min(1, "harness must be a non-empty string"),
  session_id: z.string().trim().min(1, "session_id must be a non-empty string"),
});

export function extractSessionFromMeta(
  meta: Record<string, unknown> | undefined,
): SessionPointer | null {
  if (!meta) {
    return null;
  }

  const rawSessionId = meta[OPENCODE_SESSION_META_KEY];
  if (typeof rawSessionId === "string") {
    const trimmed = rawSessionId.trim();
    if (trimmed.length > 0) {
      return {
        harness: "opencode",
        session_id: trimmed,
      };
    }
  }

  return null;
}

export function normalizeSessionPointer(
  input: SessionPointer | null | undefined,
): SessionPointer | null {
  if (!input) {
    return null;
  }

  const harness = input.harness.trim();
  const sessionId = input.session_id.trim();
  if (!harness || !sessionId) {
    return null;
  }

  return {
    harness,
    session_id: sessionId,
  };
}

export function resolveSession(
  meta: Record<string, unknown> | undefined,
  fallback?: SessionPointer | null,
): SessionPointer | null {
  return extractSessionFromMeta(meta) ?? normalizeSessionPointer(fallback);
}
