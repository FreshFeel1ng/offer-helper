"""面试助手的 LLM 客户端 —— 直接走 OpenAI 兼容协议，无框架依赖。

只依赖 httpx：
- `chat`         同步一次性调用（简历解析、模拟面试出题/评分）
- `achat_stream` 异步流式调用（实时面试回答）
- `embed`        文本向量化（简历语义检索）

配置每次调用时从 `config` 读取，API Key 在设置页改完重启助手服务即可生效。
"""

from __future__ import annotations

import json
import re
from typing import AsyncIterator, List, Optional, Sequence

import httpx

from .config import config

_TIMEOUT = httpx.Timeout(120.0, connect=15.0)


def _ensure_api_key():
    if not (config.deepseek_api_key or "").strip():
        raise RuntimeError("AI API Key 未配置，请在设置页配置 ai_api_key")


def _chat_url() -> str:
    base = (config.deepseek_base_url or "https://api.deepseek.com/v1").rstrip("/")
    if base.endswith("/chat/completions"):
        return base
    return f"{base}/chat/completions"


def _headers(api_key: str) -> dict:
    return {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}


def estimate_tokens(text: str) -> int:
    """粗略估算 token 数（中英混合约 1.7 字符/token）。

    只用于 token 用量统计，不做上下文裁剪，误差可接受。
    """
    if not text:
        return 0
    return max(1, int(len(text) / 1.7))


def chat(
    messages: List[dict],
    temperature: float = 0.3,
    max_tokens: Optional[int] = None,
    model: Optional[str] = None,
) -> str:
    """同步调用 chat/completions，返回纯文本。"""
    _ensure_api_key()
    payload = {
        "model": model or config.llm_model,
        "messages": messages,
        "temperature": temperature,
        "stream": False,
    }
    if max_tokens:
        payload["max_tokens"] = max_tokens

    with httpx.Client(timeout=_TIMEOUT) as client:
        resp = client.post(_chat_url(), json=payload, headers=_headers(config.deepseek_api_key))
        resp.raise_for_status()
        data = resp.json()
    return (data["choices"][0]["message"]["content"] or "").strip()


async def achat(
    messages: List[dict],
    temperature: float = 0.3,
    max_tokens: Optional[int] = None,
    model: Optional[str] = None,
) -> str:
    """异步一次性调用。"""
    _ensure_api_key()
    payload = {
        "model": model or config.llm_model,
        "messages": messages,
        "temperature": temperature,
        "stream": False,
    }
    if max_tokens:
        payload["max_tokens"] = max_tokens

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await client.post(_chat_url(), json=payload, headers=_headers(config.deepseek_api_key))
        resp.raise_for_status()
        data = resp.json()
    return (data["choices"][0]["message"]["content"] or "").strip()


async def achat_stream(
    messages: List[dict],
    temperature: float = 0.3,
    max_tokens: Optional[int] = None,
    model: Optional[str] = None,
) -> AsyncIterator[str]:
    """异步流式调用，逐段 yield 文本增量（SSE 解析，不依赖 SDK）。"""
    _ensure_api_key()
    payload = {
        "model": model or config.llm_model,
        "messages": messages,
        "temperature": temperature,
        "stream": True,
    }
    if max_tokens:
        payload["max_tokens"] = max_tokens

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        async with client.stream(
            "POST", _chat_url(), json=payload, headers=_headers(config.deepseek_api_key)
        ) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="ignore")
                raise RuntimeError(f"LLM 接口返回 {resp.status_code}: {body[:300]}")
            async for line in resp.aiter_lines():
                if not line or not line.startswith("data:"):
                    continue
                chunk = line[5:].strip()
                if not chunk or chunk == "[DONE]":
                    continue
                try:
                    data = json.loads(chunk)
                except json.JSONDecodeError:
                    continue
                choices = data.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                content = delta.get("content")
                if content:
                    yield content


def parse_json_response(text: str) -> dict:
    """从 LLM 输出里抠出 JSON 对象，容忍 markdown 代码块和前后废话。"""
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = raw.strip("`").strip()
        if raw.lower().startswith("json"):
            raw = raw[4:].strip()
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if not match:
        return {}
    try:
        data = json.loads(match.group())
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


async def achat_json(
    messages: List[dict], temperature: float = 0.3, max_tokens: Optional[int] = None
) -> dict:
    """异步调用 LLM 并要求返回 JSON 对象。"""
    return parse_json_response(await achat(messages, temperature=temperature, max_tokens=max_tokens))


def embedding_config() -> dict:
    """当前生效的向量化配置（设置页「向量化」选中的服务；没配时回退环境变量）。"""
    try:
        from boss.service_providers import resolve_embedding

        resolved = resolve_embedding()
    except Exception:
        resolved = {}
    if not resolved:
        return {"provider": "", "base_url": "", "api_key": "", "model": ""}
    return {
        "provider": resolved.get("provider") or "",
        "base_url": (resolved.get("base_url") or "https://api.siliconflow.cn/v1").rstrip("/"),
        "api_key": resolved.get("api_key") or "",
        "model": resolved.get("model") or "BAAI/bge-m3",
    }


def embedding_model_name() -> str:
    """当前向量模型名（简历块向量缓存用它判断能不能复用）。"""
    return embedding_config().get("model") or "BAAI/bge-m3"


def _embeddings_url(base_url: str) -> str:
    base = (base_url or "").rstrip("/")
    return base if base.endswith("/embeddings") else f"{base}/embeddings"


def embed(texts: Sequence[str], batch_size: int = 16) -> List[List[float]]:
    """文本向量化（设置页「向量化」里选中的服务，OpenAI 兼容 /embeddings）。"""
    cfg = embedding_config()
    # 配了提供商但没填密钥也算配好（自建 / 内网服务可能不需要鉴权）
    if not cfg["api_key"] and not cfg["provider"]:
        raise RuntimeError(
            "未配置向量化提供商（设置页「向量化」里选一家并填 API 密钥，或设置环境变量 SILICONFLOW_API_KEY）"
        )
    texts = [t or "" for t in texts]
    if not texts:
        return []

    headers = {"Content-Type": "application/json"}
    if cfg["api_key"]:
        headers["Authorization"] = f"Bearer {cfg['api_key']}"

    vectors: List[List[float]] = []
    with httpx.Client(timeout=_TIMEOUT) as client:
        for start in range(0, len(texts), batch_size):
            batch = texts[start : start + batch_size]
            payload = {"model": cfg["model"], "input": batch}
            resp = client.post(_embeddings_url(cfg["base_url"]), json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            items = sorted(data.get("data", []), key=lambda d: d.get("index", 0))
            vectors.extend([item.get("embedding") or [] for item in items])
    return vectors
