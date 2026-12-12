import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { processOneFileCleanup } from '../../dist/modules/file/file-cleanup.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
export async function assertFiles({
  host,
  participant,
  stranger,
  hostPrincipal,
  strangerPrincipal,
  workspaceId,
  meetingId,
  hostMemberId,
  participantMemberId,
  origin,
  ownerDb,
  appDb,
  fileWorker,
  storage,
}) {
  const path = `/workspaces/${workspaceId}/files`,
    scope = { meetingId },
    query = `?meetingId=${meetingId}`;
  const bytes = Buffer.from('Verified collaborative file\n'),
    digest = createHash('sha256').update(bytes).digest('hex');
  const init = (name, extra = {}) =>
    host
      .post(`${path}/uploads`)
      .set('Origin', origin)
      .send({
        displayName: name,
        sizeBytes: bytes.length,
        contentType: 'text/plain',
        sha256: digest,
        requestId: randomUUID(),
        ...scope,
        ...extra,
      });
  const upload = (file, data = bytes, actor = host) =>
    actor
      .put(`${path}/${file.id}/content${query}`)
      .set('Origin', origin)
      .attach('file', data, { filename: 'resource.txt', contentType: 'text/plain' });
  const finalize = (file) =>
    host.post(`${path}/${file.id}/finalize`).set('Origin', origin).send(scope);
  const remove = (file) =>
    host
      .delete(`${path}/${file.id}`)
      .set('Origin', origin)
      .send({ ...scope, expectedRevision: file.revision });
  const file = await init('Verified resource.txt');
  assert.equal(file.status, 201, JSON.stringify(file.body));
  assert.equal(file.body.status, 'PENDING');
  assert.ok(!('objectKey' in file.body));
  assert.equal((await host.get(`${path}/${file.body.id}/download${query}`)).status, 404);
  assert.equal((await finalize(file.body)).status, 409);
  assert.equal((await stranger.get(`${path}/${file.body.id}${query}`)).status, 404);
  assert.equal((await upload(file.body, Buffer.from('Wrong file'))).status, 422);
  assert.equal((await upload(file.body)).status, 200);
  const ready = await finalize(file.body);
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal(ready.body.status, 'READY');
  assert.equal((await finalize(file.body)).body.revision, ready.body.revision);
  assert.equal(
    (await upload(ready.body)).status,
    409,
    'a finalized resource cannot be overwritten through the API',
  );
  assert.equal(
    (await upload(ready.body, bytes, participant)).status,
    404,
    'assignment or membership does not grant uploader management',
  );
  const downloaded = await participant.get(`${path}/${file.body.id}/download${query}`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers['x-content-type-options'], 'nosniff');
  assert.match(downloaded.headers['content-disposition'], /^attachment/);
  assert.deepEqual(downloaded.body, bytes);
  assert.equal(
    (await participant.get(path)).body.files.length,
    0,
    'workspace lists do not expose private meeting resources',
  );
  const meta = await ownerDb.workspaceFile.findUniqueOrThrow({ where: { id: file.body.id } });
  await assert.rejects(
    storage.client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: meta.objectKey,
        Body: Buffer.from('overwrite'),
        IfNoneMatch: '*',
      }),
    ),
    (error) => error.$metadata?.httpStatusCode === 412,
  );
  const invalid = await participant
    .post(`${path}/${file.body.id}/comments`)
    .set('Origin', origin)
    .send({
      ...scope,
      fields: { body: 'Hello', mentionMembershipIds: [randomUUID()] },
      requestId: randomUUID(),
    });
  assert.equal(invalid.status, 400);
  const commentInput = {
    ...scope,
    fields: {
      body: 'Review this file <script>unsafe</script>',
      mentionMembershipIds: [hostMemberId],
    },
    requestId: randomUUID(),
  };
  const comment = await participant
    .post(`${path}/${file.body.id}/comments`)
    .set('Origin', origin)
    .send(commentInput);
  assert.equal(comment.status, 201, JSON.stringify(comment.body));
  assert.equal(
    (
      await participant
        .post(`${path}/${file.body.id}/comments`)
        .set('Origin', origin)
        .send(commentInput)
    ).body.id,
    comment.body.id,
  );
  assert.equal(await ownerDb.commentMention.count({ where: { commentId: comment.body.id } }), 1);
  const mentionsPath = `/workspaces/${workspaceId}/mentions${query}`;
  assert.equal((await host.get(mentionsPath)).body.mentions[0].seenAt, null);
  assert.equal(
    (
      await host
        .post(`${path}/${file.body.id}/comments/${comment.body.id}/mentions/read`)
        .set('Origin', origin)
        .send(scope)
    ).status,
    200,
  );
  const seen = (await host.get(mentionsPath)).body.mentions[0].seenAt;
  assert.ok(seen);
  const edit = (actor, body) =>
    actor
      .patch(`${path}/${file.body.id}/comments/${comment.body.id}`)
      .set('Origin', origin)
      .send({
        ...scope,
        expectedRevision: comment.body.revision,
        fields: { body, mentionMembershipIds: [hostMemberId] },
      });
  const edits = await Promise.all([
    edit(participant, 'Edited by author'),
    edit(host, 'Edited by manager'),
  ]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await host.get(mentionsPath)).body.mentions[0].seenAt,
    seen,
    'retained mentions do not re-notify',
  );
  const other = await ownerDb.workspaceMember.create({
    data: { workspaceId, userId: strangerPrincipal.userId, role: 'MEMBER' },
  });
  assert.equal(
    (
      await host
        .post(`${path}/${file.body.id}/comments`)
        .set('Origin', origin)
        .send({
          ...scope,
          fields: { body: 'No implicit sharing', mentionMembershipIds: [other.id] },
          requestId: randomUUID(),
        })
    ).status,
    400,
  );
  assert.equal((await stranger.get(`${path}/${file.body.id}/comments${query}`)).status, 404);
  const name = (
    await ownerDb.user.findUniqueOrThrow({ where: { id: hostPrincipal.userId } })
  ).displayName.slice(0, 2);
  const candidates = await participant.get(
    `${path}/${file.body.id}/mentionable-members${query}&q=${encodeURIComponent(name)}`,
  );
  assert.equal(candidates.status, 200);
  assert.ok(candidates.body.members.some((m) => m.id === hostMemberId));
  assert.ok(
    candidates.body.members.every((m) => [hostMemberId, participantMemberId].includes(m.id)),
  );
  const appRows = await withAuthorizationContext(
    appDb,
    { kind: 'registered', principal: strangerPrincipal, workspaceId, meetingId },
    (tx) => tx.workspaceFile.findMany({ where: { workspaceId } }),
  );
  assert.equal(appRows.length, 0);
  const held = await ownerDb.retentionHold.create({
    data: {
      category: 'WORKSPACE_FILE',
      resourceId: file.body.id,
      reasonCode: 'TEST_HOLD',
      approvedBy: 'test reviewer',
      reviewAt: new Date(Date.now() + 86400000),
      policyVersion: 'file-test',
    },
  });
  assert.equal((await remove(ready.body)).status, 409);
  await ownerDb.retentionHold.update({ where: { id: held.id }, data: { releasedAt: new Date() } });
  const race = await init('Upload deletion race.txt');
  assert.equal(race.status, 201);
  const raceMeta = await ownerDb.workspaceFile.findUniqueOrThrow({ where: { id: race.body.id } });
  let entered, release;
  const atWrite = new Promise((resolve) => {
      entered = resolve;
    }),
    released = new Promise((resolve) => {
      release = resolve;
    });
  storage.client.middlewareStack.add(
    (next, context) => async (args) => {
      if (context.commandName === 'PutObjectCommand' && args.input.Key === raceMeta.objectKey) {
        entered();
        await released;
      }
      return next(args);
    },
    { step: 'initialize', name: 'fileTestUploadBarrier' },
  );
  try {
    const writing = upload(race.body).then((result) => result);
    await atWrite;
    assert.equal((await finalize(race.body)).status, 409);
    const current = (await host.get(`${path}/${race.body.id}${query}`)).body;
    const deletion = await remove(current);
    assert.equal(deletion.status, 202);
    assert.equal(deletion.body.status, 'DELETING');
    release();
    assert.equal((await writing).status, 409);
  } finally {
    release();
    storage.client.middlewareStack.remove('fileTestUploadBarrier');
  }
  const raceDeleted = await remove((await host.get(`${path}/${race.body.id}${query}`)).body);
  assert.equal(raceDeleted.status, 200, JSON.stringify(raceDeleted.body));
  assert.equal(raceDeleted.body.status, 'DELETED');
  await assert.rejects(
    storage.client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: raceMeta.objectKey })),
    (error) => error.$metadata?.httpStatusCode === 404,
  );
  // Simulate a transport failure while retaining actual Moto bytes; the retry performs real deletion.
  let fail = true;
  storage.client.middlewareStack.add(
    (next, context) => async (args) => {
      if (
        fail &&
        context.commandName === 'DeleteObjectCommand' &&
        args.input.Key === meta.objectKey
      ) {
        fail = false;
        throw new Error('Simulated storage outage');
      }
      return next(args);
    },
    { step: 'initialize', name: 'fileTestDeleteFailure' },
  );
  let pending;
  try {
    pending = await remove(ready.body);
    assert.equal(pending.status, 202, JSON.stringify(pending.body));
    assert.equal(pending.body.status, 'DELETING');
  } finally {
    storage.client.middlewareStack.remove('fileTestDeleteFailure');
  }
  await ownerDb.workspaceFile.update({
    where: { id: file.body.id },
    data: { nextAttemptAt: new Date(0), revision: { increment: 1 } },
  });
  const rights = await fileWorker.query(
    "SELECT has_table_privilege(current_user,'workspace_files','SELECT') AS allowed",
  );
  assert.equal(rights.rows[0].allowed, false);
  assert.equal(
    await processOneFileCleanup(fileWorker, storage.client, storage.bucket),
    'processed',
  );
  assert.equal(
    (await ownerDb.workspaceFile.findUniqueOrThrow({ where: { id: file.body.id } })).status,
    'DELETED',
  );
  assert.equal((await participant.get(`${path}/${file.body.id}/comments${query}`)).status, 404);
  const expiringId = randomUUID(),
    key = `workspaces/${workspaceId}/files/${expiringId}/${randomUUID()}`;
  await ownerDb.workspaceFile.create({
    data: {
      id: expiringId,
      workspaceId,
      meetingId,
      uploaderMembershipId: hostMemberId,
      displayName: 'Expired pending.txt',
      objectKey: key,
      contentType: 'text/plain',
      sizeBytes: bytes.length,
      sha256: digest,
      requestId: randomUUID(),
      requestDigest: digest,
      expiresAt: new Date(0),
    },
  });
  await storage.client.send(
    new PutObjectCommand({
      Bucket: storage.bucket,
      Key: key,
      Body: bytes,
      ContentType: 'text/plain',
      IfNoneMatch: '*',
    }),
  );
  assert.equal(
    await processOneFileCleanup(fileWorker, storage.client, storage.bucket),
    'processed',
  );
  assert.equal(
    (await ownerDb.workspaceFile.findUniqueOrThrow({ where: { id: expiringId } })).status,
    'DELETED',
  );
  const revocable = await init('Revocation.txt');
  assert.equal((await upload(revocable.body)).status, 200);
  assert.equal((await finalize(revocable.body)).status, 200);
  await ownerDb.workspaceMember.update({
    where: { id: participantMemberId },
    data: { removedAt: new Date() },
  });
  assert.equal((await participant.get(`${path}/${revocable.body.id}${query}`)).status, 404);
  assert.equal((await participant.get(mentionsPath)).status, 404);
  assert.equal((await host.get(`${path}/${revocable.body.id}/download${query}`)).status, 200);
  const exportId = randomUUID(),
    exportLease = randomUUID(),
    exportKey = `privacy-exports/${hostPrincipal.userId}/${exportId}/${randomUUID()}.zip`;
  await ownerDb.dataExportRequest.create({
    data: {
      id: exportId,
      userId: hostPrincipal.userId,
      status: 'PROCESSING',
      objectKey: exportKey,
      objectKeys: [exportKey],
      leaseToken: exportLease,
      leaseUntil: new Date(Date.now() + 600000),
    },
  });
  const activity = (
    await fileWorker.query(
      'SELECT vaartiva_export_collaboration_activity($1::uuid,$2::uuid) AS activity',
      [exportId, exportLease],
    )
  ).rows[0].activity;
  assert.ok(activity.fileUploads.some((upload) => upload.id === revocable.body.id));
  assert.ok(activity.pollParticipation.length > 0);
  const exported = JSON.stringify(activity);
  for (const forbidden of [
    'Revocation.txt',
    'Review this file',
    'objectKey',
    'sha256',
    'optionIds',
    'Verified collaborative file',
  ])
    assert.equal(exported.includes(forbidden), false);
  await ownerDb.dataExportRequest.delete({ where: { id: exportId } });
}
