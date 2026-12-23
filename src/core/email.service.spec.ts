import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { EmailService } from './email.service';
import { invitationEmail, passwordResetEmail } from './email-templates';

const configWith = (email: Env['EMAIL']) => ({ get: () => email }) as unknown as ConfigService<Env, true>;
const message = { to: 'owner@example.com', toName: 'Ana', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' };

describe('EmailService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends nothing and answers false when email is not set up', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const service = new EmailService(configWith(undefined));
    expect(service.enabled).toBe(false);
    expect(await service.send(message)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts one email to Brevo and answers true when it is accepted', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    vi.stubGlobal('fetch', fetchMock);
    const service = new EmailService(configWith({ apiKey: 'key-1', from: 'no-reply@example.com', fromName: 'Diagone' }));
    expect(service.enabled).toBe(true);
    expect(await service.send(message)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect(init.headers['api-key']).toBe('key-1');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      sender: { email: 'no-reply@example.com', name: 'Diagone' },
      to: [{ email: 'owner@example.com', name: 'Ana' }],
      subject: 'Hi',
      textContent: 'Hello',
      htmlContent: '<p>Hello</p>',
    });
  });

  it('answers false when Brevo refuses or cannot be reached', async () => {
    const service = new EmailService(configWith({ apiKey: 'k', from: 'no-reply@example.com', fromName: 'Diagone' }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    expect(await service.send(message)).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    expect(await service.send(message)).toBe(false);
  });
});

describe('email templates', () => {
  const link = 'https://app.example.com/reset-password?token=abc&x=1';

  it('puts the link in both parts and escapes names in the HTML', () => {
    const m = invitationEmail({ to: 'a@example.com', firstName: '<b>Ana</b>', company: 'Acme & Co', link, expiresAt: new Date('2027-01-05T10:00:00Z') });
    expect(m.subject).toBe("You're invited to Acme & Co on Diagone");
    expect(m.text).toContain(link);
    expect(m.html).toContain('https://app.example.com/reset-password?token=abc&amp;x=1');
    expect(m.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(m.html).toContain('Acme &amp; Co');
    expect(m.html).not.toContain('<b>Ana</b>');
  });

  it('names the expiry of a reset link', () => {
    const m = passwordResetEmail({ to: 'a@example.com', firstName: 'Ana', link, minutes: 60 });
    expect(m.subject).toBe('Reset your Diagone password');
    expect(m.text).toContain('60 minutes');
    expect(m.text).toContain(link);
  });
});
