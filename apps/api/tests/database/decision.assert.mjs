import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { subscribeAgenda, agendaEventKey } from '../../dist/modules/meeting/agenda.events.js';

export async function assertDecisions({
  host,
  viewer,
  stranger,
  meetingId,
  otherMeetingId,
  origin,
  ownerDb,
  appDb,
}) {
  const path = `/meetings/${meetingId}/decisions`;
  const post = (actor, body) => actor.post(path).set('Origin', origin).send(body);
  const patch = (id, body) => host.patch(`${path}/${id}`).set('Origin', origin).send(body);
  const firstList = await host.get(path);
  assert.equal(firstList.status, 200, JSON.stringify(firstList.body));
  assert.deepEqual(firstList.body.capabilities, { create: true, manage: true });
  const owner = firstList.body.owners[0];
  assert.ok(owner);
  const events = [];
  const unsubscribe = subscribeAgenda(agendaEventKey(meetingId), (event) => events.push(event));
  try {
    const agenda = await host
      .post(`/meetings/${meetingId}/agenda/items`)
      .set('Origin', origin)
      .send({ title: 'Architecture' });
    assert.equal(agenda.status, 201);
    const input = {
      agendaItemId: agenda.body.item.id,
      title: 'Use PostgreSQL',
      rationale: 'Durable recovery',
      ownerMembershipId: owner.id,
      requestId: randomUUID(),
    };
    const created = await post(host, input);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.owner.name, owner.name);
    assert.equal(created.body.agendaItem.title, 'Architecture');
    const duplicate = await post(host, input);
    assert.equal(duplicate.body.id, created.body.id);
    assert.equal((await post(host, { ...input, title: 'Changed payload' })).status, 409);
    assert.equal(
      (await post(viewer, { title: 'Unauthorized proposal', requestId: randomUUID() })).status,
      404,
    );
    assert.equal((await stranger.get(path)).status, 404);
    assert.equal(
      (await host.get(`/meetings/${otherMeetingId}/decisions/${created.body.id}`)).status,
      404,
    );
    const removedAgenda = await host
      .delete(`/meetings/${meetingId}/agenda/items/${agenda.body.item.id}`)
      .set('Origin', origin)
      .send({ expectedRevision: agenda.body.revision });
    assert.equal(removedAgenda.status, 200);
    assert.equal((await host.get(`${path}/${created.body.id}`)).body.agendaItemId, null);
    const viewerList = await viewer.get(path);
    assert.equal(viewerList.status, 200);
    assert.deepEqual(viewerList.body.capabilities, { create: false, manage: false });
    const initialRevision = (await host.get(`${path}/${created.body.id}`)).body.revision;
    const [a, b] = await Promise.all([
      patch(created.body.id, { expectedRevision: initialRevision, status: 'ACCEPTED' }),
      patch(created.body.id, { expectedRevision: initialRevision, title: 'Stale change' }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const latest = (await host.get(`${path}/${created.body.id}`)).body;
    if (latest.status === 'PROPOSED') {
      const accepted = await patch(latest.id, {
        expectedRevision: latest.revision,
        status: 'ACCEPTED',
      });
      assert.equal(accepted.status, 200);
    }
    const final = (await host.get(`${path}/${created.body.id}`)).body;
    assert.equal(final.status, 'ACCEPTED');
    assert.ok(final.decidedAt);
    assert.ok(final.finalizedById);
    assert.equal(
      (await patch(final.id, { expectedRevision: final.revision, title: 'Rewrite final result' }))
        .status,
      409,
    );
    assert.equal(
      (await patch(final.id, { expectedRevision: final.revision, status: 'PROPOSED' })).status,
      409,
    );
    const superseded = await patch(final.id, {
      expectedRevision: final.revision,
      status: 'SUPERSEDED',
    });
    assert.equal(superseded.status, 200);
    assert.equal(
      (await patch(final.id, { expectedRevision: superseded.body.revision, archive: true })).status,
      200,
    );
    assert.equal((await host.get(`${path}?archived=true`)).body.decisions[0].id, final.id);
    assert.equal(
      (
        await post(host, {
          title: 'Bad owner',
          ownerMembershipId: randomUUID(),
          requestId: randomUUID(),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post(host, {
          title: 'Bad agenda',
          agendaItemId: randomUUID(),
          requestId: randomUUID(),
        })
      ).status,
      400,
    );
    assert.equal(
      (await post(host, { title: 'Mass assignment', status: 'ACCEPTED', requestId: randomUUID() }))
        .status,
      400,
    );
    const countBeforeRollback = events.length;
    await ownerDb.$executeRawUnsafe(
      "ALTER TABLE access_audits ADD CONSTRAINT decision_test_reject_audit CHECK (action <> 'decision.created') NOT VALID",
    );
    try {
      const rejected = await post(host, { title: 'Rejected by audit', requestId: randomUUID() });
      assert.equal(rejected.status, 500);
      assert.equal(
        await ownerDb.meetingDecision.count({ where: { meetingId, title: 'Rejected by audit' } }),
        0,
      );
      assert.equal(events.length, countBeforeRollback, 'rolled-back mutations emit no event');
    } finally {
      await ownerDb.$executeRawUnsafe(
        'ALTER TABLE access_audits DROP CONSTRAINT decision_test_reject_audit',
      );
    }
    for (let index = 0; index < 21; index++) {
      // Use the service through its real policy/RLS transaction to keep route rate-limit tests independent.
      const meeting = await ownerDb.meeting.findUniqueOrThrow({ where: { id: meetingId } });
      const member = await ownerDb.workspaceMember.findUniqueOrThrow({
        where: { id: meeting.createdByMembershipId },
      });
      const session = await ownerDb.session.findFirstOrThrow({
        where: { userId: member.userId },
        orderBy: { createdAt: 'desc' },
      });
      const { createDecision } = await import('../../dist/modules/meeting/decision.service.js');
      await createDecision(
        appDb,
        { kind: 'registered', userId: member.userId, sessionId: session.id },
        { meetingId },
        {
          title: `Proposal ${index}`,
          description: null,
          rationale: null,
          ownerMembershipId: null,
          agendaItemId: null,
        },
        randomUUID(),
      );
    }
    const page = (await host.get(`${path}?q=Proposal`)).body;
    assert.equal(page.decisions.length, 20);
    assert.ok(page.nextBefore);
    const next = (await host.get(`${path}?q=Proposal&before=${page.nextBefore}`)).body;
    assert.equal(next.decisions.length, 1);
    assert.ok(next.decisions.every((row) => !page.decisions.some((first) => first.id === row.id)));
    assert.equal((await host.get(`${path}?q=Proposal%2020`)).body.decisions.length, 1);
    assert.equal(
      (await host.get(`${path}?status=ACCEPTED&q=Use%20PostgreSQL`)).body.decisions.length,
      0,
    );
    assert.ok(events.every((event) => !('title' in event) && !('rationale' in event)));
    assert.ok(
      (await ownerDb.accessAudit.count({
        where: { targetId: final.id, action: 'decision.transitioned' },
      })) >= 2,
    );
  } finally {
    unsubscribe();
  }
}
