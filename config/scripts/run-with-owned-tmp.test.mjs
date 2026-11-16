import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runWithOwnedTmp } from './run-with-owned-tmp.mjs'

const projectRoot = realpathSync(join(import.meta.dirname, '../..'))
const vitestNode = join(projectRoot, 'node_modules/vitest/dist/node.js')

async function waitForFile(path, child) {
  const deadline = Date.now() + 10000
  while (!existsSync(path)) {
    if (Date.now() > deadline || child.exitCode !== null || child.signalCode !== null) {
      throw new Error('Bounded fixture did not become ready')
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 20))
  }
}

function killFixtureGroup(pid) {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    if (error.code !== 'ESRCH') {
      throw error
    }
  }
}

describe('owned task TMPDIR and Vitest shutdown', () => {
  let root

  beforeEach(() => {
    root = mkdtempSync(join(realpathSync(tmpdir()), 'studio-owned-tmp-fixture-'))
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function prepareVitest(mode) {
    const fixture = join(root, mode)
    mkdirSync(fixture)
    const ready = join(fixture, 'ready')
    const cancelled = join(fixture, 'cancel')
    const observations = join(fixture, 'observations.json')
    writeFileSync(join(fixture, 'dependency.ts'), 'export const meaning: number = 42\n')
    writeFileSync(
      join(fixture, 'owned.test.ts'),
      `
      import { it, expect } from ${JSON.stringify(join(projectRoot, 'node_modules/vitest/dist/index.js'))}
      import { writeFileSync } from 'node:fs'
      import { meaning } from './dependency'
      it('bounded real transform', async () => {
        writeFileSync(${JSON.stringify(ready)}, 'ready')
        await new Promise(resolve => setTimeout(resolve, ${mode === 'normal' ? 20 : 750}))
        expect(meaning).toBe(42)
      })
    `
    )
    const driver = join(fixture, 'driver.mjs')
    writeFileSync(
      driver,
      `
      import { createVitest } from ${JSON.stringify(vitestNode)}
      import { existsSync, writeFileSync } from 'node:fs'
      const ctx = await createVitest('test', {
        root: ${JSON.stringify(fixture)}, config: false, watch: false, run: true,
        include: ['owned.test.ts'], maxWorkers: 1, fileParallelism: false, reporters: ['dot']
      })
      const paths = [...ctx.projects.map(project => project.tmpDir), ctx.coreWorkspaceProject?.tmpDir]
        .filter(Boolean)
      let cancellation
      const poll = ${
        mode === 'cancel'
          ? `setInterval(() => {
        if (existsSync(${JSON.stringify(cancelled)})) {
          clearInterval(poll)
          cancellation = ctx.cancelCurrentRun('keyboard-input')
        }
      }, 10)`
          : 'null'
      }
      await ctx.start()
      clearInterval(poll)
      if (cancellation) await cancellation
      await ctx.close()
      writeFileSync(${JSON.stringify(observations)}, JSON.stringify({
        version: '4.1.11', paths, afterCloseExist: paths.map(path => existsSync(path)),
        cancelled: Boolean(cancellation)
      }))
    `
    )
    return { driver, ready, cancelled, observations }
  }

  for (const mode of ['normal', 'cancel']) {
    it(`observes upstream project cleanup on ${mode} completion before the owner removes TMPDIR`, async () => {
      const fixture = prepareVitest(mode)
      let cancelRequest
      const result = await runWithOwnedTmp(process.execPath, [fixture.driver], {
        tempParent: root,
        stdio: 'pipe',
        onSpawn(child) {
          child.stdout.resume()
          child.stderr.resume()
          if (mode === 'cancel') {
            cancelRequest = waitForFile(fixture.ready, child).then(() => {
              writeFileSync(fixture.cancelled, 'cancel requested')
            })
          }
        }
      })
      await cancelRequest
      expect(mode === 'normal' ? [0] : [0, 1]).toContain(result.code)
      const observed = JSON.parse(readFileSync(fixture.observations, 'utf8'))
      expect(observed.paths.length).toBeGreaterThan(0)
      expect(observed.paths.every((path) => path.startsWith(`${result.directory}/`))).toBe(true)
      expect(observed.afterCloseExist.every((value) => value === false)).toBe(true)
      expect(observed.cancelled).toBe(mode === 'cancel')
      expect(result.remaining).toEqual([])
      expect(existsSync(result.directory)).toBe(false)
    }, 20000)
  }

  it.skipIf(process.platform !== 'darwin')(
    'keeps the default task root short enough for nested Unix sockets',
    async () => {
      const result = await runWithOwnedTmp(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import { join } from 'node:path'
      import { mkdtempSync } from 'node:fs'
      import { createServer } from 'node:net'
      const fixture = mkdtempSync(join(process.env.TMPDIR, 'orca-relay-incumbent-'))
      const socket = join(fixture, 'relay-endpoint.sock')
      if (Buffer.byteLength(socket) >= 104) process.exit(8)
      const server = createServer()
      server.on('error', () => process.exit(9))
      server.listen(socket, () => server.close())
    `
        ],
        { stdio: 'pipe' }
      )
      expect(result.code).toBe(0)
      expect(existsSync(result.directory)).toBe(false)
    }
  )

  it('isolates TMPDIR/TMP/TEMP and removes only its own temporary root after failure', async () => {
    const neighbor = join(root, 'other-task')
    mkdirSync(neighbor)
    writeFileSync(join(neighbor, 'keep'), 'another owner')
    const result = await runWithOwnedTmp(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { writeFileSync } from 'node:fs'
      if (process.env.TMP !== process.env.TMPDIR || process.env.TEMP !== process.env.TMPDIR) process.exit(7)
      writeFileSync(process.env.TMPDIR + '/owned', 'temporary')
      process.exit(3)
    `
      ],
      { tempParent: root, stdio: 'pipe' }
    )
    expect(result.code).toBe(3)
    expect(result.remaining).toEqual(['owned'])
    expect(existsSync(result.directory)).toBe(false)
    expect(readFileSync(join(neighbor, 'keep'), 'utf8')).toBe('another owner')
  })

  it.skipIf(process.platform === 'win32').each([
    ['SIGINT', 130],
    ['SIGTERM', 143]
  ])(
    'the actual wrapper entry handles %s before cleaning its owned worker directory',
    async (signal, exitCode) => {
      const ready = join(root, 'signal-ready.json')
      const worker = join(root, 'signal-worker.cjs')
      writeFileSync(
        worker,
        `
      require('node:fs').writeFileSync(${JSON.stringify(ready)}, JSON.stringify({ pid: process.pid, directory: process.env.TMPDIR }))
      setInterval(() => {}, 1000)
    `
      )
      const helper = fileURLToPath(new URL('./run-with-owned-tmp.mjs', import.meta.url))
      const owner = spawn(process.execPath, [helper, process.execPath, worker], {
        env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
        stdio: 'ignore'
      })
      let childInfo
      try {
        await waitForFile(ready, owner)
        childInfo = JSON.parse(readFileSync(ready, 'utf8'))
        const exited = new Promise((resolveExit) => owner.once('close', resolveExit))
        owner.kill(signal)
        expect(await exited).toBe(exitCode)
        expect(existsSync(childInfo.directory)).toBe(false)
      } finally {
        owner.kill('SIGKILL')
        if (childInfo) {
          killFixtureGroup(childInfo.pid)
        }
      }
    },
    20000
  )

  it.skipIf(process.platform === 'win32')(
    'cleans a real Vitest transform tree after its child is forcibly interrupted',
    async () => {
      const fixture = prepareVitest('interrupted')
      let interrupt
      const result = await runWithOwnedTmp(process.execPath, [fixture.driver], {
        tempParent: root,
        stdio: 'pipe',
        onSpawn(child) {
          child.stdout.resume()
          child.stderr.resume()
          interrupt = waitForFile(fixture.ready, child).then(() =>
            process.kill(-child.pid, 'SIGKILL')
          )
        }
      })
      await interrupt
      expect(result.signal).toBe('SIGKILL')
      expect(result.remaining.length).toBeGreaterThan(0)
      expect(existsSync(result.directory)).toBe(false)
      expect(existsSync(fixture.observations)).toBe(false)
    },
    20000
  )

  it.skipIf(process.platform === 'win32')(
    'cannot promise exit cleanup after the owning wrapper itself receives SIGKILL',
    async () => {
      const record = join(root, 'spawned.json')
      const helper = fileURLToPath(new URL('./run-with-owned-tmp.mjs', import.meta.url))
      const owner = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import { runWithOwnedTmp } from ${JSON.stringify(helper)}
      import { writeFileSync } from 'node:fs'
      await runWithOwnedTmp(process.execPath, ['-e', "require('node:fs').writeFileSync(process.env.TMPDIR + '/owned', 'temporary'); setInterval(() => {}, 1000)"], {
        tempParent: ${JSON.stringify(root)}, stdio: 'ignore',
        onSpawn(child, directory) { writeFileSync(${JSON.stringify(record)}, JSON.stringify({ pid: child.pid, directory })) }
      })
    `
        ],
        { stdio: 'ignore' }
      )
      let childInfo
      try {
        await waitForFile(record, owner)
        childInfo = JSON.parse(readFileSync(record, 'utf8'))
        await waitForFile(join(childInfo.directory, 'owned'), owner)
        const exited = new Promise((resolveExit) => owner.once('exit', resolveExit))
        owner.kill('SIGKILL')
        await exited
        expect(existsSync(childInfo.directory)).toBe(true)
      } finally {
        owner.kill('SIGKILL')
        if (childInfo) {
          killFixtureGroup(childInfo.pid)
        }
      }
    },
    20000
  )
})
