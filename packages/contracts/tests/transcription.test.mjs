import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
const root = new URL('../', import.meta.url);
const json = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));
test('transcription v1 wire fixtures preserve finalized-only content, explicit gaps and bounded leases', async () => {
  const schema = await json('events/transcription.v1.schema.json'),
    ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  assert.equal(ajv.validateSchema(schema), true);
  for (const [fixture, definition] of [
    ['lease', 'Lease'],
    ['final', 'Event'],
    ['gap', 'Event'],
  ]) {
    const validate = ajv.compile(schema.$defs[definition]),
      data = await json(`fixtures/valid/transcription-${fixture}.json`);
    assert.equal(validate(data), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...data, unexpected: 'unsafe' }), false);
    if (fixture === 'lease') assert.equal(validate({ ...data, validForMs: 1001 }), false);
    else assert.equal(validate({ ...data, final: false }), false);
  }
});
