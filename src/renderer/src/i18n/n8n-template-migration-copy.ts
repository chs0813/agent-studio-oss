import { i18n, translate } from './i18n'

const COPY = {
  en: {
    verifyBindingVersion: 'Verify and update version',
    bindingUnavailable:
      'Connect n8n, sign in to its original editor in Studio, and confirm the workflow is applied before selecting it. Existing bindings are preserved.',
    liveVersion: 'Applied live version',
    applied:
      'The original n8n service confirms this exact version is applied. Consumer bindings can now be updated through the original automation owner.',
    loginRequired:
      'Sign in to the original n8n editor in Studio, then check again. The public API key is not an editor login.',
    unverifiable:
      'Actual publication status is unavailable. Keep existing bindings until the original service can be verified.',
    publicationPending:
      'The original publication is not yet applied. Check again before updating bindings.',
    publicationFailed:
      'The original service reports a failed or partial publication. Inspect it in n8n before updating bindings.',
    editor: 'Open n8n editor',
    title: 'Template persistence',
    check: 'Check template',
    save: 'Save migration draft',
    notice:
      'Draft saving changes only native receipt waits and execution progress. Publication changes future triggers; running executions keep their original version.',
    progress: 'Enable execution progress persistence',
    unchanged: 'The template already uses persistent waits and execution progress.',
    saved:
      'Migration draft saved. Check the template again to publish its exact version; update consumer bindings separately.',
    publish: 'Publish checked version',
    publishedStatus:
      'The original n8n service accepted this version for publication. Confirm its live publication status in the n8n editor before updating consumer bindings. Running executions keep their original version.',
    publishUnavailable:
      'Version publication is unavailable on this host. Use the original n8n editor.',
    error: 'Check the original workflow in n8n and refresh this preview before saving again.',
    unrelated:
      'This workflow is not a recognized template for the current Studio bridge. Inspect its nodes in n8n.',
    changed: 'The original workflow changed. Check the template again before saving.',
    unavailable: 'Template migration is unavailable on this host.',
    draft: 'Source draft version',
    published: 'Requested active version'
  },
  zh: {
    verifyBindingVersion: '核验并更新版本',
    bindingUnavailable:
      '请连接 n8n，在 Studio 内的原编辑器登录并确认工作流实际应用，再选择绑定。原绑定保留。',
    liveVersion: '实际应用版本',
    applied: '原 n8n 已确认该确切版本实际应用。现在可通过原自动化所有者更新消费者绑定。',
    loginRequired: '请在 Studio 内的原 n8n 编辑器登录，再重新检查。公共 API key 不等于编辑器登录。',
    unverifiable: '暂时无法核验实际发布状态。请保留原绑定，待原服务可核验后再更新。',
    publicationPending: '原发布尚未实际应用，请重新检查后再更新绑定。',
    publicationFailed: '原服务显示发布失败或部分失败，请在 n8n 核对后再更新绑定。',
    editor: '打开 n8n 编辑器',
    title: '模板持久等待',
    check: '检查模板',
    save: '保存迁移草稿',
    notice: '草稿保存仅调整原生回执等待和执行进度。发布影响后续触发；在途执行仍保留原版本。',
    progress: '启用执行进度持久保存',
    unchanged: '该模板已使用持久等待和执行进度保存。',
    saved: '迁移草稿已保存。请重新检查，再发布该确切版本；消费者绑定需另外更新。',
    publish: '发布已检查版本',
    publishedStatus:
      '原 n8n 已接受该版本的发布请求。请在 n8n 编辑器确认实际发布状态后，再更新消费者绑定；在途执行保留原版本。',
    publishUnavailable: '当前宿主尚未提供版本发布能力，请使用原 n8n 编辑器。',
    error: '请在 n8n 核对原工作流，重新检查模板后再保存。',
    unrelated: '该工作流未识别为当前 Studio 桥接的模板，请在 n8n 核对节点。',
    changed: '原工作流已修改，请重新检查模板后再保存。',
    unavailable: '当前宿主尚未提供模板迁移能力。',
    draft: '源草稿版本',
    published: '请求激活版本'
  }
} as const
export function n8nTemplateMigrationCopy(key: keyof (typeof COPY)['en']) {
  return translate(
    `agentStudio.n8nTemplateMigration.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}
