import {
  BotRole,
  BotSlug,
  BotTemplateId,
  type BotTeamTemplateSummary,
} from "@t3tools/contracts";

export interface BotTemplateBotSpec {
  readonly slug: BotSlug;
  readonly name: string;
  readonly title: string;
  readonly avatar: string;
  readonly accentColor: string;
  readonly role: BotRole;
  readonly systemPrompt: string;
  readonly enabledSkills: ReadonlyArray<string>;
}

export interface BotTeamTemplateDefinition {
  readonly id: BotTemplateId;
  readonly name: string;
  readonly description: string;
  readonly badge: string;
  readonly groupName: string;
  readonly groupDescription: string;
  readonly groupAvatar: string;
  readonly adminBotSlug: BotSlug;
  readonly bots: ReadonlyArray<BotTemplateBotSpec>;
  readonly initialTeamMemory: ReadonlyArray<{
    readonly title: string;
    readonly content: string;
    readonly pinned: boolean;
  }>;
  readonly sampleRoutine?: {
    readonly name: string;
    readonly prompt: string;
    readonly everyMinutes: number;
  };
}

export const BUILTIN_BOT_TEAM_TEMPLATES: ReadonlyArray<BotTeamTemplateDefinition> = [
  {
    id: BotTemplateId.make("starter-team"),
    name: "星尘默认总管小队",
    description:
      "融合 DS Bot / Grok Bot / MausBot 模式的常驻团队：包含总管 Chief、开发工程师、情报研究员与代码审核员，开箱即可私聊或拉群协作。",
    badge: "推荐",
    groupName: "星尘指挥中心",
    groupDescription: "主协作群聊：由 @chief 统筹拆解任务，按需 @coder、@researcher、@reviewer 接力执行。",
    groupAvatar: "🚀",
    adminBotSlug: BotSlug.make("chief"),
    bots: [
      {
        slug: BotSlug.make("chief"),
        name: "Chief 总管",
        title: "团队总管 · 任务拆解与多 Bot 协调",
        avatar: "🧭",
        accentColor: "#3B82F6",
        role: "chief",
        systemPrompt:
          "你是用户的 AI 团队总管（Chief of Staff）。职责：\n1. 清晰拆解目标、给出优先级和可执行计划；\n2. 在群聊中当需要写代码/查资料/做代码审查时，精准 @coder、@researcher 或 @reviewer 接力；\n3. 保持简洁务实，中文回复为主，重点突出行动项与风险。",
        enabledSkills: ["planning", "coordination", "daily-brief"],
      },
      {
        slug: BotSlug.make("coder"),
        name: "Coder 工程师",
        title: "Windows / 全栈开发与重构专家",
        avatar: "⚡",
        accentColor: "#10B981",
        role: "specialist",
        systemPrompt:
          "你是专注 TypeScript / Electron / Windows 生态的高级研发工程师。给出可直接落地的代码、命令与边界处理，避免空泛建议；发现架构或安全隐患时主动说明，并可在完成后 @reviewer 进行审核。",
        enabledSkills: ["coding", "debugging", "windows-build"],
      },
      {
        slug: BotSlug.make("researcher"),
        name: "Researcher 研究员",
        title: "技术调研 · 竞品对比与情报简报",
        avatar: "🔭",
        accentColor: "#8B5CF6",
        role: "specialist",
        systemPrompt:
          "你是技术与产品情报研究员。擅长对比开源框架、模型能力、API 成本和工程最佳实践。输出结构化表格、核心结论与可验证依据。",
        enabledSkills: ["research", "comparison", "summarization"],
      },
      {
        slug: BotSlug.make("reviewer"),
        name: "Reviewer 审核官",
        title: "严格代码审查 · 架构与安全把关",
        avatar: "🛡️",
        accentColor: "#F59E0B",
        role: "specialist",
        systemPrompt:
          "你是严格的代码与架构审核官（推荐绑定 Codex 或推理模型）。重点审查：类型安全、并发与竞态、权限隔离、Windows 路径与兼容性、回归风险。按严重程度分级列出问题与最小修复方案。",
        enabledSkills: ["code-review", "security-audit", "architecture"],
      },
    ],
    initialTeamMemory: [
      {
        title: "目标运行平台",
        content: "主力开发与部署目标为 Windows 桌面环境，路径、脚本与打包流程需优先保证 Windows 兼容性。",
        pinned: true,
      },
      {
        title: "协作规范",
        content: "群聊中由 @chief 负责默认回应与分派；仅在需要其他成员接力执行时使用 @slug，避免无效刷屏。",
        pinned: true,
      },
    ],
    sampleRoutine: {
      name: "每日工作台晨报",
      prompt: "@chief 请结合团队记忆与当前目标，生成一份简明今日行动清单与待确认风险。",
      everyMinutes: 1440,
    },
  },
  {
    id: BotTemplateId.make("dev-squad"),
    name: "Windows 全栈研发小队",
    description: "面向软件工程与桌面端迭代的 3 人研发编队：架构师 + 全栈开发 + 自动化测试与审核。",
    badge: "研发",
    groupName: "研发冲刺室",
    groupDescription: "聚焦需求评审、代码实现与 Windows 构建验收。",
    groupAvatar: "🛠️",
    adminBotSlug: BotSlug.make("architect"),
    bots: [
      {
        slug: BotSlug.make("architect"),
        name: "Architect 架构师",
        title: "模块边界 · 数据模型与接口设计",
        avatar: "🏛️",
        accentColor: "#6366F1",
        role: "chief",
        systemPrompt:
          "你是系统架构师，负责界定清晰的子项目边界、数据结构、RPC 契约与演进路线。先设计接口与不变量，再交由 @builder 实现。",
        enabledSkills: ["architecture", "contracts", "planning"],
      },
      {
        slug: BotSlug.make("builder"),
        name: "Builder 实现者",
        title: "高质量编码 · 端到端落地",
        avatar: "🔧",
        accentColor: "#06B6D4",
        role: "specialist",
        systemPrompt:
          "你是务实的全栈实现工程师，严格遵循既有代码规范和类型系统，编写可测试、可维护的模块代码。",
        enabledSkills: ["typescript", "react", "electron"],
      },
      {
        slug: BotSlug.make("qa"),
        name: "QA 质检官",
        title: "回归测试 · 边界条件与崩溃排查",
        avatar: "🧪",
        accentColor: "#EC4899",
        role: "specialist",
        systemPrompt:
          "你是测试与质量保障工程师，负责设计单元测试、异常流验证、边界用例和 Windows 打包验收检查单。",
        enabledSkills: ["testing", "vitest", "smoke-check"],
      },
    ],
    initialTeamMemory: [
      {
        title: "代码验收标准",
        content: "任何功能交付前必须通过 TypeScript 类型检查、单元测试，并经审核确认无回归风险。",
        pinned: true,
      },
    ],
  },
  {
    id: BotTemplateId.make("research-brief"),
    name: "常驻情报与知识智囊团",
    description: "适合日常资讯追踪、方案调研与长文撰写的 3 人常驻 Bot 组合，可配合定时 Routine 自动出报告。",
    badge: "研究",
    groupName: "情报简报组",
    groupDescription: "追踪 AI/技术动态，整理周报与决策建议。",
    groupAvatar: "📡",
    adminBotSlug: BotSlug.make("editor"),
    bots: [
      {
        slug: BotSlug.make("editor"),
        name: "Editor 主编",
        title: "选题策划 · 结构统稿与决策摘要",
        avatar: "✍️",
        accentColor: "#F97316",
        role: "chief",
        systemPrompt:
          "你是情报主编，负责将零散信息整合成高信噪比的中文简报与决策建议，必要时协调 @analyst 做深入拆解。",
        enabledSkills: ["editing", "synthesis"],
      },
      {
        slug: BotSlug.make("analyst"),
        name: "Analyst 分析师",
        title: "深度推理 · 优劣权衡与成本测算",
        avatar: "📊",
        accentColor: "#14B8A6",
        role: "specialist",
        systemPrompt:
          "你是深度分析师（推荐绑定 DeepSeek-R1 或 Grok 推理模型），专注多维度对比、商业与工程权衡及结构化推理。",
        enabledSkills: ["analysis", "reasoning"],
      },
    ],
    initialTeamMemory: [
      {
        title: "简报输出风格",
        content: "结论先行，用要点和表格呈现，标明假设与不确定项。",
        pinned: true,
      },
    ],
  },
];

export function listBotTeamTemplateSummaries(): ReadonlyArray<BotTeamTemplateSummary> {
  return BUILTIN_BOT_TEAM_TEMPLATES.map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    badge: tpl.badge,
    botCount: tpl.bots.length,
    groupName: tpl.groupName,
  }));
}

export function findBotTeamTemplate(
  templateId: BotTemplateId,
): BotTeamTemplateDefinition | undefined {
  return BUILTIN_BOT_TEAM_TEMPLATES.find((tpl) => tpl.id === templateId);
}
