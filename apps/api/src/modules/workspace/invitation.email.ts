import type { AuthConfig } from '../../config/auth.js';
import { createSmtpTransport, escapeHtml } from '../../auth/email.js';

export function createWorkspaceInvitationSender(config: AuthConfig) {
  const transport = createSmtpTransport(config);
  return async (
    to: string,
    input: {
      workspaceName: string;
      inviterName: string;
      role: 'ADMIN' | 'MEMBER';
      url: string;
      expiresAt: Date;
    },
  ) => {
    const title = `You're invited to ${input.workspaceName} on Vaartiva`;
    const details = `${input.inviterName} invited you to join ${input.workspaceName} as ${input.role.toLowerCase()}. This link expires ${input.expiresAt.toUTCString()}.`;
    await transport.sendMail({
      from: config.smtp.from,
      to,
      subject: title,
      text: `${title}\n\n${details}\n\nAccept invitation: ${input.url}\n\nIf you did not expect this invitation, you can ignore this email.`,
      html: `<p><strong>Vaartiva</strong></p><p>${escapeHtml(details)}</p><p><a href="${escapeHtml(input.url)}">Accept invitation</a></p><p>If you did not expect this invitation, you can ignore this email.</p>`,
    });
  };
}
