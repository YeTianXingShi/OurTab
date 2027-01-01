# OurTab Agent Guidelines

## 测试与验证规范
- **不需要在每次改动后运行前端浏览器测试或前端 UI 端到端测试**。
- 每次改动完成后，仅需：
  1. 确保前端 TypeScript 与打包构建通过：`npm --prefix frontend run build`（随后记得将 `internal/web/dist/index.html` 还原为占位文件再提交）。
  2. 运行后端 Go 接口测试：`go test -count=1 -v ./...`。
- **只保留高性价比核心用例（防测试膨胀红线）**：
  - **固定文件白名单**：后端测试固定维护在 `internal/handlers/api_test.go`（核心业务）与 `internal/handlers/security_ops_test.go`（高危安全与热更新）两个文件内，**禁止随手新建 `*_test.go` 文件**。
  - **准入标准**：仅测试「资金/预算与历史结余计算、双人权限隔离、数据持久化与幂等、固定周期主流程、高危安全（CSRF/改密吊销/越权）与运维鉴权/热更新 SHA-256」等核心不变量。
  - **明确禁写**：禁止编写一次性历史数据迁移回填测试、纯参数边界琐碎校验（如超长密码/LIKE 转义/静态资源 404/版本号预发布比较/开发模式回退）、慢速压测循环（如 bcrypt 限流循环）以及与现有测试重叠的重复用例。
  - **增量合并与耗时上限**：新增能力或高风险 Bug 修复需要补测试时，优先在现有核心测试函数内追加最小子断言（不随意增加顶层测试函数）；全量 `go test` 总耗时应控制在 **2 秒内**。
  - **维护 Skill**：涉及新增、评审或定期清理测试用例前，必须先查阅 `.agents/skills/ourtab-test-hygiene/SKILL.md`。

## Git 提交与发版规范
- 每次改动完成并通过上述构建与测试验证后，**自动执行 `git commit` 并推送（`git push`）到远端分支**。
- **不要自动触发版本更新/发版**：严禁主动创建或推送 `v*.*.*` 标签、创建 GitHub Release 或手动触发发版工作流；必须等用户明确要求发布新版本时再执行打标与发布。

## 项目架构与产品约定
- **单容器架构**：React Vite PWA（`frontend/`）构建后通过 `go:embed` 嵌入 Go 后端（`cmd/server`、`internal/`）+ 纯 Go SQLite（`modernc.org/sqlite`，WAL 模式），持久化目录统一挂载 `/data`。
- **情侣记账核心规则**：
  - 仅维护两个个人账本，每笔账单标记为 `personal`（个人）或 `shared`（公共）；默认只能修改/删除自己的账目。
  - **防负向激励原则**：统计接口与页面严格不展示“谁为公共花了更多”的双人对比。
  - **系统预制锁定分类**：16 项支出分类（`餐饮`、`饮品零食`、`日用`、`住房水电`、`交通`、`购物`、`服饰美妆`、`约会娱乐`、`数码通讯`、`医疗健康`、`运动健身`、`宠物`、`旅行`、`人情`、`学习`、`其他`）与 3 项收入分类（`主职工资`、`基金收入`、`兼职收入`）均为系统预制锁定项，不支持自定义增删改或重排，以保证图标与文字的协调统一。
  - **固定周期账单**：全部采用「到日首页待确认」模式，不自动扣预算。
- **主题与 PWA**：
  - 主色系为紫色系（浅色鸢尾紫 / 深色星夜紫），默认按中国成都（UTC+8）天文日出日落时间自动切换日夜模式。
  - `manifest.webmanifest` 必须显式返回 `application/manifest+json; charset=utf-8`，以兼容三星浏览器等严格 PWA 校验。
- **UI 与交互设计规范（强制 `ui-ux-pro-max`）**：
  - **后续所有 UI、样式、组件布局、图表与交互改动必须先查阅 `.agents/skills/ui-ux-pro-max/SKILL.md`**（按需执行 `python3 .agents/skills/ui-ux-pro-max/scripts/search.py` 获取设计/UX/无障碍/React 指南），并严格遵循持久化设计系统 `design-system/ourtab/MASTER.md`（若存在对应 `design-system/ourtab/pages/<page>.md` 则以页面覆盖为准）。
  - **图标与字体**：全站统一使用 `@phosphor-icons/react`（导航/开关区分 `regular` 与 `fill`，16+3 分类使用 `duotone`），禁止用 Emoji 作为结构图标；英数金额使用本地打包的 `DM Sans` 搭配系统中文栈与 `tabular-nums`。
  - **提示文案强克制原则**：默认不写自明副标题、填充鼓励语和重复规则说明；仅在资金口径、子预算总额约束、分摊开启态、历史估算标记、只读权限、离线/失败状态与不可逆确认等必要处保留 1 句简明提示，次要说明默认折叠按需展开。
- **更新与远程日志**：
  - 网页端更新通过 GitHub Releases（`v*.*.*`）进行单容器二进制热更新（SHA-256 校验 + 启动失败自动回滚），不挂载 `docker.sock`。
  - 远程日志与诊断接口（`/api/ops/logs`、`/api/ops/diagnostics`）仅由环境变量 `LOG_API_TOKEN` 控制，前端不提供任何日志面板或 Token 配置界面。
  - 本地 `.env` 保存的线上地址与 `LOG_API_TOKEN` 严禁提交到 Git。
