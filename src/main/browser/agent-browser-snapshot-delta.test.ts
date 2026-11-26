import { describe, expect, it } from 'vitest'
import { readPageChange } from './agent-browser-snapshot-delta'

describe('readPageChange', () => {
  it('reads an unchanged page', () => {
    expect(readPageChange({ snapshot: { kind: 'unchanged' } })).toBe('unchanged')
  })

  it('reads the lines a delta added and how many it removed', () => {
    expect(
      readPageChange({
        snapshot: {
          kind: 'delta',
          treeChange: { lines: ['- button "Save" [ref=e4]'], deleteCount: 2 }
        }
      })
    ).toEqual({
      lines: ['- button "Save" [ref=e4]'],
      removedLines: 2,
      full: false,
      truncated: false
    })
  })

  it('reads a full tree as the whole page', () => {
    expect(readPageChange({ snapshot: { kind: 'full', tree: 'a\nb' } })).toEqual({
      lines: ['a', 'b'],
      removedLines: 0,
      full: true,
      truncated: false
    })
  })

  it('keeps a clipped line’s ref and flags the page as truncated', () => {
    const longLine = `- link "${'x'.repeat(400)}" [ref=e9] ref=e9`
    const change = readPageChange({ snapshot: { kind: 'full', tree: longLine } })

    expect(change).toMatchObject({ truncated: true })
    expect(typeof change === 'object' && change.lines[0].length).toBeLessThan(260)
    expect(typeof change === 'object' && change.lines[0]).toContain('ref=e9')
  })

  it('stops at the character budget', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `- row ${i} ${'y'.repeat(100)}`)
    const change = readPageChange({ snapshot: { kind: 'full', tree: lines.join('\n') } })

    expect(change).toMatchObject({ truncated: true })
    expect(typeof change === 'object' && change.lines.length).toBeLessThan(200)
  })

  it.each([null, {}, { snapshot: 'text' }, { snapshot: { kind: 'mystery' } }])(
    'returns undefined for an unreadable reply %j',
    (reply) => {
      expect(readPageChange(reply)).toBeUndefined()
    }
  )
})
