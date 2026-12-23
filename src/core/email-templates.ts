import type { EmailMessage } from './email.service';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const fmtExpiry = (at: Date) => at.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' });

function layout(heading: string, paragraphs: string[], link: string, button: string, footer: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#101828">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;padding:28px">
<tr><td><h1 style="font-size:20px;margin:0 0 16px">${heading}</h1>
${paragraphs.map((p) => `<p style="font-size:14px;line-height:1.5;margin:0 0 12px">${p}</p>`).join('\n')}
<p style="margin:20px 0"><a href="${escape(link)}" style="background:#1570ef;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:14px;font-weight:bold;display:inline-block">${button}</a></p>
<p style="font-size:12px;line-height:1.5;color:#475467;margin:0 0 12px">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${escape(link)}</span></p>
<p style="font-size:12px;line-height:1.5;color:#475467;margin:0">${footer}</p>
</td></tr></table></td></tr></table></body></html>`;
}

/** A set-password invitation for a new account. `company` is the operator they join, when there is one. */
export function invitationEmail(input: { to: string; firstName: string; company: string | null; link: string; expiresAt: Date }): EmailMessage {
  const where = input.company ? `${input.company} on Diagone` : 'Diagone';
  const expiry = fmtExpiry(input.expiresAt);
  return {
    to: input.to,
    toName: input.firstName,
    subject: `You're invited to ${where}`,
    text: `Hello ${input.firstName},\n\nAn account was created for you on ${where}. Set your password with this link:\n\n${input.link}\n\nThe link works once and expires ${expiry}. If you did not expect this email, you can ignore it.`,
    html: layout(
      `You're invited to ${escape(where)}`,
      [`Hello ${escape(input.firstName)},`, `An account was created for you on ${escape(where)}. Choose a password to sign in.`],
      input.link,
      'Set your password',
      `The link works once and expires ${escape(expiry)}. If you did not expect this email, you can ignore it.`,
    ),
  };
}

/** A password reset link. Sent only to an existing, active account. */
export function passwordResetEmail(input: { to: string; firstName: string; link: string; minutes: number }): EmailMessage {
  return {
    to: input.to,
    toName: input.firstName,
    subject: 'Reset your Diagone password',
    text: `Hello ${input.firstName},\n\nSomeone asked to reset the password for your Diagone account. Choose a new one with this link:\n\n${input.link}\n\nThe link works once and expires in ${input.minutes} minutes. If you did not ask for this, ignore this email: your password stays the same.`,
    html: layout(
      'Reset your password',
      [`Hello ${escape(input.firstName)},`, 'Someone asked to reset the password for your Diagone account. Choose a new one below.'],
      input.link,
      'Choose a new password',
      `The link works once and expires in ${input.minutes} minutes. If you did not ask for this, ignore this email: your password stays the same.`,
    ),
  };
}
