import { vi } from 'vitest'
import { getDefaultPersistedState } from '../../shared/constants'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type {
  StudioOrganizationReader,
  StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioRoutine } from '../../shared/studio-routine'
import {
  createAutomationRun,
  updateAutomationRun
} from '../persistence/scheduling-automations/automation-run-operations'
import {
  advanceAutomationNextRun,
  getLatestAutomationOccurrence
} from '../persistence/scheduling-automations/automation-schedule-operations'
import { writeRoutineAutomations } from './routine-automation-persistence'
import { StudioAutomationActions } from './studio-automation-actions'
import type { AutomationRunWriter } from './automation-run-writer'

export const monday8 = new Date(2026, 9, 26, 8).getTime()
export const hour = 60 * 60 * 1000
export const routine: StudioRoutine = {
  id: 'scout',
  title: '每周商机搜寻',
  goal: '找商机',
  schedule: '0 9 * * 1',
  review: 'auto',
  enabled: true,
  createdAt: monday8 - 24 * hour
}

export function studioAutomationFixture(
  workflows?: ConstructorParameters<typeof StudioAutomationActions>[0]['workflows'],
  readOrganization?: StudioOrganizationReader,
  rooms?: ConstructorParameters<typeof StudioAutomationActions>[0]['rooms']
) {
  const state = getDefaultPersistedState('/isolated-automations')
  const tickets: StudioTicket[] = []
  const organization = (): StudioOrganizationSnapshot => ({
    schemaVersion: 1,
    directoryRevision: 1,
    roles: [],
    agents: [],
    organizationUnits: [
      { id: 'bd', name: '商业开发部', kind: 'department', parentId: null, routines: [routine] }
    ]
  })
  writeRoutineAutomations(
    { state, storageAuthority: 'desktop', flush: () => {}, recordCreated: () => {} },
    { ...emptyDirectoryGovernance(), organizationUnits: organization().organizationUnits }
  )
  const open = vi.fn((ticket: StudioTicket) => {
    const existing = tickets.find((entry) => entry.ticketId === ticket.ticketId)
    if (existing) {
      return existing
    }
    const opened = { ...ticket, status: 'open' as const }
    tickets.push(opened)
    return opened
  })
  const operations = {
    state,
    flush: () => {},
    recordManualRun: () => {},
    getWorkspaceDisplayName: () => null
  }
  const runs: AutomationRunWriter = {
    createRun: (automation, at, trigger, eventKey) =>
      createAutomationRun(operations, automation, at, trigger, eventKey),
    updateRun: (result) => updateAutomationRun(operations, result),
    repeatSkip: () => null
  }
  const requesterForRoutine = vi.fn<(unitId: string) => StudioTicket['requester']>(() => ({
    kind: 'operator'
  }))
  const isQuotaPaused = vi.fn((_ticket: StudioTicket) => false)
  const actions = new StudioAutomationActions({
    organization: readOrganization ?? organization,
    rooms,
    tickets: {
      list: () => tickets,
      requesterForRoutine,
      isQuotaPaused,
      open,
      supersedeRoutine: (ticketId, note) => {
        const index = tickets.findIndex((ticket) => ticket.ticketId === ticketId)
        tickets[index] = { ...tickets[index]!, status: 'accepted', reviewNote: note }
        return true
      }
    },
    workflows,
    store: {
      listAutomations: () => state.automations,
      listAutomationRuns: (id) =>
        state.automationRuns.filter((run) => !id || run.automationId === id),
      getLatestAutomationOccurrence,
      advanceAutomationNextRun: (id, now) => advanceAutomationNextRun(state, () => {}, id, now)
    }
  })
  return {
    state,
    tickets,
    open,
    actions,
    requesterForRoutine,
    isQuotaPaused,
    runs,
    async tick(now: number) {
      const automation = state.automations[0]!
      if (automation.nextRunAt > now) {
        return []
      }
      const count = tickets.length
      await actions.evaluate(automation, now, runs)
      return tickets.slice(count)
    }
  }
}
