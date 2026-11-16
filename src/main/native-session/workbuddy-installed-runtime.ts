import { homedir } from 'node:os'
import { access } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { runProcess } from '../../shared/child-process/run-process'
import { resolveWorkBuddyRuntime, type WorkBuddyRuntime } from './workbuddy-runtime'

type WorkBuddyInstallation = { resourcesPath: string; executablePath: string }

export async function resolveInstalledWorkBuddyRuntime(
  options: {
    installations?: readonly WorkBuddyInstallation[]
    homePath?: string
    platform?: NodeJS.Platform
  } = {}
): Promise<WorkBuddyRuntime> {
  const homePath = options.homePath ?? homedir()
  const platform = options.platform ?? process.platform
  // Only the installed macOS layout is verified; other hosts supply original package paths.
  const installations =
    options.installations ??
    (platform === 'darwin'
      ? [join(homePath, 'Applications', 'WorkBuddy AI.app'), '/Applications/WorkBuddy AI.app'].map(
          (appPath) => ({ appPath })
        )
      : [])
  for (const installation of installations) {
    try {
      const paths =
        'appPath' in installation
          ? await resolveMacWorkBuddyInstallation(installation.appPath)
          : installation
      return await resolveWorkBuddyRuntime({ ...paths, homePath })
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error
      }
    }
  }
  throw new Error('workbuddy_original_installation_unavailable')
}

async function resolveMacWorkBuddyInstallation(appPath: string): Promise<WorkBuddyInstallation> {
  const infoPath = join(appPath, 'Contents', 'Info.plist')
  await access(infoPath)
  const result = await runProcess({
    program: '/usr/bin/plutil',
    args: ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', infoPath],
    timeoutMs: 5000,
    maxOutputBytes: 4096
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    throw new Error('workbuddy_original_bundle_metadata_unavailable')
  }
  const executable = result.stdout.trim()
  if (!executable || basename(executable) !== executable) {
    throw new Error('workbuddy_original_bundle_metadata_invalid')
  }
  return {
    resourcesPath: join(appPath, 'Contents', 'Resources'),
    executablePath: join(appPath, 'Contents', 'MacOS', executable)
  }
}
