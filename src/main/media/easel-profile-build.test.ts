import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import { parseEaselProfileNativeRequest } from './easel-profiles-native-tool'
import { easelContentReadSchema } from '../../shared/media/easel-content-requests'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
function owner() {
  return createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
}
const form = {
  platforms: ['小红书', 'B站'],
  accountStage: '已有账号，正在调整方向',
  links: { 小红书: 'https://example.com/public-home' },
  direction: '面向新手的摄影知识',
  reason: '十年摄影教学经验',
  goal: '分享清晰易懂的课程',
  formats: '图文、短视频',
  likes: '步骤清楚的教程',
  tone: '耐心、具体',
  avoid: '不夸大器材效果'
}
it('creates the six original baseline files through native create, keeps selection and refuses overwrite', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-profile-build-'))
  await owner().execute(parseEaselProfileNativeRequest({ action: 'create', name: '原画像' }))
  await owner().execute(parseEaselProfileNativeRequest({ action: 'switch', name: '原画像' }))
  const built = await owner().execute(
    parseEaselProfileNativeRequest({ action: 'create', name: '摄影课程', form })
  )
  expect(built.value).toMatchObject({ kind: 'profile', name: '摄影课程' })
  const root = join(workspace, '.easel-studio', 'profiles', '摄影课程')
  const identity = readFileSync(join(root, 'identity.md'), 'utf8')
  expect(identity).toContain('## 我是谁\n\n面向新手的摄影知识')
  expect(identity).toContain('运营目标：分享清晰易懂的课程')
  expect(readFileSync(join(root, 'style.md'), 'utf8')).toContain('[待 AI 分析已发内容]')
  expect(readFileSync(join(root, 'audience.md'), 'utf8')).toContain('[待 AI 分析/待补充]')
  expect(readFileSync(join(root, 'platforms.md'), 'utf8')).toContain('## B站\n\n主页：[待补充]')
  expect(readFileSync(join(root, 'preferences.md'), 'utf8')).toContain('不夸大器材效果')
  expect(readFileSync(join(root, 'memory.md'), 'utf8')).toContain('喜欢的内容/对标：步骤清楚的教程')
  expect(built.sourceHashes['profile_baseline.py']).toMatch(/^[a-f0-9]{64}$/)
  await expect(
    owner().execute(
      parseEaselProfileNativeRequest({ action: 'create', name: '摄影课程', form: {} })
    )
  ).rejects.toThrow('already exists')
  expect(readFileSync(join(root, 'identity.md'), 'utf8')).toBe(identity)
  const selected = await owner().execute({ operation: 'profiles.list', offset: 0 })
  expect(selected.value).toMatchObject({ selected: '原画像' })
})
it('prepares the existing builder for the explicit target and real files without mutating another selected profile', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-profile-build-'))
  await owner().execute(parseEaselProfileNativeRequest({ action: 'create', name: '原画像' }))
  await owner().execute(parseEaselProfileNativeRequest({ action: 'switch', name: '原画像' }))
  await owner().execute(
    parseEaselProfileNativeRequest({ action: 'create', name: '摄影课程', form })
  )
  const before = readFileSync(
    join(workspace, '.easel-studio', 'profiles', '摄影课程', 'identity.md')
  )
  const task = await owner().execute(
    parseEaselProfileNativeRequest({ action: 'build-task', name: '摄影课程', form })
  )
  expect(task.value).toMatchObject({ kind: 'skill_task', name: 'skill-profile-builder' })
  if (task.value.kind !== 'skill_task') {
    throw new Error('Original builder task required')
  }
  expect(task.value.prompt).toContain('画像名：摄影课程')
  expect(task.value.prompt).toContain('创作者画像：摄影课程')
  expect(task.value.prompt).not.toContain('创作者画像：原画像')
  expect(task.value.prompt).toContain('原生 easel_profiles')
  expect(task.value.prompt).toContain('sha256:')
  expect(
    readFileSync(join(workspace, '.easel-studio', 'profiles', '摄影课程', 'identity.md'))
  ).toEqual(before)
  await expect(
    owner().execute(
      easelContentReadSchema.parse({ operation: 'profiles.buildTask', name: '缺失画像' })
    )
  ).rejects.toThrow('Profile does not exist')
  expect((await owner().execute({ operation: 'profiles.list', offset: 0 })).value).toMatchObject({
    selected: '原画像'
  })
})
it('rejects malformed onboarding form values and caller paths at the existing strict native boundary', () => {
  expect(() =>
    parseEaselProfileNativeRequest({ action: 'create', name: '摄影', form: { links: ['private'] } })
  ).toThrow()
  expect(() =>
    parseEaselProfileNativeRequest({
      action: 'create',
      name: '摄影',
      form: { profilesRoot: '/outside' }
    })
  ).toThrow()
})
it('preserves a saved baseline when the enhancement exceeds the existing skill input limit', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-profile-build-'))
  const largeForm = { direction: '摄影'.repeat(9000) }
  await owner().execute(
    parseEaselProfileNativeRequest({ action: 'create', name: '长表单', form: largeForm })
  )
  const identity = join(workspace, '.easel-studio', 'profiles', '长表单', 'identity.md')
  const before = readFileSync(identity, 'utf8')
  expect(before).toContain(largeForm.direction)
  await expect(
    owner().execute(
      parseEaselProfileNativeRequest({ action: 'build-task', name: '长表单', form: largeForm })
    )
  ).rejects.toThrow('16000 characters')
  expect(readFileSync(identity, 'utf8')).toBe(before)
})
