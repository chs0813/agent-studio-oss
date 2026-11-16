import { describe, expect, it } from 'vitest'
import { easelContentReadSchema, easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'

describe('Easel original hot-list contract', () => {
  it('retains the original CSV/default/limit inputs and separates reads from idea writes', () => {
    expect(easelContentReadSchema.parse({ operation: 'trends.list' })).toEqual({
      operation: 'trends.list',
      platforms: 'weibo,douyin,zhihu',
      limit: 12
    })
    expect(
      easelContentReadSchema.safeParse({
        operation: 'trends.list',
        platforms: 'weibo,unknown',
        limit: 999
      }).success
    ).toBe(true)
    expect(
      easelContentReadSchema.safeParse({
        operation: 'trends.prepare',
        platform: 'weibo',
        title: '题目'
      }).success
    ).toBe(true)
    expect(
      easelContentReadSchema.safeParse({
        operation: 'trends.saveIdea',
        platform: 'weibo',
        title: '题目'
      }).success
    ).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'trends.saveIdea',
        platform: 'weibo',
        title: '题目'
      }).success
    ).toBe(true)
    expect(
      easelContentReadSchema.safeParse({
        operation: 'trends.list',
        sourceUrl: 'http://localhost',
        workspace: '/tmp'
      }).success
    ).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'trends.saveIdea',
        platform: 'custom',
        title: '题目'
      }).success
    ).toBe(false)
  })
  it('keeps actual retrieval provenance separate from unavailable and stale results', () => {
    const result = {
      module: 'easel.content',
      workspace: { name: 'work' },
      sourceHashes: {
        'persona.py': 'a'.repeat(64),
        'templates.py': 'b'.repeat(64),
        'trends.py': 'c'.repeat(64)
      },
      value: {
        kind: 'trends',
        updated: 1000,
        trends: [
          {
            platform: 'weibo',
            label: '微博',
            sourceUrl: 'https://source',
            fetchedAt: 500,
            availability: 'stale',
            items: [{ title: '旧题目', hot: '10', url: 'https://story' }],
            errors: [{ sourceUrl: 'https://source', message: 'HTTP 503' }]
          }
        ]
      }
    }
    expect(easelContentResultSchema.safeParse(result).success).toBe(true)
    expect(
      easelContentResultSchema.safeParse({
        ...result,
        value: {
          ...result.value,
          trends: [{ ...result.value.trends[0], availability: 'live', fetchedAt: 'now' }]
        }
      }).success
    ).toBe(false)
    expect(
      easelContentResultSchema.safeParse({
        ...result,
        value: {
          ...result.value,
          trends: [
            {
              ...result.value.trends[0],
              availability: 'unavailable',
              items: [],
              sourceUrl: null,
              fetchedAt: null
            }
          ]
        }
      }).success
    ).toBe(true)
  })
})
