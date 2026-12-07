import { useEffect, useMemo, useState } from 'react'
import { squadWorkActive, type SquadRun, type SquadWork } from '@antumi/protocol'
import { perform, useCore } from '../core-store'
import { agoText } from '../labels'
import { clockText, doingText, memberProgress, workHeadline } from '../squad-progress'
import { AgentIcon } from './icons'

function shortMemberName(name: string): string {
  const parts = name.split('·').map((part) => part.trim()).filter(Boolean)
  return parts[0] ?? name
}

function workStatusLabel(work: SquadWork): string {
  switch (work.state) {
    case 'completed': return '已交付'
    case 'running': return '进行中'
    case 'starting': return '启动中'
    case 'awaiting': return '待确认'
    case 'queued': return '排队中'
    case 'failed': return '失败'
    case 'cancelled': return '已取消'
  }
}

export function SquadProgressStrip({
  run,
  activeConversationId,
  onOpenMember
}: {
  run: SquadRun
  activeConversationId: string | null
  onOpenMember: (conversationId: string | null) => void
}) {
  const conversations = useCore((state) => state.conversations)
  const [expanded, setExpanded] = useState(false)
  const [resuming, setResuming] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const members = useMemo(() => memberProgress(run, conversations), [run, conversations])
  const effectiveWorks = useMemo(() => {
    const retiredIds = new Set(run.works.map((work) => work.retryOf).filter(Boolean))
    return run.works.filter((work) => !retiredIds.has(work.id))
  }, [run.works])

  const activeWorks = useMemo(() => effectiveWorks.filter(squadWorkActive), [effectiveWorks])
  const completedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'completed').length, [effectiveWorks])
  const failedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'failed').length, [effectiveWorks])
  const queuedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'queued').length, [effectiveWorks])

  useEffect(() => {
    if (activeWorks.length === 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeWorks.length])

  const stripTone: 'running' | 'awaiting' | 'failed' | 'done' | 'idle' = useMemo(() => {
    if (run.state === 'paused' || activeWorks.some((w) => w.state === 'awaiting')) return 'awaiting'
    if (activeWorks.length > 0) return 'running'
    if (failedCount > 0) return 'failed'
    if (run.state === 'review' || completedCount > 0) return 'done'
    return 'idle'
  }, [run.state, activeWorks, failedCount, completedCount])

  const primaryLabel = useMemo(() => {
    if (run.state === 'paused') return '已暂停'
    if (activeWorks.length === 1) {
      const work = activeWorks[0]
      const member = work ? run.squad.members.find((each) => each.id === work.memberId) : undefined
      return `${member ? shortMemberName(member.name) : '成员'} 进行中`
    }
    if (activeWorks.length > 1) return `${activeWorks.length} 人并行中`
    if (queuedCount > 0) return `${queuedCount} 项排队中`
    if (failedCount > 0) return `${failedCount} 项失败`
    if (run.state === 'review') return '待验收'
    const busyLeader = members.find((each) => each.leader && each.state === 'running')
    if (busyLeader) return `${shortMemberName(busyLeader.member.name)} 统筹中`
    return completedCount > 0 ? '等待下一步' : '团队就绪'
  }, [run, activeWorks, queuedCount, failedCount, members, completedCount])

  const liveDetail = useMemo(() => {
    if (run.state === 'paused') return '点击右侧恢复继续推进'
    if (activeWorks.length === 1) {
      const work = activeWorks[0]
      if (!work) return ''
      const conv = work.conversationId ? conversations[work.conversationId] : undefined
      return doingText(conv?.chat?.doing) || workHeadline(work.instruction)
    }
    if (activeWorks.length > 1) {
      const names = activeWorks
        .map((work) => run.squad.members.find((each) => each.id === work.memberId)?.name)
        .filter((name): name is string => Boolean(name))
        .map(shortMemberName)
      return names.join('、')
    }
    const busyLeader = members.find((each) => each.leader && each.state === 'running')
    if (busyLeader?.detail) return busyLeader.detail
    if (completedCount > 0) return `已交付 ${completedCount} 项`
    return '尚未派发成员工单'
  }, [run, activeWorks, conversations, members, completedCount])

  const deliveredNote = activeWorks.length > 0 && completedCount > 0 ? `已交付 ${completedCount} 项` : null

  const handleResume = async () => {
    if (resuming) return
    setResuming(true)
    try {
      await perform((rpc) => rpc.call('squads.control', { id: run.id, action: 'resume' }))
    } finally {
      setResuming(false)
    }
  }

  return (
    <div className="squad-progress-strip" data-expanded={expanded ? '' : undefined} data-state={run.state}>
      <div className="squad-progress-bar">
        <button
          type="button"
          className="squad-progress-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="squad-progress-dot" data-tone={stripTone} aria-hidden="true" />
          <span className="squad-progress-count">{primaryLabel}</span>
          {liveDetail && <span className="squad-progress-summary" title={liveDetail}>{liveDetail}</span>}
          {deliveredNote && <span className="squad-progress-delivered">{deliveredNote}</span>}
          <span className="squad-progress-caret" aria-hidden="true">{expanded ? '收起' : `工单 ${effectiveWorks.length}`}</span>
        </button>
        {run.state === 'paused' && (
          <button
            type="button"
            className="squad-progress-resume"
            disabled={resuming}
            onClick={() => void handleResume()}
          >
            {resuming ? '恢复中…' : '恢复推进'}
          </button>
        )}
      </div>

      {expanded && (
        <div className="squad-progress-body">
          <div className="squad-progress-roster">
            {members.map(({ member, leader, state, conversationId }) => {
              const clickable = Boolean(conversationId)
              const selected = clickable && (leader ? activeConversationId === null : activeConversationId === conversationId)
              return (
                <button
                  key={member.id}
                  type="button"
                  className="squad-progress-member"
                  data-state={state}
                  data-selected={selected ? '' : undefined}
                  disabled={!clickable}
                  title={member.name}
                  onClick={() => {
                    if (leader) onOpenMember(null)
                    else if (conversationId) onOpenMember(conversationId)
                  }}
                >
                  <span className="squad-progress-member-dot" aria-hidden="true" />
                  <AgentIcon agent={member.agent} />
                  <span>{shortMemberName(member.name)}</span>
                </button>
              )
            })}
          </div>

          {effectiveWorks.length === 0 ? (
            <p className="squad-progress-empty">尚未派发成员工单，队长派活后会在此实时展示每条分工。</p>
          ) : (
            <ul className="squad-progress-list">
              {effectiveWorks.map((work) => {
                const member = run.squad.members.find((each) => each.id === work.memberId)
                const conv = work.conversationId ? conversations[work.conversationId] : undefined
                const active = squadWorkActive(work)
                const doing = active ? doingText(conv?.chat?.doing) : null
                const title = workHeadline(work.instruction) || '执行任务'
                const selected = Boolean(work.conversationId && activeConversationId === work.conversationId)
                return (
                  <li key={work.id} className="squad-progress-item" data-state={work.state} data-selected={selected ? '' : undefined}>
                    <button
                      type="button"
                      className="squad-progress-item-btn"
                      disabled={!work.conversationId}
                      title={work.instruction}
                      onClick={() => work.conversationId && onOpenMember(work.conversationId)}
                    >
                      <span className="squad-progress-status" data-state={work.state} aria-hidden="true" />
                      {member && <span className="squad-progress-agent"><AgentIcon agent={member.agent} /></span>}
                      <span className="squad-progress-who">{member ? shortMemberName(member.name) : '成员'}</span>
                      <span className="squad-progress-title">{title}</span>
                      <span className="squad-progress-meta">
                        {doing ? doing : work.state === 'failed' && work.error ? work.error : workStatusLabel(work)}
                      </span>
                      <span className="squad-progress-time">
                        {active ? clockText(now - work.createdAt) : agoText(work.updatedAt, now)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
