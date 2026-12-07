import { useMemo } from 'react'
import { isHelper, squadWorkActive, type AgentKind, type Conversation, type Discussion, type SquadRun, type Task, type TodoGroup } from '@antumi/protocol'
import { selectConversation, selectDiscussion, selectTask, setInspectorOpen, setTaskInspectorTab, showView, useCore } from '../core-store'
import { agoText } from '../labels'
import { doingText, memberProgress, workHeadline } from '../squad-progress'
import { AgentIcon } from './icons'
import { ProjectIcon } from './ProjectIcon'
import { projectName } from './ProjectPicker'

type MilestoneItem = {
  id: string
  state: 'completed' | 'running' | 'queued' | 'failed' | 'todo'
  who: string | null
  agent: AgentKind | null
  text: string
  updatedAt: number
  onOpen: () => void
}

type ActiveWorker = {
  key: string
  agent: AgentKind
  name: string
  detail: string | null
  state: 'running' | 'awaiting' | 'starting'
  onOpen: () => void
}

type ProjectSummary = {
  path: string
  name: string
  updatedAt: number
  status: 'running' | 'awaiting' | 'paused' | 'done' | 'idle'
  doneUnits: number
  activeUnits: number
  failedUnits: number
  totalUnits: number
  workDone: number
  workTotal: number
  todoDone: number
  todoTotal: number
  taskCount: number
  discussionCount: number
  workers: ActiveWorker[]
  milestones: MilestoneItem[]
  primaryAction: { label: string; onOpen: () => void } | null
  changesAction: (() => void) | null
}

function shortName(name: string): string {
  const parts = name.split('·').map((part) => part.trim()).filter(Boolean)
  return parts[0] ?? name
}

function normalizePathKey(p: string): string {
  return p.replace(/[\\/]+$/, '').toLowerCase()
}

function latestRunOfTask(taskId: string, runs: readonly SquadRun[]): SquadRun | null {
  return runs.filter((run) => run.taskId === taskId).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
}

export function ProjectProgressBoard({
  allTodos,
  now
}: {
  allTodos: Readonly<Record<string, readonly TodoGroup[]>>
  now: number
}) {
  const tasks = useCore((s) => s.tasks)
  const conversations = useCore((s) => s.conversations)
  const discussions = useCore((s) => s.discussions)
  const squadRuns = useCore((s) => s.squadRuns)

  const projects = useMemo<ProjectSummary[]>(() => {
    const taskList = Object.values(tasks).filter((task) => task.status !== 'abandoned')
    const discussionList = Object.values(discussions).filter((d) => d.archivedAt == null)
    const convList = Object.values(conversations).filter(
      (c) => c.archivedAt == null && !isHelper(c) && !c.squadRunId && !c.discussionId && !c.parentConversationId && !c.routineId
    )
    const runList = Object.values(squadRuns)

    const buckets = new Map<string, {
      path: string
      tasks: Task[]
      discussions: Discussion[]
      conversations: Conversation[]
    }>()

    const ensureBucket = (rawPath: string) => {
      const key = normalizePathKey(rawPath)
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = { path: rawPath, tasks: [], discussions: [], conversations: [] }
        buckets.set(key, bucket)
      }
      return bucket
    }

    for (const task of taskList) {
      const p = task.repos.find((repo) => !repo.reference)?.path ?? task.repos[0]?.path
      if (p) ensureBucket(p).tasks.push(task)
    }
    for (const discussion of discussionList) {
      const p = discussion.projectPaths[0]
      if (p) ensureBucket(p).discussions.push(discussion)
    }
    for (const conv of convList) {
      if (conv.taskId) continue
      const p = !conv.managedWorkspace ? conv.workspacePath : null
      if (p) ensureBucket(p).conversations.push(conv)
    }

    const result: ProjectSummary[] = []
    for (const bucket of buckets.values()) {
      const sortedTasks = [...bucket.tasks].sort((a, b) => b.updatedAt - a.updatedAt)
      const sortedDiscussions = [...bucket.discussions].sort((a, b) => b.updatedAt - a.updatedAt)
      const sortedConvs = [...bucket.conversations].sort((a, b) => b.updatedAt - a.updatedAt)

      let workDone = 0
      let workActive = 0
      let workFailed = 0
      let workTotal = 0
      let todoDone = 0
      let todoTotal = 0
      let hasPausedRun = false
      let hasAwaiting = false
      const workers: ActiveWorker[] = []
      const milestones: MilestoneItem[] = []

      // 聚合团队任务工单与实时成员状态
      for (const task of sortedTasks) {
        const run = task.squadId ? latestRunOfTask(task.id, runList) : null
        if (run) {
          if (run.state === 'paused' && task.status === 'running') hasPausedRun = true
          const retired = new Set(run.works.map((w) => w.retryOf).filter(Boolean))
          const works = run.works.filter((w) => !retired.has(w.id))
          for (const work of works) {
            workTotal += 1
            if (work.state === 'completed') workDone += 1
            else if (squadWorkActive(work)) workActive += 1
            else if (work.state === 'failed') workFailed += 1
            if (work.state === 'awaiting') hasAwaiting = true

            const member = run.squad.members.find((m) => m.id === work.memberId)
            const state: MilestoneItem['state'] =
              work.state === 'completed' ? 'completed'
                : squadWorkActive(work) ? 'running'
                  : work.state === 'failed' ? 'failed'
                    : 'queued'
            milestones.push({
              id: `work:${work.id}`,
              state,
              who: member ? shortName(member.name) : null,
              agent: member?.agent ?? null,
              text: workHeadline(work.instruction) || task.title,
              updatedAt: work.updatedAt,
              onOpen: () => {
                selectTask(task.id)
                showView('chat')
                if (work.conversationId) useCore.setState({ taskMemberConversationId: work.conversationId })
              }
            })
          }

          if (run.state === 'running' || run.state === 'paused') {
            for (const mp of memberProgress(run, conversations)) {
              if (mp.state === 'running' || mp.state === 'starting' || mp.state === 'awaiting') {
                if (mp.state === 'awaiting') hasAwaiting = true
                workers.push({
                  key: `squad:${run.id}:${mp.member.id}`,
                  agent: mp.member.agent,
                  name: shortName(mp.member.name),
                  detail: mp.detail,
                  state: mp.state,
                  onOpen: () => {
                    selectTask(task.id)
                    showView('chat')
                    useCore.setState({ taskMemberConversationId: mp.leader ? null : mp.conversationId })
                  }
                })
              }
            }
          }
        } else if (task.conversationId) {
          const conv = conversations[task.conversationId]
          const turn = conv?.chat?.turn
          if (conv?.sessionId && (turn === 'running' || turn === 'awaiting')) {
            if (turn === 'awaiting') hasAwaiting = true
            workers.push({
              key: `task:${task.id}`,
              agent: conv.agent,
              name: task.title.slice(0, 12),
              detail: doingText(conv.chat?.doing),
              state: turn === 'awaiting' ? 'awaiting' : 'running',
              onOpen: () => { selectTask(task.id); showView('chat') }
            })
          }
        }

        // 任务关联待办
        const taskTodoGroups = task.conversationId ? allTodos[task.conversationId] : undefined
        if (task.conversationId && taskTodoGroups) {
          for (const group of taskTodoGroups) {
            for (const item of group.items) {
              todoTotal += 1
              if (item.done) todoDone += 1
              else {
                milestones.push({
                  id: `todo:${task.conversationId}:${item.id}`,
                  state: 'todo',
                  who: group.title || '待办',
                  agent: null,
                  text: item.text,
                  updatedAt: group.updatedAt,
                  onOpen: () => {
                    selectTask(task.id)
                    showView('chat')
                    setInspectorOpen(true)
                    setTaskInspectorTab('todos')
                  }
                })
              }
            }
          }
        }
      }

      // 聚合协作群活跃成员
      for (const discussion of sortedDiscussions) {
        for (const member of discussion.members) {
          if (member.status === 'working' || member.status === 'awaiting') {
            if (member.status === 'awaiting') hasAwaiting = true
            workers.push({
              key: `disc:${discussion.id}:${member.id}`,
              agent: member.agent,
              name: shortName(member.name),
              detail: member.activity ?? discussion.topic,
              state: member.status === 'awaiting' ? 'awaiting' : 'running',
              onOpen: () => selectDiscussion(discussion.id)
            })
          }
        }
      }

      // 聚合独立会话的待办与活跃状态
      for (const conv of sortedConvs) {
        if (conv.sessionId && (conv.chat?.turn === 'running' || conv.chat?.turn === 'awaiting')) {
          if (conv.chat.turn === 'awaiting') hasAwaiting = true
          workers.push({
            key: `conv:${conv.id}`,
            agent: conv.agent,
            name: shortName(conv.title),
            detail: doingText(conv.chat?.doing),
            state: conv.chat.turn === 'awaiting' ? 'awaiting' : 'running',
            onOpen: () => selectConversation(conv.id)
          })
        }
        const convTodoGroups = allTodos[conv.id]
        if (convTodoGroups) {
          for (const group of convTodoGroups) {
            for (const item of group.items) {
              todoTotal += 1
              if (item.done) todoDone += 1
              else {
                milestones.push({
                  id: `todo:${conv.id}:${item.id}`,
                  state: 'todo',
                  who: group.title || '待办',
                  agent: conv.agent,
                  text: item.text,
                  updatedAt: group.updatedAt,
                  onOpen: () => selectConversation(conv.id)
                })
              }
            }
          }
        }
      }

      const updatedAt = Math.max(
        ...sortedTasks.map((t) => t.updatedAt),
        ...sortedDiscussions.map((d) => d.updatedAt),
        ...sortedConvs.map((c) => c.updatedAt),
        0
      )

      // 若项目没有工单也没有待办，按任务完成度估算
      const fallbackTotal = workTotal === 0 && todoTotal === 0 ? sortedTasks.length : 0
      const fallbackDone = fallbackTotal > 0 ? sortedTasks.filter((t) => t.status === 'done' || t.status === 'review').length : 0
      const doneUnits = workDone + todoDone + fallbackDone
      const totalUnits = workTotal + todoTotal + fallbackTotal
      const activeUnits = workActive + (workers.length > 0 && workActive === 0 ? 1 : 0)

      const status: ProjectSummary['status'] =
        hasAwaiting ? 'awaiting'
          : workers.length > 0 || workActive > 0 ? 'running'
            : hasPausedRun ? 'paused'
              : totalUnits > 0 && doneUnits === totalUnits ? 'done'
                : 'idle'

      // 优先排正在进行/失败/排队，其次未完成待办，最后最近完成的
      const rank = (s: MilestoneItem['state']) => (s === 'running' ? 0 : s === 'failed' ? 1 : s === 'queued' ? 2 : s === 'todo' ? 3 : 4)
      milestones.sort((a, b) => rank(a.state) - rank(b.state) || b.updatedAt - a.updatedAt)

      // 主入口：优先正在跑的任务，其次最新协作群，再其次最新任务或会话
      const liveTask = sortedTasks.find((t) => t.status === 'running' || t.status === 'review') ?? sortedTasks[0]
      const latestDiscussion = sortedDiscussions[0]
      const latestConv = sortedConvs[0]

      let primaryAction: ProjectSummary['primaryAction'] = null
      if (liveTask && (!latestDiscussion || liveTask.status === 'running' || liveTask.updatedAt >= latestDiscussion.updatedAt)) {
        primaryAction = {
          label: liveTask.squadId ? '进入团队会话' : '进入任务',
          onOpen: () => { selectTask(liveTask.id); showView('chat') }
        }
      } else if (latestDiscussion) {
        primaryAction = {
          label: '进入协作群',
          onOpen: () => selectDiscussion(latestDiscussion.id)
        }
      } else if (latestConv) {
        primaryAction = {
          label: '打开会话',
          onOpen: () => selectConversation(latestConv.id)
        }
      }

      const worktreeTask = sortedTasks.find((t) => t.repos.some((r) => r.worktreePath !== null))
      const changesAction = worktreeTask
        ? () => {
            selectTask(worktreeTask.id)
            showView('chat')
            setInspectorOpen(true)
            setTaskInspectorTab('changes')
          }
        : null

      result.push({
        path: bucket.path,
        name: projectName(bucket.path),
        updatedAt,
        status,
        doneUnits,
        activeUnits,
        failedUnits: workFailed,
        totalUnits,
        workDone,
        workTotal,
        todoDone,
        todoTotal,
        taskCount: sortedTasks.length,
        discussionCount: sortedDiscussions.length,
        workers: workers.slice(0, 4),
        milestones: milestones.slice(0, 3),
        primaryAction,
        changesAction
      })
    }

    // 有活跃或待确认的项目排前面，其余按最近活跃时间倒序
    const statusOrder = (s: ProjectSummary['status']) => (s === 'awaiting' ? 0 : s === 'running' ? 1 : s === 'paused' ? 2 : s === 'idle' ? 3 : 4)
    return result.sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || b.updatedAt - a.updatedAt)
  }, [tasks, conversations, discussions, squadRuns, allTodos])

  if (projects.length === 0) return null

  const statusText: Record<ProjectSummary['status'], string> = {
    running: '推进中',
    awaiting: '待确认',
    paused: '已暂停',
    done: '已完成',
    idle: '空闲'
  }

  return (
    <section className="project-board" aria-label="项目进度">
      <div className="project-board-head">
        <h3>项目进度</h3>
        <span className="project-board-sub">{projects.length} 个项目</span>
      </div>
      <div className="project-board-grid">
        {projects.map((project) => {
          const pct = project.totalUnits > 0 ? Math.round((project.doneUnits / project.totalUnits) * 100) : 0
          const activePct = project.totalUnits > 0 ? Math.min(100 - pct, Math.round((project.activeUnits / project.totalUnits) * 100)) : 0
          const failedPct = project.totalUnits > 0 ? Math.min(100 - pct - activePct, Math.round((project.failedUnits / project.totalUnits) * 100)) : 0
          const breakdown = [
            project.workTotal > 0 ? `工单 ${project.workDone}/${project.workTotal}` : null,
            project.todoTotal > 0 ? `待办 ${project.todoDone}/${project.todoTotal}` : null
          ].filter(Boolean).join(' · ')
          const metaParts = [
            project.taskCount > 0 ? `${project.taskCount} 任务` : null,
            project.discussionCount > 0 ? `${project.discussionCount} 协作群` : null
          ].filter(Boolean).join(' · ')

          return (
            <article key={project.path} className="project-card" data-status={project.status}>
              <header className="project-card-head">
                <div className="project-card-title" title={project.path}>
                  <span className="project-card-icon" aria-hidden="true"><ProjectIcon path={project.path} /></span>
                  <h4>{project.name}</h4>
                </div>
                <div className="project-card-right">
                  <span className="project-card-status" data-status={project.status}>{statusText[project.status]}</span>
                  {project.updatedAt > 0 && <time className="project-card-time">{agoText(project.updatedAt, now)}</time>}
                </div>
              </header>

              <div className="project-card-progress">
                <div className="project-card-bar" aria-hidden="true">
                  {pct > 0 && <span className="project-card-seg is-done" style={{ width: `${pct}%` }} />}
                  {activePct > 0 && <span className="project-card-seg is-active" style={{ width: `${activePct}%` }} />}
                  {failedPct > 0 && <span className="project-card-seg is-failed" style={{ width: `${failedPct}%` }} />}
                </div>
                <div className="project-card-metrics">
                  <span className="project-card-pct">{project.totalUnits > 0 ? `${pct}%` : '—'}</span>
                  <span className="project-card-breakdown">{breakdown || (project.totalUnits > 0 ? `进度 ${project.doneUnits}/${project.totalUnits}` : '暂无拆解工单')}</span>
                </div>
              </div>

              {project.workers.length > 0 && (
                <div className="project-card-workers">
                  {project.workers.map((worker) => (
                    <button
                      key={worker.key}
                      type="button"
                      className="project-worker-pill"
                      data-state={worker.state}
                      title={worker.detail ? `${worker.name}：${worker.detail}` : worker.name}
                      onClick={worker.onOpen}
                    >
                      <span className="project-worker-dot" aria-hidden="true" />
                      <AgentIcon agent={worker.agent} />
                      <span className="project-worker-name">{worker.name}</span>
                      {worker.detail && <span className="project-worker-detail">{worker.detail}</span>}
                    </button>
                  ))}
                </div>
              )}

              {project.milestones.length > 0 && (
                <ul className="project-card-milestones">
                  {project.milestones.map((item) => (
                    <li key={item.id}>
                      <button type="button" className="project-milestone-btn" onClick={item.onOpen} title={item.text}>
                        <span className="project-milestone-dot" data-state={item.state} aria-hidden="true" />
                        {item.who && <span className="project-milestone-who">{item.who}</span>}
                        <span className="project-milestone-text">{item.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <footer className="project-card-foot">
                <span className="project-card-counts">{metaParts || '工作区项目'}</span>
                <div className="project-card-actions">
                  {project.changesAction && (
                    <button type="button" className="project-card-link" onClick={project.changesAction}>查看改动</button>
                  )}
                  {project.primaryAction && (
                    <button type="button" className="project-card-link is-primary" onClick={project.primaryAction.onOpen}>{project.primaryAction.label}</button>
                  )}
                </div>
              </footer>
            </article>
          )
        })}
      </div>
    </section>
  )
}
