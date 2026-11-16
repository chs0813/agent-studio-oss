import { describe, expect, it } from 'vitest'
import { easelContentReadSchema, easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'

describe('Subscription operations stay within the content contract', () => {
  it('requires write capability for collection, configuration, idea saving and output files', () => {
    for (const request of [
      { operation: 'rss.fetch', urls: ['https://feed.example/rss'] },
      {
        operation: 'rss.configure',
        urls: [],
        feedFile: 'feeds.txt',
        keyword: 'AI',
        since: 7,
        limit: 50
      },
      { operation: 'rss.saveIdea', id: 'a'.repeat(32) },
      { operation: 'rss.export', format: 'md' }
    ]) {
      expect(easelContentReadSchema.safeParse(request).success).toBe(false)
      expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
    }
    for (const urls of [
      ['file:///local/feed.xml'],
      ['https://user:password@feed.example/rss'],
      Array(51).fill('https://feed.example/rss')
    ]) {
      expect(easelContentWriteSchema.safeParse({ operation: 'rss.fetch', urls }).success).toBe(
        false
      )
    }
  })
  it('accepts old hosts without optional RSS provenance and empty new digests', () => {
    const source = {
      workspace: { name: 'workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) }
    }
    expect(
      easelContentResultSchema.safeParse({
        ...source,
        value: { kind: 'selection', selected: null }
      }).success
    ).toBe(true)
    expect(
      easelContentResultSchema.safeParse({
        ...source,
        value: {
          kind: 'rss_digest',
          updated: null,
          count: 0,
          items: [],
          sources: [],
          markdown: '',
          json: '',
          settings: { urls: [], feedFile: '', keyword: '', since: 0, limit: 50 }
        }
      }).success
    ).toBe(true)
  })
})
