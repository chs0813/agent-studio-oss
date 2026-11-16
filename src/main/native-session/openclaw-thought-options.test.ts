import { expect, it, vi } from 'vitest'
import { AcpSessionControls } from './acp-session-controls'
import { openClawThoughtOptions } from './openclaw-thought-options'

it('keeps the native Gateway default selectable after ACP returns explicit levels only', async () => {
  const changed = vi.fn(),
    request = vi.fn()
  const controls = new AcpSessionControls(
    { agent: 'openclaw', sessionId: 'stored' },
    {
      request,
      sessionId: () => 'runtime',
      busy: () => false,
      changed,
      normalizeOptions: openClawThoughtOptions,
      setOverride: async (id, value) => {
        expect([id, value]).toEqual(['thought_level', 'adaptive'])
        controls.remember(snapshot('adaptive'))
        return true
      }
    }
  )
  function snapshot(currentValue: string) {
    return {
      configOptions: [
        {
          id: 'thought_level',
          name: 'Thought',
          category: 'thought_level',
          type: 'select',
          currentValue,
          options: [{ value: 'off', name: 'Off' }]
        }
      ]
    }
  }
  controls.remember(snapshot('off'))
  const result = await controls.set('thought_level', 'adaptive')
  expect(result.options[0]?.kind).toMatchObject({ currentValue: 'adaptive' })
  expect(request).not.toHaveBeenCalled()
  expect(changed).toHaveBeenCalledOnce()
})
