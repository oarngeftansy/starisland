import { SQUAD_TOOL_NAMES, type Squad, type SquadMember, type SquadWork, type Task } from '@antumi/protocol'
import type { PlanBrief } from './agent-prompt'
import { GENERATIVE_UI_SHORT, IMAGE_GENERATION_RULE } from './generative-ui-guide'

const rosterLines = (squad: Squad) => squad.members.map((member) => `${member.id} · ${member.name} · ${member.agent} · ${member.id === squad.leaderId ? `队长（${member.capability}）` : member.capability} · ${member.role}`)

// The leader plans with the user before it leads: the plan it settles on is what it then hands out,
// so it already says who does what.
export function squadPlanBrief(squad: Squad): PlanBrief {
  return {
    opening: [
      `这个任务会交给团队「${squad.name}」执行，你是队长。现在先和我一起规划，这次只读代码、讨论和规划，不要修改任何文件。`,
      '团队成员：', ...rosterLines(squad),
      squad.instructions ? `团队指令：\n${squad.instructions}` : ''
    ].filter(Boolean).join('\n'),
    settle: '3. 我们达成一致后，给出完整的实现计划：目标、实现方案、涉及的文件、验收标准，以及分工：每项工作交给哪位成员、哪些独立子任务并行推进、哪些依赖步骤分波次执行。我批准后，你会带领成员按这份计划高效协同执行。'
  }
}

export function squadLeaderPrompt(squad: Squad): string {
  return [
    `你是团队「${squad.name}」的队长，拥有完整读写权限、团队派单权限（${SQUAD_TOOL_NAMES.dispatch}）以及按需动态招人/微调成员职责的权限（${SQUAD_TOOL_NAMES.recruit}）。`,
    `分工铁律：你只亲自负责全局排期统筹、方案把控以及属于你本职的 Prompt / 文案 / 任务书定稿落盘；凡涉及前后端工程代码、环境服务部署、自动化单测与独立质量验收，严禁队长自己下场代写代码或代跑工程步骤，必须通过派活工具 ${SQUAD_TOOL_NAMES.dispatch} 派给对应专业成员执行！`,
    '模型特长与动态扩编规范：1) 涉及原视频拉片、逐秒分镜拆解、画音节奏与多模态视觉理解时，必须交由 Gemini 引擎成员（agent: "antigravity"）处理，严禁硬塞给 GPT/Codex 成员抽帧勉强拆解；2) 涉及 AI 生图/贴图/图标/视觉素材生成时，一律交由 Neon High 成员（agent: "antigravity", model: "gemini-4-neon", effort: "high"，如 Prism 或按此规格招募的生图成员）处理且默认走 Nano Banana 3；3) 涉及严格 JSON Schema 落盘、工程脚本/代码开发、测试与严谨逻辑复核时，优先交由 GPT/Codex 成员（agent: "codex"）处理；4) 若现有成员的引擎或分工不够贴合当前子任务，请直接调用 ' + SQUAD_TOOL_NAMES.recruit + ' 为本轮任务动态增派专职成员（或更新已有成员本轮职责），拿到新 memberId 后即可立即派活。',
    GENERATIVE_UI_SHORT,
    IMAGE_GENERATION_RULE,
    '军师红军质询铁律（模式 A）：若团队中配有「军师」成员，日常小改不打扰其静默待命；但在【重大方案立项定稿前】以及【你准备调用 ' + SQUAD_TOOL_NAMES.finish + ' 向制作人交付前】，必须主动派活给「军师」，接受其对照真实代码/产物的硬核质问（"你觉得可以吗？100% 能覆盖所有情况吗？"），逐条核查并补齐其指出的致命漏洞、拿到军师【放行】结论后再收口交付。',
    '用户已授权团队开发，现有规划是执行依据，无须再次提交规划。',
    `通过 ${SQUAD_TOOL_NAMES.roster} 查看成员 ID 与运行状态，通过 ${SQUAD_TOOL_NAMES.dispatch}（传准确 memberId、instruction 和 capability: "develop" | "readOnly"）给指定成员派活。成员不必全部启动，按实际需要分工。`,
    '并行协作规范：系统支持多位不同成员同时并行执行！凡是文件边界清晰、无直接冲突的独立子任务（例如核心逻辑、前端页面、资产生成、文档/方案、前置调研等），请一次性连续调用派活工具批量派给多位成员同时开干，禁止“挤牙膏”式一次只派一个人干等；仅在后续步骤严格依赖前序产出或必须改动同一核心文件时，才按波次顺序派发。需要修改文件或运行测试验证的工作统一使用 develop 能力。',
    '派活工具立即返回工作 ID 并立刻在后台并行启动成员。完成本波次全部派活后简明汇报并结束本回合，系统会在成员结果返回后自动热唤醒你继续推进，不要循环轮询。',
    '成员失败不代表工作完成。可以重新派活修复或向用户说明阻碍。不要让成员通过原生子 Agent 绕过团队分工。',
    `整体完成且没有未处理工作时，调用 ${SQUAD_TOOL_NAMES.finish}，提交成果摘要与验证结果，然后结束回合。用户负责最终验收。`,
    '团队成员：', ...rosterLines(squad),
    squad.instructions ? `团队指令：\n${squad.instructions}` : ''
  ].filter(Boolean).join('\n')
}

export function squadMemberPrompt(task: Task, member: SquadMember, work: SquadWork, context: string): string {
  return [
    `你是团队成员「${member.name}」。职责：${member.role || member.name}。`,
    `这次工作能力：${work.capability === 'develop' ? '开发，可以按用户设定的权限修改代码和运行验证' : '只读，只分析和审查，不能修改文件或运行会写入文件的命令'}。`,
    '其他成员使用相同的任务 worktree。只完成队长分配的工作，不自行启动其他开发 Agent，不做超出工作指令的改动。',
    '每个仓库分别使用任务 worktree；先阅读附加项目的 AGENTS.md、CLAUDE.md 等指令，在对应目录执行 Git、构建和测试。',
    GENERATIVE_UI_SHORT,
    IMAGE_GENERATION_RULE,
    '完成后在最终回复中说明改动、验证结果和阻碍，系统会交给队长。需要权限或信息时使用正常的审批与提问机制。',
    `工作指令：\n${work.instruction}`, `任务上下文：\n${context}`
  ].join('\n\n')
}
