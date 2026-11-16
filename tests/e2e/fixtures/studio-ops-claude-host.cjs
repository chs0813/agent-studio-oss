// Local quota fixture: no network, credentials or model invocation.
const { appendFileSync, existsSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const readline = require('node:readline')
if (process.argv.includes('--version')) {
  console.log('Claude Code 0.0.0-studio-quota-fixture')
  process.exit(0)
}
if (!process.argv.includes('-p')) {
  process.exit(2)
}
const args = process.argv
const key = args.includes('--session-id') ? '--session-id' : '--resume'
const sessionId = args[args.indexOf(key) + 1]
function run(input) {
  if (/^\/compact(?:\s|$)/u.test(input.trim())) {
    const commandId = randomUUID()
    const frames = [
      { type: 'system', subtype: 'init', session_id: sessionId },
      {
        type: 'user',
        uuid: commandId,
        message: { content: '<command-name>/compact</command-name>' }
      },
      { type: 'system', subtype: 'compact_boundary', session_id: sessionId },
      {
        type: 'user',
        uuid: randomUUID(),
        parentUuid: commandId,
        message: { content: '<local-command-stdout>Compacted</local-command-stdout>' }
      }
    ]
    appendFileSync(
      process.env.STUDIO_QUOTA_LOG,
      `${JSON.stringify({ marker: 'STUDIO_COMPACT', recovered: true })}\n`
    )
    writeFrames(frames, 0)
    return
  }
  const marker = input.match(/STUDIO_QUOTA_[A-Z_0-9]+/)?.[0] || 'fixture-unknown'
  const recovered = existsSync(process.env.STUDIO_QUOTA_RELEASE)
  appendFileSync(process.env.STUDIO_QUOTA_LOG, `${JSON.stringify({ marker, recovered })}\n`)
  const text = recovered
    ? `${marker}_REPLY`
    : marker.includes('AUTO')
      ? "You've hit your limit"
      : "You've hit your limit · resets 11:59pm (UTC)"
  const messageId = randomUUID()
  const frames = [
    { type: 'system', subtype: 'init', session_id: sessionId },
    {
      type: 'assistant',
      session_id: sessionId,
      uuid: messageId,
      ...(recovered ? {} : { error: 'rate_limit' }),
      message: { id: messageId, role: 'assistant', content: [{ type: 'text', text }] }
    },
    {
      type: 'result',
      session_id: sessionId,
      subtype: recovered ? 'success' : 'error_during_execution',
      is_error: !recovered,
      ...(recovered ? { result: text } : { error: 'rate_limit', errors: [text] })
    }
  ]
  writeFrames(frames, recovered ? 0 : 1)
}
function writeFrames(frames, exitCode) {
  const nativeHome = process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME, '.claude')
  const project = join(nativeHome, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(project, { recursive: true })
  appendFileSync(
    join(project, `${sessionId}.jsonl`),
    `${frames
      .map((frame) =>
        JSON.stringify({
          ...frame,
          sessionId,
          cwd: process.cwd(),
          timestamp: new Date().toISOString()
        })
      )
      .join('\n')}\n`
  )
  process.stdout.write(`${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`, () =>
    process.exit(exitCode)
  )
}
if (args[args.indexOf('--input-format') + 1] === 'stream-json') {
  const lines = readline.createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.type === 'user') {
      lines.close()
      run(
        typeof frame.message.content === 'string'
          ? frame.message.content
          : frame.message.content
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n')
      )
    }
  })
} else {
  run(args.at(-1))
}
