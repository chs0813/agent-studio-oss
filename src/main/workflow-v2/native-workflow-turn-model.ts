import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { prepareStudioSessionModel } from '../studio-staffing/studio-session-model-policy'
import { isNativeChatModelOption } from '../../shared/native-chat-session-options'

/** Read the original picker after the next-turn policy; provenance never substitutes for its value. */
export async function selectNativeWorkflowTurnModel(
  binding: NativeSessionBinding,
  adapter: NativeSessionAdapter
): Promise<NativeSessionBinding> {
  await prepareStudioSessionModel(binding, adapter)
  try {
    const controls = await adapter.getSessionControls?.(binding)
    const option = controls?.options.find(isNativeChatModelOption)
    const model = option?.kind.currentValue
    return typeof model === 'string' && model ? { ...binding, model } : binding
  } catch {
    return binding
  }
}
