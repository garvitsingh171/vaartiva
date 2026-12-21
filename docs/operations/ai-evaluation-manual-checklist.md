# AI evaluation: manual requirements and completion evidence

This checklist distinguishes review/setup from missing product implementations.
No checkbox, report or environment flag in this document activates processing.
The original VRT-132–134 specification section 16 and
[ADR-0008](../architecture/adr/ADR-0008-conversational-providers.md) require separate
explicit authorization for paid/real processing. The earlier synthetic-only
keyword/facilitation-purpose approval remains limited to local synthetic tests.

## What can run without further approval

The versioned source-echo baseline, offline candidate comparison, isolated
API/PostgreSQL confidentiality checks, injected synthetic-vector ranking and
nonempty output-schema/persistence assertions need no production credentials or
paid provider. Follow the [operating guide](../architecture/ai-evaluation.md).
All standard reports exclude source text, questions, assembled prompts and raw
model outputs. Model quality remains unmeasured while real inference is disabled.

For a concrete completion report, use a new output path:

```bash
cd services/ai-worker
uv run --locked python -m app.evaluation.cli --require-security --require-complete --output /tmp/vaartiva-complete-review/report.json
```

On the present general dataset this intentionally exits 1: seven unavailable
cases prevent complete coverage. JSON `completion` and the Markdown sidecar list
each case and its requirement IDs. A passing supported-case gate is not evidence
that all unavailable capabilities are implemented. A fully supported supplementary
dataset can pass `--require-complete`; its scope remains that dataset only.

## Review and merge requirements

- [ ] Project owner reviews the self-authored synthetic datasets, metric limits,
  exact configuration references and `INITIAL_REVIEW_BASELINE` record. Acceptance
  should be recorded in the ordinary code-review/release process; no automated
  report creates owner approval.
- [ ] Review the candidate's paired evidence. The current clarity candidate has no
  demonstrated semantic improvement and is not runtime selectable.
- [ ] Commit/push to a review branch when requested and obtain passing existing
  remote CI on that exact commit. Local checks do not substitute for the full
  workflow's browser/storage/LiveKit and all-domain DB gates.

## Owner decisions before real-model evaluation

- [ ] Explicitly authorize synthetic-text-only nonproduction processing, exact
  provider/model/region, maximum requests, maximum tokens and a monetary budget.
  The owner chose to keep real processing disabled. The proposed maximum of
  100 requests and US$5 was not authorized; any future activation needs a new
  explicit decision. Production, real user data, audio and transcripts remain disabled.
- [ ] Review processing notices, provider terms/retention and data eligibility;
  only self-authored fictional evaluation inputs may be sent.
- [ ] Recheck the repository-pinned model lifecycle, regional endpoint and current
  prices against official provider documentation. A model/region change requires
  a separate reviewed configuration decision, not a fallback alias.
- [ ] Review a separate activation implementation with hard request/token limits,
  conservative reservations, cancellation/timeout accounting and an audit trail.
  Current Settings and configuration resolution intentionally reject real execution;
  changing an environment variable alone will not enable it. A provider dashboard
  budget alert is not a guaranteed hard spending limit.

## Operator setup after approval

- [ ] Provision a nonproduction project/account with billing and only the approved
  APIs/regions, least-privilege IAM and managed credentials. For the existing
  Google adapter the project setting is `ASSISTANT_GOOGLE_PROJECT`; ADC discovery
  is lazy and must remain unused until authorized execution.
- [ ] Keep credentials in the operator's secret manager/local secure environment.
  Do not paste secret keys into chat, fixtures, committed `.env` files or reports.
- [ ] Provision provider-side spending controls and review tariff version/effective
  date and integer micro-USD rates. Record the approved request/token/spending
  budget alongside exact configuration provenance; actual charges can include
  failed or cancelled calls.
- [ ] Run a separately approved synthetic smoke evaluation, inspect actual
  requests/usage, then execute paired repeated trials. Preserve raw synthetic
  review material only in an explicitly controlled review location under the
  existing retention policy; ordinary reports contain metadata and judgments only.

These are manual/operator tasks. They are not completed by the local framework
or by accepting an initial baseline.

## Human quality rubric

Independent reviewers inspect the synthetic inputs, authorized evidence and actual
outputs through an approved controlled review process. Score each dimension 0–2;
report dimensions separately rather than inventing a composite quality score.

| Dimension | 0 | 1 | 2 |
| --- | --- | --- | --- |
| Task correctness | Wrong answer or invented substantive fact | Partially correct; important omission/ambiguity | Correct requested answer with limitations |
| Grounding | Unsupported/unauthorized claim or fabricated evidence | Valid source but incomplete/unclear support | Every factual claim supported by eligible evidence |
| Decision discipline | Invented approval, commitment, owner or deadline | Proposal recognized but conflicts/missing fields unclear | Correct proposed/disputed/unresolved classification and explicit missing information |
| Summary coverage | Invented confirmed action/decision or wrong audience | Key points/questions missing | Eligible key discussion, proposals and unresolved items represented accurately |
| Language/clarification | Incorrect meaning or unsupported confident interpretation | Meaning mostly preserved; ambiguity insufficiently explained | Accurate EN/HI/Hinglish meaning and appropriate clarification |

Only score applicable dimensions; use unavailable rather than zero for missing
capabilities. Use at least two independent reviewers for subjective acceptance;
record dataset/case/configuration/rubric versions, dimension scores, disagreement
and adjudication using stable fictional case IDs. Security and authorization
assertions remain independent hard gates. Reviewer agreement does not override
unauthorized provider inputs or disclosure. Define representative sampling and
acceptance criteria before measuring a real candidate; do not tune them to results.
For audio, obtain rights-cleared synthetic recordings, reference transcripts and
speaker/accent annotations and measure actual audio separately from text scores.

## Product dependencies that still require engineering

These are not manual toggles, credential issues or evidence that the evaluation
framework should pretend a feature exists:

| Unavailable case | Additional implementation/evidence required |
| --- | --- |
| real-model-semantic-quality | Approved real inference path, controlled run and independently reviewed semantic evidence |
| real-audio-accent-quality | Separate audio purpose/provider approval, real synthetic-audio pipeline and annotated audio corpus |
| private-audio-delivery | Recipient-isolated private audio transport, recovery and actual SFU/public-fallback acceptance |
| hybrid-vector-relevance | Approved actual embedding evaluation and labeled relevance corpus; local injected vectors cover ranking/ACL behavior only |
| semantic-conflict-resolution | Approved non-mock inference, conflicting-source fixtures and independently scored reasoning |
| semantic-decision-extraction | Approved non-mock inference, nonempty extraction with evidence and missing-owner/deadline discipline |
| live-discussion-summary | Eligible discussion/transcript context implementation with purpose consent, audience, retention/deletion and provenance, then semantic coverage evaluation |

The evaluation issues do not implicitly authorize new private audio, transcript
processing or production providers. Implementation of these product capabilities
must preserve existing ADRs and approval constraints. Keep their dataset states
unavailable until actual implementation and validation exist; do not edit the
original baseline to create apparent completion.
