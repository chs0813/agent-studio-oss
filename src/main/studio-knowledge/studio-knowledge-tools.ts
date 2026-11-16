import { z } from 'zod'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { EvolveCommandClient } from './evolve-command-client'

export const StudioSearchKnowledgeSchema = z
  .object({
    task: z.string().trim().min(1).max(500),
    department: z.string().trim().min(1).max(100).optional(),
    project: z.string().trim().min(1).max(100).optional()
  })
  .strict()

export const StudioKnowledgeFeedbackSchema = z
  .object({
    knowledgeId: z.string().regex(/^k-[a-f0-9]{16}$/),
    used: z.boolean(),
    helped: z.boolean().optional()
  })
  .strict()

const cardSchema = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  summary: z.string(),
  link: z.string()
})
const packSchema = z.object({ items: z.array(cardSchema) })

export const studioKnowledgeTools = [
  {
    name: STUDIO_TOOL_NAMES.searchKnowledge,
    description:
      'Look up the organization knowledge base (Evolve) before starting work: up to three reviewed SOPs, methods, failure notes or decisions that match the task, each with id, title, one-line summary and link. Read-only; open a link only when you need the full text.',
    inputSchema: z.toJSONSchema(StudioSearchKnowledgeSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.knowledgeFeedback,
    description:
      'Tell the knowledge base whether a card returned by studio_search_knowledge was actually used in this work (used), and if so whether it helped (helped). Report only cards you really read; this feeds the review of which knowledge stays active.',
    inputSchema: z.toJSONSchema(StudioKnowledgeFeedbackSchema)
  }
]

type KnowledgeClient = Pick<EvolveCommandClient, 'contextPack' | 'feedback'>
type ToolResult = { success: boolean; text: string }

let sharedClient: KnowledgeClient | null = null
const defaultClient = (): KnowledgeClient => (sharedClient ??= new EvolveCommandClient())

/** Runs a knowledge tool, or returns null when the tool is not one. Evolve stays the store. */
export async function executeStudioKnowledgeTool(
  tool: string,
  args: unknown,
  client: KnowledgeClient = defaultClient()
): Promise<ToolResult | null> {
  if (tool === STUDIO_TOOL_NAMES.searchKnowledge) {
    const input = StudioSearchKnowledgeSchema.parse(args)
    const response = await client.contextPack({
      task: input.task,
      ...(input.department ? { dept: input.department } : {}),
      ...(input.project ? { project: input.project } : {})
    })
    if (!response.ok) {
      // Evolve answers `empty` when nothing matches; that is a result, not a failure.
      return response.error.code === 'empty'
        ? { success: true, text: '知识库里没有与此任务相关的有效知识。' }
        : { success: false, text: `studio_knowledge_unavailable: ${response.error.code}` }
    }
    const pack = packSchema.safeParse(response.result)
    if (!pack.success) {
      return { success: false, text: 'studio_knowledge_unavailable: invalid' }
    }
    if (!pack.data.items.length) {
      return { success: true, text: '知识库里没有与此任务相关的有效知识。' }
    }
    return {
      success: true,
      text: [
        ...pack.data.items.map(
          (card) => `- ${card.id}（${card.type}）${card.title}：${card.summary}\n  ${card.link}`
        ),
        '[用上了哪条，就用 studio_knowledge_feedback 报告（used，以及 helped）；没用上的不必报告]'
      ].join('\n')
    }
  }
  if (tool === STUDIO_TOOL_NAMES.knowledgeFeedback) {
    const input = StudioKnowledgeFeedbackSchema.parse(args)
    const response = await client.feedback({
      knowledge_id: input.knowledgeId,
      used: input.used,
      ...(input.helped === undefined ? {} : { helped: input.helped })
    })
    return response.ok
      ? { success: true, text: '已记录。' }
      : { success: false, text: `studio_knowledge_unavailable: ${response.error.code}` }
  }
  return null
}
