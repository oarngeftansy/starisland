import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  buildLanInviteLink,
  parseLanInviteLink,
  type LanCollabAccess,
  type LanDiscoveredPeer,
  type LanProjectScope,
  type LanRecentHost
} from '../../../shared/lan-collab'
import { useOccludesBrowser } from '../browser-occlusion'
import { perform, useCore } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { getLocale } from '../i18n'
import { agoText } from '../labels'
import {
  applyLanCollabUpdate,
  canJoinRemoteCollab,
  connectWithInviteLink,
  logoutLanCollab,
  removeLanCollaborator,
  removeRecentLanHost,
  runLanFirewallAllow,
  useLanCollabFeed,
  useLanCollabStore
} from '../lan-collab-state'
import { CopyButton } from './CopyButton'
import { CloseIcon, GlobeIcon, LockIcon, PersonIcon } from './icons'
import { PairingQrCode } from './PairingQrCode'
import { Segmented, SettingsGroup, SettingsRow, Toggle } from './SettingsControls'

export function JoinLanCollabDialog({ onClose }: { onClose: () => void }) {
  useOccludesBrowser()
  const status = useLanCollabFeed()
  const prefill = useLanCollabStore((s) => s.joinPrefill)
  const zh = getLocale() !== 'en'
  const dialog = useRef<HTMLDialogElement>(null)
  const pinInputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [invite, setInvite] = useState(() => prefill?.invite ?? '')
  const [selectedHostName, setSelectedHostName] = useState(() => prefill?.hostName ?? '')
  const [name, setName] = useState(() => status?.savedNickname || '')
  const [manualPin, setManualPin] = useState(() => prefill?.pin ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    if (!prefill?.invite) {
      void navigator.clipboard?.readText().then((clip) => {
        const trimmed = (clip || '').trim()
        if (!trimmed) return
        if (/^(?:starisland|antumi-collab):\/\//i.test(trimmed) || /[?&](?:invite|pin)=/i.test(trimmed) || /:18800\b/.test(trimmed)) {
          setInvite((cur) => cur || trimmed)
        }
      }).catch(() => {})
    }
    return () => el?.close()
  }, [prefill?.invite])

  useEffect(() => {
    if (!name && status?.savedNickname) {
      setName(status.savedNickname)
    }
  }, [status?.savedNickname, name])

  const peers = status?.discoveredPeers ?? []
  const recents = status?.recentHosts ?? []
  const recentByHost = new Map(recents.map((each) => [each.hostPort, each]))
  const discoveredHostSet = new Set(peers.map((p) => `${p.ip}:${p.port}`))
  const offlineRecents = recents.filter((each) => !discoveredHostSet.has(each.hostPort))

  const parsed = parseLanInviteLink(invite)
  const matchedRecent = parsed ? recentByHost.get(parsed.hostPort) : undefined
  const needsExtraPin = Boolean(parsed && !parsed.pin && !matchedRecent?.pin)

  const connectDirect = async (targetInvite: string, targetPin?: string, targetHostName?: string) => {
    if (busy) return
    const trimmedName = (name.trim() || status?.savedNickname || '协作者').slice(0, 24)
    setBusy(true)
    setError(null)
    const res = await connectWithInviteLink({
      invite: targetInvite,
      name: trimmedName,
      ...(targetPin ? { pin: targetPin } : {}),
      ...(targetHostName ? { hostName: targetHostName } : {})
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    onClose()
  }

  const pickPeer = (peer: LanDiscoveredPeer) => {
    const hostPort = `${peer.ip}:${peer.port}`
    const saved = recentByHost.get(hostPort)
    setInvite(hostPort)
    setSelectedHostName(peer.hostName)
    setError(null)
    if (saved?.pin) {
      void connectDirect(hostPort, saved.pin, peer.hostName)
      return
    }
    setManualPin('')
    window.setTimeout(() => pinInputRef.current?.focus(), 30)
  }

  const pickRecent = (entry: LanRecentHost) => {
    setInvite(entry.hostPort)
    setSelectedHostName(entry.hostName)
    setError(null)
    void connectDirect(entry.hostPort, entry.pin, entry.hostName)
  }

  const submit = async () => {
    if (busy) return
    const trimmedInvite = invite.trim()
    const trimmedName = name.trim()
    if (!trimmedInvite) {
      setError(zh ? '请点选上方在线主机，或粘贴邀请链接' : 'Select a host or paste an invite link')
      return
    }
    if (!trimmedName) {
      setError(zh ? '请填写你的协作昵称' : 'Please enter your display name')
      return
    }
    await connectDirect(
      trimmedInvite,
      manualPin.trim() || matchedRecent?.pin || undefined,
      selectedHostName || matchedRecent?.hostName || undefined
    )
  }

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <form
        className="modal-body"
        style={{ width: 'min(480px, 92vw)' }}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <header className="modal-header">
          <h2 id={titleId}>{zh ? '加入局域网协作' : 'Join LAN Collaboration'}</h2>
          <button
            type="button"
            className="icon-button modal-close"
            aria-label={zh ? '关闭' : 'Close'}
            disabled={busy}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>

        <div className="lan-join-sections">
          <div className="lan-join-section">
            <div className="lan-join-section-title">
              <span>{zh ? '局域网在线主机' : 'Nearby Hosts'}</span>
              <span className="muted">{peers.length > 0 ? `${peers.length} 个在线` : '自动扫描中…'}</span>
            </div>
            {peers.length > 0 ? (
              <div className="lan-peer-list">
                {peers.map((peer) => {
                  const hostPort = `${peer.ip}:${peer.port}`
                  const remembered = Boolean(recentByHost.get(hostPort)?.pin)
                  return (
                    <button
                      key={peer.hostId}
                      type="button"
                      className="lan-peer-card"
                      disabled={busy}
                      onClick={() => pickPeer(peer)}
                    >
                      <span className="lan-peer-dot" aria-hidden="true" />
                      <span className="lan-peer-main">
                        <strong>{peer.hostName}</strong>
                        <span className="muted mono">{hostPort}</span>
                      </span>
                      <span className="lan-peer-action">
                        {remembered ? '一键直连' : '输入口令'}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="lan-peer-empty">
                {zh ? '暂未扫描到同局域网在线主机，可在下方粘贴邀请链接或直接输入 IP。' : 'No nearby hosts found yet.'}
              </p>
            )}
          </div>

          {offlineRecents.length > 0 && (
            <div className="lan-join-section">
              <div className="lan-join-section-title">
                <span>{zh ? '最近连接' : 'Recent'}</span>
              </div>
              <div className="lan-peer-list">
                {offlineRecents.map((entry) => (
                  <div key={entry.hostPort} className="lan-peer-row">
                    <button
                      type="button"
                      className="lan-peer-card"
                      disabled={busy}
                      onClick={() => pickRecent(entry)}
                    >
                      <span className="lan-peer-main">
                        <strong>{entry.hostName}</strong>
                        <span className="muted mono">{entry.hostPort}</span>
                      </span>
                      <span className="lan-peer-action">重连</span>
                    </button>
                    <button
                      type="button"
                      className="lan-peer-forget"
                      aria-label="移除记录"
                      title="移除该历史记录"
                      disabled={busy}
                      onClick={() => void removeRecentLanHost(entry.hostPort)}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="lan-join-divider" />

          <label className="lan-join-field">
            <span className="lan-join-label">
              <span>{zh ? '邀请链接或主机地址' : 'Invite Link or Host IP'}</span>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  void navigator.clipboard?.readText().then((t) => {
                    if (t?.trim()) setInvite(t.trim())
                  }).catch(() => {})
                }}
              >
                {zh ? '读取剪贴板' : 'Paste'}
              </button>
            </span>
            <input
              className="input mono"
              style={{ width: '100%' }}
              placeholder="starisland://join?host=192.168.x.x:18800&pin=... 或直接填 IP"
              value={invite}
              disabled={busy}
              onChange={(e) => {
                setInvite(e.target.value)
                setSelectedHostName('')
                setError(null)
              }}
            />
          </label>

          {needsExtraPin && (
            <label className="lan-join-field">
              <span className="lan-join-label">{zh ? '协作口令（PIN）' : 'Access PIN'}</span>
              <input
                ref={pinInputRef}
                className="input mono"
                style={{ width: '100%' }}
                placeholder={zh ? '输入主机 6 位口令（连上后将自动记住，下次免输）' : 'Enter 6-digit PIN'}
                value={manualPin}
                disabled={busy}
                onChange={(e) => {
                  setManualPin(e.target.value)
                  setError(null)
                }}
              />
            </label>
          )}

          <label className="lan-join-field">
            <span className="lan-join-label">{zh ? '我的协作昵称' : 'Your Display Name'}</span>
            <input
              className="input"
              style={{ width: '100%' }}
              maxLength={24}
              placeholder={zh ? '例如：策划-阿明 / 程序-小李' : 'e.g. Alex'}
              value={name}
              disabled={busy}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
            />
          </label>

          {error && (
            <div className="mobile-field-error" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="button ghost" disabled={busy} onClick={onClose}>
              {zh ? '取消' : 'Cancel'}
            </button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? (zh ? '正在连接…' : 'Connecting…') : (zh ? '加入协作' : 'Connect')}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

export function LanCollabSettings() {
  const status = useLanCollabFeed()
  const zh = getLocale() !== 'en'
  const desktopJoinable = canJoinRemoteCollab()
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [pinDraft, setPinDraft] = useState<string | null>(null)
  const [roomNameDraft, setRoomNameDraft] = useState<string | null>(null)
  const [showQr, setShowQr] = useState(false)
  const [inlineInvite, setInlineInvite] = useState('')
  const [inlineName, setInlineName] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinErr, setJoinErr] = useState<string | null>(null)
  const [fwBusy, setFwBusy] = useState(false)
  const [fwNote, setFwNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [recentProjects, setRecentProjects] = useState<string[]>([])
  const conversations = useCore((s) => s.conversations)
  const discussions = useCore((s) => s.discussions)
  const tasks = useCore((s) => s.tasks)

  useEffect(() => {
    if (status?.selfRole !== 'host') return
    let cancelled = false
    void perform((rpc) => rpc.call('projects.recent', {}))
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setRecentProjects(list)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [status?.selfRole])

  const knownProjects = useMemo(() => {
    const byKey = new Map<string, string>()
    const add = (raw: string | undefined | null) => {
      const p = raw?.trim()
      if (!p) return
      const key = p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
      if (!byKey.has(key)) byKey.set(key, p)
    }
    for (const p of status?.allowedProjects ?? []) add(p)
    for (const p of recentProjects) add(p)
    for (const d of Object.values(discussions)) {
      for (const p of d.projectPaths) add(p)
    }
    for (const c of Object.values(conversations)) {
      for (const p of c.projectPaths) add(p)
    }
    for (const t of Object.values(tasks)) {
      for (const r of t.repos) add(typeof r === 'string' ? r : r.path)
    }
    return [...byKey.values()].sort((a, b) => {
      const an = a.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) ?? a
      const bn = b.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) ?? b
      return an.localeCompare(bn)
    })
  }, [status?.allowedProjects, recentProjects, discussions, conversations, tasks])

  useEffect(() => {
    if (!inlineName && status?.savedNickname) {
      setInlineName(status.savedNickname)
    }
  }, [status?.savedNickname, inlineName])

  if (!status) {
    return (
      <SettingsGroup>
        <p className="muted" style={{ padding: '12px 16px', margin: 0 }}>
          {zh ? '正在读取局域网协作状态…' : 'Loading LAN collaboration status…'}
        </p>
      </SettingsGroup>
    )
  }

  const handleInlineJoin = async () => {
    if (joinBusy) return
    if (!inlineInvite.trim() || !(inlineName.trim() || status.savedNickname)) {
      setJoinErr(zh ? '请粘贴邀请链接并填写昵称' : 'Paste invite link and enter your name')
      return
    }
    setJoinBusy(true)
    setJoinErr(null)
    const res = await connectWithInviteLink({
      invite: inlineInvite.trim(),
      name: (inlineName.trim() || status.savedNickname || '协作者').slice(0, 24)
    })
    setJoinBusy(false)
    if (!res.ok) setJoinErr(res.error)
  }

  const handleFirewall = async () => {
    if (fwBusy) return
    setFwBusy(true)
    setFwNote(null)
    const res = await runLanFirewallAllow()
    setFwBusy(false)
    setFwNote(res.ok ? { ok: true, text: res.message } : { ok: false, text: res.error })
  }

  if (status.selfRole === 'collaborator') {
    return (
      <>
        <SettingsGroup title={zh ? '已连入队友的 Starisland 工作台' : 'Connected to Remote Workspace'} icon={<GlobeIcon />}>
          <SettingsRow
            label={zh ? '当前连接主机' : 'Host address'}
            description={status.connectionState === 'reconnecting'
              ? '与主机连接暂时中断，正在自动重连…'
              : (zh ? '所有项目、任务、对话与协作群正与主机实时同步' : 'Synced with host workspace in real time.')}
            control={() => <strong className="mono">{status.hostName ? `${status.hostName} (${status.remoteHost || window.location.host})` : (status.remoteHost || window.location.host)}</strong>}
          />
          <SettingsRow
            label={zh ? '我的协作者身份' : 'Signed in as'}
            description={
              status.access === 'collaborate'
                ? (zh ? '完全协同权限：可发消息、派发任务、操作群聊与终端' : 'Full collaboration enabled')
                : (zh ? '仅查看权限：主机已限制远程修改操作' : 'Read-only mode set by host')
            }
            control={() => <strong>{status.selfName || (zh ? '协作者' : 'Collaborator')}</strong>}
          />
          <SettingsRow
            label={zh ? '可见项目范围' : 'Shared projects'}
            description={
              status.projectScope === 'all'
                ? (zh ? '主机已开放全部项目' : 'Host shared all projects')
                : status.allowedProjectNames.length > 0
                  ? (zh ? '主机仅对你开放以下项目，其余项目已服务端隔离' : 'Only the projects below are shared by host')
                  : (zh ? '主机暂未勾选任何可见项目，请联系主机在「局域网协作 → 可见项目范围」中勾选' : 'No projects selected by host yet')
            }
            control={() => (
              <strong>
                {status.projectScope === 'all'
                  ? (zh ? '全部项目' : 'All projects')
                  : status.allowedProjectNames.length > 0
                    ? status.allowedProjectNames.join('、')
                    : (zh ? '暂无开放项目' : 'None')}
              </strong>
            )}
          />
          <SettingsRow
            label={desktopJoinable ? (zh ? '返回我的本地工作台' : 'Return to local workspace') : (zh ? '断开协作会话' : 'Sign out')}
            description={
              desktopJoinable
                ? (zh ? '断开与队友主机的连接，立即切回你本机自己的 Starisland 环境' : 'Disconnect from host and switch back to your local Starisland core')
                : (zh ? '退出当前昵称会话并返回口令登录页' : 'Disconnect this browser session')
            }
            control={() => (
              <button type="button" className="button primary" onClick={() => void logoutLanCollab()}>
                {desktopJoinable ? (zh ? '断开并返回本地' : 'Back to Local') : (zh ? '退出协作' : 'Disconnect')}
              </button>
            )}
          />
        </SettingsGroup>

        <SettingsGroup title={zh ? `当前房间在线成员（${status.collaborators.length}）` : `Online Collaborators (${status.collaborators.length})`} icon={<PersonIcon />}>
          {status.collaborators.length === 0 ? (
            <SettingsRow label={zh ? '暂无其他协作者' : 'No other collaborators'} control={() => <span className="muted">—</span>} />
          ) : (
            status.collaborators.map((c) => (
              <SettingsRow
                key={c.id}
                label={c.name}
                description={`${c.ip} · ${agoText(c.connectedAt)}`}
                control={() => (
                  <span className="muted">
                    {c.activeConnections > 0 ? (zh ? '在线' : 'Active') : (zh ? '空闲' : 'Idle')}
                  </span>
                )}
              />
            ))
          )}
        </SettingsGroup>
      </>
    )
  }

  const effectivePort = portDraft ?? String(status.port)
  const portNum = Number(effectivePort)
  const portValid = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535
  const effectivePin = pinDraft ?? status.pin
  const pinValid = effectivePin.trim().length >= 4 && effectivePin.trim().length <= 32
  const effectiveRoomName = roomNameDraft ?? status.hostName
  const availableIps = status.urls.map((u) => {
    try { return new URL(u).hostname } catch { return u }
  })
  const primaryUrl = status.urls[0] ?? `http://127.0.0.1:${status.port}`
  const primaryInvite = status.inviteLinks[0] ?? buildLanInviteLink(primaryUrl, status.pin)
  const webInviteUrl = `${primaryUrl}/?invite=${encodeURIComponent(status.pin)}`
  const recentByHost = new Map(status.recentHosts.map((each) => [each.hostPort, each]))

  const accessOptions: readonly { value: LanCollabAccess; label: string }[] = [
    { value: 'collaborate', label: zh ? '完全协同' : 'Collaborate' },
    { value: 'readonly', label: zh ? '仅查看' : 'Read-only' }
  ]
  const scopeOptions: readonly { value: LanProjectScope; label: string }[] = [
    { value: 'selected', label: zh ? '仅指定项目' : 'Selected only' },
    { value: 'all', label: zh ? '全部项目' : 'All projects' }
  ]
  const normalizePathKey = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  const allowedKeys = new Set(status.allowedProjects.map(normalizePathKey))
  const toggleProject = (projectPath: string) => {
    const key = normalizePathKey(projectPath)
    const next = allowedKeys.has(key)
      ? status.allowedProjects.filter((p) => normalizePathKey(p) !== key)
      : [...status.allowedProjects, projectPath]
    void applyLanCollabUpdate({ projectScope: 'selected', allowedProjects: next })
  }
  const addCustomProjectFolder = async () => {
    const picked = await pickFolder(undefined, zh ? '选择要开放给局域网队友的项目文件夹' : 'Select project folder to share')
    if (!picked) return
    const key = normalizePathKey(picked)
    if (!allowedKeys.has(key)) {
      await applyLanCollabUpdate({ projectScope: 'selected', allowedProjects: [...status.allowedProjects, picked] })
    }
  }

  return (
    <>
      {desktopJoinable && (
        <SettingsGroup title={zh ? '加入队友工作台' : 'Join Teammate Workspace'} icon={<PersonIcon />}>
          <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {status.discoveredPeers.length > 0 && (
              <div className="lan-peer-list">
                {status.discoveredPeers.map((peer) => {
                  const hostPort = `${peer.ip}:${peer.port}`
                  const saved = recentByHost.get(hostPort)
                  return (
                    <button
                      key={peer.hostId}
                      type="button"
                      className="lan-peer-card"
                      disabled={joinBusy}
                      onClick={() => {
                        if (saved?.pin) {
                          setJoinBusy(true)
                          setJoinErr(null)
                          void connectWithInviteLink({
                            invite: hostPort,
                            pin: saved.pin,
                            hostName: peer.hostName,
                            name: (inlineName.trim() || status.savedNickname || '协作者').slice(0, 24)
                          }).then((res) => {
                            setJoinBusy(false)
                            if (!res.ok) setJoinErr(res.error)
                          })
                        } else {
                          setInlineInvite(hostPort)
                        }
                      }}
                    >
                      <span className="lan-peer-dot" aria-hidden="true" />
                      <span className="lan-peer-main">
                        <strong>{peer.hostName}</strong>
                        <span className="muted mono">{hostPort}</span>
                      </span>
                      <span className="lan-peer-action">{saved?.pin ? '一键直连' : '填入地址'}</span>
                    </button>
                  )
                })}
              </div>
            )}
            <form
              style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}
              onSubmit={(e) => {
                e.preventDefault()
                void handleInlineJoin()
              }}
            >
              <input
                className="input mono"
                style={{ flex: '2 1 240px' }}
                placeholder="starisland://join?host=192.168.x.x:18800&pin=..."
                value={inlineInvite}
                disabled={joinBusy}
                onChange={(e) => {
                  setInlineInvite(e.target.value)
                  setJoinErr(null)
                }}
              />
              <input
                className="input"
                style={{ flex: '1 1 120px', maxWidth: 160 }}
                maxLength={24}
                placeholder={zh ? '我的昵称' : 'Your name'}
                value={inlineName}
                disabled={joinBusy}
                onChange={(e) => setInlineName(e.target.value)}
              />
              <button type="submit" className="button primary" disabled={joinBusy}>
                {joinBusy ? (zh ? '连接中…' : 'Joining…') : (zh ? '连接' : 'Join')}
              </button>
            </form>
            {joinErr && <div className="mobile-field-error" style={{ fontSize: 12.5 }}>{joinErr}</div>}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup title={zh ? '共享我的工作台' : 'Host My Workspace'} icon={<GlobeIcon />}>
        <SettingsRow
          label={zh ? '开启局域网多人协作' : 'Enable LAN collaboration'}
          description={
            zh
              ? '开启后会自动在同局域网广播房间名（不含口令），队友点开即可一键发现，或通过邀请链接直连。'
              : 'Broadcast room name on LAN (without PIN) so teammates can discover and join.'
          }
          control={(labelId) => (
            <Toggle
              labelId={labelId}
              checked={status.enabled}
              onChange={(enabled) => void applyLanCollabUpdate({ enabled })}
            />
          )}
        />

        {status.enabled && (
          <>
            <SettingsRow
              label={zh ? '房间名称' : 'Room name'}
              description={zh ? '局域网自动发现列表里向队友展示的名称' : 'Shown to nearby teammates in LAN discovery'}
              control={() => (
                <form
                  className="mobile-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!effectiveRoomName.trim()) return
                    void applyLanCollabUpdate({ roomName: effectiveRoomName.trim() }).then(() => setRoomNameDraft(null))
                  }}
                >
                  <input
                    className="input"
                    style={{ width: 160 }}
                    maxLength={32}
                    value={effectiveRoomName}
                    onChange={(e) => setRoomNameDraft(e.target.value)}
                    aria-label={zh ? '房间名称' : 'Room name'}
                  />
                  {roomNameDraft !== null && effectiveRoomName.trim() && effectiveRoomName.trim() !== status.hostName && (
                    <button type="submit" className="button primary">
                      {zh ? '保存' : 'Save'}
                    </button>
                  )}
                </form>
              )}
            />

            {availableIps.length > 1 && (
              <SettingsRow
                label={zh ? '优先分享网卡 IP' : 'Preferred LAN IP'}
                description={zh ? '多网卡环境可手动指定公司局域网段，邀请链接与二维码自动切换' : 'Pick which network interface IP to share'}
                control={() => (
                  <select
                    className="input mono"
                    value={status.preferredIp && availableIps.includes(status.preferredIp) ? status.preferredIp : availableIps[0]}
                    onChange={(e) => void applyLanCollabUpdate({ preferredIp: e.target.value })}
                  >
                    {availableIps.map((ip) => (
                      <option key={ip} value={ip}>{ip}</option>
                    ))}
                  </select>
                )}
              />
            )}

            <SettingsRow
              label={zh ? '客户端邀请链接' : 'Desktop Invite Link'}
              description={
                status.state === 'failed' ? (
                  <span className="mobile-field-error">{status.error ?? (zh ? '启动失败' : 'Failed to start')}</span>
                ) : (
                  <span className="mono">{primaryInvite}</span>
                )
              }
              control={() => (
                <CopyButton text={primaryInvite} label={zh ? '复制邀请链接' : 'Copy Invite Link'} />
              )}
            />

            <SettingsRow
              label={zh ? '浏览器 / 手机免安装链接' : 'Browser Fallback URL'}
              description={<span className="mono">{primaryUrl}</span>}
              control={() => (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CopyButton text={webInviteUrl} label={zh ? '复制网页链接' : 'Copy Web URL'} />
                  <button type="button" className="button" onClick={() => setShowQr((v) => !v)}>
                    {showQr ? (zh ? '收起二维码' : 'Hide QR') : (zh ? '扫码加入' : 'QR Code')}
                  </button>
                </span>
              )}
            />

            {showQr && status.state === 'running' && (
              <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 16 }}>
                <PairingQrCode text={webInviteUrl} label={primaryUrl} />
                <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                  <div><strong>{primaryUrl}</strong></div>
                  <div>{zh ? '扫码即可在手机/平板浏览器打开并自动填入当前口令。' : 'Scan on another device on the same LAN.'}</div>
                </div>
              </div>
            )}

            <SettingsRow
              label={zh ? '监听端口与防火墙' : 'Port & Firewall'}
              description={
                fwNote
                  ? <span className={fwNote.ok ? 'muted' : 'mobile-field-error'}>{fwNote.text}</span>
                  : (zh ? '默认 18800；若队友连不上超时，点右侧按钮一键放行本机 Windows 防火墙' : 'Default 18800')
              }
              control={() => (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <form
                    className="mobile-inline-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (!portValid) return
                      void applyLanCollabUpdate({ port: portNum }).then(() => setPortDraft(null))
                    }}
                  >
                    <input
                      className="input mobile-port mono"
                      inputMode="numeric"
                      value={effectivePort}
                      onChange={(e) => setPortDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      aria-label={zh ? '端口' : 'Port'}
                    />
                    {portDraft !== null && portNum !== status.port && (
                      <button type="submit" className="button primary" disabled={!portValid}>
                        {zh ? '应用' : 'Save'}
                      </button>
                    )}
                  </form>
                  <button type="button" className="button" disabled={fwBusy} onClick={() => void handleFirewall()}>
                    {fwBusy ? '放行中…' : '一键放行防火墙'}
                  </button>
                </div>
              )}
            />
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title={zh ? '可见项目范围（服务端隔离）' : 'Visible Projects (Server-side Isolation)'} icon={<LockIcon />}>
        <SettingsRow
          label={zh ? '队友可见的项目范围' : 'Project visibility'}
          description={
            status.projectScope === 'selected'
              ? (zh
                ? `已启用强隔离：队友仅能看到下方勾选的项目（当前 ${status.allowedProjects.length} 个），未勾选项目及其会话、群聊、文件预览在服务端彻底拦截。`
                : `Isolated: teammates can only access ${status.allowedProjects.length} selected project(s).`)
              : (zh
                ? '当前开放本机全部项目给局域网队友，建议切回「仅指定项目」保护私密项目。'
                : 'All local projects are visible to LAN collaborators.')
          }
          control={(labelId) => (
            <Segmented
              labelId={labelId}
              value={status.projectScope}
              options={scopeOptions}
              onChange={(projectScope) => void applyLanCollabUpdate({ projectScope })}
            />
          )}
        />

        {status.projectScope === 'selected' && (
          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {status.allowedProjects.length === 0 && (
              <div
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.5,
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  background: 'var(--bg-subtle, rgba(127, 127, 127, 0.08))'
                }}
              >
                {zh
                  ? '🔒 当前未勾选任何项目，队友连入后将看不到你的任何项目或会话。请在下方勾选至少 1 个项目，勾选后在线队友会立即自动刷新。'
                  : 'No projects selected yet. Teammates cannot see any project until you select at least one below.'}
              </div>
            )}

            {knownProjects.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {knownProjects.map((projectPath) => {
                  const checked = allowedKeys.has(normalizePathKey(projectPath))
                  const name = projectPath.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) ?? projectPath
                  return (
                    <label
                      key={projectPath}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        cursor: 'pointer',
                        background: checked ? 'var(--bg-selected, rgba(16, 185, 129, 0.09))' : 'transparent'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProject(projectPath)}
                        style={{ width: 15, height: 15, flexShrink: 0, cursor: 'pointer' }}
                      />
                      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                        <strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</strong>
                        <span className="muted mono" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={projectPath}>
                          {projectPath}
                        </span>
                      </span>
                      <span className="muted" style={{ fontSize: 12, flexShrink: 0 }}>
                        {checked ? (zh ? '已开放' : 'Shared') : (zh ? '已隐藏' : 'Hidden')}
                      </span>
                    </label>
                  )
                })}
              </div>
            ) : (
              <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                {zh ? '暂未发现近期项目记录，可点击下方按钮手动添加项目文件夹。' : 'No recent projects found. Add a folder below.'}
              </p>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {canPickFolder() && (
                <button type="button" className="button" onClick={() => void addCustomProjectFolder()}>
                  {zh ? '+ 添加本地文件夹' : '+ Add folder'}
                </button>
              )}
              {knownProjects.length > 0 && status.allowedProjects.length < knownProjects.length && (
                <button
                  type="button"
                  className="button ghost"
                  onClick={() => void applyLanCollabUpdate({ projectScope: 'selected', allowedProjects: knownProjects })}
                >
                  {zh ? '全选列表' : 'Select all'}
                </button>
              )}
              {status.allowedProjects.length > 0 && (
                <button
                  type="button"
                  className="button ghost"
                  onClick={() => void applyLanCollabUpdate({ projectScope: 'selected', allowedProjects: [] })}
                >
                  {zh ? '全部取消' : 'Clear all'}
                </button>
              )}
            </div>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title={zh ? '安全口令与协作权限' : 'Security & Permissions'} icon={<LockIcon />}>
        <SettingsRow
          label={zh ? '协作口令（PIN）' : 'Access PIN'}
          description={zh ? '重启主机不再踢出已登录队友；仅当点击「随机换码」时旧连接立即失效' : 'Persisted across restarts; resetting invalidates old sessions.'}
          control={() => (
            <form
              className="mobile-inline-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (!pinValid) return
                void applyLanCollabUpdate({ pin: effectivePin.trim() }).then(() => setPinDraft(null))
              }}
            >
              <input
                className="input mobile-port mono"
                style={{ width: 120 }}
                value={effectivePin}
                onChange={(e) => setPinDraft(e.target.value)}
                aria-label="PIN"
              />
              <CopyButton text={status.pin} label={zh ? '复制口令' : 'Copy PIN'} />
              {pinDraft !== null && effectivePin.trim() !== status.pin ? (
                <button type="submit" className="button primary" disabled={!pinValid}>
                  {zh ? '保存口令' : 'Save'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    setPinDraft(null)
                    void applyLanCollabUpdate({ regeneratePin: true })
                  }}
                >
                  {zh ? '随机换码' : 'Reset PIN'}
                </button>
              )}
            </form>
          )}
        />

        <SettingsRow
          label={zh ? '协作者默认权限' : 'Collaborator permissions'}
          description={
            zh
              ? '「完全协同」允许队友发消息、建任务与操作群聊；「仅查看」只允许实时浏览。'
              : 'Choose whether LAN collaborators can operate sessions or only view.'
          }
          control={(labelId) => (
            <Segmented
              labelId={labelId}
              value={status.access}
              options={accessOptions}
              onChange={(access) => void applyLanCollabUpdate({ access })}
            />
          )}
        />

        <SettingsRow
          label={zh ? '队友发言自动附带昵称署名' : 'Tag collaborator messages'}
          description={zh ? '远程队友在会话或群聊发言时，自动加上 [昵称] 前缀以便区分' : 'Prepend [Name] when a LAN collaborator sends a message.'}
          control={(labelId) => (
            <Toggle
              labelId={labelId}
              checked={status.tagSenderName}
              onChange={(tagSenderName) => void applyLanCollabUpdate({ tagSenderName })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={zh ? `在线队友（${status.collaborators.length}）` : `Connected Collaborators (${status.collaborators.length})`} icon={<PersonIcon />}>
        {status.collaborators.length === 0 ? (
          <SettingsRow
            label={zh ? '当前暂无队友接入' : 'No collaborators connected yet'}
            description={zh ? '队友在同一局域网打开 Starisland 即可直接看到你的房间，或复制上方邀请链接发给对方' : 'Teammates on the same LAN can discover your room automatically.'}
            control={() => <span className="muted">—</span>}
          />
        ) : (
          status.collaborators.map((c) => (
            <SettingsRow
              key={c.id}
              label={c.name}
              description={`${c.ip} · ${c.activeConnections > 0 ? (zh ? `活跃连接 ${c.activeConnections}` : `${c.activeConnections} active`) : (zh ? '等待重连' : 'idle')} · ${agoText(c.connectedAt)}`}
              control={() => (
                <button
                  type="button"
                  className="button"
                  onClick={() => void removeLanCollaborator(c.id)}
                >
                  {zh ? '移除' : 'Remove'}
                </button>
              )}
            />
          ))
        )}
      </SettingsGroup>
    </>
  )
}
