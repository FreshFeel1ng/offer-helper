'use strict';

/**
 * Python 后端进程托管。
 *
 * 负责：解析 Python 解释器 → 找一个空闲端口 → 拉起 `python -m boss.app --port N`
 * → 轮询 /api/health 直到就绪 → 退出时整棵进程树一起杀掉（含 8001 面试助手子进程）。
 */

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const START_PORT = 8010;
const PORT_SCAN_LIMIT = 30;
const HEALTH_TIMEOUT_MS = 120_000;
const HEALTH_POLL_MS = 400;
const LOG_MAX_BYTES = 5 * 1024 * 1024;
const TAIL_LINES = 40;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 从 start 开始找第一个能 bind 的端口 */
function findFreePort(start) {
  return new Promise((resolve, reject) => {
    const attempt = (port, tried) => {
      if (tried > PORT_SCAN_LIMIT) {
        reject(new Error(`${start}-${start + PORT_SCAN_LIMIT} 全部被占用，找不到空闲端口`));
        return;
      }
      const srv = net.createServer();
      srv.unref();
      srv.once('error', () => attempt(port + 1, tried + 1));
      srv.listen(port, '127.0.0.1', () => {
        const actual = srv.address().port;
        srv.close(() => resolve(actual));
      });
    };
    attempt(start, 0);
  });
}

/** 8010 上是否已经跑着本项目的后端（避免重复拉起第二个实例互抢数据库） */
async function detectRunningBackend(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return false;
    const body = await res.json();
    // 只认本项目：/api/health 返回 { status: 'ok', browser: ... }
    return body && body.status === 'ok' && Object.prototype.hasOwnProperty.call(body, 'browser');
  } catch {
    return false;
  }
}

class Backend {
  /**
   * @param {object} opts
   * @param {string} opts.projectRoot  项目根目录（python -m boss.app 的工作目录）
   * @param {string} opts.logDir       日志目录
   * @param {(msg: string) => void} [opts.onStatus] 启动阶段提示，用于更新启动画面
   * @param {(line: string) => void} [opts.onLog]   后端 stdout/stderr 每行回调
   * @param {(info: {code: number|null, tail: string}) => void} [opts.onExit] 非预期退出
   */
  constructor({ projectRoot, logDir, onStatus, onLog, onExit }) {
    this.projectRoot = projectRoot;
    this.logDir = logDir;
    this.onStatus = onStatus || (() => {});
    this.onLog = onLog || (() => {});
    this.onExit = onExit || (() => {});

    this.child = null;
    this.port = 0;
    this.logFile = path.join(logDir, 'backend.log');
    this.exited = false;
    this.stopping = false;
    this.ready = false; // start() 成功返回后才置 true —— 启动阶段的退出由 _waitHealthy 报错，不再重复通知
    this.adopted = false; // 复用已有后端时为 true —— 退出时不许杀它
    this.tail = [];
  }

  /* ── 启动 ── */

  async start() {
    this.exited = false;
    this.stopping = false;
    this.ready = false;

    this._status('检查 8010 端口…');
    if (await detectRunningBackend(START_PORT)) {
      this.adopted = true;
      this.port = START_PORT;
      this._status(`复用已在运行的后端 :${START_PORT}`);
      return { port: this.port, adopted: true };
    }

    this._status('定位 Python 运行时…');
    const python = this._resolvePython();
    this._checkDeps(python);

    const port = await findFreePort(START_PORT);
    this._status(`分配端口 ${port}，启动后端服务…`);

    this._prepareLog();
    const out = fs.createWriteStream(this.logFile, { flags: 'a' });

    const args = ['-m', 'boss.app', '--port', String(port)];
    this.child = spawn(python, args, {
      cwd: this.projectRoot,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
      windowsHide: true,
      // 非 Windows 用进程组，方便整组回收（Windows 走 taskkill /T）
      detached: process.platform !== 'win32',
    });

    this._pipeOutput(out);

    this._status('等待服务就绪…');
    await this._waitHealthy(port);

    this.port = port;
    this.ready = true;
    this._status(`服务已就绪 :${port}`);
    return { port, adopted: false };
  }

  _status(msg) {
    this.onStatus(msg);
    this.onLog(`[shell] ${msg}`);
  }

  _resolvePython() {
    const override = (process.env.OFFERHELPER_PYTHON || '').trim();
    if (override) {
      if (!fs.existsSync(override)) {
        throw new Error(`OFFERHELPER_PYTHON 指向的文件不存在：${override}`);
      }
      return override;
    }
    const venv =
      process.platform === 'win32'
        ? path.join(this.projectRoot, '.venv', 'Scripts', 'python.exe')
        : path.join(this.projectRoot, '.venv', 'bin', 'python');
    if (fs.existsSync(venv)) return venv;
    return process.platform === 'win32' ? 'python' : 'python3';
  }

  /** 预检依赖，缺包时给出可操作的报错，而不是让后端一闪而过 */
  _checkDeps(python) {
    const probe = spawnSync(python, ['-c', 'import fastapi, uvicorn, playwright'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 20_000,
    });
    if (probe.error || probe.status !== 0) {
      const detail = (probe.stderr || probe.error?.message || '').trim();
      throw new Error(
        `Python 环境缺少依赖（fastapi / uvicorn / playwright）。\n\n` +
          `解释器：${python}\n` +
          `修复：在项目根目录执行\n` +
          `  .venv\\Scripts\\python.exe -m pip install -r boss\\requirements.txt\n\n` +
          `${detail}`
      );
    }
  }

  _prepareLog() {
    fs.mkdirSync(this.logDir, { recursive: true });
    try {
      // 超过 5MB 就轮转一份 .1
      if (fs.statSync(this.logFile).size > LOG_MAX_BYTES) {
        fs.renameSync(this.logFile, `${this.logFile}.1`);
      }
    } catch {
      /* 文件不存在——首次运行 */
    }
  }

  _pipeOutput(out) {
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      out.write(text);
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.tail.push(line);
        if (this.tail.length > TAIL_LINES) this.tail.shift();
        this.onLog(line);
      }
    };
    this.child.stdout.on('data', onData);
    this.child.stderr.on('data', onData);

    this.child.on('error', (err) => {
      this.exited = true;
      this.tail.push(`[spawn error] ${err.message}`);
      if (!this.stopping && this.ready) this.onExit({ code: null, tail: this._tailText() });
    });

    this.child.on('exit', (code, signal) => {
      this.exited = true;
      out.end();
      if (!this.stopping && this.ready) this.onExit({ code, signal, tail: this._tailText() });
    });
  }

  _tailText() {
    return this.tail.join('\n');
  }

  async _waitHealthy(port) {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS;
    let lastErr = '尚未响应';
    while (Date.now() < deadline) {
      if (this.exited) {
        throw new Error(`后端进程已退出。\n\n最近日志：\n${this._tailText()}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
          signal: AbortSignal.timeout(2000),
        });
        if (res.ok) return;
        lastErr = `HTTP ${res.status}`;
      } catch (err) {
        lastErr = err.message;
      }
      await delay(HEALTH_POLL_MS);
    }
    throw new Error(
      `等待后端就绪超时（${HEALTH_TIMEOUT_MS / 1000}s）：${lastErr}\n\n最近日志：\n${this._tailText()}`
    );
  }

  /* ── 停止 ── */

  async stop() {
    const child = this.child;
    if (!child || this.exited) return;
    if (this.adopted) return; // 不是自己拉起的，不负责杀

    this.stopping = true;
    const pid = child.pid;
    if (!pid) return;

    if (process.platform === 'win32') {
      // /T 连子进程一起杀（面试助手 8001 是 app.py 的 subprocess）
      await new Promise((resolve) => {
        const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
          windowsHide: true,
        });
        killer.on('exit', resolve);
        killer.on('error', resolve);
      });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* 进程组可能已消失 */
      }
      const exited = new Promise((resolve) => child.once('exit', resolve));
      await Promise.race([exited, delay(3000)]);
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* 已经退出 */
      }
    }
  }
}

module.exports = { Backend, findFreePort };
