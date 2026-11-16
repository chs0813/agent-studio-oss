import type { AutomationAuthorityRef } from '../../../../shared/automation-owner-ref'
import type { AutomationUpdateInput } from '../../../../shared/automations-types'
import {
  AUTOMATION_STUDIO_ACTIONS_RUNTIME_CAPABILITY,
  AUTOMATION_STUDIO_ACTIONS_UPDATE_REQUIRED_MESSAGE
} from '../../../../shared/protocol-version'
import { requiresStudioAutomationSupport } from '../../../../shared/studio-automation'
import { assertAuthorityCapability } from './automation-capability-probe'

/** Older hosts strip these fields and could turn an event-triggered prompt into scheduled work. */
export async function assertStudioAutomationWriteSupported(
  authority: AutomationAuthorityRef,
  input: AutomationUpdateInput
): Promise<void> {
  if (requiresStudioAutomationSupport(input)) {
    await assertAuthorityCapability(
      authority,
      AUTOMATION_STUDIO_ACTIONS_RUNTIME_CAPABILITY,
      AUTOMATION_STUDIO_ACTIONS_UPDATE_REQUIRED_MESSAGE
    )
  }
}
