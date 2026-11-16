import { existsSync, realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'

export function resolveAndroidJavaHome({
  env,
  platform,
  exists,
  realpath
}: {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  exists: (path: string) => boolean
  realpath: (path: string) => string
}): string | null {
  const path = platform === 'win32' ? win32 : posix
  const binary = platform === 'win32' ? 'java.exe' : 'java'
  const candidates = env.JAVA_HOME ? [env.JAVA_HOME] : []
  for (const directory of (env.PATH ?? '')
    .split(platform === 'win32' ? ';' : ':')
    .filter(Boolean)) {
    const java = path.join(directory, binary)
    if (!exists(java)) {
      continue
    }
    try {
      const resolved = realpath(java)
      // macOS ships an installation launcher at this path, even with no Java installed.
      if (platform !== 'darwin' || resolved !== '/usr/bin/java') {
        candidates.push(path.dirname(path.dirname(resolved)))
      }
    } catch {
      // A broken PATH entry must not hide an installed runtime.
    }
  }
  if (platform === 'darwin') {
    candidates.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home')
    for (const prefix of ['/opt/homebrew', '/usr/local']) {
      for (const formula of ['openjdk', 'openjdk@21', 'openjdk@17']) {
        candidates.push(path.join(prefix, 'opt', formula, 'libexec/openjdk.jdk/Contents/Home'))
      }
    }
  } else if (platform === 'win32') {
    candidates.push(
      path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Android', 'Android Studio', 'jbr')
    )
  }
  return candidates.find((home) => exists(path.join(home, 'bin', binary))) ?? null
}

export function androidAvdManagerEnvironment(): NodeJS.ProcessEnv {
  const javaHome = resolveAndroidJavaHome({
    env: process.env,
    platform: process.platform,
    exists: existsSync,
    realpath: realpathSync
  })
  if (!javaHome) {
    throw new Error('android_avd_java_unavailable')
  }
  return { ...process.env, JAVA_HOME: javaHome }
}
