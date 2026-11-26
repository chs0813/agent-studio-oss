import { z } from 'zod'

export const STUDIO_TOOL_NAMES = {
  getOrganization: 'studio_get_organization',
  findContacts: 'studio_find_contacts',
  resolveRole: 'studio_resolve_role',
  createDepartment: 'studio_create_department',
  createPost: 'studio_create_post',
  updatePost: 'studio_update_post',
  appoint: 'studio_appoint',
  handOverPost: 'studio_hand_over_post',
  setPostTier: 'studio_set_post_tier',
  setMemberWorkspace: 'studio_set_member_workspace',
  listTickets: 'studio_list_tickets',
  assignTicket: 'studio_assign_ticket',
  deliverTicket: 'studio_deliver_ticket',
  reviewTicket: 'studio_review_ticket',
  submitProposal: 'studio_submit_proposal',
  requestHire: 'studio_request_hire',
  decideHire: 'studio_decide_hire',
  staffingOverview: 'studio_staffing_overview',
  proposeStaffing: 'studio_propose_staffing',
  decideStaffing: 'studio_decide_staffing',
  listRooms: 'studio_list_rooms',
  createRoom: 'studio_create_room',
  sendMessage: 'studio_send_message',
  directMessage: 'studio_direct_message',
  requestApproval: 'studio_request_approval',
  listApprovals: 'studio_list_approvals',
  decideApproval: 'studio_decide_approval',
  readDiscussionReport: 'studio_read_discussion_report',
  approveDiscussionReport: 'studio_approve_discussion_report',
  listWorkflows: 'studio_list_workflows',
  runWorkflow: 'studio_run_workflow',
  getRoomContext: 'room_get_context',
  updateRoomBrief: 'room_update_brief',
  beginRoomItem: 'room_begin_item',
  createReviewTask: 'studio_create_review_task',
  getReviewTask: 'studio_get_review_task',
  reviewMemberTask: 'studio_review_member_task',
  messageMemberTask: 'studio_message_member_task',
  workflowDispatchRound: 'workflow_review_dispatch_round',
  workflowDeliver: 'workflow_review_deliver',
  searchKnowledge: 'studio_search_knowledge',
  knowledgeFeedback: 'studio_knowledge_feedback',
  feishuSend: 'studio_feishu_send'
} as const
export const STUDIO_PERMISSION_IDS = {
  ...STUDIO_TOOL_NAMES,
  invite: 'room.invite',
  mentionAll: 'room.mention_all',
  fileWrite: 'execution.file_write',
  command: 'execution.command',
  network: 'execution.network',
  sandbox: 'execution.sandbox',
  modelCeiling: 'resources.model_ceiling',
  budget: 'resources.budget',
  spend: 'sensitive.spend',
  publish: 'sensitive.publish',
  privacy: 'sensitive.privacy',
  irreversible: 'sensitive.irreversible'
} as const
export const StudioPermissionIdSchema = z.enum(STUDIO_PERMISSION_IDS)
export type StudioPermissionId = z.infer<typeof StudioPermissionIdSchema>
export type StudioPermissionCatalogEntry = {
  id: StudioPermissionId
  label: string
  group:
    | 'organization'
    | 'tickets'
    | 'communication'
    | 'approvals'
    | 'workflows'
    | 'execution'
    | 'resources'
    | 'sensitive'
  risk: 'low' | 'medium' | 'high'
  toolNames: string[]
  description: string
  applicableSystems: string[]
  roleEditable: boolean
  defaultResolver: 'original_owner'
}
const roleConfigurable = new Set<StudioPermissionId>([
  ...Object.values(STUDIO_TOOL_NAMES),
  'room.invite',
  'room.mention_all'
])
export const studioRolePermissionConfigurable = (id: StudioPermissionId): boolean =>
  roleConfigurable.has(id)
export const StudioRolePermissionsSchema = z
  .partialRecord(StudioPermissionIdSchema, z.enum(['allow', 'deny', 'approval']))
  .superRefine((permissions, context) => {
    for (const id of Object.keys(permissions)) {
      const parsed = StudioPermissionIdSchema.parse(id)
      if (!studioRolePermissionConfigurable(parsed)) {
        context.addIssue({
          code: 'custom',
          path: [id],
          message:
            'Use the original native controls, model/usage owner or classified approval policy; a role flag cannot enforce this control.'
        })
      }
    }
  })
export type StudioRolePermissions = z.infer<typeof StudioRolePermissionsSchema>

const projectWrites = new Set<StudioPermissionId>([
  STUDIO_TOOL_NAMES.createRoom,
  STUDIO_TOOL_NAMES.sendMessage,
  STUDIO_TOOL_NAMES.directMessage,
  'room.invite',
  'room.mention_all',
  STUDIO_TOOL_NAMES.createDepartment,
  STUDIO_TOOL_NAMES.createPost,
  STUDIO_TOOL_NAMES.updatePost,
  STUDIO_TOOL_NAMES.appoint,
  STUDIO_TOOL_NAMES.handOverPost,
  STUDIO_TOOL_NAMES.setPostTier,
  STUDIO_TOOL_NAMES.setMemberWorkspace,
  STUDIO_TOOL_NAMES.assignTicket,
  STUDIO_TOOL_NAMES.deliverTicket,
  STUDIO_TOOL_NAMES.reviewTicket,
  STUDIO_TOOL_NAMES.submitProposal,
  STUDIO_TOOL_NAMES.requestHire,
  STUDIO_TOOL_NAMES.decideHire,
  STUDIO_TOOL_NAMES.proposeStaffing,
  STUDIO_TOOL_NAMES.decideStaffing,
  STUDIO_TOOL_NAMES.runWorkflow,
  STUDIO_TOOL_NAMES.createReviewTask,
  STUDIO_TOOL_NAMES.reviewMemberTask,
  STUDIO_TOOL_NAMES.messageMemberTask,
  STUDIO_TOOL_NAMES.workflowDispatchRound,
  STUDIO_TOOL_NAMES.workflowDeliver
])
export function studioPermissionNeedsProject(id: StudioPermissionId): boolean {
  return projectWrites.has(id)
}
