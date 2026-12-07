import { useEffect } from 'react'
import type { LanFocusTarget } from '../../../shared/lan-collab'
import { selectConversation, selectDiscussion, selectTask, showView, useCore } from '../core-store'
import {
  canJoinRemoteCollab,
  logoutLanCollab,
  syncLanFocus,
  useLanCollabFeed,
  useLanCollabStore
} from '../lan-collab-state'

function computeCurrentFocus(): LanFocusTarget | null {
  const s = useCore.getState()
  if (s.settingsOpen || s.overviewOpen || s.inboxOpen || s.worktreesOpen || s.routinesOpen) return null
  if (s.section === 'discussions' && s.selectedDiscussionId) {
    const disc = s.discussions[s.selectedDiscussionId]
    if (disc) return { kind: 'discussion', id: disc.id, title: (disc.topic || '协作群').slice(0, 80) }
  }
  if (s.section === 'conversations' && s.selectedConversationId) {
    const conv = s.conversations[s.selectedConversationId]
    if (conv) return { kind: 'conversation', id: conv.id, title: (conv.title || '会话').slice(0, 80) }
  }
  if (s.selectedId) {
    const task = s.tasks[s.selectedId]
    if (task) return { kind: 'task', id: task.id, title: (task.title || '任务').slice(0, 80) }
  }
  return null
}

function isSameFocus(a: LanFocusTarget | null, b: LanFocusTarget | null): boolean {
  if (!a || !b) return false
  return a.kind === b.kind && a.id === b.id
}

function jumpToFocus(target: LanFocusTarget): void {
  const s = useCore.getState()
  if (target.kind === 'discussion' && s.discussions[target.id]) {
    selectDiscussion(target.id)
  } else if (target.kind === 'conversation' && s.conversations[target.id]) {
    selectConversation(target.id)
  } else if (target.kind === 'task' && s.tasks[target.id]) {
    selectTask(target.id)
    showView('chat')
  }
}

/**
 * 1. 主机模式：轻量同步当前查看的会话/任务给已连入的队友（供「一键跟看」使用）；
 *    若刚因口令变更/移除被退回本地，展示一条可关闭的轻提示。
 * 2. 协作者模式：在顶部显示极简 28px 协作状态细条，清楚标明主机、重连态，支持「跟看主机」与「一键返回本地」。
 */
export function LanCollabBanner() {
  const status = useLanCollabFeed()
  const dismissedReason = useLanCollabStore((s) => s.dismissedDisconnectReason)
  const dismissReason = useLanCollabStore((s) => s.dismissDisconnectReason)
  const section = useCore((s) => s.section)
  const selectedId = useCore((s) => s.selectedId)
  const selectedConversationId = useCore((s) => s.selectedConversationId)
  const selectedDiscussionId = useCore((s) => s.selectedDiscussionId)
  const overviewOpen = useCore((s) => s.overviewOpen)
  const settingsOpen = useCore((s) => s.settingsOpen)

  // 主机广播当前视角（仅主机、节流在变化时发送）
  useEffect(() => {
    if (!status || status.selfRole !== 'host' || !status.enabled) return
    syncLanFocus(computeCurrentFocus())
  }, [status?.selfRole, status?.enabled, section, selectedId, selectedConversationId, selectedDiscussionId, overviewOpen, settingsOpen])

  if (!status) return null

  // 被温和退回本地后的一次性轻提示
  if (status.selfRole === 'host') {
    const reason = status.disconnectReason
    if (!reason || reason === dismissedReason) return null
    return (
      <div className="lan-collab-banner" data-tone="warn" role="status">
        <span className="lan-collab-banner-dot" aria-hidden="true" />
        <span className="lan-collab-banner-text">{reason}</span>
        <button type="button" className="lan-collab-banner-btn" onClick={() => dismissReason(reason)}>
          知道了
        </button>
      </div>
    )
  }

  const desktopJoinable = canJoinRemoteCollab()
  const reconnecting = status.connectionState === 'reconnecting'
  const onlineCount = status.collaborators.filter((c) => c.activeConnections > 0).length
  const hostTitle = status.hostName || status.remoteHost || '协作主机'
  const hostFocus = status.hostFocus
  const currentFocus = computeCurrentFocus()
  const canFollowHost = Boolean(hostFocus && !isSameFocus(hostFocus, currentFocus))

  return (
    <div className="lan-collab-banner" data-tone={reconnecting ? 'warn' : 'live'} role="status">
      <span className="lan-collab-banner-dot" aria-hidden="true" />
      <span className="lan-collab-banner-text">
        {reconnecting ? (
          <>与主机 <strong>{hostTitle}</strong> 连接中断，正在自动重连…</>
        ) : (
          <>
            正在协作：<strong>{hostTitle}</strong>
            {status.remoteHost && <span className="lan-collab-banner-muted mono"> ({status.remoteHost.split(':')[0]})</span>}
            <span className="lan-collab-banner-muted">
              {' · '}身份 {status.selfName}
              {status.access === 'readonly' ? ' · 仅查看' : ''}
              {onlineCount > 1 ? ` · ${onlineCount} 人在线` : ''}
            </span>
          </>
        )}
      </span>
      <div className="lan-collab-banner-actions">
        {!reconnecting && canFollowHost && hostFocus && (
          <button
            type="button"
            className="lan-collab-banner-btn"
            title={`跳转到主机正在查看的：${hostFocus.title}`}
            onClick={() => jumpToFocus(hostFocus)}
          >
            跟看：{hostFocus.title.slice(0, 18)}{hostFocus.title.length > 18 ? '…' : ''}
          </button>
        )}
        <button
          type="button"
          className="lan-collab-banner-btn is-primary"
          onClick={() => void logoutLanCollab()}
        >
          {desktopJoinable ? '返回本地' : '退出协作'}
        </button>
      </div>
    </div>
  )
}
