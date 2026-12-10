<div align="center">

# 🎯 offer-helper

### AI 驱动的求职自动化工作台 · Web 控制台 + CLI + 桌面外壳

> 岗位搜索 · 多维筛选 · 批量投递 · AI 接管聊天 · 微信/简历自动交换  
> JD 匹配分析 · 简历优化 · 沟通建议 · 实时面试辅助 · 模拟面试  
> 模型 / 向量化 / 文档解析三类服务都能换提供商 · 数据与密钥只存本地

<br>

[![Python](https://img.shields.io/badge/Python-≥3.10-3776AB?logo=python&logoColor=white&style=for-the-badge)](https://python.org)
[![License](https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge)](LICENSE)
[![CLI](https://img.shields.io/badge/CLI-20_Commands-ec4899?style=for-the-badge)](#-cli-20-条命令)
[![Web](https://img.shields.io/badge/Web-Light_UI-8b5cf6?style=for-the-badge)](#-web-控制台)
[![AI](https://img.shields.io/badge/AI-多提供商-3b82f6?style=for-the-badge)](#-ai-能力)

<br>

[**项目简介**](#-项目简介) · [**安装**](#-安装) · [**快速开始**](#-快速开始) · [**Web 控制台**](#-web-控制台) · [**CLI**](#-cli-20-条命令) · [**面试服务**](#-面试服务-8001) · [**API**](#-api-参考) · [**隐私**](#-隐私与数据) · [**排障**](#-排障)

<br>

```
offerhelper search "Python" --city 广州 --welfare 双休,五险一金
offerhelper scan-apply
offerhelper smart-send --keyword 后端 --city 深圳 --yes
```

</div>

---

## 📌 项目简介

offer-helper 是一个**跑在自己电脑上**的求职工作台，把 BOSS 直聘（zhipin.com）上重复的体力活交给程序：
搜索、筛条件、批量投递、盯着 HR 回复、按 JD 优化简历、面试前临时抱佛脚。

- **两个进程**：主服务 `8010`（FastAPI + Playwright 浏览器自动化 + AI），面试服务 `8001`（实时面试辅助 + 模拟面试）
- **三套界面**：Web 控制台（日常操作，浅色单页应用，无构建步骤）、CLI `offerhelper`（20 条命令，stdout 只输出 JSON）、
  Electron 桌面外壳（可选，双击启动、自动拉起后端）
- **三类 AI 服务都能换**：对话模型（42 家提供商目录 + 自定义）、向量化（任意 OpenAI 兼容 `/embeddings`）、
  文档解析（本地 / MinerU / LlamaParse / Unstructured / 自定义 HTTP）
- **本地优先**：投递记录、聊天、简历、向量、密钥全在本地 SQLite / 本地文件里，不上传任何服务器

```
设置页配置 AI → 启动浏览器扫码登录 → 搜索岗位 → 一键投递 → AI 接管聊天 → 面试辅助
```

---

## ✨ 功能一览

| 模块 | 能力 |
|------|------|
| 🔍 搜索 | 全国城市（BOSS 全量城市列表，断网回退 50+ 个常用城市）；薪资 / 经验 / 学历 / 公司规模 / 融资阶段 / 福利关键词多维筛选；多区、多规模组合 |
| 🚀 投递 | Web/CLI 都能投：搜索页「一键投递 / 翻5页」= 搜索 1/5 页 → 公司去重 + 跳过 HR 不活跃 → 批量投递；投递记录页「一键投递待投递」= 库里 pending 批量投；智能投递（`/api/companies/*`：按公司聚合、挑最高职级 HR）；CLI 也支持单个 / 批量 / 扫描当前页投递 |
| 💬 聊天 | AI 自动接管回复（人格化，2-4 句）；自动交换微信 / 简历 / 电话；BOSS 系统简历索取自动同意；转人工检测；未读消息 DOM + DB 双重兜底 |
| 🧠 AI 分析 | JD 匹配度（分数 / 匹配技能 / 差距 / 决策 / 风险 / 建议问题）；简历优化（6 维度建议 + 项目改写示例）；沟通建议（破冰 / 避雷 / 跟进 / 引导面试）。后两者 24h 缓存 |
| 🤖 AI Agent | Plan-then-Execute：一次规划 → 批量执行 → 异常重规划 → 总结；17 个工具（14 原子 + 3 复合技能），WebSocket 实时推送思考过程 |
| 🎤 面试辅助 | 简历上传解析（多解析服务）→ 问题分类 → 关键词 / 向量双模式检索 → 流式口语化回答；模拟面试：出题 → 逐轮评分 → 标准答案 → 综合报告 |
| ⚙️ 设置 | 模型 / 向量化 / 文档解析三个「提供商 + 密钥」分区，个人资料、招呼语（模板 / 智能）、频率限制、过滤规则、调试开关 |
| ⌨️ CLI | 20 条命令，`stdout` 只有 JSON 信封，专供 AI Agent / 脚本调用 |
| 🖥️ 桌面 | Electron 外壳：启动画面 → 拉起 Python 后端 → 载入控制台，关窗一起退出 |

> 「知识库」「知识库问答」两个标签页 UI 已就位，但后端尚未接入（`loadKbStats` / `doKbImport` / `qaAsk` 还是空函数），
> 目前请以「模拟面试」与「AI面试」使用面试相关能力。

---

## ⚠️ 合规边界

| | 边界 |
|---|------|
| ✅ | 仅用于**个人账号**求职辅助 |
| ✅ | 每日投递有**上限**（默认 15 条，可调） |
| ✅ | 风控触发时**自动冷却退避**（rate_limit 120s / captcha 600s / banned 3600s，连续触发翻倍） |
| ❌ | 不得批量注册、商业采集、规避风控 |
| ❌ | 触发风控时立即停止自动化，回平台手动操作 |

---

## 📦 安装

要求 **Python ≥ 3.10**。主服务与 CLI：

```bash
git clone https://github.com/FreshFeel1ng/offer-helper.git
cd offer-helper

pip install -e .              # 主服务依赖 + 注册 offerhelper 命令
playwright install firefox    # 浏览器自动化（首次需要下载 Firefox）
```

面试服务可选（实时面试辅助 / 模拟面试 / 简历解析要用）：

```bash
pip install -r interview/requirements.txt
```

> Windows 若 `playwright install` 失败，见[排障](#-排障)。

### 🗄️ 数据库（零配置）

SQLite（WAL 模式），首次启动自动建表，文件默认在 `.boss_profile/boss_state.db`：

```bash
cp .env.example .env
# 编辑 .env 可改：BOSS_DB_PATH=D:/data/offer_helper.db
```

共 9 张表：投递记录、HR 会话、聊天消息、候选池、每日统计、设置、线下面试地点、Token 用量、模拟面试记录。
表结构见 [`schema.sql`](schema.sql)（参考用，程序启动时会自动建表并给老库补列）。

---

## 🚀 快速开始

```bash
# 1. 启动主服务（必须是 -m boss.app：boss 是包，直接跑文件会 ImportError）
python -m boss.app --port 8010
#    或者用 CLI 在后台起一个：
offerhelper server --start --port 8010

# 2. 打开控制台
#    http://127.0.0.1:8010

# 3. 设置页 → 模型 → 选一家提供商（或自定义 API）→ 填密钥 → 保存并使用
#    「向量化」「文档解析」可选，不配也能正常跑

# 4. 顶部「启动浏览器」→ 扫码登录 BOSS 直聘

# 5. 岗位搜索 → 填关键词 → 搜索 → 一键投递 / 翻5页 / 智能投递
```

可选参数：`--host`（默认 `127.0.0.1`）、`--auto-start`（启动时顺手拉起浏览器）。

---

## 💻 Web 控制台

浅色简洁风（中性灰阶 + 单一蓝色主色），手写 HTML/CSS/Vanilla JS，**无构建步骤、无 CDN**
（`tom-select` 随仓库分发）。

| 标签页 | 状态 | 说明 |
|--------|:----:|------|
| 岗位搜索 | ✅ | 卡片视图（薪资/公司/规模/行业/区域/HR 活跃度/法人标记）、多维筛选、批量搜索、智能投递弹窗；「一键投递」「翻5页」= 搜索（1/5 页）→ 去重/跳过不活跃 HR → 批量投递，结果直接在页面上汇总 |
| 投递记录 | ✅ | 投递漏斗（待投递 → 已投递 → HR 回复 → 面试）、按状态筛选；「一键投递待投递」= 把库里 pending 的岗位批量投出去（同样走去重 / HR 活跃度过滤 + 每日额度保护） |
| 聊天 | ✅ | 微信风格气泡、AI 代发角标、未读红点、手动发送、暂停/恢复 AI |
| 微信记录 | ✅ | 已交换的 HR 微信列表 |
| 转人工 | ✅ | HR 要求转人工的会话 |
| 设置 | ✅ | 模型 / 向量化 / 文档解析 / 个人资料 / 招呼语 / 高级设置 / 系统 |
| AI Agent | ✅ | 输入求职目标，实时看规划与执行步骤 |
| 模拟面试 | ✅ | 需要面试服务（8001）：出题、作答、评分、报告 |
| AI 面试 | ✅ | 实时面试辅助面板（语音转写、流式回答、简历上传、启动/停止 8001 服务） |
| 知识库 | 🚧 | 导入表单已就位，后端未接 |
| 知识库问答 | 🚧 | 同上 |

顶部有全局状态点（浏览器在线 / 监控中）、今日待投递数，以及「启动浏览器」「停止」按钮；设置页底部有「重新扫码登录」。

---

## ⚙️ 设置页

| 分区 | 内容 |
|------|------|
| 模型 | 一家提供商一行：42 家内置目录（照抄 dsh pi-ai）+ 自定义 API；密钥只写不读；「获取可用模型」问提供商要 `/models` |
| 向量化 | 任意 OpenAI 兼容 `/embeddings` 服务（默认硅基流动 BGE-M3），历史 JD 相似度、简历语义检索 |
| 文档解析 | 本地解析 / MinerU / LlamaParse / Unstructured / 自定义 HTTP；云端失败自动回退本地 |
| 个人资料 | 所在城市、微信号、简历摘要（AI 聊天与简历优化的素材） |
| 招呼语 | 固定模板（`{job_title}` 占位）或智能模式（AI 读 JD + 简历生成）+ 自定义 Prompt |
| 高级设置 | 每日投递上限、回复间隔、会话冷却、HR 不活跃跳过阈值、公司去重、自动回复开关、回复风格、系统 Prompt、LLM 上下文日志 |
| 系统 | 保存设置、重新扫码登录、浏览器/监控状态 |

> 密钥只写不读：接口只回「已配置」+ 掩码提示（`sk-…abcd`），留空表示保持已存的那把。
> 旧版 `ai_api_key` / `siliconflow_api_key` / `mineru_api_token` 首次读取会自动迁移成对应提供商。

---

## 🤖 AI 能力

### 模型提供商

- **内置目录**：42 个 route id（deepseek / openrouter / anthropic / google / groq / moonshotai / zai / xiaomi / minimax /
  qwen-token-plan …），选中即带出默认地址、密钥环境变量名和模型目录
- **自定义**：任何 OpenAI Chat Completions 兼容地址（中转站、自建服务）
- 对话、向量化、文档解析是**三套独立配置**，互不影响

### 三个智能体（`/api/jobs/*`）

1. **岗位分析** `POST /api/jobs/analyze` — 匹配度、匹配/缺失技能、决策（值得投/谨慎/放弃）、风险、建议提问
2. **简历优化** `POST /api/jobs/optimize-resume` — 核心结论、JD 核心要求、匹配差距、关键词、项目改写示例、行动清单（24h 缓存）
3. **沟通建议** `POST /api/jobs/chat-suggestion` — 破冰话题、避雷点、跟进话术、引导面试、沟通风格（24h 缓存）

### Agent（`/api/agent/run`）

Plan-then-Execute：一次规划 → 按序执行 → 异常重规划 → 总结，默认 12 步（`max_steps` 可调），优先用复合技能：

| 工具 | 说明 |
|------|------|
| `search_jobs` / `list_jobs` / `get_job_detail` | 搜索、列出、读取岗位详情 |
| `analyze_jd` / `optimize_resume_for_jd` / `get_chat_suggestion` | 三个 AI 能力 |
| `apply_job` / `batch_apply` | 投递 |
| `list_conversations` / `get_chat_messages` / `generate_reply` | 会话相关 |
| `get_status` / `get_stats` / `preview_companies` | 状态、统计、公司画像 |
| ⚡ `smart_scan` | 搜索 + 批量 AI 分析（替代 search→detail×N→analyze×N） |
| ⚡ `prepare_application` | 详情 + 匹配 + 简历优化 + 沟通策略，一步到位 |
| ⚡ `smart_apply` | 分析 + 匹配门槛 + 自动投递，达标才投 |

---

## 🎤 面试服务 8001

独立进程，主服务通过 `/api/assistant/start|stop` 管理它（也可以在「AI面试」标签页里点按钮）。
手动启动：

```bash
pip install -r interview/requirements.txt
cd interview
python -m uvicorn main:app --port 8001
```

| 能力 | 说明 |
|------|------|
| 实时面试辅助 | 语音转写文本 → 问题分类（技术/行为/系统设计/编码/项目/职业/薪资/通用/追问）→ 检索简历 → 流式口语化回答 |
| 简历解析 | `/api/assistant/resume/upload`：按设置页选中的解析服务解析 PDF/DOCX，LLM 抽取项目与工作经历 |
| 语义检索 | `keyword` 关键词打分 或 `vector` 向量余弦（块向量缓存 `interview/data/resumes/<session>/_embeddings/`，失败回退关键词） |
| 模拟面试 | `/ws/mock`：出题（含历史薄弱点靶向）、逐轮评分、标准答案、综合报告，报告落 `mock_interviews` 表 |

> 解析服务默认「本地解析」，扫描件/双栏 PDF 建议在设置页换成 MinerU 等云端服务；云端失败会自动回退本地。

---

## 🛠️ CLI 20 条命令

安装后即获得 `offerhelper` 命令。`stdout` 只输出 JSON，`stderr` 输出日志/进度，`exit 0` 成功 / `exit 1` 失败。

| 命令 | 用法 | 说明 |
|------|------|------|
| `version` | `offerhelper version` | 版本号 |
| `schema` | `offerhelper schema` | 输出 Agent 工具描述（JSON） |
| `search` | `offerhelper search "Python" --city 广州 --welfare 双休 --count 40` | 搜索岗位（`--count` 默认 60） |
| `status` | `offerhelper status` | 浏览器状态 |
| `stats` | `offerhelper stats` | 投递漏斗 |
| `jobs` | `offerhelper jobs --status pending --limit 20` | 岗位列表（pending / applied / replied） |
| `apply` | `offerhelper apply <job_url>` | 投递单个 |
| `apply-batch` | `offerhelper apply-batch --status pending` | 批量投递数据库里的待投递 |
| `scan` | `offerhelper scan` | 扫描**当前浏览器页面**的岗位（不投递） |
| `scan-apply` | `offerhelper scan-apply` | 扫描当前页面并批量投递 |
| `smart-send` | `offerhelper smart-send --keyword 后端 --city 深圳 --yes` | 搜索 → 按公司分组 → 挑最高 HR → 批量投递（`--districts 440118,440113`、`--company-size 302,303` 多维过滤，`--yes` 跳过确认） |
| `conversations` | `offerhelper conversations` | HR 会话列表 |
| `chat` | `offerhelper chat 1` | 查看某个会话的消息 |
| `send` | `offerhelper send 1 --msg "你好"` | 手动发消息 |
| `analyze` | `offerhelper analyze <job_url> --title Python后端 --company XX --desc "JD 文本"` | AI 岗位分析 |
| `shortlist` | `offerhelper shortlist list` / `add --job-url <url> --title X --company Y` / `remove --id 3` | 候选池 |
| `login` | `offerhelper login` | 触发重新扫码登录 |
| `doctor` | `offerhelper doctor` | 环境诊断（Python / 浏览器 / 登录态 / AI Key / 今日统计） |
| `server` | `offerhelper server --start --port 8010` / `--stop` | 后台启动/停止主服务；不带参数则查运行状态 |
| `restart` | `offerhelper restart --port 8010` | 杀旧进程 + 起新服务（只匹配 boss 服务进程，不动其他 python） |

> `scan` / `scan-apply` 作用于**当前浏览器页面**：先 `offerhelper search` 或在控制台搜完，再执行。
> 没有 `--max-pages` 之类的翻页参数（旧文档里的写法已失效）。

### 输出信封

```json
{
  "ok": true,
  "command": "search",
  "data": {
    "jobs_found": 23,
    "saved": 23,
    "jobs": [{ "title": "Python后端", "company": "XX科技", "salary": "20-30K", "url": "..." }]
  },
  "error": null
}
```

- `ok` / `command` / `data` / `error` 四个键固定存在；`data` 就是后端接口返回的 JSON 原文
- 失败时 `ok: false`、`data: null`、`error` 带原因（如 `HTTP 503: 浏览器未启动...`）
- 日志与进度走 `stderr`，`stdout` 只有上面这一段 JSON

### Agent / 脚本集成

```bash
offerhelper doctor                    # 环境是否就绪
offerhelper server --start            # 确保后端在跑
offerhelper schema                    # 拿工具清单（function calling 用）
offerhelper search "Golang" --city 北京
offerhelper analyze <job_url>          # 分析单个岗位
offerhelper smart-send --keyword 后端 --city 深圳 --yes
```

CLI 的后端地址可用 `OFFERHELPER_API` 覆盖（默认 `http://127.0.0.1:8010`）。

---

## 🖥️ 桌面外壳（可选）

`desktop/` 是一个 Electron 壳：启动画面 → 自动拉起 Python 后端 → 就绪后载入控制台 → 关窗时收掉后端进程。
前端零改动（页面、静态资源、WebSocket 仍由 FastAPI 提供）。

```bash
cd desktop
npm install
npm start
```

需要本机已有可用的 Python 环境；解释器优先级：`OFFERHELPER_PYTHON` 环境变量 → 项目 `.venv` → `python` / `python3`。

---

## 📁 项目结构

```
boss/                          # 主服务（FastAPI + 浏览器自动化 + AI）
├── app.py                     # 入口：REST + WebSocket + 后台监控 + Agent + 面试子服务管理
├── automation.py              # 投递 / 聊天 / 简历微信交换（JS 原生操作 + Playwright 兜底）
├── firefox.py                 # BOSS 搜索 + 详情 XHR（页面脚本在 browser_js/）
├── browser_js/                # 注入 / evaluate 到 BOSS 页面的 JS
│   ├── anti_detect.js         # 反检测指纹伪装（add_init_script）
│   ├── boss_apply.js          # window.__bossApply：原生点击 + 逐字输入 + 发送
│   └── *_prompt / job_cards / zp_headers / links / hr_info.js   # 各抓取步骤的 evaluate 脚本
├── replier.py                 # AI 回复 + 招呼语 + 转人工判定
├── rag.py                     # 历史 JD RAG（矩阵化余弦）
├── llm_client.py              # 对话调用 + 向量化
├── ai_providers.py            # 模型提供商（42 家目录 + 自定义）
├── service_providers.py       # 向量化 / 文档解析提供商
├── geo.py                     # 城市 / 区 / 商圈编码（BOSS 接口 + 静态兜底，唯一一份城市码表）
├── state.py                   # SQLite 数据层（9 张表 + 迁移）
├── agent/                     # Plan-then-Execute Agent（prompts / tools / skills / loop）
└── static/                    # Web 控制台（dashboard.html + css + js + vendor）

interview/                     # 面试服务（独立进程 8001）
├── main.py
└── assistant/
    ├── routes.py              # REST + WS /ws/assistant
    ├── mock_routes.py         # WS /ws/mock
    ├── parsers.py             # 文档解析适配器（本地 / MinerU / LlamaParse / Unstructured / 自定义）
    ├── resume.py              # 简历解析 + 知识库（关键词 / 向量）
    ├── agent.py / classifier.py / speech.py / mock.py
    └── config.py / llm_client.py

offerhelper_cli/               # CLI（20 命令，JSON 信封）
desktop/                       # Electron 外壳
tests/                         # pytest（离线、不联网、不启浏览器）
schema.sql                     # 建表语句参考
CLAUDE.md                      # 工程说明（模块边界 / 数据契约 / 改动禁区）
SKILL.md                       # 给外部 AI Agent 的 CLI 契约
```

---

## 🔌 API 参考

主服务默认 `http://127.0.0.1:8010`。所有接口返回 JSON。

<details>
<summary><b>点击展开完整端点列表</b></summary>

### 系统与诊断

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/` | Web 控制台页面 |
| `GET` | `/static/*` | 静态资源 |
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/status` | 浏览器 / 监控状态 |
| `GET` | `/api/stats` | 投递漏斗 |
| `GET` | `/api/doctor` | 环境诊断 |
| `GET` | `/api/llm-stats` | Token 用量统计 |
| `POST` | `/api/system/start\|stop\|relogin\|heartbeat\|navigate-chat` | 浏览器生命周期 |
| `POST` | `/api/monitor/pause\|resume` | 自动回复监控 |
| `GET` | `/api/offline-interview-locations` | 线下面试地点（按城市分组） |

### 岗位与投递

| 方法 | 端点 | 说明 |
|------|------|------|
| `POST` | `/api/jobs/search` | 搜索岗位（keyword / city / welfare / districts / areas / company_size / salary / experience / degree / job_type / stage / `pages` 抓取页数，默认 1、上限 10） |
| `GET` | `/api/jobs` | 岗位列表（`?status=&limit=`） |
| `GET` | `/api/jobs/{id}` | 岗位详情 |
| `POST` | `/api/jobs/scan` | 扫描当前页面 |
| `POST` | `/api/jobs/scan-and-apply` | 扫描并投递 |
| `POST` | `/api/jobs/apply` | 投递单个 |
| `POST` | `/api/jobs/apply-batch` | 批量投递（按今日剩余额度截断，超出部分返回 `skipped_by_limit`；额度用完返回 429） |
| `POST` | `/api/jobs/{id}/skip` | 跳过 |
| `POST` | `/api/jobs/analyze` | AI 匹配度分析 |
| `POST` | `/api/jobs/optimize-resume` | AI 简历优化（24h 缓存） |
| `POST` | `/api/jobs/chat-suggestion` | AI 沟通建议（24h 缓存） |
| `GET` | `/api/companies/preview` | 公司画像 / 候选公司（keyword / company / company_id / districts / company_size / areas / mode） |
| `POST` | `/api/companies/smart-send` | 智能投递（单公司或 targets 批量） |
| `GET` `POST` | `/api/shortlists` | 候选池列表 / 添加 |
| `DELETE` | `/api/shortlists/{sid}` | 移除候选 |

### 聊天与会话

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/conversations` | 会话列表 |
| `POST` | `/api/conversations/sync-list` | 从页面同步会话列表 |
| `GET` | `/api/conversations/{id}` | 会话详情 |
| `GET` | `/api/conversations/{id}/messages` | 消息记录（`?limit=`） |
| `POST` | `/api/conversations/{id}/sync` | 同步消息 |
| `POST` | `/api/conversations/{id}/send` | 手动发消息 |
| `POST` | `/api/conversations/{id}/open` | 在浏览器里打开 |
| `POST` | `/api/conversations/{id}/pause\|resume` | 暂停 / 恢复 AI 回复 |
| `GET` | `/api/wechat-exchanges` | 已交换微信 |
| `GET` | `/api/transfer-requests` | 转人工请求 |

### 地理

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/geo/cities` | 城市分档（全量 / 热门 / 省会 / 按省分组，6h 缓存） |
| `GET` | `/api/geo/districts` | 某城市的区/商圈 |
| `GET` | `/api/geo/areas` | 某城市的行政区域（6 位 code） |

### 设置与 AI 服务

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` `PUT` | `/api/settings` | KV 设置读写（密钥只写：留空 = 保持；`clear_keys` 显式清除） |
| `GET` | `/api/ai/providers` | 模型提供商安全视图（含目录、当前使用） |
| `PUT` `DELETE` | `/api/ai/providers/{id}` | 新增/更新/删除模型提供商 |
| `POST` | `/api/ai/active` | 切换当前模型提供商 / 模型 |
| `POST` | `/api/ai/discover` | 拉取提供商 `/models` 列表 |
| `POST` | `/api/ai/test` | 测试模型提供商连接 |
| `GET` | `/api/ai/embedding/providers` | 向量化提供商 |
| `PUT` `DELETE` | `/api/ai/embedding/providers/{id}` | 增删改 |
| `POST` | `/api/ai/embedding/active\|discover\|test` | 切换 / 拉模型列表 / 测试连接 |
| `GET` | `/api/ai/parser/providers` | 文档解析提供商 |
| `PUT` `DELETE` | `/api/ai/parser/providers/{id}` | 增删改 |
| `POST` | `/api/ai/parser/active\|test` | 切换 / 测试可达性与密钥 |
| `GET` | `/api/mock/list` | 模拟面试记录列表（`?limit=`） |
| `GET` | `/api/mock/{id}` | 某次模拟面试详情 |
| `DELETE` | `/api/mock/{id}` | 删除记录 |

### Agent 与面试子服务

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/agent/tools` | Agent 工具清单（function calling schema） |
| `POST` | `/api/agent/run` | 运行 Agent（`goal` / `max_steps` / `auto_execute`） |
| `GET` | `/api/assistant/status` | 8001 子服务状态 |
| `POST` | `/api/assistant/start\|stop` | 启动 / 停止 8001 子服务 |
| `POST` | `/api/assistant/resume/upload` | 上传简历（转给 8001 解析） |

### 调试（BOSS 改版时用）

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/debug/auth` / `page-stats` / `selectors-status` | 登录态、页面元素统计、选择器状态 |
| `GET` | `/api/debug/legal-rep` / `dump-injection` | 法人信息探测、注入对象路径 |
| `POST` | `/api/debug/selector-test` | 单选择器验证 |
| `WS` | `/ws` | 截图 + 事件推送 |

</details>

### 面试服务（8001）

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/health` | 服务健康 |
| `GET` | `/api/assistant/health` | 面试助手健康 + 活跃会话数 |
| `POST` | `/api/assistant/sessions` | 创建/获取实时辅助会话 |
| `POST` | `/api/assistant/resume/upload` | 上传简历（解析 + 建索引） |
| `GET` | `/api/assistant/resume/status` | 简历状态（`?sessionId=`） |
| `POST` | `/api/assistant/resume/search-mode` | 切换 `keyword` / `vector` |
| `WS` | `/ws/assistant` | 实时辅助（`transcript` / `direct_question` / `config` / 音频捕获） |
| `WS` | `/ws/mock` | 模拟面试（`configure` / `start` / `answer` / `next` / `skip` / `report`） |

### WebSocket 事件（主服务 `/ws`）

| 分类 | 事件 |
|------|------|
| 连接 | `connected` / `pong` / `error` |
| 系统 | `system` / `safety_warning` / `session_expired` |
| 监控 | `monitor_paused` / `monitor_resumed` / `auto_reply_toggled` |
| 搜索投递 | `search_complete` / `apply_complete` / `batch_complete` / `scan_complete` / `scan_apply_complete` / `job_updated` |
| 聊天 | `new_messages` / `auto_reply_sent` / `manual_message_sent` / `wechat_exchanged` / `transfer_requested` |
| 设置 | `settings_updated` |
| Agent | `agent_started` / `agent_plan` / `agent_step` / `agent_complete` / `agent_error` |

---

## 🏗️ 技术架构

```
浏览器（Web 控制台 / Electron 外壳）
  │  HTTP REST + WebSocket /ws
  ▼
FastAPI 8010（boss/app.py）
  ├── automation.py ──Playwright/Firefox──► zhipin.com
  │                   ──window.__bossApply──► 注入 JS 原生点击/输入
  ├── firefox.py    ──fetch/XHR────────────► BOSS 搜索与详情接口
  ├── replier.py    ──对话 API─────────────► 当前模型提供商
  ├── rag.py        ──get_embeddings()─────► 当前向量化提供商
  ├── agent/*       ──规划→执行→重规划────► 工具编排 + 对话 API
  └── state.py      ──sqlite3──────────────► .boss_profile/boss_state.db

面试服务 8001（interview/main.py）
  ├── routes.py     ──WS /ws/assistant─────► 实时面试辅助（流式）
  ├── mock_routes.py──WS /ws/mock──────────► 模拟面试
  ├── parsers.py    ──HTTP─────────────────► 文档解析服务（失败回退本地）
  └── resume.py     ──embed()──────────────► 向量化提供商 + 块向量缓存

CLI（offerhelper）──httpx──► 8010
```

| 层级 | 选型 |
|------|------|
| 后端 | Python ≥ 3.10 + FastAPI + Uvicorn |
| 浏览器自动化 | Playwright + Firefox 持久化 Profile + 注入 JS 反检测 |
| 数据 | SQLite（WAL），一份库两个服务共用 |
| 前端 | dashboard.html + 手写 CSS/JS + WebSocket，无构建、无 CDN |
| 桌面 | Electron（可选） |
| AI | 任意 OpenAI Chat Completions 兼容 API（42 家目录 + 自定义） |
| 向量化 | 任意 OpenAI 兼容 `/embeddings` + numpy 内存余弦（无向量数据库） |
| 文档解析 | 本地 + MinerU / LlamaParse / Unstructured / 自定义 HTTP |

---

## 🧪 测试

全部离线：不联网、不启浏览器、每个用例一张临时 SQLite。

```bash
pip install -e ".[dev]"                 # pytest + ruff
python -m pytest -q                     # 100+ 用例
python -m pytest tests/test_rag.py -v   # 单个文件
python -m ruff check boss interview tests
```

覆盖：数据层与迁移、HTTP 契约、模型提供商（旧键迁移 / 只写密钥 / `/models` 解析）、向量化与 RAG、
转人工判定、文档解析（本地 / 各云服务 / 回退）、模拟面试 WebSocket 全流程。

---

## 🔧 排障

```bash
offerhelper doctor        # Python / 浏览器 / 登录态 / AI Key / 今日统计
offerhelper status        # 浏览器是否在跑
offerhelper server        # 主服务是否在跑（--start / --stop 控制）
```

| 问题 | 处理 |
|------|------|
| 端口被占用 | `python -m boss.app --port 8015`，或 `offerhelper restart --port 8015` |
| 浏览器启动失败 | `playwright install firefox --force` |
| 扫码后仍提示未登录 | 控制台 → 设置 → 系统 → 重新扫码登录；或 `offerhelper login` |
| AI 不回复 | 设置页检查「模型」是否选中一家、密钥是否已配置；`offerhelper doctor` 看 `ai_key` |
| 投递被风控 | 停下自动化，回平台手动操作；调低每日上限、拉大回复间隔 |
| 简历解析为空 | 换解析服务（设置页「文档解析」）；本地解析依赖 `interview/requirements.txt` 里的解析库 |
| 模拟面试打不开 | 顶部「AI面试」标签页里启动 8001 服务，或 `cd interview && python -m uvicorn main:app --port 8001` |
| 桌面壳起不来 | 检查 `OFFERHELPER_PYTHON` 是否指向能 `import fastapi, uvicorn, playwright` 的解释器 |

---

## ⚙️ 配置

| 项目 | 位置 / 默认值 |
|------|----------------|
| 主服务端口 | `--port 8010`（`--host 127.0.0.1`） |
| 控制台地址 | `http://127.0.0.1:8010` |
| 面试服务端口 | 8001（主服务管理，或手动 `uvicorn main:app --port 8001`） |
| 数据库 | `BOSS_DB_PATH`，默认 `.boss_profile/boss_state.db` |
| CLI 后端地址 | `OFFERHELPER_API`，默认 `http://127.0.0.1:8010` |
| CLI 定位项目 | `OFFERHELPER_PROJECT`（默认按 `boss/app.py` 定位） |
| 桌面解释器 | `OFFERHELPER_PYTHON`（默认项目 `.venv` → `python`） |
| 模型 / 向量化 / 解析 | 设置页，存 `settings` 表（`ai_providers` / `embedding_providers` / `parser_providers`） |
| 环境变量兜底 | `SILICONFLOW_API_KEY` / `SILICONFLOW_BASE_URL` / `MINERU_API_TOKEN`（仅当设置页没配提供商时生效） |
| `.env` | 项目根目录（启动时自动加载） |
| 运行时数据 | `.boss_profile/`（数据库 + Firefox Profile）、`interview/data/resumes/`（简历与块向量） |

> `boss/config.yaml` 是历史爬虫 `scraper.py` 的配置（智联招聘工具），不在主流程里，不用改它。

---

## 🔒 隐私与数据

仓库只包含代码，**不含任何用户数据**；运行时数据全部留在本机：

| 数据 | 位置 | 是否进仓库 |
|------|------|:--:|
| 投递记录 / 聊天 / 统计 / 设置 | `.boss_profile/boss_state.db`（可用 `BOSS_DB_PATH` 改） | ❌ 已 gitignore |
| 浏览器登录态（Cookie / 扫码会话） | `.boss_profile/` 下的 Firefox Profile | ❌ 已 gitignore |
| 简历原件 / 解析结果 / 向量缓存 | `interview/data/resumes/` | ❌ 已 gitignore |
| API 密钥 | 本地 `settings` 表，只写不读，接口只回掩码 | ❌ 从不回传 |
| 调试截图 | `_shots/` | ❌ 已 gitignore |
| `.env` / `.venv` / `uv.lock` | 项目根目录 | ❌ 已 gitignore |

建议：

- 提 issue / 截图前打码：公司名、HR 姓名、岗位链接、简历内容、密钥
- 不要打包上传 `.boss_profile/` 或 `interview/data/`（里面有完整登录态和聊天记录）
- 怀疑密钥泄露就去平台后台吊销重发
- 清空数据：停服务后删掉 `.boss_profile/` 与 `interview/data/resumes/`，下次启动自动重建

---

## 📄 License

[MIT](LICENSE)

## ⚠️ 免责声明

本项目仅供学习交流和个人求职辅助。使用请遵守 BOSS 直聘用户协议；因不当使用产生的后果由使用者自行承担。

## 🙏 致谢

- [can4hou6joeng4/boss-agent-cli](https://github.com/can4hou6joeng4/boss-agent-cli) — 设计灵感
- [Playwright](https://playwright.dev/) · [FastAPI](https://fastapi.tiangolo.com/) · [Click](https://click.palletsprojects.com/) · [tom-select](https://tom-select.js.org/)

