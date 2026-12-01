import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const project = path.resolve(import.meta.dirname, '..');
const stage = path.join(project, '.desktop-stage');
const frontend = path.join(project, 'apps', 'web', 'dist');
const index = await fs.readFile(path.join(frontend, 'index.html'), 'utf8');
if (!index.includes('__WORKBENCH_TOKEN__')) throw new Error('先运行 pnpm build 生成可打包的前端');
try {
  const actualStage = await fs.realpath(stage);
  const actualProject = await fs.realpath(project);
  if (path.relative(actualProject, actualStage) !== '.desktop-stage') throw new Error('暂存目录指向工作区外部');
  await fs.rm(actualStage, { recursive: true, force: true });
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}
await fs.mkdir(path.join(stage, 'mcp'), { recursive: true });
await build({
  absWorkingDir: project,
  entryPoints: ['apps/server/src/desktop.ts'],
  outfile: path.join(stage, 'server', 'desktop.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // CJS dependencies use Node's built-in require at runtime.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" }
});
await fs.cp(frontend, path.join(stage, 'server', 'web'), { recursive: true });
await fs.copyFile(path.join(project, 'apps', 'server', 'src', 'mcp', 'bridge.mjs'), path.join(stage, 'mcp', 'bridge.mjs'));
