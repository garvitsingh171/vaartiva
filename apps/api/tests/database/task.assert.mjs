import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assertAccessContract } from './access-contract.assert.mjs';
import { subscribeAgenda, agendaEventKey } from '../../dist/modules/meeting/agenda.events.js';

export async function assertTasks({
  host,
  viewer,
  stranger,
  workspaceId,
  meetingId,
  origin,
  ownerDb,
}) {
  const path = `/workspaces/${workspaceId}/tasks`;
  const events = [];
  const unsubscribe = subscribeAgenda(agendaEventKey(meetingId), (event) => events.push(event));
  const post = (body) => host.post(path).set('Origin', origin).send(body);
  const patch = (task, body) =>
    host
      .patch(`${path}/${task.id}`)
      .set('Origin', origin)
      .send({ meetingId, expectedRevision: task.revision, ...body });
  try {
    const list = await host.get(`${path}?meetingId=${meetingId}`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.capabilities.manage, true);
    assertAccessContract('/workspaces/{workspaceId}/tasks', 'get', list);
    const member = list.body.members[0];
    assert.ok(member);
    const input = {
      title: 'Ship isolated task',
      meetingId,
      assigneeMembershipId: member.id,
      requestId: randomUUID(),
      dueAt: '2026-01-01T00:00:00Z',
    };
    const created = await post(input);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assertAccessContract('/workspaces/{workspaceId}/tasks', 'post', created);
    const detail = await host.get(`${path}/${created.body.id}?meetingId=${meetingId}`);
    assert.equal(detail.status, 200);
    assertAccessContract('/workspaces/{workspaceId}/tasks/{taskId}', 'get', detail);
    assert.equal((await post(input)).body.id, created.body.id);
    assert.equal((await post({ ...input, title: 'Changed payload' })).status, 409);
    assert.equal((await stranger.get(`${path}?meetingId=${meetingId}`)).status, 404);
    assert.equal(
      (await viewer.get(`${path}?meetingId=${meetingId}`)).status,
      404,
      'admission alone does not grant durable task access',
    );
    const workspaceList = await host.get(path);
    assert.equal(
      workspaceList.body.tasks.length,
      0,
      'meeting tasks never implicitly become workspace visible',
    );
    assert.equal(
      (await post({ ...input, requestId: randomUUID(), assigneeMembershipId: randomUUID() }))
        .status,
      400,
    );
    assert.equal(
      (await post({ ...input, requestId: randomUUID(), decisionId: randomUUID() })).status,
      400,
    );
    const [a, b] = await Promise.all([
      patch(created.body, { status: 'DONE' }),
      patch(created.body, { title: 'Concurrent edit' }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    let current = (await host.get(`${path}?meetingId=${meetingId}`)).body.tasks.find(
      (task) => task.id === created.body.id,
    );
    if (current.status !== 'DONE') current = (await patch(current, { status: 'DONE' })).body;
    assert.ok(current.completedAt);
    assert.equal(
      (await host.get(`${path}?meetingId=${meetingId}&overdue=true`)).body.tasks.length,
      0,
    );
    const reopened = await patch(current, { status: 'TODO' });
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
    assert.equal(reopened.body.completedAt, null);
    const next = await post({ title: 'Second', meetingId, requestId: randomUUID() });
    assert.equal(next.status, 201);
    const moved = await patch(next.body, {
      beforeTaskId: reopened.body.id,
      expectedTargetRevision: reopened.body.revision,
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const ordered = (await host.get(`${path}?meetingId=${meetingId}`)).body;
    assert.equal(ordered.tasks.find((task) => task.status === 'TODO').id, next.body.id);
    assert.equal(ordered.counts.TODO, 2);
    assert.equal(
      (await patch(moved.body, { beforeTaskId: randomUUID(), expectedTargetRevision: 1 })).status,
      409,
    );
    const eventCount = events.length;
    await ownerDb.$executeRawUnsafe(
      "ALTER TABLE access_audits ADD CONSTRAINT task_test_audit CHECK(action <> 'task.created') NOT VALID",
    );
    try {
      assert.equal(
        (await post({ title: 'Rollback task', meetingId, requestId: randomUUID() })).status,
        500,
      );
      assert.equal(await ownerDb.workspaceTask.count({ where: { title: 'Rollback task' } }), 0);
      assert.equal(events.length, eventCount);
    } finally {
      await ownerDb.$executeRawUnsafe('ALTER TABLE access_audits DROP CONSTRAINT task_test_audit');
    }
    assert.ok(events.every((event) => !('title' in event)));
    const archived = await patch(moved.body, { archive: true });
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    assert.equal(
      (await host.get(`${path}?meetingId=${meetingId}&archived=true`)).body.tasks.length,
      1,
    );
  } finally {
    unsubscribe();
  }
}
