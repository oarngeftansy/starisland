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
    case 'completed': return '已完成'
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
    // 被成功重试替代掉的旧失败/取消单不计入主进度分母，让进度条更真实干净
    const retiredIds = new Set(run.works.map((work) => work.retryOf).filter(Boolean))
    return run.works.filter((work) => !retiredIds.has(work.id))
  }, [run.works])

  const activeWorks = useMemo(() => effectiveWorks.filter(squadWorkActive), [effectiveWorks])
  const completedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'completed').length, [effectiveWorks])
  const failedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'failed').length, [effectiveWorks])
  const queuedCount = useMemo(() => effectiveWorks.filter((work) => work.state === 'queued').length, [effectiveWorks])
  const totalCount = effectiveWorks.length

  useEffect(() => {
    if (activeWorks.length === 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeWorks.length])

  const donePct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0
  const activePct = totalCount > 0 ? Math.round((activeWorks.length / totalCount) * 100) : 0
  const failedPct = totalCount > 0 ? Math.round((failedCount / totalCount) * 100) : 0

  const liveSummary = useMemo(() => {
    if (run.state === 'paused') return '团队当前已暂停，点击右侧恢复继续推进'
    if (activeWorks.length > 0) {
      const firstWork = activeWorks[0]
      if (activeWorks.length === 1 && firstWork) {
        const member = run.squad.members.find((each) => each.id === firstWork.memberId)
        const conv = firstWork.conversationId ? conversations[firstWork.conversationId] : undefined
        const doing = doingText(conv?.chat?.doing)
        const headline = workHeadline(firstWork.instruction)
        const name = member ? shortMemberName(member.name) : '成员'
        return `${name} · ${doing || headline}`
      }
      const names = activeWorks
        .map((work) => run.squad.members.find((each) => each.id === work.memberId)?.name)
        .filter((name): name is string => Boolean(name))
        .map(shortMemberName)
      return `${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 人` : ''} 正在并行推进`
    }
    if (queuedCount > 0) return `${queuedCount} 项工单排队待拉起`
    if (failedCount > 0) return `${failedCount} 项工单失败，等待队长处理`
    if (totalCount === 0) {
      const busyLeader = members.find((each) => each.leader && each.state === 'running')
      return busyLeader?.detail ? `队长：${busyLeader.detail}` : '队长正在统筹拆解任务'
    }
    if (run.state === 'review') return '全部工单已完成，已提交验收'
    return '当前波次已完工，等待队长汇总或派发下一步'
  }, [run, activeWorks, queuedCount, failedCount, totalCount, conversations, members])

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
          <span className="squad-progress-track" aria-hidden="true">
            {donePct > 0 && <span className="squad-progress-seg is-done" style={{ width: `${donePct}%` }} />}
            {activePct > 0 && <span className="squad-progress-seg is-active" style={{ width: `${activePct}%` }} />}
            {failedPct > 0 && <span className="squad-progress-seg is-failed" style={{ width: `${failedPct}%` }} />}
          </span>
          <span className="squad-progress-count">
            {totalCount > 0 ? `${completedCount}/${totalCount}` : '筹备中'}
          </span>
          {activeWorks.length > 1 && (
            <span className="squad-progress-parallel">{activeWorks.length} 并行</span>
          )}
          <span className="squad-progress-summary" title={liveSummary}>{liveSummary}</span>
          <span className="squad-progress-caret" aria-hidden="true">{expanded ? '收起' : '进度'}</span>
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
            <p className="squad-progress-empty">尚未派发成员工单，队长完成规划后会在此实时展示每条工单进度。</p>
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
