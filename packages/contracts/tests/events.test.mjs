import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const fixturesDirectory = new URL('../fixtures/', import.meta.url);
const eventsDirectory = new URL('../events/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', fixturesDirectory), 'utf8'));
const envelope = JSON.parse(
  await readFile(new URL('envelope.schema.json', eventsDirectory), 'utf8'),
);
const schemas = new Map();

for (const name of ['meeting-ended.v1.schema.json', 'ai-summary-completed.v1.schema.json']) {
  schemas.set(name, JSON.parse(await readFile(new URL(name, eventsDirectory), 'utf8')));
}

function createAjv() {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    coerceTypes: false,
    removeAdditional: false,
    useDefaults: false,
  });
  addFormats(ajv);
  ajv.addSchema(envelope, envelope.$id);
  return ajv;
}

test('event schemas are valid Draft 2020-12 schemas before fixture validation', async () => {
  const ajv = createAjv();
  for (const name of [
    'envelope.schema.json',
    'meeting-ended.v1.schema.json',
    'ai-summary-completed.v1.schema.json',
  ]) {
    const schema = JSON.parse(await readFile(new URL(name, eventsDirectory), 'utf8'));
    assert.equal(ajv.validateSchema(schema), true, `${name} must be a valid schema`);
    if (name !== 'envelope.schema.json') {
      assert.doesNotThrow(() => ajv.compile(schema), `${name} references a registered envelope`);
    }
  }
});

test('shared event fixtures match their manifest schema and expected result', async (t) => {
  const ajv = createAjv();
  const validators = new Map(
    [...schemas.entries()].map(([name, schema]) => [name, ajv.compile(schema)]),
  );

  for (const fixture of manifest.cases) {
    await t.test(fixture.file, async () => {
      const instance = JSON.parse(await readFile(new URL(fixture.file, fixturesDirectory), 'utf8'));
      const valid = validators.get(fixture.schema)?.(instance);
      assert.equal(valid, fixture.valid, fixture.file);
    });
  }
});

test('the deliberately invalid specversion fixture is rejected', async () => {
  const fixture = manifest.cases.find((item) => item.file === 'invalid/incorrect-specversion.json');
  assert.ok(fixture);
  const schema = schemas.get(fixture.schema);
  assert.ok(schema);

  const ajv = createAjv();
  assert.equal(ajv.validateSchema(schema), true);
  const validator = ajv.compile(schema);
  const instance = JSON.parse(await readFile(new URL(fixture.file, fixturesDirectory), 'utf8'));

  assert.equal(validator(instance), false, fixture.file);
});
