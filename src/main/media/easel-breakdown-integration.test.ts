import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselOutputFileReaders } from './easel-output-directory'

let root = ''
afterEach(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true })
  }
})
function prepare() {
  root = mkdtempSync(join(tmpdir(), 'easel-breakdown-'))
  const owner = join(root, 'owner')
  const other = join(root, 'other')
  mkdirSync(join(owner, 'outputs'), { recursive: true })
  mkdirSync(other)
  const { commands, store } = createRuntimeFileCommands({ path: owner })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: owner })
  })
  const { readOutputPreview } = createEaselOutputFileReaders(commands)
  let focused = owner
  let switchAfterRead = false
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({
      path: focused,
      executionHostId: 'local' as const,
      worktreeId: 'wt-1'
    }),
    chooseFiles: async () => [],
    readOutputPreview: async (...args: Parameters<typeof readOutputPreview>) => {
      const result = await readOutputPreview(...args)
      if (switchAfterRead) {
        focused = other
      }
      return result
    }
  }
  return {
    owner,
    other,
    input,
    content: createEaselContentOperations(input),
    switchAfterRead: () => {
      switchAfterRead = true
    },
    focusOwner: () => {
      focused = owner
    }
  }
}

it('prepares all six original breakdown requirements with the selected creator profile', async () => {
  const { owner, content } = prepare()
  const profile = join(owner, '.easel-studio/profiles/科普岗位')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'identity.md'), '读者是小学生；坚持准确、易懂。')
  await content.execute({ operation: 'profiles.select', name: '科普岗位' })
  const result = await content.execute({
    operation: 'breakdown.prepare',
    input: '  原始内容\n第二行  '
  })
  if (result.value.kind !== 'planning_task') {
    throw new Error('Prepared planning task expected')
  }
  expect(result.value.profile).toBe('科普岗位')
  for (const text of [
    '一句话概括',
    '钩子拆解',
    '结构套路',
    '为什么会火',
    '可复制模板',
    '3 个选题',
    '读者是小学生',
    '原始内容\n第二行'
  ]) {
    expect(result.value.prompt).toContain(text)
  }
  expect(result.value.prompt).toContain('outputs')
  expect(result.value.prompt).toContain('Markdown')
  expect((await content.execute({ operation: 'ideas.list', offset: 0 })).value).toMatchObject({
    total: 0
  })
})

it('saves the full report to the pinned ideas owner and cold-reads it after focus changes', async () => {
  const fixture = prepare()
  const report = `# 拆解报告\n${'保留完整中文正文。'.repeat(2500)}\n末尾来源：https://example.test/original\n`
  writeFileSync(join(fixture.owner, 'outputs/report.md'), report)
  fixture.switchAfterRead()
  const saved = await fixture.content.execute({
    operation: 'breakdown.saveIdea',
    input: '  首行原参考标题\n第二行不能进入标题',
    reportPath: 'outputs/report.md'
  })
  if (saved.value.kind !== 'planning_item') {
    throw new Error('Saved idea expected')
  }
  expect(saved.workspace).toEqual({ name: 'owner' })
  expect(saved.value.entry).toMatchObject({
    title: '拆解模板：首行原参考标题',
    note: report,
    source: '爆款拆解',
    status: 'pending'
  })
  expect(readdirSync(fixture.other)).toEqual([])
  fixture.focusOwner()
  const cold = await createEaselContentOperations(fixture.input).execute({
    operation: 'ideas.get',
    id: saved.value.entry.id
  })
  expect(cold.value).toEqual(saved.value)
  expect(readFileSync(join(fixture.owner, 'outputs/report.md'), 'utf8')).toBe(report)
})

it.each(['outputs/empty.md', 'outputs/image.png', '../outside.md', 'outputs/too-long.md'])(
  'retains the original report and writes no idea when %s is unusable',
  async (reportPath) => {
    const { owner, content } = prepare()
    writeFileSync(join(root, 'outside.md'), 'external report')
    writeFileSync(join(owner, 'outputs/empty.md'), ' \n')
    writeFileSync(
      join(owner, 'outputs/image.png'),
      readFileSync(join(process.cwd(), 'tests/fixtures/easel/image-input.png'))
    )
    writeFileSync(join(owner, 'outputs/too-long.md'), 'a'.repeat(1024 * 1024 + 1))
    await expect(
      content.execute({ operation: 'breakdown.saveIdea', input: '参考内容', reportPath })
    ).rejects.toThrow()
    expect((await content.execute({ operation: 'ideas.list', offset: 0 })).value).toMatchObject({
      total: 0
    })
    expect(readFileSync(join(root, 'outside.md'), 'utf8')).toBe('external report')
    expect(readFileSync(join(owner, 'outputs/too-long.md'))).toHaveLength(1024 * 1024 + 1)
  }
)

it('rejects a remote module owner before any local report read or write', async () => {
  const { input, owner } = prepare()
  const content = createEaselContentOperations({
    ...input,
    resolveContext: async () => ({ path: owner, executionHostId: 'ssh:server' })
  })
  await expect(
    content.execute({
      operation: 'breakdown.saveIdea',
      input: '参考内容',
      reportPath: 'outputs/report.md'
    })
  ).rejects.toThrow('no local fallback')
  expect(() => readFileSync(join(owner, 'outputs/_ideas.json'))).toThrow()
})
