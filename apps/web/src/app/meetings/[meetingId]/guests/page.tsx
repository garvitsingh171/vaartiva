'use client';
import { useParams } from 'next/navigation';
import { MeetingGuestsExperience } from '../../../../components/meeting-guests';
export default function MeetingGuestsPage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  return <MeetingGuestsExperience key={meetingId} meetingId={meetingId} />;
}
