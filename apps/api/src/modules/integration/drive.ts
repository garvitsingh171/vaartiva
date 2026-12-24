import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret, Resource, ResourcePage } from './productivity-contracts.js';
import { providerJson, providerBytes, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
const native = 'application/vnd.google-apps.document';
const supported = [
  'text/plain',
  'text/markdown',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  native,
];
export class DriveAdapter extends ProductivityOAuth {
  private headers(s: ProductivitySecret) {
    return { Authorization: `Bearer ${s.accessToken}` };
  }
  private file(value: unknown): Resource {
    const f = record(value),
      type = string(f.mimeType);
    if (
      f.trashed === true ||
      f.driveId ||
      f.shortcutDetails ||
      !supported.includes(type) ||
      record(f.capabilities).canDownload !== true ||
      !/^[-A-Za-z0-9_]{1,200}$/.test(String(f.id))
    )
      throw new ActionFailure('AUTHORIZATION');
    const size = f.size === undefined && type === native ? null : Number(f.size);
    if (size !== null && (!Number.isSafeInteger(size) || size < 1 || size > 20971520))
      throw new ActionFailure('VALIDATION');
    return {
      id: string(f.id, 200),
      name: string(f.name, 200),
      mimeType: type,
      sizeBytes: size,
      revision: string(f.version),
      modifiedTime: string(f.modifiedTime),
      webUrl: `https://drive.google.com/file/d/${String(f.id)}/view`,
      snapshot: true,
    };
  }
  async discover(
    secret: ProductivitySecret,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ResourcePage> {
    if (input.fileId)
      return {
        items: [await this.target(secret, string(input.fileId, 200), signal)],
        nextPage: null,
      };
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('q', 'trashed = false');
    url.searchParams.set('spaces', 'drive');
    url.searchParams.set('pageSize', '100');
    url.searchParams.set(
      'fields',
      'nextPageToken,files(id,name,mimeType,size,version,modifiedTime,trashed,driveId,shortcutDetails,capabilities(canDownload))',
    );
    if (input.cursor) url.searchParams.set('pageToken', string(input.cursor, 500));
    const r = record(
      await providerJson(this.transport, url.toString(), { headers: this.headers(secret), signal }),
    );
    if (!Array.isArray(r.files) || r.files.length > 100) throw new ActionFailure('PERMANENT');
    const items: Resource[] = [];
    for (const f of r.files) {
      try {
        items.push(this.file(f));
      } catch {
        /*Unsupported files are not eligible picker choices.*/
      }
    }
    return {
      items,
      nextPage: typeof r.nextPageToken === 'string' ? string(r.nextPageToken, 500) : null,
    };
  }
  async target(secret: ProductivitySecret, id: string, signal: AbortSignal) {
    if (!/^[-A-Za-z0-9_]{1,200}$/.test(id)) throw new ActionFailure('VALIDATION');
    const value = await providerJson(
      this.transport,
      `https://www.googleapis.com/drive/v3/files/${id}?fields=id,name,mimeType,size,version,modifiedTime,trashed,driveId,shortcutDetails,capabilities(canDownload)`,
      { headers: this.headers(secret), signal },
    );
    const f = this.file(value);
    if (f.id !== id) throw new ActionFailure('AUTHORIZATION');
    return f;
  }
  async download(secret: ProductivitySecret, file: Resource, signal: AbortSignal) {
    const before = await this.target(secret, file.id, signal);
    if (before.revision !== file.revision) throw new ActionFailure('AUTHORIZATION');
    const exported = file.mimeType === native;
    const url = exported
      ? `https://www.googleapis.com/drive/v3/files/${file.id}/export?mimeType=text%2Fplain`
      : `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`;
    const bytes = await providerBytes(
      this.transport,
      url,
      { headers: this.headers(secret), signal },
      exported ? 10485760 : 20971520,
    );
    if (!exported && bytes.length !== file.sizeBytes) throw new ActionFailure('VALIDATION');
    const after = await this.target(secret, file.id, signal);
    if (after.revision !== before.revision || after.modifiedTime !== before.modifiedTime)
      throw new ActionFailure('AUTHORIZATION');
    return {
      bytes,
      contentType: exported ? 'text/plain' : String(file.mimeType),
      displayName: exported ? `${file.name}.txt` : file.name,
    };
  }
  async create(): Promise<{ resourceId: string; url: string | null }> {
    throw new ActionFailure('AUTHORIZATION');
  }
}
