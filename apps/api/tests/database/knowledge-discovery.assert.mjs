import assert from 'node:assert/strict';
import { assertAccessContract } from './access-contract.assert.mjs';
import { randomUUID } from 'node:crypto';
import { processOneEmbedding } from '../../dist/modules/knowledge/embedding-processor.js';
import { processOnePublication } from '../../dist/modules/knowledge/publication-processor.js';
import { searchKnowledge, searchInput } from '../../dist/modules/knowledge/knowledge-search.js';
import { seedEmbeddingConfiguration } from './discovery-fixture.mjs';

export async function assertKnowledgeDiscovery({
  t,
  owner,
  worker,
  storage,
  appDb,
  request,
  alice,
  bob,
  workspace,
  principals,
  processOne,
  path,
  sha,
}) {
  await t.test(
    'VRT-085/091–094: actual scanned upload → usage → authorized discovery → approved sanitized artifact → withdrawal',
    async () => {
      const scope = (await request(alice, 'post', `${path}/scopes`, { visibility: 'PRIVATE' })).body
        .id;
      const destination = (
        await request(alice, 'post', `${path}/scopes`, { visibility: 'ORGANIZATION' })
      ).body.id;
      const documentResponse = await request(alice, 'post', `${path}/scopes/${scope}/documents`, {
        title: 'PRIVATE-ORIGIN-TITLE',
      });
      assert.equal(documentResponse.status, 201);
      const document = documentResponse.body.id,
        marker = 'SECRET-DISCOVERY-MARKER',
        text = `VRT-094 budget: ${marker}. We limit spending on AI services.`,
        bytes = Buffer.from(text);
      async function upload(content) {
        const payload = Buffer.from(content);
        const intent = await request(
          alice,
          'post',
          `${path}/documents/${document}/versions/uploads`,
          {
            displayName: 'private.txt',
            contentType: 'text/plain',
            sizeBytes: payload.length,
            sha256: sha(payload),
            requestId: randomUUID(),
          },
        );
        assert.equal(intent.status, 201, JSON.stringify(intent.body));
        const put = await fetch(intent.body.upload.url, {
          method: 'PUT',
          headers: intent.body.upload.headers,
          body: payload,
        });
        assert.ok(put.ok);
        const complete = await request(
          alice,
          'post',
          `${path}/documents/${document}/versions/${intent.body.version.id}/complete`,
          {},
        );
        assert.equal(complete.status, 202);
        await processOne();
        return intent.body.version.id;
      }
      const version = await upload(bytes);
      const content = await request(
        alice,
        'get',
        `${path}/documents/${document}/versions/${version}/content`,
      );
      assert.equal(content.status, 200);
      const run = content.body.runId;
      await seedEmbeddingConfiguration({ owner, workspaceId: workspace });
      const approval = await request(
        alice,
        'put',
        `${path}/documents/${document}/versions/${version}/external-processing`,
        { approve: true, policyVersion: 'APPROVED-TEST' },
      );
      assert.equal(approval.status, 200, JSON.stringify(approval.body));
      const inputs = [];
      const fake = async (input) => {
        inputs.push(...input.texts);
        return { vectors: input.texts.map(() => [1, ...Array(1535).fill(0)]), inputTokens: 4 };
      };
      await processOneEmbedding(worker, fake);
      const embeddingStatus = await request(
        alice,
        'get',
        `${path}/documents/${document}/versions/${version}/external-processing`,
      );
      assert.equal(embeddingStatus.status, 200, JSON.stringify(embeddingStatus.body));
      assert.equal(embeddingStatus.body.jobs[0].status, 'READY');
      assertAccessContract(
        '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/external-processing',
        'get',
        embeddingStatus,
      );
      const costs = await request(alice, 'get', `${path}/embedding-usage`);
      assert.equal(costs.status, 200, JSON.stringify(costs.body));
      assert.ok(costs.body.budget);
      assert.ok(costs.body.visibleJobs.length);
      assertAccessContract('/workspaces/{workspaceId}/knowledge/embedding-usage', 'get', costs);
      assert.ok(inputs.some((x) => x.includes(marker)));
      for (const query of ['VRT-094', 'budget']) {
        const a = await request(alice, 'post', `${path}/search`, { query, semantic: false });
        assert.equal(a.status, 200, JSON.stringify(a.body));
        assertAccessContract('/workspaces/{workspaceId}/knowledge/search', 'post', a);
        assert.ok(a.body.results.some((r) => r.documentId === document));
        const b = await request(bob, 'post', `${path}/search`, { query, semantic: false });
        assert.equal(b.status, 200);
        assert.ok(!b.body.results.some((r) => r.documentId === document));
      }
      const consent = await request(alice, 'put', `${path}/query-processing`, {
        approve: true,
        policyVersion: 'APPROVED-TEST',
      });
      assert.equal(consent.status, 200);
      const saved = process.env.EMBEDDING_ENABLED;
      process.env.EMBEDDING_ENABLED = 'true';
      try {
        const semantic = await searchKnowledge(
          appDb,
          principals[0],
          workspace,
          searchInput({ query: 'How do we control inference costs?' }),
          fake,
        );
        assert.equal(semantic.semantic.available, true);
        assert.ok(semantic.results.some((r) => r.documentId === document));
      } finally {
        if (saved === undefined) delete process.env.EMBEDDING_ENABLED;
        else process.env.EMBEDDING_ENABLED = saved;
      }
      const block = content.body.blocks.find((b) => b.text.includes(marker)),
        start = Array.from(block.text.slice(0, block.text.indexOf(marker))).length;
      const draft = await request(alice, 'post', `${path}/documents/${document}/publications`, {
        versionId: version,
        runId: run,
        destinationScopeId: destination,
        title: 'Approved AI spending',
        requestId: randomUUID(),
        redactions: [{ block: block.index, start, end: start + marker.length }],
      });
      assert.equal(draft.status, 201, JSON.stringify(draft.body));
      assertAccessContract(
        '/workspaces/{workspaceId}/knowledge/documents/{documentId}/publications',
        'post',
        draft,
      );
      assert.ok(!draft.body.text.includes(marker));
      assert.equal(
        (await request(bob, 'get', `${path}/publications/${draft.body.id}`)).status,
        404,
      );
      const reviewUrl = `${path}/publications/${draft.body.id}/review`;
      for (const decision of ['IN_REVIEW', 'APPROVED'])
        assert.equal(
          (
            await request(alice, 'post', reviewUrl, {
              fingerprint: draft.body.fingerprint,
              decision,
            })
          ).status,
          200,
        );
      await processOnePublication(worker, storage);
      // The source passed through the actual authenticated Python scanner/parser. The
      // derivative uses the same worker and a separate stored artifact and ingestion run.
      await processOne();
      const publication = await request(alice, 'get', `${path}/publications/${draft.body.id}`);
      assert.equal(publication.body.status, 'PUBLISHED', JSON.stringify(publication.body));
      const derived = publication.body.derivativeDocumentId,
        derivedVersion = publication.body.derivativeVersionId;
      const downloaded = await request(
        bob,
        'get',
        `${path}/documents/${derived}/versions/${derivedVersion}/download`,
      );
      assert.equal(downloaded.status, 200, JSON.stringify(downloaded.body));
      const artifact = await (await fetch(downloaded.body.url)).text();
      assert.equal(artifact, draft.body.text);
      assert.ok(!artifact.includes(marker));
      assert.equal(downloaded.body.displayName, 'publication.txt');
      const derivedContent = await request(
        bob,
        'get',
        `${path}/documents/${derived}/versions/${derivedVersion}/content`,
      );
      assert.equal(derivedContent.status, 200);
      assert.ok(!JSON.stringify(derivedContent.body).includes(marker));
      assert.notEqual(derivedContent.body.runId, run);
      const found = await request(bob, 'post', `${path}/search`, {
        query: 'VRT-094',
        semantic: false,
      });
      const hit = found.body.results.find((r) => r.documentId === derived);
      assert.ok(hit);
      for (const secret of [marker, 'PRIVATE-ORIGIN-TITLE', document, version, run])
        assert.ok(!JSON.stringify(found.body).includes(secret));
      const cite = await request(
        bob,
        'post',
        `${path}/documents/${derived}/citations/resolve`,
        hit.citation,
      );
      assert.equal(cite.status, 200);
      assert.ok(!cite.body.text.includes(marker));
      for (const route of [
        `${path}/documents/${document}`,
        `${path}/documents/${document}/versions/${version}/content`,
        `${path}/documents/${document}/versions/${version}/download`,
      ])
        assert.equal((await request(bob, 'get', route)).status, 404);
      assert.equal(
        (
          await request(bob, 'post', `${path}/documents/${document}/citations/resolve`, {
            versionId: version,
            runId: run,
            block: 0,
            start: 0,
            end: 10,
          })
        ).status,
        404,
      );
      const approvedDerived = await request(
        alice,
        'put',
        `${path}/documents/${derived}/versions/${derivedVersion}/external-processing`,
        { approve: true, policyVersion: 'APPROVED-TEST' },
      );
      assert.equal(approvedDerived.status, 200, JSON.stringify(approvedDerived.body));
      inputs.length = 0;
      await processOneEmbedding(worker, fake);
      assert.deepEqual(inputs, [draft.body.text]);
      assert.ok(!inputs.some((x) => x.includes(marker)));
      for (let i = 0; i < 100; i++) {
        if (!(await worker.query('SELECT vaartiva_deliver_activity() AS n')).rows[0].n) break;
      }
      for (const route of ['/me/notifications', `/workspaces/${workspace}/activity`]) {
        const response = await request(bob, 'get', route);
        assert.equal(response.status, 200, JSON.stringify(response.body));
        assertAccessContract(
          route === '/me/notifications' ? route : '/workspaces/{workspaceId}/activity',
          'get',
          response,
        );
        for (const secret of [marker, 'PRIVATE-ORIGIN-TITLE', document, version, run])
          assert.ok(!JSON.stringify(response.body).includes(secret));
      }
      await upload('NEW-PRIVATE-MARKER replaces source VRT-094.');
      assert.equal(
        (
          await request(bob, 'post', `${path}/search`, {
            query: 'NEW-PRIVATE-MARKER',
            semantic: false,
          })
        ).body.results.length,
        0,
      );
      assert.equal(
        await (
          await fetch(
            (
              await request(
                bob,
                'get',
                `${path}/documents/${derived}/versions/${derivedVersion}/download`,
              )
            ).body.url,
          )
        ).text(),
        draft.body.text,
      );
      assert.equal(
        (
          await request(alice, 'post', reviewUrl, {
            fingerprint: draft.body.fingerprint,
            decision: 'WITHDRAWN',
          })
        ).status,
        200,
      );
      assert.equal(
        (await request(bob, 'post', `${path}/documents/${derived}/citations/resolve`, hit.citation))
          .status,
        404,
      );
      assert.ok(
        !(
          await request(bob, 'post', `${path}/search`, { query: 'VRT-094', semantic: false })
        ).body.results.some((r) => r.documentId === derived),
      );
      assert.equal(
        (await worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job,
        null,
      );
      const usage = (
        await owner.query('SELECT operation,status,reported_tokens FROM embedding_usage')
      ).rows;
      assert.ok(usage.some((r) => r.operation === 'DOCUMENT' && r.status === 'SUCCEEDED'));
      assert.ok(usage.some((r) => r.operation === 'QUERY' && r.status === 'SUCCEEDED'));
    },
  );
}
