/** Shared with the frontend's types/auth.ts: change both together. */

/** 10 to 128 characters with an upper-case letter, a lower-case letter and a number. */
export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,128}$/;
export const PASSWORD_MESSAGE = "Password must be 10-128 characters with upper-case, lower-case and a number.";

/** The parts of PASSWORD_RULE, so a form can show each one as it is met. */
export const PASSWORD_CHECKS: readonly { id: string; label: string; test: (password: string) => boolean }[] = [
  { id: "length", label: "10 to 128 characters", test: (p) => p.length >= 10 && p.length <= 128 },
  { id: "upper", label: "An upper-case letter", test: (p) => /[A-Z]/.test(p) },
  { id: "lower", label: "A lower-case letter", test: (p) => /[a-z]/.test(p) },
  { id: "number", label: "A number", test: (p) => /\d/.test(p) },
];

/** Sign-in error codes the frontend shows its own message or screen for. */
export type AuthErrorCode =
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_LOCKED"
  | "UNAUTHENTICATED"
  | "TOKEN_REUSED"
  | "REFRESH_RACE"
  | "LINK_INVALID"
  | "RATE_LIMITED"
  | "VALIDATION_FAILED";

/**
 * Reply about a set-password link (POST /users, /users/:id/resend-invitation and the /admin owner routes).
 * `delivered` is true only when the email provider accepted the invitation email; false when email is
 * not set up or sending failed, and then nobody was emailed.
 */
export interface InvitationResult {
  delivered: boolean;
  expiresAt: string;
  /** The set-password link itself. Only on /admin routes, for a Super Admin to pass on; shown once, never stored. */
  link?: string;
}
