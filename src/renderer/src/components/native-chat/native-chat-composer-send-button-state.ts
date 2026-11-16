export function nativeChatComposerTransportState(
  useNativeProviderTransport: boolean,
  canSend: boolean,
  targetPtyId: string | null
): readonly [boolean, boolean] {
  return useNativeProviderTransport
    ? [true, !canSend]
    : [targetPtyId !== null, targetPtyId === null || !canSend]
}

export function nativeChatComposerSendButtonDisabled(args: {
  isWorking: boolean
  hasPty: boolean
  canStop: boolean
  disabled: boolean
  hasPendingAttachment: boolean
  hasDraft: boolean
  hasAttachment: boolean
}): boolean {
  return args.isWorking
    ? !args.hasPty || !args.canStop
    : args.disabled || args.hasPendingAttachment || (!args.hasDraft && !args.hasAttachment)
}
