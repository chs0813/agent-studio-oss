import type { RoomV2 } from './room-v2-types'

/** General Room defaults from global settings; each Room may override them in its own settings. */
export type RoomModeDefaults = {
  /** Rounds a discussion runs before it ends on its own. */
  discussionMaxRounds: number
  /** Member messages a discussion may produce before it ends on its own. */
  discussionMaxMessages: number
  /** Times each member may @ another member per operator message in group mode. */
  askLimit: number
}

export const ROOM_MODE_DEFAULTS: RoomModeDefaults = {
  discussionMaxRounds: 3,
  discussionMaxMessages: 10,
  askLimit: 10
}

export const ROOM_MODE_LIMITS = {
  discussionMaxRounds: { min: 1, max: 20 },
  discussionMaxMessages: { min: 1, max: 200 },
  askLimit: { min: 1, max: 100 }
} as const

function clamp(value: unknown, key: keyof RoomModeDefaults): number {
  const { min, max } = ROOM_MODE_LIMITS[key]
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : ROOM_MODE_DEFAULTS[key]
}

/** Stored settings may be missing or hand-edited; every field falls back to the built-in default. */
export function resolveRoomModeDefaults(value: unknown): RoomModeDefaults {
  const source: Partial<Record<keyof RoomModeDefaults, unknown>> =
    value && typeof value === 'object' ? value : {}
  return {
    discussionMaxRounds: clamp(source.discussionMaxRounds, 'discussionMaxRounds'),
    discussionMaxMessages: clamp(source.discussionMaxMessages, 'discussionMaxMessages'),
    askLimit: clamp(source.askLimit, 'askLimit')
  }
}

/** The limits one Room runs under: its own override where set, else the general default. */
export function roomModeLimits(
  room: Pick<RoomV2, 'discussionRoundTrips' | 'discussionMaxRounds' | 'discussionMaxMessages'>,
  defaults: RoomModeDefaults
): RoomModeDefaults {
  return {
    discussionMaxRounds: room.discussionMaxRounds ?? defaults.discussionMaxRounds,
    discussionMaxMessages: room.discussionMaxMessages ?? defaults.discussionMaxMessages,
    askLimit: room.discussionRoundTrips ?? defaults.askLimit
  }
}
