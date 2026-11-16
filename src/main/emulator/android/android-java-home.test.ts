import { describe, expect, it } from 'vitest'
import { resolveAndroidJavaHome } from './android-java-home'

function options(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  files: string[],
  realpath = (path: string) => path
) {
  return { platform, env, exists: (path: string) => files.includes(path), realpath }
}
describe('Android SDK child Java environment', () => {
  it('recovers a stale macOS JAVA_HOME through an existing JDK without changing shared environment values', () => {
    const env = { JAVA_HOME: '/removed/zulu', PATH: '/usr/bin' }
    const home = '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'
    expect(
      resolveAndroidJavaHome(options('darwin', env, ['/usr/bin/java', `${home}/bin/java`]))
    ).toBe(home)
    expect(env).toEqual({ JAVA_HOME: '/removed/zulu', PATH: '/usr/bin' })
  })
  it('preserves a valid explicitly configured runtime', () => {
    expect(
      resolveAndroidJavaHome(
        options('linux', { JAVA_HOME: '/custom/java' }, ['/custom/java/bin/java'])
      )
    ).toBe('/custom/java')
  })
  it('resolves the real Linux Java behind a PATH symlink', () => {
    expect(
      resolveAndroidJavaHome(
        options(
          'linux',
          { PATH: '/usr/bin' },
          ['/usr/bin/java', '/usr/lib/jvm/java-17/bin/java'],
          () => '/usr/lib/jvm/java-17/bin/java'
        )
      )
    ).toBe('/usr/lib/jvm/java-17')
  })
  it('uses Windows PATH and Android Studio JBR without shell expansion', () => {
    expect(
      resolveAndroidJavaHome(
        options('win32', { PATH: 'C:\\Java\\bin;C:\\Windows' }, ['C:\\Java\\bin\\java.exe'])
      )
    ).toBe('C:\\Java')
    expect(
      resolveAndroidJavaHome(
        options('win32', { ProgramFiles: 'D:\\Apps' }, [
          'D:\\Apps\\Android\\Android Studio\\jbr\\bin\\java.exe'
        ])
      )
    ).toBe('D:\\Apps\\Android\\Android Studio\\jbr')
  })
  it('reports missing Java without executing the macOS Java installation launcher', () => {
    expect(
      resolveAndroidJavaHome(options('darwin', { PATH: '/usr/bin' }, ['/usr/bin/java']))
    ).toBeNull()
  })
})
