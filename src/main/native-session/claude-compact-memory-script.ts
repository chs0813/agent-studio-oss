/**
 * Source of the PreCompact / SessionStart(compact) hook Studio gives its own Claude sessions.
 * Runs under Electron as Node (ELECTRON_RUN_AS_NODE=1); plain CommonJS, no dependencies.
 *
 * pre:  reads the transcript since the last compaction, archives the user's own words and the
 *       identifiers seen (tickets, private messages, commits, paths) to <notes>/<session>.md,
 *       and prints instructions that the summary must keep them verbatim (Claude Code uses a
 *       PreCompact hook's stdout as summary instructions; kept under its 10,000-character cap).
 * post: prints where that archive is, so the agent reads it instead of guessing.
 */
export const CLAUDE_COMPACT_MEMORY_SCRIPT = String.raw`'use strict'
const fs = require('fs')
const path = require('path')
const [mode, notesDir] = process.argv.slice(2)
const LIMIT = 9000
let raw = ''
process.stdin.on('data', (chunk) => (raw += chunk))
process.stdin.on('end', () => {
  try {
    run(JSON.parse(raw || '{}'))
  } catch (error) {
    process.exit(0)
  }
})
function safeName(id) {
  return String(id || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_')
}
function notesPath(input) {
  return path.join(notesDir, safeName(input.session_id) + '.md')
}
// Injected reminders and context blocks start with a tag; they are not what anyone said.
function textOf(content) {
  const parts = typeof content === 'string' ? [content] : Array.isArray(content)
    ? content
        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
    : []
  return parts.filter((text) => !text.trimStart().startsWith('<')).join('\n')
}
// Studio Room turns wrap the message in fixed guidance lines and a trailing role context.
function messageOnly(text) {
  const body = text.split('Agent Studio instance role context.')[0]
  return body
    .split('\n')
    .filter((line) => !/^\[(Room 成员：|如果这条消息)/.test(line.trim()))
    .join('\n')
    .trim()
}
function isToolResult(content) {
  return Array.isArray(content) && content.some((part) => part && part.type === 'tool_result')
}
function collect(transcriptPath) {
  const lines = fs.readFileSync(transcriptPath, 'utf8').split('\n')
  let start = 0
  lines.forEach((line, index) => {
    if (line.includes('"isCompactSummary":true')) start = index + 1
  })
  const users = []
  const ids = new Map()
  const patterns = {
    tickets: /\bticket-[0-9a-f]{8,}\b/g,
    messages: /\bdm-[0-9a-f]{8,}\b/g,
    commits: /(?<![0-9a-f])[0-9a-f]{10}(?![0-9a-f])/g,
    paths: /(?:\/Users\/[^\s"'\x60)]+|\bsrc\/[^\s"'\x60)]+\.[a-z]{2,4})/g
  }
  for (const line of lines.slice(start)) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const message = entry.message || {}
    const text = messageOnly(textOf(message.content))
    if (!text) continue
    if (entry.type === 'user' && !entry.isCompactSummary && !isToolResult(message.content)) {
      users.push(text.trim())
    }
    for (const [kind, pattern] of Object.entries(patterns)) {
      for (const found of text.match(pattern) || []) {
        const match = found.replace(/[.,;:，。；：、]+$/, '')
        const list = ids.get(kind) || []
        if (!list.includes(match)) list.push(match)
        ids.set(kind, list)
      }
    }
  }
  return { users, ids }
}
function run(input) {
  if (mode === 'post') {
    const file = notesPath(input)
    if (fs.existsSync(file)) {
      process.stdout.write(
        '压缩前的要点已存档：' + file + '\n需要消息原文、工单号、私信编号、提交号或文件路径时，先读这个文件，不要凭摘要推测。\n'
      )
    }
    return
  }
  if (!input.transcript_path || !notesDir) return
  const { users, ids } = collect(input.transcript_path)
  fs.mkdirSync(notesDir, { recursive: true })
  const archive = [
    '## 压缩存档 ' + new Date().toISOString() + '（' + (input.trigger || 'auto') + '）',
    '### 收到的消息原文（本段全部，按时间）',
    ...users.map((text, index) => index + 1 + '. ' + text.replace(/\n+/g, ' ').slice(0, 2000)),
    ...[...ids].map(([kind, list]) => '### ' + kind + '\n' + list.join('\n')),
    ''
  ].join('\n')
  fs.appendFileSync(notesPath(input), archive + '\n')
  const recentUsers = users.slice(-12).map((text) => '- ' + text.replace(/\n+/g, ' ').slice(0, 300))
  const recentIds = [...ids].map(([kind, list]) => kind + ': ' + list.slice(-25).join(', '))
  let out = [
    '生成摘要时必须做到：',
    '1. 逐条保留下面列出的消息原文要点（用户和成员说了什么），不要改写或合并；',
    '2. 原样保留下面的编号和路径，不要概括成“若干工单”之类；',
    '3. 写清已做的决定、未完成的事项、当前正在进行的步骤和下一步；',
    '4. 注明完整存档在 ' + notesPath(input) + '。',
    '收到的消息原文（最近）：',
    ...recentUsers,
    '编号与路径：',
    ...recentIds
  ].join('\n')
  if (out.length > LIMIT) out = out.slice(0, LIMIT)
  process.stdout.write(out + '\n')
}
`
