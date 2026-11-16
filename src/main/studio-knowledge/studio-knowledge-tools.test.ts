import { describe, expect, it } from 'vitest'
import type { ProcessSpec } from '../../shared/child-process/run-process'
import { EvolveCommandClient } from './evolve-command-client'
import { executeStudioKnowledgeTool, studioKnowledgeTools } from './studio-knowledge-tools'

const ok = (result: unknown) =>
  JSON.stringify({ schema_version: 'evolve-api.v1', ok: true, result })
const fail = (code: string) =>
  JSON.stringify({ schema_version: 'evolve-api.v1', ok: false, error: { code } })

function clientReturning(stdout: string, code = 0) {
  const calls: ProcessSpec[] = []
  const client = new EvolveCommandClient({
    run: async (spec) => {
      calls.push(spec)
      return { code, signal: null, stdout, stderr: '', timedOut: false }
    }
  })
  return { client, calls }
}

const card = {
  id: 'k-0123456789abcdef',
  type: 'sop',
  title: '工单派发排查',
  summary: '先查房间投递，再查队列',
  link: 'obsidian://open?vault=x&file=y',
  status: 'active',
  unreviewed: false
}

describe('studio knowledge tools', () => {
  it('advertises the two tools with JSON schemas', () => {
    expect(studioKnowledgeTools.map((tool) => tool.name)).toEqual([
      'studio_search_knowledge',
      'studio_knowledge_feedback'
    ])
    expect(studioKnowledgeTools[0].inputSchema).toMatchObject({ type: 'object' })
  })

  it('searches through context_pack with Evolve field names and returns compact cards', async () => {
    const { client, calls } = clientReturning(ok({ items: [card] }))
    const result = await executeStudioKnowledgeTool(
      'studio_search_knowledge',
      { task: '修复派发', department: '工程开发部' },
      client
    )
    expect(calls[0].args).toEqual(['-m', 'evolve', 'context_pack'])
    expect(JSON.parse(calls[0].input ?? '')).toEqual({ task: '修复派发', dept: '工程开发部' })
    expect(result?.success).toBe(true)
    expect(result?.text).toContain('k-0123456789abcdef（sop）工单派发排查：先查房间投递，再查队列')
    expect(result?.text).toContain('studio_knowledge_feedback')
  })

  it('treats an empty pack as a result and other errors as unavailable', async () => {
    const empty = await executeStudioKnowledgeTool(
      'studio_search_knowledge',
      { task: 'x' },
      clientReturning(fail('empty')).client
    )
    expect(empty).toEqual({ success: true, text: '知识库里没有与此任务相关的有效知识。' })
    const down = await executeStudioKnowledgeTool(
      'studio_search_knowledge',
      { task: 'x' },
      clientReturning('', 1).client
    )
    expect(down).toEqual({ success: false, text: 'studio_knowledge_unavailable: unavailable' })
  })

  it('reports feedback with the Evolve contract and rejects bad ids before spawning', async () => {
    const { client, calls } = clientReturning(ok({ recorded: true }))
    const result = await executeStudioKnowledgeTool(
      'studio_knowledge_feedback',
      { knowledgeId: card.id, used: true, helped: true },
      client
    )
    expect(result).toEqual({ success: true, text: '已记录。' })
    expect(calls[0].args).toEqual(['-m', 'evolve', 'feedback'])
    expect(JSON.parse(calls[0].input ?? '')).toEqual({
      knowledge_id: card.id,
      used: true,
      helped: true
    })
    await expect(
      executeStudioKnowledgeTool(
        'studio_knowledge_feedback',
        { knowledgeId: 'bad', used: true },
        client
      )
    ).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  it('returns null for other tools', async () => {
    expect(
      await executeStudioKnowledgeTool('studio_list_rooms', {}, clientReturning('').client)
    ).toBeNull()
  })
})
