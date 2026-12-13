import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';
import { listKnowledgeLibrary } from '../../dist/modules/knowledge/knowledge-library.js';
import {
  getKnowledgeDocument,
  setKnowledgeGrant,
} from '../../dist/modules/knowledge/knowledge.service.js';

test(
  'VRT-095: library server filters, pagination, private isolation, exact detail and live revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    await assert.rejects(f.worker.query('SELECT vaartiva_memory_cleanup(NULL::integer)'));
    await assert.rejects(
      f.worker.query('SELECT vaartiva_reconcile_knowledge_deletions(NULL::integer)'),
    );
    const source = await seedKnowledge(f, { title: '<script>Private budget</script>' });
    await seedKnowledge(f, { ownerIndex: 1, title: 'Member private budget' });
    await seedKnowledge(f, { ownerIndex: 2, title: 'Other tenant budget' });
    const defaults = { query: '', category: 'ALL', offset: 0 };
    const list = (i, filters = {}) =>
      listKnowledgeLibrary(f.db, f.users[i], f.workspaceId, { ...defaults, ...filters });
    assert.equal((await list(0)).documents.length, 1);
    assert.equal((await list(1)).documents.length, 1);
    await assert.rejects(list(2), { status: 404 });
    assert.equal((await list(0, { query: 'BUDGET' })).documents[0].id, source.documentId);
    assert.equal((await list(0, { status: 'FAILED' })).documents.length, 0);
    const detail = await getKnowledgeDocument(
      f.db,
      f.users[0],
      f.workspaceId,
      source.documentId,
      0,
    );
    assert.deepEqual(detail.permissions, { canManage: true, canWrite: true });
    assert.equal(JSON.stringify(detail).includes('knowledge/verified'), false);
    await setKnowledgeGrant(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      f.users[1].memberId,
      'READ',
    );
    const shared = await list(1, { category: 'SHARED' });
    assert.equal(shared.documents[0].id, source.documentId);
    assert.deepEqual(shared.documents[0].permissions, { canWrite: false, canManage: false });
    await setKnowledgeGrant(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      f.users[1].memberId,
      null,
    );
    assert.equal((await list(1, { category: 'SHARED' })).documents.length, 0);
    await assert.rejects(
      getKnowledgeDocument(f.db, f.users[1], f.workspaceId, source.documentId, 0),
      { status: 404 },
    );
    for (let i = 0; i < 22; i++)
      await f.owner.query('INSERT INTO knowledge_documents(scope_id,title) VALUES($1,$2)', [
        source.scopeId,
        `Budget ${i}`,
      ]);
    const page = await list(0);
    assert.equal(page.documents.length, 20);
    assert.equal(page.nextOffset, 20);
    const next = await list(0, { offset: 20 });
    assert.equal(next.documents.length, 3);
    assert.equal(next.nextOffset, null);
    assert.equal(new Set([...page.documents, ...next.documents].map((d) => d.id)).size, 23);
    await assert.rejects(getKnowledgeDocument(f.db, f.users[0], f.workspaceId, randomUUID(), 0), {
      status: 404,
    });
  },
);

async function seedMeeting(f, includeBob = true) {
  const meetingId = randomUUID(),
    sessionId = randomUUID();
  const client = await f.owner.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at) VALUES($1,$2,$3,'Governed meeting','IN_PROGRESS',clock_timestamp())",
      [meetingId, f.workspaceId, f.users[0].memberId],
    );
    await client.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'HOST')",
      [f.workspaceId, meetingId, f.users[0].memberId],
    );
    if (includeBob)
      await client.query(
        "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'PARTICIPANT')",
        [f.workspaceId, meetingId, f.users[1].memberId],
      );
    await client.query(
      'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
      [sessionId, f.workspaceId, meetingId, `test-${sessionId}`],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { meetingId, sessionId };
}
async function seedGovernance(f) {
  await f.owner.query(
    "INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,transcript_indexing_allowed,personal_memory_allowed,organization_memory_allowed,transcript_max_age_seconds,memory_max_age_seconds) VALUES($1,'APPROVED-TEST','TEST ONLY','Synthetic fixture policy. No provider processing.',true,true,true,3600,3600)",
    [f.workspaceId],
  );
}

test(
  'VRT-096: separate immutable consent receipts, host request fencing and honest unavailable pipeline',
  { timeout: 120000 },
  async (t) => {
    const { transcriptIndexingStatus, setTranscriptIndexing, recordTranscriptConsent } =
      await import('../../dist/modules/knowledge/transcript-indexing.js');
    const f = await discoveryFixture(t),
      { meetingId, sessionId } = await seedMeeting(f);
    const get = (i = 0) => transcriptIndexingStatus(f.db, f.users[i], f.workspaceId, meetingId);
    assert.equal((await get()).state, 'DISABLED');
    await assert.rejects(
      setTranscriptIndexing(f.db, f.users[0], f.workspaceId, meetingId, sessionId, 0, true),
      { status: 409 },
    );
    await seedGovernance(f);
    await assert.rejects(
      setTranscriptIndexing(f.db, f.users[1], f.workspaceId, meetingId, sessionId, 0, true),
      { status: 404 },
    );
    const enabled = await setTranscriptIndexing(
      f.db,
      f.users[0],
      f.workspaceId,
      meetingId,
      sessionId,
      0,
      true,
    );
    assert.equal(enabled.state, 'BLOCKED');
    assert.equal(enabled.reason, 'TRANSCRIPT_SOURCE_UNAVAILABLE');
    const input = {
      sessionId,
      purpose: 'TRANSCRIPT_INDEXING',
      decision: 'GRANTED',
      policyVersion: 'APPROVED-TEST',
      requestId: randomUUID(),
    };
    const record = (i, body) =>
      recordTranscriptConsent(f.db, f.users[i], f.workspaceId, meetingId, body);
    const receipt = await record(1, input);
    assert.deepEqual(await record(1, input), receipt);
    await assert.rejects(record(1, { ...input, decision: 'WITHDRAWN' }), { status: 409 });
    assert.equal((await get(0)).myDecisions.length, 0);
    assert.equal((await get(1)).myDecisions.length, 1);
    await assert.rejects(record(2, { ...input, requestId: randomUUID() }), { status: 404 });
    await assert.rejects(
      setTranscriptIndexing(f.db, f.users[0], f.workspaceId, meetingId, sessionId, 1, false),
      { status: 409 },
    );
    const before = await get();
    await setTranscriptIndexing(
      f.db,
      f.users[0],
      f.workspaceId,
      meetingId,
      sessionId,
      before.revision,
      false,
    );
    await f.owner.query(
      'UPDATE knowledge_governance_policies SET transcript_indexing_allowed=false WHERE workspace_id=$1',
      [f.workspaceId],
    );
    await record(1, { ...input, decision: 'WITHDRAWN', requestId: randomUUID() });
    assert.equal((await get(1)).myDecisions[0].decision, 'WITHDRAWN');
    await assert.rejects(record(1, { ...input, requestId: randomUUID() }), { status: 409 });
    await f.as(1, async (tx) => {
      assert.equal(await tx.meetingProcessingConsent.count(), 2);
      await assert.rejects(tx.$executeRawUnsafe('DELETE FROM meeting_processing_consents'));
    });
  },
);

test(
  'VRT-097: exact source evidence, chunk composition, mixed authorization and revoked/deleted denial',
  { timeout: 120000 },
  async (t) => {
    const { resolveEvidence, evidenceReference } = await import(
      '../../dist/modules/knowledge/evidence.js'
    );
    const { seedKnowledgeVersion } = await import('./discovery-fixture.mjs');
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f, { text: 'पाठ 🙂 original evidence' });
    const reference = evidenceReference({
      type: 'DOCUMENT_VERSION',
      documentId: source.documentId,
      citation: {
        versionId: source.versionId,
        runId: source.runId,
        block: 0,
        start: 0,
        end: Array.from(source.text).length,
      },
    });
    const resolve = (i, ref = reference) => resolveEvidence(f.db, f.users[i], f.workspaceId, ref);
    assert.equal((await resolve(0)).text, source.text);
    assert.deepEqual(await resolve(1), { available: false });
    assert.deepEqual(await resolve(2), { available: false });
    const newer = await seedKnowledgeVersion(f, source, 'New current content');
    assert.equal((await resolve(0)).text, source.text);
    assert.deepEqual(
      await resolve(0, { ...reference, citation: { ...reference.citation, runId: newer.runId } }),
      { available: false },
    );
    assert.equal(
      (
        await resolve(0, {
          type: 'KNOWLEDGE_CHUNK',
          documentId: source.documentId,
          versionId: source.versionId,
          runId: source.runId,
          chunkIndex: 0,
        })
      ).text,
      source.text,
    );
    await setKnowledgeGrant(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      f.users[1].memberId,
      'READ',
    );
    assert.equal((await resolve(1)).available, true);
    await setKnowledgeGrant(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      f.users[1].memberId,
      null,
    );
    assert.deepEqual(await resolve(1), { available: false });
    await f.owner.query('UPDATE knowledge_documents SET deleted_at=clock_timestamp() WHERE id=$1', [
      source.documentId,
    ]);
    assert.deepEqual(await resolve(0), { available: false });
  },
);

test(
  'VRT-098: meeting filters narrow hybrid and artifact search without granting roster access',
  { timeout: 120000 },
  async (t) => {
    const { meetingSearchInput, searchMeetingKnowledge } = await import(
      '../../dist/modules/knowledge/meeting-search.js'
    );
    const f = await discoveryFixture(t),
      { meetingId } = await seedMeeting(f, false);
    await f.owner.query(
      "UPDATE meetings SET title='Budget meeting',description='budget policy' WHERE id=$1",
      [meetingId],
    );
    const scopeId = randomUUID();
    await f.owner.query(
      "INSERT INTO knowledge_scopes(id,workspace_id,owner_membership_id,visibility,meeting_id) VALUES($1,$2,$3,'MEETING',$4)",
      [scopeId, f.workspaceId, f.users[0].memberId, meetingId],
    );
    const source = await seedKnowledge(f, {
      scopeId,
      title: 'Budget evidence',
      text: 'budget plan',
    });
    await seedKnowledge(f, { title: 'Budget private unrelated', text: 'budget secret' });
    const input = meetingSearchInput({ query: 'budget', semantic: false });
    const run = (i, options = {}) =>
      searchMeetingKnowledge(f.db, f.users[i], f.workspaceId, { ...input, ...options });
    const result = await run(0);
    assert.ok(result.results.some((r) => r.resourceType === 'MEETING'));
    assert.ok(result.results.some((r) => r.id === source.documentId));
    assert.equal(result.results.length, 2);
    assert.equal((await run(1, { meetingIds: [meetingId] })).results.length, 0);
    assert.equal((await run(2, { meetingIds: [meetingId] })).results.length, 0);
    assert.equal((await run(0, { meetingIds: [randomUUID()] })).results.length, 0);
    assert.equal((await run(0, { dateTo: '2000-01-01T00:00:00.000Z' })).results.length, 0);
    assert.equal((await run(0, { resourceTypes: ['MEETING'] })).results.length, 1);
    const { resolveEvidence } = await import('../../dist/modules/knowledge/evidence.js');
    const meeting = result.results.find((r) => r.resourceType === 'MEETING');
    assert.equal(
      (await resolveEvidence(f.db, f.users[0], f.workspaceId, meeting.evidence)).available,
      true,
    );
    await f.owner.query(
      "UPDATE meetings SET title='Changed meeting',version=version+1 WHERE id=$1",
      [meetingId],
    );
    assert.deepEqual(await resolveEvidence(f.db, f.users[0], f.workspaceId, meeting.evidence), {
      available: false,
    });
  },
);

const memoryFields = (overrides = {}) => ({
  content: 'Prefer concise written updates.',
  category: 'PREFERENCE',
  purpose: 'PERSONAL_ASSISTANCE',
  policyVersion: 'APPROVED-TEST',
  expiresAt: new Date(Date.now() + 1800000).toISOString(),
  sources: [],
  ...overrides,
});
test(
  'VRT-099: explicit personal opt-in, organization approval, provenance, expiry and agent principal isolation',
  { timeout: 120000 },
  async (t) => {
    const { saveMemory, setMemoryPreference, listMemories, getMemory, retrieveMemoryContext } =
      await import('../../dist/modules/knowledge/agent-memory.js');
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f, { ownerIndex: 1 });
    const mid = randomUUID(),
      input = memoryFields();
    await assert.rejects(
      saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, mid, 0, input),
    );
    await seedGovernance(f);
    await assert.rejects(
      saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, mid, 0, input),
    );
    await setMemoryPreference(f.db, f.users[1], f.workspaceId, 'APPROVED-TEST', 0, true);
    const created = await saveMemory(
      f.db,
      f.users[1],
      f.workspaceId,
      source.scopeId,
      mid,
      0,
      input,
    );
    assert.equal(created.origin, 'USER_SUPPLIED');
    assert.equal(
      (await saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, mid, 0, input)).revision,
      1,
    );
    await assert.rejects(getMemory(f.db, f.users[0], f.workspaceId, mid), { status: 404 });
    await assert.rejects(getMemory(f.db, f.users[2], f.workspaceId, mid), { status: 404 });
    const context = {
      agentId: 'test-agent',
      effectiveUserId: f.users[1].userId,
      workspaceId: f.workspaceId,
      purpose: 'PERSONAL_ASSISTANCE',
      permittedScopeIds: [source.scopeId],
    };
    assert.equal((await retrieveMemoryContext(f.db, f.users[1], context)).memories.length, 1);
    await assert.rejects(retrieveMemoryContext(f.db, f.users[0], context), { status: 403 });
    await saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, mid, 1, {
      ...input,
      content: 'A corrected preference.',
    });
    await assert.rejects(
      saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, mid, 1, input),
      { status: 409 },
    );
    const org = await seedKnowledge(f, { visibility: 'ORGANIZATION' }),
      orgInput = memoryFields({
        content: 'Approved team convention.',
        category: 'APPROVED_CONTEXT',
        purpose: 'ORGANIZATION_ASSISTANCE',
      });
    const orgId = randomUUID();
    await assert.rejects(
      saveMemory(f.db, f.users[1], f.workspaceId, org.scopeId, orgId, 0, orgInput),
      { status: 404 },
    );
    await saveMemory(f.db, f.users[0], f.workspaceId, org.scopeId, orgId, 0, orgInput);
    assert.equal(
      (await getMemory(f.db, f.users[1], f.workspaceId, orgId)).content,
      orgInput.content,
    );
    await assert.rejects(
      saveMemory(
        f.db,
        f.users[1],
        f.workspaceId,
        source.scopeId,
        randomUUID(),
        0,
        memoryFields({
          sources: [
            {
              documentId: org.documentId,
              citation: { versionId: org.versionId, runId: org.runId, block: 0, start: 0, end: 5 },
            },
          ],
        }),
      ),
      { status: 404 },
    );
    await setMemoryPreference(f.db, f.users[1], f.workspaceId, 'APPROVED-TEST', 1, false);
    assert.equal(
      (await listMemories(f.db, f.users[1], f.workspaceId, source.scopeId, 0)).memories.length,
      0,
    );
    assert.equal((await retrieveMemoryContext(f.db, f.users[1], context)).memories.length, 0);
    await assert.rejects(
      saveMemory(f.db, f.users[1], f.workspaceId, source.scopeId, randomUUID(), 0, input),
    );
    await f.owner.query(
      "UPDATE agent_memories SET expires_at=created_at+interval '1 microsecond' WHERE id=$1",
      [orgId],
    );
    await assert.rejects(getMemory(f.db, f.users[0], f.workspaceId, orgId), { status: 404 });
  },
);

test(
  'VRT-099/100: exact memory dependencies, immediate deletion exclusion, durable status and concurrent idempotent cleanup',
  { timeout: 120000 },
  async (t) => {
    const { saveMemory, setMemoryPreference, getMemory } = await import(
      '../../dist/modules/knowledge/agent-memory.js'
    );
    const { deleteKnowledge } = await import('../../dist/modules/knowledge/knowledge.service.js');
    const { deletionStatus, deleteMemory } = await import(
      '../../dist/modules/knowledge/knowledge-deletion.js'
    );
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f);
    await seedGovernance(f);
    await setMemoryPreference(f.db, f.users[0], f.workspaceId, 'APPROVED-TEST', 0, true);
    const mid = randomUUID();
    await saveMemory(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      mid,
      0,
      memoryFields({
        sources: [
          {
            documentId: source.documentId,
            citation: {
              versionId: source.versionId,
              runId: source.runId,
              block: 0,
              start: 0,
              end: 5,
            },
          },
        ],
      }),
    );
    await assert.rejects(deleteKnowledge(f.db, f.users[1], f.workspaceId, source.documentId), {
      status: 404,
    });
    const op = await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
    assert.equal(
      (await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId)).operationId,
      op.operationId,
    );
    await assert.rejects(getMemory(f.db, f.users[0], f.workspaceId, mid), { status: 404 });
    await assert.rejects(deletionStatus(f.db, f.users[1], f.workspaceId, op.operationId), {
      status: 404,
    });
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'PENDING',
    );
    const cleanup = await Promise.all([
      f.worker.query('SELECT vaartiva_memory_cleanup(20) AS n'),
      f.worker.query('SELECT vaartiva_memory_cleanup(20) AS n'),
    ]);
    assert.equal(
      cleanup.reduce((sum, r) => sum + r.rows[0].n, 0),
      1,
    );
    assert.equal(
      (await f.owner.query('SELECT content FROM agent_memories WHERE id=$1', [mid])).rows[0]
        .content,
      null,
    );
    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int AS n FROM knowledge_chunks WHERE run_id=$1', [
          source.runId,
        ])
      ).rows[0].n,
      0,
    );
    const memoryOp = await deleteMemory(f.db, f.users[0], f.workspaceId, mid);
    await f.worker.query('SELECT vaartiva_reconcile_knowledge_deletions(20)');
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, memoryOp.operationId)).status,
      'COMPLETED',
    );
  },
);

test(
  'VRT-100: memory hold removes access, preserves bytes and resumes after release',
  { timeout: 120000 },
  async (t) => {
    const { saveMemory, setMemoryPreference, getMemory } = await import(
      '../../dist/modules/knowledge/agent-memory.js'
    );
    const { deleteMemory, deletionStatus } = await import(
      '../../dist/modules/knowledge/knowledge-deletion.js'
    );
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f);
    await seedGovernance(f);
    await setMemoryPreference(f.db, f.users[0], f.workspaceId, 'APPROVED-TEST', 0, true);
    const mid = randomUUID();
    await saveMemory(f.db, f.users[0], f.workspaceId, source.scopeId, mid, 0, memoryFields());
    await f.owner.query(
      "INSERT INTO retention_holds(category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES('AGENT_MEMORY',$1,'TEST_HOLD','synthetic-test',clock_timestamp()+interval '1 day','APPROVED-TEST')",
      [mid],
    );
    const op = await deleteMemory(f.db, f.users[0], f.workspaceId, mid);
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'RETENTION_RESTRICTED',
    );
    await assert.rejects(getMemory(f.db, f.users[0], f.workspaceId, mid), { status: 404 });
    assert.equal((await f.worker.query('SELECT vaartiva_memory_cleanup(20) AS n')).rows[0].n, 0);
    await f.owner.query(
      "UPDATE retention_holds SET released_at=clock_timestamp() WHERE resource_id=$1 AND category='AGENT_MEMORY'",
      [mid],
    );
    await f.worker.query('SELECT vaartiva_memory_cleanup(20)');
    await f.worker.query('SELECT vaartiva_reconcile_knowledge_deletions(20)');
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'COMPLETED',
    );
    await assert.rejects(
      saveMemory(f.db, f.users[0], f.workspaceId, source.scopeId, mid, 0, memoryFields()),
      { status: 404 },
    );
  },
);

async function waitForFinalizerLock(f) {
  for (let i = 0; i < 100; i++) {
    const row = await f.owner.query(
      "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%vaartiva_save_memory%') AS blocked",
    );
    if (row.rows[0].blocked) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('The memory finalizer did not reach its policy/source lock.');
}
test(
  'concurrency B/C/D: deleted embedding source, revoked evidence and changed memory policy fence stale results',
  { timeout: 120000 },
  async (t) => {
    const { saveMemory, setMemoryPreference } = await import(
      '../../dist/modules/knowledge/agent-memory.js'
    );
    const { deleteKnowledge } = await import('../../dist/modules/knowledge/knowledge.service.js');
    const { resolveEvidence } = await import('../../dist/modules/knowledge/evidence.js');
    const { seedEmbeddingConfiguration } = await import('./discovery-fixture.mjs');
    const { setDocumentProcessingApproval } = await import(
      '../../dist/modules/knowledge/embedding.service.js'
    );
    const { processOneEmbedding } = await import(
      '../../dist/modules/knowledge/embedding-processor.js'
    );
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f);
    await seedGovernance(f);
    await setMemoryPreference(f.db, f.users[0], f.workspaceId, 'APPROVED-TEST', 0, true);
    const policyLock = await f.owner.connect();
    await policyLock.query('BEGIN');
    await policyLock.query(
      'UPDATE knowledge_governance_policies SET personal_memory_allowed=false WHERE workspace_id=$1',
      [f.workspaceId],
    );
    const mid = randomUUID();
    const pending = saveMemory(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      mid,
      0,
      memoryFields(),
    );
    const outcome = assert.rejects(pending, { status: 409 });
    try {
      await waitForFinalizerLock(f);
      await policyLock.query('COMMIT');
      await outcome;
    } finally {
      await policyLock.query('ROLLBACK');
      policyLock.release();
    }
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM agent_memories WHERE id=$1', [mid]))
        .rows[0].n,
      0,
    );
    await setKnowledgeGrant(
      f.db,
      f.users[0],
      f.workspaceId,
      source.scopeId,
      f.users[1].memberId,
      'READ',
    );
    let revoked = false;
    const gated = {
      $transaction: (execute) =>
        f.db.$transaction((tx) =>
          execute(
            new Proxy(tx, {
              get(target, key) {
                if (key === 'knowledgeIngestionRun')
                  return new Proxy(target.knowledgeIngestionRun, {
                    get(model, operation) {
                      if (operation === 'findFirst')
                        return async (args) => {
                          if (!revoked) {
                            revoked = true;
                            await setKnowledgeGrant(
                              f.db,
                              f.users[0],
                              f.workspaceId,
                              source.scopeId,
                              f.users[1].memberId,
                              null,
                            );
                          }
                          return model.findFirst(args);
                        };
                      return Reflect.get(model, operation);
                    },
                  });
                return Reflect.get(target, key);
              },
            }),
          ),
        ),
    };
    const reference = {
      type: 'DOCUMENT_VERSION',
      documentId: source.documentId,
      citation: { versionId: source.versionId, runId: source.runId, block: 0, start: 0, end: 5 },
    };
    assert.deepEqual(await resolveEvidence(gated, f.users[1], f.workspaceId, reference), {
      available: false,
    });
    assert.equal(revoked, true);
    await seedEmbeddingConfiguration(f);
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      source.documentId,
      source.versionId,
      'APPROVED-TEST',
      true,
    );
    await processOneEmbedding(f.worker, async () => {
      await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
      return { vectors: [[1, ...Array(1535).fill(0)]], inputTokens: 2 };
    });
    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings WHERE run_id=$1', [
          source.runId,
        ])
      ).rows[0].n,
      0,
    );
    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int AS n FROM knowledge_chunks WHERE run_id=$1', [
          source.runId,
        ])
      ).rows[0].n,
      0,
    );
  },
);

test(
  'VRT-100: bounded storage failure, authorized retry, verified missing objects and honest completion',
  { timeout: 120000 },
  async (t) => {
    const { processOneKnowledgeCleanup } = await import(
      '../../dist/modules/knowledge/knowledge-processor.js'
    );
    const { deleteKnowledge } = await import('../../dist/modules/knowledge/knowledge.service.js');
    const { deletionStatus, retryDeletion } = await import(
      '../../dist/modules/knowledge/knowledge-deletion.js'
    );
    const { createObjectStorageClient } = await import(
      '../../dist/integrations/object-storage/client.js'
    );
    const { parseEnvironment } = await import('../../dist/config/env.js');
    const { CreateBucketCommand, DeleteBucketCommand } = await import('@aws-sdk/client-s3');
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f, { createdMinutesAgo: 20 });
    const op = await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
    const unavailable = {
      bucket: 'unavailable',
      client: {
        send: async () => {
          throw Error('Synthetic storage outage');
        },
      },
    };
    for (let i = 0; i < 8; i++) {
      await f.owner.query(
        'UPDATE knowledge_document_versions SET cleanup_after=clock_timestamp() WHERE id=$1',
        [source.versionId],
      );
      assert.equal(await processOneKnowledgeCleanup(f.worker, unavailable), 'processed');
    }
    assert.equal(await processOneKnowledgeCleanup(f.worker, unavailable), 'idle');
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'FAILED',
    );
    await assert.rejects(retryDeletion(f.db, f.users[1], f.workspaceId, op.operationId), {
      status: 404,
    });
    await retryDeletion(f.db, f.users[0], f.workspaceId, op.operationId);
    const client = createObjectStorageClient(parseEnvironment().objectStorage),
      bucket = `governed-${randomUUID()}`;
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    t.after(async () => {
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
      client.destroy();
    });
    assert.equal(await processOneKnowledgeCleanup(f.worker, { client, bucket }), 'processed');
    await f.worker.query('SELECT vaartiva_reconcile_knowledge_deletions(20)');
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'COMPLETED',
    );
    assert.equal(
      (
        await f.owner.query(
          'SELECT cleaned_at IS NOT NULL AS done FROM knowledge_document_versions WHERE id=$1',
          [source.versionId],
        )
      ).rows[0].done,
      true,
    );
  },
);

test(
  'VRT-097/098: agenda, decisions, tasks and actual Yjs notes checkpoints resolve exact evidence under current meeting access',
  { timeout: 120000 },
  async (t) => {
    const { createAgendaItem } = await import('../../dist/modules/meeting/agenda.service.js');
    const { createDecision } = await import('../../dist/modules/meeting/decision.service.js');
    const { createTask } = await import('../../dist/modules/task/task.service.js');
    const { checkpointState } = await import('../../dist/modules/meeting/notes-history.service.js');
    const { searchMeetingKnowledge, meetingSearchInput } = await import(
      '../../dist/modules/knowledge/meeting-search.js'
    );
    const { resolveEvidence } = await import('../../dist/modules/knowledge/evidence.js');
    const { assertRestrictedRuntime } = await import('../../dist/database/client.js');
    const Y = await import('yjs');
    const f = await discoveryFixture(t),
      { meetingId } = await seedMeeting(f, true);
    await assertRestrictedRuntime(f.db);
    const scope = { meetingId };
    await createAgendaItem(f.db, f.users[0], scope, {
      title: 'Budget agenda',
      description: 'Review budget costs',
      estimatedMinutes: 5,
    });
    await createDecision(
      f.db,
      f.users[0],
      scope,
      {
        title: 'Budget decision',
        description: 'Budget approved',
        rationale: 'Bounded costs',
        ownerMembershipId: null,
        agendaItemId: null,
      },
      randomUUID(),
    );
    await createTask(
      f.db,
      f.users[0],
      { workspaceId: f.workspaceId, meetingId },
      {
        title: 'Budget task',
        description: 'Review budget',
        priority: 'MEDIUM',
        dueAt: null,
        assigneeMembershipId: null,
        decisionId: null,
        agendaItemId: null,
      },
      randomUUID(),
    );
    const ydoc = new Y.Doc();
    ydoc.getText('notes').insert(0, 'Budget notes 🙂 exact revision');
    const snapshot = Y.encodeStateAsUpdate(ydoc);
    ydoc.destroy();
    await f.as(0, async (tx) => {
      const doc = await tx.collaborativeDocument.create({
        data: { workspaceId: f.workspaceId, meetingId, documentType: 'MEETING_NOTES' },
      });
      await tx.collaborativeDocumentState.create({
        data: { documentId: doc.id, snapshot, revision: 1n },
      });
      await checkpointState(tx, doc.id, 1, 'MANUAL', f.users[0].userId, null);
    });
    const result = await searchMeetingKnowledge(
      f.db,
      f.users[1],
      f.workspaceId,
      meetingSearchInput({ query: 'budget', semantic: false }),
    );
    for (const type of ['AGENDA', 'DECISION', 'TASK', 'NOTE_REVISION']) {
      const row = result.results.find((r) => r.resourceType === type);
      assert.ok(row, `Missing ${type}`);
      assert.equal(
        (await resolveEvidence(f.db, f.users[1], f.workspaceId, row.evidence)).available,
        true,
      );
      assert.deepEqual(await resolveEvidence(f.db, f.users[2], f.workspaceId, row.evidence), {
        available: false,
      });
    }
    await f.owner.query(
      'DELETE FROM meeting_participants WHERE meeting_id=$1 AND workspace_member_id=$2',
      [meetingId, f.users[1].memberId],
    );
    assert.equal(
      (
        await searchMeetingKnowledge(
          f.db,
          f.users[1],
          f.workspaceId,
          meetingSearchInput({ query: 'budget', semantic: false }),
        )
      ).results.length,
      0,
    );
  },
);
