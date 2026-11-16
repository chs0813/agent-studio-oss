import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runLocalMacArtifactBuild } from './local-mac-artifact-retention.mjs'
import { runWithOwnedTmp } from './run-with-owned-tmp.mjs'

export function createLocalBuildVersion(baseVersion, timestamp, commit) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(baseVersion)) {
    throw new Error(`Package version is not valid semver: ${baseVersion}`)
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new Error('Local build timestamp is invalid.')
  }
  const sanitizedCommit = commit.replace(/[^0-9A-Za-z-]/g, '').slice(0, 12)
  if (!sanitizedCommit) {
    throw new Error('Git commit identity is empty.')
  }
  const suffix = `local.${timestamp}.${sanitizedCommit}`
  return baseVersion.includes('-') ? `${baseVersion}.${suffix}` : `${baseVersion}-${suffix}`
}

export function getLocalBuildIdentity() {
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  return {
    commit,
    version: createLocalBuildVersion(packageJson.version, Date.now(), commit)
  }
}

export function resolveLocalMacBuilderArchFlag(arch) {
  if (arch === 'arm64') {
    return '--arm64'
  }
  if (arch === 'x64') {
    return '--x64'
  }
  throw new Error(`Unsupported local macOS build architecture: ${arch}`)
}

export function createLocalMacBuilderArgs(arch) {
  return [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--mac',
    'dmg',
    'zip',
    resolveLocalMacBuilderArchFlag(arch)
  ]
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const identity = getLocalBuildIdentity()
  console.log(`[build:mac] local update version ${identity.version}`)
  // Why: release packaging is dual-arch, but a local build only installs native modules for its host.
  await runLocalMacArtifactBuild(
    { root: resolve('.'), buildVersion: identity.version },
    async () => {
      if (process.platform !== 'darwin') {
        throw new Error('Local macOS packaging must run on macOS')
      }
      const result = await runWithOwnedTmp('pnpm', createLocalMacBuilderArgs(process.arch), {
        env: {
          ...process.env,
          ORCA_BUILD_COMMIT: identity.commit,
          ORCA_LOCAL_BUILD_VERSION: identity.version
        },
        stdio: 'inherit'
      })
      if (result.code !== 0) {
        throw new Error(`Local macOS packaging failed: ${result.signal ?? result.code}`)
      }
    }
  )
}
