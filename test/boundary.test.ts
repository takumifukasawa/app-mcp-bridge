/**
 * What each subpath may load, and that no source knows an app. The import graph is read from the
 * sources, type imports included: they end up in the .d.ts files a consumer compiles.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const SDK = /^@modelcontextprotocol\/sdk\//;

const importsOf = (text: string): string[] =>
  ts.preProcessFile(text, true, true).importedFiles.map((f) => f.fileName);

/** Every file of the package a subpath reaches, and every package or `node:` module. */
function load(subpath: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const name of importsOf(readFileSync(file, 'utf8'))) {
      if (name.startsWith('.')) visit(resolve(file, '..', name.replace(/\.js$/, '.ts')));
      else packages.add(name);
    }
  };
  visit(join(SRC, subpath, 'index.ts'));
  return {
    files: [...files].map((f) => relative(SRC, f).replaceAll('\\', '/')),
    packages: [...packages],
  };
}

describe('what a subpath loads', () => {
  it('contract: only itself', () => {
    const { files, packages } = load('contract');
    expect(packages).toEqual([]);
    expect(files.filter((f) => !f.startsWith('contract/'))).toEqual([]);
  });

  it('window: itself and the contract, no Node', () => {
    const { files, packages } = load('window');
    expect(packages).toEqual([]);
    expect(files.filter((f) => !/^(window|contract)\//.test(f))).toEqual([]);
  });

  it('host: Node and the contract, no MCP SDK', () => {
    const { files, packages } = load('host');
    expect(packages).toContain('node:net');
    expect(packages.filter((p) => !p.startsWith('node:'))).toEqual([]);
    expect(files.filter((f) => !/^(host|contract)\//.test(f))).toEqual([]);
  });

  it('mcp: the only one with the MCP SDK', () => {
    const { files, packages } = load('mcp');
    expect(packages.some((p) => SDK.test(p))).toBe(true);
    expect(packages.filter((p) => !p.startsWith('node:') && !SDK.test(p))).toEqual([]);
    expect(files.filter((f) => f.startsWith('window/'))).toEqual([]);
  });
});

/** What ties a source to one app, or to notes a reader of this repository does not have. */
const FOREIGN: readonly RegExp[] = [
  /render.?riff/i,
  /(?<![A-Za-z0-9_$])rr\./,
  /noEditor|noOutput/,
  /(['"`])(editor|output)\1/,
  /\bdecision\b/i,
  /\b0\d{3}\b/, // a decision number; file modes are 0600 / 0700
];

/** The app is never launched from here: one that pops up would take the focus from the user. */
const LAUNCHES: readonly RegExp[] = [
  /['"](node:)?child_process['"]/,
  /['"]electron['"]/,
  /(?<!\.)\b(spawn|exec|execFile|fork)\(/,
];

const found = (text: string): string[] =>
  text
    .replace(/\b0[67]00\b/g, '')
    .split('\n')
    .filter((line) => [...FOREIGN, ...LAUNCHES].some((re) => re.test(line)));

describe('the sources', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
  );

  it.each(files)('%s names no app and launches nothing', (file) => {
    expect(found(readFileSync(join(SRC, file), 'utf8'))).toEqual([]);
  });

  it('the check sees names in code and comments, not look-alikes', () => {
    expect(found("err.code;\nmode 0600\n/^a$/.exec(name)\n'editorial'")).toEqual([]);
    for (const line of [
      "f('rr.hello')",
      "// render-riff's window",
      'f("output")',
      '(decision 0021)',
      "import { app } from 'electron';",
      "spawn('x')",
    ])
      expect(found(line), line).toEqual([line]);
  });
});
