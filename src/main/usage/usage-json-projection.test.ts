import { expect, it, vi } from 'vitest'
import { projectUsageJson } from './usage-json-projection'
it('skips message bodies without decoding them and only parses allowlisted scalar fields', () => {
  const source = JSON.stringify({
    type: 'assistant',
    message: {
      id: 'a',
      content: [{ text: 'DO_NOT_DECODE_ME', nested: { usage: { input_tokens: 999 } } }],
      usage: { input_tokens: 3 }
    }
  })
  const parse = vi.spyOn(JSON, 'parse')
  try {
    const row = projectUsageJson(source, {
      type: true,
      message: { id: true, usage: { input_tokens: true } }
    })
    expect(row).toEqual({ type: 'assistant', message: { id: 'a', usage: { input_tokens: 3 } } })
    expect(parse.mock.calls.every(([value]) => !value.includes('DO_NOT_DECODE_ME'))).toBe(true)
  } finally {
    parse.mockRestore()
  }
})
it('rejects malformed records, escaped-key tricks and trailing data', () => {
  for (const source of [
    '{"type":"assistant","content":"bad\\q"}',
    '{"type":"assistant"}garbage',
    '{"type":"assistant",}',
    '{"type":1e999}'
  ]) {
    expect(projectUsageJson(source, { type: true })).toBeNull()
  }
  expect(
    projectUsageJson('{"message":{"content":"secret"},"t\\u0079pe":"assistant"}', { type: true })
  ).toEqual({ type: 'assistant' })
})
it('projects nonempty change markers without decoding added/removed tool definitions', () => {
  const parse = vi.spyOn(JSON, 'parse')
  try {
    expect(
      projectUsageJson('{"added":[{"description":"DO_NOT_DECODE_ME"}],"removed":[]}', {
        added: 'nonempty',
        removed: 'nonempty'
      })
    ).toEqual({ added: true, removed: false })
    expect(parse.mock.calls.every(([value]) => !value.includes('DO_NOT_DECODE_ME'))).toBe(true)
  } finally {
    parse.mockRestore()
  }
})
it('keeps numeric projection stable across nested, escaped and non-object dialogue values', () => {
  const bodies = [
    null,
    false,
    0,
    'quotes " braces } ] and \\ escapes\n汉字',
    [{ content: ['nested', { input_tokens: 999 }] }],
    { arbitrary: [{ type: 'assistant', usage: { input_tokens: 999 } }] }
  ]
  for (const content of bodies) {
    const source = JSON.stringify({
      message: { content, usage: { input_tokens: 42 } },
      tail: { ignored: [true, null, -2.5e9] }
    })
    expect(projectUsageJson(source, { message: { usage: { input_tokens: true } } })).toEqual({
      message: { usage: { input_tokens: 42 } }
    })
  }
  for (const source of ['{"x":[1,]}', '{"x":01}', '{"x":"unterminated}', '{"x":{"a":true}']) {
    expect(projectUsageJson(source, { message: {} })).toBeNull()
  }
})
