import { createHash } from 'node:crypto';

const maxArchiveBytes = 20 * 1024 * 1024;
const safeName = /^[a-z0-9][a-z0-9/.-]{0,127}$/;

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function createExportArchive(
  snapshot: {
    account: unknown;
    preferences: unknown;
    providers: unknown;
    integrationConnections?: unknown;
    actionExecutions?: unknown;
    memberships: unknown;
    meetings: unknown;
    meetingChat?: unknown;
    privateQuestions?: unknown;
    collaborationActivity?: unknown;
    invitations: unknown;
    privacyRequests: unknown;
    securityActivity: unknown;
  },
  avatar?: Buffer,
): { bytes: Buffer; checksum: string } {
  const files: { name: string; bytes: Buffer }[] = [
    ['account.json', snapshot.account],
    ['preferences.json', snapshot.preferences],
    ['providers.json', snapshot.providers],
    ['integration-connections.json', snapshot.integrationConnections ?? []],
    ['action-executions.json', snapshot.actionExecutions ?? []],
    ['memberships.json', snapshot.memberships],
    ['meetings.json', snapshot.meetings],
    ['meeting-chat-authored.json', snapshot.meetingChat ?? []],
    ['private-assistant-authored-questions.json', snapshot.privateQuestions ?? []],
    [
      'collaboration-activity.json',
      snapshot.collaborationActivity ?? {
        noteCheckpoints: [],
        decisionAttribution: [],
        taskAttribution: [],
        createdPolls: [],
        pollParticipation: [],
        fileUploads: [],
        authoredFileComments: [],
        receivedFileMentions: [],
      },
    ],
    ['invitations.json', snapshot.invitations],
    ['privacy-requests.json', snapshot.privacyRequests],
    ['security-activity.json', snapshot.securityActivity],
  ].map(([name, value]) => ({ name: name as string, bytes: Buffer.from(JSON.stringify(value)) }));
  if (avatar) files.push({ name: 'files/avatar.webp', bytes: avatar });
  const manifest = {
    schemaVersion: 6,
    policyVersion: 'VRT-036-DRAFT-1',
    generatedAt: new Date().toISOString(),
    included: files.map((file) => file.name),
    omitted: [
      'passwords, session tokens, OAuth credentials, and invitation secrets',
      'other members’ private information',
      'shared notes, canvas bytes, task/decision/poll/comment bodies and workspace file bytes (require shared-content review)',
      'individual ballot selections, recordings, transcripts, summaries, and autonomous agent execution data',
      'generated private assistant answers (require current source authorization in the private assistant)',
    ],
    files: files.map((file) => ({
      name: file.name,
      size: file.bytes.length,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
    })),
  };
  files.unshift({ name: 'manifest.json', bytes: Buffer.from(JSON.stringify(manifest)) });

  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    if (!safeName.test(file.name) || file.name.includes('..') || file.name.startsWith('/')) {
      throw new Error('Unsafe export entry name.');
    }
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(file.bytes.length, 18);
    header.writeUInt32LE(file.bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, file.bytes);

    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50, 0);
    index.writeUInt16LE(20, 4);
    index.writeUInt16LE(20, 6);
    index.writeUInt16LE(0x0800, 8);
    index.writeUInt32LE(crc, 16);
    index.writeUInt32LE(file.bytes.length, 20);
    index.writeUInt32LE(file.bytes.length, 24);
    index.writeUInt16LE(name.length, 28);
    index.writeUInt32LE(offset, 42);
    central.push(index, name);
    offset += header.length + name.length + file.bytes.length;
    if (offset > maxArchiveBytes) throw new Error('Export archive exceeds size limit.');
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const ending = Buffer.alloc(22);
  ending.writeUInt32LE(0x06054b50, 0);
  ending.writeUInt16LE(files.length, 8);
  ending.writeUInt16LE(files.length, 10);
  ending.writeUInt32LE(centralSize, 12);
  ending.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...local, ...central, ending]);
  if (bytes.length > maxArchiveBytes) throw new Error('Export archive exceeds size limit.');
  return { bytes, checksum: createHash('sha256').update(bytes).digest('hex') };
}
