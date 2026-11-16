import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
  win32
} from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertUserDataDirectoriesIdle } from './install-agent-studio-processes.mjs'

const require = createRequire(import.meta.url)
const productIdentity = require('../../product-identity.json')
const packageIdentity = require('../../package.json')
const RECEIPT_FILE = '.agent-studio-user-data-migration.json'
const EPHEMERAL_SINGLETON_ENTRIES = new Set(['SingletonCookie', 'SingletonLock', 'SingletonSocket'])

export function defaultUserDataPaths(
  platform = process.platform,
  env = process.env,
  home = homedir()
) {
  const root =
    platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? env.APPDATA
        : env.XDG_CONFIG_HOME || join(home, '.config')
  if (!root) {
    throw new Error('Unable to resolve the user-data root for this platform')
  }
  const joinPath = platform === 'win32' ? win32.join : join
  return {
    source: joinPath(root, productIdentity.legacyUserDataDirectoryName),
    target: joinPath(root, packageIdentity.name)
  }
}

function assertSafeMigrationPaths(source, target) {
  const sourcePath = resolve(source)
  const targetPath = resolve(target)
  if (!isAbsolute(source) || !isAbsolute(target)) {
    throw new Error('User-data migration paths must be absolute')
  }
  if (sourcePath === targetPath) {
    throw new Error('Source and target user-data paths must differ')
  }
  const nested = (parent, child) => {
    const suffix = relative(parent, child)
    return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  }
  if (nested(sourcePath, targetPath) || nested(targetPath, sourcePath)) {
    throw new Error('User-data migration paths must not contain one another')
  }
  if (
    [sourcePath, targetPath].some((path) => existsSync(path) && lstatSync(path).isSymbolicLink())
  ) {
    throw new Error('User-data migration roots must not be symbolic links')
  }
  if (targetPath === parse(targetPath).root || targetPath === resolve(homedir())) {
    throw new Error('Refusing an unsafe user-data migration target')
  }
  return { source: sourcePath, target: targetPath }
}

export function inspectUserDataMigration(options = {}) {
  const defaults = defaultUserDataPaths(options.platform, options.env, options.home)
  const paths = assertSafeMigrationPaths(
    options.source ?? defaults.source,
    options.target ?? defaults.target
  )
  return {
    ...paths,
    sourceExists: existsSync(paths.source),
    targetExists: existsSync(paths.target)
  }
}

export function migrateAgentStudioUserData(options = {}) {
  const inspection = inspectUserDataMigration(options)
  if (!inspection.sourceExists) {
    return { ...inspection, action: 'refused', reason: 'source_missing' }
  }
  // Why: never merge into a directory Electron or a previous attempt may already own;
  // preserving the legacy source is the rollback contract.
  if (inspection.targetExists) {
    return { ...inspection, action: 'refused', reason: 'target_exists' }
  }
  if (!options.apply) {
    return { ...inspection, action: 'ready', reason: null }
  }

  assertUserDataDirectoriesIdle([inspection.source])

  mkdirSync(dirname(inspection.target), { recursive: true })
  const temporaryTarget = join(
    dirname(inspection.target),
    `.${basename(inspection.target)}.migration-${process.pid}`
  )
  if (existsSync(temporaryTarget)) {
    return { ...inspection, action: 'refused', reason: 'temporary_target_exists' }
  }

  try {
    const skippedRuntimeEntries = []
    cpSync(inspection.source, temporaryTarget, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: true,
      filter: (sourcePath) => {
        const skipped =
          EPHEMERAL_SINGLETON_ENTRIES.has(basename(sourcePath)) || lstatSync(sourcePath).isSocket()
        if (skipped) {
          skippedRuntimeEntries.push(relative(inspection.source, sourcePath))
        }
        return !skipped
      }
    })
    const receipt = {
      schemaVersion: 2,
      source: inspection.source,
      target: inspection.target,
      copiedAt: (options.now ?? (() => new Date()))().toISOString(),
      sourcePreserved: true,
      skippedRuntimeEntries: skippedRuntimeEntries.sort()
    }
    writeFileSync(join(temporaryTarget, RECEIPT_FILE), `${JSON.stringify(receipt, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx'
    })
    assertUserDataDirectoriesIdle([inspection.source])
    if (existsSync(inspection.target)) {
      throw new Error('User-data target appeared during migration')
    }
    renameSync(temporaryTarget, inspection.target)
    return { ...inspection, targetExists: true, action: 'copied', reason: null, receipt }
  } catch (error) {
    // Why: this process created the uniquely named sibling and never removes either user-owned tree.
    rmSync(temporaryTarget, { recursive: true, force: true })
    throw error
  }
}

function readArg(argv, name) {
  const index = argv.indexOf(name)
  return index === -1 ? undefined : argv[index + 1]
}

function runCli(argv) {
  const defaults = defaultUserDataPaths()
  const result = migrateAgentStudioUserData({
    source: readArg(argv, '--source') ?? defaults.source,
    target: readArg(argv, '--target') ?? defaults.target,
    apply: argv.includes('--apply')
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (result.action === 'refused') {
    process.exitCode = 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
}

export function readUserDataMigrationReceipt(target) {
  return JSON.parse(readFileSync(join(target, RECEIPT_FILE), 'utf8'))
}
