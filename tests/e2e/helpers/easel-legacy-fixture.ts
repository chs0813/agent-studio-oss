import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export async function createEaselLegacyFixture(source: string): Promise<void> {
  const profile = join(source, 'profiles', '旧课程画像')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'identity.md'), '# 课程账号\r\n每周二20:00开课，299元。\r\n')
  await writeFile(join(profile, 'platforms.md'), 'legacy-account-reference')
  await writeFile(join(profile, 'memory.md'), '导入前的业务记忆')
  await promisify(execFile)(process.platform === 'win32' ? 'python' : 'python3', [
    '-X',
    'utf8',
    '-S',
    resolve('resources/plugins/launch/agent-studio.easel/modules/vendor/templates.py'),
    '--root',
    join(source, 'templates'),
    'save',
    '旧课程模板',
    '--text',
    '每周二20:00开课，{{price}}元。'
  ])
  const outputs = join(source, 'outputs', '旧课程')
  await mkdir(outputs, { recursive: true })
  await writeFile(join(outputs, '旧素材.txt'), '每周二20:00开课，课程价格299元。')
  await copyFile(resolve('tests/fixtures/easel/image-input.png'), join(outputs, '原图.png'))
  await writeFile(join(source, '.env'), 'fixture-credential-not-imported')
  await writeFile(join(source, 'outputs', '_schedule.json'), '[]')
}

export async function easelSourceFingerprints(source: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  const walk = async (path: string, relative: string): Promise<void> => {
    for (const item of await readdir(path, { withFileTypes: true })) {
      const name = relative ? `${relative}/${item.name}` : item.name
      if (item.isDirectory()) {
        await walk(join(path, item.name), name)
      } else if (item.isFile()) {
        files[name] = createHash('sha256')
          .update(await readFile(join(path, item.name)))
          .digest('hex')
      }
    }
  }
  await walk(source, '')
  return files
}
