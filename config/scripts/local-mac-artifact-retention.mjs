import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'

const STATE_NAME = '.agent-studio-local-artifacts.json'
const VERSION_PATTERN = /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+$/

function artifactNames(version) {
  return ['Agent Studio', 'Agent-Studio', 'agent-studio', 'Orca'].flatMap((product) =>
    ['arm64', 'x64'].flatMap((arch) => {
      const name = `${product}-${version}-${arch}-mac.zip`
      return [name, `${name}.blockmap`]
    })
  )
}

function signature(path) {
  let stat
  try {
    stat = lstatSync(path)
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return null
  }
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]
}

function unchanged(path, expected) {
  return JSON.stringify(signature(path)) === JSON.stringify(expected)
}

function assertDirectory(path) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== resolve(path)) {
    throw new Error('Artifact directory must be a local directory, not a symlink')
  }
}

export function snapshotLocalMacArtifacts(root) {
  const directory = join(resolve(root), 'dist')
  if (!existsSync(directory)) {
    return {}
  }
  assertDirectory(directory)
  return Object.fromEntries(
    readdirSync(directory)
      .filter((name) => name.endsWith('.zip') || name.endsWith('.zip.blockmap'))
      .map((name) => [name, signature(join(directory, name))])
  )
}

function readState(path) {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw new Error('Retention state cannot be a symlink')
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error
    }
  }
  if (!existsSync(path)) {
    return { schemaVersion: 1, builds: [], pinnedVersions: [], pendingVersions: [] }
  }
  if (!signature(path)) {
    throw new Error('Retention state must be a regular file')
  }
  const state = JSON.parse(readFileSync(path, 'utf8'))
  if (
    state.schemaVersion !== 1 ||
    !Array.isArray(state.builds) ||
    !Array.isArray(state.pinnedVersions) ||
    !Array.isArray(state.pendingVersions) ||
    [...state.pinnedVersions, ...state.pendingVersions].some(
      (version) => typeof version !== 'string' || !VERSION_PATTERN.test(version)
    ) ||
    new Set(state.builds.map((build) => build.version)).size !== state.builds.length
  ) {
    throw new Error('Invalid local artifact retention state')
  }
  for (const build of state.builds) {
    if (
      !VERSION_PATTERN.test(build.version) ||
      !Number.isFinite(build.createdAt) ||
      !build.files ||
      typeof build.files !== 'object' ||
      Array.isArray(build.files) ||
      Object.entries(build.files).some(
        ([name, value]) =>
          basename(name) !== name ||
          !artifactNames(build.version).includes(name) ||
          !Array.isArray(value) ||
          value.length !== 5 ||
          value.some((part) => !Number.isFinite(part))
      )
    ) {
      throw new Error('Invalid managed local build receipt')
    }
  }
  return state
}

function readAppVersion(app) {
  const plist = join(app, 'Contents', 'Info.plist')
  if (!existsSync(plist)) {
    if (existsSync(app)) {
      throw new Error(`Cannot verify app version: missing Info.plist in ${app}`)
    }
    return null
  }
  const result = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleVersion', plist], {
    encoding: 'utf8',
    timeout: 10000
  })
  if (result.error || result.signal || result.status !== 0 || !result.stdout?.trim()) {
    throw new Error(`Cannot verify app version: ${app}`)
  }
  return result.stdout.trim()
}

export function findLocalArtifactConsumers(paths, run = spawnSync) {
  if (paths.length === 0) {
    return []
  }
  const handles = run('lsof', ['-nP', '-F', 'n', '--', ...paths], {
    encoding: 'utf8',
    timeout: 10000
  })
  const processes = run('ps', ['-axo', 'pid=,command='], {
    encoding: 'utf8',
    timeout: 10000
  })
  if (
    handles.error ||
    handles.signal ||
    ![0, 1].includes(handles.status) ||
    handles.stderr?.trim() ||
    (handles.status === 1 && handles.stdout?.trim()) ||
    processes.error ||
    processes.signal ||
    processes.status !== 0 ||
    processes.stderr?.trim() ||
    !processes.stdout?.trim()
  ) {
    throw new Error('Cannot verify local artifact consumers; retaining all artifacts')
  }
  const openPaths = handles.stdout.split('\n').filter((line) => line.startsWith('n'))
  return paths.filter(
    (path) =>
      openPaths.some((line) => line === `n${path}` || line === `n${path} (deleted)`) ||
      processes.stdout.includes(path)
  )
}

function saveState(path, state) {
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    if (existsSync(path) && !signature(path)) {
      throw new Error('Retention state replaced by a symlink')
    }
    renameSync(temporary, path)
  } finally {
    if (existsSync(temporary)) {
      unlinkSync(temporary)
    }
  }
}

export function retainLocalMacArtifacts({
  root,
  buildVersion,
  beforeBuild,
  installedApp = '/Applications/Agent Studio.app',
  readVersion = readAppVersion,
  findConsumers = findLocalArtifactConsumers,
  now = Date.now(),
  log = console.log
}) {
  const directory = join(resolve(root), 'dist')
  const statePath = join(directory, STATE_NAME)
  const lockPath = `${statePath}.lock`
  const removed = []
  let lock
  try {
    if (!existsSync(directory)) {
      return { removed, unmanaged: [], skipped: 'No dist directory' }
    }
    assertDirectory(directory)
    lock = openSync(lockPath, 'wx', 0o600)
    const state = readState(statePath)
    const installedVersion = readVersion(installedApp)
    if (state.installedVersion && state.installedVersion !== installedVersion && installedVersion) {
      state.previousInstalledVersion = state.installedVersion
    }
    state.installedVersion = installedVersion
    const appVersions = ['mac-arm64', 'mac', ''].flatMap((folder) =>
      ['Agent Studio.app', 'Orca.app'].map((app) => readVersion(join(directory, folder, app)))
    )
    if (buildVersion) {
      if (!VERSION_PATTERN.test(buildVersion) || !beforeBuild) {
        throw new Error('Build registration requires a valid version and a pre-build snapshot')
      }
      const files = Object.fromEntries(
        artifactNames(buildVersion)
          .map((name) => [name, signature(join(directory, name))])
          .filter(
            ([name, value]) => value && JSON.stringify(beforeBuild[name]) !== JSON.stringify(value)
          )
      )
      if (Object.keys(files).some((name) => name.endsWith('.zip'))) {
        state.builds = state.builds.filter((build) => build.version !== buildVersion)
        state.builds.push({ version: buildVersion, createdAt: now, files })
      }
    }
    const managed = new Set(state.builds.flatMap((build) => Object.keys(build.files)))
    const unmanaged = readdirSync(directory).filter(
      (name) => (name.endsWith('.zip') || name.endsWith('.zip.blockmap')) && !managed.has(name)
    )
    const manifestPath = join(directory, 'latest-mac.yml')
    if (existsSync(manifestPath) && !signature(manifestPath)) {
      throw new Error('Update manifest must be a regular file')
    }
    const manifest = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : ''
    const retainedVersions = new Set([
      installedVersion,
      state.previousInstalledVersion,
      ...appVersions,
      ...state.pinnedVersions,
      ...state.pendingVersions,
      ...state.builds
        .toSorted((left, right) => right.createdAt - left.createdAt)
        .slice(0, 2)
        .map((build) => build.version)
    ])
    const eligible = state.builds.filter(
      (build) =>
        !retainedVersions.has(build.version) &&
        !manifest.includes(build.version) &&
        Object.entries(build.files).every(([name, value]) =>
          unchanged(join(directory, name), value)
        )
    )
    saveState(statePath, state)
    const busy = new Set(
      findConsumers(
        eligible.flatMap((build) => Object.keys(build.files).map((name) => join(directory, name)))
      )
    )
    for (const build of eligible) {
      if (Object.keys(build.files).some((name) => busy.has(join(directory, name)))) {
        continue
      }
      if (
        !Object.entries(build.files).every(([name, value]) =>
          unchanged(join(directory, name), value)
        )
      ) {
        continue
      }
      for (const [name, value] of Object.entries(build.files)) {
        const path = join(directory, name)
        if (!unchanged(path, value)) {
          throw new Error('Artifact changed before deletion')
        }
        unlinkSync(path)
        removed.push(path)
      }
      state.builds = state.builds.filter((entry) => entry !== build)
    }
    saveState(statePath, state)
    log(`[local artifacts] removed=${removed.length}, unmanaged retained=${unmanaged.length}`)
    return { removed, unmanaged }
  } catch (error) {
    log(`[local artifacts] cleanup skipped: ${error.message}`)
    return { removed, skipped: error.message }
  } finally {
    if (lock !== undefined) {
      closeSync(lock)
      unlinkSync(lockPath)
    }
  }
}

export function runLocalMacArtifactBuild(options, build) {
  let beforeBuild
  try {
    beforeBuild = snapshotLocalMacArtifacts(options.root)
  } catch (error) {
    const log = options.log ?? console.log
    log(`[local artifacts] snapshot unavailable: ${error.message}`)
  }
  const complete = (result) => {
    if (beforeBuild) {
      retainLocalMacArtifacts({ ...options, beforeBuild })
    }
    return result
  }
  const result = build()
  return result && typeof result.then === 'function' ? result.then(complete) : complete(result)
}
