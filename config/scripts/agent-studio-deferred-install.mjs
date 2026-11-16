import { randomUUID } from 'node:crypto'
import { execFileSync, fork } from 'node:child_process'
import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import {
  assertMacAppBundleHash,
  findBuiltApp,
  hashMacAppBundle,
  installationApplicationPaths,
  installationUserDataPaths
} from './install-agent-studio-artifact.mjs'
import { assertPackagedAppFresh } from './install-agent-studio-freshness.mjs'
import {
  assertUserDataDirectoriesIdle,
  findActiveApplicationPaths,
  listRunningProcesses,
  UserDataDirectoryInUseError
} from './install-agent-studio-processes.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const filename = import.meta.filename
const stateDirectory = join(homedir(), 'Library', 'Caches', 'agent-studio', 'deferred-install')
const pendingName = 'pending.json'

export async function waitForDeferredInstall({ ready, verify, install, wait = delay }) {
  while (!(await ready())) {
    await wait(5000)
  }
  await verify()
  return install()
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid < 1) {
    throw new Error('安装任务的进程状态无法确认')
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') {
      return false
    }
    throw error
  }
}

export function claimDeferredInstall(directory, request, alive = processAlive) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, pendingName)
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  const job = { ...request, pid: process.pid, status: 'waiting' }
  writeFileSync(temporary, JSON.stringify(job), { mode: 0o600, flag: 'wx' })
  try {
    // Publish complete metadata atomically; concurrent submitters never read a half-written claim.
    linkSync(temporary, path)
    return { acquired: true, job }
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error
    }
    const existing = JSON.parse(readFileSync(path, 'utf8'))
    if (!alive(existing.pid)) {
      throw new Error('上次安装结果无法确认，请先核对安装日志；不会自动重试')
    }
    if (existing.sourceHash !== request.sourceHash || existing.root !== request.root) {
      throw new Error('已有另一构建的安装任务；不会替换或并行执行')
    }
    return { acquired: false, job: existing }
  } finally {
    unlinkSync(temporary)
  }
}

function writeReceipt(name, value) {
  const path = join(stateDirectory, name)
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, path)
}

function verifyRequest(request) {
  if (
    request.root !== root ||
    typeof request.sourceApp !== 'string' ||
    !/^[a-f0-9]{64}$/.test(request.sourceHash) ||
    typeof request.requestId !== 'string'
  ) {
    throw new Error('安装请求无效')
  }
  assertPackagedAppFresh({ root, sourceApp: request.sourceApp })
  assertMacAppBundleHash(request.sourceApp, request.sourceHash)
}

function applicationIdle(sourceApp) {
  const paths = [sourceApp, ...installationApplicationPaths('/Applications')]
  if (findActiveApplicationPaths(listRunningProcesses(paths), paths).length) {
    return false
  }
  try {
    assertUserDataDirectoriesIdle(installationUserDataPaths())
    return true
  } catch (error) {
    if (error instanceof UserDataDirectoryInUseError) {
      return false
    }
    throw error
  }
}

async function notifyParent(value) {
  if (process.send) {
    await new Promise((accept, reject) =>
      process.send(value, (error) => (error ? reject(error) : accept()))
    )
  }
  if (process.connected) {
    process.disconnect()
  }
}

async function runWorker(request) {
  verifyRequest(request)
  const claim = claimDeferredInstall(stateDirectory, request)
  if (!claim.acquired) {
    await notifyParent({ accepted: true, alreadyQueued: true, job: claim.job })
    return
  }
  const job = claim.job
  try {
    await notifyParent({ accepted: true, job })
    await waitForDeferredInstall({
      ready: () => applicationIdle(request.sourceApp),
      verify: () => verifyRequest(request),
      install: () => {
        job.status = 'installing'
        writeReceipt(pendingName, job)
        execFileSync(
          process.execPath,
          [join(root, 'config', 'scripts', 'install-agent-studio-local.mjs')],
          {
            cwd: root,
            env: {
              ...process.env,
              ORCA_MAC_APP_SOURCE: request.sourceApp,
              ORCA_MAC_APP_EXPECTED_HASH: request.sourceHash
            },
            stdio: 'inherit'
          }
        )
      }
    })
    job.status = 'installed'
  } catch (error) {
    job.status = 'failed'
    job.error = error.message
    throw error
  } finally {
    writeReceipt('last-result.json', { ...job, finishedAt: new Date().toISOString() })
    unlinkSync(join(stateDirectory, pendingName))
  }
}

async function submit() {
  const sourceApp = process.env.ORCA_MAC_APP_SOURCE
    ? resolve(process.env.ORCA_MAC_APP_SOURCE)
    : findBuiltApp(root)
  assertPackagedAppFresh({ root, sourceApp })
  const request = {
    root,
    sourceApp,
    sourceHash: hashMacAppBundle(sourceApp),
    requestId: randomUUID(),
    submittedAt: new Date().toISOString()
  }
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 })
  const logPath = join(stateDirectory, 'install.log')
  const log = openSync(logPath, 'a', 0o600)
  let child
  try {
    child = fork(filename, ['--worker', JSON.stringify(request)], {
      detached: true,
      stdio: ['ignore', log, log, 'ipc']
    })
  } finally {
    closeSync(log)
  }
  child.unref()
  const response = await new Promise((accept, reject) => {
    const timer = setTimeout(() => {
      if (child.connected) {
        child.disconnect()
      }
      reject(
        new Error(`原提交任务可能继续等待并安装；提交回执无法确认，请查看 ${logPath}，不要重复提交`)
      )
    }, 10_000)
    child.once('message', (value) => {
      clearTimeout(timer)
      accept(value)
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`安装提交进程退出 (${code})，请查看 ${logPath}`))
    })
  })
  if (child.connected) {
    child.disconnect()
  }
  console.log(
    JSON.stringify(
      { ...response, logPath, resultPath: join(stateDirectory, 'last-result.json') },
      null,
      2
    )
  )
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      'Usage: scripts/agent-studio-deferred-install.sh --submit\n等待应用和原用户数据目录空闲后，复用现有安装器；不会强制结束任务或自动打开窗口。'
    )
    return
  }
  if (process.platform !== 'darwin') {
    throw new Error('此入口用于 macOS Agent Studio 本地安装')
  }
  if (args.length === 1 && args[0] === '--submit') {
    return submit()
  }
  if (args.length === 2 && args[0] === '--worker' && process.send) {
    return runWorker(JSON.parse(args[1]))
  }
  throw new Error('用法：scripts/agent-studio-deferred-install.sh --submit')
}

if (process.argv[1] && resolve(process.argv[1]) === filename) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
