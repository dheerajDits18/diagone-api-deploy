import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

/**
 * Sends account emails (set-password invitations and password resets) through Brevo's HTTP API.
 * These emails hold a name and a link, never patient data. Without BREVO_API_KEY nothing is sent,
 * and `send` answers false, so callers never claim an email went out when it did not.
 * Never log the recipient, the link or the body: callers log ids.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger('Email');

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** True when a provider is configured. Says nothing about any one email. */
  get enabled(): boolean {
    return !!this.config.get('EMAIL', { infer: true });
  }

  /** True only when Brevo accepted the email for delivery. */
  async send(message: EmailMessage): Promise<boolean> {
    const email = this.config.get('EMAIL', { infer: true });
    if (!email) return false;
    try {
      const response = await fetch(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': email.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: email.from, name: email.fromName },
          to: [{ email: message.to, ...(message.toName ? { name: message.toName } : {}) }],
          subject: message.subject,
          textContent: message.text,
          htmlContent: message.html,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(`The email provider refused an email (HTTP ${response.status}).`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.warn(`The email provider could not be reached (${e instanceof Error ? e.name : 'unknown error'}).`);
      return false;
    }
  }
}
