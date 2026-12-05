// src/ui/contracts.ts
// 严禁在 src/ui/ 正式组件内引入 Phaser、fetch 或维护游戏逻辑倒计时。
// 所有状态由引擎通过 Props 注入，所有操作通过回调函数上抛。

export interface InventoryItemView {
  itemId: string;
  name: string;
  patternMark: string;      // 如 "水纹签" / "云纹签"
  serialCode: string;       // 如 "甲-04"
  kind: 'RECEIPT' | 'TEA_PACK' | 'BASKET' | 'OTHER';
  isEquipped?: boolean;
}

export interface ActiveLawView {
  instanceId: string;
  title: string;
  targetName: string;       // 如 "库门 A" / "短桥"
  remainingSec: number | null; // null 表示直到手动解除
  summary: string;
}

export interface LawTemplateView {
  templateId: string;
  revision: number;
  title: string;
  domainLabel: string;
}

export interface LawQuoteEchoView {
  castRequestId: string;    // 幂等请求号，防止双击重复扣费
  templateTitle: string;
  targetName: string;
  triggerDesc: string;
  effectDesc: string;
  durationDesc: string;
  dispelDesc: string;
  priorityNote?: string;    // 如 "若存在封门令，封锁优先"
  costSeals: number;
  canAfford: boolean;
}

export interface CachedSkillView {
  skillId: string;
  displayName: string;
  hotkey?: string;
}

export interface WorldFeedbackToast {
  id: string;
  speaker?: string;         // 如 "核验员" / "船工" / "系统"
  message: string;
  tone: 'INFO' | 'SUCCESS' | 'REJECT' | 'WARNING';
}

// 1. 顶部与底部常驻 HUD
export interface HudOverlayProps {
  groupMode: 'CONTROL' | 'EXPERIMENTAL';
  roundNumber: 1 | 2;
  remainingRoundSec: number;
  objectiveText: string;            // 如 "取水纹签茶包交回船边"
  completedPathsCount: number;      // 本轮已达成不同取货方式数
  sealsRemaining: number;           // 剩余印记（如 4）
  sealsMax: number;
  isOfflineDegraded: boolean;       // 断网冻结编译提示
  inventory: InventoryItemView[];
  activeLaws: ActiveLawView[];
  feedbackToast: WorldFeedbackToast | null;
  onDispelLaw: (instanceId: string) => void;
  onSelectItem: (itemId: string) => void;
  onResetAttempt: () => void;       // 开启新 attemptId 重试本轮
  onExportLogs: () => void;         // 导出世界事件与审计日志
}

// 2. 轨一：右键点选物件弹出的极简行动条（仅实验组可见）
export interface ContextActionBarProps {
  visible: boolean;
  anchorScreenPos: { x: number; y: number };
  targetName: string;
  targetTags: string[];
  cachedSkillsForTarget: CachedSkillView[];
  isCompiling: boolean;
  pendingClarification?: {          // 如 "敲罐引开他再拿茶" -> 回显第一步确认
    suggestedStepText: string;
  } | null;
  errorMessage?: string | null;
  onSubmitFreeInput: (rawText: string) => void;
  onConfirmClarification: () => void;
  onTriggerCachedSkill: (skillId: string) => void;
  onClose: () => void;
}

// 3. 轨二：栈规牌法则起草与生效前回显确认弹窗（仅实验组可见）
export interface LawPlaqueModalProps {
  visible: boolean;
  sealsRemaining: number;
  availableTargets: Array<{ id: string; name: string; domainLabel: string }>;
  selectedTargetId: string;
  savedTemplates: LawTemplateView[];
  isCompiling: boolean;
  quoteEcho: LawQuoteEchoView | null; // 非空时切入"白话回显确认卡"状态
  isCommitting: boolean;              // 防止双击确认
  errorMessage?: string | null;
  onSelectTarget: (targetId: string) => void;
  onDraftNewLaw: (rawClause: string, targetId: string) => void;
  onSelectTemplate: (templateId: string, targetId: string) => void;
  onConfirmCast: (castRequestId: string) => void;
  onCancelQuote: () => void;
  onClose: () => void;
}