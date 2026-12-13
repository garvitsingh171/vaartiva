import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import express from 'express';
import request from 'supertest';
import { parse } from 'yaml';
import { errorHandler } from '../src/middleware/error-handler.js';
import { createApp } from '../src/app.js';

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as typeof import('ajv-formats').default;
const openApiUrl = new URL(
  '../../../packages/contracts/openapi/business-api.yaml',
  import.meta.url,
);
const openApiDocument = parse(await readFile(openApiUrl, 'utf8'));
const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  coerceTypes: false,
  removeAdditional: false,
  useDefaults: false,
});
addFormats(ajv);

function resolveSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const reference = schema.$ref;
  if (typeof reference === 'string') {
    const prefix = '#/components/schemas/';
    assert.ok(reference.startsWith(prefix), 'contract tests only resolve local component schemas');
    const componentName = reference.slice(prefix.length);
    return resolveSchema(openApiDocument.components.schemas[componentName]);
  }

  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => {
      if (Array.isArray(value)) {
        return [key, value.map((item) => (isSchema(item) ? resolveSchema(item) : item))];
      }
      return [key, isSchema(value) ? resolveSchema(value) : value];
    }),
  );
}

function isSchema(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function responseValidator(responseName: string) {
  const response = openApiDocument.components.responses[responseName];
  const schema = resolveSchema(response.content['application/json'].schema);
  assert.equal(ajv.validateSchema(schema), true, `${responseName} response schema is valid`);
  return ajv.compile(schema);
}

function schemaValidator(schemaReference: Record<string, unknown>) {
  const schema = resolveSchema(schemaReference);
  assert.equal(ajv.validateSchema(schema), true, 'response schema is valid');
  return ajv.compile(schema);
}

test('meeting management responses match the published contract', () => {
  const meeting = {
    id: '879bf0b7-9a42-453e-a29d-57c61f1f6b17',
    meetingId: '482719305641',
    requiresPasscode: true,
    workspaceId: '663dd890-182d-4c63-a713-d4f41e90ce35',
    title: 'Planning',
    description: null,
    status: 'SCHEDULED',
    scheduledAt: null,
    startedAt: null,
    endedAt: null,
    createdAt: '2026-12-05T09:30:00.000Z',
    updatedAt: '2026-12-05T09:30:00.000Z',
    version: 1,
    myRole: 'HOST',
    meetingType: 'INSTANT',
    organizerName: 'Example Host',
  };
  const createSchema =
    openApiDocument.paths['/workspaces/{workspaceId}/meetings'].post.responses['201'].content[
      'application/json'
    ].schema;
  const readSchema =
    openApiDocument.paths['/meetings/{meetingId}'].get.responses['200'].content['application/json']
      .schema;
  const listSchema =
    openApiDocument.paths['/workspaces/{workspaceId}/meetings'].get.responses['200'].content[
      'application/json'
    ].schema;
  assert.equal(schemaValidator(readSchema)(meeting), true);
  const created = {
    ...meeting,
    invitation: { joinUrl: 'https://example.test/join/mi_example-token', passcode: '738291' },
  };
  assert.equal(schemaValidator(createSchema)(created), true);
  assert.equal(schemaValidator(listSchema)({ meetings: [meeting], nextCursor: null }), true);
  assert.equal(schemaValidator(createSchema)({ ...created, myRole: 'ADMIN' }), false);
  assert.equal(schemaValidator(createSchema)({ ...created, version: 0 }), false);
});

test('GET /health conforms to its OpenAPI 200 response', async () => {
  const schema =
    openApiDocument.paths['/health'].get.responses['200'].content['application/json'].schema;
  const validator = schemaValidator(schema);
  const response = await request(createApp()).get('/health');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /application\/json/);
  assert.equal(validator(response.body), true);
  assert.deepEqual(response.body, { status: 'ok', service: 'vaartiva-api' });
});

test('sanitized Express errors conform to their reusable OpenAPI response schemas', async () => {
  const app = createApp();
  const malformedJson = await request(app)
    .post('/missing')
    .set('Content-Type', 'application/json')
    .send('{"unfinished":');
  const oversizedJson = await request(app)
    .post('/missing')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ value: 'x'.repeat(1_048_577) }));
  const unknownRoute = await request(app).get('/missing');

  const failingApp = express();
  failingApp.get('/failure', (_request, _response, next) => {
    next(new Error('database password should remain private'));
  });
  failingApp.use(errorHandler);
  const unexpectedError = await request(failingApp).get('/failure');

  const cases = [
    { response: malformedJson, status: 400, schema: 'BadRequest' },
    { response: oversizedJson, status: 413, schema: 'PayloadTooLarge' },
    { response: unknownRoute, status: 404, schema: 'NotFound' },
    { response: unexpectedError, status: 500, schema: 'InternalServerError' },
  ];

  for (const item of cases) {
    assert.equal(item.response.status, item.status);
    assert.match(item.response.headers['content-type'], /application\/json/);
    assert.equal(responseValidator(item.schema)(item.response.body), true, item.schema);
  }
  assert.equal(JSON.stringify(unexpectedError.body).includes('database password'), false);
});

test('knowledge DTOs describe private capabilities and exact source references without internal keys', () => {
  const version = {
    id: '879bf0b7-9a42-453e-a29d-57c61f1f6b17',
    number: 1,
    status: 'QUARANTINED',
    scanStatus: 'PENDING',
    displayName: 'source.txt',
    contentType: 'text/plain',
    sizeBytes: 12,
    publishedRunId: null,
    createdAt: '2026-12-13T09:00:00.000Z',
    expiresAt: '2026-12-13T09:05:00.000Z',
  };
  const validateVersion = schemaValidator({ $ref: '#/components/schemas/KnowledgeVersion' });
  assert.equal(validateVersion(version), true);
  assert.equal(validateVersion({ ...version, objectKey: 'must-never-be-exposed' }), false);
  assert.equal(validateVersion({ ...version, sha256: 'must-never-be-exposed' }), false);
  const reference = {
    versionId: version.id,
    runId: '48271930-5641-453e-a29d-57c61f1f6b17',
    block: 0,
    start: 0,
    end: 12,
  };
  const validateCitation = schemaValidator({ $ref: '#/components/schemas/KnowledgeCitation' });
  assert.equal(validateCitation(reference), true);
  assert.equal(validateCitation({ ...reference, end: 0 }), false);
  assert.equal(validateCitation({ ...reference, storageKey: 'arbitrary' }), false);
});
