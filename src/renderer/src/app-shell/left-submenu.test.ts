import { describe, expect, it } from 'vitest'
import {
  LEFT_SUBMENU_BY_VIEW,
  WORKFLOW_RETAINED_RUN_ENTRY_ID,
  listLeftSubmenuViews,
  resolveActiveLeftSubmenu,
  resolveLeftSubmenu,
  resolveSelectedLeftSubmenuEntry
} from './left-submenu'

const ALL_VIEWS = listLeftSubmenuViews()

describe('LEFT_SUBMENU_BY_VIEW', () => {
  // Why `null` is a value rather than an omitted key: an area with no entry must be
  // distinguishable from an area nobody has decided yet, so the table has to be exhaustive. This
  // pins that every view is present, since a missing key would read as "not decided" rather than
  // as an oversight.
  it('answers for every top-level view', () => {
    expect(ALL_VIEWS.length).toBeGreaterThan(0)
    for (const view of ALL_VIEWS) {
      expect(LEFT_SUBMENU_BY_VIEW[view]).toBeDefined()
    }
  })

  it('declares sub-menus only for the areas that have them', () => {
    const declared = ALL_VIEWS.filter((view) => LEFT_SUBMENU_BY_VIEW[view] !== null)
    expect(declared).toEqual(['workflow', 'super-factory'])
  })

  // Why uniqueness is asserted: the entry id is the store's whole selection value, so two entries
  // sharing one would make the collection column highlight both and the workspace column unable
  // to tell which was meant.
  it('uses unique entry ids within each sub-menu', () => {
    for (const view of ALL_VIEWS) {
      const submenu = LEFT_SUBMENU_BY_VIEW[view]
      if (submenu === null) {
        continue
      }
      const ids = submenu.entries.map((entry) => entry.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  // Why the order is asserted and not just the membership: the first entry is what the area falls
  // forward to when nothing is selected, and n8n is where new workflows are created. Listing the
  // retained engine first would quietly make the deprecated engine the default.
  // Why this is asserted rather than assumed: the labels are resolved through `translate` at call
  // time, so a mis-wired entry would render an empty row instead of failing anything. The
  // localization catalog verifier covers the keys themselves; this covers the wiring to them.
  it('resolves a non-empty label and heading for every entry', () => {
    for (const view of ALL_VIEWS) {
      const submenu = LEFT_SUBMENU_BY_VIEW[view]
      if (submenu === null) {
        continue
      }
      expect(submenu.title().trim(), view).not.toBe('')
      for (const entry of submenu.entries) {
        expect(entry.label().trim(), `${view}/${entry.id}`).not.toBe('')
      }
    }
  })

  it('lists Studio methods first with the n8n connector and original history reachable', () => {
    const submenu = resolveLeftSubmenu('workflow')
    expect(submenu?.entries.map((entry) => entry.id)).toEqual(['studio', 'n8n', 'easel'])
    expect(submenu?.entries.map((entry) => entry.id)).toContain(WORKFLOW_RETAINED_RUN_ENTRY_ID)
  })

  it('lists shared Easel capabilities and six business workshops', () => {
    const submenu = resolveLeftSubmenu('super-factory')
    expect(submenu?.entries.map((entry) => entry.id)).toEqual([
      'shared-easel',
      'media-ops',
      'cn-ecom',
      'cross-border-ecom',
      'lead-acquisition',
      'sales-ops',
      'customer-service'
    ])
  })
})

describe('resolveSelectedLeftSubmenuEntry', () => {
  const submenu = resolveLeftSubmenu('workflow')

  it('returns null when there is no sub-menu or no entries', () => {
    expect(resolveSelectedLeftSubmenuEntry(null, 'n8n')).toBeNull()
    expect(resolveSelectedLeftSubmenuEntry({ title: () => 'Empty', entries: [] }, null)).toBeNull()
  })

  // Why falling forward rather than resetting: the selection is one store value shared by every
  // area, so entering an area leaves it pointing at an entry that area does not have. Resetting
  // would need an effect to keep in sync; falling forward makes it area-scoped for free.
  it('falls forward to the first entry for a null or foreign selection', () => {
    expect(resolveSelectedLeftSubmenuEntry(submenu, null)?.id).toBe('studio')
    expect(resolveSelectedLeftSubmenuEntry(submenu, 'customer-service')?.id).toBe('studio')
  })

  it('keeps a selection the sub-menu actually has', () => {
    expect(resolveSelectedLeftSubmenuEntry(submenu, 'easel')?.id).toBe('easel')
  })
})

describe('resolveActiveLeftSubmenu', () => {
  it('returns null for an area with no declared sub-menu', () => {
    expect(
      resolveActiveLeftSubmenu({
        activeView: 'terminal',
        selectedId: 'n8n',
        pendingWorkflowRunId: null
      })
    ).toBeNull()
  })

  it('resolves the selection against the active area own entries', () => {
    const active = resolveActiveLeftSubmenu({
      activeView: 'super-factory',
      selectedId: 'sales-ops',
      pendingWorkflowRunId: null
    })
    expect(active?.submenu.title()).toBe('Super Factory')
    expect(active?.selected?.id).toBe('sales-ops')
  })

  // Why this is the load-bearing case: a linked run can only be displayed by the retained panel,
  // so the entry that can show it has to win over whatever was selected — otherwise the
  // collection column would highlight an entry the workspace column is not rendering.
  it('pins the selection to the retained engine while a workflow run is linked', () => {
    const active = resolveActiveLeftSubmenu({
      activeView: 'workflow',
      selectedId: 'n8n',
      pendingWorkflowRunId: 'run-42'
    })
    expect(active?.selected?.id).toBe(WORKFLOW_RETAINED_RUN_ENTRY_ID)
  })

  // Why the override is scoped to workflow: a stale linked run left behind while the user is in
  // another area must not drag that area's selection onto an entry it does not have.
  it('does not apply the linked run to another area', () => {
    const active = resolveActiveLeftSubmenu({
      activeView: 'super-factory',
      selectedId: 'sales-ops',
      pendingWorkflowRunId: 'run-42'
    })
    expect(active?.selected?.id).toBe('sales-ops')
  })

  it('uses the stored selection when no run is linked', () => {
    const active = resolveActiveLeftSubmenu({
      activeView: 'workflow',
      selectedId: 'easel',
      pendingWorkflowRunId: null
    })
    expect(active?.selected?.id).toBe('easel')
    expect(active?.selected?.label()).toBe('Historical tasks')
  })
})
