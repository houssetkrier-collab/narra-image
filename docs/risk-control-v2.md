# Narra Image 风控系统 v2 设计契约

## 1. 目标与解决的问题

旧风控分裂为应用内前置审核（`ModerationConfig` / `ContentReview`）和宿主机黑盒 SQL 定时脚本（`/opt/narra-autoban/autoban.sql`），存在四个核心缺陷：
1. **解封死循环**：旧 SQL 扫描全历史失败任务，管理员手动解封不写水位线，10 分钟内自动重封。
2. **处置一刀切**：没有「预警 → 临时冷却 → 自动封禁」分级处置，少量上游误杀/拒稿直接永久封号。
3. **误差归因**：把上游超时、HTTP 401/5xx、模型配置错误计入用户失败率；同时漏检中文脱衣/裸露拒稿文案。
4. **不可观测、不可配置**：无风控事件流水、无封禁来源/原因、无白名单豁免、无后台规则配置。

## 2. 核心数据模型

- **`RiskPolicyConfig`**：全站单行策略（`scope = "default"`），包含总开关 `isEnabled`、自动执行开关 `autoActionEnabled`（关闭即观察模式）、统计窗口 `windowHours`、分级阈值（NSFW 预警/冷却/封禁、高失败率冷却、同 IP 集群告警）与自定义上游拒稿关键词。
- **`UserRiskState`**：每用户一条风控状态（`userId` 主键），持久化：
  - `exempt` / `exemptReason` / `exemptById` / `exemptAt`（白名单豁免，永不自动冷却或自动封禁）
  - `cooldownUntil` / `cooldownReason`（临时冷却，仅阻断生图/视频生成，不强制登出）
  - `banSource`（`AUTO_RISK` | `ADMIN_MANUAL`）/ `banReason`
  - `strikeResetAt`（**风控水位线**：所有早于该时间的历史失败与拦截永不计入统计）
  - `riskScore` / `lastEvaluatedAt`
- **`RiskEvent`**：只追加审计流水，记录所有检测信号、自动处置与管理员操作，通过 `(userId, kind, sourceJobId)` 唯一约束防止同一失败任务重复记账。

## 3. 核心行为契约

1. **错误分类器（`src/lib/risk/classifier.ts`）**：
   - 识别中英文上游涉黄/裸露/脱衣拒稿（`nsfw_guardrail`），支持叠加管理员自定义关键词。
   - 识别网络超时、上游认证/服务异常（`infra_transient`），**完全不计入**失败率分子与分母。
2. **分级处置引擎（`src/lib/risk/engine.ts`）**：
   - 跳过 `ADMIN`、`exempt = true` 与已封禁用户。
   - 有效统计起点固定为 `max(now - windowHours, strikeResetAt ?? epoch)`。
   - 阈值判定优先级：`NSFW 封禁` → `NSFW 冷却` → `高失败率冷却` → `NSFW 预警`。
   - `autoActionEnabled = false` 时只记事件与计算 `riskScore`，不修改 `cooldownUntil` 或 `bannedAt`。
   - 同 IP 多账号（`UserIpLog`）只记录 `SHARED_IP_CLUSTER` 告警事件，**绝不自动封号**。
3. **解封与人工操作闭环（`src/lib/risk/actions.ts`）**：
   - 管理员解封（包含现有 `PATCH /api/admin/users/[id]/ban`）原子更新：`bannedAt = null`、`strikeResetAt = now()`、清空 `cooldownUntil`/`banSource`/`banReason`、`riskScore = 0`，并写 `RiskEvent(ADMIN_UNBAN)`。
   - 支持后台一键解除冷却、清零计数水位、切换白名单、手动带原因封禁。
4. **生成入口门禁（`assertUserGenerationAllowed`）**：
   - 接入 `/api/generate`、`/v1/images/generations`、`/v1/images/edits`、`/v1/chat/completions`、`/v1/responses` 与 `src/lib/h3-video/service.ts`。
   - 处于冷却期时返回 HTTP `429` + `Retry-After` 与剩余分钟数提示；处于封禁状态返回 `403`。
   - 独立于 `ModerationConfig.isEnabled`，即使关闭前置敏感词/AI 审核，冷却门禁仍然生效。
5. **巡检入口**：
   - 管理员手动触发：`POST /api/admin/risk/sweep`
   - 宿主机定时任务替代 `autoban.sql`：`POST /api/internal/risk/sweep`（校验 `x-audit-token` 与 `NARRA_AUDIT_TOKEN`）
