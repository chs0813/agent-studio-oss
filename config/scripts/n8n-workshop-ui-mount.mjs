import React, { useState } from 'react'
import { WorkshopWorkflowTask } from '../../src/renderer/src/components/factory/WorkshopWorkflowTask.tsx'

/** Isolated source UI harness: actual saved test identity and actual Easel prompt, no new Agent. */
export function WorkshopAcceptanceMount() {
  const [input, setInput] = useState(null)
  const prepare = async () => {
    const [agent, source] = await Promise.all([
      window.n8nAcceptance.easelAgent(),
      window.n8nAcceptance.easelSource()
    ])
    const node = source.nodes.find((entry) => entry.type === 'agent_task')
    if (!node?.config.promptTemplate || !agent?.id) {
      throw new Error('actual_workshop_source_required')
    }
    setInput({ agent, prompt: node.config.promptTemplate })
  }
  return React.createElement(
    'section',
    { 'data-workshop-source-acceptance': true },
    React.createElement('button', { onClick: () => void prepare() }, 'Prepare workshop production'),
    input &&
      React.createElement(WorkshopWorkflowTask, {
        workshopKey: 'agent-studio.easel',
        workspaceId: input.agent.workspaceId,
        prompt: input.prompt,
        agent: input.agent
      })
  )
}
