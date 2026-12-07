"""模型提供商配置 —— 参考 dsh「模型」设置页的数据层。

一家提供商 = 一行：名称、API 地址、密钥、自己的模型目录。所有状态都落在 settings 表：

  ai_providers        JSON 数组：[{id, name, base_url, api_key, builtin, models[]}]
  ai_active_provider  当前使用的提供商 id
  ai_model            当前使用的模型 id（llm_client 与各 AI 端点都读这一项）

两处刻意的设计：

1. **密钥只写不读**。`api_key` 只存在服务端，对外视图（public_view）只给
   `key_configured` / `key_hint`；保存时留空表示「保持已存储的密钥」。
2. **旧配置不丢**。历史版本只存 `ai_api_key` / `ai_base_url` / `ai_model`，首次读取时
   自动迁移成一家提供商（密钥搬到提供商后旧键清空，避免删光提供商后又冒出来），
   `resolve_active()` 依旧能把它收敛成 llm_client 熟悉的三元组。
"""

import json
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx

from .state import get_setting, set_setting

PROVIDERS_KEY = "ai_providers"
ACTIVE_PROVIDER_KEY = "ai_active_provider"
ACTIVE_MODEL_KEY = "ai_model"
LEGACY_KEY_SETTING = "ai_api_key"
LEGACY_BASE_SETTING = "ai_base_url"

DEFAULT_BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-chat"
DEFAULT_PROVIDER_ID = "custom"
DEFAULT_PROVIDER_NAME = "自定义提供商"

# 第三方提供商目录：照抄 dsh 的 pi-ai 提供商清单
# （deepseek-harness/packages/llm/llm-pi-ai/src/provider-data.generated.ts）。
# 选项就是那 42 个 route id，默认地址和密钥环境变量名一并带过来；dsh 页面也只列
# route id，不给产品名/别名。默认地址为空的那几家（azure / bedrock / cloudflare /
# vertex 等）要用户自己填地址，和「自定义模型 API」的规则一致。
CATALOG: List[Dict[str, Any]] = [
    {
        "id": "amazon-bedrock",
        "base_url": "",
        "env": ["AWS_BEARER_TOKEN_BEDROCK", "AWS_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
    },
    {"id": "ant-ling", "base_url": "https://api.ant-ling.com/v1", "env": ["ANT_LING_API_KEY"]},
    {"id": "anthropic", "base_url": "https://api.anthropic.com", "env": ["ANTHROPIC_API_KEY"]},
    {
        "id": "azure",
        "base_url": "",
        "env": ["AZURE_OPENAI_API_KEY"],
        "env_base": ["AZURE_OPENAI_BASE_URL", "AZURE_OPENAI_RESOURCE_NAME"],
    },
    {"id": "baseten", "base_url": "https://inference.baseten.co/v1", "env": ["BASETEN_API_KEY"]},
    {"id": "cerebras", "base_url": "https://api.cerebras.ai/v1", "env": ["CEREBRAS_API_KEY"]},
    {
        "id": "cloudflare-ai-gateway",
        "base_url": "",
        "env": ["CLOUDFLARE_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_GATEWAY_ID"],
    },
    {"id": "cloudflare-workers-ai", "base_url": "", "env": ["CLOUDFLARE_API_KEY", "CLOUDFLARE_ACCOUNT_ID"]},
    {
        "id": "deepseek",
        "base_url": "https://api.deepseek.com",
        "env": ["DEEPSEEK_API_KEY"],
        "models": [
            {"id": "deepseek-chat", "name": "DeepSeek Chat", "context_window": 128000, "max_tokens": 8192},
            {"id": "deepseek-reasoner", "name": "DeepSeek Reasoner", "context_window": 65536, "max_tokens": 8192},
        ],
    },
    {"id": "fireworks", "base_url": "https://api.fireworks.ai/inference", "env": ["FIREWORKS_API_KEY"]},
    {"id": "github-copilot", "base_url": "https://api.individual.githubcopilot.com", "env": ["COPILOT_GITHUB_TOKEN"]},
    {"id": "google", "base_url": "https://generativelanguage.googleapis.com/v1beta", "env": ["GEMINI_API_KEY"]},
    {
        "id": "google-vertex",
        "base_url": "",
        "env": [
            "GOOGLE_CLOUD_API_KEY",
            "GOOGLE_APPLICATION_CREDENTIALS",
            "GOOGLE_CLOUD_PROJECT",
            "GCLOUD_PROJECT",
            "GOOGLE_CLOUD_LOCATION",
        ],
    },
    {"id": "groq", "base_url": "https://api.groq.com/openai/v1", "env": ["GROQ_API_KEY"]},
    {"id": "huggingface", "base_url": "https://router.huggingface.co/v1", "env": ["HF_TOKEN"]},
    {"id": "kimi-coding", "base_url": "https://api.kimi.com/coding", "env": ["KIMI_API_KEY"]},
    {"id": "meta", "base_url": "https://api.meta.ai/v1", "env": ["META_API_KEY"]},
    {"id": "minimax", "base_url": "https://api.minimax.io/anthropic", "env": ["MINIMAX_API_KEY"]},
    {"id": "minimax-cn", "base_url": "https://api.minimaxi.com/anthropic", "env": ["MINIMAX_CN_API_KEY"]},
    {"id": "mistral", "base_url": "https://api.mistral.ai", "env": ["MISTRAL_API_KEY"]},
    {"id": "moonshotai", "base_url": "https://api.moonshot.ai/v1", "env": ["MOONSHOT_API_KEY"]},
    {"id": "moonshotai-cn", "base_url": "https://api.moonshot.cn/v1", "env": ["MOONSHOT_API_KEY"]},
    {"id": "nvidia", "base_url": "https://integrate.api.nvidia.com/v1", "env": ["NVIDIA_API_KEY"]},
    {"id": "openai", "base_url": "https://api.openai.com/v1", "env": ["OPENAI_API_KEY"]},
    {"id": "openai-codex", "base_url": "https://chatgpt.com/backend-api", "env": []},
    {"id": "opencode", "base_url": "", "env": ["OPENCODE_API_KEY"]},
    {"id": "opencode-go", "base_url": "", "env": ["OPENCODE_API_KEY"]},
    {"id": "openrouter", "base_url": "https://openrouter.ai/api/v1", "env": ["OPENROUTER_API_KEY"]},
    {
        "id": "qwen-token-plan",
        "base_url": "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        "env": ["QWEN_TOKEN_PLAN_API_KEY"],
    },
    {
        "id": "qwen-token-plan-cn",
        "base_url": "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
        "env": ["QWEN_TOKEN_PLAN_CN_API_KEY"],
    },
    {
        "id": "qwen-token-plan-individual",
        "base_url": "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        "env": ["QWEN_TOKEN_PLAN_API_KEY"],
    },
    {"id": "radius", "base_url": "https://radius.pi.dev/v1", "env": ["RADIUS_API_KEY"]},
    {"id": "together", "base_url": "https://api.together.ai/v1", "env": ["TOGETHER_API_KEY"]},
    {"id": "typesafe", "base_url": "", "env": ["TYPESAFE_API_KEY"]},
    {"id": "vercel-ai-gateway", "base_url": "https://ai-gateway.vercel.sh", "env": ["AI_GATEWAY_API_KEY"]},
    {"id": "xai", "base_url": "https://api.x.ai/v1", "env": ["XAI_API_KEY"]},
    {"id": "xiaomi", "base_url": "https://api.xiaomimimo.com/v1", "env": ["XIAOMI_API_KEY"]},
    {
        "id": "xiaomi-token-plan-ams",
        "base_url": "https://token-plan-ams.xiaomimimo.com/v1",
        "env": ["XIAOMI_TOKEN_PLAN_AMS_API_KEY"],
    },
    {
        "id": "xiaomi-token-plan-cn",
        "base_url": "https://token-plan-cn.xiaomimimo.com/v1",
        "env": ["XIAOMI_TOKEN_PLAN_CN_API_KEY"],
    },
    {
        "id": "xiaomi-token-plan-sgp",
        "base_url": "https://token-plan-sgp.xiaomimimo.com/v1",
        "env": ["XIAOMI_TOKEN_PLAN_SGP_API_KEY"],
    },
    {"id": "zai", "base_url": "https://api.z.ai/api/coding/paas/v4", "env": ["ZAI_API_KEY"]},
    {
        "id": "zai-coding-cn",
        "base_url": "https://open.bigmodel.cn/api/coding/paas/v4",
        "env": ["ZAI_CODING_CN_API_KEY"],
    },
]

_ID_RE = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
_KEY_RE = re.compile(r"^[\x21-\x7E]+$")
_ENV_LINE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_CAPACITY_RE = re.compile(r"^(\d+(?:\.\d+)?)\s*([km]?)$")
_TIMEOUT = httpx.Timeout(15.0, connect=8.0)


# ══════════════════════════════════════
#  校验
# ══════════════════════════════════════


def _parse_capacity(value: Any, field: str) -> Optional[int]:
    """容量字段：正整数，可带 K / M 后缀（131072、256K、1M）。"""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{field}必须是正数，例如 131072、256K 或 1M")
    if isinstance(value, (int, float)):
        number, multiplier = float(value), 1
    else:
        text = str(value).strip().replace("_", "").replace(",", "")
        if not text:
            return None
        match = _CAPACITY_RE.match(text.lower())
        if not match:
            raise ValueError(f"{field}必须是正数，例如 131072、256K 或 1M")
        number = float(match.group(1))
        multiplier = {"k": 1024, "m": 1024 * 1024}.get(match.group(2), 1)
    if number <= 0:
        raise ValueError(f"{field}必须是正数，例如 131072、256K 或 1M")
    return int(round(number * multiplier))


def normalize_models(models: Any) -> List[Dict[str, Any]]:
    """模型目录：ID 必填且不重复，名称与容量可留空。"""
    if models is None:
        return []
    if not isinstance(models, list):
        raise ValueError("模型目录格式不对")
    cleaned: List[Dict[str, Any]] = []
    seen = set()
    for item in models:
        if isinstance(item, str):
            item = {"id": item}
        if not isinstance(item, dict):
            raise ValueError("模型目录格式不对")
        model_id = str(item.get("id") or "").strip()
        if not model_id:
            raise ValueError("模型 ID 不能为空")
        if model_id in seen:
            raise ValueError(f"模型 ID 不能重复：{model_id}")
        seen.add(model_id)
        entry: Dict[str, Any] = {"id": model_id}
        name = str(item.get("name") or "").strip()
        if name:
            entry["name"] = name
        context_window = _parse_capacity(item.get("context_window"), "上下文窗口")
        if context_window is not None:
            entry["context_window"] = context_window
        max_tokens = _parse_capacity(item.get("max_tokens"), "最大输出 token 数")
        if max_tokens is not None:
            entry["max_tokens"] = max_tokens
        cleaned.append(entry)
    return cleaned


def normalize_base_url(url: Any, allow_blank: bool = False) -> str:
    text = str(url or "").strip().rstrip("/")
    if not text:
        if allow_blank:
            return ""
        raise ValueError("请填写 API 地址，例如 https://api.deepseek.com")
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("请输入有效的 HTTP 或 HTTPS 地址，例如 https://api.deepseek.com")
    return text


def check_api_key(key: Any) -> str:
    """密钥必须是 HTTP 头能带的可打印 ASCII；整行 NAME=value 一定是粘错了。"""
    text = str(key or "").strip()
    if not text:
        return ""
    if _ENV_LINE_RE.match(text) or not _KEY_RE.match(text):
        raise ValueError("API 密钥格式不对：不要粘贴「KEY=value」整行，只填密钥本身")
    return text


def mask_key(key: str) -> str:
    text = (key or "").strip()
    if not text:
        return ""
    if len(text) <= 8:
        return "••••"
    return f"{text[:3]}…{text[-4:]}"


def _configured(key: str) -> str:
    """与历史版本保持一致的判定：Key 长度超过 10 才算配置好了。"""
    return "true" if len((key or "").strip()) > 10 else "false"


# ══════════════════════════════════════
#  存储
# ══════════════════════════════════════


def _load_raw() -> List[Dict[str, Any]]:
    raw = get_setting(PROVIDERS_KEY, "")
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
                "models": [m for m in (item.get("models") or []) if isinstance(m, dict) and m.get("id")],
            }
        )
    return providers


def _save_raw(providers: List[Dict[str, Any]]) -> None:
    set_setting(PROVIDERS_KEY, json.dumps(providers, ensure_ascii=False))


def _catalog_entry(provider_id: str) -> Optional[Dict[str, Any]]:
    return next((item for item in CATALOG if item["id"] == provider_id), None)


def _migrate_legacy(providers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """旧版只有 ai_api_key / ai_base_url / ai_model，首次读取时落成一家提供商。"""
    if providers:
        return providers
    legacy_key = (get_setting(LEGACY_KEY_SETTING) or "").strip()
    if not legacy_key:
        return providers
    base_url = (get_setting(LEGACY_BASE_SETTING) or "").strip().rstrip("/") or DEFAULT_BASE_URL
    model = (get_setting(ACTIVE_MODEL_KEY) or "").strip() or DEFAULT_MODEL
    builtin = next((item for item in CATALOG if item["base_url"] and item["base_url"] == base_url), None)
    provider = {
        "id": builtin["id"] if builtin else DEFAULT_PROVIDER_ID,
        # 目录只有 route id（dsh 也是这么列的），行标题就用 id
        "name": builtin["id"] if builtin else DEFAULT_PROVIDER_NAME,
        "base_url": base_url,
        "api_key": legacy_key,
        "builtin": bool(builtin),
        "models": [{"id": model}] + [m for m in (builtin or {}).get("models", []) if m["id"] != model],
    }
    providers = [provider]
    _save_raw(providers)
    set_setting(ACTIVE_PROVIDER_KEY, provider["id"])
    # 密钥搬进提供商之后，旧键不再留一份：否则删光提供商时它会偷偷复活成回退配置。
    set_setting(LEGACY_KEY_SETTING, "")
    return providers


def load_providers() -> List[Dict[str, Any]]:
    """完整提供商列表（含密钥，仅服务端使用）。"""
    return _migrate_legacy(_load_raw())


def _active_provider(providers: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """当前该用哪家：存的那家，否则第一家**有模型的**。没有模型的提供商不算可用。"""
    if not providers:
        return None
    active_id = (get_setting(ACTIVE_PROVIDER_KEY) or "").strip()
    found = next((item for item in providers if item["id"] == active_id), None)
    if found is not None and found.get("models"):
        return found
    usable = [item for item in providers if item.get("models")]
    return usable[0] if usable else None


def _models_of(provider: Dict[str, Any]) -> List[str]:
    return [str(model["id"]) for model in provider.get("models") or []]


def _active_model(provider: Optional[Dict[str, Any]]) -> str:
    """当前模型：存的那一档，若已不在目录里就落到第一家模型。"""
    stored = (get_setting(ACTIVE_MODEL_KEY) or "").strip()
    model_ids = _models_of(provider) if provider else []
    if stored and (not model_ids or stored in model_ids):
        return stored
    return model_ids[0] if model_ids else ""


def public_view() -> Dict[str, Any]:
    """给前端的安全视图：密钥只给「配没配」和掩码提示，永不回传明文。"""
    providers = load_providers()
    active = _active_provider(providers)
    rows = []
    for provider in providers:
        key = provider.get("api_key") or ""
        rows.append(
            {
                "id": provider["id"],
                "name": provider["name"],
                "base_url": provider["base_url"],
                "builtin": provider.get("builtin", False),
                "models": provider.get("models") or [],
                "model_count": len(provider.get("models") or []),
                "key_configured": _configured(key),
                "key_hint": mask_key(key),
                "active": bool(active and provider["id"] == active["id"]),
            }
        )
    return {
        "providers": rows,
        "active": {
            "provider": active["id"] if active else "",
            "model": _active_model(active),
        },
        "catalog": CATALOG,
    }


def save_provider(payload: Dict[str, Any]) -> Dict[str, Any]:
    """新增或更新一家提供商。密钥留空 = 保持已存储的密钥。"""
    providers = load_providers()
    provider_id = str(payload.get("id") or "").strip().lower()
    if not provider_id:
        raise ValueError("请填写 Provider ID")
    if not _ID_RE.match(provider_id):
        raise ValueError("Provider ID 需以小写字母开头，之后可用小写字母、数字和短横线")
    existing = next((item for item in providers if item["id"] == provider_id), None)
    catalog = _catalog_entry(provider_id)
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
    if not base_url:
        raise ValueError("请填写 API 地址，例如 https://api.deepseek.com")

    stored_key = (existing or {}).get("api_key") or ""
    if payload.get("clear_key"):
        api_key = ""
    elif payload.get("api_key") is None:
        api_key = stored_key
    else:
        api_key = check_api_key(payload.get("api_key")) or stored_key

    if "models" in payload and payload["models"] is not None:
        models = normalize_models(payload["models"])
    else:
        models = (existing or {}).get("models") or []
    if not models and not builtin:
        raise ValueError("自定义模型 API 至少需要一个模型")

    provider = {
        "id": provider_id,
        "name": name,
        "base_url": base_url,
        "api_key": api_key,
        "builtin": bool(builtin),
        "models": models,
    }
    if existing:
        providers = [provider if item["id"] == provider_id else item for item in providers]
    else:
        providers = providers + [provider]
    _save_raw(providers)

    # 还没有当前提供商（或这是唯一一家）时自动选中；但没模型的不算能用，别抢这个位置
    if not (get_setting(ACTIVE_PROVIDER_KEY) or "").strip() or len(providers) == 1:
        set_setting(ACTIVE_PROVIDER_KEY, provider_id if models else "")
        if models and not (get_setting(ACTIVE_MODEL_KEY) or "").strip():
            set_setting(ACTIVE_MODEL_KEY, str(models[0]["id"]))

    # 当前提供商改了模型目录：用着的那个模型被删掉了就落到目录里的第一个
    if (get_setting(ACTIVE_PROVIDER_KEY) or "").strip() == provider_id:
        active_model = (get_setting(ACTIVE_MODEL_KEY) or "").strip()
        model_ids = [str(item["id"]) for item in models]
        if model_ids and active_model not in model_ids:
            set_setting(ACTIVE_MODEL_KEY, model_ids[0])
    return public_view()


def delete_provider(provider_id: str) -> Dict[str, Any]:
    providers = load_providers()
    target = str(provider_id or "").strip().lower()
    remaining = [item for item in providers if item["id"] != target]
    if len(remaining) == len(providers):
        raise ValueError("提供商不存在")
    _save_raw(remaining)
    active_id = (get_setting(ACTIVE_PROVIDER_KEY) or "").strip()
    if active_id == target:
        next_provider = remaining[0] if remaining else None
        set_setting(ACTIVE_PROVIDER_KEY, next_provider["id"] if next_provider else "")
        if next_provider and next_provider.get("models"):
            set_setting(ACTIVE_MODEL_KEY, str(next_provider["models"][0]["id"]))
    return public_view()


def set_active(provider_id: str, model: str = "") -> Dict[str, Any]:
    providers = load_providers()
    target_id = str(provider_id or "").strip().lower()
    provider = next((item for item in providers if item["id"] == target_id), None)
    if provider is None:
        raise ValueError("提供商不存在")
    models = _models_of(provider)
    chosen = str(model or "").strip()
    if chosen and models and chosen not in models:
        raise ValueError(f"「{provider['name']}」下没有模型 {chosen}")
    if not chosen:
        chosen = models[0] if models else (get_setting(ACTIVE_MODEL_KEY) or "").strip()
    if not chosen:
        raise ValueError("请先为该提供商添加模型")
    set_setting(ACTIVE_PROVIDER_KEY, target_id)
    set_setting(ACTIVE_MODEL_KEY, chosen)
    return public_view()


def resolve_active() -> Dict[str, Any]:
    """当前该用哪个 key / 地址 / 模型；没有配置时返回空字典，交给调用方回退。"""
    providers = load_providers()
    provider = _active_provider(providers)
    if provider is None:
        return {}
    return {
        "provider": provider["id"],
        "api_key": provider.get("api_key") or "",
        "base_url": provider.get("base_url") or DEFAULT_BASE_URL,
        "model": _active_model(provider),
    }


# ══════════════════════════════════════
#  端点探测
# ══════════════════════════════════════


def _models_url(base_url: str) -> str:
    base = normalize_base_url(base_url)
    if base.endswith("/chat/completions"):
        base = base[: -len("/chat/completions")]
    return base if base.endswith("/models") else f"{base}/models"


def _candidate(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    model_id = str(row.get("id") or row.get("model") or row.get("name") or "").strip()
    if not model_id:
        return None
    entry: Dict[str, Any] = {"id": model_id}
    name = str(row.get("display_name") or row.get("name") or "").strip()
    if name and name != model_id:
        entry["name"] = name
    for source, field in (
        (("context_window", "context_length", "max_context_length", "max_input_tokens"), "context_window"),
        (("max_tokens", "max_output_tokens"), "max_tokens"),
    ):
        for key in source:
            try:
                capacity = _parse_capacity(row.get(key), "")
            except ValueError:
                capacity = None
            if capacity:
                entry[field] = capacity
                break
    return entry


def discover_models(base_url: str, api_key: str = "") -> List[Dict[str, Any]]:
    """问提供商「你有哪些模型」—— OpenRouter / 硅基流动 / DeepSeek 都是这么列的。"""
    url = _models_url(base_url)
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    try:
        resp = httpx.get(url, headers=headers, timeout=_TIMEOUT, verify=False)
    except httpx.HTTPError as exc:
        raise RuntimeError(f"请求 {url} 失败：{exc}") from exc
    if resp.status_code in (401, 403):
        raise RuntimeError(f"API 密钥无效或缺失（HTTP {resp.status_code}）")
    if resp.status_code >= 400:
        raise RuntimeError(f"接口返回 HTTP {resp.status_code}：{resp.text[:200]}")
    try:
        data = resp.json()
    except ValueError as exc:
        raise RuntimeError("接口返回的不是 JSON，确认地址填的是 OpenAI 兼容地址") from exc
    rows = data if isinstance(data, list) else (data.get("data") or data.get("models") or [])
    models = []
    for row in rows:
        if isinstance(row, str):
            models.append({"id": row})
        elif isinstance(row, dict):
            candidate = _candidate(row)
            if candidate:
                models.append(candidate)
    return sorted(models, key=lambda item: item["id"])


def test_connection(base_url: str, api_key: str = "") -> Dict[str, Any]:
    """测试连接就是问一次模型列表：能连通、密钥有效、顺手把模型数带回来。"""
    started = _now_ms()
    try:
        models = discover_models(base_url, api_key)
    except RuntimeError as exc:
        return {"ok": False, "latency_ms": _now_ms() - started, "message": str(exc), "model_count": 0}
    latency = _now_ms() - started
    return {
        "ok": True,
        "latency_ms": latency,
        "model_count": len(models),
        "message": f"连接正常，发现 {len(models)} 个模型（{latency}ms）",
    }


def _now_ms() -> int:
    return int(time.time() * 1000)
