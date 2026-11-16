import { describe, expect, it } from 'vitest'
import { AcpSessionControls } from './acp-session-controls'

describe.each(['workbuddy', 'grok', 'openclaw'])('%s native approval details', (agent) => {
  it.each([
    {
      toolCall: {
        _meta: { 'codebuddy.ai/toolName': 'DelegateTool' },
        rawInput: { toolId: 'original-provider__studio_canary_ping', input: {} }
      },
      title: 'DelegateTool',
      detail: JSON.stringify(
        { toolId: 'original-provider__studio_canary_ping', input: {} },
        null,
        2
      )
    },
    {
      toolCall: {
        _meta: {
          'codebuddy.ai/toolName': 'studio_canary_ping',
          'codebuddy.ai/description': 'Read the test marker'
        }
      },
      title: 'studio_canary_ping',
      detail: 'Read the test marker'
    },
    {
      toolCall: {
        _meta: {
          'codebuddy.ai/toolName': 'delegate',
          'codebuddy.ai/effectiveToolName': 'studio_canary_ping'
        }
      },
      title: 'studio_canary_ping',
      detail: undefined
    },
    {
      toolCall: { title: 'Original title', _meta: { 'codebuddy.ai/toolName': 'delegate' } },
      title: 'Original title',
      detail: undefined
    },
    {
      toolCall: { _meta: 'invalid' },
      title: 'Permission request',
      detail: undefined
    }
  ])(
    'preserves provider-owned tool identity without changing approval choices',
    async ({ toolCall, title, detail }) => {
      const binding = { agent, sessionId: 'native-approval-sid' }
      const controls = new AcpSessionControls(binding, {
        request: async () => ({}),
        changed: () => {},
        busy: () => false,
        ready: () => true,
        sessionId: () => binding.sessionId
      })
      controls.read()
      const pending = controls.requestApproval({
        sessionId: binding.sessionId,
        toolCall,
        options: [
          { optionId: 'allow', name: 'Allow' },
          { optionId: 'reject', name: 'Reject' }
        ]
      })
      const approval = controls.read().approvals[0]
      expect(approval).toMatchObject({
        title,
        options: [
          { id: 'allow', label: 'Allow' },
          { id: 'reject', label: 'Reject' }
        ]
      })
      expect(approval?.detail).toBe(detail)
      if (!approval) {
        throw new Error('native_approval_missing')
      }
      controls.approvals.respond(binding, approval.id, 'allow')
      await expect(pending).resolves.toBe('allow')
    }
  )
})
