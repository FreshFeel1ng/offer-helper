# offer-helper · CLI 契约（给 AI Agent）

> BOSS 直聘求职自动化工具的机器接口：`offerhelper` 命令 **20 条**，`stdout` 只输出一段 JSON 信封。
> 人看的说明在 [README](README.md)；工程细节在 [CLAUDE.md](CLAUDE.md)。

## 安装

```bash
git clone https://github.com/FreshFeel1ng/offer-helper.git
cd offer-helper
pip install -e .              # 注册 offerhelper 入口
playwright install firefox    # 浏览器自动化
```

## 第一分钟

```bash
offerhelper server --start --port 8010   # 后台起主服务（python -m boss.app）
offerhelper doctor                       # 环境诊断
offerhelper schema                        # 拿到本契约（20 条命令 + 参数）
offerhelper status                        # 浏览器 / 登录态
```

判定标准：

- `doctor` → `ok: true`（`checks.browser.ok`、`checks.ai_key.ok` 为 true 才算齐）
- `status` → `data.browser_running: true`
- 若为 `false`：让用户在 `http://127.0.0.1:8010` 打开控制台 → 顶部「启动浏览器」→ 扫码登录

后端地址可用环境变量 `OFFERHELPER_API` 覆盖（默认 `http://127.0.0.1:8010`）。

---

## 核心闭环

```bash
offerhelper search "AI Agent" --city 广州 --welfare 双休,五险一金
offerhelper jobs --status pending --limit 20
offerhelper analyze <job_url> --title "AI开发工程师"
offerhelper scan                 # 可选：把当前浏览器页面上（用户手动调筛后）的岗位入库
offerhelper scan-apply           # 可选：扫描当前页并批量投递
offerhelper apply-batch          # 或：投递数据库里所有待投递
offerhelper stats                # 投递漏斗
```

> `scan` / `scan-apply` 作用于**当前浏览器页面**：必须先 `search` 或让用户在控制台搜完。
> 这两个命令**没有翻页参数**（早期文档里的 `--max-pages` 已不存在）。

---

## 命令参考（20 条）

| 命令 | 参数 | 说明 |
|------|------|------|
| `version` | — | 版本号 |
| `schema` | — | 输出本契约 JSON |
| `search` | `<keyword>` `--city` `--welfare` `--count` | 搜索岗位（`--count` 默认 60），结果入本地库 |
| `status` | — | 浏览器 / 监控状态 + 今日统计 |
| `stats` | — | 投递漏斗 |
| `jobs` | `--status` `--limit` | 岗位列表（pending / applied / replied） |
| `apply` | `<job_url>` | 投递单个 |
| `apply-batch` | `--status` | 批量投递（默认 pending，上限 200 条） |
| `scan` | — | 扫描当前页面岗位（不投递） |
| `scan-apply` | — | 扫描当前页面并批量投递 |
| `smart-send` | `--keyword` `--city` `--districts` `--company-size` `--yes` | 搜索 → 按公司分组 → 挑最高职级 HR → 批量投递 |
| `conversations` | — | HR 会话列表 |
| `chat` | `<conv_id>` | 聊天记录 |
| `send` | `<conv_id>` `--msg` | 手动发消息 |
| `analyze` | `<job_url>` `--title` `--company` `--desc` | AI 岗位匹配分析 |
| `shortlist` | `list` / `add --job-url …` / `remove --id …` | 候选池 |
| `login` | — | 重新扫码登录 |
| `doctor` | — | 环境诊断 |
| `server` | `--start` / `--stop` / `--port` | 后台服务管理；不带参数查状态 |
| `restart` | `--port` | 杀旧进程 + 起新服务 |

---

## 输出契约

所有命令 `stdout` 只有一段 JSON：

```json
{
  "ok": true,
  "command": "search",
  "data": {
    "jobs_found": 23,
    "saved": 23,
    "jobs": [
      {
        "id": 12,
        "job_title": "AI开发工程师",
        "company": "XX科技",
        "salary": "15-25K",
        "city": "广州",
        "experience": "3-5年",
        "education": "本科",
        "job_url": "https://www.zhipin.com/job_detail/xxx.html",
        "hr_name": "王女士",
        "status": "pending"
      }
    ]
  },
  "error": null
}
```

约定：

- 四个键固定存在：`ok` / `command` / `data` / `error`；**没有 `pagination` / `hints`**
- `data` 就是后端接口返回的 JSON 原文（`search` 是 `{jobs_found, saved, jobs}`，`jobs` 是 `{jobs, total?}` 之类），
  以实际返回为准，不要硬编码字段
- `stdout` 只有 JSON；日志、进度、确认提示都走 `stderr`
- exit `0` = `ok: true`；exit `1` = `ok: false`

### 失败示例

```json
{ "ok": false, "command": "search", "data": null, "error": "HTTP 503: 浏览器未启动，请先到设置Tab点击「启动浏览器」" }
```

`error` 里带 HTTP 状态码，按它判断该做什么：

| error 特征 | 含义 | Agent 动作 |
|------------|------|-----------|
| `HTTP 503` | 主服务未启动 / 浏览器未启动 | `offerhelper server --start`，或让用户启动浏览器 |
| `HTTP 429` | 触发每日投递上限 | 停止投递，告知用户明天再试 |
| `HTTP 500` | 搜索/投递执行失败 | 读 `detail`，多为页面改版或风控，停止自动化并提示用户 |
| `HTTP 404` | 目标记录不存在 | 先 `jobs` / `conversations` 拿到正确 id |

---

## 调用示例

### Python（subprocess）

```python
import json, subprocess

def offerhelper(*args):
    r = subprocess.run(["offerhelper", *args], capture_output=True, text=True)
    return json.loads(r.stdout)

res = offerhelper("search", "AI Agent", "--city", "北京")
if res["ok"]:
    jobs = res["data"]["jobs"]
    print(f"找到 {res['data']['jobs_found']} 个岗位，入库 {res['data']['saved']} 个")

q = offerhelper("doctor")
print("环境 OK" if q["ok"] else q["checks"])
```

### Node.js / TypeScript

```ts
import { execFileSync } from 'node:child_process';

function offerhelper(...args: string[]) {
  return JSON.parse(execFileSync('offerhelper', args, { encoding: 'utf8' }));
}

const r = offerhelper('jobs', '--status', 'pending', '--limit', '10');
console.log(r.data.jobs.length);
```

### Shell

```bash
result=$(offerhelper search "Golang" --city 北京)
echo "$result" | python3 -c "import sys,json; d=json.load(sys.stdin); sys.exit(0 if d['ok'] else 1)"
```

---

## 安全与合规

- 仅用于个人账号；每日投递上限默认 15 条，超限接口直接返回 429
- 投递间隔带随机延迟，**不要禁用**，也不要用 `while true` 连续投递
- 触发风控（验证码 / 限流 / 封禁）时立即停止，让用户回平台手动操作
- AI 回复内容由设置页的简历摘要与风格决定，Agent 无法改写
- 密钥只存在于本地数据库，出问题时不要把 `settings` 表内容贴到公开渠道

---

## Agent 规则模板

```markdown
当用户要求搜索职位、投递岗位、查看聊天等 BOSS 直聘操作时：
1. 先运行 offerhelper doctor；browser_running=false 时提示用户在 http://127.0.0.1:8010 启动浏览器并扫码
2. 运行 offerhelper schema 获取最新命令与参数（不要硬编码）
3. 按意图调用命令，解析 stdout 的 ok / data / error
4. ok=false 时按 error 里的 HTTP 状态码给出可操作建议（503→起服务，429→等明天）
5. 不要循环投递；批量操作前先向用户确认范围
```

## License

MIT
