import { beforeEach, describe, expect, it } from 'vitest'
import type { AutomationRun } from '../../../../shared/automations-types'
import {
  WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR,
  WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR,
  WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR,
  WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR,
  WORKFLOW_RUN_FAILURE_ERRORS
} from '../../../../shared/automation-workflow-run'
import { UI_LANGUAGE_CHINESE } from '../../../../shared/ui-language'
import { i18n } from '@/i18n/i18n'
import { getAutomationRunContent } from './automation-run-content'

function runWithError(error: string): AutomationRun {
  return {
    error,
    outputSnapshot: null,
    precheckResult: null,
    usage: null
  } as AutomationRun
}

describe('getAutomationRunContent Workflow errors', () => {
  beforeEach(async () => {
    await i18n.changeLanguage(UI_LANGUAGE_CHINESE)
  })

  it.each([
    [WORKFLOW_AUTOMATION_N8N_UNAVAILABLE_ERROR, 'n8n 服务不可用，请先连接工作流服务。'],
    [
      WORKFLOW_AUTOMATION_N8N_MIGRATION_REQUIRED_ERROR,
      '请先将此存量工作流绑定迁移到 n8n，再启动新的运行。'
    ],
    [WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR, '已有一个工作流正在运行，已跳过本次触发。'],
    // Why this expects the branded name and not the catalog's: the i18n post-processor rewrites
    // the legacy product name in every translated string, and `getAutomationRunContent` goes
    // through `translate`. Asserting the raw catalog text here pins a string no user can see.
    [
      WORKFLOW_AUTOMATION_WINDOW_UNAVAILABLE_ERROR,
      '工作流自动化需要支持工作流的 Agent Studio 窗口。'
    ],
    [WORKFLOW_RUN_FAILURE_ERRORS.failed, '工作流运行失败。'],
    [WORKFLOW_RUN_FAILURE_ERRORS.blocked, '工作流运行已被阻止。'],
    [WORKFLOW_RUN_FAILURE_ERRORS.cancelled, '工作流运行已取消。']
  ])('localizes %s instead of exposing the stored code', (error, expected) => {
    expect(getAutomationRunContent(runWithError(error))).toBe(expected)
  })
})
