# AI 开发工作记录

## 2026-05-09 项目初始化

### 变更摘要
- 创建完整项目骨架：package.json, .env, .gitignore, db.js, server.js
- 实现全部后端 API（19个端点）
- 实现完整前端单文件应用（5个Tab + AI面板）
- 集成 Anthropic API 实现 AI 语义编辑

### 关键决策

**数据库引擎：sql.js 而非 better-sqlite3**
- 原因：better-sqlite3 是原生 C++ 模块，需要 Visual Studio 编译工具，本机未安装
- sql.js 是 SQLite 编译到 WASM 的纯 JS 实现，零依赖编译，跨平台兼容
- 代价：需要手动管理数据库文件保存（每次写操作后调 export() + writeFileSync）
- 事务处理：sql.js 不支持显式 BEGIN/COMMIT，改用逐条执行（1-3人场景下足够）

**前端架构：单文件 Vue 3 CDN**
- 零构建步骤，`node server.js` 直接跑，不依赖 webpack/vite
- 所有组件模板写在 `<script type="text/x-template">` 或内联在 HTML 中
- 状态管理用 Vue 3 `reactive()` 单例 store，无需 Pinia/Vuex
- dayjs CDN 处理日期格式化和计算

**AI 语义编辑：Anthropic API + 原生 fetch**
- Node 24 内置 fetch，无需额外 HTTP 库
- System Prompt 使用 cache_control: ephemeral 开启 Anthropic 缓存
- DB 快照发送前做精简（只传关键字段），降低 token 消耗
- 后端做两层校验：LLM 响应 JSON 解析 + 操作合法性验证（ID存在性、枚举值、必填字段）

**Excel 导入导出：xlsx 库**
- 支持中英文表头自动映射
- 导入时根据项目名称自动解析 project_id 和 milestone_id
- 导出包含三个 Sheet（项目总览/任务清单/里程碑），中文表头

### 文件依赖关系

```
server.js ──requires──> db.js (init, db对象)
         ──requires──> routes/projects.js ──uses──> db
         ──requires──> routes/tasks.js ──uses──> db
         ──requires──> routes/milestones.js ──uses──> db
         ──requires──> routes/excel.js ──uses──> db, multer, xlsx
         ──requires──> routes/ai-edit.js ──uses──> db, services/ai-service
         ──requires──> routes/dashboard.js ──uses──> db
         ──serves──> public/index.html (Vue 3 SPA)
```

### 数据库表结构

```sql
projects (id PK, name, description, status, start_date, end_date, owner, created_at, updated_at)
milestones (id PK, project_id FK->projects CASCADE, name, date, status, deliverables, created_at, updated_at)
tasks (id PK, project_id FK->projects CASCADE, title, assignee, priority, status, start_date, due_date, milestone_id FK->milestones SET NULL, notes, sort_order, created_at, updated_at)
```

### API 端点

- /api/projects — CRUD
- /api/tasks — CRUD + 状态快速变更 + 批量排序
- /api/milestones — CRUD
- /api/excel/import — 上传Excel导入
- /api/excel/export — 下载Excel导出
- /api/ai-edit — AI语义编辑预览
- /api/ai-edit/apply — AI语义编辑应用
- /api/dashboard/stats — 仪表盘聚合统计

### 前端页面

1. 仪表盘：统计卡片 + 项目卡片网格 + 逾期任务列表 + 近期里程碑
2. 看板：四列泳道（Todo/Doing/Review/Done），HTML5 原生拖拽
3. 任务列表：筛选/排序表格，双击行内编辑
4. 里程碑：CSS 时间线视图
5. AI助手：右下角浮窗，自然语言输入→预览变更→确认应用

### 启动方式

```bash
# 1. 配置 API Key
# 编辑 .env 文件，填入 ANTHROPIC_API_KEY=sk-ant-xxx

# 2. 安装依赖
npm install

# 3. 启动
node server.js
# 访问 http://localhost:3000
```

## 2026-05-09 状态流配置化 + DeepSeek API 接入

### 变更
1. **新增 config.js** — 所有可配置项集中管理：
   - `TASK_STATUSES` 任务状态流（key/label/color）
   - `TASK_PRIORITIES` 优先级定义
   - `AI_CONFIG` AI 提供商配置（支持 deepseek/anthropic 切换）
   - 辅助函数 `getStatusKeys()` `getStatusLabel()` `getStatusColor()`
   
2. **后端配置化** — db.js / 6个路由文件 / ai-service.js 全部改为读取 config 而非硬编码

3. **前端动态化** — 从 `/api/config` 加载配置：
   - 看板列从 config 动态生成
   - 状态下拉选项 v-for 渲染
   - 状态标签/颜色/终态判断全部从 config 读取
   - 修改 config.js 重启即生效，无需改前端代码

4. **AI 切换为 DeepSeek**：
   - 使用 OpenAI 兼容的 Chat Completions API
   - endpoint: `https://api.deepseek.com/chat/completions`
   - 通过 `.env` 中 `AI_PROVIDER=deepseek` 切换
   - 保留 Anthropic 支持，设 `AI_PROVIDER=anthropic` 即可切回

### 使用方式
```bash
# .env 配置
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=sk-xxx
```

### 自定义状态流
编辑 `config.js` 中 `TASK_STATUSES` 数组，增删改状态项，重启服务即可。

---

## 2026-05-09 任务状态改为研发流程六阶段

### 变更
将原来的 `todo/doing/review/done` 四阶段改为研发六阶段：

| 旧状态 | 新状态 | 中文 |
|---|---|---|
| todo | research | 调研 |
| - | design | 设计 |
| doing | dev | 开发 |
| review | test | 测试 |
| - | staging | 预发版 |
| done | released | 已上线 |

### 影响范围
- `db.js`: CHECK 约束 + 种子数据
- `routes/tasks.js`, `excel.js`, `milestones.js`, `dashboard.js`, `ai-edit.js`: 默认值和状态过滤
- `services/ai-service.js`: System Prompt 枚举值 + 校验数组
- `public/index.html`: 看板 6 列、CSS 颜色、badge、下拉选项、计算逻辑

---

## 2026-05-09 Bug 修复

### 修复内容
- **数据绑定断裂**：模板中 6 处 `v-for="p in projects"` 和 2 处 `v-for="ms in milestones"` 缺少 `store.` 前缀，导致页面无法渲染项目列表和里程碑数据。Vue 3 Composition API 中 `reactive()` 对象的属性不会在模板中自动展开，必须通过对象路径访问。
- **仪表盘增强**：添加任务状态分布条（彩色堆叠条）、项目任务完成数、人员负载进度条，左-右双栏布局信息密度更高。

### 根本原因
Vue 3 `setup()` 返回 `store` (reactive 对象)，模板中直接用 `projects` 是访问不到的。需要通过 `store.projects` 访问。此前只在返回对象中包含 `store`，其内部属性不会像 Options API 的 `data()` 那样被展平。

### 待优化项
- [ ] 看板拖拽时避免误触卡片点击
- [ ] 任务列表添加分页（当前全量加载）
- [ ] 多人协作时的实时刷新
- [ ] Windows 服务注册为开机自启

---

## 2026-05-09 端口占用自动释放

### 变更
- **server.js** 新增 `freePort()` 函数：启动时检测 Windows 端口占用并自动 kill 旧进程

### 原理
- 使用 `netstat -ano | findstr ":3000"` 查找 LISTENING 状态的 PID
- 使用 `taskkill -pid <PID> -f` 强制终止旧进程
- 仅在 Windows 平台执行，其他平台跳过
- 命令超时 3 秒，失败静默继续（端口空闲时 `findstr` 返回非零退出码，catch 住即可）

### 解决的问题
用户每次关闭终端后重新 `node server.js` 都会遇到 `EADDRINUSE` 错误——Windows 终端强制关闭时不会触发 Node 进程的 SIGINT/SIGTERM，进程成为孤儿继续占用端口。此前只能手动 `netstat` + `taskkill`。现在启动时自动处理。

---

## 2026-05-09 AI apply 事务错误修复

### 问题
用户使用 AI 面板确认变更时报错：`cannot rollback - no transaction is active`

### 根因
1. sql.js 的 `exec('BEGIN TRANSACTION')` 不可靠，事务可能未真正启动
2. 操作执行失败后，catch 块调用 `db._db.exec('ROLLBACK')`，因事务不存在而抛出 "cannot rollback"
3. ROLLBACK 的错误**掩盖了原始错误**——用户看不到真正是什么操作失败了，只看到事务回滚失败

### 修复
- **db.js**: `transaction()` 改用 `db._db.run()` 替代 `exec()`，ROLLBACK 加 try-catch 防止掩盖原始错误
- **routes/ai-edit.js**: 移除 `db.transaction()` 包装，改为 `executeOne()` 逐条执行，与种子数据插入方式一致
- 逐条执行意味着部分操作可能成功、部分失败（非原子性），但在 1-3 人场景下可接受，且 sql.js 从一开始就不支持可靠事务

---

## 2026-05-09 v2.0 四层架构重构 + 人天加权进度

### 重构目标
1. 引入四层架构：项目组 → 项目 → 功能 → 任务
2. 分离项目状态（研发六阶段）与任务状态（执行五状态）
3. 新增任务类型（设计/开发/测试/上线），对应项目阶段
4. 进度计算从简单百分比改为**人天加权**（10人天任务的影响力是0.5人天的20倍）
5. 新增风险检测：逾期任务、风险任务、逾期项目、进度落后项目

### 数据模型变更

**新增 project_groups 表**：纯命名空间容器，不计算状态/进度，项目可选归属于某个项目组。

**projects 表变更**：
- 新增 `group_id` FK → project_groups
- status 从 `active|completed|on_hold|cancelled` 改为 `research|design|dev|test|staging|released`（研发六阶段）

**新增 features 表**：Project → Feature → Task 中间层，按功能拆分项目。字段：project_id, name, description, type(design|dev|test|release), sort_order。纯分组容器，无独立状态。

**tasks 表变更**：
- 新增 `feature_id` FK → features
- 新增 `type` (design|dev|test|release) — 任务类型
- 新增 `estimated_days` (REAL) — 预计人天，进度权重基础
- 新增 `actual_days` (REAL) — 已花费人天
- 移除旧的 `progress` 字段（改为自动计算）
- status 从 `research|design|dev|test|staging|released` 改为 `pending|in_progress|completed|cancelled|paused`（执行五状态）

### 进度计算算法（人天加权）

```
Task.progress = MIN(actual_days / estimated_days × 100, 100)
  - 状态→completed: actual_days 自动设为 estimated_days
  - 状态→cancelled: actual_days 自动设为 0

Project.progress = Σ(task.estimated_days × task.progress%) / Σ(task.estimated_days)
  - 非简单平均，权重由预估工作量决定
  - 示例：任务A(10人天,100%) + 任务B(0.5人天,80%) → 项目进度=91.2%，而非90%
```

### 风险检测算法

- **任务逾期**: due_date < today AND status NOT IN (completed, cancelled)
- **任务风险**: due_date 在3天内 AND actual/estimated < 80%
- **项目逾期**: end_date < today AND status != released
- **项目进度落后**: 人天加权进度 < (已过天数/总天数 × 100 - 20%)

### 项目阶段推荐

系统根据当前阶段对应类型的任务完成情况，推荐推进到下一阶段：
- design 阶段 → 所有设计任务完成 → 建议推进到 dev
- dev 阶段 → 所有开发任务完成 → 建议推进到 test
- 仪表盘显示"建议推进阶段"提示

### 文件变更清单

| 文件 | 变更类型 |
|------|---------|
| config.js | 完全重写 — 新增 PROJECT_STATUSES, TASK_STATUSES(新), TASK_TYPES, RISK_CONFIG |
| db.js | 完全重写 — 5张表（project_groups + projects(新status) + features(新) + milestones + tasks(新字段)）|
| server.js | 更新 /api/config 端点 + 新增 groups/features 路由挂载 |
| routes/groups.js | 新建 — 项目组 CRUD |
| routes/features.js | 新建 — 功能 CRUD |
| routes/projects.js | 更新 — 增加 group_id 字段 |
| routes/tasks.js | 完全重写 — feature_id, type, estimated_days, actual_days + 人天自动同步 |
| routes/dashboard.js | 完全重写 — 人天加权统计 + overdueTasks/atRiskTasks/overdueProjects/behindSchedule/projectProgresses/phaseRecommendations |
| routes/excel.js | 完全重写 — 导入导出含项目组+功能sheet + 新字段 |
| services/ai-service.js | 完全重写 — 系统提示词更新为新schema，16种操作类型 |
| routes/ai-edit.js | 完全重写 — 新增 group/feature CRUD 操作 + updated_at 人天自动同步 |
| public/index.html | 完全重写 — 5列执行状态看板 + 新增功能Tab + 人天字段 + 风险标签 + 进度落后项目展示 |

### 种子数据

3个项目组（核心业务线/内部平台）、3个项目（支付模块升级[dev]/内部工具平台[dev]/Bug修复专项[released]）、6个功能、4个里程碑、14个任务，覆盖各种状态和类型组合，演示人天加权进度计算。

### 启动方式

```bash
# 旧 pm.db 会在启动时自动删除并重建
node server.js
# 访问 http://localhost:3000
```

---

## 2026-05-09 v2.0 Bug 修复

### 修复内容

**1. 项目组无法管理**
- 问题：项目组数据仅通过种子数据写入，前端没有任何入口进行创建、编辑、删除操作
- 修复：
  - header 新增"项目组"按钮，点击弹出管理窗口
  - 管理窗口展示已有项目组列表，每个项目组有编辑/删除按钮
  - 底部提供新建/编辑表单
  - 删除项目组时级联将关联项目的 group_id 置为 NULL（数据库 ON DELETE SET NULL）
- 涉及文件：[public/index.html](public/index.html) — group modal 完全重写 + 新增 `editGroup()`/`deleteGroup()` 方法

**2. 任务列表缺少负责人筛选**
- 问题：任务列表有项目、状态、类型、优先级、搜索筛选，但缺少负责人维度
- 修复：
  - 筛选栏新增"全部负责人"下拉框
  - 选项从当前已加载任务中自动去重提取（`uniqueAssignees` computed）
  - 选中后触发 `loadTasks()` 按 assignee 过滤
- 涉及文件：[public/index.html](public/index.html) — filters 对象增加 `assignee` 字段 + 新增 `uniqueAssignees` computed

---

## 2026-05-09 项目列表 Tab + 项目功能管理

### 问题
1. "项目列表"标签在 tabs 数组中已定义但无对应模板（点击后显示空白）
2. "功能"模板存在但引用 `activeTab==='features'`，该 tab 不在 tabs 数组中，代码永不可达
3. 创建完项目后无法对项目信息进行编辑、删除等管理操作
4. 创建项目时无法同时填写该项目包含的功能
5. 缺少对功能的增删查改管理入口

### 修复内容

**1. 模板重组 — "功能列表"替换为"项目列表"**
- 删除孤立的功能卡片模板（`v-if="activeTab==='features'"`）
- 新增项目列表 Tab 模板（`v-if="activeTab==='projects'"`）：
  - 表格视图展示所有项目，列：项目名称、项目组、状态、负责人、日期范围、进度、功能数、任务数、操作
  - 支持按项目组筛选（`projListGroupFilter` + `filteredProjectList` computed）
  - 每行操作按钮：**功能**（打开功能管理）、**编辑**（打开项目编辑弹窗）、**删除**（级联删除确认）
  - 状态 badge 使用 `projectStatusColor()` 动态着色
  - 进度条使用人天加权 `projectProgress()` 计算

**2. 项目编辑/删除功能**
- `openProjectModal(p)` 传入项目对象时进入编辑模式，回填所有字段
- `saveProject()` 区分创建/更新：编辑时调用 `PUT /api/projects/:id`，更新时不处理 features 字段
- `deleteProject(id)` 确认后调用 `DELETE /api/projects/:id`，数据库 CASCADE 自动删除关联的功能、任务、里程碑

**3. 创建项目时填写初始功能**
- 新建项目模态框底部新增"初始功能（可选）"区域（`v-if="!editingProject"`）
- 动态数组 `projectForm.features[]` 支持添加/删除功能行
- 每行字段：功能名称、类型（design/dev/test/release）、描述、删除按钮
- `saveProject()` 创建项目后遍历 `projectForm.features`，逐个调用 `POST /api/features` 创建功能

**4. 功能管理模态框**
- 新增 `showFeatureManage` 模态框，展示指定项目下的功能列表
- 每项功能显示：名称、类型 badge、描述、关联任务数、人天、进度
- **内联编辑**：点击编辑按钮进入行内编辑模式（名称/类型/描述输入框），确认后调用 `PUT /api/features/:id`
- **删除功能**：确认后调用 `DELETE /api/features/:id`，关联任务的 feature_id 置 NULL（ON DELETE SET NULL）
- **新增功能**：底部表单输入名称/类型/描述，回车或点击"添加功能"按钮调用 `POST /api/features`

**5. 新增 JavaScript 变量与方法**

| 变量/方法 | 类型 | 用途 |
|----------|------|------|
| `projListGroupFilter` | ref | 项目列表的项目组筛选条件 |
| `filteredProjectList` | computed | 按项目组筛选后的项目列表 |
| `projectFeatureCount(pid)` | function | 统计项目下功能数量 |
| `projectTaskCount(pid)` | function | 统计项目下未取消任务数量 |
| `deleteProject(id)` | async function | 删除项目（含确认提示） |
| `showFeatureManage` | ref | 功能管理模态框开关 |
| `featureManageProject` | ref | 当前管理功能的目标项目 |
| `projectFeaturesList` | computed | 目标项目下的功能列表 |
| `newFeatureForm` | reactive | 新增功能表单 `{name, type, description}` |
| `editFeatureForm` | reactive | 编辑功能表单 `{name, type, description}` |
| `editingFeatureId` | ref | 当前行内编辑的功能 ID（null=非编辑态） |
| `openFeatureManageModal(p)` | async function | 打开功能管理模态框 |
| `addFeatureToProject()` | async function | 向目标项目添加功能 |
| `startEditFeature(f)` | function | 进入功能行内编辑模式 |
| `saveEditFeature(f)` | async function | 保存功能编辑 |
| `cancelEditFeature()` | function | 退出功能行内编辑 |
| `deleteFeature(id)` | async function | 删除功能（含确认提示） |

**6. 键盘快捷键更新**
- Escape 键关闭模态框列表增加 `showFeatureManage`

### 涉及文件
- [public/index.html](public/index.html) — 所有变更集中在此单文件：
  - 模板：`features` Tab 替换为 `projects` Tab + 功能管理模态框 + 项目模态框增加功能区域
  - JS：新增 ~15 个变量/方法，更新 `projectForm`、`openProjectModal()`、`saveProject()`、`onKeydown()`、return 导出对象

---

## 2026-05-10 仪表盘项目卡片增加分阶段进度

### 问题
仪表盘项目卡片只展示项目总进度（单一人天加权百分比），无法看到各阶段（设计/开发/测试/上线）的独立进度。对于处于"开发中"阶段的项目，用户需要知道设计任务的完成情况、开发任务的推进情况、测试任务的准备情况等。

### 实现

**1. 新增 `stageProgress(pid)` 函数**
- 按任务类型（design/dev/test/release）分别计算人天加权进度
- 返回 4 个阶段对象数组：`[{ type, label, progress, tasks, estimated, earned }]`
- 进度算法与总进度一致：`Σ(estimated_days × MIN(actual_days/estimated_days, 1)) / Σ(estimated_days) × 100`
- 当某阶段无任务时返回 progress: 0, tasks: 0

**2. 项目卡片增加阶段进度条**
- 总进度条下方增加 4 列阶段小进度条（设计/开发/测试/上线）
- 每列显示：阶段标签名 → 细进度条（对应类型颜色） → 百分比数字
- 鼠标悬停 tooltip 显示详细信息：任务数、人天 earned/estimated
- 所有阶段进度条等宽排列（`flex:1`），视觉上一目了然

**3. 设计原则**
- 不修改种子数据（db.js 未变更）
- 四阶段标签名复用 `taskTypeLabel()` 从 `/api/config` 动态获取，保持配置化
- 进度条颜色使用 `taskTypeColor()` 保持类型色彩语义一致

### 涉及文件
- [public/index.html](public/index.html)
  - 模板：仪表盘项目卡片增加阶段进度区域（4 列等宽小进度条 + tooltip）
  - JS：新增 `stageProgress()` 函数 + `return` 导出对象增加 `stageProgress`
