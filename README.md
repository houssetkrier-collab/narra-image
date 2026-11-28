# Narra Image

> **原项目与许可证**
>
> 本仓库是基于 **[0401lucky/narra-image](https://github.com/0401lucky/narra-image)** 修改的开源衍生版本。
> 原项目及本分支均采用 **AGPL-3.0-only**。完整许可证见 [LICENSE](./LICENSE)，第三方声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

## 本分支新增功能

本次修改版本发布准备日期为 2026-11-28。

1. **MiniMax H3 Video Studio（`/video`）**。支持 15 秒（768P）和 30 秒横版、竖版视频生成。独立的每日次数与永久视频额度、并发上限和幂等提交。视频可通过上游或 R2 交付。
2. **Cloudflare R2 异步流式转存**。使用 Next.js `after()` 在响应后启动后台传输，通过 S3 8 MiB 分片流式上传，内存用量有界。转存期间可播放上游视频，支持 Range/206 拖动、动态解析公开访问地址与 5 分钟重试冷却。
3. **BYOK AI 视频提示词助手**。用户可填写自己的 OpenAI 兼容 HTTPS API 与可选的自定义 System Prompt（支持一键载入默认模板及跳过内置 18+ 附加段）。凭据、自定义指令与写词偏好只保存在当前浏览器的 `localStorage`，请求期间由服务端在内存中转发，应用服务端不写库、不缓存或记录凭据。BYOK 请求执行 HTTPS 与 DNS/IP 公网检查并拒绝重定向。支持一键扩写一句话、MiniMax H3 官方 T2VA 三段式与 Ref2VA 六段式、中文分镜、先写剧本再编译的两阶段流程、模型拒答拦截（HTTP 422 保留原词防误覆盖），以及可选的「性感氛围」风格与两档「18+ 成人向」模式（默认关闭；支持「艺术张力（高过审）」与「直白写实」双档，内置 H3 肢体防穿模与多角色防串脸约束及氛围快捷词芯片，仅限成年人合规创作）。
4. **平台与运维增强**。站点公告、双源站、图片直出优化、上传并发限制与限流，以及后台视频设置面板。

## 原有绘图功能

Narra Image 是面向普通用户的生图网站。

- 首页生成器主导，作品流辅助
- 邮箱 + 密码 + 邀请码注册，支持公开邀请码领取页
- LinuxDo OAuth 第三方登录（后台可开关）
- Cloudflare Turnstile 人机验证（覆盖登录 / 注册 / 邀请码兑换）
- 每日签到积分激励，兑换码批量发放积分
- 内置渠道默认扣积分，默认 `5` 积分 / 次
- 新用户默认 `500` 积分
- 多渠道生图：内置渠道 + 用户自填 OpenAI 兼容渠道
- 支持根据 `Base URL + API Key` 拉取兼容渠道公开的模型列表
- 创作台支持 `gpt-image-2` 的 1K / 2K / 4K / 自定义尺寸、质量和输出格式参数
- 作品广场：用户提交、管理员审核、点赞精选
- 管理后台：用户、邀请码、兑换码、生成记录、福利、作品审核 + 系统设置（登录源 / 人机验证 / 生图渠道）
- 基于 `Next.js + Prisma + PostgreSQL`，支持 `Docker` 部署到 `Zeabur`
- 生图任务由独立 `Go Worker` 消费，Next.js 负责提交任务与页面/API
- Go 后端渐进迁移规划见 [`docs/go-backend-migration-plan.md`](docs/go-backend-migration-plan.md)

## 本地开发

需要 Node.js 24、pnpm 10.32.1、PostgreSQL 17。运行 Go Worker 需要 Go 1.25 或更高版本。

1. 安装依赖

```bash
corepack enable
pnpm install --frozen-lockfile
```

2. 复制环境变量

```bash
cp .env.example .env
```

在 `.env` 中填写本地 PostgreSQL 的 `DATABASE_URL` 和随机生成的 `AUTH_SECRET`。启动独立数据库后再迁移。

3. 生成 Prisma Client

```bash
pnpm db:generate
```

4. 应用数据库迁移

```bash
pnpm db:migrate:deploy
```

5. 初始化邀请码（先在 `.env` 显式设置 `BOOTSTRAP_INVITE_CODE`）

```bash
pnpm db:seed
```

6. 启动开发环境

```bash
pnpm dev
```

浏览器打开 <http://localhost:3000>。在第二个终端运行 Go Worker 以处理图像任务。

```bash
set -a
. ./.env
set +a
go -C worker run ./cmd/worker
```

## 视频与双源站配置

- 在 `/admin/settings/video` 填写 H3 服务地址与卡密，测试连通后启用视频功能。可配置独立的 R2 bucket 或复用全站 S3/R2 设置。
- 如需启用注册邮箱验证码，填写 `REGISTRATION_EMAIL_VERIFICATION_ENABLED`、`RESEND_API_KEY` 和 `RESEND_FROM`。后两个变量用于 Brevo API Key 与已验证发件地址。
- `APP_ALTERNATE_ORIGIN` 可选。由反向代理转发两个站点域名并保留原始 `Host` 头。
- `NEXT_PUBLIC_IMAGE_FORCE_HTTPS_HOSTS` 接受逗号分隔的域名。仅填写已确认支持 HTTPS 的图片 CDN。也可通过 `NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS` 配置直出域名。
- 对外提供本应用时，将 `NEXT_PUBLIC_SOURCE_URL` 设置为对应运行版本的公开源码仓库或归档，然后重新构建。首页页脚会显示获取源码的链接。

## 关键环境变量

发布关键变量以 `contracts/runtime/v1/environment.json` 为事实来源：

- 基础配置：`APP_URL`、`DATABASE_URL`、`AUTH_SECRET`。生产必须显式提供
  非 localhost/loopback 的 HTTP(S) `APP_URL`；`AUTH_SECRET` 至少 32 位且
  不能使用公开占位值。development/test 未设置 `APP_URL` 时默认使用
  `http://localhost:3000`。
- `DATABASE_URL` 必须由部署环境完整注入。用户名或密码包含
  `@ : # ? /` 等字符时必须百分号编码，不能在 Compose 中用
  `POSTGRES_*` 临时拼接。
- 内置渠道：`BUILTIN_PROVIDER_BASE_URL`、`BUILTIN_PROVIDER_API_KEY`、
  `BUILTIN_PROVIDER_MODEL`、`BUILTIN_PROVIDER_NAME`、
  `BUILTIN_PROVIDER_CREDIT_COST`、`BUILTIN_PROVIDER_VIDEO_MODEL`、
  `BUILTIN_PROVIDER_VIDEO_CREDIT_COST`。
- 存储：`S3_ENDPOINT`、`S3_REGION`、`S3_ACCESS_KEY_ID`、
  `S3_SECRET_ACCESS_KEY`、`S3_BUCKET`、`S3_PUBLIC_BASE_URL`、
  `ENABLE_DATABASE_IMAGE_STORAGE`、`ENABLE_LOCAL_IMAGE_FALLBACK`。
  未启用受管理图片且未配置 S3/R2 的自建部署可显式设置
  `ENABLE_DATABASE_IMAGE_STORAGE=true`，将生成图片及上传参考图以完整 data URL
  保存在现有 PostgreSQL 中，无需数据库迁移。此选项默认关闭，且不依赖
  `ENABLE_LOCAL_IMAGE_FALLBACK`；这条路径已配置对象存储时仍优先使用 S3。
  Go 生成结果的 `ENABLE_LOCAL_IMAGE_FALLBACK` 仅用于开发/测试回退，不能单独
  解除生产生成结果限制。数据库存图会增加数据库及备份体积，不提供视频存储或
  Canvas 原图存储；视频使用 S3，Canvas 原图可使用 S3 或下述受管理 LOCAL。
- 受管理图片：`IMAGE_STORAGE_MANAGED_ENABLED` 默认关闭；明确启用后使用
  `IMAGE_STORAGE_BACKEND` 选择 `s3` 或 `local`，所有图片写入登记并经过全站额度预留。
  此模式先于数据库存图开关；额度或持久化失败不会改走未经计量的数据库回退。
  本地模式要求同时开启受管理存储，`IMAGE_STORAGE_PATH` 是共享持久化目录，
  `IMAGE_STORAGE_VOLUME_ID` 是该卷唯一的小写 UUID。首次使用先在空目录执行
  `docker compose run --rm --no-deps worker /app/narra-worker --init-image-volume`
  初始化；普通启动校验卷身份并用零字节文件验证写入能力。Node 与 Worker
  应使用相同的文件访问身份，卷中的图片文件权限为 `0600`。
  此模式的 `WORKER_JOB_TIMEOUT_SECONDS` 上限为 3480 秒（默认 900），为写入预留保留 120 秒余量。
  视频文件继续使用原 S3 链路，不计入这项图片额度。
  全站额度默认十进制 5GB，包含所有真实副本和在途预留；管理员在
  `/admin/settings/storage` 查看用量、预览/确认清理，破坏性策略默认停用。
  升级前先 drain 旧上传和 GC；持久卷准备、历史登记、迁移与恢复见
  [图片存储运维](docs/image-storage.md)。
- 内容审核：`MODERATION_ENABLED`（总开关，默认关闭）、
  `MODERATION_SENSITIVE_WORDS_ENABLED`、`MODERATION_AI_ENABLED`、
  `MODERATION_BASE_URL`、`MODERATION_API_KEY`、`MODERATION_MODEL`、
  `MODERATION_THRESHOLD`。命中违规描述时拒绝生成并记录触发事件。
- 外部生成等待：`EXTERNAL_GENERATION_POLL_INTERVAL_MS`、
  `EXTERNAL_GENERATION_WAIT_TIMEOUT_SECONDS`。
- Go 生成网关：`GATEWAY_ENABLED` 默认关闭（关闭时 Next `/v1` 走 legacy 路径）；
  `GATEWAY_WAIT_TIMEOUT_SECONDS`、`GATEWAY_POLL_INTERVAL_MS`、
  `GATEWAY_SIGNATURE_SKEW_SECONDS` 控制 Go 内部网关的等待、轮询与签名时间窗。
- Worker 契约与拓扑：`WORKER_CONTRACTS_V1_ENABLED` 默认关闭；
  `ENABLE_EMBEDDED_WORKER` 决定 supervisor 是否派生 Worker；
  `WORKER_RUNTIME_MODE` 必须显式为 `embedded` 或 `dedicated`。
- Canvas v1：`CANVAS_ENABLED` 默认关闭，app/Worker 必须一致。
  `CANVAS_ASSET_GC_INTERVAL_SECONDS` 默认 60 秒（最少 60，最大 2147483647）；
  `CANVAS_ASSET_GC_BATCH_SIZE` 默认 20（1-100）。每个 Worker 只有一个
  可取消、随进程停止的 GC 调度器，数据库租约约束多副本领取。
  七天无根导入宽限期固定，不受这两个调度参数影响。
- 应用 readiness：`WORKER_INTERNAL_URL`、`WORKER_READINESS_REQUIRED`、
  `WORKER_READINESS_TIMEOUT_MS`。超时表示单次请求 Worker `/readyz`
  的上限，默认 2000ms、允许 100–30000ms。
- embedded supervisor：`WORKER_COMMAND`、`WORKER_READY_TIMEOUT_MS`、
  `WORKER_READY_POLL_INTERVAL_MS`、`DATABASE_READY_ATTEMPTS`、
  `DATABASE_READY_DELAY_MS`。
- Worker 运行：`WORKER_CONCURRENCY`、`WORKER_HTTP_ADDR`、
  `WORKER_POLL_INTERVAL_MS`、`WORKER_JOB_TIMEOUT_SECONDS`、
  `WORKER_MAX_ATTEMPTS`、`WORKER_MAX_ACTIVE_PER_USER`、
  `WORKER_RETRY_BASE_DELAY_MS`、`WORKER_SHUTDOWN_GRACE_SECONDS`、
  `WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS`、`WORKER_VIDEO_POLL_INTERVAL_MS`。
- 提示词同步：`PROMPT_SYNC_ENABLED` 默认关闭，显式开启后 Worker 定时同步；
  `PROMPT_SYNC_INTERVAL` 为同步间隔秒数（默认 86400，范围 60–604800）。
  手动 CLI `worker/cmd/prompt-sync` 与管理后台同步入口共用同一实现。
- 媒体回填：历史 data URL 图片/视频可用 `worker/cmd/backfill-media`
  转存对象存储（`--dry-run`/`--limit`/`--include-http`），幂等且仅在配置
  S3/R2 后处理视频。启用受管理图片后，旧图片回填同样经过额度登记，
  可写入 LOCAL；本地模式没有 S3 时跳过视频。
- 历史图片盘点与迁移：两个镜像均包含 `/app/narra-image-history`。
  默认 dry-run；显式源绑定和 `--apply` 后才登记已有对象或复制。
  `--target-location` 选择目标，默认保留源；`--retire-source` 只排入统一删除执行器。
  此工具不扫描整个桶，视频及第三方图片不进入迁移范围，详见上述运维手册。
- 观测：`WORKER_METRICS_WINDOW_MINUTES`、`WORKER_METRICS_TOKEN`、
  `LOG_LEVEL`。`WORKER_METRICS_TOKEN` 设置后至少 16 位。
- `NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS` 是构建期变量；修改后必须
  重新构建 Next 镜像，不能只在运行中的容器里覆盖。
- `BOOTSTRAP_ADMIN_EMAIL`: 需要自动提权为管理员的邮箱。
- `BOOTSTRAP_INVITE_CODE`: 初始邀请码。

应用提供两个独立探针：

- `GET /api/healthz` 只表示 Next 进程可响应，不查询数据库或 Worker。
- `GET /api/readyz` 检查环境配置、数据库，并在
  `WORKER_READINESS_REQUIRED=true` 时检查 Worker `/readyz`。成功必须是
  HTTP 200 且 Worker JSON 中 `status` 为 `ready`；失败只向客户端返回稳定
  错误码，不暴露 DSN、SQL、上游正文或密钥。

`CANVAS_ENABLED=true` 时，Next 还会核验实际 Canvas schema 和自身存储能力，
并要求 Worker `/readyz` 的 `capabilities.canvas` 返回场景版本 1、
`storageRevision: 3`、`gcRevision: 3`，以及与 Next 相同的 provider 和 locationId。
本地模式示例：

```json
{"version":1,"schema":"ready","storage":"local","gc":"running","storageRevision":3,"gcRevision":3,"provider":"LOCAL","locationId":"local-v1:00112233-4455-4677-8899-aabbccddeeff"}
```

S3 模式的 `storage` 为 `unversioned`、`provider` 为 `S3`，locationId 为原始 S3 tuple 的标识。
即使 `WORKER_READINESS_REQUIRED=false`，旧版或关闭 Canvas 的 Worker 也不能
让应用就绪。Worker 在 schema/拓扑/存储通过后启动 GC，探针和每次领取前
重新检查能力；死亡的调度器、未知 schema 或存储均不能报告 Canvas 可用。
受管理图片另有 `capabilities.images`，包含 `version: 1`、`schema: "ready"`、
`provider`、`locationId`、`storageRevision: 3`、`readerRevision: 3`、`executorRevision: 3`
与 `maintenance: "running"`；即使 Canvas 关闭，也必须通过独立清单和卷能力检查。
Worker 的卷/维护就绪检查不依赖尚未启动的 Next 媒体路由。

Canvas 导入支持受管理 LOCAL 或 S3。普通 S3 通过 `GetBucketVersioning` 的原始响应验证无版本状态；
Cloudflare R2 未实现此接口，官方 HTTPS 账户端点（含 `eu`、`fedramp`、`us`）使用
带认证的 `HeadBucket`，仅确切 bucket 的 HTTP 200 且无版本相关响应头时通过。
自定义端点仍按普通 S3 检查；版本已启用、暂停、拒绝访问或未知结果均关闭导入/回收。
R2 探测不接受重定向。配置凭据或收到 403 本身不构成可用证明。兼容 GC 只处理
尚未纳管的 S3 IMPORT 原始位置和精确 key，保护已保存快照及所有已提交任务的输入根，
不删除生成作品或旧媒体。删除失败保留库存、物理占用和有界退避；UNKNOWN PUT
即使遇到缺失 key 也保留墓碑及占用以核对迟到写入。Worker `/metrics` 的 `canvas`
计数展示领取、失败、fence 失效及确认回收字节，不把远程失败计为已回收。

部署新镜像后，需在 app 与 Worker 的运行环境中显式设置 `CANVAS_ENABLED=true`，
embedded 部署需重新创建应用容器，内嵌 Worker 会继承同一开关；dedicated 部署需
重新创建应用与独立 Worker 容器。完整 readiness 通过后，创作页显示“对话 / 画布”
切换；管理员后台没有独立的画布开关。

发布顺序是完成隔离门禁 → 停止并 drain 旧 app/Worker/GC → additive migration →
匹配版本和持久卷就绪 → 显式启用并验证。关闭开关可停止 Canvas 写入/兼容 GC；回滚仍须通过
现有 Worker rollback preflight，保留 schema、快照、引用、库存、任务和媒体。
新图片 schema 即使为空也不兼容旧 Worker，关闭 managed 开关不能撤销这条约束。
默认关闭或构建成功不代表启用态验收通过，也不授权真实数据库/对象存储操作。

## 提示词库同步

提示词库前台与后台管理由 Next.js 提供，GitHub 提示词抓取也提供 Go 同步命令，适合部署侧一次性任务或定时任务使用：

```bash
pnpm prompt:sync
```

同步单个来源：

```bash
pnpm prompt:sync -- -source awesome-gpt-image
```

Docker 镜像内也包含 `/app/narra-prompt-sync`，可在容器环境里连接同一个 `DATABASE_URL` 执行。

## 测试与构建

```bash
pnpm test
pnpm lint
pnpm build
```

## Docker Compose 部署

生产发布、历史库接管、探针和回滚步骤见
[`docs/production-operations.md`](docs/production-operations.md)。

有配套镜像时可使用 `docker-compose.images.yml`。配置同一源码提交的 `APP_IMAGE` 和 `WORKER_IMAGE`，具体步骤见 [生产运维手册](docs/production-operations.md#预构建镜像与后续更新)。

### 从源码构建

复制 `.env.example` 为 `.env`，为 `AUTH_SECRET`、`WORKER_METRICS_TOKEN` 和 `POSTGRES_PASSWORD` 分别生成独立随机值。填写 `APP_URL`（例如 `https://narra.example.com`）和指向 Compose 服务 `db:5432` 的完整 `DATABASE_URL`。数据库名及用户名使用 `POSTGRES_DB` 与 `POSTGRES_USER` 中的值。设置源码链接和选用的生成渠道后，再执行以下命令。

```bash
docker compose up --build -d
```

部署到 `Zeabur` 时，推荐提供：

- 一个 `PostgreSQL` 服务
- 应用服务使用仓库根目录的 `Dockerfile`
- 运行前配置好 `DATABASE_URL`、`AUTH_SECRET`、内置渠道相关环境变量
- 如果只部署一个应用服务，保持 `ENABLE_EMBEDDED_WORKER=true`，容器会同时启动 Next.js 和 Go Worker

如果你本地直接用 `docker compose`，默认会同时启动：

- `app`: Narra Image 应用
- `worker`: Go 生图 Worker，消费数据库中的待生成任务
- `db`: PostgreSQL 17

普通容器启动只执行 `prisma migrate deploy` 和只读校验。空库由完整 migration
历史创建；已有表但缺失迁移历史、或存在 failed migration 时会明确失败，不再
自动 `db push`、baseline、resolve 或 repair。需要接管历史库时，先按运维手册
执行只读 inspect，再经过备份、目标身份核对和明确审批执行 apply。
当前生产启动流程不会主动执行 `seed`，避免在低内存环境里因为 `tsx prisma/seed.ts` 触发额外内存峰值。
仅在显式配置 `BOOTSTRAP_INVITE_CODE` 时，注册接口才会创建初始邀请码；管理员引导邮箱同样必须使用有效邀请码注册。

## 关于模型拉取

- 现在支持通过 `Base URL + API Key` 调用 **OpenAI 兼容** 的 `/models` 来拉取模型列表。
- 这对 `OpenAI Images API` 和实现了 OpenAI compatibility 的部分 Gemini / 第三方网关可用。
- 如果某个渠道没有实现 `/models`，或者实现不完整，后台和创作页会提示你手动填写模型名。
- 拉取到的是“渠道公开模型列表”，不保证每一个都能生图；界面会把更像生图模型的 ID 优先排在前面。

## 对外 API 跨域调用

公开 OpenAI 兼容接口（`/v1/*` 及 `/models`、`/images/*`、`/chat/*`、`/responses` 的已提供根路径别名）支持浏览器跨域调用。
`OPTIONS` 预检无需 API Key，返回 204 并放行 `GET`、`HEAD`、`POST` 及客户端声明的请求头，预检缓存 600 秒。
实际请求仍需 `Authorization: Bearer API_KEY`；成功、错误和流式响应均带跨域响应头。
此策略使用 `Access-Control-Allow-Origin: *`，不启用跨域 Cookie；网站自身的 `/api/*` 登录、管理和用户接口不在此策略范围内。

## 系统设置

低频但关键的配置统一放在 `/admin/settings`：

- **登录源**：配置 LinuxDo 等第三方 OAuth 登录
- **人机验证**：Cloudflare Turnstile，可独立开关登录 / 注册 / 邀请码兑换 / 图像生成 4 个保护点。配置流程见后台页内提示，凭证申请：<https://developers.cloudflare.com/turnstile/get-started/>
- **生图渠道**：管理多个 OpenAI 兼容 API 渠道，启停、改 key、调价

## 开源协议

本项目采用 GNU Affero General Public License Version 3（`AGPL-3.0-only`）。完整条款见 [LICENSE](./LICENSE)。
