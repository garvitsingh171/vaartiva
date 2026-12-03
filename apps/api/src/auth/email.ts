import { createTransport } from 'nodemailer';
import type { AuthConfig } from '../config/auth.js';

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] ?? character,
  );
}

export function createSmtpTransport(config: AuthConfig) {
  return createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    requireTLS: config.production && !config.smtp.secure,
    ...(config.smtp.user && config.smtp.password
      ? { auth: { user: config.smtp.user, pass: config.smtp.password } }
      : {}),
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
  });
}

export function createAuthEmailSender(config: AuthConfig) {
  const transport = createSmtpTransport(config);
  return async (kind: 'verification' | 'reset', to: string, url: string): Promise<void> => {
    const title =
      kind === 'verification' ? 'Verify your Vaartiva email' : 'Reset your Vaartiva password';
    const action = kind === 'verification' ? 'Verify email' : 'Reset password';
    await transport.sendMail({
      from: config.smtp.from,
      to,
      subject: title,
      text: `${title}\n\nOpen this link to continue: ${url}\n\nIf you did not request this, ignore this message.`,
      html: `<p>${escapeHtml(title)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(action)}</a></p><p>If you did not request this, ignore this message.</p>`,
    });
  };
}
