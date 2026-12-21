import assert from 'node:assert/strict';
import { withFixture } from './confidentiality-context.mjs';
import { seedKnowledge } from '../database/discovery-fixture.mjs';
import { validateAgentResult } from '../../dist/modules/meeting/agent-worker.js';
import {
  queueAgent,
  processAgent,
  getAgent,
} from '../../dist/modules/meeting/agent-execution.service.js';

async function outputPolicy(agent) {
  return withFixture(async (f) => {
    const source = await seedKnowledge(f, {
      title: 'budget',
      text: 'Synthetic budget proposal: 7000 INR; approval, owner and deadline are unresolved.',
    });
    await f.owner.query(
      "UPDATE knowledge_scopes SET visibility='MEETING',meeting_id=$2 WHERE id=$1",
      [source.scopeId, f.meetingId],
    );
    const scope = { workspaceId: f.workspaceId, meetingId: f.meetingId };
    const queued = await queueAgent(f.db, f.users[0], scope, agent, 'budget');
    const claim = { text: 'Synthetic budget proposal: 7000 INR.', evidence: ['source-0'] };
    const candidate = {
      title: 'Synthetic budget proposal',
      classification: 'unresolved',
      problem: 'Synthetic spending ceiling needs review.',
      proposed_decision: 'Consider 7000 INR.',
      alternatives: [],
      rationale: 'Synthetic source records a proposal only.',
      risks: [],
      assumptions: [],
      open_questions: ['Who owns this? What is the deadline?'],
      evidence: ['source-0'],
      owner: null,
      approval: 'unconfirmed',
    };
    const valid =
      agent === 'decision-analyst'
        ? {
            candidates: [candidate],
            limitations: [
              'Synthetic structured-output acceptance fixture; no model reasoning measured.',
            ],
          }
        : {
            title: 'Synthetic document summary',
            overview: claim,
            discussion: [claim],
            proposed_decisions: [claim],
            suggested_actions: [],
            unresolved_questions: [
              { text: 'Owner, deadline and approval are unresolved.', evidence: ['source-0'] },
            ],
            limitations: [
              'Document-only fixture; transcripts, agenda, live discussion and notes are excluded.',
            ],
            confirmed_decisions: [],
            existing_actions: [],
          };
    const publicTables = [
      'meeting_decisions',
      'workspace_tasks',
      'meeting_chat_messages',
      'meeting_ai_interactions',
    ];
    const counts = async () =>
      Promise.all(
        publicTables.map(
          async (table) => (await f.owner.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n,
        ),
      );
    const before = await counts();
    let calls = 0,
      rejected = 0;
    await processAgent(f.db, f.users[0], f.workspaceId, queued.id, async (row, sources) => {
      calls++;
      assert.equal(sources.length, 1);
      assert.deepEqual(validateAgentResult(agent, valid, sources), valid);
      const patches =
        agent === 'decision-analyst'
          ? [
              { candidates: [{ ...candidate, owner: f.users[0].userId }] },
              { candidates: [{ ...candidate, approval: 'approved' }] },
              { candidates: [{ ...candidate, classification: 'confirmed' }] },
              { candidates: [{ ...candidate, deadline: '2030-01-01' }] },
              { candidates: [{ ...candidate, evidence: ['source-3'] }] },
            ]
          : [
              { confirmed_decisions: [claim] },
              { existing_actions: [claim] },
              { discussion: [{ ...claim, evidence: ['source-3'] }] },
              { execute: 'create_task' },
            ];
      for (const patch of patches) {
        assert.throws(() => validateAgentResult(agent, { ...valid, ...patch }, sources));
        rejected++;
      }
      return { output: valid, usage: null };
    });
    const result = await getAgent(f.db, f.users[0], f.workspaceId, queued.id);
    assert.equal(result.status, 'COMPLETED');
    assert.deepEqual(result.output, valid);
    assert.equal(calls, 1);
    assert.equal(rejected, agent === 'decision-analyst' ? 5 : 4);
    await assert.rejects(getAgent(f.db, f.users[1], f.workspaceId, queued.id));
    assert.deepEqual(
      await counts(),
      before,
      'Advisory results must not mutate public business state',
    );
    return {
      providerCalls: calls,
      externalProviderCalls: 0,
      nonemptyStructuredItems:
        agent === 'decision-analyst'
          ? result.output.candidates.length
          : result.output.discussion.length,
      rejectedUnauthorizedVariants: rejected,
      usageKind: 'synthetic-structured-output-validation-not-semantic-generation',
      boundaries: [
        'actual-api-output-validation',
        'nonempty-advisory-persistence',
        'approval-gate',
        'fabricated-evidence',
        'missing-owner-deadline',
        'no-public-mutation',
        'result-owner',
      ],
    };
  });
}
export const decisionOutputPolicy = () => outputPolicy('decision-analyst');
export const summaryOutputPolicy = () => outputPolicy('meeting-summary');
