// Stages 5 and 6 of the four-region visual acceptance run: the areas that declare sub-menus of
// their own (Workflow, Super Factory).
//
// Why these live apart from the harness: the harness is a readable sequence of stages, and this
// block is the longest of them. Splitting it keeps the harness inside the repo's `max-lines` budget
// without suppressing the rule (AGENTS.md → "Do Not Disable Max Lines"). The probes live in
// agent-studio-four-region-probe.mjs for the same reason.
//
// Why the stages take their collaborators as arguments rather than importing them: the harness owns
// the assertion log, the screenshot directory and the Electron handle, and a second copy of any of
// those would report into a log nobody reads.
import { join } from 'node:path'

/**
 * Runs both sub-menu stages against the already-launched app.
 *
 * Mutates `observations` in place and appends to the harness's assertion log through `record`.
 */
export async function runSubmenuStages({
  app,
  page,
  shots,
  record,
  observations,
  clickRailEntry,
  readSubmenu
}) {
  // Why the window is widened first: the stage above this one left it at the 600px minimum, where
  // the collection column degrades to an overlay. These stages are about *which column* holds what,
  // so they run where both columns are inline — otherwise "the sub-menu is in ②" and "the sub-menu
  // is in an overlay covering ③" would measure the same thing.
  //
  // Why 1000 and not something roomier: 1000 is deliberately chosen to sit *between* the correct
  // inline threshold and a plausible wrong one. The policy degrades when
  // `rail + collection + centre < shellWidth`, i.e. at `200 + 220 + 480 = 900` here. A wiring that
  // also counted the pane's 220 as part of the left block would put the threshold at 1120 and this
  // window would flip to an overlay — so the assertion below fails on that bug and passes on the
  // correct wiring. At 1280 both wirings look identical and neither would be caught.
  await app.evaluate(async ({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    window.setSize(1000, 820)
  })
  await page.waitForTimeout(900)

  await clickRailEntry(page, '[data-workflow-nav-entry]')
  const workflowDefault = await readSubmenu(page)
  observations.workflowDefault = workflowDefault
  await page.screenshot({ path: join(shots, '15-workflow-submenu-n8n.png') })

  // Why this is asserted before anything about the contents: if the column degraded to an overlay,
  // every measurement below would be taken against the wrong layout and would still "pass".
  record(
    'A14.the-sub-menu-column-stays-inline-at-a-width-where-it-fits',
    workflowDefault.collectionMode === 'inline' &&
      workflowDefault.paneRect !== null &&
      workflowDefault.paneRect.width > 0,
    {
      windowWidth: 1000,
      expectedInlineThreshold: 200 + 220 + 480,
      collectionMode: workflowDefault.collectionMode,
      paneRect: workflowDefault.paneRect
    }
  )

  // Why the entries' edges are compared to the pane's: the defect this replaced was not a missing
  // list but a list in the wrong column — the two engines were a toggle inside the workspace
  // column's own header. A count of two would have passed on that, so the assertion is geometric.
  record(
    'A14.workflow-declares-its-engines-in-the-collection-column',
    workflowDefault.paneView === 'workflow' &&
      workflowDefault.paneInsideCollection &&
      workflowDefault.paneIsRailSibling &&
      workflowDefault.entries.map((entry) => entry.id).join(',') === 'n8n,easel' &&
      workflowDefault.paneRect !== null &&
      workflowDefault.entries.every(
        (entry) =>
          entry.rect !== null &&
          entry.rect.left >= workflowDefault.paneRect.left &&
          entry.rect.right <= workflowDefault.paneRect.right
      ) &&
      // ① stays navigation-only: no sub-menu row may have leaked into the rail.
      workflowDefault.railHierarchyRows === 0,
    {
      paneView: workflowDefault.paneView,
      paneTitle: workflowDefault.paneTitle,
      paneInsideCollection: workflowDefault.paneInsideCollection,
      paneIsRailSibling: workflowDefault.paneIsRailSibling,
      paneRect: workflowDefault.paneRect,
      entries: workflowDefault.entries.map((entry) => ({
        id: entry.id,
        label: entry.label,
        current: entry.current,
        rect: entry.rect
      })),
      railHierarchyRows: workflowDefault.railHierarchyRows
    }
  )
  // Why the default matters enough to assert: n8n is where new workflows are created, so arriving
  // here has to land on it. The retained engine stays reachable through the entry beside it, which
  // the next assertion covers — so this is not a claim that the retained surface is gone.
  //
  // Why the engine is read from the page's own routing marker and not from n8n's DOM: an
  // unconfigured n8n renders its integration card rather than its workflow list, and this run uses
  // a throwaway profile with no n8n credentials — so "n8n rendered its list" would fail for a reason
  // that has nothing to do with the routing this stage is about.
  record(
    'A14.workflow-opens-on-n8n-and-the-workspace-column-agrees',
    workflowDefault.entries.find((entry) => entry.current)?.id === 'n8n' &&
      workflowDefault.workflowPagePresent &&
      workflowDefault.workflowEngine === 'n8n',
    {
      current: workflowDefault.entries.find((entry) => entry.current)?.id ?? null,
      workspacePage: workflowDefault.workflowPagePresent,
      routedEngine: workflowDefault.workflowEngine,
      // Reported, not asserted: n8n's own marker only appears once it is configured, so it is
      // evidence about the throwaway profile rather than about the routing.
      n8nListRendered: workflowDefault.workflowN8nPresent,
      retainedRendered: workflowDefault.workflowRetainedPresent
    }
  )

  await page.locator('[data-left-submenu-entry="easel"]').click()
  await page.waitForTimeout(700)
  const workflowRetained = await readSubmenu(page)
  observations.workflowRetained = workflowRetained
  await page.screenshot({ path: join(shots, '16-workflow-submenu-easel.png') })
  // The two columns have to agree: whichever entry ② highlights is the surface ③ rendered. This is
  // the property that makes one resolver serve both, rather than each reading the store separately.
  // The retained panel renders unconditionally, so here its own marker is asserted alongside the
  // routing marker — two independent witnesses to the same switch.
  record(
    'A14.the-workspace-column-renders-the-entry-the-collection-column-highlights',
    workflowRetained.entries.find((entry) => entry.current)?.id === 'easel' &&
      workflowRetained.workflowEngine === 'easel' &&
      workflowRetained.workflowRetainedPresent &&
      !workflowRetained.workflowN8nPresent,
    {
      current: workflowRetained.entries.find((entry) => entry.current)?.id ?? null,
      routedEngine: workflowRetained.workflowEngine,
      retainedRendered: workflowRetained.workflowRetainedPresent,
      n8nListRendered: workflowRetained.workflowN8nPresent
    }
  )

  // ---- Super Factory: a container whose members are workshops. ----
  await clickRailEntry(page, '[data-super-factory-nav-entry]')
  const superFactory = await readSubmenu(page)
  observations.superFactory = superFactory
  await page.screenshot({ path: join(shots, '17-super-factory.png') })

  record(
    'A15.super-factory-lists-its-six-workshops-in-the-collection-column',
    superFactory.railHasSuperFactoryEntry &&
      superFactory.paneView === 'super-factory' &&
      superFactory.paneInsideCollection &&
      superFactory.entries.map((entry) => entry.id).join(',') ===
        'shared-easel,media-ops,cn-ecom,cross-border-ecom,lead-acquisition,sales-ops,customer-service' &&
      superFactory.railHierarchyRows === 0,
    {
      railHasEntry: superFactory.railHasSuperFactoryEntry,
      paneView: superFactory.paneView,
      paneTitle: superFactory.paneTitle,
      paneInsideCollection: superFactory.paneInsideCollection,
      entryIds: superFactory.entries.map((entry) => entry.id),
      entryLabels: superFactory.entries.map((entry) => entry.label),
      railHierarchyRows: superFactory.railHierarchyRows
    }
  )
  record(
    'A16.shared-easel-opens-the-existing-capability-surface',
    superFactory.entries.find((entry) => entry.current)?.id === 'shared-easel' &&
      (await page.locator('[data-super-factory]').count()) === 1 &&
      (await page.locator('[data-project-extension="super-factory"]').count()) === 0,
    { current: superFactory.entries.find((entry) => entry.current)?.id }
  )
  await page.locator('[data-left-submenu-entry="media-ops"]').click()
  await page.waitForTimeout(400)
  const businessWorkshop = await readSubmenu(page)
  // Why the empty state is asserted rather than tolerated: none of the six workshops is built yet,
  // so ③ has to say so. A blank pane would be read as a loading state or a rendering failure, and
  // Super Factory's own design specifies "show the workshop as unavailable without blocking Studio"
  // as the failure mode. The workshop name is compared to the highlighted entry so the pane cannot
  // silently describe a different workshop than the one selected.
  record(
    'A15.super-factory-names-the-selected-workshop-and-states-it-is-not-connected',
    businessWorkshop.entries.find((entry) => entry.current)?.id === 'media-ops' &&
      businessWorkshop.superFactoryPagePresent &&
      businessWorkshop.superFactoryUnavailablePresent &&
      businessWorkshop.superFactoryWorkshopTitle === businessWorkshop.entries[1]?.label,
    {
      current: businessWorkshop.entries.find((entry) => entry.current)?.id ?? null,
      pagePresent: businessWorkshop.superFactoryPagePresent,
      unavailablePresent: businessWorkshop.superFactoryUnavailablePresent,
      workspaceTitle: businessWorkshop.superFactoryWorkshopTitle,
      highlightedLabel: businessWorkshop.entries[1]?.label ?? null
    }
  )

  await page.locator('[data-left-submenu-entry="customer-service"]').click()
  await page.waitForTimeout(700)
  const superFactorySwitched = await readSubmenu(page)
  observations.superFactorySwitched = superFactorySwitched
  await page.screenshot({ path: join(shots, '18-super-factory-workshop.png') })
  record(
    'A15.the-workspace-column-follows-the-selected-workshop',
    superFactorySwitched.entries.find((entry) => entry.current)?.id === 'customer-service' &&
      superFactorySwitched.superFactoryWorkshopTitle ===
        (superFactorySwitched.entries.find((entry) => entry.current)?.label ?? null),
    {
      current: superFactorySwitched.entries.find((entry) => entry.current)?.id ?? null,
      workspaceTitle: superFactorySwitched.superFactoryWorkshopTitle,
      highlightedLabel: superFactorySwitched.entries.find((entry) => entry.current)?.label ?? null
    }
  )
}
