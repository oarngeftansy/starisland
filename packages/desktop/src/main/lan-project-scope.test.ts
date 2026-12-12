import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LanProjectScopeFilter } from './lan-project-scope'

const SESSIONS_DIR = join('C:', 'Users', 'tester', '.antumi', 'sessions')
const PROJ_A = join('E:', 'workspace', 'alpha')
const PROJ_A_SIBLING = join('E:', 'workspace', 'alpha2')
const PROJ_B = join('E:', 'workspace', 'secret-beta')
const WT_A = join('C:', 'Users', 'tester', '.antumi', 'worktrees', 'wt-alpha', 'alpha')

describe('LanProjectScopeFilter', () => {
  it('hides everything by default when selected mode has zero allowed projects', () => {
    const scope = new LanProjectScopeFilter(SESSIONS_DIR)
    scope.configure('selected', [])

    expect(scope.isPathAllowed(PROJ_A)).toBe(false)
    expect(scope.filterResponse('projects.recent', [PROJ_A, PROJ_B]).result).toEqual([])
    expect(scope.filterResponse('conversations.list', [
      { id: 'c1', projectPaths: [PROJ_A] },
      { id: 'c2', projectPaths: [] }
    ]).result).toEqual([])
    expect(scope.checkRequest('conversations.create', { projectPaths: [PROJ_A] })).toBeTruthy()
    expect(scope.checkRequest('files.read', { path: join(PROJ_A, 'index.ts') })).toBeTruthy()
  })

  it('allows only whitelisted projects, prevents sibling prefix bypass, and allows associated worktrees & previews', () => {
    const scope = new LanProjectScopeFilter(SESSIONS_DIR)
    scope.configure('selected', [PROJ_A])

    // List filtering + dynamic indexing
    const convs = scope.filterResponse('conversations.list', [
      { id: 'conv-a', sessionId: 'sess-a', projectPaths: [PROJ_A], worktree: { path: WT_A } },
      { id: 'conv-b', sessionId: 'sess-b', projectPaths: [PROJ_B] },
      { id: 'conv-mix', sessionId: 'sess-m', projectPaths: [PROJ_A, PROJ_B] },
      { id: 'conv-private', sessionId: 'sess-p', projectPaths: [] }
    ]).result as Array<{ id: string }>
    expect(convs.map((c) => c.id)).toEqual(['conv-a'])

    const discs = scope.filterResponse('discussions.list', [
      { id: 'disc-a', projectPaths: [PROJ_A], members: [{ id: 'm1', conversationId: 'conv-member-a' }] },
      { id: 'disc-b', projectPaths: [PROJ_B], members: [{ id: 'm2', conversationId: 'conv-member-b' }] }
    ]).result as Array<{ id: string }>
    expect(discs.map((d) => d.id)).toEqual(['disc-a'])

    const tasks = scope.filterResponse('tasks.list', [
      { id: 'task-a', conversationId: 'conv-task-a', repos: [{ path: PROJ_A, worktreePath: join(WT_A, 'sub') }] },
      { id: 'task-b', conversationId: 'conv-task-b', repos: [{ path: PROJ_B, worktreePath: null }] }
    ]).result as Array<{ id: string }>
    expect(tasks.map((t) => t.id)).toEqual(['task-a'])
    expect(scope.checkRequest('tasks.get', { id: 'task-a' })).toBeNull()
    expect(scope.checkRequest('tasks.get', { id: 'task-b' })).toBeTruthy()
    expect(scope.isPathAllowed(join(WT_A, 'sub', 'file.ts'))).toBe(true)

    // Allowed paths: project root, nested file, registered worktree, authorized session preview dir
    expect(scope.isPathAllowed(join(PROJ_A, 'src', 'app.ts'))).toBe(true)
    expect(scope.isPathAllowed(join(WT_A, 'README.md'))).toBe(true)
    expect(scope.isPathAllowed(join(SESSIONS_DIR, 'conv-a', '.previews', 'demo.html'))).toBe(true)
    expect(scope.isPathAllowed(join(SESSIONS_DIR, 'conv-member-a', '.previews', 'chart.html'))).toBe(true)

    // Forbidden paths: sibling prefix trap, other project, unauthorized session preview
    expect(scope.isPathAllowed(join(PROJ_A_SIBLING, 'leak.ts'))).toBe(false)
    expect(scope.isPathAllowed(join(PROJ_B, 'secret.env'))).toBe(false)
    expect(scope.isPathAllowed(join(SESSIONS_DIR, 'conv-b', '.previews', 'secret.html'))).toBe(false)

    // Request authorization checks
    expect(scope.checkRequest('conversations.send', { id: 'conv-a', text: 'hi' })).toBeNull()
    expect(scope.checkRequest('conversations.send', { id: 'conv-b', text: 'hi' })).toBeTruthy()
    expect(scope.checkRequest('discussions.post', { id: 'disc-a', text: 'go' })).toBeNull()
    expect(scope.checkRequest('discussions.post', { id: 'disc-b', text: 'go' })).toBeTruthy()
    expect(scope.checkRequest('files.read', { path: join(PROJ_A, 'a.txt') })).toBeNull()
    expect(scope.checkRequest('files.read', { path: join(PROJ_B, 'b.txt') })).toBeTruthy()
    expect(scope.checkRequest('sessionImports.list', {})).toBeTruthy()
    expect(scope.checkRequest('accounts.setKey', {})).toBeTruthy()

    // Push event filtering
    expect(scope.shouldForwardEvent('conversations.chatDelta', { conversationId: 'conv-a' })).toBe(true)
    expect(scope.shouldForwardEvent('conversations.chatDelta', { conversationId: 'conv-b' })).toBe(false)
    expect(scope.shouldForwardEvent('discussions.posts', { discussionId: 'disc-a' })).toBe(true)
    expect(scope.shouldForwardEvent('discussions.posts', { discussionId: 'disc-b' })).toBe(false)
    expect(scope.shouldForwardEvent('git.changed', { repoPath: PROJ_A })).toBe(true)
    expect(scope.shouldForwardEvent('git.changed', { repoPath: PROJ_B })).toBe(false)

    // Host focus privacy filtering
    expect(scope.filterHostFocus({ kind: 'conversation', id: 'conv-a', title: 'Alpha' })).toEqual({ kind: 'conversation', id: 'conv-a', title: 'Alpha' })
    expect(scope.filterHostFocus({ kind: 'conversation', id: 'conv-b', title: 'Secret Beta' })).toBeNull()
  })

  it('passes everything through when scope is explicitly switched to all', () => {
    const scope = new LanProjectScopeFilter(SESSIONS_DIR)
    scope.configure('all', [])

    expect(scope.isPathAllowed(PROJ_B)).toBe(true)
    expect(scope.checkRequest('conversations.send', { id: 'any-id' })).toBeNull()
    expect(scope.shouldForwardEvent('conversations.chatDelta', { conversationId: 'any-id' })).toBe(true)
    expect(scope.filterHostFocus({ kind: 'conversation', id: 'conv-b', title: 'Secret' })).toEqual({ kind: 'conversation', id: 'conv-b', title: 'Secret' })
  })
})
