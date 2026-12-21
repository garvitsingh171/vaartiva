import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { transcriptionFixture } from './transcription-fixture.mjs';
import {
  facilitatorSnapshot,
  respondToFacilitatorSuggestion,
} from '../../dist/modules/meeting/facilitator.service.js';
import { createAgendaItem, updateAgendaItem } from '../../dist/modules/meeting/agenda.service.js';
import { createDecision } from '../../dist/modules/meeting/decision.service.js';

test('facilitator: current-authority projection, recipient isolation, source deletion and end fences', async (t) => {
  const f = await transcriptionFixture(t),
    scope = { meetingId: f.meetingId };
  const saved = process.env.FACILITATOR_REMINDERS_ENABLED;
  t.after(() => {
    if (saved === undefined) delete process.env.FACILITATOR_REMINDERS_ENABLED;
    else process.env.FACILITATOR_REMINDERS_ENABLED = saved;
  });
  const read = (i) => facilitatorSnapshot(f.db, f.users[i], f.meetingId, null);
  delete process.env.FACILITATOR_REMINDERS_ENABLED;
  assert.equal((await read(0)).enabled, false);
  process.env.FACILITATOR_REMINDERS_ENABLED = 'true';
  await assert.rejects(read(2), 'other workspace cannot read even an empty snapshot');
  const item = await createAgendaItem(f.db, f.users[0], scope, {
    title: 'Synthetic agenda',
    description: 'Never copied into reminders',
    estimatedMinutes: null,
  });
  await updateAgendaItem(f.db, f.users[0], scope, item.item.id, {
    expectedRevision: item.revision,
    status: 'IN_PROGRESS',
  });
  await createDecision(
    f.db,
    f.users[0],
    scope,
    {
      title: 'Synthetic proposal',
      description: null,
      rationale: null,
      ownerMembershipId: null,
      agendaItemId: null,
    },
    randomUUID(),
  );
  // PostgreSQL's existing updated-at trigger owns timestamps; cross the settling
  // window instead of attempting to override that production guard.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  const a = await read(0),
    b = await read(1);
  assert.equal(a.suggestions.length, 1);
  assert.equal(a.suggestions[0].category, 'unresolved_decision');
  assert.equal(
    (await Promise.all([read(0), read(0)]))
      .flatMap((s) => s.suggestions)
      .every((s) => s.id === a.suggestions[0].id),
    true,
  );
  await assert.rejects(
    respondToFacilitatorSuggestion(
      f.db,
      f.users[1],
      f.meetingId,
      null,
      a.suggestions[0].id,
      'dismiss',
    ),
  );
  await respondToFacilitatorSuggestion(
    f.db,
    f.users[0],
    f.meetingId,
    null,
    a.suggestions[0].id,
    'acknowledge',
  );
  assert.equal((await read(0)).suggestions.length, 0);
  assert.equal((await read(1)).suggestions.length, 1);
  assert.equal(a.recipientId, f.users[0].userId);
  assert.equal(b.recipientId, f.users[1].userId);
  assert.ok(
    a.suggestions.every((s) => s.recipientId === a.recipientId && s.audience === 'private'),
  );
  assert.ok(!JSON.stringify(a).includes('Never copied'));
  assert.equal(a.proactiveSpeech, false);
  assert.equal(a.keywordActivation, false);
  await f.owner.query('DELETE FROM meeting_decisions WHERE meeting_id=$1', [f.meetingId]);
  assert.equal((await read(1)).suggestions.length, 0);
  await assert.rejects(
    respondToFacilitatorSuggestion(
      f.db,
      f.users[1],
      f.meetingId,
      null,
      b.suggestions[0].id,
      'acknowledge',
    ),
  );
  const later = await facilitatorSnapshot(
    f.db,
    f.users[0],
    f.meetingId,
    null,
    new Date(Date.now() + 31000),
  );
  assert.equal(later.suggestions.length, 1);
  assert.equal(later.suggestions[0].category, 'agenda_attention');
  await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
    f.users[1].memberId,
  ]);
  await assert.rejects(read(1), 'revoked member cannot receive cached suggestions');
  await f.owner.query("UPDATE meetings SET status='ENDED',ended_at=clock_timestamp() WHERE id=$1", [
    f.meetingId,
  ]);
  assert.deepEqual((await read(0)).suggestions, []);
});
