import { z } from 'zod'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'

const choice = z.object({ value: z.string(), name: z.string(), description: z.string().optional() })
const selectConfig = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string().optional(),
  type: z.literal('select'),
  currentValue: z.string(),
  options: z.array(z.union([choice, z.object({ name: z.string(), options: z.array(choice) })]))
})
const config = z.discriminatedUnion('type', [
  selectConfig,
  z.object({
    id: z.string(),
    name: z.string(),
    category: z.string().optional(),
    type: z.literal('boolean'),
    currentValue: z.boolean()
  })
])
const modesSchema = z.object({
  currentModeId: z.string(),
  availableModes: z.array(
    z.object({ id: z.string(), name: z.string(), description: z.string().optional() })
  )
})
export const acpOptionsSnapshotSchema = z.object({
  configOptions: z.array(z.unknown()).optional(),
  modes: modesSchema.optional(),
  models: z.unknown().optional()
})

export function mapAcpConfigOptions(entries: unknown[]): SessionOptionDescriptor[] {
  return entries.flatMap((entry): SessionOptionDescriptor[] => {
    const result = config.safeParse(entry)
    if (!result.success) {
      return []
    }
    const value = result.data
    const category =
      value.id === 'model' || value.category === 'model'
        ? 'model'
        : value.id === 'thought_level' || value.category === 'thought_level'
          ? 'thought_level'
          : 'mode'
    return [
      {
        id: value.id,
        label: value.name,
        category,
        valueSource: 'reported',
        transport: 'agent-session',
        settable: true,
        kind:
          value.type === 'boolean'
            ? { type: 'boolean', currentValue: value.currentValue }
            : {
                type: 'select',
                currentValue: value.currentValue,
                choices: value.options.flatMap((option) =>
                  'options' in option
                    ? option.options.map((item) => ({
                        value: item.value,
                        label: item.name,
                        description: item.description,
                        group: option.name
                      }))
                    : [
                        {
                          value: option.value,
                          label: option.name,
                          description: option.description
                        }
                      ]
                )
              }
      }
    ]
  })
}

const modelsSchema = z.object({
  currentModelId: z.string().regex(/\S/),
  availableModels: z.array(
    z.object({
      modelId: z.string().regex(/\S/),
      name: z.string(),
      description: z.string().nullish()
    })
  )
})

export function mapAcpModels(raw: unknown): SessionOptionDescriptor | null {
  const parsed = modelsSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  return {
    id: 'model',
    label: 'Model',
    category: 'model',
    valueSource: 'reported',
    transport: 'agent-session',
    settable: true,
    kind: {
      type: 'select',
      currentValue: parsed.data.currentModelId,
      choices: parsed.data.availableModels.map((model) => ({
        value: model.modelId,
        label: model.name,
        description: model.description ?? undefined
      }))
    }
  }
}

/**
 * Some systems report a current model their own choice list omits (WorkBuddy on a session made
 * in its app, or Antigravity with a variant id). The picker would show nothing; list the model
 * the session runs, under its own id, so what is displayed matches what is running.
 */
export function withCurrentModelChoice(
  options: SessionOptionDescriptor[]
): SessionOptionDescriptor[] {
  return options.map((option) => {
    const kind = option.kind
    if (
      option.category !== 'model' ||
      kind.type !== 'select' ||
      !kind.currentValue ||
      kind.choices.some((choice) => choice.value === kind.currentValue)
    ) {
      return option
    }
    return {
      ...option,
      kind: {
        ...kind,
        choices: [{ value: kind.currentValue, label: kind.currentValue }, ...kind.choices]
      }
    }
  })
}
