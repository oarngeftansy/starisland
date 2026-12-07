import { useEffect } from 'react'
import { create } from 'zustand'
import type {
  LanCollabJoinRequest,
  LanCollabJoinResult,
  LanCollabStatus,
  LanCollabUpdate,
  LanFirewallResult,
  LanFocusTarget
} from '../../shared/lan-collab'
import {
  allowLanFirewall,
  canJoinRemoteCollab,
  canUseLanCollab,
  forgetRecentLanHost,
  getLanCollabStatus,
  joinLanCollab,
  kickLanCollaborator,
  logoutLanCollab,
  onLanCollabChanged,
  publishLanFocus,
  updateLanCollab
} from './desktop-bridge'

type JoinPrefill = {
  invite: string
  hostName?: string
  pin?: string
}

type LanCollabStore = {
  status: LanCollabStatus | null
  joinModalOpen: boolean
  joinPrefill: JoinPrefill | null
  dismissedDisconnectReason: string | null
  setStatus: (status: LanCollabStatus | null) => void
  setJoinModalOpen: (open: boolean, prefill?: JoinPrefill | null) => void
  dismissDisconnectReason: (reason: string | null) => void
}

export const useLanCollabStore = create<LanCollabStore>((set) => ({
  status: null,
  joinModalOpen: false,
  joinPrefill: null,
  dismissedDisconnectReason: null,
  setStatus: (status) => set({ status }),
  setJoinModalOpen: (joinModalOpen, prefill = null) => set({
    joinModalOpen,
    joinPrefill: joinModalOpen ? prefill : null
  }),
  dismissDisconnectReason: (dismissedDisconnectReason) => set({ dismissedDisconnectReason })
}))

let subscribed = false

export function useLanCollabFeed(): LanCollabStatus | null {
  const status = useLanCollabStore((s) => s.status)
  useEffect(() => {
    if (!canUseLanCollab()) return
    void getLanCollabStatus().then((found) => {
      if (found) useLanCollabStore.getState().setStatus(found)
    })
    if (subscribed) return
    subscribed = true
    const off = onLanCollabChanged((next) => {
      useLanCollabStore.getState().setStatus(next)
    })
    return () => {
      subscribed = false
      off()
    }
  }, [])
  return status
}

export function setJoinLanCollabOpen(open: boolean, prefill?: JoinPrefill | null): void {
  useLanCollabStore.getState().setJoinModalOpen(open, prefill ?? null)
}

export async function applyLanCollabUpdate(patch: LanCollabUpdate): Promise<LanCollabStatus | null> {
  const next = await updateLanCollab(patch)
  if (next) useLanCollabStore.getState().setStatus(next)
  return next
}

export async function removeLanCollaborator(id: string): Promise<LanCollabStatus | null> {
  const next = await kickLanCollaborator(id)
  if (next) useLanCollabStore.getState().setStatus(next)
  return next
}

export async function removeRecentLanHost(hostPort: string): Promise<LanCollabStatus | null> {
  const next = await forgetRecentLanHost(hostPort)
  if (next) useLanCollabStore.getState().setStatus(next)
  return next
}

export async function connectWithInviteLink(req: LanCollabJoinRequest): Promise<LanCollabJoinResult> {
  return joinLanCollab(req)
}

export async function runLanFirewallAllow(): Promise<LanFirewallResult> {
  return allowLanFirewall()
}

export function syncLanFocus(focus: LanFocusTarget | null): void {
  publishLanFocus(focus)
}

export { canJoinRemoteCollab, canUseLanCollab, logoutLanCollab }
