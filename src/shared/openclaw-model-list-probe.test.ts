import { describe, expect, it } from 'vitest'
import { parseOpenClawModelList } from './openclaw-model-list-probe'

describe('parseOpenClawModelList', () => {
  it('reads available models and keeps the system default distinct from session state', () => {
    expect(
      parseOpenClawModelList(
        JSON.stringify({
          count: 4,
          models: [
            {
              key: 'agentgateway/agent-gateway-auto',
              name: 'Agent Gateway (auto)',
              available: true,
              tags: ['default']
            },
            { key: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', available: true },
            { key: 'offline/model', name: 'Offline', available: false },
            { key: 'deepseek/deepseek-chat', name: 'Duplicate', available: true }
          ]
        })
      )
    ).toEqual([
      { id: 'agentgateway/agent-gateway-auto', label: 'Agent Gateway (auto)' },
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat' }
    ])
  })

  it.each(['', 'not json', '[]', '{}', '{"models":null}'])(
    'rejects malformed catalog payload %j',
    (stdout) => {
      expect(parseOpenClawModelList(stdout)).toEqual([])
    }
  )

  it('falls back to an id label when OpenClaw omits the display name', () => {
    expect(
      parseOpenClawModelList(JSON.stringify({ models: [{ key: 'provider/model-name' }] }))
    ).toEqual([{ id: 'provider/model-name', label: 'Provider Model Name' }])
  })
})
