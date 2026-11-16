import { describe, expect, it } from 'vitest'
import { easelContentReadSchema, easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'

const originalHashes = { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) }
function result(value: unknown, sourceHashes = originalHashes) {
  return easelContentResultSchema.parse({
    module: 'easel.content',
    workspace: { name: 'workspace' },
    sourceHashes,
    value
  }).value
}

describe('Easel planning public contract', () => {
  it('preserves original event fields and legacy content defaults', () => {
    const value = result({
      kind: 'planning_items',
      category: 'schedule',
      total: 2,
      nextOffset: null,
      items: [
        { id: 'old-content', title: '原内容', date: '2026-10-06', original_ref: 'source-ref' },
        {
          id: 'old-event',
          title: '原活动',
          date: '2026-10-07',
          status: 'idea',
          kind: 'event',
          end_date: '2026-10-09',
          event_type: '行业',
          source: 'chat',
          url: 'https://example.com/post'
        }
      ]
    })
    expect(value.kind).toBe('planning_items')
    if (value.kind !== 'planning_items') {
      throw new Error('Unexpected result')
    }
    expect(value.items[0]).toMatchObject({
      id: 'old-content',
      status: 'idea',
      kind: 'content',
      original_ref: 'source-ref'
    })
    expect(value.items[1]).toMatchObject({
      kind: 'event',
      end_date: '2026-10-09',
      event_type: '行业',
      source: 'chat'
    })
  })

  it('supports old hosts without calendar hashes and optional new planning evidence', () => {
    const value = {
      kind: 'planning_item',
      category: 'ideas',
      entry: {
        id: 'old-idea',
        title: '原选题',
        source: '原引用',
        created: 1700000000,
        source_details: { id: 'reference' }
      }
    }
    expect(result(value)).toMatchObject({
      entry: { status: 'pending', created: 1700000000, source_details: { id: 'reference' } }
    })
    expect(
      easelContentResultSchema.safeParse({
        module: 'easel.content',
        workspace: { name: 'workspace' },
        sourceHashes: { ...originalHashes, 'calendar_ops.py': 'c'.repeat(64) },
        value
      }).success
    ).toBe(true)
  })

  it('rejects caller-supplied execution scope and malformed planning writes', () => {
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'schedule.create',
        title: '课程',
        date: '2026-10-06',
        workspace: '/other'
      }).success
    ).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({ operation: 'schedule.update', id: 'id', title: '课程' })
        .success
    ).toBe(false)
    expect(
      easelContentReadSchema.safeParse({
        operation: 'ideas.prepare',
        id: 'id',
        allowedSourceRoots: ['/other']
      }).success
    ).toBe(false)
    expect(
      easelContentReadSchema.safeParse({ operation: 'schedule.context', days: 0 }).success
    ).toBe(true)
    expect(
      easelContentReadSchema.safeParse({ operation: 'schedule.context', days: 999 }).success
    ).toBe(true)
  })

  it('accepts publish check requests and results', () => {
    expect(
      easelContentWriteSchema.parse({ operation: 'schedule.check', id: 'entry-1' })
    ).toMatchObject({
      operation: 'schedule.check'
    })
    expect(easelContentReadSchema.parse({ operation: 'ideas.checks', offset: 0 })).toMatchObject({
      operation: 'ideas.checks'
    })
    const value = result({
      kind: 'publish_check',
      category: 'schedule',
      entryId: 'entry-1',
      title: '课程介绍',
      verdict: 'attention',
      items: [
        { key: 'platform', ok: false, detail: '缺少发布平台 · Missing platform' },
        { key: 'title', ok: true, detail: '课程介绍' }
      ],
      created: 1700000000
    })
    expect(value.kind).toBe('publish_check')
    const listing = result({
      kind: 'publish_checks',
      category: 'schedule',
      total: 1,
      nextOffset: null,
      items: [
        {
          id: 'abc123def456',
          category: 'schedule',
          entryId: 'entry-1',
          title: '课程介绍',
          verdict: 'ok',
          items: [{ key: 'title', ok: true, detail: '课程介绍' }],
          created: 1700000000
        }
      ]
    })
    expect(listing.kind).toBe('publish_checks')
  })

  it('keeps original status normalization in the original owner', () => {
    expect(
      easelContentWriteSchema.parse({ operation: 'ideas.create', title: '', status: 'invalid' })
    ).toMatchObject({ title: '', status: 'invalid', note: '', source: '' })
    expect(
      easelContentWriteSchema.parse({
        operation: 'schedule.create',
        title: '',
        date: '2026-10-06',
        kind: 'invalid'
      })
    ).toMatchObject({ kind: 'invalid', status: 'idea', source: 'manual' })
  })
})
