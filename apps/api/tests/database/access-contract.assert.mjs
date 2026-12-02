import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const contract = parse(
  readFileSync(
    new URL('../../../../packages/contracts/openapi/business-api.yaml', import.meta.url),
    'utf8',
  ),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
require('ajv-formats')(ajv);
function inline(schema) {
  if (schema?.$ref) return inline(contract.components.schemas[schema.$ref.split('/').at(-1)]);
  if (Array.isArray(schema)) return schema.map(inline);
  if (schema && typeof schema === 'object')
    return Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, inline(value)]));
  return schema;
}
export function assertAccessContract(path, method, response) {
  const documented = contract.paths[path][method].responses[String(response.status)];
  assert.ok(documented, `${method.toUpperCase()} ${path} does not document ${response.status}`);
  const definition = documented.$ref
    ? contract.components.responses[documented.$ref.split('/').at(-1)]
    : documented;
  const schema = definition.content?.['application/json']?.schema;
  assert.ok(schema, `${method.toUpperCase()} ${path} has no JSON schema`);
  const validate = ajv.compile(inline(schema));
  assert.equal(validate(response.body), true, JSON.stringify(validate.errors));
}
