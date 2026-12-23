import type { InvitationResult } from '../contracts/auth';

/** Reply messages that say what really happened to an email. Never claim a send that did not happen. */
export function invitationMessage(subject: 'User created' | 'Company created' | 'Invitation link created', invitation: InvitationResult, fallback: string): string {
  return invitation.delivered ? `${subject}. We emailed the set-password link.` : `${subject}. No email was sent: ${fallback}`;
}
