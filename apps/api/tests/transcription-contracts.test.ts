import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import YAML from 'yaml';
import { captureEvent } from '../src/modules/meeting/transcription-persistence.js';
const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as typeof import('ajv-formats').default;
const root = new URL('../../../packages/contracts/', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const schema = read('events/transcription.v1.schema.json');
const openapi = YAML.parse(readFileSync(new URL('openapi/business-api.yaml', root), 'utf8'));

test('OpenAPI, shared event payloads and API validators agree on finalized and gap fixtures', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  for (const [definition, component] of [
    ['TrackAuthority', 'TrackAuthority'],
    ['Lease', 'CaptureLease'],
    ['Event', 'CaptureEvent'],
    ['BargeIn', 'CaptureBargeIn'],
  ])
    assert.deepEqual(schema.$defs[definition!], openapi.components.schemas[component!]);
  const validate = ajv.compile(schema.$defs.Event);
  for (const kind of ['final', 'gap']) {
    const event = read(`fixtures/valid/transcription-${kind}.json`);
    assert.equal(validate(event), true);
    assert.deepEqual(captureEvent(event), event);
    assert.equal(validate({ ...event, providerDebug: 'secret' }), false);
    assert.equal(validate({ ...event, final: false }), false);
  }
});
