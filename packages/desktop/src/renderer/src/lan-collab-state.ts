import { useEffect } from 'react'
import { create } from 'zustand'
import type { LanCollabJoinRequest, LanCollabJoinResult, LanCollabStatus, LanCollabUpdate } from '../../shared/lan-collab'
import {
  canJoinRemoteCollab,
  canUseLanCollab,
  getLanCollabStatus,
  joinLanCollab,
  kickLanCollaborator,
  logoutLanCollab,
  onLanCollabChanged,
  updateLanCollab
} from './desktop-bridge'

type LanCollabStore = {
  status: LanCollabStatus | null
  joinModalOpen: boolean
  setStatus: (status: LanCollabStatus | null) => void
  setJoinModalOpen: (open: boolean) => void
}

export const useLanCollabStore = create<LanCollabStore>((set) => ({
  status: null,
  joinModalOpen: false,
  setStatus: (status) => set({ status }),
  setJoinModalOpen: (joinModalOpen) => set({ joinModalOpen })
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

export function setJoinLanCollabOpen(open: boolean): void {
  useLanCollabStore.getState().setJoinModalOpen(open)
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

export async function connectWithInviteLink(req: LanCollabJoinRequest): Promise<LanCollabJoinResult> {
  return joinLanCollab(req)
}

export { canJoinRemoteCollab, canUseLanCollab, logoutLanCollab }
