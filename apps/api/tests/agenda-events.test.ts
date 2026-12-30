import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agendaEventKey,
  publishAgendaEvent,
  subscribeAgenda,
} from '../src/modules/meeting/agenda.events.js';

test('agenda events are scoped to a meeting occurrence and carry only reconciliation metadata', () => {
  const meetingId = 'b3bf861b-90e7-487f-a99e-79f8d86fc832';
  const occurrenceId = 'a012823f-39d8-46b1-8e91-15812dcd0982';
  const received: unknown[] = [];
  const unsubscribe = subscribeAgenda(agendaEventKey(meetingId, occurrenceId), (event) => {
    received.push(event);
  });
  try {
    const event = publishAgendaEvent({
      type: 'agenda.item.updated',
      meetingId,
      occurrenceId,
      revision: 4,
      itemId: 'd5f6a0a0-2184-4985-85e8-2555a38d2d32',
    });
    publishAgendaEvent({
      type: 'agenda.item.deleted',
      meetingId,
      occurrenceId: null,
      revision: 8,
    });
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], event);
    assert.equal(event.revision, 4);
    assert.ok(event.id);
    assert.ok(event.occurredAt);
  } finally {
    unsubscribe();
  }
});

test('disconnection during authorization cannot register an orphaned meeting stream', async () => {
  const { streamAgendaEvents } = await import('../src/modules/meeting/agenda.routes.js');
  const { streamAdmissionEvents } = await import('../src/modules/meeting/admission.routes.js');
  for (const stream of [streamAgendaEvents, streamAdmissionEvents]) {
    for (const closed of [
      { destroyed: true },
      { writableEnded: true },
      { socket: { destroyed: true } },
    ]) {
      const response = { ...closed, set: () => assert.fail('began a closed stream') };
      stream(response as unknown as import('express').Response, 'disconnected', async () =>
        assert.fail('unexpected authorization'),
      );
    }
  }
});
