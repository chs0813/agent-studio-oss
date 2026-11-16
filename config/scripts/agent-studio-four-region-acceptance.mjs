// Visual acceptance for the four-region shell contract (docs/STYLEGUIDE.md
// §"Four-region navigation contract"; source mapping in
// docs/reference/agent-studio-four-region-interaction-design.md).
//
// Why this is a screenshot harness rather than a source test: the contract's own
// acceptance note says a source test or accessibility tree alone is not visual
// acceptance. Every claim below is measured off the rendered DOM with geometry,
// and every stage writes a PNG next to the numbers.
//
// It launches the built app against a throwaway profile, so it proves the regions
// without reading or writing the user's real data.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from '@stablyai/playwright-test'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
// The geometry probes and the profile seeding live in their own module so this file stays a
// readable sequence of stages. See the note at the top of that file for why.
import {
  readLadder,
  readRegions,
  readSubmenu,
  seedProject,
  seedRooms
} from './agent-studio-four-region-probe.mjs'
import { runSubmenuStages } from './agent-studio-four-region-submenu-stages.mjs'

const profile = mkdtempSync(join(tmpdir(), 'agent-studio-four-region-'))
const shots = process.env.ORCA_ACCEPTANCE_SHOTS_DIR ?? join(profile, 'shots')
const NARROW_WIDTH = Number(process.env.ORCA_ACCEPTANCE_NARROW_WIDTH || '760')
// Deliberately below the main window's minimum, so the stage can show that the clamp — not the
// requested width — decides the layout. See the Stage 4.9 comment.
const VERY_NARROW_WIDTH = Number(process.env.ORCA_ACCEPTANCE_VERY_NARROW_WIDTH || '520')
// Mirrors MIN_WIDTH in src/main/window/main-window-visual-lifecycle.ts. Restated so the harness
// reports the achieved width against a stated expectation rather than accepting whatever it got.
const MIN_WINDOW_WIDTH = 600
const EXPECTED_RAIL_WIDTH = 200
// Mirrors MANAGED_AGENT_DIRECTORY_COLLECTION_WIDTH. Restated here on purpose, for
// the same reason the rail width is: the harness should measure what the app
// painted rather than read the app's own constant back, or a wrong constant would
// agree with itself. The member list was a fixed 288px (`md:w-72`) before it moved
// into the collection column, and it deliberately stayed fixed — so a width other
// than this is a change to that decision, not a rounding difference.
const EXPECTED_DIRECTORY_LIST_WIDTH = 288
// Mirrors collection-responsive-policy.ts. Restated here on purpose: the harness
// should recompute the threshold from measured widths rather than trust the app's
// own verdict, or a wrong verdict would agree with itself.
const COLLECTION_MIN_CENTER_WIDTH = 480

const fail = (message) => {
  throw new Error(message)
}

// Why every launch needs this: the host shell exports ELECTRON_RUN_AS_NODE=1,
// which makes the Electron binary behave as plain Node — `require('electron')`
// then resolves the npm shim (a path string) instead of the real API, and the
// main process dies on `app.isPackaged`. Other host safety and audit controls remain intact.
const cleanEnv = () => {
  const env = { ...process.env }
  // Electron must launch as an app; preserve host safety/audit environment controls.
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

const assertions = []
// Why non-fatal: a diagnostic harness that stops at the first red hides the state
// that explains it. Everything is recorded and reported; the process still exits
// non-zero when any assertion failed.
const record = (id, ok, detail) => {
  assertions.push({ id, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} :: ${JSON.stringify(detail)}`)
}

const clickRailEntry = async (page, selector) => {
  await page.locator(selector).click()
  await page.waitForTimeout(700)
}

let app
let failed = false
const observations = {}
try {
  mkdirSync(shots, { recursive: true })
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...cleanEnv(),
      ORCA_DEV_USER_DATA_PATH: join(profile, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    }
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.api?.aiVault && window.api?.roomV2), {
    timeout: 30_000
  })
  await dismissAcceptanceOnboarding({ page, fail })
  await page.waitForSelector('[data-app-navigation-rail]', { timeout: 30_000 })
  await page.waitForTimeout(800)

  // ---- Stage 0: whatever the app opens on. Informational, not an assertion:
  // which surface is the startup default is a product decision, not this
  // contract's subject. It is recorded because it explains the stages below.
  observations.startup = await readRegions(page)
  await page.screenshot({ path: join(shots, '00-startup.png') })

  // ---- Stage 1: ① 「项目」 selected; ② must be the workspace tree. ----
  await clickRailEntry(page, '[data-projects-nav-entry]')
  const projects = await readRegions(page)
  observations.projects = projects
  await page.screenshot({ path: join(shots, '01-projects.png') })

  record(
    'A1.rail-is-its-own-fixed-column',
    projects.rail !== null &&
      projects.rail.width === EXPECTED_RAIL_WIDTH &&
      projects.rail.left === 0,
    { rail: projects.rail }
  )
  record(
    'A1.rail-carries-navigation-only',
    projects.railHierarchyRows === 0 && projects.railWorktreeRows === 0,
    { hierarchyRows: projects.railHierarchyRows, worktreeRows: projects.railWorktreeRows }
  )
  record('A1.projects-entry-lives-in-rail', projects.railHasProjectsEntry, {
    railHasProjectsEntry: projects.railHasProjectsEntry
  })
  record(
    'A1.rail-hosts-every-area-entry',
    ['agent-chats', 'rooms', 'agent-directory'].every((id) =>
      projects.railExtensionEntries.includes(id)
    ),
    { entries: projects.railExtensionEntries }
  )
  record(
    'A2.collection-starts-at-rail-right-edge',
    projects.railSibling !== null && projects.railSibling.left === EXPECTED_RAIL_WIDTH,
    { railRight: projects.rail?.right, sibling: projects.railSibling }
  )
  record(
    'A2.projects-collection-is-the-workspace-tree',
    projects.activeEntry === 'projects' &&
      projects.collectionMode === null &&
      projects.collectionHasResizeHandle,
    {
      activeEntry: projects.activeEntry,
      collectionMode: projects.collectionMode,
      resizeHandle: projects.collectionHasResizeHandle
    }
  )

  // ---- Stage 1.5: seed a project, then measure the indent ladder for real. ----
  const repoId = await seedProject(page, join(profile, 'probe-project'))
  record('A5.probe-project-added', Boolean(repoId), { repoId })
  // The row only appears once the app has scanned the repo, and the project
  // header lands before its worktrees do — so wait for a worktree row
  // specifically. Waiting for "any row" measures the ladder mid-population and
  // silently loses the comparison this stage exists to make.
  let ladder = []
  for (let attempt = 0; attempt < 40; attempt += 1) {
    ladder = await readLadder(page)
    if (ladder.some((row) => row.kind === 'row')) {
      break
    }
    await page.waitForTimeout(1000)
  }
  observations.ladder = ladder
  await page.screenshot({ path: join(shots, '05-ladder.png') })

  const projectRow = ladder.find((row) => row.kind === 'project')
  const worktreeRow = ladder.find((row) => row.kind === 'row')
  record('A4.project-and-worktree-rows-rendered', Boolean(projectRow && worktreeRow), { ladder })
  // Why only ordering and containment, not a pixel ladder: the exact indent values
  // are pinned by rows/indentation.test.ts, and the shipped design expresses
  // nesting with a full-row card surface rather than by stepping the content.
  // Asserting "worktree text sits right of the project header" would be asserting
  // the design doc's original numbers, which the code does not implement.
  record(
    'A4.worktree-rows-follow-their-project',
    ladder.findIndex((row) => row.kind === 'row') >
      ladder.findIndex((row) => row.kind === 'project'),
    { ladder }
  )
  record(
    'A4.rows-stay-inside-the-collection',
    ladder.every((row) => row.textLeft < 260),
    { collectionWidth: projects.railSibling?.width, ladder }
  )

  // ---- Stage 2: switch ① to 「会话」; ② must change identity. ----
  await clickRailEntry(page, '[data-project-extension="agent-chats"]')
  const chats = await readRegions(page)
  observations.chats = chats
  await page.screenshot({ path: join(shots, '02-agent-chats.png') })

  record('A2.collection-follows-navigation', chats.collectionMode === 'inline', {
    collectionMode: chats.collectionMode,
    collectionWidth: chats.collectionRect?.width
  })
  record('A2.selection-moves-with-navigation', chats.activeEntry === 'agent-chats', {
    activeEntry: chats.activeEntry
  })
  record(
    'A2.rail-stays-navigation-only-after-switch',
    chats.railHierarchyRows === 0 && chats.railWorktreeRows === 0,
    { hierarchyRows: chats.railHierarchyRows, worktreeRows: chats.railWorktreeRows }
  )

  // ---- Stage 2.5: switch ① to 「群聊」; ② must host the Room list. ----
  // Why this stage exists at all: the Room area used to answer the navigation with
  // an empty ② and draw its own list inside ③, so "the collection follows ①" was
  // true for one area and false for another. Geometry is the only thing that tells
  // the two apart — both render a Room list, and only one of them puts it in ②.
  const seededRooms = await seedRooms(page)
  await clickRailEntry(page, '[data-project-extension="rooms"]')
  const rooms = await readRegions(page)
  observations.rooms = rooms
  await page.screenshot({ path: join(shots, '06-rooms.png') })

  record('A2.rooms-probe-created', seededRooms === 2, { seededRooms })
  record(
    'A2.collection-follows-navigation-to-rooms',
    rooms.collectionMode === 'inline' && rooms.activeEntry === 'rooms',
    { collectionMode: rooms.collectionMode, activeEntry: rooms.activeEntry }
  )
  record(
    'A2.rooms-collection-hosts-the-room-list',
    rooms.collectionHoldsRoomList && !rooms.collectionHoldsDetail,
    {
      collectionHoldsRoomList: rooms.collectionHoldsRoomList,
      collectionHoldsDetail: rooms.collectionHoldsDetail,
      collectionRect: rooms.collectionRect
    }
  )
  record(
    'A2.room-list-and-conversation-are-side-by-side-columns',
    rooms.roomListRect !== null &&
      rooms.detailRect !== null &&
      rooms.collectionRect !== null &&
      rooms.roomListRect.left >= rooms.collectionRect.left &&
      rooms.roomListRect.right <= rooms.collectionRect.right + 1 &&
      rooms.detailRect.left >= rooms.collectionRect.right - 1,
    {
      roomListRect: rooms.roomListRect,
      collectionRect: rooms.collectionRect,
      detailRect: rooms.detailRect
    }
  )
  record('A2.room-list-keeps-its-own-resize-handle', rooms.roomListHasResizeHandle, {
    roomListHasResizeHandle: rooms.roomListHasResizeHandle
  })
  record(
    'A2.rail-stays-navigation-only-in-rooms',
    rooms.railHierarchyRows === 0 && rooms.railWorktreeRows === 0,
    { hierarchyRows: rooms.railHierarchyRows, worktreeRows: rooms.railWorktreeRows }
  )

  // ---- Stage 2.7: switch ① to 「组织架构」; ② must host the member list. ----
  // Why the directory needs its own stage rather than riding on the Room one: the two
  // areas were broken in the same way for the same reason, but they are different
  // collections with different widths and different owners, so one of them being fixed
  // says nothing about the other. This is also where the graph's placement gets settled —
  // it was left in ③ on the reasoning that it already occupied that width, and reasoning
  // is exactly what this harness is for.
  await clickRailEntry(page, '[data-project-extension="agent-directory"]')
  const directory = await readRegions(page)
  observations.directory = directory
  await page.screenshot({ path: join(shots, '08-agent-directory.png') })

  record(
    'A2.collection-follows-navigation-to-directory',
    directory.collectionMode === 'inline' && directory.activeEntry === 'agent-directory',
    { collectionMode: directory.collectionMode, activeEntry: directory.activeEntry }
  )
  record(
    'A2.directory-collection-hosts-the-member-list',
    directory.collectionHoldsDirectory && !directory.collectionHoldsDirectoryDetail,
    {
      collectionHoldsDirectory: directory.collectionHoldsDirectory,
      collectionHoldsDirectoryDetail: directory.collectionHoldsDirectoryDetail,
      collectionRect: directory.collectionRect
    }
  )
  record(
    'A2.directory-list-and-member-detail-are-side-by-side-columns',
    directory.directoryRect !== null &&
      directory.directoryDetailRect !== null &&
      directory.collectionRect !== null &&
      directory.directoryRect.left >= directory.collectionRect.left &&
      directory.directoryRect.right <= directory.collectionRect.right + 1 &&
      directory.directoryDetailRect.left >= directory.collectionRect.right - 1,
    {
      directoryRect: directory.directoryRect,
      collectionRect: directory.collectionRect,
      directoryDetailRect: directory.directoryDetailRect
    }
  )
  record(
    'A2.directory-list-keeps-the-fixed-width-it-had',
    directory.directoryRect?.width === EXPECTED_DIRECTORY_LIST_WIDTH,
    { width: directory.directoryRect?.width, expected: EXPECTED_DIRECTORY_LIST_WIDTH }
  )
  record(
    'A2.rail-stays-navigation-only-in-directory',
    directory.railHierarchyRows === 0 && directory.railWorktreeRows === 0,
    { hierarchyRows: directory.railHierarchyRows, worktreeRows: directory.railWorktreeRows }
  )

  // ---- Stage 2.75: the graph belongs to ③, not ②. ----
  // Why this is worth a stage: the collection column exists to list what ① selected, and
  // the graph is not a list of members — it is a view of the ones already listed. If it
  // rendered in ② it would displace the very list it is built from, and the reader could
  // not switch scope while looking at it.
  if (directory.graphReachable) {
    await page.locator('[data-organization-view="graph"]').click()
    await page.waitForTimeout(900)
    const graph = await readRegions(page)
    observations.directoryGraph = graph
    await page.screenshot({ path: join(shots, '09-agent-directory-graph.png') })
    record(
      'A2.graph-stays-in-the-workspace-not-the-collection',
      graph.detailHoldsGraph && !graph.directoryHoldsGraph && graph.collectionHoldsDirectory,
      {
        detailHoldsGraph: graph.detailHoldsGraph,
        directoryHoldsGraph: graph.directoryHoldsGraph,
        collectionHoldsDirectory: graph.collectionHoldsDirectory
      }
    )
    // Why the graph does not get a narrow stage of its own: it is not a collection, so it
    // is never the thing that degrades. Leaving the view on it would make the narrow stage
    // below measure the graph's column instead of the list's, so it is switched back.
    await page.locator('[data-organization-view="list"]').click()
    await page.waitForTimeout(700)
  } else {
    record('A2.graph-stays-in-the-workspace-not-the-collection', false, {
      reason: 'the graph toggle was not reachable, so its placement could not be measured',
      graphReachable: directory.graphReachable
    })
  }

  // ---- Stage 3: 「项目」 brings the workspace tree back. ----
  await clickRailEntry(page, '[data-projects-nav-entry]')
  const back = await readRegions(page)
  observations.back = back
  await page.screenshot({ path: join(shots, '03-back-to-projects.png') })

  record(
    'A2.projects-entry-restores-workspace-collection',
    back.activeEntry === 'projects' &&
      back.collectionMode === null &&
      back.collectionHasResizeHandle,
    {
      activeEntry: back.activeEntry,
      collectionMode: back.collectionMode,
      resizeHandle: back.collectionHasResizeHandle
    }
  )

  // ---- Stage 3.5: the workspace board must start where the tree ends (A10 / §4 M5). ----
  // Why this is measured rather than reasoned: the board is portalled to the viewport and takes its
  // left edge from a CSS variable the tree publishes, while the navigation rail that now sits to the
  // tree's left is a different component. Nothing in either file expresses "the left block is two
  // columns now", so only the rendered geometry can say whether the board still clears the tree.
  const boardTrigger = back.boardTriggerPresent
  if (boardTrigger) {
    await page.locator('[data-workspace-board-trigger]').click()
    await page.waitForTimeout(900)
    const board = await readRegions(page)
    observations.board = board
    await page.screenshot({ path: join(shots, '14-workspace-board.png') })
    // The tree is the rail's sibling in this area, which is what makes this comparison possible.
    record(
      'A10.workspace-board-starts-at-the-left-blocks-right-edge',
      board.boardSheetRect !== null &&
        back.railSibling !== null &&
        Math.abs(board.boardSheetRect.left - back.railSibling.right) <= 2,
      {
        boardLeft: board.boardSheetRect?.left,
        treeRight: back.railSibling?.right,
        railWidth: back.rail?.width,
        liveSidebarWidthVar: board.liveSidebarWidthVar,
        treeWidth: back.railSibling?.width,
        // Reported so the diagnosis is in the log rather than inferred later: when these two
        // disagree, the difference is exactly the rail the board has not been told about.
        gap:
          board.boardSheetRect !== null && back.railSibling !== null
            ? board.boardSheetRect.left - back.railSibling.right
            : null
      }
    )
    // Why closing through the trigger rather than with Escape: the trigger sits in the tree's
    // toolbar, which is the strip an under-offset board lands on, so reaching it is the very
    // interaction the defect broke. Recorded rather than awaited so a covered trigger reports a
    // failure instead of aborting the run before the narrow-window stages.
    const closedByTrigger = await page
      .locator('[data-workspace-board-trigger]')
      .click({ timeout: 4000 })
      .then(() => true)
      .catch(() => false)
    record('A10.the-open-board-leaves-its-own-trigger-reachable', closedByTrigger, {
      triggerRect: board.boardTriggerRect,
      boardSheetRect: board.boardSheetRect,
      // The overlap itself, so a failure here says how much of the trigger is buried rather than
      // leaving "the click timed out" as the only evidence.
      buriedWidth:
        board.boardTriggerRect !== null && board.boardSheetRect !== null
          ? Math.max(
              0,
              Math.min(board.boardTriggerRect.right, board.boardSheetRect.right) -
                Math.max(board.boardTriggerRect.left, board.boardSheetRect.left)
            )
          : null
    })
    if (!closedByTrigger) {
      // Cleanup only. `force` skips the actionability check the assertion above just reported on,
      // so the run can still reach the narrow-window stages when the trigger is covered.
      await page
        .locator('[data-workspace-board-trigger]')
        .click({ force: true })
        .catch(() => undefined)
    }
    await page.waitForTimeout(600)
  } else {
    record('A10.workspace-board-starts-at-the-left-blocks-right-edge', false, {
      reason: 'the workspace board trigger was not present, so the board could not be opened'
    })
    record('A10.the-open-board-leaves-its-own-trigger-reachable', false, {
      reason: 'the workspace board trigger was not present, so the board could not be opened'
    })
  }

  // ---- Stage 4: narrow window degradation (A8). ----
  await app.evaluate(async ({ BrowserWindow }, width) => {
    const [window] = BrowserWindow.getAllWindows()
    window.setSize(width, 820)
  }, NARROW_WIDTH)
  await page.waitForTimeout(700)
  await clickRailEntry(page, '[data-project-extension="agent-chats"]')
  await page.waitForTimeout(900)
  const narrow = await readRegions(page)
  observations.narrow = narrow
  await page.screenshot({ path: join(shots, '04-narrow-agent-chats.png') })

  // Why the inline-stage width and not the narrow-stage one: once the collection
  // degrades to a closed overlay it is display:none, so measuring it in this stage
  // would read 0 and the "recomputed" threshold would be self-confirming. The
  // inline width is the only honest input, and it makes this a real cross-check of
  // the app's verdict against the policy arithmetic.
  const inlineCollectionWidth = chats.collectionRect?.width ?? 0
  const narrowThreshold = EXPECTED_RAIL_WIDTH + inlineCollectionWidth + COLLECTION_MIN_CENTER_WIDTH
  record(
    'A8.narrow-collection-degrades-to-overlay',
    narrow.collectionMode === 'overlay' &&
      narrow.collectionHasOpenTrigger &&
      narrow.shellWidth !== null &&
      narrow.shellWidth < narrowThreshold,
    {
      windowWidth: NARROW_WIDTH,
      shellWidth: narrow.shellWidth,
      inlineCollectionWidth,
      recomputedThreshold: narrowThreshold,
      collectionMode: narrow.collectionMode,
      openTrigger: narrow.collectionHasOpenTrigger
    }
  )
  record(
    'A8.wide-window-kept-the-collection-inline',
    chats.shellWidth !== null &&
      chats.shellWidth >= EXPECTED_RAIL_WIDTH + inlineCollectionWidth + COLLECTION_MIN_CENTER_WIDTH,
    {
      shellWidth: chats.shellWidth,
      inlineCollectionWidth,
      threshold: EXPECTED_RAIL_WIDTH + inlineCollectionWidth + COLLECTION_MIN_CENTER_WIDTH,
      collectionMode: chats.collectionMode
    }
  )
  record(
    'A8.rail-survives-the-narrow-degradation',
    narrow.rail !== null && narrow.rail.width === EXPECTED_RAIL_WIDTH,
    { rail: narrow.rail }
  )

  // ---- Stage 4.5: the Room collection must degrade on the same terms. ----
  // Why a second narrow stage rather than trusting the first: the two collections
  // have different widths and different owners, and the degradation only happens for
  // an area the shell knows about. An area that mounted ② without joining the policy
  // would keep its list inline here and squeeze the conversation to nothing.
  await clickRailEntry(page, '[data-project-extension="rooms"]')
  await page.waitForTimeout(900)
  const narrowRooms = await readRegions(page)
  observations.narrowRooms = narrowRooms
  await page.screenshot({ path: join(shots, '07-narrow-rooms.png') })

  const roomsCollectionWidth = rooms.collectionRect?.width ?? 0
  const roomsNarrowThreshold =
    EXPECTED_RAIL_WIDTH + roomsCollectionWidth + COLLECTION_MIN_CENTER_WIDTH
  record(
    'A8.narrow-room-collection-degrades-to-overlay',
    narrowRooms.collectionMode === 'overlay' &&
      narrowRooms.collectionHasOpenTrigger &&
      narrowRooms.shellWidth !== null &&
      narrowRooms.shellWidth < roomsNarrowThreshold,
    {
      windowWidth: NARROW_WIDTH,
      shellWidth: narrowRooms.shellWidth,
      inlineRoomListWidth: roomsCollectionWidth,
      recomputedThreshold: roomsNarrowThreshold,
      collectionMode: narrowRooms.collectionMode,
      openTrigger: narrowRooms.collectionHasOpenTrigger
    }
  )
  record(
    'A8.narrow-room-list-leaves-the-column-to-the-conversation',
    narrowRooms.detailHoldsRoomList === false,
    { detailHoldsRoomList: narrowRooms.detailHoldsRoomList, detailRect: narrowRooms.detailRect }
  )
  record(
    'A8.rail-survives-the-narrow-rooms-degradation',
    narrowRooms.rail !== null && narrowRooms.rail.width === EXPECTED_RAIL_WIDTH,
    { rail: narrowRooms.rail }
  )

  // Why the Room overlay gets the same collision check as the directory's: both put a control on
  // their own header's right edge, and the overlay's close button lands on that corner. They are
  // different components, so one being fixed says nothing about the other — and the directory's
  // collision was found by measuring, not by reading either one.
  await page.locator('[data-collection-open-trigger]').click()
  await page.waitForTimeout(700)
  const narrowRoomsOpen = await readRegions(page)
  observations.narrowRoomsOpen = narrowRoomsOpen
  await page.screenshot({ path: join(shots, '13-narrow-rooms-open.png') })
  record(
    'A13.overlay-close-covers-no-room-list-control',
    narrowRoomsOpen.collectionControlsCoveredByClose.length === 0,
    {
      closeRect: narrowRoomsOpen.collectionCloseRect,
      covered: narrowRoomsOpen.collectionControlsCoveredByClose
    }
  )
  // Why the reopen trigger is checked too: it floats over the workspace column's header, which is
  // where that column keeps its own controls. Overlapping text is cosmetic; covering a control
  // would leave the reader unable to use the workspace they are looking at.
  record(
    'A13.reopen-trigger-covers-no-control-in-rooms',
    narrowRooms.controlsCoveredByOpenTrigger.length === 0,
    {
      openTriggerRect: narrowRooms.openTriggerRect,
      covered: narrowRooms.controlsCoveredByOpenTrigger
    }
  )
  await page.locator('[data-collection-close]').click()
  await page.waitForTimeout(500)

  // ---- Stage 4.7: the directory collection must degrade on the same terms. ----
  // Why this one matters more than the Room stage: the directory list is the only
  // collection with a fixed width rather than a persisted one, so it is the only one
  // that cannot narrow itself. If it failed to join the policy it would overflow the
  // overlay instead of yielding to it — which is exactly the defect that adding the
  // `embedded` prop fixed, and a source test would not have caught it.
  await clickRailEntry(page, '[data-project-extension="agent-directory"]')
  await page.waitForTimeout(900)
  const narrowDirectory = await readRegions(page)
  observations.narrowDirectory = narrowDirectory
  await page.screenshot({ path: join(shots, '10-narrow-agent-directory.png') })

  // Why the overlay is opened before the containment is measured: a closed overlay is
  // `hidden`, so both the collection and the list inside it report a 0px rect and every
  // containment comparison passes vacuously. The only state where the fixed 288px can
  // overflow anything is the open one, so that is the state this measures.
  await page.locator('[data-collection-open-trigger]').click()
  await page.waitForTimeout(700)
  const narrowDirectoryOpen = await readRegions(page)
  observations.narrowDirectoryOpen = narrowDirectoryOpen
  await page.screenshot({ path: join(shots, '11-narrow-agent-directory-open.png') })

  const directoryCollectionWidth = directory.collectionRect?.width ?? 0
  const directoryNarrowThreshold =
    EXPECTED_RAIL_WIDTH + directoryCollectionWidth + COLLECTION_MIN_CENTER_WIDTH
  record(
    'A8.narrow-directory-collection-degrades-to-overlay',
    narrowDirectory.collectionMode === 'overlay' &&
      narrowDirectory.collectionHasOpenTrigger &&
      narrowDirectory.shellWidth !== null &&
      narrowDirectory.shellWidth < directoryNarrowThreshold,
    {
      windowWidth: NARROW_WIDTH,
      shellWidth: narrowDirectory.shellWidth,
      inlineDirectoryWidth: directoryCollectionWidth,
      recomputedThreshold: directoryNarrowThreshold,
      collectionMode: narrowDirectory.collectionMode,
      openTrigger: narrowDirectory.collectionHasOpenTrigger
    }
  )
  record(
    'A8.narrow-directory-list-yields-its-fixed-width-to-the-overlay',
    narrowDirectoryOpen.collectionOpen === 'true' &&
      narrowDirectoryOpen.directoryRect !== null &&
      narrowDirectoryOpen.collectionRect !== null &&
      // Why "fills" rather than "fits inside": the two failure modes are opposite and only
      // one of them is caught by containment. A list that kept its own 288px inside a 320px
      // overlay would fit — and would draw a second right border 32px inside the overlay's,
      // which reads as a two-pixel seam. The list has to take the overlay's width, so its
      // right edge has to reach the overlay's.
      Math.abs(
        narrowDirectoryOpen.directoryRect.right - narrowDirectoryOpen.collectionRect.right
      ) <= 2,
    {
      collectionOpen: narrowDirectoryOpen.collectionOpen,
      directoryRect: narrowDirectoryOpen.directoryRect,
      collectionRect: narrowDirectoryOpen.collectionRect,
      expectedInlineWidth: EXPECTED_DIRECTORY_LIST_WIDTH,
      gapBetweenListEdgeAndOverlayEdge:
        narrowDirectoryOpen.directoryRect !== null && narrowDirectoryOpen.collectionRect !== null
          ? narrowDirectoryOpen.collectionRect.right - narrowDirectoryOpen.directoryRect.right
          : null
    }
  )
  record(
    'A8.rail-survives-the-narrow-directory-degradation',
    narrowDirectory.rail !== null && narrowDirectory.rail.width === EXPECTED_RAIL_WIDTH,
    { rail: narrowDirectory.rail }
  )
  record(
    'A13.overlay-close-covers-no-directory-control',
    narrowDirectoryOpen.collectionControlsCoveredByClose.length === 0,
    {
      closeRect: narrowDirectoryOpen.collectionCloseRect,
      covered: narrowDirectoryOpen.collectionControlsCoveredByClose
    }
  )
  record(
    'A13.reopen-trigger-covers-no-control-in-directory',
    narrowDirectory.controlsCoveredByOpenTrigger.length === 0,
    {
      openTriggerRect: narrowDirectory.openTriggerRect,
      covered: narrowDirectory.controlsCoveredByOpenTrigger
    }
  )

  // ---- Stage 4.9: the narrowest state the app can actually be put in. ----
  // Why this stage asks for 520 and reports whatever it got: the main window has a 600px
  // minimum (`MIN_WIDTH` in main-window-visual-lifecycle.ts), so `setSize` clamps and the
  // request is not the measurement. Recording the achieved width is what keeps this honest —
  // an earlier version of this stage asserted the overlay would be narrower than the list's
  // fixed 288px here, and that premise was simply false: the clamp leaves the overlay at 320.
  await app.evaluate(async ({ BrowserWindow }, width) => {
    const [window] = BrowserWindow.getAllWindows()
    window.setSize(width, 820)
  }, VERY_NARROW_WIDTH)
  await page.waitForTimeout(900)
  const veryNarrow = await readRegions(page)
  observations.veryNarrowDirectory = veryNarrow
  await page.screenshot({ path: join(shots, '12-very-narrow-agent-directory.png') })

  // The margin the overflow failure mode would need to become reachable: the overlay is
  // `min(320px, centreColumn)`, and it only drops below the list's 288 when the centre column
  // does — i.e. when the left block grows past `windowWidth - 288` at the 600px minimum.
  const leftBlockWidth = veryNarrow.railBlockRect?.width ?? 0
  const leftBlockSlackAtMinimum = MIN_WINDOW_WIDTH - leftBlockWidth - EXPECTED_DIRECTORY_LIST_WIDTH
  record(
    'A8.list-still-fills-the-overlay-at-the-narrowest-reachable-window',
    veryNarrow.collectionMode === 'overlay' &&
      veryNarrow.shellWidth === MIN_WINDOW_WIDTH &&
      veryNarrow.directoryRect !== null &&
      veryNarrow.collectionRect !== null &&
      Math.abs(veryNarrow.directoryRect.right - veryNarrow.collectionRect.right) <= 2,
    {
      requestedWidth: VERY_NARROW_WIDTH,
      achievedWidth: veryNarrow.shellWidth,
      // Why this is reported rather than asserted: it says how close the failure mode is to
      // being reachable, which is the fact worth knowing. Asserting it would freeze a layout
      // number the shell is allowed to change.
      leftBlockWidth,
      leftBlockSlackAtMinimum,
      overlayRect: veryNarrow.collectionRect,
      listRect: veryNarrow.directoryRect,
      collectionMode: veryNarrow.collectionMode
    }
  )

  // ---- Stages 5-6: the areas that declare sub-menus of their own. ----
  // Why these two stages live in their own module: together they are the longest block in this
  // harness, and moving them out is what keeps this file inside the repo's `max-lines` budget
  // without suppressing the rule. The probes were split out for the same reason.
  await runSubmenuStages({
    app,
    page,
    shots,
    record,
    observations,
    clickRailEntry,
    readSubmenu
  })

  const failedAssertions = assertions.filter((assertion) => !assertion.ok)
  console.log(
    JSON.stringify(
      {
        status: failedAssertions.length === 0 ? 'passed' : 'failed',
        profile,
        shots,
        total: assertions.length,
        failed: failedAssertions.map((assertion) => assertion.id),
        observations
      },
      null,
      2
    )
  )
} catch (error) {
  failed = true
  console.error(error)
  console.error(JSON.stringify({ status: 'errored', assertions, observations, shots }))
} finally {
  const child = app?.process()
  await Promise.race([app?.close(), new Promise((resolve) => setTimeout(resolve, 5_000))])
  if (child && child.exitCode === null) {
    child.kill('SIGKILL')
  }
}
if (assertions.some((assertion) => !assertion.ok)) {
  failed = true
}
process.exit(failed ? 1 : 0)
