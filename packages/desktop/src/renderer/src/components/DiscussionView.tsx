import { useShortcutHint } from '../keyboard-shortcuts'
import { localized, t, tr } from '../i18n'
import { useChatTypeface } from '../chat-typeface'
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { checkDiscussionAction, checkDiscussionMention, checkEditDiscussionProjects, checkNewDiscussionTopic, checkRemoveDiscussionMember, currentTopic, isWarRoom, MAX_DETAILS_LENGTH, memberLetter, researchRound, researchSteps, reviewRound, reviewSteps, stepwise, type ReviewStep, type Discussion, type DiscussionAction, type DiscussionMember, type DiscussionPost, type DiscussionPostPreview } from '@antumi/protocol'
import { openDiscussionDraft, openDiscussionDraftWith, openOverview, perform, selectDiscussion, selectTask, setGitLocation, toggleBrowserPanel, toggleFilesPanel, toggleGitPanel, toggleTerminalPanel, useCore, useDiscussionFormatsSupported, useDiscussionMembersSupported, useDiscussionProjectsSupported, useDiscussionTopicsSupported } from '../core-store'
import { archiveDiscussion, compactDiscussionMember, controlDiscussion, discussionProgress, EVERYONE, interruptDiscussionMember, loadDiscussionPosts, newDiscussionTopic, removeDiscussionMember, setDiscussionAutoRelay, setDiscussionMemberModel, setDiscussionProjects, MEMBER_STATUS_LABEL, mentionedMembers, postToDiscussion, renameDiscussion, useDiscussionPosts } from '../discussions'
import { resolveModel, useAgentCatalog } from '../agent-models'
import { providerFor } from '../model-provider-choice'
import { agentLabel, messageTime, reasonText } from '../labels'
import { setPreference, usePreferences } from '../preferences'
import { ChatMarkdown } from './ChatMarkdown'
import { ChatPreviewCard } from './ChatPreviewCard'
import { ChatPreviewSet } from './ChatPreviewSet'
import { sendsMessage } from './ChatComposer'
import { ChatModelPicker, modelMeta } from './ChatPicker'
import { effortLabel } from './ChatOptionsBar'
import { DiscussionDot } from './DiscussionActions'
import { DiscussionRequests, openMember } from './AgentRequests'
import { AgentIcon, CloseIcon, EnterIcon, FilesIcon, GitIcon, GlobeIcon, PlayIcon, StopIcon, TerminalIcon } from './icons'
import { ProjectPicker, projectNames } from './ProjectPicker'
import { Spinner } from './Spinner'
import { TitleEditor } from './TitleEditor'
import { useDiscussionMentionMenu } from './DiscussionMentions'
import { AddMemberButton } from './DiscussionMemberForm'
import { ArchivedBar } from './ArchivedBar'
import { CopyButton } from './CopyButton'
import { ChatFind, useChatFindState } from './ChatFind'
import { DiscussionAttachments, useDiscussionAttachments } from './DiscussionAttachments'
import { askConfirm } from '../confirm-dialog'

const ACTIONS: Array<{ action: DiscussionAction; label: string; hint: string }> = localized(() => ([
  { action: 'pause', label: t('DiscussionView.pause'), hint: t('DiscussionView.pauseAfterThisRoundFinishes') },
  { action: 'resume', label: t('DiscussionView.continue'), hint: t('DiscussionView.resumeTheDiscussionFromWhereItStopped') },
  { action: 'nextRound', label: t('DiscussionView.anotherRound'), hint: t('DiscussionView.reviewEachOtherSViewsAgainThenSummarize') },
  { action: 'conclude', label: t('DiscussionView.summarizeNow'), hint: t('DiscussionView.askTheChairToSummarizeAfterThisRound') },
  { action: 'stop', label: t('DiscussionView.stop'), hint: t('DiscussionView.interruptCurrentSpeakersAndPause') }
]))

// A review's own words for the same actions: one more revision, and the latest draft as final.
const REVIEW_ACTIONS: Partial<Record<DiscussionAction, { label: string; hint: string }>> = localized(() => ({
  nextRound: { label: t('DiscussionView.reviseAgain'), hint: t('DiscussionView.reviseAgainHint') },
  conclude: { label: t('DiscussionView.finishWithWhatIsThere'), hint: t('DiscussionView.finishWithWhatIsThereHint') }
}))

// Research's: the report now, with the findings in.
const RESEARCH_ACTIONS: Partial<Record<DiscussionAction, { label: string; hint: string }>> = localized(() => ({
  conclude: { label: t('DiscussionView.reportNow'), hint: t('DiscussionView.reportNowHint') }
}))

const RESEARCH_STAGE: Record<'split' | 'research' | 'report', string> = localized(() => ({
  split: t('DiscussionView.researchSplit'),
  research: t('DiscussionView.researchResearch'),
  report: t('DiscussionView.researchReport')
}))

const STAGE_LABEL: Record<'draft' | 'review' | 'revise' | 'final', (version: number) => string> = localized(() => ({
  draft: (version: number) => t('DiscussionView.stageDraft', { version }),
  review: (version: number) => t('DiscussionView.stageReview', { version }),
  revise: (version: number) => t('DiscussionView.stageRevise', { version }),
  final: (version: number) => t('DiscussionView.stageFinal', { version })
}))

// What the composer's next send is: more on the topic now discussed, or a new one.
const SEND_MODES = localized(() => ([
  { topic: false, label: t('DiscussionView.continueDiscussion'), hint: t('DiscussionView.addThoughtsOrQuestionsToTheCurrentTopic') },
  { topic: true, label: t('DiscussionView.newTopic'), hint: t('DiscussionView.startANewTopicWithIndependentAnswersDiscussion') }
] as const))

const KIND_LABEL: Partial<Record<DiscussionPost['kind'], string>> = localized(() => ({ opening: t('DiscussionView.independentAnswer'), rebuttal: t('DiscussionView.response'), reply: t('DiscussionView.answerToYou'), summary: t('DiscussionView.summary') }))


// What a summary sums up: the topic it closes, and in how many of that topic's rounds.
type Topic = { text: string; rounds: number }

// The summary as a task's details, for the conclusion to be carried out.
async function taskFromSummary(discussion: Discussion, topic: string, summary: DiscussionPost): Promise<void> {
  const details = [t('DiscussionView.conclusionsFromGroupChat', { value1: discussion.title }), '', t('DiscussionView.discussionTopic'), topic, '', summary.text].join('\n').slice(0, MAX_DETAILS_LENGTH)
  const task = await perform((rpc) => rpc.call('tasks.create', { title: discussion.title, details, repos: discussion.projectPaths }))
  if (task) selectTask(task.id)
}

// A member's answer to the user as a task's details: what was asked, and what it answered. Named
// after the question, as the task is what it asked for.
async function taskFromReply(discussion: Discussion, member: DiscussionMember | undefined, question: DiscussionPost | undefined, reply: DiscussionPost): Promise<void> {
  const asked = question?.text.replace(/@\S+/g, '').trim() ?? ''
  const name = member?.name ?? t('DiscussionDraft.members')
  const title = (asked.split('\n').find((line) => line.trim()) ?? discussion.title).trim().slice(0, 80) || discussion.title
  const details = [t('DiscussionView.sAnswerToYouInGroupChat', { value1: discussion.title, name: name }), ...(asked ? ['', t('DiscussionView.yourQuestion'), asked] : []), '', t('DiscussionView.sAnswer', { name: name }), reply.text]
    .join('\n').slice(0, MAX_DETAILS_LENGTH)
  const task = await perform((rpc) => rpc.call('tasks.create', { title, details, repos: discussion.projectPaths }))
  if (task) selectTask(task.id)
}

const LEAVE_BLOCKER: Record<'too-few' | 'chair' | 'busy' | 'format', string> = localized(() => ({
  format: t('DiscussionView.aReviewKeepsItsMembers'),
  'too-few': t('DiscussionView.atLeast2MembersMustRemain'),
  chair: t('DiscussionView.theChairMustStayToWriteTheSummary'),
  busy: t('DiscussionView.theyAreStillSpeakingWaitUntilTheyFinish')
}))

// Takes a member out once the user agrees; what it said stays.
async function leave(discussion: Discussion, member: DiscussionMember): Promise<void> {
  if (await askConfirm({ message: t('DiscussionView.removeFromTheDiscussionTheirPostsWillBe', { value1: member.name }), confirm: t('ConfirmDialog.removeMember') })) await removeDiscussionMember(discussion.id, member.id)
}

function MemberModelButton({ discussionId, member, disabled }: { discussionId: string; member: DiscussionMember; disabled: boolean }) {
  const providers = useCore((state) => state.modelProviders)
  const provider = providerFor(providers, member.modelProvider ?? undefined, member.agent)
  const catalog = useAgentCatalog(member.agent, true, provider, member.modelProvider ?? undefined)
  if (!catalog || catalog.models.length === 0) {
    return member.model ? <span className="warroom-member-model muted">{member.model}</span> : null
  }
  const { model, effort } = resolveModel(catalog, { model: member.model ?? undefined, effort: member.effort ?? undefined })
  return (
    <span className="warroom-member-model-picker" onClick={(event) => event.stopPropagation()}>
      <ChatModelPicker
        align="start"
        models={catalog.models.map((each) => ({ value: each.id, label: each.label, description: each.description, suffix: modelMeta(each), efforts: each.efforts.map((one) => ({ value: one, label: effortLabel(one) })) }))}
        model={model?.id ?? null}
        effort={effort ?? null}
        disabled={disabled}
        onModel={(value) => { void setDiscussionMemberModel(discussionId, member.id, value) }}
        onEffort={(value) => { if (model?.id) void setDiscussionMemberModel(discussionId, member.id, model.id, value) }}
      />
    </span>
  )
}

function MemberChip({ discussionId, member, chair, warroom, seat, onMention, onInterrupt, leaveBlocker, onLeave }: {
  discussionId: string
  member: DiscussionMember
  chair: boolean
  warroom: boolean
  // What a review calls it, author or reviewer, where the chair label would be.
  seat: string | null
  // Null where nothing can be said to it: the group is archived.
  onMention: (() => void) | null
  onInterrupt: (() => void) | null
  // Why it cannot leave now; leaving is offered only where the core takes it.
  leaveBlocker: string | null
  onLeave: (() => void) | null
}) {
  if (warroom) {
    return (
      <li className="warroom-member-pill" data-status={member.status} data-chair={chair || undefined}>
        <button
          type="button"
          className="warroom-member-main"
          data-tooltip={member.activity ? `${member.name}：${member.activity}（点击 @，右键看过程）` : `点击 @${member.name}${chair ? '（主理人）' : ''}，右键查看工具过程`}
          onClick={() => { if (onMention) onMention() }}
          onContextMenu={(event) => { event.preventDefault(); void openMember(member) }}
        >
          <span className="warroom-member-icon"><AgentIcon agent={member.agent} /></span>
          <span className="warroom-member-name">{member.name}</span>
          {member.status === 'working' && <Spinner />}
          {member.status === 'awaiting' && <span className="warroom-member-dot" />}
        </button>
        {member.status !== 'idle' && onInterrupt ? (
          <button type="button" className="warroom-member-action warroom-member-stop" aria-label={`停止 ${member.name}`} data-tooltip={`停止 ${member.name}`} onClick={onInterrupt}>
            <StopIcon />
          </button>
        ) : (
          <span className="warroom-member-hover-tools">
            <MemberModelButton discussionId={discussionId} member={member} disabled={member.status !== 'idle'} />
            <button type="button" className="warroom-member-action" aria-label={`查看 ${member.name} 过程`} data-tooltip="查看工具调用过程" onClick={() => void openMember(member)}>⋯</button>
          </span>
        )}
      </li>
    )
  }
  const status = MEMBER_STATUS_LABEL[member.status]
  return (
    <li className="discussion-member" data-status={member.status}>
      <button
        type="button"
        className="discussion-member-open"
        data-tooltip={t('DiscussionView.clickToViewToolCallsAndApprovalRequests', { value1: member.role ? t('DiscussionView.position', { value1: member.role }) : '' })}
        onClick={() => void openMember(member)}
      >
        <span className="discussion-member-mark"><AgentIcon agent={member.agent} /></span>
        <span className="discussion-member-name">{member.name}</span>
        {seat ? <span className="discussion-member-chair" data-seat={chair ? 'lead' : undefined}>{seat}</span> : chair && <span className="discussion-member-chair">{t('DiscussionView.chair')}</span>}
        <span className="discussion-member-status">
          {member.status === 'working' && <Spinner />}
          {status}
        </span>
      </button>
      {onMention && <button type="button" className="icon-button discussion-member-mention" aria-label={`@${member.name}`} data-tooltip={t('DiscussionView.askOnlyThem')} onClick={onMention}>@</button>}
      {onLeave && (
        <button
          type="button"
          className="icon-button discussion-member-leave"
          aria-label={t('DiscussionView.remove', { value1: member.name })}
          aria-disabled={leaveBlocker !== null}
          data-tooltip={leaveBlocker ?? t('DiscussionView.removeFromDiscussion')}
          onClick={() => { if (!leaveBlocker) onLeave() }}
        >
          <CloseIcon />
        </button>
      )}
    </li>
  )
}

// A member's face: its agent's mark, and its letter (A, B…) to tell two on the same agent apart.
function MemberFace({ member, letter }: { member: DiscussionMember | undefined; letter: string | null }) {
  return (
    <span className="discussion-face" aria-hidden="true">
      {member && <AgentIcon agent={member.agent} />}
      {letter && <span className="discussion-face-letter">{letter}</span>}
    </span>
  )
}

// chair: what to call the chair here, author in a review; null for anyone else.
function PostHead({ post, member, chair, left }: { post: DiscussionPost; member: DiscussionMember | undefined; chair: string | null; left: boolean }) {
  return (
    <div className="discussion-msg-head">
      <span className="discussion-msg-name">{member ? member.name : t('DiscussionView.removedMember')}</span>
      {left && <span className="discussion-tag">{t('DiscussionView.left')}</span>}
      {chair && <span className="discussion-tag" data-chair="">{chair}</span>}
      {post.stage === 'split' || post.stage === 'research' ? <span className="discussion-tag">{RESEARCH_STAGE[post.stage]}</span>
        : post.stage && post.stage !== 'final' ? <span className="discussion-tag">{STAGE_LABEL[post.stage](post.version ?? 1)}</span>
        : KIND_LABEL[post.kind] && post.kind !== 'summary' && <span className="discussion-tag">{KIND_LABEL[post.kind]}</span>}
      {member?.model && <span>{member.model}</span>}
      <span className="discussion-msg-time">{messageTime(post.createdAt)}</span>
    </div>
  )
}

// The user's words with the members it names standing out, as a chat app marks an @.
function MentionedText({ text, names }: { text: string; names: readonly string[] }) {
  const tags = [EVERYONE, ...names].map((name) => `@${name}`).sort((a, b) => b.length - a.length)
  const pattern = new RegExp(`(${tags.map((tag) => tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`)
  return <>{text.split(pattern).map((part, index) => (tags.includes(part) ? <span key={index} className="discussion-at">{part}</span> : part))}</>
}

function UserPost({ text, names = [], markdown = false, attachments }: {
  text: string; names?: readonly string[]; markdown?: boolean; attachments?: React.ComponentProps<typeof DiscussionAttachments>
}) {
  return (
    <div className="discussion-msg" data-mine="">
      <span className="discussion-face discussion-face-me" aria-hidden="true">{t('DiscussionView.me')}</span>
      <div className="discussion-msg-body">
        <div className="discussion-bubble">
          {text && (markdown ? <ChatMarkdown text={text} /> : <MentionedText text={text} names={names} />)}
          {attachments && <DiscussionAttachments {...attachments} />}
        </div>
        <PostActions text={text} />
      </div>
    </div>
  )
}

// A post that failed: the reason as the app words it, and what the agent said, where core kept it.
function FailedPost({ error }: { error: string | null }) {
  const [reason = '', ...said] = (error ?? '').split('\n')
  const detail = said.join('\n').trim()
  return (
    <div className="discussion-post-failed">
      <p>{tr('DiscussionView.couldNotPostThisTime', { value1: reasonText(reason, reason || t('DiscussionView.unknownReason')) })}</p>
      {detail && <p className="discussion-post-failed-detail">{detail}</p>}
    </div>
  )
}

function PendingPost({ member }: { member: DiscussionMember | undefined }) {
  if (member?.status === 'awaiting') {
    return <span className="discussion-typing">{t('DiscussionView.awaitingBelow')}</span>
  }
  if (member?.activity) {
    return (
      <span className="warroom-live-activity" role="status">
        <Spinner />
        <span>{member.activity}</span>
      </span>
    )
  }
  return <span className="discussion-typing" role="status">{tr('DiscussionView.thinking', { value1: <i />, value2: <i />, value3: <i /> })}</span>
}

function PostPreviews({ previews }: { previews: readonly DiscussionPostPreview[] }) {
  if (previews.length === 0) return null
  if (previews.length === 1) {
    const only = previews[0]!
    return (
      <div className="discussion-post-previews" style={{ marginTop: 8 }}>
        <ChatPreviewCard
          conversationId={only.conversationId}
          item={{
            id: `disc-preview:${only.path}`,
            stageId: 'discussion',
            revision: 1,
            at: 0,
            diffs: [],
            kind: 'tool',
            name: 'show_preview',
            title: only.title ?? only.path,
            input: JSON.stringify({ path: only.path, ...(only.title ? { title: only.title } : {}) }),
            output: null,
            status: 'done',
            ...(only.images?.length ? { images: only.images } : {})
          }}
        />
      </div>
    )
  }
  const conversationId = previews[0]!.conversationId
  return (
    <div className="discussion-post-previews" style={{ marginTop: 8 }}>
      <ChatPreviewSet
        conversationId={conversationId}
        name="show_preview"
        status="done"
        title={null}
        layout={null}
        files={previews.map((p) => ({
          path: p.path,
          title: p.title ?? null,
          status: 'done' as const,
          output: null,
          stored: p.images?.[0] ?? null
        }))}
      />
    </div>
  )
}

// One post, as a chat app lays a group out: a member's on the left, its face beside a bubble under
// its name; the user's on the right; Starisland's own notes in the middle; the summary as a card.
const Post = memo(function Post({ post, discussion, topic, question }: { post: DiscussionPost; discussion: Discussion; topic: Topic; question?: DiscussionPost }) {
  if (post.kind === 'notice') return <p className="discussion-system">{post.text}</p>
  if (post.kind === 'user') {
    return <UserPost text={post.text} attachments={{ ...post, id: discussion.id, postId: post.id }} names={discussion.members.map((member) => member.name)} />
  }
  // A member that has left still answers for what it said, under its name and letter.
  const current = discussion.members.find((each) => each.id === post.memberId)
  const member = current ?? discussion.formerMembers.find((each) => each.id === post.memberId)
  const summary = post.kind === 'summary' && post.state === 'done'
  if (summary && post.stage === 'final' && discussion.format === 'review') return <FinalDraft post={post} discussion={discussion} member={member} topic={topic} />
  return (
    <article className="discussion-msg" data-kind={post.kind} data-state={post.state}>
      <MemberFace member={member} letter={post.memberId ? memberLetter(discussion, post.memberId) : null} />
      <div className="discussion-msg-body">
        <PostHead post={post} member={member} chair={member !== undefined && member.id === discussion.chairId ? (discussion.format === 'review' ? t('DiscussionView.author') : t('DiscussionView.chair')) : null} left={member !== undefined && current === undefined} />
        {summary ? (
          <div className="discussion-bubble discussion-summary">
            <div className="discussion-summary-head">{discussion.format === 'research' ? t('DiscussionView.researchReportTitle') : t('DiscussionView.discussionSummary')}</div>
            <div className="discussion-summary-body"><ChatMarkdown text={post.text} /></div>
            <div className="discussion-summary-foot">
              {discussion.format === 'research'
                ? <button type="button" className="link-button" onClick={() => openDiscussionDraftWith(discussion, t('DiscussionView.discussThisReportTopic', { text: post.text }), 'roundtable')}>{t('DiscussionView.discussThisReport')}</button>
                : <span>{tr('DiscussionView.membersRounds', { value1: discussion.members.length, value2: topic.rounds })}</span>}
              <span className="discussion-summary-actions">
                <DraftFromThis discussion={discussion} text={post.text} />
                <button type="button" className="link-button" onClick={() => void taskFromSummary(discussion, topic.text, post)}>{t('DiscussionView.createTaskFromConclusions')}</button>
              </span>
            </div>
          </div>
        ) : (
          <div className="discussion-bubble" data-failed={post.state === 'failed' || undefined}>
            {post.state === 'pending' ? (
              <>
                {post.text && <ChatMarkdown text={post.text} />}
                <PendingPost member={member} />
              </>
            ) : (
              <>
                {post.text && <ChatMarkdown text={post.text} />}
                {post.state === 'failed' && <FailedPost error={post.error} />}
                {post.stage === 'review' && post.verdict && <ReviewVerdict verdict={post.verdict} />}
              </>
            )}
            {post.previews && post.previews.length > 0 && <PostPreviews previews={post.previews} />}
            {post.changedFiles && post.changedFiles.length > 0 && (
              <div className="warroom-diff-bar">
                <button
                  type="button"
                  className="warroom-diff-pill"
                  title={post.changedFiles.join('\n')}
                  onClick={() => {
                    const primary = discussion.projectPaths[0]
                    if (primary) setGitLocation(primary, primary)
                    if (!useCore.getState().gitPanelOpen) toggleGitPanel()
                  }}
                >
                  <GitIcon />
                  <span>工作区 {post.changedFiles.length} 个文件有改动 · 查看 Diff</span>
                </button>
              </div>
            )}
            {!isWarRoom(discussion.format) && post.kind === 'reply' && post.state === 'done' && post.text.trim() && (
              <div className="discussion-reply-foot">
                <button type="button" className="link-button" onClick={() => void taskFromReply(discussion, member, question, post)}>{t('DiscussionView.createTaskFromAnswer')}</button>
              </div>
            )}
          </div>
        )}
        {post.state !== 'pending' && <PostActions text={post.text} />}
      </div>
    </article>
  )
}, (prev, next) => {
  // Completed/failed historical posts skip expensive Markdown re-renders during live streaming of another post.
  if (prev.post !== next.post) {
    if (prev.post.id !== next.post.id || prev.post.state !== next.post.state || prev.post.updatedAt !== next.post.updatedAt || prev.post.text !== next.post.text || prev.post.error !== next.post.error || prev.post.changedFiles?.length !== next.post.changedFiles?.length || prev.post.previews?.length !== next.post.previews?.length) {
      return false
    }
  }
  if (next.post.state === 'pending') {
    const pm = prev.discussion.members.find((m) => m.id === prev.post.memberId)
    const nm = next.discussion.members.find((m) => m.id === next.post.memberId)
    if (pm?.status !== nm?.status || pm?.activity !== nm?.activity) return false
  }
  return prev.discussion.id === next.discussion.id && prev.discussion.chairId === next.discussion.chairId && prev.question?.id === next.question?.id
})

// From a conclusion or a report to a document: the same members draft it in a review, where core
// runs one.
function DraftFromThis({ discussion, text }: { discussion: Discussion; text: string }) {
  if (!useDiscussionFormatsSupported()) return null
  return <button type="button" className="link-button" onClick={() => openDiscussionDraftWith(discussion, t('DiscussionView.draftFromThisTopic', { text }), 'review')}>{t('DiscussionView.draftFromThis')}</button>
}

function ReviewVerdict({ verdict, label }: { verdict: 'pass' | 'change'; label?: string }) {
  return <span className="discussion-verdict" data-verdict={verdict}>{label ?? (verdict === 'pass' ? t('DiscussionView.verdictPass') : t('DiscussionView.verdictChange'))}</span>
}

// A review's end: the author's latest draft, whether every reviewer passed it, and what to do with it.
function FinalDraft({ post, discussion, member, topic }: { post: DiscussionPost; discussion: Discussion; member: DiscussionMember | undefined; topic: Topic }) {
  const version = post.version ?? 1
  const reviewers = discussion.members.filter((each) => each.id !== discussion.chairId).length
  return (
    <article className="discussion-msg" data-kind="summary" data-state={post.state}>
      <MemberFace member={member} letter={post.memberId ? memberLetter(discussion, post.memberId) : null} />
      <div className="discussion-msg-body">
        <PostHead post={post} member={member} chair={t('DiscussionView.author')} left={false} />
        <div className="discussion-bubble discussion-summary">
          <div className="discussion-summary-head">{STAGE_LABEL.final(version)}</div>
          <div className="discussion-final-status">
            <ReviewVerdict verdict={post.verdict ?? 'change'} label={post.verdict === 'pass' ? t('DiscussionView.allReviewersPassed', { count: reviewers }) : t('DiscussionView.notPassed')} />
            <span>{t('DiscussionView.revisedTimes', { count: version - 1 })}</span>
          </div>
          <div className="discussion-summary-body"><ChatMarkdown text={post.text} /></div>
          <div className="discussion-summary-foot">
            <button type="button" className="link-button" onClick={() => openDiscussionDraftWith(discussion, t('DiscussionView.discussThisDraftTopic', { text: post.text }), 'roundtable')}>{t('DiscussionView.discussThisDraft')}</button>
            <button type="button" className="link-button" onClick={() => void taskFromSummary(discussion, topic.text, post)}>{t('DiscussionView.createTaskFromDraft')}</button>
          </div>
        </div>
        <PostActions text={post.text} />
      </div>
    </article>
  )
}

// A review's steps, from the first draft to the final one, with where it stands now.
function ReviewProgress({ discussion, posts }: { discussion: Discussion; posts: readonly DiscussionPost[] }) {
  const steps = reviewSteps(discussion, posts)
  const label = (step: ReviewStep) => step.stage === 'final' ? (step.version > 0 ? STAGE_LABEL.final(step.version) : t('DiscussionView.stageFinalTodo')) : STAGE_LABEL[step.stage](step.version)
  return (
    <ol className="discussion-steps" aria-label={t('DiscussionView.reviewProgress')}>
      {steps.map((step, index) => (
        <li key={`${step.stage}:${step.version}:${index}`} className="discussion-step" data-state={step.state}>
          {step.state === 'current' && <Spinner />}
          {label(step)}
          {step.stage === 'review' && step.state !== 'todo' && <span className="discussion-step-note">{step.state === 'done' ? (step.verdict === 'pass' ? t('DiscussionView.passedCount', { passed: step.passed, total: step.total }) : t('DiscussionView.changeCount', { count: step.total - step.passed, total: step.total })) : t('DiscussionView.passedSoFar', { passed: step.passed, total: step.total })}</span>}
          {step.stage === 'final' && step.verdict === 'change' && <span className="discussion-step-note">{t('DiscussionView.notPassed')}</span>}
        </li>
      ))}
    </ol>
  )
}

// Research's three steps with how far each got.
function ResearchProgress({ discussion, posts }: { discussion: Discussion; posts: readonly DiscussionPost[] }) {
  return (
    <ol className="discussion-steps" aria-label={t('DiscussionView.researchProgress')}>
      {researchSteps(discussion, posts).map((step) => (
        <li key={step.stage} className="discussion-step" data-state={step.state}>
          {step.state === 'current' && <Spinner />}
          {RESEARCH_STAGE[step.stage]}
          {step.stage === 'research' && step.state !== 'todo' && <span className="discussion-step-note">{step.done}/{step.total}</span>}
        </li>
      ))}
    </ol>
  )
}

// Research's posts by step: the split, the findings side by side as they were written each on
// their own, then the report.
function ResearchRounds({ discussion, posts }: { discussion: Discussion; posts: readonly DiscussionPost[] }) {
  const sideBySide = usePreferences((p) => p.discussionSideBySide)
  const rounds = new Map<number, DiscussionPost[]>()
  for (const post of posts) rounds.set(post.round, [...(rounds.get(post.round) ?? []), post])
  const topic = { text: discussion.topic, rounds: 0 }
  return (
    <>
      {[...rounds].map(([round, list]) => {
        const stage = researchRound(Math.max(round, 1))
        const findings = stage === 'research' ? list.filter((post) => post.stage === 'research') : []
        const rest = list.filter((post) => !findings.includes(post))
        return (
          <section key={round} className="discussion-round" aria-label={RESEARCH_STAGE[stage]}>
            <div className="discussion-system">{RESEARCH_STAGE[stage]}{stage === 'research' && ` · ${t('DiscussionView.reviewedAlone')}`}{findings.length > 1 && (
              <button type="button" className="link-button" aria-pressed={sideBySide} onClick={() => setPreference('discussionSideBySide', !sideBySide)}>
                {sideBySide ? t('DiscussionView.viewSequentially') : t('DiscussionView.compareSideBySide')}
              </button>
            )}</div>
            {findings.length > 0 && (
              <div className="discussion-openings" data-side-by-side={(sideBySide && findings.length > 1) || undefined}>
                {findings.map((post) => <Post key={post.id} post={post} discussion={discussion} topic={topic} />)}
              </div>
            )}
            {rest.map((post) => <Post key={post.id} post={post} discussion={discussion} topic={topic} question={post.kind === 'reply' ? askedOf(posts, post) : undefined} />)}
          </section>
        )
      })}
    </>
  )
}

// A review's posts by round, each opened by what the round is; reviews of one draft side by side,
// as they were written each on their own.
function ReviewRounds({ discussion, posts }: { discussion: Discussion; posts: readonly DiscussionPost[] }) {
  const sideBySide = usePreferences((p) => p.discussionSideBySide)
  const rounds = new Map<number, DiscussionPost[]>()
  for (const post of posts) rounds.set(post.round, [...(rounds.get(post.round) ?? []), post])
  const topic = { text: discussion.topic, rounds: 0 }
  return (
    <>
      {[...rounds].map(([round, list]) => {
        const { stage, version } = reviewRound(Math.max(round, 1))
        const reviews = stage === 'review' ? list.filter((post) => post.stage === 'review') : []
        const rest = list.filter((post) => !reviews.includes(post))
        return (
          <section key={round} className="discussion-round" aria-label={STAGE_LABEL[stage](version)}>
            {round > 0 && (
              <div className="discussion-system">{STAGE_LABEL[stage](version)}{stage === 'review' && ` · ${t('DiscussionView.reviewedAlone')}`}{reviews.length > 1 && (
                <button type="button" className="link-button" aria-pressed={sideBySide} onClick={() => setPreference('discussionSideBySide', !sideBySide)}>
                  {sideBySide ? t('DiscussionView.viewSequentially') : t('DiscussionView.compareSideBySide')}
                </button>
              )}</div>
            )}
            {reviews.length > 0 && (
              <div className="discussion-openings" data-side-by-side={(sideBySide && reviews.length > 1) || undefined}>
                {reviews.map((post) => <Post key={post.id} post={post} discussion={discussion} topic={topic} />)}
              </div>
            )}
            {rest.map((post) => (
              <Fragment key={post.id}>
                {post.stage === 'final' && <p className="discussion-system">{post.verdict === 'pass' ? t('DiscussionView.allPassedFinal', { version: post.version ?? 1 }) : t('DiscussionView.finalWithoutPass', { version: post.version ?? 1 })}</p>}
                <Post post={post} discussion={discussion} topic={topic} question={post.kind === 'reply' ? askedOf(posts, post) : undefined} />
              </Fragment>
            ))}
          </section>
        )
      })}
    </>
  )
}

// Under a post, on hover as under a chat reply: copying what was said, as Markdown for a member's.
function PostActions({ text }: { text: string }) {
  if (!text.trim()) return null
  return <div className="discussion-msg-actions"><CopyButton text={text} label={t('DiscussionView.copyPost')} /></div>
}

// What a member's reply answers: the user's latest post before it that named the member.
function askedOf(posts: readonly DiscussionPost[], reply: DiscussionPost): DiscussionPost | undefined {
  return posts.findLast((post) => post.kind === 'user' && post.sequence < reply.sequence && reply.memberId !== null && post.mentions.includes(reply.memberId))
}

// Posts by round, each opened by a note in the middle. The first round's independent answers go one
// after another, or side by side to compare them; the summary is announced by who gives it. A new
// topic the user moved the group on to opens its first round, and its rounds count from there.
function Rounds({ discussion, posts }: { discussion: Discussion; posts: readonly DiscussionPost[] }) {
  const sideBySide = usePreferences((p) => p.discussionSideBySide)
  const rounds = new Map<number, DiscussionPost[]>()
  for (const post of posts) rounds.set(post.round, [...(rounds.get(post.round) ?? []), post])
  const chair = discussion.members.find((member) => member.id === discussion.chairId)
  const moves = posts.filter((post) => post.topic)
  return (
    <>
      {[...rounds].map(([round, list]) => {
        const moved = list.find((post) => post.topic)
        const since = moves.findLast((post) => post.round <= round)
        const shown = round - (since ? since.round - 1 : 0)
        const topic = { text: currentTopic(discussion, since ? [since] : []), rounds: shown }
        const openings = list.filter((post) => post.kind === 'opening')
        const rest = list.filter((post) => post.kind !== 'opening' && !post.topic)
        const what = openings.length > 0 ? t('DiscussionView.independentAnswersHiddenFromEachOther') : list.some((post) => post.kind === 'rebuttal') ? t('DiscussionView.mutualResponses') : null
        return (
          <section key={round} className="discussion-round" aria-label={round === 0 ? t('DiscussionView.opening') : t('DiscussionView.round', { shown: shown })}>
            {moved && <>
              <p className="discussion-system">{t('DiscussionView.newTopic')}</p>
              <UserPost text={moved.text} markdown attachments={{ ...moved, id: discussion.id, postId: moved.id }} />
            </>}
            {round > 0 && (
              <div className="discussion-system">{tr('DiscussionView.round_897', { shown: shown, value2: what && ` · ${what}`, value3: openings.length > 1 && (
                  <button type="button" className="link-button" aria-pressed={sideBySide} onClick={() => setPreference('discussionSideBySide', !sideBySide)}>
                    {sideBySide ? t('DiscussionView.viewSequentially') : t('DiscussionView.compareSideBySide')}
                  </button>
                ) })}</div>
            )}
            {openings.length > 0 && (
              <div className="discussion-openings" data-side-by-side={(sideBySide && openings.length > 1) || undefined}>
                {openings.map((post) => <Post key={post.id} post={post} discussion={discussion} topic={topic} />)}
              </div>
            )}
            {rest.map((post) => (
              <Fragment key={post.id}>
                {post.kind === 'summary' && <p className="discussion-system">{tr('DiscussionView.discussionEnded', { value1: chair ? t('DiscussionView.summary_901', { value1: chair.name }) : t('DiscussionView.summary') })}</p>}
                <Post post={post} discussion={discussion} topic={topic} question={post.kind === 'reply' ? askedOf(posts, post) : undefined} />
              </Fragment>
            ))}
          </section>
        )
      })}
    </>
  )
}

// Continuous Slack/Grok-style feed for agile war-room channels: no round separators or roundtable boilerplate.
function WarRoomFeed({ discussion, posts, onQuickMention }: { discussion: Discussion; posts: readonly DiscussionPost[]; onQuickMention: (member: DiscussionMember) => void }) {
  const chair = discussion.members.find((member) => member.id === discussion.chairId) ?? discussion.members[0]
  if (posts.length === 0) {
    return (
      <div className="warroom-empty">
        <div className="warroom-empty-badge">Swarm 协作群 · 全权限直连工作区</div>
        <h3>{discussion.title}</h3>
        <p className="muted">
          直接发消息由主理人 <b>{chair?.name ?? 'Carbon'}</b> 接手统筹；输入或点击下方 <code>@成员</code> 可同时点名多位专家直接改代码、出界面、跑验收，随时插话纠偏。
        </p>
        <div className="warroom-empty-chips">
          {discussion.members.map((member) => (
            <button key={member.id} type="button" className="button ghost" onClick={() => onQuickMention(member)}>
              <AgentIcon agent={member.agent} /> @{member.name}
            </button>
          ))}
        </div>
      </div>
    )
  }
  const topic = { text: discussion.title, rounds: 1 }
  return (
    <div className="warroom-feed">
      {posts.map((post) => (
        <Post key={post.id} post={post} discussion={discussion} topic={topic} question={post.kind === 'reply' ? askedOf(posts, post) : undefined} />
      ))}
    </div>
  )
}

export function DiscussionView({ id }: { id: string }) {
  const sendLabel = useShortcutHint('send-message', t('ChatComposer.send'))
  const discussion = useCore((s) => s.discussions[id])
  const filesOpen = useCore((s) => s.filesPanelOpen)
  const gitOpen = useCore((s) => s.gitPanelOpen)
  const browserOpen = useCore((s) => s.browserPanelOpen)
  const terminalOpen = useCore((s) => s.terminalPanelOpen)
  const posts = useDiscussionPosts((all) => all[id])
  const width = usePreferences((s) => s.chatWidth)
  const typeface = useChatTypeface()
  const [renaming, setRenaming] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  // The next send moves the group on to a new topic rather than adding to this one.
  const [asTopic, setAsTopic] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const mentionMenu = useDiscussionMentionMenu({ text, setText, members: asTopic ? [] : discussion?.members ?? [], input })
  const topicsSupported = useDiscussionTopicsSupported()
  // An archived group is read-only until it is taken out again.
  const archived = (discussion?.archivedAt ?? null) !== null
  const attachments = useDiscussionAttachments(busy || archived)
  // Archived before it loaded is not archived just now.
  const membersEditable = useDiscussionMembersSupported() && !archived && !stepwise(discussion?.format)
  // A group begun without projects has none to change.
  const projectsEditable = useDiscussionProjectsSupported() && (discussion?.projectPaths.length ?? 0) > 0 && !archived
  const projectsBlocked = discussion ? checkEditDiscussionProjects(discussion) !== null : true
  const list = useRef<HTMLDivElement>(null)
  const view = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const find = useChatFindState(id)
  const findOpened = useCallback(() => { pinned.current = false }, [])

  useEffect(() => { if (!posts) void loadDiscussionPosts(id) }, [id, posts])
  // Follows new posts while the user is at the bottom; leaves them be once they scroll up.
  useLayoutEffect(() => {
    const element = list.current
    if (element && !find.open && pinned.current) element.scrollTop = element.scrollHeight
  }, [posts, find.open])

  if (!discussion) return null
  const warroom = isWarRoom(discussion.format)
  const chair = discussion.members.find((member) => member.id === discussion.chairId) ?? discussion.members[0]
  const mentions = asTopic || !discussion ? [] : mentionedMembers(text, discussion.members)
  const busyNamed = warroom ? [] : discussion.members.filter((member) => mentions.includes(member.id) && member.status !== 'idle')
  const topicBlocked = checkNewDiscussionTopic(discussion) !== null
  const review = discussion.format === 'review'
  const research = discussion.format === 'research'
  const steps = stepwise(discussion.format)
  // In a review names wait until nothing is out, so no reviewer sees another's review.
  const mentionBlocked = !warroom && mentions.length > 0 && checkDiscussionMention(discussion) !== null
  const canSend = !archived && !busy && !attachments.waiting && (!attachments.hasAttachments || attachments.enabled)
    && (text.trim() !== '' || attachments.hasAttachments) && busyNamed.length === 0 && !mentionBlocked && !(asTopic && topicBlocked)
  const chairId = discussion.chairId

  const act = async (action: DiscussionAction) => {
    setBusy(true)
    await controlDiscussion(id, action)
    setBusy(false)
  }
  const openWarRoomGit = () => {
    const primary = discussion.projectPaths[0]
    if (primary) setGitLocation(primary, primary)
    toggleGitPanel()
  }
  // The input empties as the words go, as a chat app's does; refused, they come back, unless
  // something new was typed meanwhile.
  const send = async () => {
    if (!canSend) return
    const said = text.trim()
    setBusy(true)
    setText('')
    pinned.current = true
    const sent = asTopic ? await newDiscussionTopic(id, said, attachments.value) : await postToDiscussion(id, said, mentions, attachments.value)
    setBusy(false)
    if (sent) {
      setAsTopic(false)
      attachments.clear()
    } else setText((current) => current || said)
  }
  const mention = (member: DiscussionMember) => {
    const tag = `@${member.name} `
    setText((current) => (current.includes(`@${member.name}`) ? current : `${tag}${current}`))
    input.current?.focus()
  }

  return (
    <section className="detail terminal-view discussion-view" aria-label={t('DiscussionView.groupChat', { value1: discussion.title })}>
      <header className="detail-header conversation-header">
        <DiscussionDot discussion={discussion} />
        <div className="header-meta">
          {renaming
            ? <TitleEditor title={discussion.title} label={t('DiscussionView.groupChatTitle')} onSave={(title) => void renameDiscussion(id, title)} onDone={() => setRenaming(false)} />
            : <button type="button" className="terminal-view-title conversation-title" title={t('ConversationView.clickToRename', { value1: discussion.title })} onClick={() => setRenaming(true)}>{discussion.title}</button>}
          {!warroom && <span className="muted">（{discussion.members.length}）</span>}
          {warroom ? (
            <>
              {discussion.projectPaths.length > 0 && <span className="warroom-project-tag" title={discussion.projectPaths.join('\n')}>{projectNames(discussion.projectPaths)}</span>}
              {(discussion.relayCount ?? 0) > 0 && <span className="warroom-relay-count">接力 {discussion.relayCount}/6</span>}
            </>
          ) : (
            <>
              {steps && <span className="discussion-format">{research ? t('discussionFormats.research') : t('discussionFormats.review')}</span>}
              <span className="muted">{discussionProgress(discussion)}</span>
              {!projectsEditable && discussion.projectPaths.length > 0 && <span className="muted" title={discussion.projectPaths.join('\n')}>{projectNames(discussion.projectPaths)}</span>}
            </>
          )}
          {discussion.anonymous && <span className="muted">{t('DiscussionView.anonymousPeerReview')}</span>}
          {archived && <span className="archived-tag">{t('ConversationList.archived')}</span>}
        </div>
        <div className="toolbar">
          {warroom && !archived && (() => {
            const chairMember = discussion.members.find((each) => each.id === chairId) ?? discussion.members[0]
            if (!chairMember) return null
            const curEffort = chairMember.effort ?? 'high'
            const chairModel = chairMember.model ?? (chairMember.agent === 'antigravity' ? 'gemini-4-carbon' : chairMember.agent === 'codex' ? 'gpt-6.3-astra' : '')
            const used = chairMember.context?.used ?? 0
            const windowSize = chairMember.context?.window ?? 0
            const pct = windowSize > 0 ? Math.round((used / windowSize) * 100) : 0
            const hot = used >= 120_000 || pct >= 35
            const label = used >= 10_000 ? `瘦身 ${Math.round(used / 1000)}k` : '精简提速'
            const speeds: Array<{ value: string; label: string; tip: string }> = [
              { value: 'low', label: '极速', tip: '主理人切至低思考档（日常改稿/沟通秒回）' },
              { value: 'medium', label: '均衡', tip: '主理人切至中思考档（速度与质量平衡）' },
              { value: 'high', label: '深度', tip: '主理人切至高思考档（复杂架构/深度推理）' }
            ]
            return (
              <>
                {chairModel && (
                  <div className="segmented warroom-speed-switch" role="group" aria-label="主理人思考档位">
                    {speeds.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        aria-pressed={curEffort === s.value}
                        disabled={busy || chairMember.status !== 'idle'}
                        data-tooltip={s.tip}
                        onClick={() => void setDiscussionMemberModel(id, chairMember.id, chairModel, s.value)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="warroom-relay-toggle"
                  data-on={hot || undefined}
                  disabled={busy}
                  data-tooltip={used > 0 ? `主理人上下文约 ${Math.round(used / 1000)}k tokens（超过 150k 自动精简；点击立即原地切换至 0-token 高速新会话，保留近期摘要）` : '点击将主理人原地切换至全新高速会话（自动保留近期摘要，超过 150k 自动触发）'}
                  onClick={async () => {
                    setBusy(true)
                    await compactDiscussionMember(id, chairMember.id)
                    setBusy(false)
                  }}
                >
                  <span>{label}</span>
                </button>
              </>
            )
          })()}
          {warroom && !archived && (
            <button
              type="button"
              className="warroom-relay-toggle"
              data-on={discussion.autoRelay !== false || undefined}
              data-tooltip={discussion.autoRelay !== false ? 'Swarm 自主接力已开启：成员回复中的 @队友 会自动唤醒下一位开工（点击关闭）' : 'Swarm 自主接力已关闭：仅由你手动 @ 触发成员（点击开启）'}
              onClick={() => void setDiscussionAutoRelay(id, discussion.autoRelay === false)}
            >
              <span className="warroom-relay-dot" />
              <span>自动接力</span>
            </button>
          )}
          {warroom && (
            <div className="warroom-dock-toggles" role="group" aria-label="右侧验货抽屉">
              <button type="button" className="tool-button" data-active={filesOpen || undefined} data-tooltip="文件" onClick={toggleFilesPanel}><FilesIcon /></button>
              <button type="button" className="tool-button" data-active={gitOpen || undefined} data-tooltip="Git Diff" onClick={openWarRoomGit}><GitIcon /></button>
              <button type="button" className="tool-button" data-active={browserOpen || undefined} data-tooltip="预览浏览器" onClick={toggleBrowserPanel}><GlobeIcon /></button>
              <button type="button" className="tool-button" data-active={terminalOpen || undefined} data-tooltip="终端" onClick={toggleTerminalPanel}><TerminalIcon /></button>
            </div>
          )}
          {ACTIONS.filter(({ action }) => !archived && checkDiscussionAction(discussion, action) === null).map((each) => ({ ...each, ...(review ? REVIEW_ACTIONS[each.action] : research ? RESEARCH_ACTIONS[each.action] : {}) })).map(({ action, label, hint }) => (
            <button key={action} type="button" className="button discussion-action" data-tooltip={hint} disabled={busy} onClick={() => void act(action)}>
              {action === 'resume' && <PlayIcon />}
              {action === 'stop' && <StopIcon />}
              {warroom && action === 'stop' ? '急停' : label}
            </button>
          ))}
          {!warroom && <button type="button" className="button discussion-action" data-tooltip={t('DiscussionView.startAnotherGroupChatWithTheseMembersProjects')} onClick={() => openDiscussionDraft(discussion)}>{t('DiscussionView.newGroupWithSameMembers')}</button>}
          <span className="toolbar-separator" aria-hidden="true" />
          <button type="button" className="tool-button" aria-label={t('BackdropPicker.close')} data-tooltip={t('BackdropPicker.close')} onClick={openOverview}><CloseIcon /></button>
        </div>
      </header>
      <div className="terminal-body">
        <div ref={view} className="chat-view discussion-body" data-width={width} {...typeface}>
          <ChatFind key={id} state={find} scope={view} container={list} onOpen={findOpened} />
          <ul className={warroom ? 'warroom-members' : 'discussion-members'} aria-label={t('DiscussionDraft.members')}>
            {discussion.members.map((member) => {
              const blocked = checkRemoveDiscussionMember(discussion, member.id)
              return (
                <MemberChip
                  key={member.id}
                  discussionId={id}
                  member={member}
                  chair={member.id === chairId}
                  warroom={warroom}
                  seat={review ? (member.id === chairId ? t('DiscussionView.author') : t('DiscussionView.reviewer')) : research ? (member.id === chairId ? t('DiscussionView.chair') : t('DiscussionView.researcher')) : null}
                  onMention={archived ? null : () => mention(member)}
                  onInterrupt={archived ? null : () => void interruptDiscussionMember(id, member.id)}
                  leaveBlocker={blocked === null || blocked === 'full' ? null : LEAVE_BLOCKER[blocked]}
                  onLeave={membersEditable ? () => void leave(discussion, member) : null}
                />
              )
            })}
            {membersEditable && <AddMemberButton discussion={discussion} />}
            {!warroom && projectsEditable && (
              <li className="discussion-projects" data-tooltip={projectsBlocked ? t('DiscussionView.waitUntilThisRoundEndsToChangeProjects') : t('DiscussionView.theFirstProjectIsFixedOtherProjectsCan')} data-tooltip-align="start">
                <ProjectPicker
                  projects={discussion.projectPaths.map((path) => ({ path, worktreePath: null }))}
                  primaryLocked
                  locked={projectsBlocked}
                  onChange={(paths) => void setDiscussionProjects(id, paths)}
                />
              </li>
            )}
          </ul>
          {review && posts && <ReviewProgress discussion={discussion} posts={posts} />}
          {research && posts && <ResearchProgress discussion={discussion} posts={posts} />}
          <div
            ref={list}
            className="chat-list discussion-list"
            onScroll={(event) => {
              const element = event.currentTarget
              pinned.current = !find.open && element.scrollHeight - element.scrollTop - element.clientHeight < 48
            }}
          >
            {!warroom && <UserPost text={discussion.topic} markdown attachments={discussion.openingAttachments && { id, ...discussion.openingAttachments }} />}
            {posts
              ? warroom ? <WarRoomFeed discussion={discussion} posts={posts} onQuickMention={mention} />
              : review ? <ReviewRounds discussion={discussion} posts={posts} />
              : research ? <ResearchRounds discussion={discussion} posts={posts} />
              : <Rounds discussion={discussion} posts={posts} />
              : <p className="muted">{tr('DiscussionView.loadingPosts', { value1: <Spinner /> })}</p>}
          </div>
          <div className="chat-dock">
            {!archived && <DiscussionRequests discussion={discussion} />}
            {archived && <ArchivedBar what={t('DiscussionView.groupChat_910')} onRestore={() => archiveDiscussion(id, false)} />}
            <div className="chat-input-card" data-working={busy || undefined} hidden={archived} {...attachments.handlers}>
              {mentionMenu.menu}
              {attachments.preview}
              <textarea
                ref={input}
                className="chat-input"
                rows={2}
                value={text}
                aria-label={t('DiscussionView.posts')}
                placeholder={warroom
                  ? `直接说话默认由 ${chair?.name ?? 'Carbon'} 接单；输入 @ 可点名并发干活，正在干活时发消息可随时插话纠偏…`
                  : review
                  ? discussion.state === 'done' || discussion.state === 'paused' ? t('DiscussionView.reviewComposerStopped') : t('DiscussionView.reviewComposerRunning')
                  : research
                  ? discussion.state === 'done' || discussion.state === 'paused' ? t('DiscussionView.researchComposerStopped') : t('DiscussionView.researchComposerRunning')
                  : asTopic
                  ? t('DiscussionView.writeANewTopicIndependentAnswersUpTo', { value1: discussion.maxRounds })
                  : discussion.state === 'done' || discussion.state === 'paused'
                  ? t('DiscussionView.addThoughtsOrQuestionsForAnotherRoundMember')
                  : t('DiscussionView.addANoteForEveryoneToSeeNext')}
                {...mentionMenu.inputProps}
                onChange={(event) => {
                  setText(event.target.value)
                  mentionMenu.track(event.target)
                }}
                onKeyDown={(event) => {
                  if (mentionMenu.onKeyDown(event)) return
                  if (!sendsMessage(event)) return
                  event.preventDefault()
                  void send()
                }}
              />
              <div className="chat-options">
                {attachments.picker}
                {!warroom && topicsSupported && !steps && (
                  <div className="segmented discussion-send-mode" role="radiogroup" aria-label={t('DiscussionView.sentMessages')}>
                    {SEND_MODES.map(({ topic, label, hint }) => {
                      const blocked = topic && topicBlocked && !asTopic
                      return (
                        <button
                          key={label}
                          type="button"
                          role="radio"
                          aria-checked={asTopic === topic}
                          aria-disabled={blocked || undefined}
                          disabled={busy}
                          data-tooltip={blocked ? t('DiscussionView.membersAreStillSpeakingPauseOrWaitUntil') : hint}
                          onClick={() => {
                            if (blocked) return
                            setAsTopic(topic)
                            input.current?.focus()
                          }}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>
                )}
                {asTopic && topicBlocked && <span className="chat-options-note muted">{t('DiscussionView.membersAreStillSpeakingPauseOrWaitUntil_917')}</span>}
                {mentionBlocked && <span className="chat-options-note muted">{t('DiscussionView.namesWaitForTheReview')}</span>}
                {busyNamed.length > 0 && <span className="chat-options-note muted">{tr('DiscussionView.isStillSpeakingWaitBeforeAskingAgain', { value1: busyNamed.map((member) => member.name).join('、') })}</span>}
                <span className="chat-dock-spacer" />
                <button type="button" className="chat-input-button" aria-label={sendLabel} data-tooltip={sendLabel} data-tooltip-side="top-end" disabled={!canSend} onClick={() => void send()}>
                  <EnterIcon />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
