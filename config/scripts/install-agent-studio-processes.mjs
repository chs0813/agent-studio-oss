import { execFileSync, spawnSync } from 'node:child_process'

export class UserDataDirectoryInUseError extends Error {}

export function assertUserDataDirectoriesIdle(paths, run = spawnSync) {
  for (const directory of paths) {
    const result = run('lsof', ['-t', '+D', directory], { encoding: 'utf8', timeout: 20000 })
    if (result.error || result.signal || ![0, 1].includes(result.status) || result.stderr?.trim()) {
      throw new Error('Cannot verify that the user-data directory is idle', { cause: result.error })
    }
    if (result.status === 0 || result.stdout?.trim()) {
      throw new UserDataDirectoryInUseError(
        'User-data directory is in use; close its application before migration'
      )
    }
  }
}

export function listRunningProcesses(applicationPaths, commands = { execFileSync, spawnSync }) {
  try {
    return commands.execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  } catch (psError) {
    if (applicationPaths.length === 0) {
      throw new Error('Cannot verify running applications without process enumeration', {
        cause: psError
      })
    }
    const lines = []
    for (const applicationPath of applicationPaths) {
      const pattern = `${applicationPath}/`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const result = commands.spawnSync('pgrep', ['-lf', pattern], { encoding: 'utf8' })
      if (result.error || result.signal || (result.status !== 0 && result.status !== 1)) {
        throw new Error('Cannot verify running applications: ps and pgrep failed', {
          cause: result.error ?? psError
        })
      }
      if (result.status === 1 && result.stderr?.trim()) {
        throw new Error('Cannot verify running applications: pgrep reported an error')
      }
      if (result.status === 0) {
        if (!result.stdout?.trim()) {
          throw new Error('Cannot verify running applications: pgrep returned no process data')
        }
        lines.push(result.stdout)
      }
    }
    return lines.join('\n')
  }
}

/**
 * Return only app bundles that own a running executable. Shell commands such
 * as `codesign /Applications/Agent Studio.app` merely mention the bundle as an
 * argument and must not block an otherwise safe replacement.
 */
export function findActiveApplicationPaths(processList, applicationPaths) {
  const commands = processList
    .split('\n')
    .map((line) => line.trim().replace(/^\d+\s+/, ''))
    .filter(Boolean)

  return applicationPaths.filter((applicationPath) =>
    commands.some((command) => command.startsWith(`${applicationPath}/`))
  )
}
