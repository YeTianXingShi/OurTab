# OurTab Agent Guidelines

## 测试与验证规范
- **不需要在每次改动后运行前端浏览器测试或前端 UI 端到端测试**。
- 每次改动完成后，仅需：
  1. 确保前端 TypeScript 与打包构建通过：`npm --prefix frontend run build`（随后记得将 `internal/web/dist/index.html` 还原为占位文件再提交）。
  2. 运行后端 Go 接口测试：`go test -count=1 -v ./...`。

## 项目架构与产品约定
- **单容器架构**：React Vite PWA（`frontend/`）构建后通过 `go:embed` 嵌入 Go 后端（`cmd/server`、`internal/`）+ 纯 Go SQLite（`modernc.org/sqlite`，WAL 模式），持久化目录统一挂载 `/data`。
- **情侣记账核心规则**：
  - 仅维护两个个人账本，每笔账单标记为 `personal`（个人）或 `shared`（公共）；默认只能修改/删除自己的账目。
  - **防负向激励原则**：统计接口与页面严格不展示“谁为公共花了更多”的双人对比。
  - **固定三项收入分类**：`主职工资`、`基金收入`、`兼职收入` 为系统锁定分类，不可增删改。
  - **固定周期账单**：全部采用「到日首页待确认」模式，不自动扣预算。
- **主题与 PWA**：
  - 主色系为紫色系（浅色鸢尾紫 / 深色星夜紫），默认按中国成都（UTC+8）天文日出日落时间自动切换日夜模式。
  - `manifest.webmanifest` 必须显式返回 `application/manifest+json; charset=utf-8`，以兼容三星浏览器等严格 PWA 校验。
- **更新与远程日志**：
  - 网页端更新通过 GitHub Releases（`v*.*.*`）进行单容器二进制热更新（SHA-256 校验 + 启动失败自动回滚），不挂载 `docker.sock`。
  - 远程日志与诊断接口（`/api/ops/logs`、`/api/ops/diagnostics`）仅由环境变量 `LOG_API_TOKEN` 控制，前端不提供任何日志面板或 Token 配置界面。
  - 本地 `.env` 保存的线上地址与 `LOG_API_TOKEN` 严禁提交到 Git。
