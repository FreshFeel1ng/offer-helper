"""模型提供商：多提供商存储、只写密钥、旧配置迁移、校验。

对应设置页「模型」分区（参照 dsh 的模型设置：提供商行 + 每家自己的模型目录）。
"""

import pytest

from boss import ai_providers


def _legacy(state, key="sk-legacy-1234567890", base="https://api.deepseek.com"):
    state.set_setting("ai_api_key", key)
    state.set_setting("ai_base_url", base)
    state.set_setting("ai_model", "deepseek-chat")


def test_legacy_settings_migrate_into_one_provider(state):
    _legacy(state)

    view = ai_providers.public_view()

    assert [p["id"] for p in view["providers"]] == ["deepseek"]
    provider = view["providers"][0]
    assert provider["name"] == "deepseek"  # 目录只列 route id，行标题与 dsh 一致
    assert provider["key_configured"] == "true"
    assert provider["key_hint"].startswith("sk-")
    assert "deepseek-chat" in [m["id"] for m in provider["models"]]
    assert view["active"] == {"provider": "deepseek", "model": "deepseek-chat"}

    # 明文密钥永不出现在给前端的视图里，迁移也只发生一次
    assert "sk-legacy-1234567890" not in str(view)
    assert len(ai_providers.public_view()["providers"]) == 1


def test_resolve_active_matches_legacy_config(state):
    _legacy(state)

    cfg = ai_providers.resolve_active()

    assert cfg["api_key"] == "sk-legacy-1234567890"
    assert cfg["base_url"] == "https://api.deepseek.com"
    assert cfg["model"] == "deepseek-chat"


def test_resolve_active_is_empty_without_config(state):
    assert ai_providers.resolve_active() == {}
    assert ai_providers.public_view()["providers"] == []


def test_legacy_key_moves_into_provider_and_is_cleared(state):
    _legacy(state)

    ai_providers.public_view()

    # 密钥搬进提供商后旧键清空：删光提供商时不会偷偷回退到一把看不见的旧 Key
    assert state.get_setting("ai_api_key") == ""
    ai_providers.delete_provider("deepseek")
    assert ai_providers.resolve_active() == {}


def test_editing_active_provider_repairs_missing_active_model(state):
    ai_providers.save_provider(
        {"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m1"}, {"id": "m2"}]}
    )
    ai_providers.set_active("relay", "m2")

    view = ai_providers.save_provider({"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m1"}]})

    assert view["active"] == {"provider": "relay", "model": "m1"}


def test_save_provider_keeps_stored_key_when_blank(state):
    ai_providers.save_provider(
        {
            "id": "relay",
            "name": "中转",
            "base_url": "https://relay.example/v1",
            "api_key": "sk-relay-1234567890",
            "models": [{"id": "gpt-4o-mini"}],
        }
    )

    view = ai_providers.save_provider(
        {
            "id": "relay",
            "base_url": "https://relay.example/v1",
            "models": [{"id": "gpt-4o-mini", "name": "4o mini"}],
        }
    )

    provider = view["providers"][0]
    assert provider["key_configured"] == "true"
    assert provider["models"] == [{"id": "gpt-4o-mini", "name": "4o mini"}]
    # 密钥空着提交 = 保持原来那把，不会把已配置的提供商弄坏
    assert ai_providers.resolve_active()["api_key"] == "sk-relay-1234567890"


def test_clear_key_drops_stored_secret(state):
    ai_providers.save_provider(
        {
            "id": "relay",
            "base_url": "https://relay.example/v1",
            "api_key": "sk-relay-1234567890",
            "models": [{"id": "m1"}],
        }
    )

    view = ai_providers.save_provider(
        {"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m1"}], "clear_key": True}
    )

    assert view["providers"][0]["key_configured"] == "false"
    assert view["providers"][0]["key_hint"] == ""
    assert ai_providers.resolve_active()["api_key"] == ""


def test_model_capacity_accepts_suffixes(state):
    view = ai_providers.save_provider(
        {
            "id": "relay",
            "base_url": "https://relay.example/v1",
            "models": [{"id": "m1", "context_window": "128K", "max_tokens": "1M"}],
        }
    )

    model = view["providers"][0]["models"][0]
    assert model["context_window"] == 128 * 1024
    assert model["max_tokens"] == 1024 * 1024


@pytest.mark.parametrize(
    "payload, message",
    [
        ({"id": "1bad", "base_url": "https://x.example/v1", "models": [{"id": "m"}]}, "Provider ID"),
        ({"id": "no-base", "models": [{"id": "m"}]}, "API 地址"),
        ({"id": "bad-scheme", "base_url": "ftp://x.example", "models": [{"id": "m"}]}, "HTTP 或 HTTPS"),
        ({"id": "no-model", "base_url": "https://x.example/v1"}, "至少需要一个模型"),
        (
            {"id": "dup-model", "base_url": "https://x.example/v1", "models": [{"id": "m"}, {"id": "m"}]},
            "不能重复",
        ),
        (
            {"id": "empty-model", "base_url": "https://x.example/v1", "models": [{"id": "  "}]},
            "模型 ID 不能为空",
        ),
        (
            {"id": "bad-key", "base_url": "https://x.example/v1", "api_key": "MY_KEY=abc", "models": [{"id": "m"}]},
            "API 密钥格式",
        ),
    ],
)
def test_provider_validation_messages(state, payload, message):
    with pytest.raises(ValueError, match=message):
        ai_providers.save_provider(payload)


def test_switch_active_and_delete_moves_to_next_provider(state):
    ai_providers.save_provider(
        {"id": "relay", "base_url": "https://relay.example/v1", "models": [{"id": "m1"}, {"id": "m2"}]}
    )
    ai_providers.save_provider({"id": "other", "base_url": "https://other.example/v1", "models": [{"id": "o1"}]})

    view = ai_providers.set_active("relay", "m2")
    assert view["active"] == {"provider": "relay", "model": "m2"}
    assert ai_providers.resolve_active()["model"] == "m2"

    with pytest.raises(ValueError, match="没有模型"):
        ai_providers.set_active("relay", "nope")

    view = ai_providers.delete_provider("relay")
    assert [p["id"] for p in view["providers"]] == ["other"]
    # 删掉在用的那家，自动落到剩下的一家，而不是留下一个空指针
    assert view["active"]["provider"] == "other"
    assert view["providers"][0]["active"] is True


def test_unknown_provider_delete(state):
    with pytest.raises(ValueError, match="不存在"):
        ai_providers.delete_provider("ghost")


def test_discover_models_parses_openai_payload(state, monkeypatch):
    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {
                "data": [
                    {
                        "id": "deepseek-chat",
                        "name": "DeepSeek Chat",
                        "context_length": 128000,
                        "max_output_tokens": 8192,
                    },
                    {"id": "deepseek-reasoner"},
                ]
            }

    calls = []

    def fake_get(url, headers=None, **kwargs):
        calls.append({"url": url, "headers": headers})
        return FakeResponse()

    monkeypatch.setattr(ai_providers.httpx, "get", fake_get)

    models = ai_providers.discover_models("https://api.deepseek.com", "sk-abc")

    assert calls[0]["url"] == "https://api.deepseek.com/models"
    assert calls[0]["headers"]["Authorization"] == "Bearer sk-abc"
    assert [m["id"] for m in models] == ["deepseek-chat", "deepseek-reasoner"]
    assert models[0]["context_window"] == 128000
    assert models[0]["max_tokens"] == 8192


def test_discover_models_reports_bad_key(state, monkeypatch):
    class FakeResponse:
        status_code = 401
        text = "unauthorized"

        def json(self):
            return {}

    monkeypatch.setattr(ai_providers.httpx, "get", lambda *a, **kw: FakeResponse())

    result = ai_providers.test_connection("https://api.deepseek.com", "sk-bad")

    assert result["ok"] is False
    assert "密钥" in result["message"]


def test_catalog_matches_dsh_provider_list(state):
    """目录照抄 dsh 的 pi-ai 提供商清单：42 个 route id，地址与密钥变量名同源。"""
    ids = [entry["id"] for entry in ai_providers.CATALOG]

    assert len(ids) == len(set(ids)) == 42
    assert {"deepseek", "openrouter", "anthropic", "google", "groq", "moonshotai", "zai", "xiaomi"} <= set(ids)
    # dsh 里没有默认地址的那几家，这里同样留空，交给用户填
    assert {entry["id"] for entry in ai_providers.CATALOG if not entry["base_url"]} == {
        "amazon-bedrock",
        "azure",
        "cloudflare-ai-gateway",
        "cloudflare-workers-ai",
        "google-vertex",
        "opencode",
        "opencode-go",
        "typesafe",
    }
    by_id = {entry["id"]: entry for entry in ai_providers.CATALOG}
    assert by_id["moonshotai"]["base_url"] == "https://api.moonshot.ai/v1"
    assert by_id["xiaomi"]["base_url"] == "https://api.xiaomimimo.com/v1"
    assert by_id["xiaomi"]["env"] == ["XIAOMI_API_KEY"]


def test_catalog_provider_can_be_added_before_models_are_fetched(state):
    """目录里的提供商允许先存下来，模型回头用「获取可用模型」补。"""
    view = ai_providers.save_provider({"id": "moonshotai", "builtin": True})

    row = view["providers"][0]
    assert row["base_url"] == "https://api.moonshot.ai/v1"
    assert row["model_count"] == 0
    # 还没有模型就不算「当前使用」，免得 AI 调用拿着空模型发出去
    assert row["active"] is False
    assert view["active"] == {"provider": "", "model": ""}
    assert ai_providers.resolve_active() == {}

    # 没有默认地址的目录项必须自己填地址
    with pytest.raises(ValueError, match="API 地址"):
        ai_providers.save_provider({"id": "azure", "builtin": True})
