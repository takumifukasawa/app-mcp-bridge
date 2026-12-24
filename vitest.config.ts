import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: [
      // the example imports the package and Electron by name, as an app does
      { find: /^app-mcp-bridge\/(\w+)$/, replacement: resolve(root, 'src/$1/index.ts') },
      {
        find: /^electron$/,
        replacement: resolve(root, 'examples/one-window/testing/fake-electron.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'examples/**/*.test.ts'],
    maxWorkers: 4,
    passWithNoTests: false,
  },
});
