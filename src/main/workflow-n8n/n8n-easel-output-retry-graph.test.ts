import { describe, expect, it } from 'vitest'
import { migrateN8nEaselOutputRetry } from './n8n-easel-output-retry-graph'
import { sameN8nNativeRetryGraph } from './n8n-native-failure-retry'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'

describe('closed migration of the generated Easel output reader', () => {
  it('adds only the current-stage pending branch and preserves canonical output, prefix, and approval consumers', async () => {
    const f = await easelPrefixFixture()
    const parent = { ...f.execution.workflowData, ...f.converted.draft }
    const migrated = migrateN8nEaselOutputRetry(parent, 'preview')
    expect(migrated.nodes).toHaveLength(parent.nodes.length + 1)
    for (const node of parent.nodes) {
      if (!['preview: Read native output', 'preview: Read delivery receipt'].includes(node.name)) {
        expect(migrated.nodes.find((next) => next.name === node.name)).toEqual(node)
      }
    }
    expect(
      migrated.nodes.find((node) => node.name === 'preview: Read native output')?.parameters.url
    ).toMatch(/\/tasks\/easel-output$/)
    expect(migrateN8nEaselOutputRetry(migrated, 'preview')).toBe(migrated)
    expect(sameN8nNativeRetryGraph(migrated, parent)).toBe(true)
    expect(migrated.connections).toMatchObject({
      'preview: Read native output': { main: [[{ node: 'preview: Easel output ready?' }]] },
      'preview: Easel output ready?': {
        main: [[{ node: 'preview: Human approval' }], [{ node: 'preview: Await native receipt' }]]
      }
    })
  })
  it('keeps unrelated edits outside the permitted migration', async () => {
    const f = await easelPrefixFixture()
    const parent = { ...f.execution.workflowData, ...f.converted.draft }
    const migrated = migrateN8nEaselOutputRetry(parent, 'build')
    migrated.nodes = migrated.nodes.map((node) =>
      node.name === 'Start' ? { ...node, notes: 'changed' } : node
    )
    expect(sameN8nNativeRetryGraph(migrated, parent)).toBe(false)
  })
  it('refuses changed polling edges, output credentials, and existing branch collisions', async () => {
    const f = await easelPrefixFixture()
    for (const field of ['connections', 'credentials', 'collision']) {
      const graph = structuredClone({ ...f.execution.workflowData, ...f.converted.draft })
      const node = graph.nodes.find((entry) => entry.name === 'build: Read native output')
      if (!node) {
        throw new Error('fixture node missing')
      }
      if (field === 'connections') {
        graph.connections = {}
      }
      if (field === 'credentials') {
        node.credentials = undefined
      }
      if (field === 'collision') {
        graph.nodes.push({
          id: 'collision',
          name: 'build: Easel output ready?',
          type: 'n8n-nodes-base.if',
          typeVersion: 2.3,
          position: [0, 0],
          parameters: {}
        })
      }
      expect(() => migrateN8nEaselOutputRetry(graph, 'build')).toThrow('definition_changed')
    }
  })
})
