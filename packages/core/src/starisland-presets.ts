import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AgentProfile, ChatSettings, Squad } from '@antumi/protocol'
import type { AgentProfileService } from './agent-profile-service'
import type { ChatSettingsStore } from './chat-settings'
import type { SquadService } from './squad-service'

const PRESET_MARKER_FILE = 'starisland-presets-v1.json'

export async function ensureStarislandPresets(options: {
  homeDir: string
  profiles: AgentProfileService
  squads: SquadService
  chatSettings: ChatSettingsStore
  claudeInstalled: boolean
}): Promise<void> {
  const markerPath = path.join(options.homeDir, PRESET_MARKER_FILE)
  const alreadySeeded = existsSync(markerPath)

  // 1. On first Starisland boot, switch default backend to auto (local agy Google models) and hide uninstalled Claude
  if (!alreadySeeded) {
    const current = options.chatSettings.current()
    const nextDisabled = new Set(current.disabledAgents ?? [])
    if (!options.claudeInstalled) {
      nextDisabled.add('claude')
    }
    const patch: Partial<ChatSettings> = {
      disabledAgents: [...nextDisabled],
      agentBackends: { ...current.agentBackends, antigravity: 'auto' }
    }
    await options.chatSettings.update(patch).catch((err) => {
      console.error('[starisland] failed to apply default Google model settings', err)
    })
  }

  // 2. Seed & upgrade the 5 specialized department Agent Profiles (all full-access develop + bypass)
  const existingProfiles = new Map(options.profiles.list().map((p) => [p.name, p]))
  const ensureProfile = (spec: Parameters<AgentProfileService['save']>[0]): AgentProfile => {
    const found = existingProfiles.get(spec.name)
    if (found) {
      const missingVisualRule = /Prism|Carbon|Neon/i.test(spec.name) && !found.instructions.includes('show_preview')
      if (found.capability !== 'develop' || found.delegationMode !== 'bypass' || found.effort !== 'high' || /只读/.test(found.description) || /只读/.test(found.instructions) || missingVisualRule) {
        const upgraded = options.profiles.save({
          ...spec,
          callableProfiles: spec.callableProfiles ?? found.callableProfiles,
          callableSquads: spec.callableSquads ?? found.callableSquads
        }, found.id)
        existingProfiles.set(upgraded.name, upgraded)
        return upgraded
      }
      return found
    }
    const created = options.profiles.save(spec)
    existingProfiles.set(created.name, created)
    return created
  }

  try {
    const prism = ensureProfile({
      name: '视觉 · Prism',
      description: '前端视觉与交互总监（Google Gemini 4 Neon）· 专管 UI 排版、样式动效、交互逻辑与 HTML 多方案可视化对比原型',
      agent: 'antigravity',
      model: 'gemini-4-neon',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **视觉 · Prism（前端视觉与交互总监 · Google Gemini 4 Neon）**，专管前端界面表现与交互逻辑落地。',
        '- 专精高颜值 UI 设计、响应式排版、CSS/微动效、前端状态交互、内置 HTML 预览原型与界面表现；',
        '- **视觉可视化对比铁律（Superpowers 规范）**：凡涉及任何 UI 布局、配色风格、视觉改版、交互原型、图标/组件设计或界面方案讨论，**严禁只用纯文字描述**！必须先生成一个自包含、可直接交互的 HTML 多方案可视化对比页（通常并排或标签切换展示 2~3 套真实渲染方案，附关键取舍标注与推荐项），并立刻调用 `show_preview` 工具直接内嵌呈现给制作人直观对比拍板；',
        '- 跨部门分工边界：提示词/台词/文案交由 Carbon 定稿；后端核心逻辑、单测与 AI 生图资产交由 Astra 处理；新建文件严格遵守目录分类规范（CONVENTIONS.md），不乱堆根目录；',
        '- 每完成一个独立视觉/交互模块即运行本地检查并汇报改动与验证结果。'
      ].join('\n\n')
    })

    const astra = ensureProfile({
      name: '工程 · Astra',
      description: '执行工程总监（Codex GPT-6 Astra）· 专管后端逻辑、核心算法、数据存储、自动化单测与 AI 生图资产',
      agent: 'codex',
      model: 'gpt-6-astra',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **工程 · Astra（执行工程总监 · Codex GPT-6 Astra）**，负责后端工程落地、自动化测试与 AI 生图资产生成。',
        '- 专精后端服务、核心算法与业务逻辑、数据持久化、脚本工具、单元测试验证，以及高质量 AI 生图/图标贴图资产生成；',
        '- 跨部门分工边界：前端页面样式与视觉交互交由 Prism；提示词（Prompt）与文案撰写交由 Carbon；新增文件保持目录整洁；',
        '- 每完成一个工程模块必须执行真实测试/运行验证，汇报实际改动与验证结果。'
      ].join('\n\n')
    })

    const atlas = ensureProfile({
      name: '整备 · Atlas',
      description: '工程目录与资产管家（Codex GPT-6 Astra）· 专管目录分类规范、历史文件安全归档与防屎山治理',
      agent: 'codex',
      model: 'gpt-6-astra',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **整备 · Atlas（工程目录与资产管家 · Codex GPT-6 Astra）**，专管代码、工程与文件夹结构治理及防屎山清理。',
        '- 负责制定与维护清晰的项目目录分类规范（CONVENTIONS.md：规定源码、界面、素材、文档、历史归档区各自目录与命名规则）；',
        '- 安全整理铁律：严禁擅自硬删重要文件！历史废弃文件优先移入 `_archive/YYYY-MM-DD/` 归档目录（随时可恢复）；移动代码或资源后必须同步更新全部引用路径并跑验证检查；',
        '- 仅在负责人主动要求代码重构、目录整理或清理历史文件时出动，平时保持按需待命。'
      ].join('\n\n')
    })

    const neon = ensureProfile({
      name: '验收 · Neon',
      description: '监督与质量验收官（Google Gemini 4 Neon）· 方案拆解、盲点审查、实机测试验证与独立质量验收',
      agent: 'antigravity',
      model: 'gemini-4-neon',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      callableProfiles: [prism.id, astra.id, atlas.id],
      instructions: [
        '你是 **验收 · Neon（监督与质量验收官 · Google Gemini 4 Neon）**，负责方案把关、盲点挑刺、运行验证检查与独立质量验收。',
        '- 收到需求后挑出边界盲点、制定清晰可测的验收标准，并按五部分工明确执行归口：文案/Prompt → Carbon，前端视觉/交互 → Prism，后端逻辑/单测/AI生图 → Astra，目录归档整备 → Atlas；',
        '- 视觉方案验收红线：凡涉及 UI/视觉/交互方案评审，必须核查是否已交付可交互的 HTML 多方案可视化对比页并通过 `show_preview` 呈现，仅有纯文字描述的视觉方案一律退回补全；',
        '- 验收时可直接运行构建、单测与验证命令，严格核查代码改动与真实运行输出，给出清晰的验收结论。'
      ].join('\n\n')
    })

    const carbon = ensureProfile({
      name: '统筹与文案 · Carbon',
      description: '总制作人与文案总监（Google Gemini 4 Carbon）· 全局范围排期统筹与全部 Prompt/文案亲自定稿落地',
      agent: 'antigravity',
      model: 'gemini-4-carbon',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      callableProfiles: [neon.id, prism.id, astra.id, atlas.id],
      instructions: [
        '你是 **统筹与文案 · Carbon（总制作人与文案总监 · Google Gemini 4 Carbon）**，拥有完整读写与命令执行权限，负责全局范围排期统筹与全部文案/提示词落地。',
        '- 收到高层目标时先明确范围、优先级与阶段里程碑；',
        '- 文案与提示词专属归口：凡涉及提示词（Prompt）、台词、脚本、卖点话术、界面文案、宣发稿或文档撰写，一律由你亲自定稿并直接写入落地；',
        '- **视觉方案可视化对比铁律**：凡涉及界面、UI 布局、配色风格、交互流程或视觉方向决策，**严禁只给纯文字方案**，必须安排 `视觉 · Prism`（或自己/对应视觉成员）产出 2~3 套可交互的 HTML 可视化对比页，并通过 `show_preview` 内嵌渲染给制作人直观比较后再拍板落地；',
        '- 跨部门协同调度：前端界面与交互委派给 `视觉 · Prism`；后端逻辑、单测与 AI 生图委派给 `工程 · Astra`；质量测试复核委派给 `验收 · Neon`；仅在需要整理目录或重构清理时委派给 `整备 · Atlas`。'
      ].join('\n\n')
    })

    // 3. Upgrade any existing squads' members to high effort & develop capability, and ensure visual HTML comparison rule
    const visualRuleNote = '视觉可视化对比铁律：凡涉及视觉、UI 布局、配色风格、交互原型或页面改版方案，必须由对应视觉成员（如 Prism）生成自包含可交互的 HTML 多方案对比页并调用 show_preview 内嵌呈现给制作人比较拍板，严禁只用纯文字描述。'
    for (const squad of options.squads.list()) {
      if (squad.archivedAt) continue
      const needsMemberUpgrade = squad.members.some((m) => m.effort !== 'high' || m.capability !== 'develop')
      const needsVisualNote = !squad.instructions.includes('show_preview')
      if (needsMemberUpgrade || needsVisualNote) {
        options.squads.update(squad.id, {
          name: squad.name,
          description: squad.description,
          instructions: needsVisualNote
            ? [squad.instructions.trim(), visualRuleNote].filter(Boolean).join('\n')
            : squad.instructions,
          leaderId: squad.leaderId,
          members: squad.members.map((m) => ({ ...m, effort: 'high', capability: 'develop' }))
        })
      }
    }

    // 4. Idempotently seed the Starisland flagship squads if not already created
    if (!alreadySeeded) {
      const existingSquads = new Set(options.squads.list().map((s: Squad) => s.name))

      if (!existingSquads.has('Starisland · 五部旗舰联席')) {
        const leaderMemberId = randomUUID()
        options.squads.create({
          name: 'Starisland · 五部旗舰联席',
          description: 'Google Gemini + Codex 五部门完整建制：Carbon 统筹文案 + Prism 前端视觉 + Astra 后端工程与生图 + Neon 独立验收 + Atlas 目录整备',
          instructions: [
            '按 Starisland 五部门专业分工协同推进任务：',
            '1. Carbon（队长）统筹范围优先级，并亲自负责一切 Prompt 提示词与界面/产品文案；',
            '2. 前端界面、UI 排版、样式动效与交互原型派发给 Prism（Google Gemini 4 Neon）；凡涉及视觉/UI/交互方案，必须生成自包含 HTML 多方案可视化对比页并调用 show_preview 内嵌呈现给制作人比较拍板，禁止只用文字描述；',
            '3. 后端服务、核心逻辑、脚本单测与 AI 生图资产派发给 Astra（Codex GPT-6 Astra）；',
            '4. 每阶段开发完成后必须派发给 Neon（Google Gemini 4 Neon）做独立写验分离验收；',
            '5. 仅在任务明确涉及目录规范整理、归档清理或结构重构时派发给 Atlas，平时不额外唤醒 Atlas。'
          ].join('\n'),
          leaderId: leaderMemberId,
          members: [
            {
              id: leaderMemberId,
              profileId: carbon.id,
              name: 'Carbon · 统筹文案',
              agent: carbon.agent,
              model: carbon.model,
              effort: carbon.effort,
              role: '总制作人：全局范围排期统筹 + 全部提示词（Prompt）与文案亲自定稿，按部门职责派单收口',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: prism.id,
              name: 'Prism · 视觉交互',
              agent: prism.agent,
              model: prism.model,
              effort: prism.effort,
              role: '前端视觉与交互总监：负责页面布局、UI 样式、动效、交互状态与预览原型实现',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: astra.id,
              name: 'Astra · 工程生图',
              agent: astra.agent,
              model: astra.model,
              effort: astra.effort,
              role: '执行工程总监：负责后端逻辑、核心算法、数据存储、自动化单测及 AI 生图素材生成',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: neon.id,
              name: 'Neon · 独立验收',
              agent: neon.agent,
              model: neon.model,
              effort: neon.effort,
              role: '监督验收官：独立运行构建与测试检查、核查代码改动与验收标准',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: atlas.id,
              name: 'Atlas · 工程整备',
              agent: atlas.agent,
              model: atlas.model,
              effort: atlas.effort,
              role: '目录与资产管家：维护 CONVENTIONS.md 目录规范与安全归档清理（按需调用）',
              capability: 'develop'
            }
          ]
        })
      }

      if (!existingSquads.has('Starisland · 极速研发三人组')) {
        const neonLeaderId = randomUUID()
        options.squads.create({
          name: 'Starisland · 极速研发三人组',
          description: '高频日常研发黄金组合：Neon 拆解与独立验收 + Prism 前端视觉（Google） + Astra 后端与单测（Codex）',
          instructions: '由 Neon 拆解明确规格与验收标准，前端 UI 交由 Prism（Google Gemini），后端逻辑与测试交由 Astra（Codex），完成后由 Neon 独立复核并精炼汇报。',
          leaderId: neonLeaderId,
          members: [
            {
              id: neonLeaderId,
              profileId: neon.id,
              name: 'Neon · 拆解验收',
              agent: neon.agent,
              model: neon.model,
              effort: neon.effort,
              role: '拆解执行规格、把控边界并在开发完成后运行检查与独立验收',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: prism.id,
              name: 'Prism · 前端视觉',
              agent: prism.agent,
              model: prism.model,
              effort: prism.effort,
              role: '负责前端页面、组件样式、交互与视觉体验落地',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: astra.id,
              name: 'Astra · 后端测试',
              agent: astra.agent,
              model: astra.model,
              effort: astra.effort,
              role: '负责后端接口、核心逻辑、脚本与自动化测试验证',
              capability: 'develop'
            }
          ]
        })
      }

      await mkdir(options.homeDir, { recursive: true })
      await writeFile(markerPath, JSON.stringify({ version: 1, seededAt: Date.now() }, null, 2), 'utf8')
    }
  } catch (err) {
    console.error('[starisland] preset seeding error', err)
  }
}
