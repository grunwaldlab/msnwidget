import { createHash } from 'node:crypto';
import { versions } from 'node:process';
import { execFileSync } from 'node:child_process';
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outputRoot = join(packageRoot, 'dist-lib');
/** Hash source/output bytes so build metadata can identify the exact artifacts. */
const hash = (contents) => createHash('sha256').update(contents).digest('hex');

// Node treats .js as ESM in this package. Keep the browser UMD filename and
// provide the identical bytes under .cjs for the package's CommonJS entry.
await copyFile(
  join(outputRoot, 'msnwidget.umd.min.js'),
  join(outputRoot, 'msnwidget.umd.min.cjs'),
);

/** Recursively enumerate build inputs in stable order for reproducible manifests. */
async function filesBelow(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  }));
  return files.flat().sort();
}

const sourceFiles = [
  join(packageRoot, 'index.html'),
  join(packageRoot, 'package.json'),
  join(packageRoot, 'package-lock.json'),
  join(packageRoot, 'vite.config.js'),
  join(packageRoot, 'scripts/write-build-info.js'),
  ...await filesBelow(join(packageRoot, 'src')),
];
const packageJson = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
const packageLock = JSON.parse(await readFile(join(packageRoot, 'package-lock.json'), 'utf8'));
const gitRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: packageRoot,
  encoding: 'utf8',
}).trim();
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: packageRoot,
  encoding: 'utf8',
}).trim();
const workingTreeChanges = execFileSync('git', [
  'status', '--porcelain', '--', relative(gitRoot, packageRoot),
], {
  cwd: gitRoot,
  encoding: 'utf8',
}).trim().length > 0;
const outputFiles = (await filesBelow(outputRoot))
  .filter((path) => !path.endsWith('build-info.json'));

const manifest = {
  package: 'msnwidget',
  version: packageJson.version,
  nodeVersion: versions.node,
  viteVersion: packageLock.packages['node_modules/vite'].version,
  sourceRevision,
  workingTreeChanges,
  sourceSha256: Object.fromEntries(await Promise.all(sourceFiles.map(async (path) => [
    relative(packageRoot, path).replaceAll('\\', '/'),
    hash(await readFile(path)),
  ]))),
  outputSha256: Object.fromEntries(await Promise.all(outputFiles.map(async (path) => [
    relative(outputRoot, path).replaceAll('\\', '/'),
    hash(await readFile(path)),
  ]))),
};

await writeFile(join(outputRoot, 'build-info.json'), `${JSON.stringify(manifest, null, 2)}\n`);
