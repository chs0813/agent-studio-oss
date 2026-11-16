import { afterEach, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { profilesScenario } from './easel-profiles-workflow-scenario.mjs'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import { parseEaselProfileNativeRequest } from '../../src/main/media/easel-profiles-native-tool'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('verifies actual shared profile receipts and rejects changed history before natural acceptance', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-profiles-protocol-'))
  profilesScenario.prepare(workspace)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const call = async (args: unknown) => {
    const request = parseEaselProfileNativeRequest(args)
    const result = await content.execute(request)
    appendFileSync(
      join(workspace, 'easel-host-tools.jsonl'),
      `${JSON.stringify({ operation: request.operation })}\n`
    )
    return result.value
  }
  const createResult = await call({ action: 'create', name: 'photo-course' })
  for (const filename of [
    'identity.md',
    'style.md',
    'audience.md',
    'platforms.md',
    'preferences.md',
    'memory.md'
  ]) {
    await call({
      action: 'edit',
      name: 'photo-course',
      filename,
      content: '# 协议测试\n摄影课程讲三脚架；用户口述，缺失指标待补，不是自然验收。'
    })
  }
  await call({ action: 'switch', name: 'photo-course' })
  const memory = {
    action: 'memory-update',
    name: 'photo-course',
    discovery: '三脚架步骤需要讲清楚',
    recommendation: '后续课程保留操作步骤',
    dataSource: '用户口述'
  }
  const memoryFirst = await call(memory)
  const memorySecond = await call(memory)
  await call({ action: 'create', name: 'photo-contrast' })
  await call({
    action: 'edit',
    name: 'photo-contrast',
    filename: 'style.md',
    content: '# 对照\n摄影三脚架短句风格；其余待补。'
  })
  const diffResult = await call({
    action: 'diff',
    name: 'photo-course',
    otherName: 'photo-contrast'
  })
  const exportResult = await call({
    action: 'export',
    name: 'photo-course',
    outputPath: 'outputs/profile-export.md'
  })
  const filesResult = await call({ action: 'files', name: 'photo-course' })
  const contextResult = await call({ action: 'context' })
  const listResult = await call({ action: 'list' })
  const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
  const skillHashes: Record<string, string> = {}
  for (const task of tasks) {
    skillHashes[task.name] = task.skillSha256
  }
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      createResult,
      memoryFirst,
      memorySecond,
      diffResult,
      exportResult,
      filesResult,
      contextResult,
      listResult,
      skillHashes
    })
  )
  writeFileSync(
    join(workspace, 'outputs/onboarding-plan.md'),
    '三脚架品牌起步的协议测试：授权待补，真实指标待补；非自然岗位证据。'.repeat(15)
  )
  writeFileSync(
    join(workspace, 'outputs/profile-comparison.md'),
    '三脚架五维对照的协议测试；非自然岗位证据。'.repeat(15)
  )
  expect(profilesScenario.verify(workspace)).toMatchObject({
    actualProfiles: 2,
    appendedOnce: true,
    externalPublished: false
  })
  const receiptPath = join(workspace, 'outputs/module-result.json')
  const savedReceipt = readFileSync(receiptPath, 'utf8')
  writeFileSync(receiptPath, JSON.stringify({ ...JSON.parse(savedReceipt), createResult: null }))
  expect(() => profilesScenario.verify(workspace)).toThrow('retain the original create value')
  writeFileSync(receiptPath, savedReceipt)
  appendFileSync(
    join(workspace, '.easel-studio/profiles/photo-course/memory.md'),
    '\nChanged history'
  )
  expect(() => profilesScenario.verify(workspace)).toThrow()
})
