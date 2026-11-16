import { z } from 'zod'

/** Native picker values carry provider and model; slash commands require separate arguments. */
export function hermesModelSelection(value: string): { model: string; provider?: string } {
  if (!value.startsWith('[')) {
    return { model: value }
  }
  const [provider, model] = z.tuple([z.string(), z.string()]).parse(JSON.parse(value))
  return { model, provider }
}

export function hermesModelSelectionCommand(value: string): string {
  const { model, provider } = hermesModelSelection(value)
  return provider ? `${model} --provider ${provider} --session` : model
}
