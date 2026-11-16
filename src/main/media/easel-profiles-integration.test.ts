import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import { parseEaselProfileNativeRequest } from './easel-profiles-native-tool'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('executes source profiles through strict native actions and the existing shared owner', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-profiles-host-'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const call = (args: unknown) => content.execute(parseEaselProfileNativeRequest(args))
  await call({ action: 'create', name: '摄影' })
  await call({ action: 'create', name: '课程' })
  await call({ action: 'switch', name: '摄影' })
  await call({
    action: 'edit',
    name: '摄影',
    filename: 'identity.md',
    content: '# 定位\n摄影课程，三脚架操作。'
  })
  const memory = {
    action: 'memory-update',
    name: '摄影',
    discovery: '用户想了解三脚架',
    recommendation: '分步骤讲清操作',
    dataSource: '用户口述'
  }
  const first = await call(memory)
  const second = await call(memory)
  expect(first.value).toMatchObject({ kind: 'profile_memory', appended: true })
  expect(second.value).toMatchObject({ kind: 'profile_memory', appended: false })
  expect((await call({ action: 'list' })).value).toMatchObject({
    kind: 'profiles',
    selected: '摄影',
    total: 2
  })
  expect((await call({ action: 'context' })).value).toMatchObject({
    kind: 'profile_context',
    name: '摄影'
  })
  expect((await call({ action: 'diff', name: '摄影', otherName: '课程' })).value).toMatchObject({
    kind: 'profile_diff',
    fields: expect.any(Array)
  })
  expect(
    (await call({ action: 'export', name: '摄影', outputPath: 'outputs/profile-export.md' })).value
  ).toMatchObject({ kind: 'profile_export', name: '摄影' })
  for (const name of ['skill-profile-builder', 'skill-profile-manager', 'skill-brand-onboarding']) {
    const result = await content.execute({
      operation: 'skills.prepare',
      name,
      input: '原画像任务的协议检查；不作为自然岗位证据。'
    })
    if (result.value.kind !== 'skill_task') {
      throw new Error('Original skill task expected')
    }
    expect(result.value.references.length).toBeGreaterThanOrEqual(7)
    expect(result.value.prompt).toContain('easel_profiles')
    expect(result.value.prompt).toContain('不编造分析')
    expect(result.value.prompt).toContain('摄影课程')
  }
})
it.each([
  { action: 'create', name: '摄影', managedAgentId: 'override' },
  { action: 'diff', name: '摄影', otherName: '课程', workspace: '/outside' },
  { action: 'memory-update', name: '摄影', discovery: '', recommendation: 'x' },
  {
    action: 'memory-update',
    name: '摄影',
    discovery: 'x',
    recommendation: 'y',
    dataSource: 'invented'
  },
  { action: 'delete', name: '摄影' }
])('refuses native profile identity overrides or unsupported input %j', (args) => {
  expect(() => parseEaselProfileNativeRequest(args)).toThrow()
})
