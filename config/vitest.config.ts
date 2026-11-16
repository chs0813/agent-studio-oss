import { resolve } from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'
import TimingSequencer from './scripts/ci-unit-sequencer.mjs'

// These built-in node:test suites run through test:node before Vitest.
const nodeTestFiles = [
  'config/scripts/easel-music-retirement.test.mjs',
  'config/scripts/easel-panel-bridge.test.mjs',
  'config/scripts/n8n-owned-process-metrics.test.mjs',
  'tests/tools/audit-orca-upstream.test.mjs',
  'tests/tools/easel-workflow-artifact-refs.test.mjs',
  'tests/tools/easel-n8n-consumer.test.mjs',
  'tests/tools/easel-workflow-consumer-selection.test.mjs'
]

const hostTestWorkerOptions =
  process.platform === 'darwin'
    ? { maxWorkers: 2 }
    : process.platform === 'win32'
      ? { maxWorkers: 4 }
      : {}

export default defineConfig({
  define: {
    ORCA_FEATURE_WALL_ENABLED: 'true'
  },
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@': resolve('src/renderer/src'),
      '@orca-cloud/relay-contract': resolve('cloud/packages/relay-contract/src/index.ts')
    }
  },
  test: {
    environment: 'node',
    ...(process.env.ORCA_BALANCE_UNIT_SHARDS === '1'
      ? { sequence: { sequencer: TimingSequencer } }
      : {}),
    // Why: Node 26's undefined Web Storage globals prevent Vitest from installing happy-dom's.
    // Why --expose-gc: retention tests need a deterministic collection point to measure what a queue really holds.
    execArgv: ['--no-experimental-webstorage', '--expose-gc'],
    // Why: happy-dom drops MutationObserver callbacks on GC; keep them alive like a browser does.
    setupFiles: [
      resolve('config/scripts/vitest-clean-runtime-env.ts'),
      resolve('config/scripts/happy-dom-offscreen-canvas.ts'),
      resolve('config/scripts/happy-dom-mutation-observer-retention.ts'),
      resolve('config/scripts/vitest-host-ports-setup.ts'),
      resolve('config/scripts/vitest-default-locale.ts')
    ],
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'config/scripts/**/*.test.ts',
      'config/scripts/**/*.test.mjs',
      'tests/tools/**/*.test.mjs',
      'tests/e2e/**/*.unit.test.ts'
    ],
    // Runtime-owned Claude worktrees are deliberately preserved under .claude/
    // for other agents. They are not source roots for this checkout and can be
    // on a different revision, so never let a recursive Vitest include turn
    // them into duplicate or stale test suites.
    exclude: [...configDefaults.exclude, '.claude/**', ...nodeTestFiles],
    // Why: the full suite runs heavy TS transforms plus real git/http fixtures;
    // the Vitest 5s defaults are too tight for the slowest integration cases.
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // Why: global teardown kills orphaned watcher/PTY child processes that survive
    // individual test afterEach cleanup, preventing host-process hangs on exit.
    // @ts-expect-error globalTeardown is not yet in the vitest/config type stub.
    globalTeardown: './vitest-global-teardown.ts',
    // Why: real Electron/Git child processes multiply worker load on macOS;
    // Windows also needs a startup cap. Linux keeps Vitest's default parallelism.
    ...hostTestWorkerOptions
  }
})
