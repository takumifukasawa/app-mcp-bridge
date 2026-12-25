import { describe, expect, it } from 'vitest';
import { ONE_WINDOW_APP } from '../../test/fixtures/one-window-app.js';
import { TWO_WINDOW_APP } from '../../test/fixtures/two-window-app.js';
import type { ApiInstance } from '../host/discovery.js';
import { chooseInstance, describeInstances } from './instance.js';

const inst = (pid: number, over: Partial<ApiInstance> = {}): ApiInstance => ({
  kind: 'render-riff-instance',
  version: 1,
  pid,
  socket: `/tmp/rr-${pid}.sock`,
  token: 't',
  projectRoot: `/proj/${pid}`,
  worktreeRoot: null,
  appVersion: '0',
  apiVersion: 1,
  mode: 'dev',
  startedAt: pid,
  ...over,
});

describe('chooseInstance', () => {
  it('none: says so and suggests dev:bg (never launches)', () => {
    const r = chooseInstance(TWO_WINDOW_APP, [], { cwd: '/x' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/npm run dev:bg/);
  });

  it('the instance whose worktree root contains the cwd wins over others', () => {
    const a = inst(1, { worktreeRoot: '/work/a' });
    const b = inst(2, { worktreeRoot: '/work/b' });
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/b/apps/desktop' })).toEqual({
      ok: true,
      instance: b,
    });
  });

  it('project root contains the cwd too', () => {
    const a = inst(1, { projectRoot: '/proj/one' });
    const b = inst(2, { projectRoot: '/proj/two' });
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/proj/two/sketch' })).toEqual({
      ok: true,
      instance: b,
    });
  });

  it('a sibling directory with the same prefix does not match', () => {
    const a = inst(1, { worktreeRoot: '/work/a' });
    const b = inst(2, { worktreeRoot: '/work/ab' });
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/ab/x' })).toEqual({
      ok: true,
      instance: b,
    });
  });

  it('nested roots: the deepest one wins; a tie goes to the newest', () => {
    const outer = inst(1, { worktreeRoot: '/work' });
    const inner = inst(2, { worktreeRoot: '/work/sub' });
    expect(chooseInstance(TWO_WINDOW_APP, [outer, inner], { cwd: '/work/sub/x' })).toEqual({
      ok: true,
      instance: inner,
    });
    const old = inst(3, { worktreeRoot: '/w', startedAt: 1 });
    const fresh = inst(4, { worktreeRoot: '/w', startedAt: 9 });
    expect(chooseInstance(TWO_WINDOW_APP, [old, fresh], { cwd: '/w' })).toEqual({
      ok: true,
      instance: fresh,
    });
  });

  it('no match: the only instance is taken', () => {
    const a = inst(1);
    expect(chooseInstance(TWO_WINDOW_APP, [a], { cwd: '/elsewhere' })).toEqual({
      ok: true,
      instance: a,
    });
  });

  it('no match, several: an error listing them with pid / roots', () => {
    const r = chooseInstance(TWO_WINDOW_APP, [inst(1), inst(2, { worktreeRoot: '/work/b' })], {
      cwd: '/elsewhere',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain('1');
      expect(r.message).toContain('/work/b');
      expect(r.message).toMatch(/--instance/);
    }
  });

  it('cwd "/" (Claude Desktop): several are listed, never guessed, even one rooted at "/"', () => {
    const a = inst(1, { projectRoot: '/' });
    const b = inst(2, { projectRoot: '/' });
    for (const list of [
      [a, b],
      [a, inst(3)],
      [inst(3), inst(4)],
    ]) {
      const r = chooseInstance(TWO_WINDOW_APP, list, { cwd: '/' });
      expect(r.ok).toBe(false);
      if (!r.ok) for (const i of list) expect(r.message).toContain(`pid ${i.pid} `);
    }
    expect(chooseInstance(TWO_WINDOW_APP, [a], { cwd: '/' })).toEqual({
      ok: true,
      instance: a,
    });
  });

  it('--instance <pid> overrides the cwd', () => {
    const a = inst(1, { worktreeRoot: '/work/a' });
    const b = inst(2, { worktreeRoot: '/work/b' });
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/a', instance: '2' })).toEqual({
      ok: true,
      instance: b,
    });
  });

  it('--instance <path> picks by that path; unknown ones are errors', () => {
    const a = inst(1, { worktreeRoot: '/work/a' });
    const b = inst(2, { worktreeRoot: '/work/b' });
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/a', instance: '/work/b' })).toEqual(
      {
        ok: true,
        instance: b,
      },
    );
    expect(chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/a', instance: '99' }).ok).toBe(
      false,
    );
    expect(
      chooseInstance(TWO_WINDOW_APP, [a, b], { cwd: '/work/a', instance: '/nowhere' }).ok,
    ).toBe(false);
  });

  describe('an app without project / worktree roots', () => {
    const plain = (pid: number): ApiInstance => {
      const { projectRoot: _p, worktreeRoot: _w, ...rest } = inst(pid);
      return rest;
    };

    it('the only instance is taken, whatever the cwd', () => {
      const a = plain(1);
      expect(chooseInstance(ONE_WINDOW_APP, [a], { cwd: '/x' })).toEqual({ ok: true, instance: a });
    });

    it('several: listed without roots, never chosen by the cwd or a path', () => {
      const list = [plain(1), plain(2)];
      expect(chooseInstance(ONE_WINDOW_APP, list, { cwd: '/proj/1' })).toEqual({
        ok: false,
        message:
          'Several apps are running; choose one with --instance <pid>:\n  pid 1  dev\n  pid 2  dev',
      });
      expect(chooseInstance(ONE_WINDOW_APP, list, { cwd: '/', instance: '/proj/1' }).ok).toBe(
        false,
      );
      expect(chooseInstance(ONE_WINDOW_APP, list, { cwd: '/', instance: '2' })).toEqual({
        ok: true,
        instance: list[1],
      });
    });
  });

  it('a label is shown on one line, cut, and never breaks out of its quotes', () => {
    const shown = (label: string) => describeInstances([inst(1, { label })]);
    const line = (label: string) => `  pid 1  dev${label}  worktree -  project /proj/1`;
    expect(shown('left screen')).toBe(line('  "left screen"'));
    expect(shown(' a\n  pid 2\u2028\u202e\u0000b\t')).toBe(line('  "a pid 2 b"'));
    expect(shown('a"  pid 2')).toBe(line('  "a\\" pid 2"'));
    expect(shown('\u{1f4f7}'.repeat(61))).toBe(line(`  "${'\u{1f4f7}'.repeat(60)}…"`));
    expect(shown(' \n')).toBe(line(''));
  });

  it('the list shows both roots of an app that gives them', () => {
    expect(describeInstances([inst(1), inst(2, { worktreeRoot: '/work/b' })])).toBe(
      '  pid 1  dev  worktree -  project /proj/1\n  pid 2  dev  worktree /work/b  project /proj/2',
    );
  });
});
