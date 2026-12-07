'use strict';

/**
 * Electron 启动器。
 *
 * IDE 终端（VS Code / Cursor 等）常带 ELECTRON_RUN_AS_NODE=1，会让 electron.exe
 * 退化成普通 Node 进程，主进程里 require('electron') 只拿到可执行文件路径、app 为 undefined。
 * 这里统一剥掉该变量后再拉起 Electron。
 */

const { spawn } = require('node:child_process');
const path = require('node:path');

// 普通 Node 环境下 require('electron') 返回 electron 可执行文件的绝对路径
const electronPath = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, [path.join(__dirname, '.'), ...process.argv.slice(2)], {
  cwd: __dirname,
  env,
  stdio: 'inherit',
  windowsHide: false,
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
