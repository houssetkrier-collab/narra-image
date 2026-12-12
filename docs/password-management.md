# 密码管理与会话失效设计契约

## 1. 目标与边界
为 Narra Image 补齐三类密码管理入口及配套的旧会话失效机制：
1. **自助找回密码**：登录页入口 -> `/forgot-password`，复用现有 Brevo 邮件通道（`RESEND_API_KEY` + `RESEND_FROM`）与 `Turnstile`（复用 `login` 作用域开关）。
2. **登录后修改 / 补设密码**：`/settings` 个人设置页新增「修改密码 / 设置登录密码」卡片，支持已设密码用户校验当前密码后改密，也支持纯 OAuth（如 LinuxDo）用户首次补设密码以解锁解绑能力。
3. **管理员后台重置密码**：`/admin/users` 用户详情抽屉新增「重置登录密码」卡片，支持手动输入或随机生成临时密码并一键复制。
4. **旧会话即时失效**：所有改密 / 重置操作统一写入 `User.passwordChangedAt`；签发时间早于 `passwordChangedAt` 的旧 Cookie 在 `getCurrentUserRecord()` 中直接按未登录处理。

## 2. 数据库契约
- `User.passwordChangedAt`（`TIMESTAMP(3)`, nullable）：最后一次修改/重置密码的 UTC 时间戳；为 `NULL` 时不拦截历史有效会话。
- `PasswordResetCode` 表（主键 `email`）：存放 6 位重置验证码的 HMAC-SHA256 哈希、10 分钟过期时间与尝试次数（上限 5 次）；独立于注册用 `EmailVerification` 表避免主键冲突。
- 发信频控复用 `EmailVerificationRequest` 表与 PostgreSQL 事务咨询锁（`pg_advisory_xact_lock(730119112)`），与注册验证码共享 60 秒/邮箱、5 次/日/邮箱、200 次/日全站配额。

## 3. 接口契约
| 接口 | 鉴权 | 关键行为与安全边界 |
| :--- | :--- | :--- |
| `POST /api/auth/forgot-password` | 公开 + `Turnstile("login")` | 校验邮箱格式与发信频控；未注册或已封禁邮箱静默跳过发信并返回统一成功文案（防邮箱枚举） |
| `POST /api/auth/reset-password` | 公开 + `Turnstile("login")` | 事务内原子校验并消费 `PasswordResetCode`（最多 5 次尝试），更新 `passwordHash` 与 `passwordChangedAt`，清除当前 Cookie |
| `POST /api/me/password` | 已登录（`requireCurrentUserRecord`） | 有密码用户须校验 `currentPassword` 且不得与新密码相同；纯 OAuth 用户免填当前密码；更新 `passwordChangedAt` 并为当前设备续签 `issuedAtMs >= passwordChangedAt` 的新 Cookie，令其他设备失效 |
| `POST /api/admin/users/[id]/password` | 管理员（`requireAdminRecord`） | 禁止对管理员本人调用（引导至 `/settings`）；支持传入自定义新密码（8–72 位）或留空自动生成 12 位高可读随机密码；更新 `passwordChangedAt` 使目标用户旧会话失效 |

## 4. 验证与回滚
- 迁移完全为增量操作（新增可空列 + 新增独立表），对旧版应用镜像完全前向兼容。
- `GET /api/admin/users/[id]` 继续禁止查询或返回 `passwordHash`。
