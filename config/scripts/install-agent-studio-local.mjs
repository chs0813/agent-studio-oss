import { existsSync, renameSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertMacAppBundleHash,
  hashMacAppBundle,
  findBuiltApp,
  installationApplicationPaths,
  installationUserDataPaths
} from './install-agent-studio-artifact.mjs'
import { assertPackagedAppFresh } from './install-agent-studio-freshness.mjs'
import { retainLocalMacArtifacts } from './local-mac-artifact-retention.mjs'
import {
  assertUserDataDirectoriesIdle,
  findActiveApplicationPaths,
  listRunningProcesses
} from './install-agent-studio-processes.mjs'
import { moveAppBundleToDisabledTrash, replaceAppBundle } from './install-agent-studio-rollback.mjs'

const projectRoot = fileURLToPath(new URL('../..', import.meta.url))
const applicationsDir = '/Applications'
const canonicalApp = join(applicationsDir, 'Agent Studio.app')
const stagingApp = join(applicationsDir, '.Agent Studio.app.installing')

function trash(path) {
  console.log(`移入废纸篓：${path}`)
  execFileSync('/usr/bin/trash', [path], { stdio: 'inherit' })
}

function unregisterApplication(path) {
  try {
    execFileSync(
      '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
      ['-u', path],
      { stdio: 'ignore' }
    )
  } catch {
    console.warn(`LaunchServices 注销失败，将继续安装并保留可恢复回滚：${path}`)
  }
}

function trashApplication(path) {
  unregisterApplication(path)
  const disabledPath = moveAppBundleToDisabledTrash(path, {
    nowMs: Date.now(),
    exists: existsSync,
    rename: renameSync,
    trash
  })
  console.log(`可恢复回滚已禁用 App 扫描：${disabledPath}`)
}

/**
 * Enumerate running processes as `pid command` lines.
 *
 * Why there is a fallback at all: `/bin/ps` is blocked at the OS level on this machine — every
 * caller gets `operation not permitted`, including with the sandbox lifted. The installer's one
 * safety gate lives here, so without a fallback it cannot run at all, and the temptation becomes
 * skipping the check. `pgrep -lf` returns the same line shape, and it is broader rather than
 * narrower (it matches anywhere in the command line), so `findActiveApplicationPaths`'s
 * `startsWith` filter still does the pruning and a mere mention of the bundle as an argument is
 * still ignored.
 *
 * Why both failing throws instead of returning an empty list: an empty list means "nothing is
 * running", which is exactly the conclusion that makes an overwrite safe. Returning it because
 * enumeration failed would turn a blind spot into permission — the one failure mode this function
 * exists to prevent.
 */
function assertNotRunning(paths) {
  const processes = listRunningProcesses(paths)
  const active = findActiveApplicationPaths(processes, paths)
  if (active.length > 0) {
    throw new Error(`目标应用仍在运行，请先退出后再覆盖安装：\n${active.join('\n')}`)
  }
}

const sourceApp = process.env.ORCA_MAC_APP_SOURCE
  ? resolve(process.env.ORCA_MAC_APP_SOURCE)
  : findBuiltApp(projectRoot)
if (!existsSync(sourceApp)) {
  throw new Error(`构建产物不存在：${sourceApp}`)
}
assertPackagedAppFresh({ root: projectRoot, sourceApp })
const expectedBundleHash = process.env.ORCA_MAC_APP_EXPECTED_HASH ?? hashMacAppBundle(sourceApp)

const duplicatePaths = installationApplicationPaths(applicationsDir).filter(
  (path) => path !== canonicalApp
)

assertNotRunning([sourceApp, canonicalApp, ...duplicatePaths])
if (existsSync(stagingApp)) {
  rmSync(stagingApp, { recursive: true, force: true })
}

console.log(`当前构建产物：${sourceApp}`)
console.log(`唯一安装路径：${canonicalApp}`)
execFileSync('/usr/bin/ditto', [sourceApp, stagingApp], { stdio: 'inherit' })
assertMacAppBundleHash(stagingApp, expectedBundleHash)

assertNotRunning([sourceApp, canonicalApp, stagingApp, ...duplicatePaths])
assertUserDataDirectoriesIdle(installationUserDataPaths())
unregisterApplication(canonicalApp)
replaceAppBundle(canonicalApp, stagingApp, {
  nowMs: Date.now(),
  exists: existsSync,
  rename: renameSync,
  trash
})
for (const path of duplicatePaths) {
  if (existsSync(path)) {
    trashApplication(path)
  }
}

execFileSync(
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
  ['-f', canonicalApp],
  { stdio: 'ignore' }
)

console.log('安装完成：只保留 /Applications/Agent Studio.app；Computer Use 作为主应用内置资源。')
retainLocalMacArtifacts({ root: projectRoot, installedApp: canonicalApp })
