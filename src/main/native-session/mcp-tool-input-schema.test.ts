import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { nativeExportDefinitions } from '../media/easel-native-export-requests'
import { roomOrganizationTools } from '../room-v2/room-v2-organization-tools'
import { roomTicketTools } from '../room-v2/room-v2-ticket-tools'
import { studioMessagingTools } from '../studio-messaging/studio-agent-messaging'
import { studioApprovalTools } from '../studio-messaging/studio-approval-queue'
import { mcpToolInputSchema } from './mcp-tool-input-schema'
import { answerRoomMcpMessage } from './room-mcp-messages'

describe('mcpToolInputSchema', () => {
  it('keeps an object schema as is', () => {
    const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }
    expect(mcpToolInputSchema(schema)).toBe(schema)
  })

  it('advertises a union of object variants as one object of every field', () => {
    expect(
      mcpToolInputSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        oneOf: [
          {
            type: 'object',
            properties: { mode: { const: 'list' }, id: { type: 'string' } },
            required: ['mode', 'id'],
            additionalProperties: false
          },
          {
            type: 'object',
            properties: {
              mode: { const: 'add' },
              id: { type: 'string' },
              text: { type: 'string' }
            },
            required: ['mode', 'text'],
            additionalProperties: false
          }
        ]
      })
    ).toEqual({
      type: 'object',
      properties: {
        mode: { anyOf: [{ const: 'list' }, { const: 'add' }] },
        id: { type: 'string' },
        text: { type: 'string' }
      },
      required: ['mode']
    })
  })

  it('falls back to an empty object for a schema that is no object union', () => {
    expect(mcpToolInputSchema({ type: 'string' })).toEqual({ type: 'object' })
  })

  it('serves every Studio and Easel tool with a top-level object schema', async () => {
    const definitions = [
      ...nativeExportDefinitions,
      ...roomOrganizationTools,
      ...roomTicketTools,
      ...studioMessagingTools,
      ...studioApprovalTools
    ]
    const reply = await answerRoomMcpMessage(
      { id: 1, method: 'tools/list' },
      {
        serverName: 'studio_room',
        tools: { definitions, execute: async () => ({ success: true, text: '' }) },
        binding: { agent: 'claude', sessionId: 's' },
        turnId: null,
        callId: 'c',
        isCurrent: () => true
      }
    )
    const tools = z
      .array(z.object({ inputSchema: z.object({ type: z.literal('object') }).loose() }))
      .parse('result' in reply ? reply.result.tools : null)
    expect(tools).toHaveLength(definitions.length)
  })
})
