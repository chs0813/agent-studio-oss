import { i18n, translate } from './i18n'
import { structureFailure } from './managed-agent-structure-copy'

const COPY = {
  en: {
    heading: 'Department',
    intro:
      'The lead receives this department’s tickets in the department Room and hands work to its members.',
    lead: 'Lead post',
    pickLead: 'Choose the lead post',
    project: 'Business project',
    noProject: 'None (shared department)',
    projectHint:
      'Members can only be given tasks inside a project. Without one, the lead does the work.',
    create: 'Create department Room',
    update: 'Update members and authority',
    ready: 'Department Room is ready',
    needsProject: 'Room is ready. Choose a project so the lead can hand tasks to members.',
    noPosts: 'Add posts to this unit first.',
    addHeading: 'Add a department',
    addHint:
      'Type a name such as 智囊团, 商业开发部 or 工程开发部. Departments start with a manager; the think tank starts with three seats.',
    addName: 'Department name',
    add: 'Add',
    function: 'Job',
    functionNone: 'Department',
    functionThinkTank: 'Think tank (discussion, decision memos, hiring approval)',
    functionBusiness: 'Business development (proposes opportunities)',
    functionEfficiency: 'Efficiency (fits systems and models to posts)',
    functionOperations: 'Operations (receives system faults and handles them)',
    leadVacant: 'This department has no manager yet. Set one member’s level to Manager first.',
    leadDisabled:
      'The manager is disabled. Enable it in the Agent’s details, or make another member the manager.',
    leadDisabledNamed:
      'Manager “{{name}}” is disabled. Enable it in the Agent’s details, or make another member the manager.',
    projectMissing:
      'The project’s folder is no longer added to Studio. Add the folder again, then save.',
    leadAmbiguous: 'The lead post has several seats and no lead. Choose its lead first.',
    roomTaken: 'This department already has its own Room.',
    departmentTaken: 'This Room already belongs to another department.',
    chiefHeading: 'Chief (总管)',
    chiefIntro:
      'Your single entry: department leads report to the chief. It sends clear jobs to departments as tickets and big or unclear ones to the think tank, follows up, and reports back. It does no work itself; spending, publishing and irreversible steps come back to you.',
    chiefAgent: 'Agent',
    chiefPick: 'Choose an Agent',
    chiefSave: 'Seat as chief',
    chiefReady: 'The chief is seated. Talk to it in the 总管 Room.'
  },
  zh: {
    heading: '部门',
    intro: '负责人在部门群聊里接收本部门的工单，再分派给成员。',
    lead: '负责人岗位',
    pickLead: '选择负责人岗位',
    project: '业务项目',
    noProject: '不指定（共用部门）',
    projectHint: '只有指定项目，负责人才能给成员派任务；不指定时由负责人自己完成。',
    create: '创建部门群聊',
    update: '更新成员与授权',
    ready: '部门群聊已就绪',
    needsProject: '群聊已就绪。指定项目后，负责人才能给成员派任务。',
    noPosts: '先在这个部门里添加岗位。',
    addHeading: '按预设添加部门',
    addHint:
      '输入名称，如「智囊团」「商业开发部」「工程开发部」。部门默认只有一位经理；智囊团默认三个席位。',
    addName: '部门名称',
    add: '添加',
    function: '职能',
    functionNone: '普通部门',
    functionThinkTank: '智囊团（讨论、决策纪要、审批招聘）',
    functionBusiness: '商业开发（寻找商机并提案）',
    functionEfficiency: '效能（为岗位配合适的系统和模型）',
    functionOperations: '运维（接收系统故障并处理）',
    leadVacant: '这个部门还没有经理，先把一位成员的级别设为「经理」。',
    leadDisabled: '经理已停用。先在智能体详情里启用它，或把另一位成员设为经理。',
    leadDisabledNamed: '经理「{{name}}」已停用。先在智能体详情里启用它，或把另一位成员设为经理。',
    projectMissing: '项目所在的文件夹已不在 Studio 里，请重新添加该文件夹后再保存。',
    leadAmbiguous: '负责人岗位有多个席位但没有指定负责人，先指定负责人。',
    roomTaken: '这个部门已经有自己的群聊。',
    departmentTaken: '这个群聊已经属于另一个部门。',
    chiefHeading: '总管',
    chiefIntro:
      '你的唯一入口：各部门负责人向总管汇报。小而明确的事它作为工单派给部门，大而不清的事交给智囊团讨论，再跟进并向你汇报。它自己不做具体工作；花钱、对外公开和不可逆的事交回给你批准。',
    chiefAgent: '智能体',
    chiefPick: '选择智能体',
    chiefSave: '设为总管',
    chiefReady: '总管已就位，在「总管」群聊里和它对话。'
  }
} as const

export function departmentCopy(key: keyof typeof COPY.en): string {
  return translate(`agentStudio.department.${key}`, COPY[i18n.language === 'zh' ? 'zh' : 'en'][key])
}

export function departmentFailure(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : ''
  return message.includes('studio_department_room_taken')
    ? departmentCopy('roomTaken')
    : message.includes('studio_room_department_taken')
      ? departmentCopy('departmentTaken')
      : message.includes('studio_department_lead_role_vacant')
        ? departmentCopy('leadVacant')
        : message.includes('studio_department_lead_disabled')
          ? departmentCopy('leadDisabled')
          : message.includes('studio_department_lead_')
            ? departmentCopy('leadAmbiguous')
            : message.includes('studio_project_directory_not_found') ||
                message.includes('managed_agent_project_not_found')
              ? departmentCopy('projectMissing')
              : structureFailure(cause)
}
