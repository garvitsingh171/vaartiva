import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { subscribeAgenda, agendaEventKey } from '../../dist/modules/meeting/agenda.events.js';

export async function assertPolls({
  host,
  participant,
  stranger,
  hostPrincipal,
  participantPrincipal,
  origin,
  ownerDb,
  appDb,
}) {
  const workspace = await ownerDb.workspace.create({
    data: {
      name: 'Isolated poll voters',
      type: 'ORGANIZATION',
      members: { create: { userId: hostPrincipal.userId, role: 'OWNER' } },
    },
    include: { members: true },
  });
  const creator = workspace.members[0];
  let member = await ownerDb.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: participantPrincipal.userId, role: 'MEMBER' },
  });
  const meeting = await ownerDb.meeting.create({
    data: {
      workspaceId: workspace.id,
      title: 'Controlled polls',
      createdByMembershipId: creator.id,
      status: 'IN_PROGRESS',
      startedAt: new Date(),
    },
  });
  await ownerDb.meetingParticipant.createMany({
    data: [
      {
        workspaceId: workspace.id,
        meetingId: meeting.id,
        workspaceMemberId: creator.id,
        role: 'HOST',
      },
      {
        workspaceId: workspace.id,
        meetingId: meeting.id,
        workspaceMemberId: member.id,
        role: 'PARTICIPANT',
      },
    ],
  });
  const path = `/meetings/${meeting.id}/polls`;
  const fields = {
    question: 'Choose a storage strategy',
    options: ['Immutable keys', 'Mutable uploads'],
    selectionMode: 'SINGLE',
    minSelections: 1,
    maxSelections: 1,
    anonymous: true,
    resultVisibility: 'AFTER_CLOSE',
  };
  const post = (data) => host.post(path).set('Origin', origin).send(data);
  const patch = (poll, status) =>
    host
      .patch(`${path}/${poll.id}`)
      .set('Origin', origin)
      .send({ expectedRevision: poll.revision, status });
  const vote = (actor, poll, ids, requestId = randomUUID()) =>
    actor.post(`${path}/${poll.id}/vote`).set('Origin', origin).send({ optionIds: ids, requestId });
  const events = [];
  const unsubscribe = subscribeAgenda(agendaEventKey(meeting.id), (event) => events.push(event));
  try {
    const input = { fields, requestId: randomUUID() };
    let creating;
    try {
      await ownerDb.$transaction(async (tx) => {
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT id FROM workspaces WHERE id=${workspace.id}::uuid FOR UPDATE`;
        creating = post(input).then((response) => response);
        // Wait for the request to queue on the workspace, as it would during admission.
        const deadline = Date.now() + 3000;
        for (;;) {
          const [{ waiting }] = await ownerDb.$queryRaw`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE datname=current_database() AND ${pid}::int=ANY(pg_blocking_pids(pid))
            ) AS waiting
          `;
          if (waiting) break;
          assert.ok(Date.now() < deadline, 'Poll creation should wait for the workspace lock');
          await delay(20);
        }
        // The admission transaction must still be able to acquire the meeting row.
        await tx.$queryRaw`SELECT id FROM meetings WHERE id=${meeting.id}::uuid FOR UPDATE NOWAIT`;
      });
    } finally {
      if (creating) await creating;
    }
    const created = await creating;
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await post(input)).body.id, created.body.id);
    assert.equal((await stranger.get(path)).status, 404);
    assert.equal(
      (await participant.post(path).set('Origin', origin).send({ fields, requestId: randomUUID() }))
        .status,
      404,
    );
    assert.equal((await vote(host, created.body, [created.body.options[0].id])).status, 409);
    let opened = await patch(created.body, 'OPEN');
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(opened.body.results, null);
    assert.equal(
      (
        await host
          .patch(`${path}/${opened.body.id}`)
          .set('Origin', origin)
          .send({
            expectedRevision: opened.body.revision,
            fields: { ...fields, question: 'Rewrite after opening' },
          })
      ).status,
      409,
    );
    assert.equal((await vote(host, opened.body, [randomUUID()])).status, 400);
    assert.equal(
      (
        await vote(
          host,
          opened.body,
          opened.body.options.map((o) => o.id),
        )
      ).status,
      400,
    );
    const eventCount = events.length;
    const requestId = randomUUID();
    const [a, b] = await Promise.all([
      vote(host, opened.body, [opened.body.options[0].id], requestId),
      vote(host, opened.body, [opened.body.options[1].id]),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(events.length, eventCount, 'anonymous submissions emit no per-voter event');
    const mine = (await host.get(path)).body.polls.find((p) => p.id === opened.body.id);
    assert.equal(mine.myVote.optionIds.length, 1);
    assert.equal(mine.results, null);
    const participantView = (await participant.get(path)).body.polls.find(
      (p) => p.id === opened.body.id,
    );
    assert.equal(participantView.myVote, null);
    assert.equal(participantView.results, null);
    const closeVote = await Promise.all([
      patch(opened.body, 'CLOSED'),
      vote(participant, opened.body, [opened.body.options[0].id]),
    ]);
    assert.equal(closeVote[0].status, 200, JSON.stringify(closeVote[0].body));
    assert.ok([200, 409].includes(closeVote[1].status));
    const closed = (await host.get(path)).body.polls.find((p) => p.id === opened.body.id);
    assert.equal(closed.results.ballotCount, closeVote[1].status === 200 ? 2 : 1);
    assert.equal(closed.results.selectionCount, closed.results.ballotCount);
    assert.ok(!JSON.stringify(closed.results).includes(creator.id));
    assert.ok(!JSON.stringify(closed.results).includes(member.id));
    assert.equal(
      (await patch(opened.body, 'CLOSED')).status,
      200,
      'closing is idempotent despite a stale revision',
    );
    assert.equal((await vote(participant, closed, [closed.options[0].id])).status, 409);
    const visible = await withAuthorizationContext(
      appDb,
      { kind: 'registered', principal: participantPrincipal, meetingId: meeting.id },
      (tx) => tx.pollBallot.findMany({ where: { pollId: closed.id } }),
    );
    assert.ok(visible.every((ballot) => ballot.voterMembershipId === member.id));
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: hostPrincipal, meetingId: meeting.id },
        (tx) =>
          tx.pollSelection.create({
            data: { pollId: closed.id, ballotId: randomUUID(), optionId: closed.options[0].id },
          }),
      ),
    );
    assert.equal(
      (await host.get(`${path}/${closed.id}/ballots`)).status,
      404,
      'anonymous identities are unavailable even to hosts',
    );
    const multi = await post({
      fields: {
        ...fields,
        question: 'Multiple choice',
        anonymous: false,
        selectionMode: 'MULTIPLE',
        maxSelections: 2,
        resultVisibility: 'HOST_ONLY',
      },
      requestId: randomUUID(),
    });
    opened = await patch(multi.body, 'OPEN');
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(
      (
        await vote(
          participant,
          opened.body,
          opened.body.options.map((o) => o.id),
        )
      ).status,
      200,
    );
    const result = await patch(opened.body, 'CLOSED');
    assert.equal(result.body.results.ballotCount, 1);
    assert.equal(result.body.results.selectionCount, 2);
    assert.equal(
      (await participant.get(path)).body.polls.find((p) => p.id === result.body.id).results,
      null,
    );
    const namedHost = await host.get(`${path}/${result.body.id}/ballots`);
    assert.equal(namedHost.status, 200);
    assert.equal(namedHost.body.ballots.length, 1);
    assert.equal(namedHost.body.ballots[0].membershipId, member.id);
    assert.equal(namedHost.body.ballots[0].optionIds.length, 2);
    assert.equal(
      (await participant.get(`${path}/${result.body.id}/ballots`)).status,
      404,
      'HOST_ONLY also applies to named identities',
    );
    const named = await post({
      fields: { ...fields, anonymous: false, question: 'Named public results' },
      requestId: randomUUID(),
    });
    const namedOpen = await patch(named.body, 'OPEN');
    assert.equal((await host.get(`${path}/${named.body.id}/ballots`)).status, 404);
    assert.equal(
      (await vote(participant, namedOpen.body, [namedOpen.body.options[0].id])).status,
      200,
    );
    await patch(namedOpen.body, 'CLOSED');
    assert.equal(
      (await participant.get(`${path}/${named.body.id}/ballots`)).body.ballots[0].membershipId,
      member.id,
    );
    const eligibilityDraft = await post({
      fields: { ...fields, question: 'Eligibility and membership recovery' },
      requestId: randomUUID(),
    });
    const eligibilityOpen = await patch(eligibilityDraft.body, 'OPEN');
    assert.equal(eligibilityOpen.status, 200);
    const admission = await ownerDb.admissionRequest.create({
      data: {
        workspaceId: workspace.id,
        meetingId: meeting.id,
        userId: participantPrincipal.userId,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    assert.equal(
      (
        await host
          .post(`/meetings/${meeting.id}/admissions/${admission.id}/admit`)
          .set('Origin', origin)
          .send({})
      ).status,
      200,
    );
    const { revokeAdmission } = await import('../../dist/modules/meeting/admission.service.js');
    await revokeAdmission(appDb, hostPrincipal, meeting.id, admission.id);
    assert.equal(
      (await vote(participant, eligibilityOpen.body, [eligibilityOpen.body.options[0].id])).status,
      403,
      'explicitly revoked admission cannot vote',
    );
    const readmission = await ownerDb.admissionRequest.create({
      data: {
        workspaceId: workspace.id,
        meetingId: meeting.id,
        userId: participantPrincipal.userId,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    assert.equal(
      (
        await host
          .post(`/meetings/${meeting.id}/admissions/${readmission.id}/admit`)
          .set('Origin', origin)
          .send({})
      ).status,
      200,
    );
    assert.equal(
      (await vote(participant, eligibilityOpen.body, [eligibilityOpen.body.options[0].id])).status,
      200,
    );
    await ownerDb.workspaceMember.update({
      where: { id: member.id },
      data: { removedAt: new Date() },
    });
    assert.equal(
      (await vote(participant, eligibilityOpen.body, [eligibilityOpen.body.options[0].id])).status,
      404,
    );
    member = await ownerDb.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: participantPrincipal.userId, role: 'MEMBER' },
    });
    await ownerDb.meetingParticipant.create({
      data: {
        workspaceId: workspace.id,
        meetingId: meeting.id,
        workspaceMemberId: member.id,
        role: 'PARTICIPANT',
      },
    });
    assert.equal(
      (await vote(participant, eligibilityOpen.body, [eligibilityOpen.body.options[1].id])).status,
      409,
      'a recreated membership cannot cast another ballot for the same user',
    );
    const expired = await post({
      fields: { ...fields, closesAt: '2020-01-01T00:00:00Z' },
      requestId: randomUUID(),
    });
    assert.equal((await patch(expired.body, 'OPEN')).status, 409);
    const deadline = new Date(Date.now() + 1500);
    const timed = await post({
      fields: { ...fields, question: 'Timed', closesAt: deadline.toISOString() },
      requestId: randomUUID(),
    });
    const timedOpen = await patch(timed.body, 'OPEN');
    assert.equal(timedOpen.status, 200);
    await delay(Math.max(0, deadline.getTime() - Date.now() + 25));
    assert.equal((await vote(host, timedOpen.body, [timedOpen.body.options[0].id])).status, 409);
    assert.equal(
      (await host.get(path)).body.polls.find((p) => p.id === timedOpen.body.id).status,
      'CLOSED',
    );
    const final = await post({
      fields: { ...fields, question: 'End boundary' },
      requestId: randomUUID(),
    });
    const finalOpen = await patch(final.body, 'OPEN');
    assert.equal(finalOpen.status, 200);
    await ownerDb.meeting.update({
      where: { id: meeting.id },
      data: { status: 'ENDED', endedAt: new Date() },
    });
    assert.equal(
      (await host.get(path)).body.polls.find((p) => p.id === finalOpen.body.id).status,
      'CLOSED',
    );
    assert.equal(
      (await host.get(path)).body.polls.find((p) => p.id === expired.body.id).status,
      'CANCELED',
    );
    assert.equal(
      (await vote(participant, finalOpen.body, [finalOpen.body.options[0].id])).status,
      404,
    );
    assert.ok(events.every((event) => !('voterId' in event) && !('optionIds' in event)));
  } finally {
    unsubscribe();
  }
  return {
    workspaceId: workspace.id,
    meetingId: meeting.id,
    hostMemberId: creator.id,
    participantMemberId: member.id,
  };
}
