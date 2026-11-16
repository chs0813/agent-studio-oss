import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../persistence'
import type { AutomationCreateInput } from '../../shared/automations-types'
import type { AutomationWorkflowRef } from '../../shared/automation-workflow-ref'
import type { PersistedState } from '../../shared/persisted-state-types'

/** Seed a previously stored reference, then exercise the actual Store loader and service. */
export async function loadRetainedWorkflowAutomationFixture(input: {
  directory: string
  store: Store
  automation: AutomationCreateInput & { workflowRef: AutomationWorkflowRef }
  reload: () => Promise<Store>
}) {
  const { workflowRef, ...definition } = input.automation
  const created = input.store.createAutomation(definition)
  input.store.flushOrThrow()
  const file = join(input.directory, 'orca-data.json')
  // This snapshot is the real Store's own serialization in the test-owned directory.
  const snapshot: PersistedState = JSON.parse(readFileSync(file, 'utf8'))
  const retained = snapshot.automations.find((entry) => entry.id === created.id)
  if (!retained) {
    throw new Error('retained_automation_fixture_missing')
  }
  retained.workflowRef = workflowRef
  writeFileSync(file, JSON.stringify(snapshot))
  const store = await input.reload()
  const automation = store.listAutomations().find((entry) => entry.id === created.id)
  if (!automation) {
    throw new Error('retained_automation_fixture_not_loaded')
  }
  return { store, automation }
}
