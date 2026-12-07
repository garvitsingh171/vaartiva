import assert from 'node:assert/strict';
import test from 'node:test';
import {
  publishAdmissionEvent,
  subscribeAdmission,
} from '../src/modules/meeting/admission.events.js';

test('admission hints reach only the subscribed meeting and participant', () => {
  const host: string[] = [];
  const participant: string[] = [];
  const unrelated: string[] = [];
  const offHost = subscribeAdmission('host:meeting-a', (event) => host.push(event.status));
  const offParticipant = subscribeAdmission('user:user-a:request-a', (event) =>
    participant.push(event.status),
  );
  const offUnrelated = subscribeAdmission('user:user-b:request-a', (event) =>
    unrelated.push(event.status),
  );
  const event = publishAdmissionEvent({
    type: 'admission.admitted',
    meetingId: 'meeting-a',
    admissionId: 'request-a',
    status: 'ADMITTED',
    version: 2,
    participantUserId: 'user-a',
  });
  assert.deepEqual(host, ['ADMITTED']);
  assert.deepEqual(participant, ['ADMITTED']);
  assert.deepEqual(unrelated, []);
  assert.equal(JSON.stringify(event).includes('user-a'), false);
  offHost();
  offParticipant();
  offUnrelated();
  publishAdmissionEvent({
    type: 'admission.denied',
    meetingId: 'meeting-a',
    admissionId: 'request-a',
    status: 'DENIED',
    version: 3,
    participantUserId: 'user-a',
  });
  assert.deepEqual(host, ['ADMITTED']);
});
