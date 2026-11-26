import { prepareStudioDepartmentWorkspace } from '../studio-workspaces/studio-department-workspace'
import type { StudioFolderWorkspaceStore } from '../studio-workspaces/studio-folder-workspaces'
import { ipcMain } from 'electron'

import { TicketListSchema } from '../../shared/studio-ticket'
import type { Store } from '../persistence'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import type { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { withDispatchIssues } from '../studio-tickets/studio-ticket-dispatch-issue'
import { setupDepartmentRoom } from '../studio-tickets/studio-department-room'
import { syncDepartmentRooms } from '../studio-tickets/studio-department-sync'
import { withLeadChange } from '../studio-tickets/studio-ticket-lead-change'
import { reportRosterDrift } from '../studio-tickets/studio-roster-drift'
import { createDepartment } from '../studio-tickets/studio-department-create'
import { createProjectDepartment } from '../studio-tickets/studio-project-department'
import {
  bindRoomDepartment,
  seatDepartmentRoomMembers
} from '../studio-tickets/studio-department-bind'
import { setupManagersRoom } from '../studio-tickets/studio-managers-room'
import { setupChief } from '../studio-tickets/studio-chief'
import { setRoomModerator } from '../room-v2/room-v2-moderator'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

type TicketStore = Pick<Store, 'getManagedAgentInstances'> &
  Partial<StudioFolderWorkspaceStore> &
  Partial<
    Pick<
      Store,
      | 'getManagedAgentDirectory'
      | 'saveManagedAgentStructure'
      | 'onManagedAgentDirectoryChanged'
      | 'getRepos'
    >
  >

/** Tickets as the operator sees them, and turning an organization unit into a working department. */
export function registerStudioTicketHandlers(
  store: TicketStore,
  runtime: Partial<Pick<RoomV2Runtime, 'tickets'>> &
    Pick<RoomV2Runtime, 'issueOperatorGrant' | 'listOperatorGrants' | 'repository'>,
  requireReady: () => RoomV2ProductService
): { seatRoomMembers: (roomId: string) => void } {
  const tickets = () => {
    if (!runtime.tickets) {
      throw new Error('studio_tickets_unavailable')
    }
    return runtime.tickets
  }
  ipcMain.handle('studioTickets:list', (_event, input: unknown) => {
    requireReady()
    const items = withDispatchIssues(
      tickets().list(TicketListSchema.parse(input ?? {}).roomId),
      runtime.repository.listDeliveries,
      new Date()
    )
    const readDirectory = store.getManagedAgentDirectory?.bind(store)
    return readDirectory
      ? withLeadChange(
          items,
          createStudioOrganizationReader({
            getManagedAgentDirectory: readDirectory,
            getManagedAgentInstances: () => store.getManagedAgentInstances()
          })()
        )
      : items
  })
  ipcMain.handle('studioTickets:review', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    return tickets().review({ kind: 'operator' }, input)
  })
  // The operator moves an unfinished ticket to another department (for example a misrouted memo).
  ipcMain.handle('studioTickets:reassign', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    return tickets().reassign(input)
  })
  const directory = () => {
    const readDirectory = store.getManagedAgentDirectory?.bind(store)
    const saveStructure = store.saveManagedAgentStructure?.bind(store)
    if (!readDirectory || !saveStructure) {
      throw new Error('studio_department_unavailable')
    }
    return { readDirectory, saveStructure }
  }
  ipcMain.handle('studioTickets:createDepartment', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const { readDirectory, saveStructure } = directory()
    const created = createDepartment({ directory: readDirectory, saveStructure }, input)
    await prepareStudioDepartmentWorkspace(store, created.unitId)
    return created
  })
  // A project department under any unit: its directory, a 项目经理 lead post and a 项目执行 post.
  ipcMain.handle('studioTickets:createProjectDepartment', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const { readDirectory, saveStructure } = directory()
    const repos = store.getRepos?.bind(store)
    if (!repos) {
      throw new Error('studio_department_unavailable')
    }
    return createProjectDepartment({ directory: readDirectory, saveStructure, repos }, input)
  })
  // A post changes hands: seat, primary mark, unfinished tickets and Room membership together.
  ipcMain.handle('studioTickets:handOverPost', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const admin = tickets().organizationAdmin
    if (!admin) {
      throw new Error('studio_organization_admin_unavailable')
    }
    return admin.handOverPost(input)
  })
  const setupDepartment = (input: unknown) => {
    const rooms = requireReady()
    const { readDirectory, saveStructure } = directory()
    const organization = createStudioOrganizationReader({
      getManagedAgentDirectory: readDirectory,
      getManagedAgentInstances: () => store.getManagedAgentInstances()
    })
    const result = setupDepartmentRoom(
      {
        directory: readDirectory,
        saveStructure,
        organization,
        rooms,
        issueGrant: (request) => runtime.issueOperatorGrant(request),
        listGrants: (roomId) => runtime.listOperatorGrants(roomId),
        setModerator: (roomId, agentId) =>
          setRoomModerator(runtime.repository, roomId, agentId, new Date()),
        tickets: runtime.tickets ?? null
      },
      input
    )
    // A department that now has a working lead brings that lead into the managers' Room.
    setupManagersRoom({
      directory: readDirectory,
      organization,
      rooms,
      findRoomId: (key) => runtime.repository.getRoomByIdempotencyKey(key)?.id ?? null,
      grants
    })
    return result
  }
  const grants = {
    issueGrant: (request: unknown) => runtime.issueOperatorGrant(request),
    listGrants: (roomId: string) => runtime.listOperatorGrants(roomId)
  }
  ipcMain.handle('studioTickets:setupChief', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const rooms = requireReady()
    const { readDirectory, saveStructure } = directory()
    const findRoomId = (key: string) => runtime.repository.getRoomByIdempotencyKey(key)?.id ?? null
    const result = setupChief(
      { directory: readDirectory, saveStructure, rooms, findRoomId, grants },
      input
    )
    setupManagersRoom({
      directory: readDirectory,
      organization: createStudioOrganizationReader({
        getManagedAgentDirectory: readDirectory,
        getManagedAgentInstances: () => store.getManagedAgentInstances()
      }),
      rooms,
      findRoomId,
      grants
    })
    return result
  })
  ipcMain.handle('studioTickets:setupDepartment', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return setupDepartment(input)
  })
  // The Room is the department's entry: it founds or takes one department, seats its members.
  ipcMain.handle('studioTickets:bindRoomDepartment', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const rooms = requireReady()
    const { readDirectory, saveStructure } = directory()
    const bound = bindRoomDepartment({ directory: readDirectory, saveStructure, rooms }, input)
    return setupDepartment(bound)
  })
  // Seating an Agent anywhere brings it into its department's Room and widens the lead's
  // dispatch; changes arriving together are applied once.
  let syncQueued = false
  const queueSync = (): void => {
    if (syncQueued) {
      return
    }
    syncQueued = true
    setImmediate(() => {
      syncQueued = false
      const readDirectory = store.getManagedAgentDirectory?.bind(store)
      if (!readDirectory) {
        return
      }
      let rooms: RoomV2ProductService
      try {
        rooms = requireReady()
      } catch {
        return
      }
      syncDepartmentRooms({
        directory: readDirectory,
        organization: createStudioOrganizationReader({
          getManagedAgentDirectory: readDirectory,
          getManagedAgentInstances: () => store.getManagedAgentInstances()
        }),
        rooms,
        issueGrant: (request) => runtime.issueOperatorGrant(request),
        listGrants: (roomId) => runtime.listOperatorGrants(roomId),
        findRoomId: (key) => runtime.repository.getRoomByIdempotencyKey(key)?.id ?? null,
        saveStructure: store.saveManagedAgentStructure?.bind(store)
      })
      // A lead who changed hands joins the managers' Room without anyone setting a department up again.
      setupManagersRoom({
        directory: readDirectory,
        organization: createStudioOrganizationReader({
          getManagedAgentDirectory: readDirectory,
          getManagedAgentInstances: () => store.getManagedAgentInstances()
        }),
        rooms,
        findRoomId: (key) => runtime.repository.getRoomByIdempotencyKey(key)?.id ?? null,
        grants
      })
      reportRosterDrift({
        directory: readDirectory,
        getRoom: (roomId) => rooms.getRoom(roomId),
        events: runtime.repository.runtimeEvents
      })
    })
  }
  store.onManagedAgentDirectoryChanged?.(queueSync)
  // Departments seated before this sync existed catch up once Room v2 has opened.
  setTimeout(queueSync, 15_000).unref?.()
  return {
    // Someone added to a department's Room takes a post there, so the org chart shows them.
    seatRoomMembers: (roomId) => {
      try {
        const { readDirectory, saveStructure } = directory()
        const seated = seatDepartmentRoomMembers(
          { directory: readDirectory, saveStructure, rooms: requireReady() },
          roomId
        )
        if (seated) {
          setupDepartment(seated)
        }
      } catch (error) {
        console.warn('[studio-department-seat]', roomId, error)
      }
    }
  }
}
