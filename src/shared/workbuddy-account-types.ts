export type WorkBuddyAccountStatus =
  | { state: 'signed_out' }
  | { state: 'signing_in'; authUrl: string }
  | { state: 'signed_in'; uid: string; nickname: string | null; expiresAt: number }
  /** A stored login exists but WorkBuddy no longer accepts it; signing in again fixes it. */
  | { state: 'expired' }

export type WorkBuddyAccountActionResult =
  | { ok: true; status: WorkBuddyAccountStatus }
  | { ok: false; error: string; status: WorkBuddyAccountStatus }

export type WorkBuddyAccountApi = {
  status: () => Promise<WorkBuddyAccountStatus>
  /** Opens WorkBuddy's sign-in page; resolves when the person finishes or it fails. */
  signIn: () => Promise<WorkBuddyAccountActionResult>
  cancelSignIn: () => Promise<WorkBuddyAccountStatus>
  signOut: () => Promise<WorkBuddyAccountStatus>
  onChanged: (listener: (status: WorkBuddyAccountStatus) => void) => () => void
}
