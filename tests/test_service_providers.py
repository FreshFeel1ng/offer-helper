"""向量化 / 文档解析提供商：多提供商存储、旧配置迁移、解析模式、密钥只写不读。

对应设置页「向量化」「文档解析」两个分区（和「模型」同一套交互，但各存各的表）。
"""

import pytest

from boss import service_providers as sp

# ══════════════════════════════════════
#  旧配置迁移
# ══════════════════════════════════════


def test_legacy_siliconflow_key_migrates_into_embedding_provider(state):
    state.set_setting("siliconflow_api_key", "sk-legacy-1234567890")
    state.set_setting("embedding_model", "BAAI/bge-large-zh-v1.5")

    view = sp.public_view("embedding")

    assert [p["id"] for p in view["providers"]] == ["siliconflow"]
    provider = view["providers"][0]
    assert provider["key_configured"] == "true"
    assert provider["base_url"] == "https://api.siliconflow.cn/v1"
    assert "BAAI/bge-large-zh-v1.5" in [m["id"] for m in provider["models"]]
    assert view["active"] == {"provider": "siliconflow", "model": "BAAI/bge-large-zh-v1.5"}
    assert sp.resolve_embedding()["api_key"] == "sk-legacy-1234567890"
    # 迁移只发生一次，旧键被搬走（删光提供商后不会又冒出来）
    assert state.get_setting("siliconflow_api_key") == ""


def test_legacy_mineru_token_migrates_into_parser_provider(state):
    state.set_setting("mineru_api_token", "mineru-token-abcdef")

    cfg = sp.resolve_parser()

    assert cfg["provider"] == "mineru"
    assert cfg["adapter"] == "mineru"
    assert cfg["base_url"] == "https://mineru.net/api/v4"
    assert cfg["api_key"] == "mineru-token-abcdef"
    assert cfg["mode"] == "ch"
    assert state.get_setting("mineru_api_token") == ""


def test_parser_defaults_to_local_when_nothing_configured(state):
    cfg = sp.resolve_parser()

    assert cfg["provider"] == "local"
    assert cfg["adapter"] == "local"
    assert sp.public_view("parser")["providers"] == []


def test_env_fallbacks_when_providers_missing(state, monkeypatch):
    monkeypatch.setenv("SILICONFLOW_API_KEY", "sk-env-1234567890")
    monkeypatch.setenv("SILICONFLOW_BASE_URL", "http://localhost:9999/v1")
    monkeypatch.setenv("MINERU_API_TOKEN", "mineru-env-token")

    embedding = sp.resolve_embedding()
    assert embedding["provider"] == "siliconflow"
    assert embedding["base_url"] == "http://localhost:9999/v1"
    assert embedding["api_key"] == "sk-env-1234567890"

    parser = sp.resolve_parser()
    assert parser["provider"] == "mineru"
    assert parser["api_key"] == "mineru-env-token"


# ══════════════════════════════════════
#  向量化提供商
# ══════════════════════════════════════


def test_save_embedding_provider_and_switch_active(state):
    view = sp.save_provider(
        "embedding",
        {
            "id": "relay",
            "name": "公司中转站",
            "base_url": "https://relay.example/v1",
            "api_key": "sk-relay-1234567890",
            "models": [{"id": "m1"}, {"id": "m2"}, {"id": "m1"}][:2],
        },
    )

    row = view["providers"][0]
    assert row["key_hint"].startswith("sk-")
    assert row["active"] is True
    assert view["active"] == {"provider": "relay", "model": "m1"}

    view = sp.set_active("embedding", "relay", "m2")
    assert view["active"] == {"provider": "relay", "model": "m2"}
    assert sp.resolve_embedding()["model"] == "m2"
    # 当前模型落在 embedding_model 上，旧的 embedding_model 读取方（CLI / 面试服务）照样能读
    assert state.get_setting("embedding_model") == "m2"

    with pytest.raises(ValueError, match="没有模型"):
        sp.set_active("embedding", "relay", "nope")


def test_blank_key_keeps_stored_secret_and_never_echoes_it(state):
    sp.save_provider(
        "embedding",
        {
            "id": "relay",
            "base_url": "https://relay.example/v1",
            "api_key": "sk-relay-1234567890",
            "models": [{"id": "m1"}],
        },
    )

    view = sp.save_provider(
        "embedding", {"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m1"}]}
    )

    assert view["providers"][0]["key_configured"] == "true"
    assert "sk-relay-1234567890" not in str(view)
    assert sp.resolve_embedding()["api_key"] == "sk-relay-1234567890"


def test_embedding_provider_requires_models(state):
    with pytest.raises(ValueError, match="至少需要一个模型"):
        sp.save_provider("embedding", {"id": "relay", "base_url": "https://relay.example/v1", "models": []})

    with pytest.raises(ValueError, match="模型 ID 不能重复"):
        sp.save_provider(
            "embedding",
            {"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m"}, {"id": "m"}]},
        )


def test_delete_active_embedding_provider_moves_to_next(state):
    sp.save_provider(
        "embedding", {"id": "a", "base_url": "https://a.example/v1", "models": [{"id": "m1"}]}
    )
    sp.save_provider(
        "embedding", {"id": "b", "base_url": "https://b.example/v1", "models": [{"id": "m2"}]}
    )
    sp.set_active("embedding", "b", "m2")

    view = sp.delete_provider("embedding", "b")

    assert [p["id"] for p in view["providers"]] == ["a"]
    assert view["active"] == {"provider": "a", "model": "m1"}
    # 删光之后就没有当前提供商了，AI 调用该降级而不是拿空配置往外发
    sp.delete_provider("embedding", "a")
    assert sp.resolve_embedding() == {}

    with pytest.raises(ValueError, match="不存在"):
        sp.delete_provider("embedding", "ghost")


def test_builtin_catalog_entry_comes_with_base_url_and_models(state):
    view = sp.save_provider("embedding", {"id": "openai"})

    row = view["providers"][0]
    assert row["base_url"] == "https://api.openai.com/v1"
    assert {m["id"] for m in row["models"]} >= {"text-embedding-3-small", "text-embedding-3-large"}
    assert row["builtin"] is True


# ══════════════════════════════════════
#  文档解析提供商
# ══════════════════════════════════════


def test_parser_custom_provider_uses_custom_adapter(state):
    view = sp.save_provider(
        "parser",
        {
            "id": "company-parse",
            "name": "公司解析网关",
            "base_url": "https://parse.example/upload",
            "api_key": "pk-123456",
            "mode": "markdown",
        },
    )

    row = view["providers"][0]
    assert row["builtin"] is False
    assert row["mode"] == "markdown"
    assert view["active"] == {"provider": "company-parse", "model": "markdown"}
    assert sp.resolve_parser()["adapter"] == "custom"


def test_parser_builtin_mode_and_local_switch(state):
    sp.save_provider("parser", {"id": "unstructured", "api_key": "key-123456"})
    assert sp.resolve_parser()["adapter"] == "unstructured"
    assert sp.resolve_parser()["mode"] == "hi_res"

    sp.save_provider("parser", {"id": "llamaparse", "api_key": "key-123456", "mode": "text"})
    assert sp.resolve_parser()["provider"] == "unstructured"  # 已有一家在用，不抢位置
    sp.set_active("parser", "llamaparse")
    assert sp.resolve_parser()["mode"] == "text"

    sp.save_provider("parser", {"id": "local"})
    sp.set_active("parser", "local")
    assert sp.resolve_parser() == {"provider": "local", "adapter": "local", "base_url": "", "api_key": "", "mode": ""}


def test_parser_requires_address_except_local(state):
    with pytest.raises(ValueError, match="解析服务地址"):
        sp.save_provider("parser", {"id": "mine", "base_url": ""})


# ══════════════════════════════════════
#  测试连接
# ══════════════════════════════════════


def test_parser_test_connection_local_needs_no_network(state, monkeypatch):
    monkeypatch.setattr(sp.httpx, "get", lambda *a, **kw: pytest.fail("本地解析不该发请求"))

    result = sp.test_provider("parser", {"provider": "local"})

    assert result["ok"] is True
    assert "本地解析" in result["message"]


def test_parser_test_connection_reports_bad_key(state, monkeypatch):
    class FakeResponse:
        status_code = 401
        text = "unauthorized"

        def json(self):
            return {}

    monkeypatch.setattr(sp.httpx, "get", lambda *a, **kw: FakeResponse())

    result = sp.test_provider("parser", {"base_url": "https://mineru.net/api/v4", "api_key": "bad-key"})

    assert result["ok"] is False
    assert "密钥" in result["message"]


def test_parser_test_connection_reports_network_error(state, monkeypatch):
    def boom(*args, **kwargs):
        raise sp.httpx.ConnectError("no route to host")

    monkeypatch.setattr(sp.httpx, "get", boom)

    result = sp.test_provider("parser", {"base_url": "https://parse.example", "api_key": "k"})

    assert result["ok"] is False
    assert "连接失败" in result["message"]


def test_embedding_test_connection_uses_model_listing(state, monkeypatch):
    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {"data": [{"id": "BAAI/bge-m3"}, {"id": "Pro/BAAI/bge-m3"}]}

    calls = []
    monkeypatch.setattr(sp.httpx, "get", lambda url, headers=None, **kw: calls.append(url) or FakeResponse())

    result = sp.test_provider(
        "embedding", {"base_url": "https://api.siliconflow.cn/v1", "api_key": "sk-test"}
    )

    assert result["ok"] is True
    assert result["model_count"] == 2
    assert calls == ["https://api.siliconflow.cn/v1/models"]


def test_catalogs_cover_expected_services(state):
    embedding_ids = [entry["id"] for entry in sp.EMBEDDING_CATALOG]
    parser_ids = [entry["id"] for entry in sp.PARSER_CATALOG]

    assert {"siliconflow", "openai", "dashscope", "zhipu"} <= set(embedding_ids)
    assert {"local", "mineru", "llamaparse", "unstructured"} <= set(parser_ids)
    # 解析目录里的每家都带一句说明，前端靠它解释「这家要填什么」
    assert all(entry.get("summary") for entry in sp.PARSER_CATALOG)
