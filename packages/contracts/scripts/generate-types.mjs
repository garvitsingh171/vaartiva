import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';
import prettier from 'prettier';

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const generatedDirectory = resolve(packageDirectory, 'src/generated');
const checkOnly = process.argv.includes('--check');
const specifications = [
  {
    source: resolve(packageDirectory, 'openapi/business-api.yaml'),
    target: resolve(generatedDirectory, 'business-api.ts'),
  },
  {
    source: resolve(packageDirectory, 'openapi/ai-worker.json'),
    target: resolve(generatedDirectory, 'ai-worker.ts'),
  },
];

for (const specification of specifications) {
  const ast = await openapiTS(pathToFileURL(specification.source), {
    alphabetize: true,
    immutable: false,
  });
  const prettierOptions = (await prettier.resolveConfig(specification.target)) ?? {};
  const generated = await prettier.format(astToString(ast), {
    ...prettierOptions,
    filepath: specification.target,
  });

  if (checkOnly) {
    let committed;
    try {
      committed = await readFile(specification.target, 'utf8');
    } catch {
      throw new Error(`Missing generated artifact: ${specification.target}`);
    }
    if (committed !== generated) {
      throw new Error(
        `Generated artifact is stale: ${specification.target}\n` +
          'Run `bun run generate --filter=@vaartiva/contracts` to update it.',
      );
    }
    continue;
  }

  await mkdir(dirname(specification.target), { recursive: true });
  await writeFile(specification.target, generated, 'utf8');
}

process.stdout.write(
  checkOnly ? 'Generated TypeScript is current.\n' : 'Generated TypeScript contracts.\n',
);
