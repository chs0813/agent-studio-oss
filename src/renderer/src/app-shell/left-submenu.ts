import type { TopLevelView } from '../../../shared/ui-chrome-types'
import { isTopLevelView } from '../../../shared/top-level-view'
import { translate } from '@/i18n/i18n'

/**
 * One entry a top-level area offers in the collection column.
 *
 * Why the label is a function rather than a key/fallback pair: `translate` has to run when the
 * column renders, not when this module loads, or the label would freeze on whatever language was
 * active first. Keeping the call here — beside the entry it names — also keeps each key a literal
 * argument, which is what the localization catalog verifier scans for. A `labelKey` field holding
 * the key as data would be invisible to that verifier, so an area could add entries the catalog
 * never learns about and nothing would fail.
 */
export type LeftSubmenuEntry = {
  id: string
  label: () => string
}

/** The sub-menu an area puts in the collection column: a heading and the entries under it. */
export type LeftSubmenu = {
  title: () => string
  entries: readonly LeftSubmenuEntry[]
}

/**
 * The workflow engine entry ids.
 *
 * Why they are named constants: the collection column builds the entries from them and the
 * workspace column branches on them, so a literal typed twice is a switch that can silently stop
 * matching its own list. Both sides import these instead.
 */
export const WORKFLOW_N8N_ENTRY_ID = 'n8n'
export const WORKFLOW_RETAINED_RUN_ENTRY_ID = 'easel'
export const WORKFLOW_STUDIO_ENTRY_ID = 'studio'

/**
 * Studio owns methods; n8n remains a connector and historical run links keep their original id.
 */
const WORKFLOW_SUBMENU: LeftSubmenu = {
  title: () => translate('agentStudio.leftSubmenu.workflowTitle', 'Workflow'),
  entries: [
    {
      id: WORKFLOW_STUDIO_ENTRY_ID,
      label: () => translate('agentStudio.methodLibrary.title', 'Method library')
    },
    {
      id: WORKFLOW_N8N_ENTRY_ID,
      label: () => translate('agentStudio.leftSubmenu.workflowN8n', 'n8n workflow')
    },
    {
      id: WORKFLOW_RETAINED_RUN_ENTRY_ID,
      label: () => translate('agentStudio.leftSubmenu.workflowHistory', 'Historical tasks')
    }
  ]
}

/**
 * Existing Easel shared capabilities come first. The six business workshops retain explicit
 * unavailable states until their own execution paths are connected.
 */
const SUPER_FACTORY_SUBMENU: LeftSubmenu = {
  title: () => translate('agentStudio.leftSubmenu.superFactoryTitle', 'Super Factory'),
  entries: [
    {
      id: 'shared-easel',
      label: () =>
        translate('agentStudio.leftSubmenu.superFactory.sharedEasel', 'Easel shared capabilities')
    },
    {
      id: 'media-ops',
      label: () => translate('agentStudio.leftSubmenu.superFactory.mediaOps', 'AI media operations')
    },
    {
      id: 'cn-ecom',
      label: () =>
        translate(
          'agentStudio.leftSubmenu.superFactory.cnEcom',
          'AI domestic e-commerce operations'
        )
    },
    {
      id: 'cross-border-ecom',
      label: () =>
        translate(
          'agentStudio.leftSubmenu.superFactory.crossBorderEcom',
          'AI cross-border e-commerce operations'
        )
    },
    {
      id: 'lead-acquisition',
      label: () =>
        translate('agentStudio.leftSubmenu.superFactory.leadAcquisition', 'AI lead acquisition')
    },
    {
      id: 'sales-ops',
      label: () => translate('agentStudio.leftSubmenu.superFactory.salesOps', 'AI sales operations')
    },
    {
      id: 'customer-service',
      label: () =>
        translate('agentStudio.leftSubmenu.superFactory.customerService', 'AI customer service')
    }
  ]
}

/**
 * What each top-level area puts in the collection column.
 *
 * Why `null` is a value rather than an omitted key: the four-region contract says the collection
 * column holds the sub-menus of whatever the navigation selected, and six areas have no sub-menus
 * defined yet. An exhaustive record with an explicit `null` keeps that gap visible — adding an
 * area has to state whether it has sub-menus, so "not decided yet" cannot be mistaken for
 * "decided to have none". A `null` area falls back to the workspace tree, which is the
 * transitional behaviour the four-region design records as an open item rather than as design.
 */
export const LEFT_SUBMENU_BY_VIEW: Record<TopLevelView, LeftSubmenu | null> = {
  terminal: null,
  settings: null,
  tasks: null,
  activity: null,
  automations: null,
  space: null,
  skills: null,
  artifacts: null,
  workflow: WORKFLOW_SUBMENU,
  'super-factory': SUPER_FACTORY_SUBMENU,
  mobile: null
}

export function resolveLeftSubmenu(view: TopLevelView): LeftSubmenu | null {
  return LEFT_SUBMENU_BY_VIEW[view]
}

/**
 * Every top-level view, in the order the table declares them.
 *
 * Why this exists instead of callers writing `Object.keys(LEFT_SUBMENU_BY_VIEW) as TopLevelView[]`:
 * `Object.keys` widens to `string[]`, so a cast is the only way to get the union back — and this
 * repo's lint gate rejects type assertions. Narrowing through the shared guard instead keeps the
 * exhaustiveness that makes the table worth having, without an assertion at every call site. It also
 * means a test can iterate "every view" without hand-copying the union, which is how such a list
 * silently stops covering the domain.
 */
export function listLeftSubmenuViews(): TopLevelView[] {
  return Object.keys(LEFT_SUBMENU_BY_VIEW).filter(isTopLevelView)
}

export type ActiveLeftSubmenu = {
  submenu: LeftSubmenu
  selected: LeftSubmenuEntry | null
}

/**
 * The sub-menu the active area shows, and which of its entries is selected.
 *
 * Why one resolver for both columns rather than each reading the store field: the collection
 * column highlights an entry and the workspace column renders it, so a rule that only one of them
 * applied would leave the two columns describing different entries. Why it takes the linked run
 * rather than an effect writing the selection back: an effect would paint one frame on the wrong
 * entry before correcting itself, and the deep link has to win from the first frame.
 *
 * Why a linked run pins the selection to the retained engine rather than n8n: `pendingWorkflowRunId`
 * is only ever consumed by the retained panel — the n8n workspace ignores it — so a linked run can
 * only be displayed there. Pinning it here is what keeps the highlighted entry and the rendered one
 * the same. A selection made by hand supersedes the link instead, which is why the store action
 * that writes `selectedLeftSubmenuId` clears `pendingWorkflowRunId` in the same update.
 */
export function resolveActiveLeftSubmenu(input: {
  activeView: TopLevelView
  selectedId: string | null
  pendingWorkflowRunId: string | null
}): ActiveLeftSubmenu | null {
  const submenu = LEFT_SUBMENU_BY_VIEW[input.activeView]
  if (submenu === null) {
    return null
  }
  const linkedEntryId =
    input.activeView === 'workflow' && input.pendingWorkflowRunId !== null
      ? WORKFLOW_RETAINED_RUN_ENTRY_ID
      : null
  return {
    submenu,
    selected: resolveSelectedLeftSubmenuEntry(submenu, linkedEntryId ?? input.selectedId)
  }
}

/**
 * The entry an area should show, given a selection that may belong to a different area.
 *
 * Why falling forward rather than resetting: the selection is one store value shared by every
 * area, so changing areas leaves it pointing at an entry the new area does not have. Falling
 * forward to that area's own first entry makes the selection area-scoped without a reset effect
 * to keep in sync — the same move the retained-runs panel makes for its selected run.
 */
export function resolveSelectedLeftSubmenuEntry(
  submenu: LeftSubmenu | null,
  selectedId: string | null
): LeftSubmenuEntry | null {
  if (submenu === null || submenu.entries.length === 0) {
    return null
  }
  return submenu.entries.find((entry) => entry.id === selectedId) ?? submenu.entries[0] ?? null
}
