import { i18n, translate } from './i18n'

const COPY = {
  en: {
    tasks: 'Project review tasks',
    create: 'Create review task',
    preparedInput:
      'The original recipe and material are attached to this task. Change the material in the workshop and prepare it again.',
    project: 'Project',
    room: 'Room',
    title: 'Task title',
    prompt: 'Assigned work',
    criteria: 'Review criteria',
    coordinator: 'Coordinator',
    executor: 'Executor',
    reviewer: 'Reviewer',
    executorWorkspace: 'Execution workspace',
    reviewerWorkspace: 'Review workspace',
    defaultWorkspace: 'Agent’s registered workspace',
    projectWorkspaceDefault: 'Project workspace policy',
    automaticWorkspace: 'Automatic',
    workspaceMode: 'Task workspace mode',
    reuseWorkspace: 'Use selected workspace',
    isolatedWorktree: 'Create independent worktree',
    baseBranch: 'Base branch (optional)',
    saveWorkspacePolicy: 'Save as project default',
    clearWorkspacePolicy: 'Clear project default',
    workspacePolicyHelp:
      'Explicit task choices override project defaults. Independent Git tasks create one worktree shared with review unless a review workspace is selected. Leaving the base branch blank uses the selected workspace’s branch.',
    workspaceUnavailable:
      'The selected workspace is unavailable. Choose a registered local workspace.',
    gitWorkspaceRequired:
      'Choose a registered Git worktree to create an independent task worktree.',
    worktreeConflict:
      'This task branch already exists with a different task binding. Check the original worktree.',
    maxRework: 'Maximum rework rounds',
    choose: 'Choose',
    authorize:
      'Authorize the coordinator to start this assigned workflow, advance rework and deliver in this Room.',
    help: 'Choose three existing Agents. Execution and review use independent sessions in the selected local workspaces; Room receives progress and results.',
    readiness:
      'If the coordinator is unavailable, @ that Agent in Room first to establish its native conversation. Other roles need resumable native sessions.',
    start: 'Confirm assignments and start',
    cancel: 'Cancel',
    refresh: 'Refresh tasks',
    resume: 'Retry notification',
    empty: 'No project review tasks yet.',
    failed: 'Unable to complete this operation.',
    connection: 'Connect n8n and enable its native Agent bridge before starting.',
    binding:
      'The native conversation changed or is unavailable. Check the Agent in Room and refresh assignments.',
    grant:
      'The coordination authorization is unavailable or exhausted. Check this Room’s permissions.',
    conflict:
      'This task was already saved with different assignments. Refresh tasks before creating another.',
    evidence: 'The review evidence needs attention. Inspect the execution and reviewer output.',
    notification:
      'The coordinator notification failed or could not be confirmed. Check Room and retry the notification.',
    pending: 'Awaiting coordinator',
    running: 'Executing / reviewing',
    waitingSupplement: 'Waiting for supplementary turn',
    awaitingLead: 'Awaiting lead review',
    leadAccepted: 'Accepted by lead',
    taskCancelled: 'Task cancelled',
    uncertain: 'Execution needs verification',
    accepted: 'Accepted; awaiting delivery',
    delivered: 'Delivered',
    rework: 'Rework requested',
    limit: 'Rework limit reached; operator attention required',
    stopped: 'Execution stopped; inspect before retrying',
    round: 'Round',
    roles: 'Execution / review / coordination',
    invalid: 'Choose the project, Room and three distinct roles; confirm authorization.'
  },
  zh: {
    tasks: '项目审核任务',
    create: '创建审核任务',
    preparedInput: '原模板和材料已固定。需要改动材料，请回车间修改并重新准备任务。',
    project: '项目',
    room: 'Room',
    title: '任务标题',
    prompt: '分工任务',
    criteria: '审核标准',
    coordinator: '协调者',
    executor: '执行者',
    reviewer: '审核者',
    executorWorkspace: '执行工作区',
    reviewerWorkspace: '审核工作区',
    defaultWorkspace: 'Agent 已登记的工作区',
    projectWorkspaceDefault: '项目工作区策略',
    automaticWorkspace: '自动选择',
    workspaceMode: '任务工作区方式',
    reuseWorkspace: '使用所选工作区',
    isolatedWorktree: '新建独立 worktree',
    baseBranch: '基线分支（可选）',
    saveWorkspacePolicy: '保存为项目默认',
    clearWorkspacePolicy: '清除项目默认',
    workspacePolicyHelp:
      '任务显式选择优先于项目默认。独立 Git 任务创建一个工作区供执行与审核共用，另选审核工作区时使用该选择。基线留空使用所选工作区的分支。',
    workspaceUnavailable: '所选工作区不可用，请选择已登记的本机工作区。',
    gitWorkspaceRequired: '创建独立任务 worktree 前，请选择已登记的 Git 工作区。',
    worktreeConflict: '此任务分支已存在，但绑定与当前任务不同，请检查原工作区。',
    maxRework: '最多返工轮数',
    choose: '请选择',
    authorize: '授权协调者在此 Room 启动已分工工作流、推进返工并交付。',
    help: '选择三个现有 Agent。执行与审核使用独立会话，在所选本机工作区执行，Room 接收进度和结果。',
    readiness:
      '协调者不可选时，先在 Room 中 @ 该 Agent 建立原生会话。其他角色需要可恢复的原生会话。',
    start: '确认分工并启动',
    cancel: '取消',
    refresh: '刷新任务',
    resume: '重试通知',
    empty: '还没有项目审核任务。',
    failed: '操作未完成。',
    connection: '请先连接 n8n 并启用原生 Agent 桥接。',
    binding: '原生会话已变化或不可用，请在 Room 检查 Agent 后刷新分工。',
    grant: '协调授权不可用或额度已用完，请检查此 Room 的权限。',
    conflict: '此任务已按另一份分工保存，请先刷新任务列表。',
    evidence: '审核证据需要处理，请检查执行记录与审核者输出。',
    notification: '协调者通知失败或状态无法确认，请检查 Room 后重试通知。',
    pending: '等待协调者',
    running: '执行／审核中',
    waitingSupplement: '等待追加回合',
    awaitingLead: '待负责人审核',
    leadAccepted: '负责人已验收',
    taskCancelled: '任务已取消',
    uncertain: '执行需要核验',
    accepted: '已接受，等待交付',
    delivered: '已交付',
    rework: '要求返工',
    limit: '已达到返工上限，需要人工处理',
    stopped: '执行已停止，请先检查再重试',
    round: '轮次',
    roles: '执行／审核／协调',
    invalid: '请选择项目、Room 和三个不同角色，并确认授权。'
  }
} as const
export function n8nReviewTaskCopy(key: keyof typeof COPY.en): string {
  return translate(
    `agentStudio.n8nReviewTask.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}

export function n8nReviewTaskFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/n8n_review_worktree_git_workspace_required/.test(message)) {
    return n8nReviewTaskCopy('gitWorkspaceRequired')
  }
  if (/n8n_review_task_worktree_conflict/.test(message)) {
    return n8nReviewTaskCopy('worktreeConflict')
  }
  if (/n8n_review_workspace_|selector_not_found/.test(message)) {
    return n8nReviewTaskCopy('workspaceUnavailable')
  }
  if (/runtime_unavailable|not_connected|host_unavailable/.test(message)) {
    return n8nReviewTaskCopy('connection')
  }
  if (/binding_changed|session_unavailable|room_binding_unavailable/.test(message)) {
    return n8nReviewTaskCopy('binding')
  }
  if (/grant_unavailable/.test(message)) {
    return n8nReviewTaskCopy('grant')
  }
  if (/task_conflict|idempotency_conflict/.test(message)) {
    return n8nReviewTaskCopy('conflict')
  }
  if (/notification_unverifiable/.test(message)) {
    return n8nReviewTaskCopy('notification')
  }
  if (/promotion_required/.test(message)) {
    return n8nReviewTaskCopy('evidence')
  }
  return n8nReviewTaskCopy('failed')
}
