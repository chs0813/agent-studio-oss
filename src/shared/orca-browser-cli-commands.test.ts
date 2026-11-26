import { describe, expect, it } from 'vitest'
import { parseOrcaBrowserCommand } from './orca-browser-cli-commands'

describe('parseOrcaBrowserCommand', () => {
  it('reads the browser vocabulary and the page flag', () => {
    expect(parseOrcaBrowserCommand('orca goto https://example.com')).toEqual({ pageId: null })
    expect(parseOrcaBrowserCommand('orca tab create')).toEqual({ pageId: null })
    expect(parseOrcaBrowserCommand('orca snapshot --page pg1')).toEqual({ pageId: 'pg1' })
    expect(parseOrcaBrowserCommand('orca click #go')).toEqual({ pageId: null })
    expect(parseOrcaBrowserCommand('orca screenshot --page=pg2')).toEqual({ pageId: 'pg2' })
    expect(parseOrcaBrowserCommand('/usr/local/bin/orca-dev goto https://example.com')).toEqual({
      pageId: null
    })
    expect(parseOrcaBrowserCommand('ORCA.cmd click #go')).toEqual({ pageId: null })
    expect(parseOrcaBrowserCommand('FOO=1 orca goto https://example.com')).toEqual({ pageId: null })
  })

  it('finds a later invocation and ignores a quoted one', () => {
    expect(parseOrcaBrowserCommand('echo hello && orca goto https://example.com')).toEqual({
      pageId: null
    })
    expect(parseOrcaBrowserCommand('echo "orca goto https://example.com"')).toBeNull()
    expect(parseOrcaBrowserCommand("echo 'orca snapshot'")).toBeNull()
    expect(parseOrcaBrowserCommand('ls')).toBeNull()
    expect(parseOrcaBrowserCommand('orca not-a-command')).toBeNull()
    expect(parseOrcaBrowserCommand('orca snapshot --page')).toEqual({ pageId: null })
  })
})
