import type { SessionOptionDescriptor, SessionOptionValue } from './native-chat-session-options'
import type { NativeSessionBinding } from './native-session-adapter-types'
import type { NativeSessionAnswerForm } from './native-session-inbox-answer'

export type NativeSessionApproval = {
  id: string
  title: string
  detail?: string
  options: { id: string; label: string }[]
  /** Set when the request is a question that takes several choices or typed text. */
  answerForm?: NativeSessionAnswerForm
}

export type NativeSessionCommand = {
  name: string
  description?: string
  /** Prompt commands stay in the composer so the user supplies the objective. */
  currentValue?: string
  clearCommand?: string
  input?: 'prompt' | 'text'
}

export type NativeSessionControlsSnapshot = {
  options: SessionOptionDescriptor[]
  commands: NativeSessionCommand[]
  approvals: NativeSessionApproval[]
  /** Provider-reported configuration for this exact session. This identifies
   * the model future turns inherit; it is not proof that a model turn ran. */
  reportedModel?: {
    id: string
    source: 'session-configuration'
  }
}

export function readOnlyNativeSessionControls(
  snapshot: NativeSessionControlsSnapshot
): NativeSessionControlsSnapshot {
  return {
    ...snapshot,
    options: snapshot.options.map((option) => ({ ...option, settable: false }))
  }
}

export type NativeSessionControls = {
  /** Explicit idle refresh; ordinary snapshot reads must not restart a live owner. */
  refreshSessionControls?(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot>
  acknowledgeSessionApproval?(binding: NativeSessionBinding, requestId: string): Promise<void>
  getSessionControls(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot>
  setSessionControl(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot>
  runSessionCommand(
    binding: NativeSessionBinding,
    command: string,
    argument?: string
  ): Promise<void>
  respondSessionApproval(
    binding: NativeSessionBinding,
    requestId: string,
    optionId: string
  ): Promise<void>
}

export type NativeSessionPendingApproval = {
  binding: NativeSessionBinding
  approval: NativeSessionApproval
}

export type NativeSessionApprovalInboxSnapshot = {
  items: NativeSessionPendingApproval[]
  unavailableBindings: NativeSessionBinding[]
}
