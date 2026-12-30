const labels: Record<string, string> = {
  PRIVATE: 'Private knowledge',
  PERSONAL: 'Private knowledge',
  SHARED: 'Shared knowledge',
  ORGANIZATION: 'Workspace knowledge',
  MEETING: 'Meeting knowledge',
  QUARANTINED: 'Security check pending',
  UPLOAD_PENDING: 'Upload pending',
  REJECTED: 'Processing rejected',
  FAILED: 'Processing failed',
  READY: 'Ready',
  EXPIRED: 'Upload expired',
  HOST: 'Host',
  CO_HOST: 'Co-host',
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
  PARTICIPANT: 'Participant',
  GUEST: 'Guest',
  'application/pdf': 'PDF document',
  'text/markdown': 'Markdown document',
  'text/plain': 'Text document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word document',
};
export function displayLabel(value: string) {
  if (Object.hasOwn(labels, value)) return labels[value];
  if (!/^[A-Z][A-Z_]*$/.test(value)) return value;
  return value[0] + value.slice(1).toLowerCase().replaceAll('_', ' ');
}
export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  const unit = bytes < 1048576 ? 1 : bytes < 1073741824 ? 2 : 3;
  return (
    (bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB'][unit]
  );
}
