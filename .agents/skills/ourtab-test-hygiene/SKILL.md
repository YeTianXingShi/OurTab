---
name: ourtab-test-hygiene
description: Maintain OurTab's lean, high-ROI Go test suite. Use whenever adding tests for a new feature, deciding whether a bugfix needs a regression assertion, reviewing test changes, or pruning bloated/duplicate tests.
---

# OurTab 测试用例维护规范（Test Hygiene）

OurTab 是轻量级情侣双人记账应用，后端测试的目标是**用最少的代码和最快的速度守住最高风险的资金、权限与升级红线**，绝不追求大而全的覆盖率数字或把测试堆成臃肿的维护负担。

---

## 1. 固定文件白名单与归属地图

后端测试只允许维护以下 **2 个文件**，禁止为单个功能或单个 Bug 新建 `*_test.go` 文件：

| 文件 | 归属测试函数 | 覆盖的核心不变量 |
| :--- | :--- | :--- |
| `internal/handlers/api_test.go` | `TestCoupleCoreFlow` | 双人配对、禁第 3 人、16+3 系统锁定分类防篡改、记账与 `clientId` 幂等去重、伴侣只读不可删改、统计不暴露双人对比 |
| `internal/handlers/api_test.go` | `TestBudgetAndHistorySurplus` | 总预算与分类子预算总额强校验、实时扣减、历史快照生效与跨期锁定、绝不虚构未设预算周期的结余、未分配支出对平、发薪日与 `both` 合并口径 |
| `internal/handlers/api_test.go` | `TestRecurringBillLifecycle` | 固定周期到期入待确认且不自动扣预算、确认扣预算、跳过与多周期推进、删除已确认账单后重新待确认 |
| `internal/handlers/security_ops_test.go` | `TestSecurityCoreGuardrails` | 跨源 CSRF 拦截、改密即时吊销旧设备 Token（401）、跨用户不可越权引用他人上传图片 |
| `internal/handlers/security_ops_test.go` | `TestOpsAuthAndUpdaterSHA256` | `/api/ops/*` Token 鉴权（未设 404 / 错 Token 401 / 正确 200）、GitHub Releases 热更新 SHA-256 校验与替换生效 |

---

## 2. 高 ROI 准入 vs 拒收清单

每次准备写测试前，先过一遍以下决策表：

### 值得测（高 ROI，仅补最小核心断言）
- **资金与预算核心数学**：记账扣减、子预算总额约束、历史预算结余/超支、周期边界、未分配支出对平、防虚构历史预算。
- **双人权限与数据隔离**：禁止第 3 人注册、伴侣不能改/删对方账单或引用对方上传文件、统计不含双人贡献对比。
- **数据完整性与幂等**：`clientId` 离线重放去重、固定周期不自动扣款与确认/删除联动。
- **高危安全与升级红线**：CSRF、改密吊销旧会话、运维日志 Token 保护、热更新 SHA-256 防篡改。

### 禁止写（低 ROI，直接拒收或删除）
- **一次性历史数据迁移回填测试**：上线升完级后即成死代码（如旧库字段回填/迁移脚本测试）。
- **纯参数校验与细枝末节**：密码超 72 字节、金额上限、响应头枚举、LIKE `%` 通配符转义、静态资源 404、semver 预发布版本号解析、`dev` 提交回退、分页 `offset/limit` 边界。
- **基础设施细节与高成本造数**：手工拼装 EXIF 二进制头、修改文件 mtime 测孤儿回收、循环触发 bcrypt 测限流（耗时动辄 >1s）。
- **纯 UI / 样式 / 提示文案改动**：前端仅运行 `npm --prefix frontend run build` 校验类型与打包即可。
- **重复测试**：同一个业务不变量禁止在多个测试函数或文件中重复搭环境验证。

---

## 3. 新增功能与修 Bug 补测试流程

1. **先问：要不要补测试？**
   - 仅当改动触及「值得测」列表中的核心不变量时才补测试；普通 UI、文案、样式、日志格式或常规参数校验改动**不补测试**。
2. **优先并入已有测试（最小增量）**：
   - 找到第 1 节表格中最匹配的核心测试函数，直接在其中追加 3~15 行的最小断言，复用现有的 `setupTestEnv` / `setupCouple` / 测试数据。
   - **禁止**为了修一个 Bug 另起一个 70 行的 `TestXxxBugfix` 函数。
3. **验证速度与体量红线**：
   - 全量 `go test -count=1 -v ./...` 总耗时必须控制在 **2 秒内**（严禁引入无谓的 `time.Sleep` 或高频 bcrypt 循环）。
   - 若单个测试文件超过约 450 行，或出现第 3 个测试文件，立即执行第 4 节大扫除 SOP。

---

## 4. 定期测试审计与裁剪 SOP

当用户要求清理测试，或测试套件触及体量/耗时红线时，按以下步骤执行：

1. **盘点**：运行 `wc -l internal/handlers/*_test.go` 与 `go test -count=1 -v ./...`，找出耗时 >0.3s 或超过 2 个白名单文件的测试。
2. **逐项打分裁剪**：对照第 2 节「禁止写」清单，直接删除一次性迁移测试、边缘参数测试、慢速循环测试和重复用例。
3. **合并收拢**：将分散在多处的同域测试合并回第 1 节的 2 个固定文件、5 个核心函数，提取共用 helper（`setupTestEnv`、`setupCouple`、`doReq`）。
4. **最终核验**：确认 `go test -count=1 -v ./...` 全部通过且总耗时 `< 2s`，同时检查没有遗留未使用的 helper 或孤立 `*_test.go` 文件。
