
---

# 2D 语义模拟游戏引擎内核升级方案（v2.3 → v3.0 RFC）

历史评审稿。已采纳的验收断言、协议及实施顺序见 [v3.1 定稿](./2D语义模拟游戏Demo开发方案v3.1.md)。

## 1. 升级背景与解决的核心问题

在《桥埠茶栈》M1（阶段 1–4）实机测试中，v2.3 引擎已验证双轨裁决、归属修饰器栈与跨版本存档的稳定性（E01–E09 全绿），但暴露出三类影响自由度与玩家信任的底层结构缺陷：

1. **预设动词僵化（轨一）**：动作注册表基于孤立的关卡动词（如仅支持“敲响”“出示”），导致玩家对铜茶铃输入合理物理意图（如“搬运”）时直接报“未能识别动作”，缺乏基于物理属性的戏内反馈与组合能力。
2. **语义坍缩（Semantic Collapse，轨二）**：法则编译采用固定宏模板分支，玩家输入“守卫发现短桥有异常，前往查看”时，标题虽正确生成「巡守查桥令」，但底层目的地与回显文案被静默坍缩为写死的“暂往凹间歇息”。
3. **规则维度不可组合**：主体排除（“除了我以外”）、条件触发（“如果巡守上桥”）、事件终结（“直到我走出货库”）无法表达，且缺乏“玩家原话 vs 实际执行参数”的防欺骗自检闭环。

**v3.0 升级目标**：在不推倒外围渲染、UI 与存档底座的前提下，对 `src/semantic/` 与 `src/engine/world_api/` 进行局部内核升格，引入 **物理组件（Affordance）**、**正交四元组规则树（`OrthogonalLawIR`）** 与 **确定性反译自检闭环**。

---

## 2. 架构边界与兼容性红线

* **零改动区域**：
* 保留现有 `src/ui/` 纯展示组件与 `src/ui/contracts.ts` 封版契约（有损编译告警与计价明细复用现有 `priorityNote` / `effectDesc` / `errorMessage` 展示，不破坏 Props 签名）。
* 保留 Phaser 3 地图渲染、寻路网格、巡守视野/听觉检测、Web Audio 合成音与 `server-proxy/` 代理。
* 保留 `FactStore`、`ModifierStack`（归属修饰器栈）、`RuleScope` 与确定性游戏时钟。


* **内核题材无关**：`src/semantic/` 与 `src/engine/world_api/` 内严禁出现 `alcove`、`tea`、`bridge_bell`、`receipt` 等硬编码默认值；所有实体属性、地图锚点表与域底价全部由 `src/content/` 注入。
* **全量回归守门**：升级后 E01–E09 全部自动化用例及 UI 边界静态校验必须 100% 保持通过。

---

## 3. 轨一升级：物理组件（Affordance）与通用物理原语

废弃面向特定关卡的孤立动作分支，改为**实体物理组件 + 通用物理原语**架构。

### 3.1 实体物理组件定义（由内容包注入）

```typescript
export interface PhysicalBodyComponent {
  mass: number;              // 重量（影响是否可单手拾取/投掷距离）
  anchored: boolean;         // 是否固定不可搬动（如钉在廊柱上的铜茶铃）
  anchoredReason?: string;   // 戏内物理拒收描述，如 "牢牢钉在卸货坪的廊柱上，搬不动"
  fragile: boolean;          // 是否易碎
}

export interface AcousticComponent {
  soundRadius: number;       // 发声半径（格）
  triggerOn: Array<'STRIKE' | 'DROP' | 'THROW_LAND' | 'BREAK'>;
}

export interface SpatialComponent {
  sceneId: string;
  pos: { x: number; y: number };
  heldBy?: string | null;    // 当前持有者实体 ID
}

```

### 3.2 通用物理原语集（升级 `ActionRuleRegistry`）

| 原语 ID | 必填参数 | 引擎确定性前置校验 | 执行效果与物理联动 |
| --- | --- | --- | --- |
| `PICK_UP` | `targetId` | 可触及、`!anchored`、未被他人持有 | 实体进入玩家行囊，更新 `Spatial.heldBy` |
| `DROP` | `itemId` | 玩家持有该物 | 落于当前脚下坐标；若含 `Acoustic(DROP)` 自动发声 |
| `THROW` | `itemId`, `targetAnchorOrPos` | 玩家持有（或可触及且 `!anchored`）、落点在投掷射程内且非墙体 | 物品移至落点坐标；若含 `Acoustic(THROW_LAND)`，在**落点坐标**触发 `emitStimulus` |
| `STRIKE` | `targetId` | 可触及 | 若含 `Acoustic(STRIKE)` 触发声源；若 `fragile` 可置为破损态 |
| `PRESENT` | `itemId`, `recipientId` | 可触及、持有权、真实性、单号核验 | 沿用现有确定性举证裁决（兼容 E02/E09） |
| `HIDE_IN` | `targetId` | 可触及、目标含 `canHideInside` | 挂载隐蔽修饰器，阻断巡守视野 |
| `MOVE_TO` | `destinationAnchorId` | 目标锚点可达 | 引导移动至指定锚点 |

### 3.3 确定性戏内物理反馈与技能缓存适配

* 当玩家输入合法物理意图但物理条件不满足时（如对 `anchored: true` 的铜茶铃输入“搬运”），由引擎直接返回 `anchoredReason` 构成的戏内拒收反馈，**严禁**返回“未能识别动作”或任何剧透引导词。
* `TrackASkillCache` 固化技能时按 `(primitiveId, targetTag)` 索引；涉及目标地点的复合动作（如投掷）复用时允许绑定新落点，但始终强制重验距离、持有权与物理属性。

---

## 4. 轨二升级：正交四元组规则树（`OrthogonalLawIR`）

废弃硬编码法则模板，将 `LawTemplate.compiledIR` 升级为纯 JSON 正交四元组，统一接入现有 `ModifierStack` 与事件总线。

### 4.1 四元组数据结构

```typescript
export type EntityQuery =
  | { kind: 'BY_ID'; id: string }
  | { kind: 'BY_ROLE'; role: 'PLAYER' | 'GUARD' | 'VERIFIER' | 'NPC' | 'DOOR' | 'PROP' }
  | { kind: 'BY_TAG'; tag: string }
  | { kind: 'ALL_ACTORS' };

export interface OrthogonalLawIR {
  irVersion: 3;

  // 1. 何时触发（When）
  when:
    | { kind: 'IMMEDIATE' }
    | {
        kind: 'ON_EVENT';
        event: 'ENTER_ZONE' | 'LEAVE_ZONE' | 'PICK_ITEM' | 'SOUND_HEARD';
        actorFilter: { include: EntityQuery; exclude?: EntityQuery };
        zoneOrTargetId?: string;
      }
    | {
        kind: 'WHILE_STATE';
        subject: EntityQuery;
        predicate: 'IN_ZONE' | 'HOLDING_ITEM' | 'HIDDEN';
        value: string;
      };

  // 2. 对谁生效（Who）
  who: {
    include: EntityQuery;
    exclude?: EntityQuery;
  };

  // 3. 改变什么（Do）：全部落地为带 sourceRuleId 归属的修饰器或刺激
  do: Array<
    | { op: 'SET_GOAL'; destinationAnchorId: string; reason: string }
    | { op: 'SET_ACCESS'; access: 'ALLOW' | 'BLOCK'; subjectFilter: { include: EntityQuery; exclude?: EntityQuery } }
    | { op: 'SET_PROP'; prop: 'moveSpeedMul' | 'perceptionMul' | 'silentFootsteps'; value: number | boolean }
    | { op: 'EMIT_STIMULUS'; originAnchorId: string; channel: 'SOUND' | 'LIGHT'; radius: number }
  >;

  // 4. 何时结束（Until）
  until:
    | { kind: 'DURATION'; sec: number }
    | {
        kind: 'ON_EVENT';
        event: 'LEAVE_ZONE' | 'ENTER_ZONE' | 'ARRIVE_AT' | 'DELIVERED';
        actorFilter: { include: EntityQuery; exclude?: EntityQuery };
        zoneOrTargetId?: string;
      }
    | { kind: 'MANUAL' };
}

```

### 4.2 关键执行约束

* **动态锚点表注入**：`src/content/` 导出标准化地图锚点表（如《桥埠茶栈》的 `short_bridge`、`alcove`、`unloading_yard`、`pier`、`receipt_desk`、`warehouse`），包含中文名、别名与合法站立坐标。`SET_GOAL` 必须绑定表内合法 `destinationAnchorId`，生效后驱动 NPC 真实寻路至对应坐标。
* **事件终结与修饰器清理**：当 `until.kind === 'ON_EVENT'` 触发时，引擎立刻调用既有的 `revokeLawInstance(instanceId)`，精准清理归属于该 `instanceId` 的全部 `ModifierStack` 条目、事件监听器与定时任务；并发冲突仍严格遵循“封门修饰器优先于临时通行”。
* **边界事件兼容**：短桥铜铃等 `ENTER_ZONE` 规则直接表示为 `when: ON_EVENT(ENTER_ZONE)` + `do: EMIT_STIMULUS`，沿用既有的“读档先静默恢复区内实体集合再挂监听”机制，保证 E06 `1、0、1` 不退化。

---

## 5. 代价与计价机制：模型定级 + 引擎算账

大模型严禁直接输出印记数字，避免玩家通过话术砍价或定价漂移。

* **大模型输出枚举**：
* `impactTier`: `'LOW' | 'MEDIUM' | 'HIGH'`（干涉烈度：轻微扰动 / 改变路线或局部权限 / 强制离岗或剥夺感知）
* `selfRestriction`: `'NONE' | 'MODERATE' | 'STRICT'`（玩家自设前提或副作用的苛刻程度）


* **引擎确定性公式**：

$$\text{finalSeals} = \max\Big(\text{domainFloor},\; \text{round}(\text{baseCost} \times \text{tierMul}) + \text{durationSurcharge} - \text{restrictionDiscount}\Big)$$


* 各域底价与时长上限由内容包配置（例如日程改写域 `domainFloor = 2`, `maxDurationSec = 20`；门禁域 `domainFloor = 1`）。
* 超出上限的时长由引擎自动截断，并强制写入下文的有损编译告警列表。



---

## 6. 防语义坍缩闭环：确定性反译 + 差分自检

彻底消除“文案与执行两张皮”和“静默降级默认值”：

1. **编译（Compile）**：模型将玩家原话 + 地图锚点表 + 允许域编译为 `{ ir: OrthogonalLawIR, impactTier, selfRestriction, droppedOrAlteredClauses: string[] }`，经 Zod 严格校验。
2. **确定性反译（Deterministic Decompile，纯代码执行）**：引擎编写纯函数 `decompileLawIRToChinese(ir, contentRegistry)`，逐字段把 `when / who / do / until` 拼接成白话回显文本（`LawQuoteEchoView`）。**回显卡正文严禁使用 LLM 自由生成的摘要**，确保“所见即所执行”。
3. **差分自检（Round-Trip Verification）**：
* 在 `WebPlatformBridge` 下，将「玩家原话」与「引擎确定性反译白话」送入轻量校验调用，判断是否存在核心要素（地点、主体、排除项、条件、终结方式）的丢失或篡改。
* 若检出不一致，附带差异说明**自动打回编译器重写最多 1 次**；若重试后受限于引擎边界仍无法完整表达，则将缺失项写入 `droppedOrAlteredClauses`。


4. **透明呈现**：只要 `droppedOrAlteredClauses` 非空（含时长截断），在确认卡的 `priorityNote` 中醒目列出差异，由玩家知情决定是否确认扣费。

---

## 7. 存档迁移与向后兼容

* 递增 `saveSchemaVersion`（例如从 `2` 升至 `3`）。
* 在存档迁移器中新增 `migrateV2ToV3`：将旧档（含 E05/E06 夹具）中的 v2.3 封门令、通行令、桥铃模板与活跃实例无损转换为等价的 `OrthogonalLawIR` 结构。
* 读档顺序保持不变：先恢复事实、库存、实体位置与区域内实体集合，再静默重建活跃 `LawInstance` 的修饰器与 `when / until` 监听，**零重复扣费，游戏时钟随存档冻结**。

---

## 8. 验收标准与测试矩阵

除既有 **E01–E09 全量保持绿灯**外，新增 3 组核心自动化用例：

* **E10（物理组件与投掷/固定拒收）**：
* 对 `anchored: false` 的空茶罐执行“扔到短桥”，断言落点与声源坐标位于 `short_bridge` 而非玩家脚下，巡守寻路前往短桥调查；
* 对 `anchored: true` 的铜茶铃输入“搬运”，断言确定性拒收并返回 `anchoredReason`（不含“未能识别”及剧透引导词）。


* **E11（正交 IR 组合与动态目的地）**：
* 输入“守卫发现短桥有异常，前往查看”，断言 IR 目的地为 `short_bridge`、确定性反译包含“短桥”且不含“凹间”、确认后巡守真实寻路至短桥；
* 输入“除了我以外，谁上短桥就封锁库门 A，直到巡守离开短桥”，断言玩家上桥不触发封门、巡守上桥触发库门 A 封锁、巡守离桥后自动清理封门修饰器。


* **E12（反译一致性、计价与有损告警）**：
* 输入含超上限时长（如“1 分钟”）或暂不支持条件的条款，断言 `droppedOrAlteredClauses` 非空、确认卡 `priorityNote` 醒目提示差异、且最终执行参数与回显 100% 一致；
* 验证相同条款在不同 `selfRestriction` 下由引擎公式算出不同印记且不低于 `domainFloor`。


