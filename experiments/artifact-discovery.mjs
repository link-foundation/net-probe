// Compare the legacy matcher with its replacement before removing @actions/glob.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { discover } from '../.github/actions/artifact-transport/discover.mjs';
import { collectArtifactFiles } from '../scripts/artifact-files.mjs';
const { create } = await import(process.argv[2]);

const root = await mkdtemp(path.join(tmpdir(), 'artifact-parity-'));
const options = {
  implicitDescendants: true,
  followSymbolicLinks: true,
  omitBrokenSymbolicLinks: true,
  excludeHiddenFiles: true,
};
const cwd = process.cwd();
try {
  process.chdir(root);
  await mkdir('app/out/nested', { recursive: true });
  await mkdir('app/out/.hidden');
  for (const file of [
    'a.txt',
    'b.apk',
    'c.aab',
    '.env',
    '.hidden/token',
    'nested/data.apk',
    'nested/e.txt',
  ]) {
    await writeFile(`app/out/${file}`, file);
  }
  await symlink('missing', 'app/out/broken');
  await symlink('nested', 'app/out/alias');
  await symlink('a.txt', 'app/out/copy');
  await symlink('..', 'app/out/nested/back');
  for (const input of [
    'app/out',
    'app/out\napp/out/nested',
    './app/out/',
    path.resolve('app/out'),
    'app/out/*.txt',
    'app/out/*',
    'app/out/**/*.apk\r\napp/out/**/*.aab',
    'app/out\n!app/out/**/*.apk\napp/out/b.apk',
    'app/out/nested/data.apk',
    'app/out/???t*\napp/out/a.txt',
    'app/out/[bc].*',
    '# header\napp/out/**',
    'app/out/**/data.apk',
    '.',
    'app/out/nested/\napp/out/nested/data.apk',
  ]) {
    const a = await collectArtifactFiles(await create(input, options), input);
    const b = await collectArtifactFiles(discover(input, options), input);
    assert.equal(a.root, b.root, input);
    assert.deepEqual(a.files.sort(), b.files.sort(), input);
    console.log('ok', JSON.stringify(input));
  }
} finally {
  process.chdir(cwd);
  await rm(root, { recursive: true, force: true });
}
