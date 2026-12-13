import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';
import {
  createPublication,
  getPublication,
  transitionPublication,
} from '../../dist/modules/knowledge/knowledge-publication.js';
import { searchKnowledge, searchInput } from '../../dist/modules/knowledge/knowledge-search.js';
import { listKnowledgeLibrary } from '../../dist/modules/knowledge/knowledge-library.js';
import {
  getKnowledgeDocument,
  resolveKnowledgeCitation,
} from '../../dist/modules/knowledge/knowledge.service.js';

const sha = (text) => createHash('sha256').update(text).digest('hex');
test(
  'VRT-094: immutable approved sanitized derivative, hidden processing, citation isolation and final withdrawal',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f, {
        title: 'SENSITIVE-ORIGINAL-TITLE',
        text: 'Shared VRT-094 SECRET-UNIQUE-MARKER budget',
      });
    const destination = await seedKnowledge(f, {
      visibility: 'ORGANIZATION',
      title: 'Destination seed',
    });
    const start = source.text.indexOf('SECRET'),
      end = start + 'SECRET-UNIQUE-MARKER'.length;
    const input = {
      versionId: source.versionId,
      runId: source.runId,
      destinationScopeId: destination.scopeId,
      title: 'Approved budget',
      requestId: randomUUID(),
      redactions: [{ block: 0, start, end }],
    };
    await assert.rejects(
      createPublication(f.db, f.users[1], f.workspaceId, source.documentId, input),
    );
    const draft = await createPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      source.documentId,
      input,
    );
    assert.equal(draft.status, 'DRAFT');
    assert.ok(!draft.text.includes('SECRET-UNIQUE-MARKER'));
    assert.equal(
      (await createPublication(f.db, f.users[0], f.workspaceId, source.documentId, input)).id,
      draft.id,
    );
    await assert.rejects(getPublication(f.db, f.users[1], f.workspaceId, draft.id));
    await assert.rejects(
      transitionPublication(f.db, f.users[0], f.workspaceId, draft.id, '0'.repeat(64), 'APPROVED'),
    );
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'IN_REVIEW',
    );
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'APPROVED',
    );
    const job = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job;
    assert.equal(job.text, draft.text);
    assert.ok(!JSON.stringify(job).includes('SECRET-UNIQUE-MARKER'));
    assert.equal(
      (
        await f.as(1, (tx) => tx.knowledgeDocument.findMany({ where: { id: job.documentId } }))
      ).some((d) => d.title === 'Approved budget'),
      false,
    );
    const config = {
      algorithm: 'vaartiva-text-v1',
      maxChars: 3072,
      targetChars: 2048,
      overlapChars: 256,
    };
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_complete_publication_snapshot($1,$2,$3::jsonb,$4) AS done',
          [job.id, job.leaseToken, JSON.stringify(config), job.configHash],
        )
      ).rows[0].done,
      true,
    );
    const ingestion = (await f.worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()'))
      .rows[0];
    const blocks = [{ index: 0, text: job.text, page: null, section: null }],
      chunks = [
        {
          index: 0,
          text: job.text,
          contentHash: sha(job.text),
          spans: [{ block: 0, start: 0, end: Array.from(job.text).length }],
        },
      ];
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_publish_knowledge($1,$2,$3::jsonb,$4::jsonb,$5) AS done',
          [
            ingestion.id,
            ingestion.lease_token,
            JSON.stringify(blocks),
            JSON.stringify(chunks),
            sha(job.text),
          ],
        )
      ).rows[0].done,
      true,
    );
    const published = await getPublication(f.db, f.users[0], f.workspaceId, draft.id);
    assert.equal(published.status, 'PUBLISHED');
    const library = await listKnowledgeLibrary(f.db, f.users[1], f.workspaceId, {
      query: '',
      category: 'PUBLISHED',
      offset: 0,
    });
    assert.equal(library.documents.length, 1);
    assert.equal(library.documents[0].presentation, 'PUBLISHED_DERIVATIVE');
    assert.equal(library.documents[0].permissions.canWrite, false);
    assert.equal(
      (
        await getKnowledgeDocument(
          f.db,
          f.users[1],
          f.workspaceId,
          published.derivativeDocumentId,
          0,
        )
      ).permissions.canWrite,
      false,
    );
    assert.equal(JSON.stringify(library).includes('SENSITIVE-ORIGINAL-TITLE'), false);

    await assert.rejects(
      f.as(0, (tx) =>
        tx.knowledgeDocument.update({
          where: { id: published.derivativeDocumentId },
          data: { title: 'Changed after approval' },
        }),
      ),
    );
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_retry_knowledge(${published.derivativeVersionId}::uuid,'{}'::jsonb,${'0'.repeat(64)})`,
      ),
    );
    const results = await searchKnowledge(
      f.db,
      f.users[1],
      f.workspaceId,
      searchInput({ query: 'VRT-094', semantic: false }),
    );
    assert.equal(results.results.length, 1);
    assert.equal(results.results[0].documentId, published.derivativeDocumentId);
    const serialized = JSON.stringify(results);
    for (const marker of [
      'SECRET-UNIQUE-MARKER',
      'SENSITIVE-ORIGINAL-TITLE',
      source.documentId,
      source.versionId,
      source.runId,
    ])
      assert.ok(!serialized.includes(marker));
    const hit = results.results[0];
    const resolved = await resolveKnowledgeCitation(
      f.db,
      f.users[1],
      f.workspaceId,
      hit.documentId,
      hit.citation,
    );
    assert.equal(resolved.text, draft.text);
    await assert.rejects(
      resolveKnowledgeCitation(f.db, f.users[1], f.workspaceId, source.documentId, {
        versionId: source.versionId,
        runId: source.runId,
        block: 0,
        start: 0,
        end: 10,
      }),
    );
    for (let i = 0; i < 30; i++) {
      const n = (await f.worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n;
      if (!n) break;
    }
    const inbox = await f.as(1, (tx) =>
      tx.userNotification.findMany({ include: { activity: true } }),
    );
    assert.ok(inbox.some((n) => n.activity.eventType === 'knowledge.published'));
    assert.ok(!JSON.stringify(inbox).includes('SECRET'));
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'WITHDRAWN',
    );
    assert.equal(
      (
        await searchKnowledge(
          f.db,
          f.users[1],
          f.workspaceId,
          searchInput({ query: 'VRT-094', semantic: false }),
        )
      ).results.length,
      0,
    );
    await assert.rejects(
      resolveKnowledgeCitation(f.db, f.users[1], f.workspaceId, hit.documentId, hit.citation),
    );
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_complete_publication_snapshot($1,$2,$3::jsonb,$4) AS done',
          [job.id, job.leaseToken, JSON.stringify(config), job.configHash],
        )
      ).rows[0].done,
      false,
    );
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_publish_knowledge($1,$2,$3::jsonb,$4::jsonb,$5) AS done',
          [
            ingestion.id,
            ingestion.lease_token,
            JSON.stringify(blocks),
            JSON.stringify(chunks),
            sha(job.text),
          ],
        )
      ).rows[0].done,
      false,
    );
    assert.equal(
      await f.as(1, (tx) => tx.knowledgeChunk.count({ where: { runId: ingestion.id } })),
      0,
    );
  },
);

test(
  'VRT-094: source/permission changes, failure recovery and held withdrawal remain fail closed',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      source = await seedKnowledge(f),
      destination = await seedKnowledge(f, { visibility: 'ORGANIZATION' });
    const make = () =>
      createPublication(f.db, f.users[0], f.workspaceId, source.documentId, {
        versionId: source.versionId,
        runId: source.runId,
        destinationScopeId: destination.scopeId,
        title: 'Sanitized',
        requestId: randomUUID(),
        redactions: [],
      });
    const draft = await make();
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'IN_REVIEW',
    );
    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    // Revoking the reviewer/creator's destination role invalidates approval authority.
    await f.owner.query("UPDATE workspace_members SET role='MEMBER' WHERE id=$1", [
      f.users[0].memberId,
    ]);
    await assert.rejects(
      transitionPublication(
        f.db,
        f.users[0],
        f.workspaceId,
        draft.id,
        draft.fingerprint,
        'APPROVED',
      ),
    );
    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[0].memberId,
    ]);
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'APPROVED',
    );
    const claimed = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0]
      .job;
    const held = crypto.randomUUID();
    await f.owner.query(
      "INSERT INTO retention_holds(id,category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES($1,'KNOWLEDGE_DOCUMENT',$2,'LEGAL_REVIEW','test-reviewer',clock_timestamp()+interval '1 day','TEST-1')",
      [
        held,
        (
          await f.owner.query(
            'SELECT derivative_document_id FROM knowledge_publications WHERE id=$1',
            [draft.id],
          )
        ).rows[0].derivative_document_id,
      ],
    );
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'WITHDRAWN',
    );
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_complete_publication_snapshot($1,$2,$3::jsonb,$4) AS done',
          [draft.id, claimed.leaseToken, JSON.stringify(claimed.config), claimed.configHash],
        )
      ).rows[0].done,
      false,
    );
    const doc = (
      await f.owner.query('SELECT derivative_document_id FROM knowledge_publications WHERE id=$1', [
        draft.id,
      ])
    ).rows[0].derivative_document_id;
    assert.equal(await f.as(1, (tx) => tx.knowledgeDocument.count({ where: { id: doc } })), 0);
    assert.equal(
      (await f.owner.query('SELECT deleted_at FROM knowledge_documents WHERE id=$1', [doc])).rows[0]
        .deleted_at,
      null,
    );
    await f.owner.query('UPDATE retention_holds SET released_at=clock_timestamp() WHERE id=$1', [
      held,
    ]);
    assert.ok(
      (await f.owner.query('SELECT deleted_at FROM knowledge_documents WHERE id=$1', [doc])).rows[0]
        .deleted_at,
    );
    const another = await make();
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      another.id,
      another.fingerprint,
      'IN_REVIEW',
    );
    await f.owner.query('UPDATE knowledge_documents SET active_version_id=NULL WHERE id=$1', [
      source.documentId,
    ]);
    await assert.rejects(
      transitionPublication(
        f.db,
        f.users[0],
        f.workspaceId,
        another.id,
        another.fingerprint,
        'APPROVED',
      ),
    );
    await f.owner.query('UPDATE knowledge_documents SET active_version_id=$2 WHERE id=$1', [
      source.documentId,
      source.versionId,
    ]);
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      another.id,
      another.fingerprint,
      'APPROVED',
    );
    const second = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job;
    assert.equal(
      (
        await f.worker.query(
          'SELECT vaartiva_complete_publication_snapshot($1,$2,$3::jsonb,$4) AS done',
          [
            another.id,
            second.leaseToken,
            JSON.stringify({ ...second.config, maxChars: 4096 }),
            second.configHash,
          ],
        )
      ).rows[0].done,
      false,
    );
    await f.owner.query(
      "UPDATE knowledge_publications SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [another.id],
    );
    const reclaimed = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0]
      .job;
    assert.equal(reclaimed.versionId, second.versionId);
    assert.notEqual(reclaimed.leaseToken, second.leaseToken);
    await f.owner.query('UPDATE knowledge_documents SET deleted_at=clock_timestamp() WHERE id=$1', [
      source.documentId,
    ]);
    assert.equal(
      (await f.owner.query('SELECT status FROM knowledge_publications WHERE id=$1', [another.id]))
        .rows[0].status,
      'WITHDRAWN',
    );
    assert.equal(
      (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job,
      null,
    );
  },
);

test(
  'VRT-094: historical source selection remains exact and current-head changes invalidate review',
  { timeout: 120000 },
  async (t) => {
    const { seedKnowledgeVersion } = await import('./discovery-fixture.mjs');
    const f = await discoveryFixture(t),
      old = await seedKnowledge(f, { text: 'OLD-SAFE-VERSION' }),
      destination = await seedKnowledge(f, { visibility: 'ORGANIZATION' });
    const current = await seedKnowledgeVersion(f, old, 'NEW-PRIVATE-CONTENT');
    const draft = await createPublication(f.db, f.users[0], f.workspaceId, old.documentId, {
      versionId: old.versionId,
      runId: old.runId,
      destinationScopeId: destination.scopeId,
      title: 'Historical publication',
      requestId: randomUUID(),
      redactions: [],
    });
    assert.equal(draft.text, old.text);
    assert.ok(!draft.text.includes('NEW-PRIVATE-CONTENT'));
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'IN_REVIEW',
    );
    await transitionPublication(
      f.db,
      f.users[0],
      f.workspaceId,
      draft.id,
      draft.fingerprint,
      'APPROVED',
    );
    const job = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job;
    assert.equal(job.text, old.text);
    const row = (
      await f.owner.query(
        'SELECT source_head_version_id,source_version_id FROM knowledge_publications WHERE id=$1',
        [draft.id],
      )
    ).rows[0];
    assert.equal(row.source_head_version_id, current.versionId);
    assert.equal(row.source_version_id, old.versionId);
  },
);
