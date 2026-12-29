import assert from 'node:assert/strict';
import supertest from 'supertest';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';

async function until(check) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail('Collaboration condition did not converge within 10 seconds.');
}
async function barrier(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Notes command barrier timed out.')), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function port() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const result = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return result;
}

export async function assertNotesHistory({
  app,
  releaseWebPort,
  host,
  viewer,
  meetingId,
  origin,
  workspaceId,
  admissionId,
  ownerDb,
  appDb,
  otherMeetingId,
  worker,
}) {
  const oldControl = process.env.COLLABORATION_CONTROL_URL;
  let beforeCommit;
  let beforeSnapshot;
  let dropSaveResponse = false;
  let droppedSaveResponses = 0;
  const api = createHttpServer((req, res) => {
    if (dropSaveResponse && req.method === 'PUT' && req.url?.endsWith('/snapshot')) {
      dropSaveResponse = false;
      const end = res.end.bind(res);
      res.end = (...args) => {
        if (res.statusCode === 200) {
          droppedSaveResponses++;
          res.destroy();
          return res;
        }
        return end(...args);
      };
      app(req, res);
    } else if (beforeSnapshot && req.method === 'PUT' && req.url?.endsWith('/snapshot')) {
      const pause = beforeSnapshot;
      beforeSnapshot = null;
      pause(req, res);
    } else if (beforeCommit && req.url?.endsWith('/command')) {
      const pause = beforeCommit;
      beforeCommit = null;
      pause(req, res);
    } else app(req, res);
  }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const collabPort = await port();
  process.env.COLLABORATION_CONTROL_URL = `http://127.0.0.1:${collabPort}`;
  const start = async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: new URL('../../../../services/collaboration/', import.meta.url),
      env: {
        ...process.env,
        COLLABORATION_API_URL: `http://127.0.0.1:${api.address().port}`,
        COLLABORATION_PORT: String(collabPort),
        NODE_ENV: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    await until(async () => {
      if (child.exitCode !== null) assert.fail(output);
      try {
        return (await fetch(process.env.COLLABORATION_CONTROL_URL)).ok;
      } catch {
        return false;
      }
    });
    return child;
  };
  let service;
  const clients = [];
  const open = async (access, authenticateOnly = false) => {
    const document = new Y.Doc();
    let resolve, reject;
    const synced = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const provider = new HocuspocusProvider({
      url: process.env.COLLABORATION_CONTROL_URL.replace('http:', 'ws:'),
      name: `${access.documentId}:${access.generation}`,
      document,
      token: access.grant,
      maxAttempts: 1,
      onAuthenticated: () => {
        if (authenticateOnly) resolve();
      },
      onSynced: ({ state }) => {
        if (state) resolve();
      },
      onAuthenticationFailed: () => reject(new Error('auth denied')),
    });
    clients.push({ provider, document });
    await Promise.race([
      synced,
      delay(10000).then(() => {
        throw new Error('Client sync timed out');
      }),
    ]);
    return { provider, document };
  };
  const notesPath = `/meetings/${meetingId}/notes`;
  const request = (path, body) => host.post(path).set('Origin', origin).send(body);
  try {
    service = await start();
    const access = (await host.get(notesPath)).body;
    const first = await open(access);
    const second = await open(access);
    dropSaveResponse = true;
    first.document.getText('notes').insert(0, 'historical notes');
    await until(() => second.document.getText('notes').toString() === 'historical notes');
    const checkpointStarted = performance.now();
    const checkpoint = await request(`${notesPath}/versions`, { label: 'Known good' });
    assert.equal(checkpoint.status, 201, JSON.stringify(checkpoint.body));
    const checkpointMs = performance.now() - checkpointStarted;
    assert.equal(droppedSaveResponses, 1, 'a committed save response was actually dropped');
    const versionId = checkpoint.body.id;
    assert.ok(versionId);
    first.document.getText('notes').insert(first.document.getText('notes').length, ' newer work');
    await until(() => second.document.getText('notes').toString().endsWith('newer work'));
    assert.equal(
      (await viewer.get(`${notesPath}/versions`)).status,
      404,
      'admission-only viewers cannot read history',
    );
    await host.get(`/meetings/${otherMeetingId}/notes`);
    assert.equal(
      (await host.get(`/meetings/${otherMeetingId}/notes/versions/${versionId}`)).status,
      404,
    );
    const preview = await host.get(`${notesPath}/versions/${versionId}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.text, 'historical notes');
    const input = { expectedGeneration: access.generation, requestId: randomUUID() };
    // Fault injection is confined to the disposable database. An audit failure must roll
    // back generation, replacement bytes, and pre-restore metadata together.
    await ownerDb.$executeRawUnsafe(
      "ALTER TABLE access_audits ADD CONSTRAINT notes_test_reject_restore CHECK (action <> 'document.version.restored') NOT VALID",
    );
    try {
      const failed = await request(`${notesPath}/versions/${versionId}/restore`, input);
      assert.equal(failed.status, 503);
      assert.equal((await host.get(notesPath)).body.generation, access.generation);
      const current = await ownerDb.collaborativeDocumentState.findUniqueOrThrow({
        where: { documentId: access.documentId },
      });
      const recovered = new Y.Doc();
      Y.applyUpdate(recovered, current.snapshot);
      assert.equal(recovered.getText('notes').toString(), 'historical notes newer work');
      recovered.destroy();
    } finally {
      await ownerDb.$executeRawUnsafe(
        'ALTER TABLE access_audits DROP CONSTRAINT notes_test_reject_restore',
      );
    }
    // A service crash after the flush but before the API commit must not strand a fence.
    let reachedCommit;
    const atCommit = new Promise((resolve) => {
      reachedCommit = resolve;
    });
    beforeCommit = (req, res) => reachedCommit({ req, res });
    const { notesCommand: crashRecovery } = await import(
      '../../dist/modules/meeting/notes-history.service.js'
    );
    const { verifyCollaborationGrant: verifyCrashGrant } = await import(
      '../../dist/modules/meeting/collaboration-grant.js'
    );
    const crashGrant = verifyCrashGrant(access.grant);
    const interrupted = crashRecovery(
      appDb,
      { kind: 'registered', userId: crashGrant.userId, sessionId: crashGrant.sessionId },
      { meetingId },
      { type: 'restore', versionId, ...input },
    ).then(
      () => ({ status: 200 }),
      (error) => ({ status: error.status }),
    );
    const held = await Promise.race([
      atCommit,
      delay(10000).then(() => {
        throw new Error('Restore did not reach its commit barrier');
      }),
    ]);
    const crashed = once(service, 'exit');
    service.kill('SIGKILL');
    await crashed;
    held.req.destroy();
    held.res.destroy();
    assert.equal((await interrupted).status, 503);
    assert.equal((await host.get(notesPath)).body.generation, access.generation);
    service = await start();
    const restore = await request(`${notesPath}/versions/${versionId}/restore`, input);
    assert.equal(restore.status, 200, JSON.stringify(restore.body));
    assert.equal(restore.body.generation, access.generation + 1);
    const duplicate = await request(`${notesPath}/versions/${versionId}/restore`, input);
    assert.deepEqual(
      duplicate.body,
      restore.body,
      'response loss retries return the same committed generation',
    );
    const staleRestore = await request(`${notesPath}/versions/${versionId}/restore`, {
      ...input,
      requestId: randomUUID(),
    });
    assert.equal(staleRestore.status, 409);
    first.provider.disconnect();
    second.provider.disconnect();
    first.document.getText('notes').insert(0, 'stale offline edit');
    const freshAccess = (await host.get(notesPath)).body;
    assert.equal(freshAccess.generation, access.generation + 1);
    const fresh = await open(freshAccess);
    assert.equal(fresh.document.getText('notes').toString(), 'historical notes');
    const oldGrant = await host.get(notesPath); // ordinary route provides no binary data
    assert.ok(!oldGrant.body.snapshot);
    const internal = await fetch(
      `http://127.0.0.1:${api.address().port}/internal/collaboration/documents/${access.documentId}/snapshot`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${access.grant}`,
          'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
          'Content-Type': 'application/octet-stream',
          'If-Match': '1',
        },
        body: Buffer.from(Y.encodeStateAsUpdate(first.document)),
      },
    );
    assert.equal(internal.status, 404, 'a delayed old-generation store is fenced');
    await assert.rejects(open({ ...freshAccess, generation: access.generation }), /auth denied/);
    const history = (await host.get(`${notesPath}/versions`)).body;
    assert.ok(history.versions.some((version) => version.reason === 'PRE_RESTORE'));
    const pre = history.versions.find((version) => version.reason === 'PRE_RESTORE');
    assert.equal(
      (await host.get(`${notesPath}/versions/${pre.id}`)).body.text,
      'historical notes newer work',
    );
    const canvasPath = `/meetings/${meetingId}/whiteboard`;
    const [canvasGrantA, canvasGrantB] = await Promise.all([
      host.get(canvasPath),
      host.get(canvasPath),
    ]);
    assert.equal(canvasGrantA.status, 200, JSON.stringify(canvasGrantA.body));
    assert.equal(canvasGrantA.body.documentType, 'WHITEBOARD');
    assert.equal(
      canvasGrantA.body.documentId,
      canvasGrantB.body.documentId,
      'initialization is canonical',
    );
    assert.notEqual(
      canvasGrantA.body.documentId,
      access.documentId,
      'notes and canvas are isolated',
    );
    assert.equal(canvasGrantA.body.capabilities.history, false);
    const canvasA = await open(canvasGrantA.body),
      canvasB = await open(canvasGrantB.body);
    const shapeId = randomUUID(),
      otherShapeId = randomUUID();
    const makeShape = () =>
      new Y.Map(
        Object.entries({
          kind: 'rectangle',
          x: 20,
          y: 30,
          width: 60,
          height: 50,
          color: '#805ad5',
          stroke: 3,
        }),
      );
    canvasA.document.getMap('canvas').set(shapeId, makeShape());
    canvasB.document.getMap('canvas').set(otherShapeId, makeShape());
    await until(
      () =>
        canvasA.document.getMap('canvas').size === 2 &&
        canvasB.document.getMap('canvas').size === 2,
    );
    canvasA.document.getMap('canvas').get(shapeId).set('x', 40);
    canvasB.document.getMap('canvas').get(shapeId).set('y', 50);
    await until(
      () =>
        canvasA.document.getMap('canvas').get(shapeId).get('y') === 50 &&
        canvasB.document.getMap('canvas').get(shapeId).get('x') === 40,
    );
    const readOnlyAccess = await viewer.get(canvasPath);
    assert.equal(readOnlyAccess.body.readOnly, true);
    const canvasReader = await open(readOnlyAccess.body);
    const blockedId = randomUUID();
    canvasReader.document.getMap('canvas').set(blockedId, makeShape());
    const marker = randomUUID();
    canvasA.document.getMap('canvas').set(marker, makeShape());
    await until(
      () =>
        canvasB.document.getMap('canvas').has(marker) &&
        canvasReader.document.getMap('canvas').has(marker),
    );
    assert.equal(
      canvasA.document.getMap('canvas').has(blockedId),
      false,
      'raw read-only messages cannot mutate canvas',
    );
    canvasA.document.transact(() => {
      canvasA.document.getMap('deleted').set(shapeId, true);
      canvasA.document.getMap('canvas').delete(shapeId);
    });
    await until(() => canvasB.document.getMap('deleted').get(shapeId) === true);
    const wrongGrant = await supertest(app)
      .get(`/internal/collaboration/documents/${canvasGrantA.body.documentId}/snapshot`)
      .set({
        'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
        Authorization: `Bearer ${access.grant}`,
      });
    assert.equal(wrongGrant.status, 403);
    const historyAttempt = await supertest(app)
      .post(`/internal/collaboration/documents/${canvasGrantA.body.documentId}/command`)
      .set({
        'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
        Authorization: `Bearer ${canvasGrantA.body.grant}`,
      })
      .send({ type: 'checkpoint', label: 'Not notes' });
    assert.equal(historyAttempt.status, 404, 'notes history commands reject whiteboard grants');
    await until(async () => {
      const state = await ownerDb.collaborativeDocumentState.findUnique({
        where: { documentId: canvasGrantA.body.documentId },
      });
      if (!state?.snapshot) return false;
      const persisted = new Y.Doc();
      try {
        Y.applyUpdate(persisted, state.snapshot);
        return (
          persisted.getMap('deleted').get(shapeId) === true &&
          persisted.getMap('canvas').has(otherShapeId)
        );
      } finally {
        persisted.destroy();
      }
    });
    const exited = once(service, 'exit');
    service.kill('SIGKILL');
    await exited;
    fresh.provider.disconnect();
    service = await start();
    const restarted = await open((await host.get(notesPath)).body);
    assert.equal(
      restarted.document.getText('notes').toString(),
      'historical notes',
      'restore survives a real service restart',
    );
    const recoveredCanvas = await open((await host.get(canvasPath)).body);
    assert.ok(
      recoveredCanvas.document.getMap('canvas').has(otherShapeId),
      'canvas survives a real collaboration restart',
    );
    assert.equal(recoveredCanvas.document.getMap('deleted').get(shapeId), true);
    const { assertMeetingBrowser } = await import('../../../web/tests/meeting-browser.assert.mjs');
    const browserCompletion = await assertMeetingBrowser({
      releaseWebPort,
      apiUrl: `http://127.0.0.1:${api.address().port}`,
      collaborationUrl: process.env.COLLABORATION_CONTROL_URL,
      meetingId,
      workspaceId,
      origin,
      admissionId,
      seedDecision: async (title) => {
        const { createDecision } = await import('../../dist/modules/meeting/decision.service.js');
        return createDecision(
          appDb,
          { kind: 'registered', userId: crashGrant.userId, sessionId: crashGrant.sessionId },
          { meetingId },
          {
            title,
            description: null,
            rationale: null,
            ownerMembershipId: null,
            agendaItemId: null,
          },
          randomUUID(),
        );
      },
    });
    if (process.env.LIVEKIT_TEST_IMAGE) {
      // The browser ended an independent room. Finish its job before claiming the next fixture.
      const {
        rows: [cleanup],
      } = await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()');
      assert.equal(cleanup.session_id, browserCompletion);
      const closed = await worker.query(
        'SELECT vaartiva_finish_media_cleanup($1::uuid,$2::uuid) AS done',
        [browserCompletion, cleanup.lease_token],
      );
      assert.equal(closed.rows[0].done, true);
    }
    const concurrentAccess = (await host.get(notesPath)).body;
    const recover = () =>
      fetch(`${process.env.COLLABORATION_CONTROL_URL}/internal/notes-command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
        },
        body: JSON.stringify({
          documentId: concurrentAccess.documentId,
          generation: concurrentAccess.generation,
          grant: concurrentAccess.grant,
          command: {
            type: 'restore',
            versionId,
            expectedGeneration: concurrentAccess.generation,
            requestId: randomUUID(),
          },
        }),
      });
    const concurrent = await Promise.all([recover(), recover()]);
    assert.deepEqual(
      concurrent.map((response) => response.status).sort(),
      [200, 409],
      'only one competing recovery can commit',
    );
    assert.equal((await host.get(notesPath)).body.generation, concurrentAccess.generation + 1);
    const asPrivacy = (operation) =>
      ownerDb.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE vaartiva_privacy');
        return operation(tx);
      });
    await assert.rejects(
      asPrivacy(
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_retention_execute('DOCUMENT_VERSION','VRT-077-DRAFT-1',100)`,
      ),
      /approved retention policy required/,
    );
    await ownerDb.$executeRaw`INSERT INTO retention_policies(category,policy_version,status,retention_days,trigger_name,approved_at)
      VALUES ('DOCUMENT_VERSION','TEST-NOTES-PURGE','APPROVED',0,'CREATED_AT',CURRENT_TIMESTAMP)`;
    await ownerDb.$executeRaw`INSERT INTO retention_holds(category,resource_id,reason_code,approved_by,review_at,policy_version)
      VALUES ('DOCUMENT_VERSION',${versionId}::uuid,'TEST_HOLD','disposable test',CURRENT_TIMESTAMP + interval '1 day','TEST-NOTES-PURGE')`;
    const document = await ownerDb.collaborativeDocument.findUniqueOrThrow({
      where: { id: access.documentId },
    });
    const latestVersion = await ownerDb.documentVersion.findFirstOrThrow({
      where: { documentId: access.documentId },
      orderBy: { number: 'desc' },
    });
    const requiredPreRestore = await ownerDb.documentVersion.findFirstOrThrow({
      where: {
        documentId: access.documentId,
        reason: 'PRE_RESTORE',
        generation: document.generation - 1,
      },
    });
    const purged = await asPrivacy(
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_retention_execute('DOCUMENT_VERSION','TEST-NOTES-PURGE',100) AS count`,
    );
    assert.ok(purged[0].count > 0);
    for (const id of [versionId, latestVersion.id, requiredPreRestore.id])
      assert.ok(await ownerDb.documentVersion.findUnique({ where: { id } }));
    await assert.rejects(
      appDb.$executeRaw`DELETE FROM document_versions WHERE id=${versionId}::uuid`,
      /permission denied/,
    );
    await assert.rejects(
      appDb.$executeRaw`UPDATE document_versions SET label='overwrite' WHERE id=${versionId}::uuid`,
      /permission denied/,
    );
    const afterCleanup = await request(`${notesPath}/versions`, { label: 'After cleanup' });
    assert.equal(afterCleanup.status, 201, JSON.stringify(afterCleanup.body));
    assert.ok(
      afterCleanup.body.number > latestVersion.number,
      'version numbers never reset after retention',
    );
    const hostMembership = await ownerDb.workspaceMember.findUniqueOrThrow({
      where: {
        id: (await ownerDb.meeting.findUniqueOrThrow({ where: { id: meetingId } }))
          .createdByMembershipId,
      },
    });
    const outsider = await ownerDb.user.findUniqueOrThrow({ where: { email: 'bob@example.test' } });
    const makeExport = async (userId) => {
      const id = randomUUID(),
        leaseToken = randomUUID(),
        objectKey = `privacy-exports/${userId}/${id}/${randomUUID()}.zip`;
      return ownerDb.dataExportRequest.create({
        data: {
          id,
          userId,
          status: 'PROCESSING',
          objectKey,
          objectKeys: [objectKey],
          leaseToken,
          leaseUntil: new Date(Date.now() + 600000),
        },
      });
    };
    const hostExport = await makeExport(hostMembership.userId),
      outsiderExport = await makeExport(outsider.id);
    const exported = await asPrivacy(
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_export_collaboration_activity(${hostExport.id}::uuid,${hostExport.leaseToken}::uuid) AS activity`,
    );
    assert.ok(exported[0].activity.noteCheckpoints.some((row) => row.id === versionId));
    assert.ok(exported[0].activity.decisionAttribution.some((row) => row.createdByMe));
    assert.equal(JSON.stringify(exported).includes('historical notes'), false);
    assert.equal(JSON.stringify(exported).includes('Browser verified decision'), false);
    const outsideActivity = await asPrivacy(
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_export_collaboration_activity(${outsiderExport.id}::uuid,${outsiderExport.leaseToken}::uuid) AS activity`,
    );
    assert.deepEqual(
      {
        noteCheckpoints: outsideActivity[0].activity.noteCheckpoints,
        decisionAttribution: outsideActivity[0].activity.decisionAttribution,
      },
      { noteCheckpoints: [], decisionAttribution: [] },
    );
    await assert.rejects(
      asPrivacy(
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_export_collaboration_activity(${hostExport.id}::uuid,${outsiderExport.leaseToken}::uuid)`,
      ),
      /export lease unavailable/,
    );
    await assert.rejects(
      appDb.$queryRaw`SELECT vaartiva_export_collaboration_activity(${hostExport.id}::uuid,${hostExport.leaseToken}::uuid)`,
      /permission denied/,
    );
    await ownerDb.dataExportRequest.updateMany({
      where: { id: { in: [hostExport.id, outsiderExport.id] } },
      data: { status: 'CANCELLED', leaseToken: null, leaseUntil: null },
    });
    const { authorizeDocumentGrant, storeCollaborativeSnapshot } = await import(
      '../../dist/modules/meeting/agenda.service.js'
    );
    const { checkpointState, commitNotesCommand } = await import(
      '../../dist/modules/meeting/notes-history.service.js'
    );
    const { verifyCollaborationGrant } = await import(
      '../../dist/modules/meeting/collaboration-grant.js'
    );
    const capacityAccess = (await host.get(notesPath)).body;
    const capacityGrant = verifyCollaborationGrant(capacityAccess.grant);
    while (
      (await ownerDb.documentVersion.count({ where: { documentId: capacityAccess.documentId } })) <
      50
    )
      await authorizeDocumentGrant(appDb, capacityGrant, 'document.version.create', (tx) =>
        checkpointState(
          tx,
          capacityAccess.documentId,
          capacityAccess.generation,
          'MANUAL',
          capacityGrant.userId,
          null,
        ),
      );
    const versionPage = (await host.get(`${notesPath}/versions`)).body;
    assert.equal(versionPage.versions.length, 20);
    assert.ok(versionPage.nextBefore);
    const olderPage = (await host.get(`${notesPath}/versions?before=${versionPage.nextBefore}`))
      .body;
    assert.ok(
      olderPage.versions.every(
        (version) => !versionPage.versions.some((row) => row.id === version.id),
      ),
    );
    await assert.rejects(
      commitNotesCommand(appDb, capacityGrant, {
        type: 'restore',
        versionId,
        expectedGeneration: capacityAccess.generation,
        requestId: randomUUID(),
      }),
      /history is full/,
    );
    assert.equal((await host.get(notesPath)).body.generation, capacityAccess.generation);
    const currentState = await ownerDb.collaborativeDocumentState.findUniqueOrThrow({
      where: { documentId: capacityAccess.documentId },
    });
    const edited = new Y.Doc();
    Y.applyUpdate(edited, currentState.snapshot);
    edited.getText('notes').insert(0, 'Still editable at capacity. ');
    await storeCollaborativeSnapshot(
      appDb,
      capacityGrant,
      Y.encodeStateAsUpdate(edited),
      Number(currentState.revision),
    );
    assert.equal(
      await ownerDb.documentVersion.count({ where: { documentId: capacityAccess.documentId } }),
      50,
    );
    edited.destroy();
    // A separate verified identity proves revocation of an already-authenticated live editor.
    const editorBrowser = supertest.agent(app);
    const editorLogin = await editorBrowser
      .post('/api/auth/sign-in/email')
      .set('Origin', origin)
      .send({ email: 'meeting-host@example.test', password: 'correct horse battery staple' });
    assert.equal(editorLogin.status, 200);
    const editorSession = await ownerDb.session.findUniqueOrThrow({
      where: { token: editorLogin.body.token },
    });
    const revokedEditor = {
      browser: editorBrowser,
      principal: { userId: editorSession.userId, sessionId: editorSession.id },
    };
    const editorWorkspace = { body: { id: workspaceId } };
    const editorMeeting = await revokedEditor.browser
      .post(`/workspaces/${editorWorkspace.body.id}/meetings`)
      .set('Origin', origin)
      .send({ title: 'Revoked editor', requirePasscode: false });
    assert.equal(editorMeeting.status, 201, JSON.stringify(editorMeeting.body));
    const editorId = editorMeeting.body.id;
    assert.equal(
      (
        await revokedEditor.browser
          .post(`/meetings/${editorId}/media-session/start`)
          .set('Origin', origin)
          .send({})
      ).status,
      200,
    );
    const editorAccess = (await revokedEditor.browser.get(`/meetings/${editorId}/notes`)).body;
    const editorClient = await open(editorAccess);
    const editorObserver = await open((await host.get(`/meetings/${editorId}/notes`)).body);
    editorClient.document.getText('notes').insert(0, 'Authorized notes');
    await until(() => editorObserver.document.getText('notes').toString() === 'Authorized notes');
    // A manual checkpoint flushes accepted text before revoking the user session.
    assert.equal(
      (
        await revokedEditor.browser
          .post(`/meetings/${editorId}/notes/versions`)
          .set('Origin', origin)
          .send({ label: 'Before revocation' })
      ).status,
      201,
    );
    const editorCanvasAccess = (await revokedEditor.browser.get(`/meetings/${editorId}/whiteboard`))
      .body;
    const editorCanvas = await open(editorCanvasAccess),
      canvasObserver = await open((await host.get(`/meetings/${editorId}/whiteboard`)).body);
    const authorizedShape = randomUUID();
    editorCanvas.document.getMap('canvas').set(authorizedShape, makeShape());
    await until(() => canvasObserver.document.getMap('canvas').has(authorizedShape));
    const observerBefore = editorObserver.document.getText('notes').toString();
    let revokedClosed;
    const revokedDisconnect = new Promise((resolve) => {
      revokedClosed = resolve;
    });
    editorClient.provider.on('close', revokedClosed);
    let canvasClosed;
    const canvasDisconnect = new Promise((resolve) => {
      canvasClosed = resolve;
    });
    editorCanvas.provider.on('close', canvasClosed);
    await ownerDb.session.delete({ where: { id: revokedEditor.principal.sessionId } });
    editorClient.document.getText('notes').insert(0, 'UNAUTHORIZED PENDING UPDATE ');
    const unauthorizedShape = randomUUID();
    editorCanvas.document.getMap('canvas').set(unauthorizedShape, makeShape());
    await Promise.race([
      canvasDisconnect,
      delay(10000).then(() => {
        throw new Error('Revoked canvas remained connected');
      }),
    ]);
    assert.equal(canvasObserver.document.getMap('canvas').has(unauthorizedShape), false);
    const continuationShape = randomUUID();
    canvasObserver.document.getMap('canvas').set(continuationShape, makeShape());
    await until(async () => {
      const state = await ownerDb.collaborativeDocumentState.findUnique({
        where: { documentId: editorCanvasAccess.documentId },
      });
      if (!state) return false;
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, state.snapshot);
        assert.equal(
          doc.getMap('canvas').has(unauthorizedShape),
          false,
          'revoked canvas bytes never persist',
        );
        return doc.getMap('canvas').has(continuationShape);
      } finally {
        doc.destroy();
      }
    });
    assert.equal(
      (
        await supertest(api)
          .get(`/internal/collaboration/documents/${editorCanvasAccess.documentId}/access`)
          .set({
            Authorization: `Bearer ${editorCanvasAccess.grant}`,
            'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
          })
      ).status,
      404,
      'reusing an old canvas grant cannot restore access',
    );
    await Promise.race([
      revokedDisconnect,
      delay(10000).then(() => {
        throw new Error('Revoked editor remained connected');
      }),
    ]);
    const stateAfterRevocation = await ownerDb.collaborativeDocumentState.findUniqueOrThrow({
      where: { documentId: editorAccess.documentId },
    });
    const verified = new Y.Doc();
    Y.applyUpdate(verified, stateAfterRevocation.snapshot);
    assert.equal(
      verified.getText('notes').toString(),
      observerBefore,
      'revoked pending changes are never accepted or persisted',
    );
    verified.destroy();
    assert.equal(
      editorObserver.document.getText('notes').toString(),
      observerBefore,
      'other clients never see a revoked edit',
    );
    editorObserver.document
      .getText('notes')
      .insert(editorObserver.document.getText('notes').length, ' Authorized continuation');
    await until(async () => {
      const row = await ownerDb.collaborativeDocumentState.findUniqueOrThrow({
        where: { documentId: editorAccess.documentId },
      });
      const content = new Y.Doc();
      Y.applyUpdate(content, row.snapshot);
      const text = content.getText('notes').toString();
      content.destroy();
      return text === observerBefore + ' Authorized continuation';
    });
    for (const suffix of ['notes', 'notes/versions', 'decisions', 'whiteboard'])
      assert.equal(
        (await revokedEditor.browser.get(`/meetings/${editorId}/${suffix}`)).status,
        401,
      );
    const completionMeeting = await host
      .post(`/workspaces/${workspaceId}/meetings`)
      .set('Origin', origin)
      .send({ title: 'Completion checkpoint', requirePasscode: false });
    assert.equal(completionMeeting.status, 201, JSON.stringify(completionMeeting.body));
    const completionId = completionMeeting.body.id;
    assert.equal((await request(`/meetings/${completionId}/media-session/start`, {})).status, 200);
    const completionAccess = (await host.get(`/meetings/${completionId}/notes`)).body;
    const completionWriter = await open(completionAccess);
    const completionReader = await open(completionAccess);
    let reachedSave;
    const atSave = new Promise((resolve) => {
      reachedSave = resolve;
    });
    beforeSnapshot = (req, res) => reachedSave({ req, res });
    completionWriter.document.getText('notes').insert(0, 'Final accepted notes');
    await until(
      () => completionReader.document.getText('notes').toString() === 'Final accepted notes',
    );
    const backgroundSave = await barrier(atSave);
    // This edit is accepted and broadcast while an older snapshot is in flight.
    completionWriter.document.getText('notes').insert(20, ' during save');
    const acceptedText = 'Final accepted notes during save';
    await until(() => completionReader.document.getText('notes').toString() === acceptedText);
    let reachedFinalSave, reachedCompletion;
    const atFinalSave = new Promise((resolve) => {
      reachedFinalSave = resolve;
    });
    const atCompletion = new Promise((resolve) => {
      reachedCompletion = resolve;
    });
    beforeSnapshot = (req, res) => reachedFinalSave({ req, res });
    beforeCommit = (req, res) => reachedCompletion({ req, res });
    const completing = request(`/meetings/${completionId}/media-session/end`, {}).then((r) => r);
    // Keep the background store paused until the command has installed its fence.
    // Successful probes are closed; rejection while the meeting is still open proves
    // the daemon fence, without assuming a timing gap between its API preflight and save.
    await until(async () => {
      try {
        const probe = await open(completionAccess, true);
        probe.provider.destroy();
        return false;
      } catch (error) {
        if (error.message === 'auth denied') return true;
        throw error;
      }
    });
    app(backgroundSave.req, backgroundSave.res);
    const finalSave = await barrier(atFinalSave);
    completionWriter.document.getText('notes').insert(0, 'Rejected during flush: ');
    await until(() => !completionWriter.provider.isAuthenticated);
    assert.equal(completionReader.document.getText('notes').toString(), acceptedText);
    app(finalSave.req, finalSave.res);
    const transition = await barrier(atCompletion);
    // Completion still has not committed. A second edit and a fresh connection must
    // remain fenced even when the last client disconnects and requests document unload.
    completionReader.document.getText('notes').insert(0, 'Rejected before commit: ');
    await until(() => !completionReader.provider.isAuthenticated);
    await assert.rejects(open(completionAccess), /auth denied/);
    app(transition.req, transition.res);
    const completed = await completing;
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.notesCheckpoint, 'FLUSHED');
    const endedGrant = await fetch(
      `http://127.0.0.1:${api.address().port}/internal/collaboration/documents/${completionAccess.documentId}/access?write=1`,
      {
        headers: {
          Authorization: `Bearer ${completionAccess.grant}`,
          'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
        },
      },
    );
    assert.equal(
      endedGrant.status,
      404,
      'an already-issued editor grant cannot write after completion',
    );

    const completionHistory = (await host.get(`/meetings/${completionId}/notes/versions`)).body;
    const finalCheckpoint = completionHistory.versions.find(
      (version) => version.reason === 'MEETING_END',
    );
    assert.ok(finalCheckpoint);
    assert.equal(
      (await host.get(`/meetings/${completionId}/notes/versions/${finalCheckpoint.id}`)).body.text,
      acceptedText,
    );
    const completedAccess = (await host.get(`/meetings/${completionId}/notes`)).body;
    assert.equal(completedAccess.readOnly, true);
    let reloadedCompletion;
    await until(async () => {
      try {
        reloadedCompletion = await open(completedAccess);
        return true;
      } catch (error) {
        if (error.message === 'auth denied') return false;
        throw error;
      }
    });
    assert.equal(reloadedCompletion.document.getText('notes').toString(), acceptedText);
    const completionDecisions = await host.get(`/meetings/${completionId}/decisions`);
    assert.equal(completionDecisions.status, 200);
    assert.deepEqual(completionDecisions.body.capabilities, { create: false, manage: false });
    // No LiveKit client joined this isolated fixture, so no provider room exists. Complete
    // its cleanup through the restricted worker before the parent tests claim their own job.
    const completionCleanup = await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()');
    assert.equal(completionCleanup.rows[0].session_id, completed.body.sessionId);
    assert.equal(
      (
        await worker.query('SELECT vaartiva_finish_media_cleanup($1::uuid,$2::uuid) AS done', [
          completed.body.sessionId,
          completionCleanup.rows[0].lease_token,
        ])
      ).rows[0].done,
      true,
    );

    console.info(
      JSON.stringify({
        event: 'notes.recovery.test',
        clients: 2,
        versions: history.versions.length,
        snapshotBytes: checkpoint.body.sizeBytes,
        checkpointMs: Math.round(checkpointMs),
      }),
    );
  } finally {
    for (const client of clients) {
      client.provider.destroy();
      client.document.destroy();
    }
    let shutdownError;
    if (service && service.exitCode === null) {
      const exited = once(service, 'exit');
      const deadline = setTimeout(() => service.kill('SIGKILL'), 15000);
      service.kill('SIGTERM');
      try {
        const [code, signal] = await exited;
        if (code !== 0 || signal)
          shutdownError = new Error(`Collaboration shutdown failed (${signal ?? code})`);
      } finally {
        clearTimeout(deadline);
      }
    }
    await new Promise((resolve) => api.close(resolve));
    if (oldControl === undefined) delete process.env.COLLABORATION_CONTROL_URL;
    else process.env.COLLABORATION_CONTROL_URL = oldControl;
    if (shutdownError) throw shutdownError;
  }
}
