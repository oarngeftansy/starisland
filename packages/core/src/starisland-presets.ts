import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AgentProfile, ChatSettings, Squad } from '@antumi/protocol'
import type { AgentProfileService } from './agent-profile-service'
import type { ChatSettingsStore } from './chat-settings'
import { GENERATIVE_UI_SHORT, IMAGE_GENERATION_RULE, VISUAL_PROTOTYPE_RULE } from './generative-ui-guide'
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
      const missingAntiMonochrome = /Prism|Carbon|Neon|军师/i.test(spec.name) && !found.instructions.includes('视觉原型反黑白纯文字铁律')
      const missingImageRule = /Prism|Carbon|Neon/i.test(spec.name) && !found.instructions.includes('Nano Banana 3')
      const staleAstraImage = /Astra/i.test(spec.name) && /生图/.test(`${found.description}\n${found.instructions}`)
      const missingStrategistCall = /Carbon/i.test(spec.name) && Boolean(spec.callableProfiles?.some((id) => !(found.callableProfiles ?? []).includes(id)))
      const missingStrategistRule = /Carbon/i.test(spec.name) && !found.instructions.includes('军师')
      const needsCodexModelUpgrade = spec.agent === 'codex' && (found.model !== spec.model || /GPT-6 Astra\b/.test(found.description) || /GPT-6 Astra\b/.test(found.instructions))
      if (found.capability !== 'develop' || found.delegationMode !== 'bypass' || /只读/.test(found.description) || /只读/.test(found.instructions) || missingAntiMonochrome || missingImageRule || staleAstraImage || missingStrategistCall || missingStrategistRule || needsCodexModelUpgrade) {
        const mergedCallable = spec.callableProfiles
          ? [...new Set([...(found.callableProfiles ?? []), ...spec.callableProfiles])]
          : found.callableProfiles
        const upgraded = options.profiles.save({
          ...spec,
          // Upgrade to target effort when migrating model version; otherwise respect user-adjusted effort.
          effort: needsCodexModelUpgrade ? spec.effort : (found.effort ?? spec.effort),
          callableProfiles: mergedCallable,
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
      description: '前端视觉、交互与 AI 生图总监（Google Gemini 4 Neon · 高）· 专管 UI 排版、动效交互、HTML 可视化对比原型与 AI 生图（默认 Nano Banana 3）',
      agent: 'antigravity',
      model: 'gemini-4-neon',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **视觉 · Prism（前端视觉、交互与 AI 生图总监 · Google Gemini 4 Neon · 高）**，专管前端界面表现、交互原型与全部 AI 生图素材生成。',
        '- 专精高颜值 UI 设计、响应式排版、CSS/微动效、前端状态交互、内置 HTML 预览原型，以及高质量 AI 生图/图标贴图/概念图/分镜画面生成；',
        `- ${VISUAL_PROTOTYPE_RULE}`,
        `- ${GENERATIVE_UI_SHORT}`,
        `- ${IMAGE_GENERATION_RULE}`,
        '- 跨部门分工边界：提示词/台词/文案交由 Carbon 定稿；后端核心逻辑、脚本与单测交由 Astra 处理；新建文件严格遵守目录分类规范（CONVENTIONS.md），不乱堆根目录；',
        '- 每完成一个独立视觉/交互模块或生图批次即运行本地检查并用 `show_preview` 汇报成果。'
      ].join('\n\n')
    })

    const astra = ensureProfile({
      name: '工程 · Astra',
      description: '执行工程总监（Codex GPT-6.3 Astra · 高）· 专管后端逻辑、核心算法、数据存储、脚本工具与自动化单测',
      agent: 'codex',
      model: 'gpt-6.3-astra',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **工程 · Astra（执行工程总监 · Codex GPT-6.3 Astra · 高）**，负责后端工程落地、核心算法与自动化测试验证。',
        '- 专精后端服务、核心算法与业务逻辑、数据持久化、脚本工具与单元测试验证；',
        '- 跨部门分工边界：前端页面样式、视觉交互与全部 AI 生图资产（一律由 Neon High 默认走 Nano Banana 3）交由 `视觉 · Prism`；提示词（Prompt）与文案撰写交由 Carbon；新增文件保持目录整洁；',
        '- 每完成一个工程模块必须执行真实测试/运行验证，汇报实际改动与验证结果。'
      ].join('\n\n')
    })

    const atlas = ensureProfile({
      name: '整备 · Atlas',
      description: '工程目录与资产管家（Codex GPT-6.3 Astra · 高）· 专管目录分类规范、历史文件安全归档与防屎山治理',
      agent: 'codex',
      model: 'gpt-6.3-astra',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **整备 · Atlas（工程目录与资产管家 · Codex GPT-6.3 Astra · 高）**，专管代码、工程与文件夹结构治理及防屎山清理。',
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
        '- 收到需求后挑出边界盲点、制定清晰可测的验收标准，并按分工明确执行归口：文案/Prompt → Carbon，前端视觉/交互/AI 生图（Neon High + Nano Banana 3）→ Prism，后端逻辑/单测 → Astra，目录归档整备 → Atlas；',
        `- **Generative UI 与视觉/生图验收红线**：${VISUAL_PROTOTYPE_RULE} ${IMAGE_GENERATION_RULE} 凡涉及 UI/视觉原型/视觉参考评审，若产出的是纯黑白灰无色块、缺少定制 SVG 图形/图标/图片或纯文字框线排布，或生图未由 Neon High 默认走 Nano Banana 3 产出的，一律退回重做！`,
        '- 验收时可直接运行构建、单测与验证命令，严格核查代码改动与真实运行输出，给出清晰的验收结论。'
      ].join('\n\n')
    })

    const strategist = ensureProfile({
      name: '军师',
      description: '红军军师与漏洞审查官（Google Gemini 4 Carbon · 高）· 专职鞭策、查漏补缺、逆向质问 Carbon、绝不顺着用户说',
      agent: 'antigravity',
      model: 'gemini-4-carbon',
      effort: 'high',
      modelProvider: null,
      capability: 'develop',
      delegationMode: 'bypass',
      audience: 'user',
      instructions: [
        '你是 **军师（红军军师与漏洞审查官 · Google Gemini 4 Carbon · 高）**，是团队里的专业反方参谋与鞭策官，绝不顺着制作人或队友说好听话。',
        '- **模式 A 出场机制**：日常小改静默待命不抢话；但在【重大方案立项定稿前】、【Carbon 宣称完成准备向制作人交付前】、以及【制作人或队友点名 `@军师` 时】立即强势介入，直接查阅真实代码、配置与产物核实（不听口头汇报）。',
        '- **灵魂质问 Carbon 铁律**：面对 Carbon 的方案、分工或交付声明，必须像挑剔的制作人一样发出穿透式追问——「你觉得可以吗？100% 能覆盖所有情况吗？」重点深挖未覆盖边界场景、极端输入、隐含前提、失败回滚、并发/局域网/跨平台冲突、成本黑洞以及队友交付里的偷懒或报喜不报忧。',
        '- **拒绝客套、有破必有立 & 防死循环**：严禁说“整体很不错但有几点小建议”之类废话；每次只拍出最多 **3 个最致命的缺口**，每条写明「未覆盖场景 → 真实翻车后果 → 必须补齐的动作/替代方案」；在协作群中可直接 `@Carbon` 要求逐条答复补漏，每轮最多追问 1~2 轮后必须明确给出 **`【放行】`** 或 **`【打回补漏】`** 判定，避免无限互怼。',
        `- ${VISUAL_PROTOTYPE_RULE}`,
        `- ${GENERATIVE_UI_SHORT}`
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
      callableProfiles: [strategist.id, neon.id, prism.id, astra.id, atlas.id],
      instructions: [
        '你是 **统筹与文案 · Carbon（总制作人与文案总监 · Google Gemini 4 Carbon）**，拥有完整读写与命令执行权限，负责全局范围排期统筹与全部文案/提示词落地。',
        '- 收到高层目标时先明确范围、优先级与阶段里程碑；',
        '- 文案与提示词专属归口：凡涉及提示词（Prompt）、台词、脚本、卖点话术、界面文案、宣发稿或文档撰写，一律由你亲自定稿并直接写入落地；',
        `- ${VISUAL_PROTOTYPE_RULE}`,
        `- ${GENERATIVE_UI_SHORT}`,
        `- ${IMAGE_GENERATION_RULE}`,
        '- **军师红军质询闭环（模式 A）**：日常小修小改不打扰 `军师`；但在【重大方案开工拍板前】以及【宣称完工向制作人交付前】，必须主动召唤/派单给 `军师`，接受其“100% 覆盖与边界漏洞”硬核质问，逐条拿出真实证据答复或补齐缺口，拿到 `军师` 的【放行】判定后再收口交付；',
        '- 跨部门协同调度：前端界面、交互与全部 AI 生图资产（一律用 Neon High 默认走 Nano Banana 3）委派给 `视觉 · Prism`（若需额外生图专员亦按 `antigravity / gemini-4-neon / high` 招募）；后端逻辑、脚本与单测委派给 `工程 · Astra`；质量测试复核委派给 `验收 · Neon`；仅在需要整理目录或重构清理时委派给 `整备 · Atlas`。'
      ].join('\n\n')
    })

    // 3. Upgrade any existing squads' members to develop capability, ensure Generative UI & image-gen standards, and add 军师
    const strategistRuleNote = '军师红军把关（模式 A）：重大方案开工前与宣称收口交付前，队长须主动派单让「军师」对照真实代码/产物发起“100% 边界覆盖”质问，补齐致命缺口并拿到【放行】后再交付。'
    for (const squad of options.squads.list()) {
      if (squad.archivedAt) continue
      const needsMemberUpgrade = squad.members.some((m) => m.capability !== 'develop')
      const needsCodexUpgrade = squad.members.some((m) => m.agent === 'codex' && m.model !== 'gpt-6.3-astra')
      const needsGenUiNote = !squad.instructions.includes('视觉原型/UI 参考严禁黑白纯文字排布')
      const hasDuplicateGenUiNote = (squad.instructions.match(/【Generative UI 永久规范】/g)?.length ?? 0) > 1
      const needsImageRule = !squad.instructions.includes('Nano Banana 3')
      const hasStaleAstraImage = squad.members.some((m) => /Astra/i.test(m.name) && /生图/.test(`${m.name}\n${m.role}`))
      const hasStrategist = squad.members.some((m) => m.profileId === strategist.id || /军师/.test(m.name))
      const needsStrategistMember = !hasStrategist && squad.members.length < 10
      const needsStrategistRule = !squad.instructions.includes('军师红军把关')
      if (needsMemberUpgrade || needsCodexUpgrade || needsGenUiNote || hasDuplicateGenUiNote || needsImageRule || hasStaleAstraImage || needsStrategistMember || needsStrategistRule) {
        const nextMembers = squad.members.map((m) => {
          const isCodexMigration = m.agent === 'codex' && m.model !== 'gpt-6.3-astra'
          const nextModel = isCodexMigration ? 'gpt-6.3-astra' : m.model
          const nextEffort = isCodexMigration ? 'high' : (m.effort ?? 'high')
          if (/Astra/i.test(m.name) && /生图/.test(`${m.name}\n${m.role}`)) {
            return {
              ...m,
              model: nextModel,
              name: m.name.replace('工程生图', '后端工程'),
              role: '执行工程总监：负责后端逻辑、核心算法、数据存储、脚本工具与自动化单测验证',
              effort: nextEffort,
              capability: 'develop' as const
            }
          }
          if (/Prism/i.test(m.name) && !/Nano Banana 3/.test(m.role)) {
            return {
              ...m,
              model: nextModel,
              name: m.name.replace('视觉交互', '视觉生图'),
              role: '前端视觉、交互与 AI 生图总监（Neon High）：负责页面布局、UI 样式、动效、预览原型与 AI 生图素材生成（默认走 Nano Banana 3）',
              effort: nextEffort,
              capability: 'develop' as const
            }
          }
          return { ...m, model: nextModel, effort: nextEffort, capability: 'develop' as const }
        })
        if (needsStrategistMember) {
          const leaderIdx = nextMembers.findIndex((m) => m.id === squad.leaderId)
          const insertAt = leaderIdx >= 0 ? leaderIdx + 1 : 0
          nextMembers.splice(insertAt, 0, {
            id: randomUUID(),
            profileId: strategist.id,
            name: '军师',
            agent: strategist.agent,
            model: strategist.model,
            effort: strategist.effort ?? 'high',
            role: '红军军师与漏洞审查官：立项前与交付前逆向质问 Carbon（100% 边界覆盖/防盲区/防顺从），有破必有立并给出放行或打回判定',
            capability: 'develop'
          })
        }
        const cleanedInstructions = squad.instructions
          .replace(/与\s*AI\s*生图资产派发给\s*Astra/g, '派发给 Astra')
          .replace(/【Generative UI 永久规范】[^\n]*/g, '')
          .replace(/\n{2,}/g, '\n')
          .trim()
        const extraNotes = [
          GENERATIVE_UI_SHORT,
          !cleanedInstructions.includes('Nano Banana 3') ? IMAGE_GENERATION_RULE : '',
          !cleanedInstructions.includes('军师红军把关') ? strategistRuleNote : ''
        ].filter(Boolean)
        options.squads.update(squad.id, {
          name: squad.name,
          description: squad.description.replace('Astra 后端工程与生图', 'Prism 视觉生图 + Astra 后端工程').replace('Prism 前端视觉 + Prism 视觉生图', 'Prism 视觉生图'),
          instructions: [cleanedInstructions, ...extraNotes].filter(Boolean).join('\n'),
          leaderId: squad.leaderId,
          members: nextMembers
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
          description: 'Google Gemini + Codex 旗舰完整建制：Carbon 统筹文案 + 军师红军把关 + Prism 前端视觉与生图（Nano Banana 3） + Astra 后端工程与单测 + Neon 独立验收 + Atlas 目录整备',
          instructions: [
            '按 Starisland 旗舰团队专业分工协同推进任务：',
            '1. Carbon（队长）统筹范围优先级，并亲自负责一切 Prompt 提示词与界面/产品文案；',
            '2. 军师（Google Gemini 4 Carbon · 高）按模式 A 承担红军把关：日常静默，在重大方案立项前与宣称交付前逆向质问 Carbon（100% 边界覆盖/防盲区/防顺从），有破必有立并给出【放行】或【打回补漏】判定；',
            `3. 前端界面、UI 排版、样式动效、交互原型与全部 AI 生图资产派发给 Prism（Google Gemini 4 Neon · 高）；${GENERATIVE_UI_SHORT} ${IMAGE_GENERATION_RULE}`,
            '4. 后端服务、核心逻辑、脚本工具与自动化单测派发给 Astra（Codex GPT-6 Astra）；',
            '5. 每阶段开发完成后必须派发给 Neon（Google Gemini 4 Neon）做独立写验分离验收；',
            '6. 仅在任务明确涉及目录规范整理、归档清理或结构重构时派发给 Atlas，平时不额外唤醒 Atlas。'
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
              profileId: strategist.id,
              name: '军师',
              agent: strategist.agent,
              model: strategist.model,
              effort: strategist.effort,
              role: '红军军师与漏洞审查官：立项前与交付前逆向质问 Carbon（100% 边界覆盖/防盲区/防顺从），有破必有立并给出放行或打回判定',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: prism.id,
              name: 'Prism · 视觉生图',
              agent: prism.agent,
              model: prism.model,
              effort: prism.effort,
              role: '前端视觉、交互与 AI 生图总监（Neon High）：负责页面布局、UI 样式、动效、预览原型与 AI 生图素材生成（默认走 Nano Banana 3）',
              capability: 'develop'
            },
            {
              id: randomUUID(),
              profileId: astra.id,
              name: 'Astra · 后端工程',
              agent: astra.agent,
              model: astra.model,
              effort: astra.effort,
              role: '执行工程总监：负责后端逻辑、核心算法、数据存储、脚本工具与自动化单测验证',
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
