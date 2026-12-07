"""向量化 / 文档解析提供商配置 —— 和「模型」同一套思路：一家一行，密钥只写不读。

两件事各有自己的提供商表，和对话模型互不影响：

  embedding_providers / embedding_active_provider + embedding_model
      向量化（OpenAI 兼容 `/embeddings`）：硅基流动、OpenAI、阿里云百炼、智谱、
      Jina、Voyage、Together，以及任意自定义地址
  parser_providers / parser_active_provider
      文档解析：本地解析、MinerU、LlamaParse、Unstructured、自定义 HTTP

旧版只有 `siliconflow_api_key` / `mineru_api_token` 两个固定键，第一次读取时各迁移成
一家提供商，迁完把旧键清空（否则删光提供商后它又会偷偷变成回退配置）。解析服务没有
「模型」概念，模式（MinerU 语言 / LlamaParse 结果类型 / Unstructured 策略）存在
provider["mode"] 里。
"""

import json
import os
import time
from typing import Any, Dict, List, Optional

import httpx

from .ai_providers import _ID_RE, check_api_key, mask_key, normalize_base_url, normalize_models
from .state import get_setting, set_setting

KIND_EMBEDDING = "embedding"
KIND_PARSER = "parser"

EMBED_DEFAULT_BASE = "https://api.siliconflow.cn/v1"
EMBED_DEFAULT_MODEL = "BAAI/bge-m3"
PARSER_DEFAULT_BASE = "https://mineru.net/api/v4"

# 向量化提供商目录。和模型目录一样只认 OpenAI 兼容的 /embeddings 协议，所以「默认地址」
# 和「密钥环境变量名」就是全部差异；模型列表来自各家文档，可自行增删。
EMBEDDING_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "siliconflow",
        "name": "硅基流动",
        "base_url": "https://api.siliconflow.cn/v1",
        "env": ["SILICONFLOW_API_KEY"],
        "models": [
            {"id": "BAAI/bge-m3", "name": "BGE-M3（多语言，默认）"},
            {"id": "Pro/BAAI/bge-m3", "name": "BGE-M3 Pro"},
            {"id": "BAAI/bge-large-zh-v1.5", "name": "BGE large 中文"},
            {"id": "netease-youdao/bce-embedding-base_v1", "name": "BCE embedding"},
            {"id": "Qwen/Qwen3-Embedding-8B", "name": "Qwen3 Embedding 8B"},
        ],
    },
    {
        "id": "openai",
        "name": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "env": ["OPENAI_API_KEY"],
        "models": [
            {"id": "text-embedding-3-small", "name": "3 small"},
            {"id": "text-embedding-3-large", "name": "3 large"},
        ],
    },
    {
        "id": "dashscope",
        "name": "阿里云百炼",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "env": ["DASHSCOPE_API_KEY"],
        "models": [
            {"id": "text-embedding-v4", "name": "text-embedding-v4"},
            {"id": "text-embedding-v3", "name": "text-embedding-v3"},
        ],
    },
    {
        "id": "zhipu",
        "name": "智谱 AI",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "env": ["ZHIPU_API_KEY"],
        "models": [{"id": "embedding-3", "name": "embedding-3"}],
    },
    {
        "id": "jina",
        "name": "Jina AI",
        "base_url": "https://api.jina.ai/v1",
        "env": ["JINA_API_KEY"],
        "models": [
            {"id": "jina-embeddings-v3", "name": "v3"},
            {"id": "jina-embeddings-v4", "name": "v4"},
        ],
    },
    {
        "id": "voyage",
        "name": "Voyage AI",
        "base_url": "https://api.voyageai.com/v1",
        "env": ["VOYAGE_API_KEY"],
        "models": [
            {"id": "voyage-3", "name": "voyage-3"},
            {"id": "voyage-3-large", "name": "voyage-3-large"},
        ],
    },
    {
        "id": "together",
        "name": "Together AI",
        "base_url": "https://api.together.ai/v1",
        "env": ["TOGETHER_API_KEY"],
        "models": [{"id": "BAAI/bge-large-en-v1.5", "name": "BGE large EN"}],
    },
]

# 文档解析服务目录。mode 是各家的「解析模式」，给前端做下拉选项：
#   mineru      → language（ch / en）
#   llamaparse  → result_type（markdown / text）
#   unstructured→ strategy（hi_res / fast / ocr_only）
PARSER_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "local",
        "name": "本地解析",
        "base_url": "",
        "env": [],
        "mode": "",
        "summary": "在本机完成，不需要地址和密钥；PDF 走 pdfplumber / PyMuPDF / PyPDF2，DOCX 走 python-docx",
    },
    {
        "id": "mineru",
        "name": "MinerU",
        "base_url": PARSER_DEFAULT_BASE,
        "env": ["MINERU_API_TOKEN"],
        "mode": "ch",
        "modes": [{"id": "ch", "name": "中文"}, {"id": "en", "name": "英文"}],
        "summary": "mineru.net 申请 Token；扫描件 / 双栏 / 公式表格的 PDF 效果最好",
    },
    {
        "id": "llamaparse",
        "name": "LlamaParse",
        "base_url": "https://api.cloud.llamaindex.ai",
        "env": ["LLAMA_CLOUD_API_KEY"],
        "mode": "markdown",
        "modes": [{"id": "markdown", "name": "Markdown"}, {"id": "text", "name": "纯文本"}],
        "summary": "LlamaCloud 的解析服务，按页计费；返回 Markdown 或纯文本",
    },
    {
        "id": "unstructured",
        "name": "Unstructured",
        "base_url": "https://api.unstructuredapp.io/general/v0/general",
        "env": ["UNSTRUCTURED_API_KEY"],
        "mode": "hi_res",
        "modes": [
            {"id": "hi_res", "name": "hi_res（高精度）"},
            {"id": "fast", "name": "fast"},
            {"id": "ocr_only", "name": "ocr_only"},
        ],
        "summary": "Unstructured 官方 API，一次 POST 直接拿回元素文本",
    },
]

_KINDS: Dict[str, Dict[str, Any]] = {
    KIND_EMBEDDING: {
        "label": "向量化",
        "providers_key": "embedding_providers",
        "active_provider_key": "embedding_active_provider",
        "active_model_key": "embedding_model",
        "catalog": EMBEDDING_CATALOG,
        "needs_models": True,
        "needs_base_url": True,
        "legacy_key": "siliconflow_api_key",
        "legacy_provider": "siliconflow",
    },
    KIND_PARSER: {
        "label": "文档解析",
        "providers_key": "parser_providers",
        "active_provider_key": "parser_active_provider",
        "active_model_key": "",  # 解析没有模型，模式存在 provider["mode"]
        "catalog": PARSER_CATALOG,
        "needs_models": False,
        "needs_base_url": False,
        "legacy_key": "mineru_api_token",
        "legacy_provider": "mineru",
    },
}

_TIMEOUT = httpx.Timeout(20.0, connect=8.0)


# ══════════════════════════════════════
#  校验 / 存储
# ══════════════════════════════════════


def _kind(kind: str) -> Dict[str, Any]:
    spec = _KINDS.get(str(kind or "").strip().lower())
    if spec is None:
        raise ValueError(f"未知的服务类型：{kind}")
    return spec


def _configured(key: str) -> bool:
    """配没配：解析服务的 Token 有短有长，不再按长度 10 卡线。"""
    return bool((key or "").strip())


def _catalog_entry(spec: Dict[str, Any], provider_id: str) -> Optional[Dict[str, Any]]:
    return next((item for item in spec["catalog"] if item["id"] == provider_id), None)


def _load_raw(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = get_setting(spec["providers_key"], "")
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except ValueError:
        return []
    if not isinstance(data, list):
        return []
    providers: List[Dict[str, Any]] = []
    for item in data:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        provider_id = str(item["id"]).strip().lower()
        if not provider_id:
            continue
        providers.append(
            {
                "id": provider_id,
                "name": str(item.get("name") or provider_id).strip(),
                "base_url": str(item.get("base_url") or "").strip().rstrip("/"),
                "api_key": str(item.get("api_key") or "").strip(),
                "builtin": bool(item.get("builtin")),
                "mode": str(item.get("mode") or "").strip(),
                "models": [
                    m for m in (item.get("models") or []) if isinstance(m, dict) and m.get("id")
                ],
            }
        )
    return providers


def _save_raw(spec: Dict[str, Any], providers: List[Dict[str, Any]]) -> None:
    set_setting(spec["providers_key"], json.dumps(providers, ensure_ascii=False))


def _migrate_legacy(spec: Dict[str, Any], providers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """旧版固定键 → 一家提供商；迁完清空旧键，只迁一次。"""
    if providers:
        return providers
    legacy = (get_setting(spec["legacy_key"]) or "").strip()
    if not legacy:
        return providers
    catalog = _catalog_entry(spec, spec["legacy_provider"]) or {}
    provider: Dict[str, Any] = {
        "id": spec["legacy_provider"],
        "name": catalog.get("name") or spec["legacy_provider"],
        "base_url": catalog.get("base_url") or "",
        "api_key": legacy,
        "builtin": bool(catalog),
        "mode": catalog.get("mode") or "",
        "models": [],
    }
    if spec["needs_models"]:
        model = (get_setting(spec["active_model_key"]) or "").strip() or EMBED_DEFAULT_MODEL
        own = [m for m in catalog.get("models") or [] if m.get("id") != model]
        provider["models"] = [{"id": model}] + own
    providers = [provider]
    _save_raw(spec, providers)
    set_setting(spec["active_provider_key"], provider["id"])
    set_setting(spec["legacy_key"], "")
    return providers


def load_providers(kind: str) -> List[Dict[str, Any]]:
    """完整提供商列表（含密钥，仅服务端使用）。"""
    spec = _kind(kind)
    return _migrate_legacy(spec, _load_raw(spec))


def _usable(spec: Dict[str, Any], provider: Dict[str, Any]) -> bool:
    """能不能当「当前使用」：向量化必须有模型，否则请求会带着空模型名发出去。"""
    if spec["needs_models"]:
        return bool(provider.get("models"))
    return True


def _active_provider(spec: Dict[str, Any], providers: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not providers:
        return None
    active_id = (get_setting(spec["active_provider_key"]) or "").strip()
    found = next((item for item in providers if item["id"] == active_id), None)
    if found is not None and _usable(spec, found):
        return found
    usable = [item for item in providers if _usable(spec, item)]
    return usable[0] if usable else None


def _model_ids(provider: Optional[Dict[str, Any]]) -> List[str]:
    if not provider:
        return []
    return [str(model["id"]) for model in provider.get("models") or []]


def _active_model(spec: Dict[str, Any], provider: Optional[Dict[str, Any]]) -> str:
    if not spec["needs_models"]:
        return str((provider or {}).get("mode") or "")
    stored = (get_setting(spec["active_model_key"]) or "").strip()
    model_ids = _model_ids(provider)
    if stored and (not model_ids or stored in model_ids):
        return stored
    return model_ids[0] if model_ids else ""


def public_view(kind: str) -> Dict[str, Any]:
    """给前端的安全视图：密钥只给「配没配」和掩码提示，永不回传明文。"""
    spec = _kind(kind)
    providers = load_providers(kind)
    active = _active_provider(spec, providers)
    rows = []
    for provider in providers:
        key = provider.get("api_key") or ""
        models = provider.get("models") or []
        rows.append(
            {
                "id": provider["id"],
                "name": provider["name"],
                "base_url": provider["base_url"],
                "builtin": provider.get("builtin", False),
                "mode": provider.get("mode") or "",
                "models": models,
                "model_count": len(models),
                "key_configured": "true" if _configured(key) else "false",
                "key_hint": mask_key(key),
                "active": bool(active and provider["id"] == active["id"]),
            }
        )
    return {
        "kind": spec["label"],
        "providers": rows,
        "active": {
            "provider": active["id"] if active else "",
            "model": _active_model(spec, active) if active else "",
        },
        "catalog": spec["catalog"],
        "needs_models": spec["needs_models"],
    }


def save_provider(kind: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """新增或更新一家提供商。密钥留空 = 保持已存储的密钥。"""
    spec = _kind(kind)
    providers = load_providers(kind)
    provider_id = str(payload.get("id") or "").strip().lower()
    if not provider_id:
        raise ValueError("请填写 Provider ID")
    if not _ID_RE.match(provider_id):
        raise ValueError("Provider ID 需以小写字母开头，之后可用小写字母、数字和短横线")
    existing = next((item for item in providers if item["id"] == provider_id), None)
    catalog = _catalog_entry(spec, provider_id)
    builtin = payload.get("builtin")
    if builtin is None:
        builtin = existing["builtin"] if existing else bool(catalog)

    name = str(payload.get("name") or "").strip()
    if not name:
        name = (existing or {}).get("name") or (catalog or {}).get("name") or provider_id

    raw_base = payload.get("base_url")
    if raw_base is None:
        base_url = (existing or {}).get("base_url") or (catalog or {}).get("base_url") or ""
    else:
        base_url = normalize_base_url(raw_base, allow_blank=True)
    if not base_url:
        base_url = (catalog or {}).get("base_url") or ""
    # 本地解析没有地址，其余都要求填（自定义服务自己填）
    if not base_url and (spec["needs_base_url"] or provider_id != "local"):
        raise ValueError(
            "请填写 API 地址，例如 https://api.siliconflow.cn/v1"
            if kind == KIND_EMBEDDING
            else "请填写解析服务地址，例如 https://mineru.net/api/v4"
        )

    stored_key = (existing or {}).get("api_key") or ""
    if payload.get("clear_key"):
        api_key = ""
    elif payload.get("api_key") is None:
        api_key = stored_key
    else:
        api_key = check_api_key(payload.get("api_key")) or stored_key

    raw_mode = payload.get("mode")
    if raw_mode is None:
        mode = (existing or {}).get("mode") or ""
    else:
        mode = str(raw_mode).strip()
    if not mode:
        mode = str((catalog or {}).get("mode") or "")

    if spec["needs_models"]:
        if "models" in payload and payload["models"] is not None:
            models = normalize_models(payload["models"])
        else:
            # 没传模型目录：沿用已存的；第一次添加内置提供商就用目录里的默认模型
            models = (existing or {}).get("models") or normalize_models((catalog or {}).get("models") or [])
        if not models:
            raise ValueError("向量化提供商至少需要一个模型")
    else:
        models = []

    provider = {
        "id": provider_id,
        "name": name,
        "base_url": base_url,
        "api_key": api_key,
        "builtin": bool(builtin),
        "mode": mode,
        "models": models,
    }
    if existing:
        providers = [provider if item["id"] == provider_id else item for item in providers]
    else:
        providers = providers + [provider]
    _save_raw(spec, providers)

    active_key = spec["active_provider_key"]
    # 还没有当前提供商（或这是唯一一家）时自动选中；没模型的向量化提供商不算能用
    if not (get_setting(active_key) or "").strip() or len(providers) == 1:
        set_setting(active_key, provider_id if _usable(spec, provider) else "")
        if spec["needs_models"] and models and not (get_setting(spec["active_model_key"]) or "").strip():
            set_setting(spec["active_model_key"], str(models[0]["id"]))

    # 当前提供商改了模型目录：用着的那个模型被删掉了就落到目录里的第一个
    if spec["needs_models"] and (get_setting(active_key) or "").strip() == provider_id:
        active_model = (get_setting(spec["active_model_key"]) or "").strip()
        model_ids = [str(item["id"]) for item in models]
        if model_ids and active_model not in model_ids:
            set_setting(spec["active_model_key"], model_ids[0])
    return public_view(kind)


def delete_provider(kind: str, provider_id: str) -> Dict[str, Any]:
    spec = _kind(kind)
    providers = load_providers(kind)
    target = str(provider_id or "").strip().lower()
    remaining = [item for item in providers if item["id"] != target]
    if len(remaining) == len(providers):
        raise ValueError("提供商不存在")
    _save_raw(spec, remaining)
    active_key = spec["active_provider_key"]
    if (get_setting(active_key) or "").strip() == target:
        next_provider = next((item for item in remaining if _usable(spec, item)), None)
        set_setting(active_key, next_provider["id"] if next_provider else "")
        if next_provider and spec["needs_models"] and next_provider.get("models"):
            set_setting(spec["active_model_key"], str(next_provider["models"][0]["id"]))
    return public_view(kind)


def set_active(kind: str, provider_id: str, model: str = "") -> Dict[str, Any]:
    spec = _kind(kind)
    providers = load_providers(kind)
    target_id = str(provider_id or "").strip().lower()
    provider = next((item for item in providers if item["id"] == target_id), None)
    if provider is None:
        raise ValueError("提供商不存在")
    if not _usable(spec, provider):
        raise ValueError("请先为该提供商添加模型")
    if spec["needs_models"]:
        chosen = str(model or "").strip()
        models = _model_ids(provider)
        if chosen and chosen not in models:
            raise ValueError(f"「{provider['name']}」下没有模型 {chosen}")
        if not chosen:
            chosen = models[0] if models else ""
        if not chosen:
            raise ValueError("请先为该提供商添加模型")
        set_setting(spec["active_model_key"], chosen)
    set_setting(spec["active_provider_key"], target_id)
    return public_view(kind)


# ══════════════════════════════════════
#  解析结果（供 llm_client / 文档解析使用）
# ══════════════════════════════════════


def resolve_embedding() -> Dict[str, Any]:
    """当前该用哪家向量化服务；没配置时返回空字典，交给调用方降级。"""
    spec = _KINDS[KIND_EMBEDDING]
    provider = _active_provider(spec, load_providers(KIND_EMBEDDING))
    if provider is not None:
        return {
            "provider": provider["id"],
            "base_url": (provider.get("base_url") or EMBED_DEFAULT_BASE).rstrip("/"),
            "api_key": provider.get("api_key") or "",
            "model": _active_model(spec, provider) or EMBED_DEFAULT_MODEL,
        }
    # 环境变量兜底：没在设置页配过也能跑（旧版就是这么用的）
    env_key = (os.getenv("SILICONFLOW_API_KEY") or "").strip()
    if env_key:
        return {
            "provider": "siliconflow",
            "base_url": ((os.getenv("SILICONFLOW_BASE_URL") or "").strip() or EMBED_DEFAULT_BASE).rstrip("/"),
            "api_key": env_key,
            "model": (get_setting("embedding_model") or "").strip() or EMBED_DEFAULT_MODEL,
        }
    return {}


def resolve_parser() -> Dict[str, Any]:
    """当前该用哪家文档解析服务；没配置就是本地解析。

    `adapter` 是解析适配器的名字：内置提供商用它自己的 id，自定义提供商一律走
    「custom」（POST 一个文件进来，返回文本）。
    """
    spec = _KINDS[KIND_PARSER]
    provider = _active_provider(spec, load_providers(KIND_PARSER))
    if provider is not None:
        return {
            "provider": provider["id"],
            "adapter": provider["id"] if provider.get("builtin") else "custom",
            "base_url": provider.get("base_url") or "",
            "api_key": provider.get("api_key") or "",
            "mode": provider.get("mode") or "",
        }
    env_token = (os.getenv("MINERU_API_TOKEN") or "").strip()
    if env_token:
        return {
            "provider": "mineru",
            "adapter": "mineru",
            "base_url": PARSER_DEFAULT_BASE,
            "api_key": env_token,
            "mode": "ch",
        }
    return {"provider": "local", "adapter": "local", "base_url": "", "api_key": "", "mode": ""}


# ══════════════════════════════════════
#  测试连接
# ══════════════════════════════════════


def _resolve_probe_target(kind: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """探测目标：优先用表单里的地址/密钥；缺哪个就用已存提供商的那一份。"""
    _kind(kind)
    base_url = normalize_base_url(payload.get("base_url") or "", allow_blank=True)
    api_key = check_api_key(payload.get("api_key") or "")
    provider_id = str(payload.get("provider") or "").strip().lower()
    if not base_url or not api_key:
        stored = next((p for p in load_providers(kind) if p["id"] == provider_id), None)
        if stored is not None:
            base_url = base_url or (stored.get("base_url") or "")
            api_key = api_key or (stored.get("api_key") or "")
    return {"base_url": base_url, "api_key": api_key}


def probe_target(kind: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """给端点用的探测目标（地址 + 密钥），规则见 `_resolve_probe_target`。"""
    return _resolve_probe_target(kind, payload)


def test_provider(kind: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """测试连接：向量化问一次模型列表；解析服务只探测可达性与密钥。"""
    _kind(kind)
    provider_id = str(payload.get("provider") or "").strip().lower()

    if kind == KIND_PARSER and provider_id == "local" and not payload.get("base_url"):
        return {"ok": True, "latency_ms": 0, "message": "本地解析在本机完成，不需要连接", "model_count": 0}

    target = _resolve_probe_target(kind, payload)
    base_url, api_key = target["base_url"], target["api_key"]
    if kind == KIND_EMBEDDING:
        from .ai_providers import test_connection

        if not base_url:
            # 没填地址时，用当前生效的那家
            resolved = resolve_embedding()
            base_url = resolved.get("base_url") or ""
            api_key = api_key or resolved.get("api_key") or ""
        if not base_url:
            return {"ok": False, "latency_ms": 0, "message": "请先填写 API 地址，例如 https://api.siliconflow.cn/v1", "model_count": 0}
        return test_connection(base_url, api_key)

    if not base_url:
        return {"ok": False, "latency_ms": 0, "message": "请先填写解析服务地址", "model_count": 0}

    started = _now_ms()
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    try:
        resp = httpx.get(base_url, headers=headers, timeout=_TIMEOUT, verify=False)
    except httpx.HTTPError as exc:
        return {"ok": False, "latency_ms": _now_ms() - started, "message": f"连接失败：{exc}", "model_count": 0}
    latency = _now_ms() - started
    if resp.status_code in (401, 403):
        return {
            "ok": False,
            "latency_ms": latency,
            "message": f"密钥无效或缺失（HTTP {resp.status_code}）",
            "model_count": 0,
        }
    return {
        "ok": True,
        "latency_ms": latency,
        "model_count": 0,
        "message": f"接口可达（HTTP {resp.status_code}，{latency}ms）",
    }


def _now_ms() -> int:
    return int(time.time() * 1000)


__all__ = [
    "KIND_EMBEDDING",
    "KIND_PARSER",
    "EMBEDDING_CATALOG",
    "PARSER_CATALOG",
    "load_providers",
    "public_view",
    "save_provider",
    "delete_provider",
    "set_active",
    "resolve_embedding",
    "resolve_parser",
    "probe_target",
    "test_provider",
]
