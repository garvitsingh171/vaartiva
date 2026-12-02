import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const sourceRoots = [
  'apps/web/src',
  'services/ai-worker/app',
  'services/collaboration/src',
  'packages',
];
const forbidden =
  /@vaartiva\/database|@prisma\/client|apps\/api\/src\/database|packages\/database|\.\.\/\.\.\/apps\/api/;

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'generated', '.next', '.venv'].includes(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(?:[cm]?[jt]sx?|py|json)$/.test(entry.name)) {
      assert.doesNotMatch(readFileSync(path, 'utf8'), forbidden, `Forbidden dependency in ${path}`);
    }
  }
}

for (const path of sourceRoots) walk(join(root, path));
for (const path of ['apps/web', 'services/collaboration', 'services/ai-worker']) {
  const files = readdirSync(join(root, path));
  assert.ok(!files.some((name) => name === 'prisma' || name === 'prisma.config.ts'));
}
for (const path of ['apps/web', 'services/collaboration']) {
  const manifest = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'));
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const name of [
    '@prisma/client',
    '@prisma/adapter-pg',
    'prisma',
    'pg',
    '@vaartiva/database',
  ]) {
    assert.ok(!(name in dependencies), `${path} must not own ${name}`);
  }
}
for (const path of ['packages/contracts', 'packages/design-tokens', 'packages/typescript-config']) {
  const manifest = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'));
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
    assert.ok(!['@vaartiva/api', '@vaartiva/web', '@vaartiva/collaboration'].includes(name));
  }
}
console.log('Architecture source boundaries pass.');
