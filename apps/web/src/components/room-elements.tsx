import type { ComponentProps, ReactNode } from 'react';
import { Icon } from './icon';
import { initials } from './meeting-engagement';

export function MeetingAvatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="meeting-avatar" data-tone={(name.codePointAt(0) ?? 0) % 3}>
      {initials(name)}
    </span>
  );
}
export function RoomEmpty({
  icon,
  title,
  children,
}: {
  icon: ComponentProps<typeof Icon>['name'];
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="room-empty">
      <Icon name={icon} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
export function RoomStatus({
  icon,
  label,
}: {
  icon: ComponentProps<typeof Icon>['name'];
  label: string;
}) {
  return (
    <span className="room-status" title={label} data-icon={icon}>
      <Icon name={icon} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
