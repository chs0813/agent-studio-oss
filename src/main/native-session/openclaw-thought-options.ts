import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'

/** ACP omits the native default alias after selecting an explicit level. */
export function openClawThoughtOptions(
  options: SessionOptionDescriptor[]
): SessionOptionDescriptor[] {
  return options.map((option) => {
    if (
      option.id !== 'thought_level' ||
      option.kind.type !== 'select' ||
      option.kind.choices.some((choice) => choice.value === 'adaptive')
    ) {
      return option
    }
    return {
      ...option,
      kind: {
        ...option.kind,
        choices: [
          ...option.kind.choices,
          {
            value: 'adaptive',
            label: 'Gateway default',
            description: 'Use the Gateway session default thought level.'
          }
        ]
      }
    }
  })
}
