/**
 * Proves the package as a consumer gets it: packs it, installs the tarball in an empty project
 * outside this repository, imports every subpath with plain `node`, then runs the README's example
 * there (without Electron: examples/one-window/testing/fake-electron.ts) and talks to its MCP
 * server over stdio. Needs the npm registry or a filled npm cache for the MCP SDK.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(import.meta.dirname, '..');
const EXAMPLE = join(ROOT, 'examples/one-window');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const windows = process.platform === 'win32';

const work = mkdtempSync(join(tmpdir(), 'pack-'));
const project = join(work, 'project');
const instances = join(work, 'instances');
const env = { ...process.env, FOTO_API_DIR: instances, FOTO_API: '1' };
let fakeApp = null;

function check(ok, what) {
  if (!ok) throw new Error(`check:pack failed: ${what}`);
  console.log(`ok  ${what}`);
}

const npm = (args, cwd) =>
  execFileSync('npm', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: windows,
  });
const node = (args) =>
  execFileSync(process.execPath, args, { cwd: project, env, encoding: 'utf8' });

/** A TypeScript file as the JavaScript a build would make of it. */
function compile(from, to) {
  const { outputText } = ts.transpileModule(readFileSync(from, 'utf8'), {
    compilerOptions: { target: 'ES2022', module: 'ESNext', verbatimModuleSyntax: true },
  });
  writeFileSync(to, outputText);
}

async function waitFor(what, test, ms = 15_000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`check:pack failed: no ${what} after ${ms} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function main() {
  mkdirSync(project);
  mkdirSync(instances);

  // pack: the prepack script builds first
  // npm 11 prints a list, npm 12 an object with the package's name as the key
  const [packed] = Object.values(
    JSON.parse(npm(['pack', '--json', '--silent', '--pack-destination', work], ROOT)),
  );
  const files = packed.files.map((f) => f.path);
  const stray = files.filter(
    (f) => !/^(dist\/.+\.(js|d\.ts)|package\.json|README\.md|CHANGELOG\.md|LICENSE)$/.test(f),
  );
  check(stray.length === 0, `the tarball holds only the build and the documents ${stray}`);
  check(!files.some((f) => f.includes('.test.')), `${files.length} files, no tests`);

  // install in an empty project
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  npm(
    ['install', '--no-audit', '--no-fund', '--prefer-offline', join(work, packed.filename)],
    project,
  );
  for (const subpath of Object.keys(pkg.exports).filter((p) => p !== './package.json')) {
    const name = `${pkg.name}${subpath.slice(1)}`;
    const count = node([
      '--input-type=module',
      '-e',
      `console.log(Object.keys(await import('${name}')).length)`,
    ]);
    check(Number(count) > 0, `node imports ${name} (${count.trim()} exports)`);
  }

  // the example app, started like the AI client and the user would: two processes
  for (const f of ['api', 'main', 'preload', 'window', 'mcp'])
    compile(join(EXAMPLE, `${f}.ts`), join(project, `${f}.js`));
  const electron = join(project, 'node_modules/electron');
  mkdirSync(electron);
  writeFileSync(
    join(electron, 'package.json'),
    JSON.stringify({ name: 'electron', version: '0.0.0', type: 'module', main: 'index.js' }),
  );
  compile(join(EXAMPLE, 'testing/fake-electron.ts'), join(electron, 'index.js'));
  writeFileSync(
    join(project, 'app.js'),
    "process.on('SIGTERM', () => process.exit(0));\nawait import('./main.js');\nawait import('./preload.js');\nawait import('./window.js');\n",
  );
  fakeApp = spawn(process.execPath, ['app.js'], { cwd: project, env, stdio: 'inherit' });
  await waitFor('discovery file', () => readdirSync(instances).some((f) => f.endsWith('.json')));

  // an MCP client over stdio, with the SDK the tarball brought in
  const sdk = (p) =>
    import(pathToFileURL(join(project, 'node_modules/@modelcontextprotocol/sdk/dist/esm', p)).href);
  const { Client } = await sdk('client/index.js');
  const { StdioClientTransport } = await sdk('client/stdio.js');
  const client = new Client({ name: 'check-pack', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(project, 'mcp.js')],
      cwd: '/',
      env,
    }),
  );
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).join(', ');
    check(names === 'app_info, exposure_set', `tools/list over stdio: ${names}`);
    const r = await client.callTool({ name: 'exposure_set', arguments: { stops: 1.5 } });
    check(
      !r.isError && JSON.parse(r.content[0].text).stops === 1.5,
      'tools/call exposure_set reached the window of the app',
    );
  } finally {
    await client.close();
  }
  const called = JSON.parse(node(['mcp.js', '--call', 'app.info']));
  check(called.version === '1.2.3', '--call app.info from a shell');
}

try {
  await main();
  console.log('check:pack passed');
} finally {
  if (fakeApp && fakeApp.exitCode === null) {
    const exited = new Promise((r) => fakeApp.once('exit', r));
    fakeApp.kill();
    await exited;
  }
  rmSync(work, { recursive: true, force: true });
}
