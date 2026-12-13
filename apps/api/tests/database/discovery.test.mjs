import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryFixture } from './discovery-fixture.mjs';
import { createTask, updateTask } from '../../dist/modules/task/task.service.js';
import { assertRestrictedRuntime } from '../../dist/database/client.js';

test(
  'VRT-085: transactional recipients, deduplication, revocation and concurrent read state',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      { db, worker, owner, workspaceId, users } = f;
    await assertRestrictedRuntime(db);
    // Drain fixture membership changes before domain assertions.
    for (let i = 0; i < 20; i++) {
      const r = await worker.query('SELECT vaartiva_deliver_activity() AS n');
      if (!r.rows[0].n) break;
    }
    await owner.query('DELETE FROM user_notifications');
    const scope = { workspaceId };
    const task = await createTask(
      db,
      users[0],
      scope,
      {
        title: 'SENSITIVE-TASK-TITLE',
        description: null,
        priority: 'MEDIUM',
        dueAt: null,
        assigneeMembershipId: users[1].memberId,
        decisionId: null,
        agendaItemId: null,
      },
      crypto.randomUUID(),
    );
    for (let i = 0; i < 5; i++) await worker.query('SELECT vaartiva_deliver_activity()');
    const read = (index) =>
      f.as(index, (tx) => tx.userNotification.findMany({ include: { activity: true } }));
    const bob = await read(1);
    assert.equal(bob.length, 1);
    assert.equal(bob[0].activity.eventType, 'task.assigned');
    assert.equal((await read(0)).length, 0);
    assert.equal((await read(2)).length, 0);
    assert.ok(!JSON.stringify(bob).includes('SENSITIVE-TASK-TITLE'));
    await worker.query('SELECT vaartiva_deliver_activity()');
    assert.equal((await read(1)).length, 1);
    await f
      .as(0, (tx) =>
        tx.userNotification.updateMany({ where: { id: bob[0].id }, data: { readAt: new Date() } }),
      )
      .then((r) => assert.equal(r.count, 0));
    await Promise.all(
      [0, 1].map(() =>
        f.as(1, (tx) =>
          tx.userNotification.updateMany({
            where: { id: bob[0].id, readAt: null },
            data: { readAt: new Date() },
          }),
        ),
      ),
    );
    const first = (await read(1))[0].readAt;
    await f.as(1, (tx) =>
      tx.userNotification.updateMany({
        where: { id: bob[0].id },
        data: { readAt: new Date(Date.now() + 60000) },
      }),
    );
    assert.equal((await read(1))[0].readAt.toISOString(), first.toISOString());
    await updateTask(db, users[0], scope, task.id, {
      expectedRevision: task.revision,
      status: 'IN_PROGRESS',
    });
    for (let i = 0; i < 5; i++) await worker.query('SELECT vaartiva_deliver_activity()');
    assert.equal((await read(1)).filter((n) => !n.readAt).length, 1);
    // Revocation changes current RLS visibility for both history and unread count.
    await owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      users[1].memberId,
    ]);
    assert.equal((await read(1)).length, 0);
    assert.equal(await f.as(1, (tx) => tx.collaborationActivity.count()), 0);
    await owner.query(
      "UPDATE users SET lifecycle_state='DELETION_PENDING',deletion_requested_at=clock_timestamp() WHERE id=$1",
      [users[1].userId],
    );
    assert.equal(
      (
        await owner.query(
          'SELECT count(*)::int AS n FROM user_notifications WHERE recipient_user_id=$1',
          [users[1].userId],
        )
      ).rows[0].n,
      0,
    );
  },
);

test(
  'VRT-085: HTTP inbox pagination/counts/bulk changes and mention lifecycle',
  { timeout: 120000 },
  async (t) => {
    const { default: express } = await import('express'),
      { default: supertest } = await import('supertest');
    const { createActivityRouter } = await import('../../dist/modules/activity/activity.routes.js');
    const { errorHandler } = await import('../../dist/middleware/error-handler.js');
    const { seedKnowledge } = await import('./discovery-fixture.mjs');
    const { createComment, updateComment } = await import(
      '../../dist/modules/file/comment.service.js'
    );
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f, { visibility: 'ORGANIZATION' });
    const auth = {
      api: {
        getSession: async ({ headers }) => {
          const user = f.users.find((u) => u.userId === headers.get('x-test-user'));
          return {
            headers: new Headers(),
            response: user
              ? { user: { id: user.userId, emailVerified: true }, session: { id: user.sessionId } }
              : null,
          };
        },
      },
    };
    const app = express();
    app.use(express.json());
    app.use(createActivityRouter({ auth, database: f.db, publicOrigin: 'http://localhost:3000' }));
    app.use(errorHandler);
    const request = (index, method, path, body) => {
      const req = supertest(app)
        [method](path)
        .set('x-test-user', f.users[index].userId)
        .set('Origin', 'http://localhost:3000');
      return body === undefined ? req : req.send(body);
    };
    await f.owner.query('DELETE FROM user_notifications');
    await f.owner.query('DELETE FROM collaboration_activities');
    for (let i = 0; i < 45; i++)
      await f.owner.query(
        "SELECT vaartiva_emit_activity($1,NULL,NULL,$2,'knowledge.published','knowledge',$3,$4,$5)",
        [f.workspaceId, f.users[0].userId, source.documentId, f.users[1].memberId, `paging:${i}`],
      );
    for (let i = 0; i < 50; i++)
      if (!(await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n) break;
    const ids = [];
    let cursor = null;
    do {
      const page = await request(
        1,
        'get',
        '/me/notifications' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''),
      );
      assert.equal(page.status, 200, JSON.stringify(page.body));
      assert.equal(page.body.unreadCount, 45);
      ids.push(...page.body.notifications.map((n) => n.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.equal(ids.length, 45);
    assert.equal(new Set(ids).size, 45);
    assert.equal(
      (await request(0, 'post', '/me/notifications/read', { ids: ids.slice(0, 2) })).body.updated,
      0,
    );
    assert.equal(
      (await request(1, 'post', '/me/notifications/read', { ids: ids.slice(0, 2) })).body.updated,
      2,
    );
    assert.equal((await request(1, 'get', '/me/notifications?unread=true')).body.unreadCount, 43);
    assert.equal(
      (await request(1, 'post', '/me/notifications/read', { all: true })).body.updated,
      43,
    );
    assert.equal(
      (await request(1, 'post', '/me/notifications/read', { all: true })).body.updated,
      0,
    );
    assert.equal(
      (await request(1, 'get', '/me/notifications?unread=true')).body.notifications.length,
      0,
    );
    assert.equal((await request(1, 'get', '/me/notifications?cursor=forged')).status, 400);
    const fileId = crypto.randomUUID();
    await f.owner.query(
      "INSERT INTO workspace_files(id,workspace_id,uploader_membership_id,display_name,object_key,content_type,size_bytes,sha256,request_id,request_digest,status,expires_at,finalized_at) VALUES($1,$2,$3,'PRIVATE-TITLE.txt',$4,'text/plain',1,$5,$6,$5,'READY',clock_timestamp()+interval '10 minutes',clock_timestamp())",
      [
        fileId,
        f.workspaceId,
        f.users[0].memberId,
        `workspaces/${f.workspaceId}/files/${fileId}/${crypto.randomUUID()}`,
        '0'.repeat(64),
        crypto.randomUUID(),
      ],
    );
    const comment = await createComment(f.db, f.users[0], { workspaceId: f.workspaceId }, fileId, {
      body: 'SECRET-COMMENT',
      mentionMembershipIds: [f.users[1].memberId],
      requestId: crypto.randomUUID(),
    });
    await assert.rejects(
      createComment(f.db, f.users[0], { workspaceId: f.workspaceId }, fileId, {
        body: 'bad mention',
        mentionMembershipIds: [f.users[2].memberId],
        requestId: crypto.randomUUID(),
      }),
    );
    for (let i = 0; i < 10; i++)
      if (!(await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n) break;
    const mentionInbox = await request(1, 'get', '/me/notifications');
    assert.ok(
      mentionInbox.body.notifications.some((n) => n.activity.eventType === 'user.mentioned'),
    );
    assert.ok(!JSON.stringify(mentionInbox.body).includes('SECRET-COMMENT'));
    assert.ok(!JSON.stringify(mentionInbox.body).includes('PRIVATE-TITLE'));
    await updateComment(f.db, f.users[0], { workspaceId: f.workspaceId }, fileId, comment.id, {
      expectedRevision: comment.revision,
      remove: true,
    });
    assert.ok(
      !(await request(1, 'get', '/me/notifications')).body.notifications.some(
        (n) => n.activity.resourceId === comment.id,
      ),
    );
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await new Promise((resolve) => server.once('listening', resolve));
    const abort = new AbortController();
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/me/notifications/events`,
      { headers: { 'x-test-user': f.users[1].userId }, signal: abort.signal },
    );
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const event = await reader.read();
    assert.ok(new TextDecoder().decode(event.value).includes('agenda.reconcile'));
    abort.abort();
    await reader.cancel().catch(() => {});
  },
);

test(
  'VRT-085: large fan-out is bounded, resumable and recipient-idempotent',
  { timeout: 120000 },
  async (t) => {
    const { seedKnowledge } = await import('./discovery-fixture.mjs');
    const f = await discoveryFixture(t),
      doc = await seedKnowledge(f, { visibility: 'ORGANIZATION' });
    await f.owner.query('DELETE FROM collaboration_activities');
    await f.owner.query(
      `WITH created AS (
 INSERT INTO users(email,display_name,email_verified) SELECT 'fanout-'||gen_random_uuid()::text||'@example.test','Fanout member',true FROM generate_series(1,105) RETURNING id)
 INSERT INTO workspace_members(workspace_id,user_id,role) SELECT $1,id,'MEMBER' FROM created`,
      [f.workspaceId],
    );
    await f.owner.query('DELETE FROM collaboration_activities');
    await f.owner.query(
      "SELECT vaartiva_emit_activity($1,NULL,NULL,$2,'knowledge.published','knowledge',$3,NULL,'fanout-batch')",
      [f.workspaceId, f.users[0].userId, doc.documentId],
    );
    const start = performance.now();
    assert.equal((await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n, 101);
    assert.equal(
      (
        await f.owner.query(
          "SELECT delivered_at FROM collaboration_activities WHERE event_key='fanout-batch'",
        )
      ).rows[0].delivered_at,
      null,
    );
    assert.equal((await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n, 8);
    assert.equal((await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n, 0);
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM user_notifications')).rows[0].n,
      106,
    );
    console.info(
      JSON.stringify({
        event: 'notifications.fanout.measurement',
        memberships: 107,
        recipients: 106,
        batches: 2,
        durationMs: performance.now() - start,
      }),
    );
  },
);
