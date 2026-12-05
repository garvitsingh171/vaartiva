import type { AuthConfig } from '../../config/auth.js';
import { createSmtpTransport, escapeHtml } from '../../auth/email.js';

export type PrivacyPurpose = 'EXPORT' | 'DELETE';

export function createPrivacyConfirmationSender(config: AuthConfig) {
  const transport = createSmtpTransport(config);
  return async (to: string, purpose: PrivacyPurpose, code: string): Promise<void> => {
    const action = purpose === 'EXPORT' ? 'data export' : 'account deletion';
    const message = `Your Vaartiva ${action} confirmation code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`;
    await transport.sendMail({
      from: config.smtp.from,
      to,
      subject: `Confirm your Vaartiva ${action}`,
      text: message,
      html: `<p>${escapeHtml(message)}</p>`,
    });
  };
}
