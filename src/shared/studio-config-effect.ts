import type { ModelTier } from './studio-model-tiers'
import type { StudioModelObservation } from './studio-model-observation'

/**
 * saved: written, nothing has run on it yet. pending: sessions exist but none has run a turn
 * since the change. effective: every following session's last turn ran the expected model.
 * failed: a following session ran a turn after the change on another model.
 * drift: the saved value no longer matches what was last set through Studio.
 */
export type StudioConfigEffectState = 'saved' | 'pending' | 'effective' | 'failed' | 'drift'

export type StudioTierExpectation = {
  tier: ModelTier
  model: string | null
  /** When it was set through Studio's normal path (staffing, post tier, approval). */
  at: string
}

export type StudioTierEffect = {
  setting: 'model_tier'
  agentId: string
  expected: StudioTierExpectation | null
  saved: { tier: ModelTier | null; model: string | null }
  runtime: {
    sessionId: string
    scope: StudioModelObservation['scope']
    source: StudioModelObservation['source']
    model: string | null
    lastTurnModel: string | null
    lastTurnAt: string | null
  }[]
  state: StudioConfigEffectState
  /** Present for drift and failure: what differs, where it came from, how to fix it. */
  problem: { difference: string; source: string; fix: string } | null
}

const FIX = '在组织图岗位档位或用 studio_set_post_tier 重新设定，然后在下一轮后复查'

/**
 * Compare what was set, what the directory holds and what the Agent's sessions actually ran.
 * Without a turn after the change nothing is reported as effective. Only the tier is compared,
 * so changes to other fields never raise drift.
 */
export function evaluateTierEffect(input: {
  agentId: string
  expected: StudioTierExpectation | null
  saved: { tier: ModelTier | null; model: string | null }
  observations: readonly StudioModelObservation[]
}): StudioTierEffect {
  const runtime = input.observations.map((entry) => ({
    sessionId: entry.sessionId,
    scope: entry.scope,
    source: entry.source,
    model: entry.model,
    lastTurnModel: entry.lastExecutionModel?.id ?? null,
    lastTurnAt: entry.lastExecutionModel?.observedAt ?? null
  }))
  const { expected, saved } = input
  const base = { setting: 'model_tier' as const, agentId: input.agentId, expected, saved, runtime }
  if (expected && saved.tier !== expected.tier) {
    return {
      ...base,
      state: 'drift',
      problem: {
        difference: `期望档位 ${expected.tier}（${expected.model ?? '未知模型'}），保存值 ${saved.tier ?? '未设置'}`,
        source: `Studio 在 ${expected.at} 设为 ${expected.tier}；之后目录被 Studio 正常设置路径以外的写入改动`,
        fix: FIX
      }
    }
  }
  const target = saved.model
  const since = expected ? Date.parse(expected.at) : Number.NEGATIVE_INFINITY
  const followers = runtime.filter((entry) => entry.source === 'default')
  const ranSince = followers.filter(
    (entry) => entry.lastTurnModel && entry.lastTurnAt && Date.parse(entry.lastTurnAt) >= since
  )
  const wrong = ranSince.find((entry) => entry.lastTurnModel !== target)
  if (target && wrong) {
    return {
      ...base,
      state: 'failed',
      problem: {
        difference: `会话 ${wrong.sessionId} 最近一轮用的是 ${wrong.lastTurnModel}，档位对应 ${target}`,
        source: '会话的运行记录（最近一轮助手消息）',
        fix: FIX
      }
    }
  }
  const state: StudioConfigEffectState = !target
    ? 'saved'
    : followers.length === 0
      ? 'saved'
      : ranSince.length === followers.length
        ? 'effective'
        : 'pending'
  return { ...base, state, problem: null }
}
