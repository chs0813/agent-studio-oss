/** One retained Hermes identity; only native home, session and fictional article are isolated. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'

const root = resolve('.')
const roster = process.env.ORCA_N8N_EASEL_AGENT_PROFILE
assert(roster && roster.includes('studio-stable-test-roster'))
assert(process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH && process.env.ORCA_MEDIA_PYTHON)
const agent = JSON.parse(readFileSync(roster, 'utf8')).managedAgentInstances.find(
  (value) => value.id === 'installed-hermes-ui-seed'
)
assert(agent?.system === 'hermes')
const base = join(homedir(), '.codex/.tmp/agent-studio-easel')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, 'gzh-'))
writeFileSync(join(base, 'gzh-live-pointer.json'), JSON.stringify({ directory }), { mode: 0o600 })
writeFileSync(
  join(directory, 'article.md'),
  '# 整理采访草稿\n\n> 原话留存，事实可查。\n\n## 保留来源\n\n每份记录保留3项信息：来源、日期和原句。\n\n原话和编辑意见分开保存，避免把推测写成事实。\n\n## 分步整理\n\n先整理素材，再起草文章，最后人工核对来源。\n\n修改只影响草稿，原始采访记录保持不变。\n\n## 总结\n\n这一篇是虚构流程示例，没有真实客户数据。\n'
)
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const configurations = [roster, join(homedir(), '.hermes/profiles/muse/config.yaml')]
const before = configurations.map(hash)
const modules = 'resources/plugins/launch/agent-studio.easel/modules'
const originals = readdirSync(join(modules, 'vendor/skills/gzh-design'), {
  recursive: true,
  withFileTypes: true
})
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
const sources = [
  'config/scripts/easel-gzh-workflow.real.test.ts',
  'config/scripts/easel-gzh-live-acceptance.mjs',
  'config/scripts/easel-cross-system-engine.ts',
  `${modules}/content_bridge.py`,
  `${modules}/content_gzh.py`,
  `${modules}/content_skill_tasks.py`,
  `${modules}/gzh_task.py`,
  `${modules}/vendor/skills/task-resources.json`,
  'src/shared/media/easel-gzh.ts',
  'src/shared/media/easel-content-requests.ts',
  'src/shared/media/easel-content-results.ts',
  ...originals
]
const snapshot = Object.fromEntries(sources.map((path) => [path, hash(path)]))
writeFileSync(join(directory, 'source-snapshot.json'), JSON.stringify(snapshot, null, 2))
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: {},
  userDataDir: directory
})
const fixture = prepareRoleTemplateHermesFixture(isolation.isolatedHome)
try {
  const result = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'config/scripts/easel-gzh-workflow.real.test.ts'
    ],
    cwd: root,
    env: { ...isolation.env, ...fixture.env, ORCA_EASEL_GZH_LIVE_DIRECTORY: directory },
    timeoutMs: null,
    maxOutputBytes: 512 * 1024,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'test.log'), result.stdout + result.stderr, { mode: 0o600 })
  assert.deepEqual(
    configurations.map(hash),
    before,
    'Keep the retained identity and host configuration unchanged'
  )
  assert.deepEqual(Object.fromEntries(sources.map((path) => [path, hash(path)])), snapshot)
  writeFileSync(
    join(directory, 'parent-result.json'),
    JSON.stringify(
      {
        code: result.code,
        directory,
        reusedIdentity: agent.id,
        model: 'agent-gateway-auto',
        configurationUnchanged: true,
        sourceUnchanged: true,
        externalPublishing: false,
        applicationBuild: false
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  assert.equal(
    result.code,
    0,
    `Inspect ${join(directory, 'test.log')}; never resend uncertain turns`
  )
  process.stdout.write(`${JSON.stringify({ status: 'passed', directory })}\n`)
} finally {
  fixture.cleanup()
}
