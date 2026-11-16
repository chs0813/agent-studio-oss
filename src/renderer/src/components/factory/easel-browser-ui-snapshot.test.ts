import { expect, it } from 'vitest'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import {
  easelBrowserUiExportScript,
  validateBrowserUiSnapshot
} from '../../../../../resources/plugins/launch/agent-studio.easel/frontend/browser-ui-snapshot.js'

function fixture() {
  const history = {
    id: 'old',
    title: '标题',
    created: 1,
    persona: '画像',
    archived: true,
    sessionKey: 'old-control',
    pendingTurnId: 'old-job',
    messages: [
      {
        role: 'user',
        content: '全文'.repeat(200000),
        agentContent: '附件正文',
        attachments: [{ id: 'a', name: '附件', path: 'outputs/_uploads/a.mp4' }],
        thinking: '说明',
        activity: '步骤'
      }
    ]
  }
  const entries = new Map<string, string>([
    ...['easel_sessions', 'easel-sessions', 'postcraft_sessions'].map((key): [string, string] => [
      key,
      JSON.stringify([history])
    ]),
    ['easel_active_session', 'old'],
    ['postcraft_active_session', 'old'],
    [
      'easel_publish_draft',
      JSON.stringify({
        title: '原稿',
        body: '正文',
        tags: '标签',
        platforms: ['zhihu'],
        overrides: {}
      })
    ],
    ['postcraft_publish_draft', JSON.stringify({ body: '旧品牌正文' })],
    [
      'easel_analytics',
      JSON.stringify({
        zhihu: { followers: null, loggedIn: false },
        douyin: 'error',
        bilibili: 'loading'
      })
    ],
    ['easel_whoami', '{"token":"not-exported"}']
  ])
  const reads: string[] = []
  let downloads = 0
  let writes = 0
  const context = {
    Blob,
    URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL: () => {} },
    setTimeout: (task: () => void) => task(),
    localStorage: {
      getItem: (key: string) => {
        reads.push(key)
        return entries.get(key) ?? null
      },
      setItem: () => {
        writes++
      },
      removeItem: () => {
        writes++
      }
    },
    sessionStorage: {
      getItem: (key: string) => {
        reads.push(key)
        return key === 'easel_tab_session' ? 'old' : null
      }
    },
    document: {
      createElement: () => ({
        click: () => {
          downloads++
        }
      })
    }
  }
  return { entries, context, reads, counts: () => ({ downloads, writes }) }
}
it('exports only eight UI keys and tab identity, preserves complete history/references and never changes browser storage', () => {
  const test = fixture()
  const value = runInNewContext(easelBrowserUiExportScript, test.context)
  expect(test.counts()).toEqual({ downloads: 1, writes: 0 })
  expect(test.reads).toHaveLength(9)
  expect(test.reads).not.toContain('easel_whoami')
  expect(JSON.stringify(value)).not.toMatch(/old-control|old-job|not-exported/)
  expect(test.entries.get('easel_sessions')).toContain('old-control')
  const message = value.storage.easel_sessions[0].messages[0]
  expect(message.content).toHaveLength(400000)
  expect(message.attachments[0].path).toBe('outputs/_uploads/a.mp4')
  expect(value.storage.easel_analytics.zhihu.followers).toBeNull()
  expect(value.storage.easel_analytics.douyin).toBe('error')
  expect(validateBrowserUiSnapshot(value)).toBe(value)
})
it.each([
  'unknown-session-field',
  'credential',
  'corrupt-json',
  'invalid-observation',
  'oversized'
])('refuses %s before downloading and keeps original data intact', (invalid) => {
  const test = fixture()
  if (invalid === 'unknown-session-field') {
    test.entries.set(
      'easel_sessions',
      '[{"id":"old","title":"old","created":1,"messages":[],"apiKey":"bad"}]'
    )
  } else if (invalid === 'credential') {
    test.entries.set('easel_analytics', '{"zhihu":{"appSecret":"bad"}}')
  } else if (invalid === 'invalid-observation') {
    test.entries.set('easel_analytics', '{"zhihu":{"followers":true}}')
  } else if (invalid === 'oversized') {
    test.entries.set('easel_publish_draft', JSON.stringify({ body: '长'.repeat(6 * 1024 * 1024) }))
  } else {
    test.entries.set('easel_publish_draft', '{')
  }
  const before = [...test.entries]
  expect(() => runInNewContext(easelBrowserUiExportScript, test.context)).toThrow()
  expect(test.counts()).toEqual({ downloads: 0, writes: 0 })
  expect([...test.entries]).toEqual(before)
})
it('keeps the exported script self-contained after the panel bundler minifies its function', async () => {
  const bundle = await build({
    entryPoints: ['resources/plugins/launch/agent-studio.easel/frontend/browser-ui-snapshot.js'],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    globalName: 'snapshotModule'
  })
  const script = runInNewContext(
    `${bundle.outputFiles[0].text};snapshotModule.easelBrowserUiExportScript`
  )
  const test = fixture()
  const value = runInNewContext(script, test.context)
  expect(value.storage.postcraft_publish_draft.body).toBe('旧品牌正文')
  expect(test.counts()).toEqual({ downloads: 1, writes: 0 })
})
