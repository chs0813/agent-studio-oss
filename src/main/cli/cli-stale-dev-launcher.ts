import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEV_LAUNCHER_DIR } from './cli-install-constants'
import {
  buildWindowsForwarder,
  extractManagedUnixLauncherTarget,
  extractShellAssignment
} from './cli-dev-launcher'
import { quoteShell } from './cli-install-path-format'

const NAMES = ['orca', 'orca-dev']

/**
 * A dev run writes launchers into userData that name its own checkout's Electron and CLI. Once
 * that checkout is deleted they fail with "No such file", yet agents still find them first on
 * PATH. The installed app points any such launcher at the CLI it ships; live ones are left alone.
 */
export async function repairStaleDevLaunchers(args: {
  platform: NodeJS.Platform
  userDataPath: string
  bundledLauncherPath: string | null
}): Promise<string[]> {
  const bundled = args.bundledLauncherPath
  if (!bundled || !existsSync(bundled)) {
    return []
  }
  const repaired: string[] = []
  for (const name of NAMES) {
    const windows = args.platform === 'win32'
    const path = join(args.userDataPath, ...DEV_LAUNCHER_DIR, windows ? `${name}.cmd` : name)
    const content = await readFile(path, 'utf8').catch(() => null)
    if (!content || !isStale(content, windows)) {
      continue
    }
    await writeFile(path, windows ? buildWindowsForwarder(bundled) : unixForwarder(bundled), {
      encoding: 'utf8',
      mode: windows ? undefined : 0o755
    })
    repaired.push(path)
  }
  return repaired
}

function isStale(content: string, windows: boolean): boolean {
  if (windows) {
    const cli = /^set "CLI=([^"]+)"$/m.exec(content)?.[1]
    return cli !== undefined && !existsSync(cli.replaceAll('%%', '%'))
  }
  const cli = extractManagedUnixLauncherTarget(content)
  const electron = extractShellAssignment(content, 'ELECTRON')
  return cli !== null && (!existsSync(cli) || (electron !== null && !existsSync(electron)))
}

function unixForwarder(launcherPath: string): string {
  return `#!/usr/bin/env bash
# Written by the installed app: the dev build this launcher named no longer exists.
exec ${quoteShell(launcherPath)} "$@"
`
}
