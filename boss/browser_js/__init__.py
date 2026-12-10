"""注入 / evaluate 到 BOSS 页面里执行的 JS，按用途一个文件。

这些脚本以前是以三引号字符串内嵌在 `boss/firefox.py` 里的，拆出来是为了让 Python 侧
只留调用逻辑（顺带让 JS 能被 node --check / 编辑器正常高亮）。

约定：
- 文件名 = 用途，`firefox.py` 顶部用 `load_js("<name>.js")` 读成模块常量；
- 不做字符串格式化（不要塞 `{}` 占位符）：需要参数的脚本（比如带 URL 的 fetch）
  仍留在 Python 里拼接，避免 JS 里出现没人认识的模板语法；
- 改这里等于改线上风控暴露面 / 抓取结果，改完跑 `tests/` 里相关用例。
"""

from pathlib import Path

_JS_DIR = Path(__file__).parent


def load_js(name: str) -> str:
    """读取同目录下的注入脚本；`name` 只传文件名（如 `"anti_detect.js"`）。"""
    return (_JS_DIR / name).read_text(encoding="utf-8")
