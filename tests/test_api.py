"""FastAPI 主服务的冒烟测试：不起浏览器、不连外网，只验证 HTTP 契约。"""

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    from boss.app import app

    # with 语句会跑 startup 事件（清库、建锁），和真实启动路径一致
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_status(client):
    assert client.get("/api/health").json()["status"] == "ok"

    status = client.get("/api/status").json()
    assert status["browser_running"] is False  # 测试环境没起浏览器
    assert "daily_stats" in status


def test_stats_and_doctor(client):
    stats = client.get("/api/stats").json()
    assert stats["today_applications"] == 0

    doctor = client.get("/api/doctor").json()
    assert doctor["checks"]["python"]["ok"] is True
    assert doctor["checks"]["browser"]["ok"] is False


def test_settings_put_then_get(client):
    resp = client.put(
        "/api/settings",
        json={
            "default_city": "广州",
            "siliconflow_api_key": "sk-siliconflow-test",
            "embedding_model": "BAAI/bge-m3",
        },
    )
    assert resp.status_code == 200
    assert resp.json()["updated"]["default_city"] == "广州"

    settings = client.get("/api/settings").json()["settings"]
    assert settings["default_city"] == "广州"
    assert settings["embedding_model"] == "BAAI/bge-m3"
    # 密钥只写不读：前端只拿得到「配没配」，拿不到明文
    assert "siliconflow_api_key" not in settings
    assert settings["siliconflow_api_key_configured"] == "true"
    # 前端靠这个字段判断是否已配置 Key
    assert settings["ai_key_configured"] == "false"


def test_settings_put_ignores_empty_values(client):
    client.put("/api/settings", json={"default_city": "北京"})
    client.put("/api/settings", json={"default_city": ""})  # 空串不覆盖已有值
    assert client.get("/api/settings").json()["settings"]["default_city"] == "北京"


def test_agent_tools_schema(client):
    tools = client.get("/api/agent/tools").json()["tools"]
    assert tools, "Agent 工具列表不能为空"

    names = {tool["name"] for tool in tools}
    assert {"search_jobs", "apply_job", "smart_scan"} <= names
    for tool in tools:
        assert tool["description"]
        assert tool["parameters"]["type"] == "object"


def test_mock_and_token_endpoints(client):
    mocks = client.get("/api/mock/list").json()
    assert mocks["ok"] is True
    assert mocks["data"] == []

    stats = client.get("/api/llm-stats").json()
    assert "total_tokens" in stats["summary"]
    assert stats["recent"] == []


def test_dashboard_page_and_assets(client):
    page = client.get("/")
    assert page.status_code == 200
    assert "dashboard" in page.text.lower() or "BOSS" in page.text

    for asset in ("/static/css/style.css", "/static/js/app.js", "/static/js/services.js"):
        assert client.get(asset).status_code == 200


def test_embedding_and_parser_provider_endpoints(client):
    """设置页「向量化」「文档解析」：两家各存各的提供商表。"""
    providers = client.get("/api/ai/embedding/providers").json()
    assert providers["providers"] == []
    assert providers["active"] == {"provider": "", "model": ""}
    assert {"siliconflow", "openai"} <= {entry["id"] for entry in providers["catalog"]}

    saved = client.put(
        "/api/ai/embedding/providers/relay",
        json={
            "name": "中转",
            "base_url": "https://relay.example/v1",
            "api_key": "sk-relay-1234567890",
            "models": [{"id": "BAAI/bge-m3"}],
        },
    ).json()
    row = saved["providers"][0]
    assert row["key_configured"] == "true"
    assert row["active"] is True
    # 密钥只写不读：HTTP 响应里不许出现明文，设置接口也不许漏出整张提供商表
    assert "sk-relay-1234567890" not in str(saved)
    assert "embedding_providers" not in client.get("/api/settings").json()["settings"]

    active = client.post("/api/ai/embedding/active", json={"provider": "relay", "model": "BAAI/bge-m3"}).json()
    assert active["active"] == {"provider": "relay", "model": "BAAI/bge-m3"}

    parser = client.put("/api/ai/parser/providers/local", json={"builtin": True}).json()
    assert parser["providers"][0]["id"] == "local"
    assert parser["providers"][0]["active"] is True
    assert {"mineru", "llamaparse", "unstructured"} <= {entry["id"] for entry in parser["catalog"]}

    assert client.delete("/api/ai/embedding/providers/relay").json()["providers"] == []
    # 自定义解析服务必须填地址，本地解析才允许留空
    assert client.put("/api/ai/parser/providers/mine", json={"base_url": ""}).status_code == 400


def test_legacy_siliconflow_key_migrates_through_api(client):
    client.put("/api/settings", json={"siliconflow_api_key": "sk-legacy-api-123456"})

    providers = client.get("/api/ai/embedding/providers").json()
    assert [p["id"] for p in providers["providers"]] == ["siliconflow"]

    # 迁进提供商之后旧键清空，设置页不再显示「已配置」
    settings = client.get("/api/settings").json()["settings"]
    assert settings["siliconflow_api_key_configured"] == "false"


# ══════════════════════════════════════
#  批量投递：搜索页「一键投递 / 翻5页」+ 投递记录「一键投递待投递」
#  这些用例替换掉 automation 与 _run_pw，不碰 Playwright，也不真的投递。
# ══════════════════════════════════════


def _fake_automation(monkeypatch, app_module, **handlers):
    """构造一个假 automation：page 非 None，各个方法记录调用参数。"""
    calls = {}

    class FakeAutomation:
        page = object()

        def search(self, *args, **kwargs):
            calls["search"] = args
            return list(handlers.get("search_jobs", []))

        def apply_batch(self, urls, greeting=None):
            calls["apply_batch"] = list(urls)
            return [{"success": True, "message": "ok"} for _ in urls]

    async def fake_run_pw(fn, *args):
        return fn(*args)

    monkeypatch.setattr(app_module, "automation", FakeAutomation())
    monkeypatch.setattr(app_module, "_run_pw", fake_run_pw)
    monkeypatch.setattr(app_module, "_resolve_city_code", lambda city: "101280100")
    return calls


def test_search_passes_pages_to_automation(client, monkeypatch):
    from boss import app as app_module

    calls = _fake_automation(monkeypatch, app_module)

    resp = client.post("/api/jobs/search", json={"keyword": "python", "pages": 5})

    assert resp.status_code == 200
    assert resp.json()["jobs_found"] == 0
    # 最后一个位置参数 = 抓取页数（「翻5页」走的就是这条）
    assert calls["search"][-1] == 5


def test_search_clamps_page_count(client, monkeypatch):
    from boss import app as app_module

    calls = _fake_automation(monkeypatch, app_module)

    client.post("/api/jobs/search", json={"keyword": "python", "pages": 99})
    assert calls["search"][-1] == 10  # 上限 10 页，别被前端传个 999 拉爆

    client.post("/api/jobs/search", json={"keyword": "python"})
    assert calls["search"][-1] == 1  # 默认只抓一页


def test_apply_batch_trims_to_daily_remaining(client, monkeypatch):
    from boss import app as app_module

    calls = _fake_automation(monkeypatch, app_module)
    monkeypatch.setattr(app_module, "get_today_application_count", lambda: 13)
    monkeypatch.setattr(
        app_module, "get_setting", lambda key, default="": "15" if key == "daily_apply_limit" else default
    )

    resp = client.post("/api/jobs/apply-batch", json={"job_urls": ["u1", "u2", "u3", "u4", "u5"]})

    assert resp.status_code == 200
    body = resp.json()
    # 今日还剩 2 条，只投前两个，剩下 3 个标记为超额度跳过
    assert calls["apply_batch"] == ["u1", "u2"]
    assert body["submitted"] == 2
    assert body["skipped_by_limit"] == 3
    assert len(body["results"]) == 2


def test_apply_batch_rejects_when_daily_limit_reached(client, monkeypatch):
    from boss import app as app_module

    calls = _fake_automation(monkeypatch, app_module)
    monkeypatch.setattr(app_module, "get_today_application_count", lambda: 15)
    monkeypatch.setattr(
        app_module, "get_setting", lambda key, default="": "15" if key == "daily_apply_limit" else default
    )

    resp = client.post("/api/jobs/apply-batch", json={"job_urls": ["u1"]})

    assert resp.status_code == 429
    assert "上限" in resp.json()["detail"]
    assert "apply_batch" not in calls  # 额度用完时一条都不该投


def test_apply_batch_rejects_empty_urls(client, monkeypatch):
    from boss import app as app_module

    _fake_automation(monkeypatch, app_module)

    resp = client.post("/api/jobs/apply-batch", json={"job_urls": ["  ", ""]})

    assert resp.status_code == 400
