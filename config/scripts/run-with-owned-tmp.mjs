import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { constants, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export async function runWithOwnedTmp(
  command,
  args,
  {
    cwd,
    env = process.env,
    // macOS system TMPDIR plus fixture suffixes can exceed the Unix socket path limit.
    tempParent = process.platform === 'darwin' ? '/tmp' : tmpdir(),
    stdio = 'inherit',
    graceMs = 10000,
    onSpawn = () => {},
    onBeforeCleanup = () => {}
  } = {}
) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    throw new Error('Use an executable or Node entrypoint for owned temporary commands on Windows')
  }
  const directory = mkdtempSync(join(realpathSync(tempParent), 'agent-studio-task-'))
  let child
  let timer
  let finished = false
  const cleanup = () => {
    if (finished) {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  }
  const signalChild = (signal) => {
    if (!child?.pid || finished) {
      return
    }
    try {
      if (process.platform === 'win32') {
        child.kill(signal)
      } else {
        process.kill(-child.pid, signal)
      }
    } catch (error) {
      if (error.code !== 'ESRCH') {
        throw error
      }
    }
  }
  const cancel = (signal) => {
    signalChild(signal)
    timer ??= setTimeout(() => signalChild('SIGKILL'), graceMs)
  }
  const interrupt = () => cancel('SIGINT')
  const terminate = () => cancel('SIGTERM')
  process.once('exit', cleanup)
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  try {
    const result = await new Promise((resolveExit, reject) => {
      child = spawn(command, args, {
        cwd,
        env: { ...env, TMPDIR: directory, TMP: directory, TEMP: directory },
        stdio,
        windowsHide: true,
        detached: process.platform !== 'win32'
      })
      child.once('error', reject)
      child.once('close', (code, signal) => resolveExit({ code, signal }))
      onSpawn(child, directory)
    })
    finished = true
    const remaining = existsSync(directory) ? readdirSync(directory) : []
    onBeforeCleanup(directory, remaining, result)
    return { ...result, directory, remaining }
  } catch (error) {
    if (child?.pid && !finished) {
      signalChild('SIGKILL')
      await new Promise((resolveExit) => child.once('close', resolveExit))
    }
    throw error
  } finally {
    finished = true
    clearTimeout(timer)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
    process.off('exit', cleanup)
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [command, ...args] = process.argv.slice(2)
  if (!command) {
    throw new Error('Usage: node run-with-owned-tmp.mjs <command> [arguments]')
  }
  const result = await runWithOwnedTmp(command, args)
  process.exitCode = result.code ?? 128 + (constants.signals[result.signal] ?? 15)
}
