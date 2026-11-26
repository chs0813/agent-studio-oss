export function managedAgentRegistryFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('native_agent_execution_workspace_unavailable')) {
    return '原生智能体所属的执行工作区尚未连接，请先恢复该工作区，再保存名称'
  }
  if (message.includes('native_agent_name_mapping_unavailable')) {
    return '这个会话还没有可识别的原生会话，先在会话里发一条消息，再保存'
  }
  if (message.includes('managed_agent_name_conflict')) {
    return '通讯录中已存在同名智能体，请换一个名称（不同系统和项目也不能重名）'
  }
  if (message.includes('invalid_managed_agent_name')) {
    return '智能体名称不能为空，且不能超过 80 个字符'
  }
  if (message.includes('managed_agent_registry_full')) {
    return '通讯录已达到 500 项上限，未删除或覆盖既有智能体'
  }
  if (message.includes('managed_agent_import')) {
    return '通讯录导入未完成；原记录已保留，请检查名称和身份冲突或升级客户端'
  }
  if (message.includes('managed_agent_instance_not_found')) {
    return '智能体已不存在，未保存修改，请刷新通讯录后核对'
  }
  if (message.includes('managed_agent_delete_requires_disabled')) {
    return '只有已停用的智能体才能删除，请先停用'
  }
  if (message.includes('managed_agent_delete_working')) {
    return '该智能体仍有进行中的群聊任务，请等待结束后再删除'
  }
  if (message.includes('studio_room_runtime_unavailable')) {
    return '群聊服务尚未就绪，暂时无法清理它的群聊席位，请稍后再删除'
  }
  return message
}
