import { useEffect, useId, useRef, useState } from 'react'
import {
  buildLanInviteLink,
  parseLanInviteLink,
  type LanCollabAccess
} from '../../../shared/lan-collab'
import { useOccludesBrowser } from '../browser-occlusion'
import { getLocale } from '../i18n'
import { agoText } from '../labels'
import {
  applyLanCollabUpdate,
  canJoinRemoteCollab,
  connectWithInviteLink,
  logoutLanCollab,
  removeLanCollaborator,
  useLanCollabFeed
} from '../lan-collab-state'
import { CopyButton } from './CopyButton'
import { CloseIcon, GlobeIcon, LockIcon, PersonIcon } from './icons'
import { PairingQrCode } from './PairingQrCode'
import { Segmented, SettingsGroup, SettingsRow, Toggle } from './SettingsControls'

export function JoinLanCollabDialog({ onClose }: { onClose: () => void }) {
  useOccludesBrowser()
  const status = useLanCollabFeed()
  const zh = getLocale() !== 'en'
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [invite, setInvite] = useState('')
  const [name, setName] = useState(() => status?.savedNickname || '')
  const [manualPin, setManualPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    // Auto-fill invite link from clipboard if it looks like a Starisland invite link
    void navigator.clipboard?.readText().then((clip) => {
      const trimmed = (clip || '').trim()
      if (!trimmed) return
      if (/^(?:starisland|antumi-collab):\/\//i.test(trimmed) || /[?&](?:invite|pin)=/i.test(trimmed) || /:18800\b/.test(trimmed)) {
        setInvite((cur) => cur || trimmed)
      }
    }).catch(() => {})
    return () => el?.close()
  }, [])

  useEffect(() => {
    if (!name && status?.savedNickname) {
      setName(status.savedNickname)
    }
  }, [status?.savedNickname, name])

  const parsed = parseLanInviteLink(invite)
  const needsExtraPin = Boolean(parsed && !parsed.pin)

  const submit = async () => {
    if (busy) return
    const trimmedInvite = invite.trim()
    const trimmedName = name.trim()
    if (!trimmedInvite) {
      setError(zh ? '请粘贴队友发来的协作邀请链接' : 'Please paste the invite link')
      return
    }
    if (!trimmedName) {
      setError(zh ? '请填写你的协作昵称' : 'Please enter your display name')
      return
    }
    setBusy(true)
    setError(null)
    const res = await connectWithInviteLink({
      invite: trimmedInvite,
      name: trimmedName,
      ...(needsExtraPin && manualPin.trim() ? { pin: manualPin.trim() } : {})
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    onClose()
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
        style={{ width: 'min(460px, 92vw)' }}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <header className="modal-header">
          <h2 id={titleId}>{zh ? '粘贴邀请链接加入协作' : 'Join Collaboration via Invite Link'}</h2>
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

        <p className="muted" style={{ margin: '0 0 14px', fontSize: 13, lineHeight: 1.55 }}>
          {zh
            ? '粘贴队友从 Starisland 复制给你的邀请链接，确认昵称后即可在当前桌面端直接进入共享工作台（随时可一键切回你的本地工作台）。'
            : 'Paste the Starisland invite link from your teammate to connect directly inside this desktop app.'}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, fontWeight: 500 }}>
              <span>{zh ? '协作邀请链接' : 'Invite Link'}</span>
              <button
                type="button"
                className="button ghost"
                style={{ padding: '2px 8px', fontSize: 12 }}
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
              placeholder="starisland://join?host=192.168.x.x:18800&pin=..."
              value={invite}
              disabled={busy}
              autoFocus
              onChange={(e) => {
                setInvite(e.target.value)
                setError(null)
              }}
            />
          </label>

          {needsExtraPin && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500 }}>
                {zh ? '补充协作口令（PIN）' : 'Access PIN'}
              </span>
              <input
                className="input mono"
                style={{ width: '100%' }}
                placeholder={zh ? '该地址未附带口令，请输入主机 6 位口令' : 'Enter host PIN'}
                value={manualPin}
                disabled={busy}
                onChange={(e) => setManualPin(e.target.value)}
              />
            </label>
          )}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500 }}>
              {zh ? '我的协作昵称（队友可见 & 发言署名）' : 'Your Display Name'}
            </span>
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
            <div className="mobile-field-error" style={{ fontSize: 12.5 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="button ghost" disabled={busy} onClick={onClose}>
              {zh ? '取消' : 'Cancel'}
            </button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? (zh ? '正在连接主机…' : 'Connecting…') : (zh ? '加入协作工作台' : 'Connect & Join')}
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
  const [showQr, setShowQr] = useState(false)
  const [inlineInvite, setInlineInvite] = useState('')
  const [inlineName, setInlineName] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinErr, setJoinErr] = useState<string | null>(null)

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

  if (status.selfRole === 'collaborator') {
    return (
      <>
        <SettingsGroup title={zh ? '已连入队友的 Starisland 工作台' : 'Connected to Remote Workspace'} icon={<GlobeIcon />}>
          <SettingsRow
            label={zh ? '当前连接主机' : 'Host address'}
            description={zh ? '所有项目、任务、五部智能体对话与群聊正与主机实时同步' : 'Synced with host Starisland workspace in real time.'}
            control={() => <strong className="mono">{status.remoteHost || window.location.host}</strong>}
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
  const primaryUrl = status.urls[0] ?? `http://127.0.0.1:${status.port}`
  const primaryInvite = status.inviteLinks[0] ?? buildLanInviteLink(primaryUrl, status.pin)
  const webInviteUrl = `${primaryUrl}/?invite=${encodeURIComponent(status.pin)}`

  const accessOptions: readonly { value: LanCollabAccess; label: string }[] = [
    { value: 'collaborate', label: zh ? '完全协同' : 'Collaborate' },
    { value: 'readonly', label: zh ? '仅查看' : 'Read-only' }
  ]

  return (
    <>
      {desktopJoinable && (
        <SettingsGroup title={zh ? '加入队友工作台（协作链接入口）' : 'Join Teammate Workspace'} icon={<PersonIcon />}>
          <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              {zh
                ? '收到队友发来的 Starisland 邀请链接？粘贴在下方即可直接将当前客户端连入队友的工作台一起协作：'
                : 'Paste a Starisland invite link from a teammate to connect your desktop app directly:'}
            </div>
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
                {joinBusy ? (zh ? '连接中…' : 'Joining…') : (zh ? '粘贴连接' : 'Join')}
              </button>
            </form>
            {joinErr && <div className="mobile-field-error" style={{ fontSize: 12.5 }}>{joinErr}</div>}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup title={zh ? '邀请队友加入我的工作台' : 'Invite Teammates to My Workspace'} icon={<GlobeIcon />}>
        <SettingsRow
          label={zh ? '开启局域网多人协作' : 'Enable LAN collaboration'}
          description={
            zh
              ? '开启后自动生成专属邀请链接，队友在他的 Starisland 客户端协作入口粘贴链接即可直接加入（本机 Core 仍安全隔离在 127.0.0.1）。'
              : 'Generate an invite link so teammates on your LAN can join directly from their Starisland app.'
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
              label={zh ? '客户端专属邀请链接（推荐）' : 'Desktop Invite Link'}
              description={
                status.state === 'failed' ? (
                  <span className="mobile-field-error">{status.error ?? (zh ? '启动失败' : 'Failed to start')}</span>
                ) : (
                  <span className="mono">{primaryInvite}</span>
                )
              }
              control={() => (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CopyButton text={primaryInvite} label={zh ? '复制邀请链接' : 'Copy Invite Link'} />
                </span>
              )}
            />

            <SettingsRow
              label={zh ? '浏览器 / 手机免安装链接' : 'Browser Fallback URL'}
              description={<span className="mono">{status.urls.length > 0 ? status.urls.join('  ·  ') : primaryUrl}</span>}
              control={() => (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CopyButton text={webInviteUrl} label={zh ? '复制网页直连链接' : 'Copy Web URL'} />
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
                  <div>{zh ? '扫码可直接在平板/手机打开并自动填入当前口令，输入昵称即可进入。' : 'Scan on another device on the same LAN.'}</div>
                </div>
              </div>
            )}

            <SettingsRow
              label={zh ? '监听端口' : 'Port'}
              description={zh ? '默认 18800（1024–65535），修改后自动更新邀请链接' : 'Listening port on 0.0.0.0'}
              control={() => (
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
              )}
            />
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title={zh ? '安全口令与协作权限' : 'Security & Permissions'} icon={<LockIcon />}>
        <SettingsRow
          label={zh ? '协作口令（PIN）' : 'Access PIN'}
          description={zh ? '已自动编码进邀请链接；点击「随机换码」可使旧邀请链接立即失效并断开现有连接' : 'Embedded in invite link; resetting invalidates previous links immediately.'}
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
              ? '「完全协同」允许队友发消息、建任务与操作群聊；「仅查看」只允许实时浏览会话、任务与代码改动。'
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
          description={zh ? '远程队友在会话或群聊发言时，自动加上 [昵称] 前缀以便区分是谁下的指令' : 'Prepend [Name] when a LAN collaborator sends a chat or discussion message.'}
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
            description={zh ? '复制上方「客户端专属邀请链接」发给队友，对方粘贴进 Starisland 即可显示在此处' : 'Share your invite link above to start collaborating.'}
            control={() => <span className="muted">—</span>}
          />
        ) : (
          status.collaborators.map((c) => (
            <SettingsRow
              key={c.id}
              label={c.name}
              description={`${c.ip} · ${c.activeConnections > 0 ? (zh ? `活跃连接 ${c.activeConnections}` : `${c.activeConnections} active`) : (zh ? '连接空闲' : 'idle')} · ${agoText(c.connectedAt)}`}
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
