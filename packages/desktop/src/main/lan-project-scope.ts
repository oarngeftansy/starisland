import { realpathSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { LanFocusTarget, LanProjectScope } from '../shared/lan-collab'

const IS_WIN = process.platform === 'win32'

export const LAN_PROJECT_FORBIDDEN_MSG = '主机未开放此项目的局域网访问权限，请联系主机在「局域网协作 → 可见项目范围」中勾选该项目。'

export function normalizeProjectKey(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  let normalized = trimmed
  try {
    normalized = resolve(trimmed)
  } catch {
    normalized = trimmed
  }
  normalized = normalized.replaceAll('\\', '/').replace(/\/+$/, '')
  if (IS_WIN && /^[a-zA-Z]:$/.test(normalized)) normalized += '/'
  return IS_WIN ? normalized.toLowerCase() : normalized
}

function tryRealpathKey(raw: string): string | null {
  try {
    return normalizeProjectKey(realpathSync(raw))
  } catch {
    return null
  }
}

export function isWithinRoot(candidateKey: string, rootKey: string): boolean {
  if (!candidateKey || !rootKey) return false
  if (candidateKey === rootKey) return true
  const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`
  return candidateKey.startsWith(prefix)
}

export function projectDisplayName(projectPath: string): string {
  const cleaned = projectPath.replaceAll('\\', '/').replace(/\/+$/, '')
  return basename(cleaned) || cleaned
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

// Methods that would expose host-global private disk state or mutate host secrets when scoped.
const BLOCKED_WHEN_SCOPED_PREFIXES = [
  'sessionImports.',
  'knowledge.',
  'mobile.',
  'wechatRemote.',
  'channels.'
]

const BLOCKED_WHEN_SCOPED_EXACT = new Set<string>([
  'accounts.add',
  'accounts.setKey',
  'accounts.setCredits',
  'accounts.clearCredits',
  'accounts.remove',
  'accounts.login',
  'accounts.beginBrowserSignIn',
  'modelProviders.save',
  'modelProviders.remove',
  'modelProviders.importCcSwitch',
  'modelProviders.previewCcSwitch',
  'system.setChatSettings'
])

// Methods that carry `id` as a conversationId.
const CONVERSATION_ID_METHODS = new Set<string>([
  'conversations.get',
  'conversations.ownsProcess',
  'conversations.helper',
  'conversations.chatCatalog',
  'conversations.searchFiles',
  'conversations.mentionTargets',
  'conversations.chatCatalogProblem',
  'conversations.chatCommands',
  'conversations.translate',
  'conversations.setAdditionalProjects',
  'conversations.addProject',
  'conversations.rename',
  'conversations.setPinned',
  'conversations.setArchived',
  'conversations.continue',
  'conversations.handoff',
  'conversations.fork',
  'conversations.rewindCheck',
  'conversations.rewind',
  'conversations.send',
  'conversations.moveQueued',
  'conversations.cancelQueued',
  'conversations.sendQueued',
  'conversations.setUsageLimitAutoContinue',
  'conversations.retryUsageLimit',
  'conversations.retryTurn',
  'conversations.resolveDelegationDelivery',
  'conversations.setOption',
  'conversations.setModelProvider',
  'conversations.setAccount',
  'conversations.interrupt',
  'conversations.stopInterruptedTurn',
  'conversations.stopBackground',
  'conversations.respond',
  'conversations.watchChat',
  'conversations.unwatchChat',
  'conversations.chatItems',
  'conversations.stop',
  'conversations.compact',
  'conversations.delete',
  'conversations.messages',
  'conversations.stages',
  'conversations.branches',
  'conversations.branchOptions',
  'conversations.switchBranch',
  'conversations.createBranch',
  'conversations.commitPush',
  'conversations.commit',
  'conversations.push',
  'conversations.changes',
  'conversations.diff'
])

const DISCUSSION_ID_METHODS = new Set<string>([
  'discussions.get',
  'discussions.posts',
  'discussions.post',
  'discussions.newTopic',
  'discussions.readText',
  'discussions.control',
  'discussions.rename',
  'discussions.addMember',
  'discussions.removeMember',
  'discussions.interruptMember',
  'discussions.compactMember',
  'discussions.setAutoRelay',
  'discussions.setMemberModel',
  'discussions.setProjects',
  'discussions.setPinned',
  'discussions.setArchived',
  'discussions.delete'
])

const TASK_ID_METHODS = new Set<string>([
  'tasks.get',
  'tasks.update',
  'tasks.startOptions',
  'tasks.move',
  'tasks.redo',
  'tasks.cancel',
  'tasks.reopen',
  'tasks.start',
  'tasks.resumeChat',
  'tasks.submit',
  'tasks.handoff',
  'tasks.savePlan',
  'tasks.delete',
  'tasks.addImages',
  'tasks.updateImage',
  'tasks.removeImage',
  'tasks.branches',
  'tasks.changes',
  'tasks.diff'
])

const PATH_PARAM_KEYS = ['path', 'root', 'projectPath', 'repoPath', 'cwd', 'filePath', 'dir', 'folder'] as const

export class LanProjectScopeFilter {
  private scope: LanProjectScope = 'selected'
  private rawProjects: string[] = []
  private rootKeys = new Set<string>()
  private worktreeKeys = new Set<string>()
  private convIds = new Set<string>()
  private discIds = new Set<string>()
  private taskIds = new Set<string>()
  private sessionIds = new Set<string>()
  private terminalIds = new Set<string>()

  constructor(private readonly sessionsDir?: string) {}

  configure(scope: LanProjectScope, projects: readonly string[]): void {
    this.scope = scope
    const deduped: string[] = []
    const seen = new Set<string>()
    for (const raw of projects) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const key = normalizeProjectKey(trimmed)
      if (!key || seen.has(key)) continue
      seen.add(key)
      deduped.push(trimmed)
    }
    this.rawProjects = deduped
    this.rootKeys.clear()
    for (const p of deduped) {
      const k = normalizeProjectKey(p)
      if (k) this.rootKeys.add(k)
      const rk = tryRealpathKey(p)
      if (rk) this.rootKeys.add(rk)
    }
    this.clearDynamicIndex()
  }

  clearDynamicIndex(): void {
    this.worktreeKeys.clear()
    this.convIds.clear()
    this.discIds.clear()
    this.taskIds.clear()
    this.sessionIds.clear()
    this.terminalIds.clear()
  }

  isScoped(): boolean {
    return this.scope === 'selected'
  }

  mode(): LanProjectScope {
    return this.scope
  }

  allowedProjects(): string[] {
    return [...this.rawProjects]
  }

  allowedProjectNames(): string[] {
    return this.rawProjects.map(projectDisplayName)
  }

  isProjectRootAllowed(projectPath: string): boolean {
    if (!this.isScoped()) return true
    if (this.rootKeys.size === 0) return false
    const key = normalizeProjectKey(projectPath)
    if (key && this.rootKeys.has(key)) return true
    const rk = tryRealpathKey(projectPath)
    if (rk && this.rootKeys.has(rk)) return true
    return false
  }

  isPathAllowed(candidatePath: string): boolean {
    if (!this.isScoped()) return true
    if (this.rootKeys.size === 0) return false
    const keys = [normalizeProjectKey(candidatePath)]
    const rk = tryRealpathKey(candidatePath)
    if (rk && rk !== keys[0]) keys.push(rk)

    for (const key of keys) {
      if (!key) continue
      for (const root of this.rootKeys) {
        if (isWithinRoot(key, root)) return true
      }
      for (const wt of this.worktreeKeys) {
        if (isWithinRoot(key, wt)) return true
      }
      if (this.sessionsDir) {
        const base = normalizeProjectKey(this.sessionsDir)
        if (base && isWithinRoot(key, base)) {
          const rel = key.slice(base.endsWith('/') ? base.length : base.length + 1)
          const [convId] = rel.split('/')
          if (convId && this.convIds.has(convId)) return true
        }
      }
    }
    return false
  }

  // Every associated project must be within allowedProjects (projectless private items are hidden).
  areProjectsAllowed(paths: readonly string[]): boolean {
    if (!this.isScoped()) return true
    if (paths.length === 0 || this.rootKeys.size === 0) return false
    return paths.every((p) => this.isProjectRootAllowed(p) || this.isPathAllowed(p))
  }

  registerWorktree(wtPath: unknown): void {
    if (typeof wtPath !== 'string' || !wtPath.trim()) return
    const key = normalizeProjectKey(wtPath)
    if (key) this.worktreeKeys.add(key)
    const rk = tryRealpathKey(wtPath)
    if (rk) this.worktreeKeys.add(rk)
  }

  ingestConversation(conv: unknown): boolean {
    if (!isRecord(conv)) return false
    const id = typeof conv.id === 'string' ? conv.id : ''
    const projects = stringList(conv.projectPaths)
    const allowed = this.areProjectsAllowed(projects) || (typeof conv.discussionId === 'string' && this.discIds.has(conv.discussionId))
    if (!allowed) {
      if (id) this.convIds.delete(id)
      return false
    }
    if (id) this.convIds.add(id)
    if (typeof conv.sessionId === 'string' && conv.sessionId) this.sessionIds.add(conv.sessionId)
    if (isRecord(conv.worktree)) this.registerWorktree(conv.worktree.path)
    if (Array.isArray(conv.worktrees)) {
      for (const wt of conv.worktrees) {
        if (isRecord(wt)) this.registerWorktree(wt.path)
      }
    }
    return true
  }

  ingestDiscussion(disc: unknown): boolean {
    if (!isRecord(disc)) return false
    const id = typeof disc.id === 'string' ? disc.id : ''
    const projects = stringList(disc.projectPaths)
    const allowed = this.areProjectsAllowed(projects)
    if (!allowed) {
      if (id) this.discIds.delete(id)
      return false
    }
    if (id) this.discIds.add(id)
    const members = [...(Array.isArray(disc.members) ? disc.members : []), ...(Array.isArray(disc.formerMembers) ? disc.formerMembers : [])]
    for (const m of members) {
      if (isRecord(m) && typeof m.conversationId === 'string' && m.conversationId) {
        this.convIds.add(m.conversationId)
      }
    }
    return true
  }

  ingestTask(task: unknown): boolean {
    if (!isRecord(task)) return false
    const id = typeof task.id === 'string' ? task.id : ''
    const repoPaths: string[] = []
    const repoWorktrees: string[] = []
    if (Array.isArray(task.repos)) {
      for (const entry of task.repos) {
        if (typeof entry === 'string' && entry.trim()) {
          repoPaths.push(entry)
        } else if (isRecord(entry)) {
          if (typeof entry.path === 'string' && entry.path.trim()) repoPaths.push(entry.path)
          if (typeof entry.worktreePath === 'string' && entry.worktreePath.trim()) repoWorktrees.push(entry.worktreePath)
        }
      }
    }
    const allowed = this.areProjectsAllowed(repoPaths)
    if (!allowed) {
      if (id) this.taskIds.delete(id)
      return false
    }
    if (id) this.taskIds.add(id)
    if (typeof task.conversationId === 'string' && task.conversationId) this.convIds.add(task.conversationId)
    for (const wt of repoWorktrees) this.registerWorktree(wt)
    if (Array.isArray(task.worktrees)) {
      for (const wt of task.worktrees) {
        if (isRecord(wt)) this.registerWorktree(wt.path)
      }
    }
    if (isRecord(task.worktrees)) {
      for (const wt of Object.values(task.worktrees)) {
        if (typeof wt === 'string') this.registerWorktree(wt)
        else if (isRecord(wt)) this.registerWorktree(wt.path)
      }
    }
    return true
  }

  ingestWorktree(wt: unknown): boolean {
    if (!isRecord(wt)) return false
    const repo = typeof wt.repo === 'string' ? wt.repo : (typeof wt.projectPath === 'string' ? wt.projectPath : '')
    const pathVal = typeof wt.path === 'string' ? wt.path : ''
    const allowed = (repo ? this.isProjectRootAllowed(repo) : false) || (pathVal ? this.isPathAllowed(pathVal) : false)
    if (!allowed) return false
    if (pathVal) this.registerWorktree(pathVal)
    return true
  }

  ingestTerminal(term: unknown): boolean {
    if (!isRecord(term)) return false
    const id = typeof term.id === 'string' ? term.id : ''
    const cwd = typeof term.cwd === 'string' ? term.cwd : ''
    const convId = typeof term.conversationId === 'string' ? term.conversationId : ''
    const allowed = (convId ? this.convIds.has(convId) : false) || (cwd ? this.isPathAllowed(cwd) : false)
    if (!allowed) {
      if (id) this.terminalIds.delete(id)
      return false
    }
    if (id) this.terminalIds.add(id)
    if (typeof term.sessionId === 'string' && term.sessionId) this.sessionIds.add(term.sessionId)
    return true
  }

  filterHostFocus(focus: LanFocusTarget | null): LanFocusTarget | null {
    if (!focus || !this.isScoped()) return focus
    if (focus.kind === 'conversation') return this.convIds.has(focus.id) ? focus : null
    if (focus.kind === 'discussion') return this.discIds.has(focus.id) ? focus : null
    if (focus.kind === 'task') return this.taskIds.has(focus.id) ? focus : null
    return null
  }

  /**
   * Checks whether an incoming collaborator RPC request is allowed under the current project scope.
   * Returns null if allowed, or an error message if forbidden.
   */
  checkRequest(method: string, params: unknown): string | null {
    if (!this.isScoped()) return null

    if (BLOCKED_WHEN_SCOPED_EXACT.has(method) || BLOCKED_WHEN_SCOPED_PREFIXES.some((p) => method.startsWith(p))) {
      return '主机当前处于指定项目隔离模式，不允许远程访问主机全局配置或非项目数据。'
    }

    const p = isRecord(params) ? params : {}

    // 1. Creation & project-mutation methods must explicitly target allowed projects.
    if (method === 'conversations.create') {
      const projects = stringList(p.projectPaths)
      if (!this.areProjectsAllowed(projects)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'conversations.addProject') {
      if (typeof p.id === 'string' && !this.convIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      const proj = typeof p.projectPath === 'string' ? p.projectPath : ''
      if (!proj || !this.isProjectRootAllowed(proj)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'conversations.setAdditionalProjects') {
      if (typeof p.id === 'string' && !this.convIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      const projects = stringList(p.projectPaths)
      if (projects.length > 0 && !this.areProjectsAllowed(projects)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'discussions.create') {
      const projects = stringList(p.projectPaths)
      if (!this.areProjectsAllowed(projects)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'discussions.setProjects') {
      if (typeof p.id === 'string' && !this.discIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      const projects = stringList(p.projectPaths)
      if (!this.areProjectsAllowed(projects)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'tasks.create') {
      const repos = stringList(p.repos)
      if (!this.areProjectsAllowed(repos)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method === 'tasks.update') {
      if (typeof p.id === 'string' && !this.taskIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      if (p.repos !== undefined) {
        const repos = stringList(p.repos)
        if (!this.areProjectsAllowed(repos)) return LAN_PROJECT_FORBIDDEN_MSG
      }
      return null
    }

    // 2. Entity-ID scoped methods.
    if (CONVERSATION_ID_METHODS.has(method)) {
      if (typeof p.id === 'string' && !this.convIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (DISCUSSION_ID_METHODS.has(method)) {
      if (typeof p.id === 'string' && !this.discIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (TASK_ID_METHODS.has(method)) {
      if (typeof p.id === 'string' && !this.taskIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method.startsWith('todos.') && method !== 'todos.open') {
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method.startsWith('previews.') || method === 'visualizations.read') {
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      if (typeof p.path === 'string' && !this.isPathAllowed(p.path)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method.startsWith('agentCalls.') || method.startsWith('squadCalls.')) {
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method.startsWith('sessions.')) {
      if (typeof p.sessionId === 'string' && !this.sessionIds.has(p.sessionId) && !this.terminalIds.has(p.sessionId)) {
        return LAN_PROJECT_FORBIDDEN_MSG
      }
      return null
    }
    if (method.startsWith('pullRequests.') && method !== 'pullRequests.listAll') {
      if (typeof p.taskId === 'string' && !this.taskIds.has(p.taskId)) return LAN_PROJECT_FORBIDDEN_MSG
      if (typeof p.repoPath === 'string' && !this.isPathAllowed(p.repoPath)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }

    // 3. Filesystem, project, git, worktree & terminal path checks.
    if (method.startsWith('files.')) {
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      if (Array.isArray(p.roots)) {
        const roots = stringList(p.roots)
        if (roots.length === 0 || !roots.every((r) => this.isPathAllowed(r))) return LAN_PROJECT_FORBIDDEN_MSG
      }
      for (const key of PATH_PARAM_KEYS) {
        if (typeof p[key] === 'string' && !this.isPathAllowed(p[key] as string)) return LAN_PROJECT_FORBIDDEN_MSG
      }
      // Must have either an allowed conversationId or an allowed root/path.
      if (!p.conversationId && !p.roots && !PATH_PARAM_KEYS.some((k) => typeof p[k] === 'string')) {
        return LAN_PROJECT_FORBIDDEN_MSG
      }
      return null
    }
    if (method.startsWith('projects.') && method !== 'projects.recent' && method !== 'projects.suggestions') {
      if (Array.isArray(p.projectPaths)) {
        const list = stringList(p.projectPaths)
        if (list.length === 0 || !list.every((r) => this.isPathAllowed(r))) return LAN_PROJECT_FORBIDDEN_MSG
      }
      for (const key of PATH_PARAM_KEYS) {
        if (typeof p[key] === 'string' && !this.isPathAllowed(p[key] as string)) return LAN_PROJECT_FORBIDDEN_MSG
      }
      return null
    }
    if (method.startsWith('git.')) {
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      if (isRecord(p.target)) {
        const t = p.target
        if (typeof t.conversationId === 'string' && !this.convIds.has(t.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
        if (typeof t.projectPath === 'string' && !this.isPathAllowed(t.projectPath)) return LAN_PROJECT_FORBIDDEN_MSG
        if (typeof t.path === 'string' && !this.isPathAllowed(t.path)) return LAN_PROJECT_FORBIDDEN_MSG
      }
      for (const key of PATH_PARAM_KEYS) {
        if (typeof p[key] === 'string' && !this.isPathAllowed(p[key] as string)) return LAN_PROJECT_FORBIDDEN_MSG
      }
      return null
    }
    if (method === 'worktrees.clean') {
      if (typeof p.path === 'string' && !this.isPathAllowed(p.path)) return LAN_PROJECT_FORBIDDEN_MSG
      if (typeof p.repo === 'string' && !this.isPathAllowed(p.repo)) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }
    if (method.startsWith('terminals.') && method !== 'terminals.list') {
      if (typeof p.id === 'string' && !this.terminalIds.has(p.id)) return LAN_PROJECT_FORBIDDEN_MSG
      if (typeof p.conversationId === 'string' && !this.convIds.has(p.conversationId)) return LAN_PROJECT_FORBIDDEN_MSG
      if (typeof p.cwd === 'string' && !this.isPathAllowed(p.cwd)) return LAN_PROJECT_FORBIDDEN_MSG
      if (method === 'terminals.open' && !p.cwd && !p.conversationId) return LAN_PROJECT_FORBIDDEN_MSG
      return null
    }

    return null
  }

  /**
   * Filters an RPC response payload returned by Core before sending it to a collaborator.
   * Returns `{ forbidden: true }` if a single-entity read unexpectedly resolved to an unauthorized item.
   */
  filterResponse(method: string, result: unknown): { forbidden?: true; result: unknown } {
    if (!this.isScoped()) return { result }

    if (method === 'projects.recent' || method === 'repos.recent') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((item) => {
            if (typeof item === 'string') return this.isProjectRootAllowed(item)
            if (isRecord(item) && typeof item.path === 'string') return this.isProjectRootAllowed(item.path)
            return false
          })
        }
      }
      return { result }
    }

    if (method === 'projects.suggestions') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((item) => isRecord(item) && typeof item.path === 'string' && this.isProjectRootAllowed(item.path))
        }
      }
      return { result }
    }

    if (method === 'conversations.list') {
      if (Array.isArray(result)) {
        return { result: result.filter((c) => this.ingestConversation(c)) }
      }
      return { result }
    }

    if (method === 'conversations.get' || method === 'conversations.create' || method === 'conversations.fork') {
      if (!this.ingestConversation(result)) return { forbidden: true, result: null }
      return { result }
    }

    if (method === 'conversations.search') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((hit) => isRecord(hit) && typeof hit.conversationId === 'string' && this.convIds.has(hit.conversationId))
        }
      }
      return { result }
    }

    if (method === 'discussions.list') {
      if (Array.isArray(result)) {
        return { result: result.filter((d) => this.ingestDiscussion(d)) }
      }
      return { result }
    }

    if (method === 'discussions.get' || method === 'discussions.create') {
      if (!this.ingestDiscussion(result)) return { forbidden: true, result: null }
      return { result }
    }

    if (method === 'tasks.list') {
      if (Array.isArray(result)) {
        return { result: result.filter((t) => this.ingestTask(t)) }
      }
      return { result }
    }

    if (method === 'tasks.get' || method === 'tasks.create') {
      if (!this.ingestTask(result)) return { forbidden: true, result: null }
      return { result }
    }

    if (method === 'worktrees.list') {
      if (Array.isArray(result)) {
        return { result: result.filter((w) => this.ingestWorktree(w)) }
      }
      return { result }
    }

    if (method === 'terminals.list') {
      if (Array.isArray(result)) {
        return { result: result.filter((t) => this.ingestTerminal(t)) }
      }
      return { result }
    }

    if (method === 'terminals.open') {
      if (isRecord(result)) this.ingestTerminal(result)
      return { result }
    }

    if (method === 'todos.open') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((entry) => isRecord(entry) && typeof entry.conversationId === 'string' && this.convIds.has(entry.conversationId))
        }
      }
      return { result }
    }

    if (method === 'pullRequests.listAll') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((pr) => {
            if (!isRecord(pr)) return false
            if (typeof pr.taskId === 'string' && this.taskIds.has(pr.taskId)) return true
            if (typeof pr.repoPath === 'string' && this.isPathAllowed(pr.repoPath)) return true
            return false
          })
        }
      }
      return { result }
    }

    if (method === 'schedules.list' || method === 'routines.list') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((item) => {
            if (!isRecord(item)) return false
            const projects = stringList(item.projectPaths)
            if (projects.length > 0) return this.areProjectsAllowed(projects)
            if (typeof item.conversationId === 'string') return this.convIds.has(item.conversationId)
            return false
          })
        }
      }
      return { result }
    }

    if (method === 'squads.activeRuns' || method === 'squads.runs') {
      if (Array.isArray(result)) {
        return {
          result: result.filter((run) => {
            if (!isRecord(run)) return false
            if (typeof run.conversationId === 'string' && this.convIds.has(run.conversationId)) return true
            const projects = stringList(run.projectPaths)
            if (projects.length > 0) return this.areProjectsAllowed(projects)
            return false
          })
        }
      }
      return { result }
    }

    return { result }
  }

  /**
   * Filters a Core push notification event. Returns true if the event may be forwarded to collaborators.
   */
  shouldForwardEvent(method: string, params: unknown): boolean {
    if (!this.isScoped()) return true
    const p = isRecord(params) ? params : {}

    switch (method) {
      case 'conversations.changed':
        return this.ingestConversation(p.conversation ?? p)
      case 'conversations.deleted': {
        const id = typeof p.id === 'string' ? p.id : (typeof p.conversationId === 'string' ? p.conversationId : '')
        if (!id) return false
        const had = this.convIds.has(id)
        this.convIds.delete(id)
        return had
      }
      case 'conversations.chatItems':
      case 'conversations.chatDelta':
      case 'conversations.workFailed':
      case 'todos.changed':
      case 'agentCalls.changed':
      case 'squadCalls.changed': {
        const cid = typeof p.conversationId === 'string' ? p.conversationId : (typeof p.id === 'string' ? p.id : '')
        return Boolean(cid && this.convIds.has(cid))
      }
      case 'discussions.changed':
        return this.ingestDiscussion(p.discussion ?? p)
      case 'discussions.deleted': {
        const id = typeof p.id === 'string' ? p.id : (typeof p.discussionId === 'string' ? p.discussionId : '')
        if (!id) return false
        const had = this.discIds.has(id)
        this.discIds.delete(id)
        return had
      }
      case 'discussions.posts': {
        const did = typeof p.discussionId === 'string' ? p.discussionId : (typeof p.id === 'string' ? p.id : '')
        return Boolean(did && this.discIds.has(did))
      }
      case 'tasks.changed':
        return this.ingestTask(p.task ?? p)
      case 'tasks.deleted': {
        const id = typeof p.id === 'string' ? p.id : (typeof p.taskId === 'string' ? p.taskId : '')
        if (!id) return false
        const had = this.taskIds.has(id)
        this.taskIds.delete(id)
        return had
      }
      case 'tasks.reviewReady': {
        const tid = typeof p.taskId === 'string' ? p.taskId : (typeof p.id === 'string' ? p.id : '')
        return Boolean(tid && this.taskIds.has(tid))
      }
      case 'worktrees.changed':
        return this.ingestWorktree(p.worktree ?? p)
      case 'terminals.changed':
        return this.ingestTerminal(p.terminal ?? p)
      case 'sessions.data':
      case 'sessions.exit': {
        const sid = typeof p.sessionId === 'string' ? p.sessionId : ''
        return Boolean(sid && (this.sessionIds.has(sid) || this.terminalIds.has(sid)))
      }
      case 'git.changed': {
        const pathVal = typeof p.repoPath === 'string' ? p.repoPath : (typeof p.path === 'string' ? p.path : (typeof p.projectPath === 'string' ? p.projectPath : ''))
        return pathVal ? this.isPathAllowed(pathVal) : false
      }
      case 'pullRequests.changed': {
        if (typeof p.taskId === 'string' && this.taskIds.has(p.taskId)) return true
        if (typeof p.repoPath === 'string' && this.isPathAllowed(p.repoPath)) return true
        return false
      }
      case 'schedules.changed':
      case 'routines.changed':
      case 'squads.runChanged': {
        const item = isRecord(p.schedule) ? p.schedule : (isRecord(p.routine) ? p.routine : (isRecord(p.run) ? p.run : p))
        const projects = stringList(item.projectPaths)
        if (projects.length > 0) return this.areProjectsAllowed(projects)
        if (typeof item.conversationId === 'string') return this.convIds.has(item.conversationId)
        return false
      }
      case 'sources.inboxChanged':
      case 'sources.listChanged':
      case 'sources.updatesChanged':
      case 'sources.autoInvestigationChanged':
      case 'sources.writebackChanged':
      case 'wechatRemote.changed':
      case 'mobile.changed':
      case 'channels.changed':
        return false
      default:
        return true
    }
  }
}
