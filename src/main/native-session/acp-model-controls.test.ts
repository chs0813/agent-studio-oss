import { describe, expect, it, vi } from 'vitest'
import { AcpSessionControls } from './acp-session-controls'

const models = {
  currentModelId: 'original-model',
  availableModels: [
    { modelId: 'original-model', name: 'Original', description: null },
    { modelId: 'selected-model', name: 'Selected', description: 'Native description' }
  ]
}
const modernModel = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'modern-model',
  options: [{ value: 'modern-model', name: 'Modern' }]
}

function setup() {
  const request = vi.fn(
    async (_method: string, _params: Record<string, unknown>): Promise<unknown> => ({})
  )
  const changed = vi.fn()
  let ready = true
  const controls = new AcpSessionControls(
    { agent: 'workbuddy', sessionId: 'native-sid' },
    {
      request,
      changed,
      busy: () => false,
      ready: () => ready,
      sessionId: () => 'native-sid'
    }
  )
  const update = (value: Record<string, unknown>, sessionId = 'native-sid') =>
    controls.update({ sessionId, update: { sessionUpdate: 'model_update', ...value } })
  return {
    controls,
    request,
    changed,
    update,
    setReady: (value: boolean) => {
      ready = value
    }
  }
}

describe('ACP original model protocol', () => {
  it('maps legacy native models without an invented alias or duplicate picker', () => {
    const { controls } = setup()
    controls.remember({ models })
    expect(controls.read().options).toEqual([
      expect.objectContaining({
        id: 'model',
        category: 'model',
        valueSource: 'reported',
        transport: 'agent-session',
        kind: {
          type: 'select',
          currentValue: 'original-model',
          choices: [
            { value: 'original-model', label: 'Original', description: undefined },
            { value: 'selected-model', label: 'Selected', description: 'Native description' }
          ]
        }
      })
    ])
  })

  it('uses the legacy model method and preserves the native session ID', async () => {
    const { controls, request } = setup()
    controls.remember({ models })
    const snapshot = await controls.set('model', 'selected-model')
    expect(request).toHaveBeenCalledExactlyOnceWith('session/set_model', {
      sessionId: 'native-sid',
      modelId: 'selected-model'
    })
    expect(snapshot.options[0]?.kind).toMatchObject({ currentValue: 'selected-model' })
  })

  it('keeps modern config controls authoritative when both protocols are advertised', async () => {
    const { controls, request, update } = setup()
    controls.remember({ models, configOptions: [modernModel] })
    update({ ...models, currentModelId: 'selected-model' })
    expect(controls.read().options).toHaveLength(1)
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'modern-model' })
    request.mockResolvedValueOnce({ configOptions: [modernModel] })
    await controls.set('model', 'modern-model')
    expect(request).toHaveBeenCalledWith('session/set_config_option', {
      sessionId: 'native-sid',
      configId: 'model',
      value: 'modern-model'
    })
  })

  it('retains legacy models through unrelated native config updates', async () => {
    const { controls, request } = setup()
    controls.remember({ models })
    controls.remember({
      configOptions: [{ id: 'multitask', name: 'Multitask', type: 'boolean', currentValue: false }]
    })
    expect(controls.read().options).toHaveLength(2)
    await controls.set('model', 'selected-model')
    expect(request.mock.calls[0]?.[0]).toBe('session/set_model')
  })

  it('accepts catalog and current-model updates only for its original owner', () => {
    const { controls, update } = setup()
    controls.remember({ models })
    update({ currentModelId: 'selected-model' }, 'foreign-sid')
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'original-model' })
    update({ ...models, currentModelId: 'selected-model' })
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'selected-model' })
    update({ currentModelId: 'original-model' })
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'original-model' })
  })

  it('replays an early catalog and later current value after load establishes the owner', () => {
    const { controls, update, setReady } = setup()
    setReady(false)
    update(models)
    update({ currentModelId: 'selected-model' })
    controls.remember({ models: { ...models, availableModels: [] } })
    setReady(true)
    expect(controls.read().options[0]?.kind).toMatchObject({
      currentValue: 'selected-model',
      choices: expect.any(Array)
    })
    const kind = controls.read().options[0]?.kind
    expect(kind?.type === 'select' && kind.choices).toHaveLength(2)
  })

  it('does not replay an older current value after a more recent early catalog', () => {
    const { controls, update, setReady } = setup()
    setReady(false)
    update(models)
    update({ currentModelId: 'selected-model' })
    update(models)
    controls.remember({ models })
    setReady(true)
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'original-model' })
  })

  it('accepts the original explicit model acknowledgement as well as an empty ACP success', async () => {
    const { controls, request } = setup()
    controls.remember({ models })
    request.mockResolvedValueOnce({ modelId: 'selected-model' })
    expect((await controls.set('model', 'selected-model')).options[0]?.kind).toMatchObject({
      currentValue: 'selected-model'
    })
  })

  it('does not lose valid settings when a legacy model snapshot is malformed', () => {
    const { controls } = setup()
    controls.remember({ models: { currentModelId: 7 }, configOptions: [modernModel] })
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'modern-model' })
  })

  it('rejects an unadvertised model without contacting the original process', async () => {
    const { controls, request } = setup()
    controls.remember({ models })
    await expect(controls.set('model', 'unknown')).rejects.toThrow('unsupported')
    expect(request).not.toHaveBeenCalled()
  })

  it('does not report a rejected or conflicting native change as successful', async () => {
    const { controls, request } = setup()
    controls.remember({ models })
    request.mockRejectedValueOnce(new Error('original rejection'))
    await expect(controls.set('model', 'selected-model')).rejects.toThrow('original rejection')
    request.mockResolvedValueOnce({ modelId: 'other-model' })
    await expect(controls.set('model', 'selected-model')).rejects.toThrow('result_invalid')
    expect(controls.read().options[0]?.kind).toMatchObject({ currentValue: 'original-model' })
  })
})

describe('current model missing from the reported choices', () => {
  it('lists the running model so the picker shows it, without making it selectable elsewhere', async () => {
    const { controls } = setup()
    controls.remember({
      configOptions: [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: 'deepseek-v4.1-flash',
          options: [{ value: 'fast-model', name: 'Fast' }]
        }
      ]
    })
    const model = controls.read().options.find((option) => option.id === 'model')
    expect(model?.kind).toMatchObject({
      currentValue: 'deepseek-v4.1-flash',
      choices: [
        { value: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
        { value: 'fast-model', label: 'Fast' }
      ]
    })
  })
})
