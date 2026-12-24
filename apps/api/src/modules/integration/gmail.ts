import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret, ResourcePage } from './productivity-contracts.js';
import { providerJson, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
import type { Json } from '@vaartiva/contracts/connectors';
export function emailAddresses(value: unknown, required = false): string[] {
  if (!Array.isArray(value) || value.length > 20 || (required && !value.length))
    throw new ActionFailure('VALIDATION');
  return value.map((v) => {
    const email = string(v, 254);
    if (
      !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(
        email,
      )
    )
      throw new ActionFailure('VALIDATION');
    return email;
  });
}
export async function draftMime(input: Record<string, Json>, sender: string) {
  const to = emailAddresses(input.to, true),
    cc = emailAddresses(input.cc),
    bcc = emailAddresses(input.bcc);
  if (
    to.length + cc.length + bcc.length > 20 ||
    new Set([...to, ...cc, ...bcc].map((v) => v.toLowerCase())).size !==
      to.length + cc.length + bcc.length
  )
    throw new ActionFailure('VALIDATION');
  const subject = string(input.title, 200),
    text = string(input.body, 12000);
  if (/[\r\n\u0000]/.test(subject) || emailAddresses([sender], true)[0] !== sender)
    throw new ActionFailure('VALIDATION');
  const composer = new MailComposer({
    from: sender,
    to,
    cc,
    bcc,
    subject,
    text,
    messageId: `<${string(input.operationId, 36)}@actions.vaartiva.invalid>`,
    date: new Date(String(input.createdAt)),
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const message = composer.compile();
  message.keepBcc = true;
  const bytes = await message.build();
  if (bytes.length > 24000) throw new ActionFailure('VALIDATION');
  return bytes.toString('base64url');
}
export class GmailAdapter extends ProductivityOAuth {
  async discover(secret: ProductivitySecret): Promise<ResourcePage> {
    return {
      items: [{ id: secret.accountId, name: secret.accountName, operation: 'draft-only' }],
      nextPage: null,
    };
  }
  async target(secret: ProductivitySecret, id: string, signal: AbortSignal) {
    const account = record(
      await providerJson(this.transport, 'https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${secret.accessToken}` },
        signal,
      }),
    );
    if (
      account.sub !== id ||
      id !== secret.accountId ||
      account.email !== secret.accountName ||
      account.email_verified !== true
    )
      throw new ActionFailure('AUTHORIZATION');
    return { id, name: secret.accountName };
  }
  async create(secret: ProductivitySecret, input: Record<string, Json>, signal: AbortSignal) {
    await this.target(secret, String(input.destinationId), signal);
    if (input.sender !== secret.accountName) throw new ActionFailure('AUTHORIZATION');
    const raw = await draftMime(input, secret.accountName),
      headers = {
        Authorization: `Bearer ${secret.accessToken}`,
        'Content-Type': 'application/json',
      };
    const made = record(
      await providerJson(
        this.transport,
        'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
        { method: 'POST', headers, body: JSON.stringify({ message: { raw } }), signal },
        true,
      ),
    );
    const id = string(made.id, 200);
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ActionFailure('OUTCOME_UNKNOWN');
    const verified = record(
        await providerJson(
          this.transport,
          `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${id}?format=raw`,
          { headers, signal },
        ),
      ),
      message = record(verified.message);
    if (
      verified.id !== id ||
      message.raw !== raw ||
      !Array.isArray(message.labelIds) ||
      !message.labelIds.includes('DRAFT')
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return { resourceId: id, url: null };
  }
}
