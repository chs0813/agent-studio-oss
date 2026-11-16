// Geometry probes for the four-region shell acceptance run.
//
// Why these live apart from the harness: the harness is a sequence of stages, and each stage's
// value is that a reader can follow it top to bottom. The probes are the opposite — long,
// branchy, and only interesting when they are wrong. Splitting them keeps the harness inside the
// repo's `max-lines` budget without suppressing the rule (AGENTS.md → "Do Not Disable Max Lines").
//
// Why every probe is a self-contained arrow function: `page.evaluate` serializes the function's
// source and runs it in the page, so it cannot close over anything declared out here. That is a
// constraint, not a style choice — referencing a module-scope helper would throw in the renderer.
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/**
 * What each region measures, in one round trip.
 *
 * Every field is read off the rendered DOM rather than from the app's own state, because the
 * contract's acceptance note says a source test is not visual acceptance: the app agreeing with
 * itself would prove nothing.
 */
export const readRegions = async (page) =>
  page.evaluate(() => {
    const rect = (element) => {
      if (!element) {
        return null
      }
      const box = element.getBoundingClientRect()
      return {
        left: Math.round(box.left),
        right: Math.round(box.right),
        width: Math.round(box.width)
      }
    }
    // Which interactive controls a floating element actually covers. Zero-size boxes are skipped
    // so a `hidden` subtree cannot report a false hit, and the floating element's own subtree is
    // excluded because it always intersects itself.
    const coveredBy = (targetRect, targetElement, scope) =>
      Array.from((scope ?? document).querySelectorAll('button, select, input, a[href]'))
        .filter((control) => {
          if (
            control === targetElement ||
            control.closest('[data-collection-close]') ||
            control.closest('[data-collection-open-trigger]')
          ) {
            return false
          }
          const box = control.getBoundingClientRect()
          if (box.width === 0 || box.height === 0) {
            return false
          }
          return (
            box.left < targetRect.right &&
            box.right > targetRect.left &&
            box.top < targetRect.bottom &&
            box.bottom > targetRect.top
          )
        })
        .map((control) => ({
          label:
            control.getAttribute('aria-label') ??
            control.getAttribute('data-room-create-entry') ??
            control.textContent?.trim().slice(0, 24) ??
            '?',
          rect: {
            left: Math.round(control.getBoundingClientRect().left),
            right: Math.round(control.getBoundingClientRect().right),
            top: Math.round(control.getBoundingClientRect().top),
            bottom: Math.round(control.getBoundingClientRect().bottom)
          }
        }))
    const rail = document.querySelector('[data-app-navigation-rail]')
    const collection = document.querySelector('[data-collection-mode]')
    const shell = document.querySelector('[data-collection-center-constrained]')
    // The overlay draws its own close button at its top-right, and every collection puts a control
    // on its own header's right edge. Those two are in different components and neither knows about
    // the other, so "they overlap" is a property only the rendered geometry can settle — and a
    // covered control is not a cosmetic problem, it is a button the reader cannot press.
    const closeButton = document.querySelector('[data-collection-close]')
    const closeRect = closeButton?.getBoundingClientRect() ?? null
    const controlsCoveredByClose = closeRect ? coveredBy(closeRect, closeButton, collection) : []
    // The reopen trigger floats at the centre column's top-left when the overlay is closed — which
    // is also where the workspace column puts its own header. Whether that covers a control is the
    // same question as for the close button, so it is measured the same way. Scoped to the whole
    // document, because the controls at risk belong to the workspace column, not to the collection.
    const openTrigger = document.querySelector('[data-collection-open-trigger]')
    const openTriggerRect = openTrigger?.getBoundingClientRect() ?? null
    const controlsCoveredByOpenTrigger = openTriggerRect
      ? coveredBy(openTriggerRect, openTrigger, document)
      : []
    const currentEntry = rail?.querySelector(
      '[data-projects-nav-entry][aria-current="page"], [data-project-extension][aria-current="page"]'
    )
    return {
      rail: rect(rail),
      // Why the rail's ancestors are measured: the collection column sits to the right of the whole
      // left block, not of the rail, so when the two disagree the collection starts further right
      // than the navigation ends. That gap is not this contract's subject, but it explains the
      // collection's `left` and would otherwise look like the collection had drifted.
      railContainerRect: rect(rail?.parentElement ?? null),
      railBlockRect: rect(rail?.parentElement?.parentElement ?? null),
      // Only meaningful for the workspace collection: the extension collections render inside the
      // centre column, not as a sibling of the rail (design doc §4 M9), so the sibling slot is
      // legitimately empty there.
      railSibling: rect(rail?.nextElementSibling ?? null),
      railHasProjectsEntry: Boolean(rail?.querySelector('[data-projects-nav-entry]')),
      railExtensionEntries: Array.from(
        rail?.querySelectorAll('[data-project-extension]') ?? []
      ).map((entry) => entry.getAttribute('data-project-extension')),
      // ① must carry navigation only. Any hierarchy row inside it is exactly the regression this
      // contract exists to prevent.
      railHierarchyRows: rail
        ? rail.querySelectorAll('[data-repo-header-id], [data-project-group-header-id]').length
        : -1,
      railWorktreeRows: rail ? rail.querySelectorAll('[data-worktree-virtual-row]').length : -1,
      activeEntry: currentEntry
        ? (currentEntry.getAttribute('data-project-extension') ?? 'projects')
        : null,
      collectionMode: collection?.getAttribute('data-collection-mode') ?? null,
      collectionOpen: collection?.getAttribute('data-collection-open') ?? null,
      collectionRect: rect(collection),
      collectionHasResizeHandle: Boolean(document.querySelector('[data-sidebar-resize-handle]')),
      collectionHasOpenTrigger: Boolean(document.querySelector('[data-collection-open-trigger]')),
      // Which surface the collection column is actually hosting. A collection column that is on
      // screen but holds nothing is the failure this measures: the Room area used to leave ② empty
      // and draw its list inside ③ instead.
      collectionHoldsRoomList: Boolean(collection?.querySelector('[data-room-list-pane]')),
      collectionHoldsDetail: Boolean(collection?.querySelector('[data-room-detail-pane]')),
      roomListRect: rect(document.querySelector('[data-room-list-pane]')),
      roomListHasResizeHandle: Boolean(document.querySelector('[data-room-list-resize-handle]')),
      detailRect: rect(document.querySelector('[data-room-detail-pane]')),
      detailHoldsRoomList: Boolean(
        document.querySelector('[data-room-detail-pane]')?.querySelector('[data-room-list-pane]')
      ),
      // The same questions for the directory area. `data-agent-directory` is the member list (it
      // stayed on the search's element so the older acceptance scripts keep finding the search box),
      // and `data-agent-directory-detail` is the selected member. The graph is measured too, because
      // whether it belongs to ② or ③ is the one placement this migration had to decide rather than
      // inherit.
      collectionHoldsDirectory: Boolean(collection?.querySelector('[data-agent-directory]')),
      collectionHoldsDirectoryDetail: Boolean(
        collection?.querySelector('[data-agent-directory-detail]')
      ),
      directoryRect: rect(document.querySelector('[data-agent-directory]')),
      directoryDetailRect: rect(document.querySelector('[data-agent-directory-detail]')),
      directoryHoldsGraph: Boolean(
        document.querySelector('[data-agent-directory]')?.querySelector('[data-organization-graph]')
      ),
      detailHoldsGraph: Boolean(
        document
          .querySelector('[data-agent-directory-detail]')
          ?.querySelector('[data-organization-graph]')
      ),
      graphReachable: Boolean(
        document.querySelector('[data-organization-view="graph"]:not([disabled])')
      ),
      collectionCloseRect: closeRect
        ? {
            left: Math.round(closeRect.left),
            right: Math.round(closeRect.right),
            top: Math.round(closeRect.top),
            bottom: Math.round(closeRect.bottom)
          }
        : null,
      collectionControlsCoveredByClose: controlsCoveredByClose,
      openTriggerRect: openTriggerRect
        ? {
            left: Math.round(openTriggerRect.left),
            right: Math.round(openTriggerRect.right),
            top: Math.round(openTriggerRect.top),
            bottom: Math.round(openTriggerRect.bottom)
          }
        : null,
      controlsCoveredByOpenTrigger,
      // The workspace board is portalled to the viewport and positions itself from a CSS variable
      // the workspace tree publishes. That variable is the tree's own width, so once the navigation
      // rail sits to the tree's left the board's left edge has to account for both columns. This is
      // the only place that relationship can be checked, because the two live in different trees.
      boardSheetRect: rect(document.querySelector('[data-workspace-board-sheet]')),
      boardTriggerPresent: Boolean(document.querySelector('[data-workspace-board-trigger]')),
      // Why the trigger's own box: the trigger lives in the tree's toolbar, which is the strip an
      // under-offset board lands on. Reporting both boxes puts the overlap in the log instead of
      // leaving "the click timed out" as the only evidence.
      boardTriggerRect: rect(document.querySelector('[data-workspace-board-trigger]')),
      liveSidebarWidthVar: getComputedStyle(document.documentElement)
        .getPropertyValue('--workspace-sidebar-live-width')
        .trim(),
      shellWidth: shell ? Math.round(shell.getBoundingClientRect().width) : null,
      rightSuppressed:
        document
          .querySelector('[data-agent-chat-right-suppressed]')
          ?.getAttribute('data-agent-chat-right-suppressed') ?? null
    }
  })

/**
 * Where the text actually starts on each sidebar row.
 *
 * Why measure the text and not read a padding: the indent ladder is a visual property, and the code
 * reaches it through several unrelated helpers (header padding, flush-card padding plus a pullback,
 * lineage offsets, two different surface insets). No single computed style exposes "where does this
 * label sit", so the honest measure is the geometry of the label itself.
 */
export const readLadder = async (page) =>
  page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-worktree-virtual-row]'))
    return rows
      .map((row) => {
        let textLeft = null
        let label = null
        for (const element of row.querySelectorAll('*')) {
          if (element.children.length > 0) {
            continue
          }
          const text = (element.textContent ?? '').trim()
          if (text.length === 0) {
            continue
          }
          const left = element.getBoundingClientRect().left
          if (textLeft === null || left < textLeft) {
            textLeft = Math.round(left)
            label = text
          }
        }
        return {
          kind: row.querySelector('[data-project-group-header-id]')
            ? 'project-group'
            : row.querySelector('[data-repo-header-id]')
              ? 'project'
              : 'row',
          textLeft,
          label: label ? label.slice(0, 28) : null
        }
      })
      .filter((row) => row.textLeft !== null)
  })

/**
 * What the collection column holds when the area declares sub-menus of its own, and what the
 * workspace column rendered for the selected one.
 *
 * Why the entries' geometry is measured rather than their count read: the failure this has to catch
 * is not "the list is missing" but "the list is drawn in the wrong column" — the workflow engines
 * used to be a two-way toggle inside the workspace column's own header, which is a sub-menu painted
 * one column to the right. A count would have been satisfied by that. Reporting each entry's left
 * edge, next to the pane's, is what shows the rows are inside ②.
 */
export const readSubmenu = async (page) =>
  page.evaluate(() => {
    const rect = (element) => {
      if (!element) {
        return null
      }
      const box = element.getBoundingClientRect()
      return {
        left: Math.round(box.left),
        right: Math.round(box.right),
        width: Math.round(box.width)
      }
    }
    const text = (element) => (element?.textContent ?? '').trim()
    const pane = document.querySelector('[data-left-submenu-pane]')
    const entries = Array.from(pane?.querySelectorAll('[data-left-submenu-entry]') ?? [])
    const title = pane?.querySelector('h2') ?? null
    const collection = document.querySelector('[data-collection-mode]')
    return {
      paneRect: rect(pane),
      // Which area's sub-menus these are. Read from the pane rather than assumed, because the whole
      // point of the seam is that one column serves every area.
      paneView: pane?.getAttribute('data-left-submenu-view') ?? null,
      paneTitle: text(title),
      // Whether the column degraded to an overlay. Reported here so a stage can insist on the inline
      // layout before measuring anything else — every other number below is meaningless if the
      // column is floating over ③ instead of sitting beside it.
      collectionMode: collection?.getAttribute('data-collection-mode') ?? null,
      // The pane has to be inside the shell's collection column, not merely somewhere on screen —
      // that is the difference between "② holds the sub-menus" and "the sub-menus are in ③".
      paneInsideCollection: Boolean(pane?.closest('[data-collection-mode]')),
      paneIsRailSibling: pane?.parentElement === pane?.closest('[data-collection-mode]'),
      entries: entries.map((entry) => ({
        id: entry.getAttribute('data-left-submenu-entry'),
        label: text(entry),
        current: entry.getAttribute('aria-current') === 'page',
        rect: rect(entry)
      })),
      // The workspace column's own markers, so a stage can prove the two columns agree: the entry
      // the pane highlights is the surface ③ rendered.
      workflowPagePresent: Boolean(
        document.querySelector('[data-testid="workflow-workspace-page"]')
      ),
      // The engine the workspace column routed to, published by the page itself. This is the
      // observable that is independent of whether that engine is configured — the engine's own
      // markers below only exist in its ready state.
      workflowEngine:
        document.querySelector('[data-workflow-engine]')?.getAttribute('data-workflow-engine') ??
        null,
      workflowN8nPresent: Boolean(document.querySelector('[data-n8n-workflow-workspace]')),
      workflowRetainedPresent: Boolean(
        document.querySelector('[data-testid="workflow-legacy-history"]')
      ),
      superFactoryPagePresent: Boolean(
        document.querySelector('[data-testid="super-factory-workspace-page"]')
      ),
      superFactoryWorkshopTitle: text(
        document.querySelector('[data-super-factory-workshop-title]')
      ),
      superFactoryUnavailablePresent: Boolean(
        document.querySelector('[data-super-factory-workshop-unavailable]')
      ),
      railHasWorkflowEntry: Boolean(document.querySelector('[data-workflow-nav-entry]')),
      railHasSuperFactoryEntry: Boolean(document.querySelector('[data-super-factory-nav-entry]')),
      // ① must stay navigation-only as areas are added, for the same reason it had to before: a
      // hierarchy row or a sub-menu row inside the rail is the regression this contract prevents.
      railHierarchyRows: document.querySelector('[data-app-navigation-rail]')
        ? document
            .querySelector('[data-app-navigation-rail]')
            .querySelectorAll(
              '[data-repo-header-id], [data-project-group-header-id], [data-left-submenu-entry]'
            ).length
        : -1
    }
  })

/**
 * Seeds one real project so the collection has something to lay out. A fresh profile has no
 * projects at all, and every property this contract cares about (hierarchy, indent, collapse,
 * sticky headers) only exists once there is data.
 */
export const seedProject = async (page, repoPath) => {
  mkdirSync(repoPath, { recursive: true })
  const git = ['-c', 'user.email=probe@example.com', '-c', 'user.name=Probe']
  execFileSync('git', ['init', '-q'], { cwd: repoPath })
  writeFileSync(join(repoPath, 'README.md'), '# four-region acceptance probe\n')
  execFileSync('git', ['add', '.'], { cwd: repoPath })
  execFileSync('git', [...git, 'commit', '-qm', 'probe'], { cwd: repoPath })
  return page.evaluate(
    (path) =>
      window.api.repos.add({ path, kind: 'git' }).then((result) => result?.repo?.id ?? null),
    repoPath
  )
}

/**
 * Seeds two real Rooms so the collection column has rows to lay out. A Room with no members is
 * legal and enough here: what this stage measures is where the list sits, not what is in it.
 */
export const seedRooms = async (page) =>
  page.evaluate(() =>
    Promise.all(
      ['验收房间 A', '验收房间 B'].map((title, index) =>
        window.api.roomV2.createRoom({
          title,
          defaultPolicy: 'mention_only',
          memberAgentIds: [],
          idempotencyKey: `four-region-probe-${index}`
        })
      )
    ).then((rooms) => rooms.length)
  )
