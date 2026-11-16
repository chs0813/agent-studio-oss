import { ManagedAgentPostField } from './ManagedAgentPostField'
import { ManagedAgentDepartmentField } from './ManagedAgentDepartmentField'
import { ManagedAgentCreateModelField } from './ManagedAgentCreateModelField'
import type { useManagedAgentCreationProfile } from './use-managed-agent-creation-profile'
import type { RuntimeSystem } from './types'

export function ManagedAgentCreationPlacementFields({
  creation,
  presetPostId,
  system,
  disabled
}: {
  creation: ReturnType<typeof useManagedAgentCreationProfile>
  presetPostId?: string | null
  system: RuntimeSystem
  disabled: boolean
}) {
  if (!creation.snapshot) {
    return null
  }
  return (
    <>
      {presetPostId ? (
        <ManagedAgentPostField
          snapshot={creation.snapshot}
          value={creation.postId}
          onChange={creation.setPostId}
          disabled
        />
      ) : (
        <ManagedAgentDepartmentField
          snapshot={creation.snapshot}
          value={creation.department}
          onChange={creation.setDepartment}
          postId={creation.postId}
          onPostChange={creation.setPostId}
          disabled={disabled}
        />
      )}
      <ManagedAgentCreateModelField
        system={system}
        table={creation.snapshot.modelTiers}
        automatic={creation.automaticTier}
        value={creation.modelTierChoice}
        onChange={creation.setModelTier}
        disabled={disabled}
      />
    </>
  )
}
