"""文档解析：本地解析 + 云端解析服务（MinerU / LlamaParse / Unstructured / 自定义）。

全部用假的 httpx 客户端，不发网络请求。
"""

import json

import pytest
from assistant import parsers

from boss import service_providers


class FakeResponse:
    def __init__(self, payload=None, text="", status_code=200, content_type="application/json"):
        self._payload = payload
        self.text = text
        self.status_code = status_code
        self.headers = {"content-type": content_type}

    def json(self):
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


class FakeClient:
    """按顺序返回预设响应，并记录每次请求。"""

    def __init__(self, responses, calls):
        self._responses = list(responses)
        self.calls = calls

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return False

    def post(self, url, **kwargs):
        self.calls.append({"method": "POST", "url": url, **kwargs})
        return self._responses.pop(0)

    def put(self, url, **kwargs):
        self.calls.append({"method": "PUT", "url": url, **kwargs})
        return self._responses.pop(0)

    def get(self, url, **kwargs):
        self.calls.append({"method": "GET", "url": url, **kwargs})
        return self._responses.pop(0)


def _patch_client(monkeypatch, responses):
    calls = []
    monkeypatch.setattr(parsers.httpx, "Client", lambda *a, **kw: FakeClient(responses, calls))
    return calls


def _use_parser(provider_id, **fields):
    payload = {"id": provider_id, **fields}
    service_providers.save_provider("parser", payload)
    service_providers.set_active("parser", provider_id)


# ══════════════════════════════════════
#  本地解析
# ══════════════════════════════════════


def test_local_text_parsing(state):
    result = parsers.parse_document("张三 简历正文".encode("utf-8"), "resume.txt")

    assert result.provider == "local"
    assert result.fallback is False
    assert result.text == "张三 简历正文"


def test_remote_parser_failure_falls_back_to_local(state, monkeypatch):
    _use_parser("mineru", api_key="mineru-token")

    def boom(*args, **kwargs):
        raise RuntimeError("网络断了")

    monkeypatch.setattr(parsers.httpx, "Client", boom)

    result = parsers.parse_document("简历正文".encode("utf-8"), "resume.txt")

    assert result.provider == "local"
    assert result.fallback is True
    assert "网络断了" in result.message
    assert result.text == "简历正文"


def test_remote_parser_empty_result_falls_back_to_local(state, monkeypatch):
    _use_parser("custom", name="空网关", base_url="https://parse.example/upload", api_key="pk-1")
    _patch_client(monkeypatch, [FakeResponse(payload={}, text="", content_type="text/plain")])

    result = parsers.parse_document("简历正文".encode("utf-8"), "resume.txt")

    assert result.provider == "local"
    assert result.fallback is True
    assert "返回空内容" in result.message


# ══════════════════════════════════════
#  自定义 HTTP 解析
# ══════════════════════════════════════


def test_custom_parser_posts_file_and_reads_plain_text(state, monkeypatch):
    _use_parser(
        "company-parse",
        name="公司网关",
        base_url="https://parse.example/upload",
        api_key="pk-123456",
        mode="markdown",
    )
    calls = _patch_client(
        monkeypatch, [FakeResponse(text="# 张三\nPython 后端", content_type="text/markdown")]
    )

    result = parsers.parse_document(b"%PDF-1.4 fake", "resume.pdf")

    assert result.provider == "company-parse"
    assert result.text.startswith("# 张三")
    call = calls[0]
    assert call["url"] == "https://parse.example/upload"
    assert call["headers"]["Authorization"] == "Bearer pk-123456"
    assert call["data"]["mode"] == "markdown"
    filename, content, _ = call["files"]["file"]
    assert filename == "resume.pdf"
    assert content == b"%PDF-1.4 fake"


def test_custom_parser_reads_text_from_json_payload(state, monkeypatch):
    _use_parser("company-parse", name="网关", base_url="https://parse.example/upload")
    _patch_client(monkeypatch, [FakeResponse(payload={"data": {"markdown": "JSON 里的正文"}})])

    result = parsers.parse_document(b"resume", "resume.pdf")

    assert result.text == "JSON 里的正文"


# ══════════════════════════════════════
#  MinerU / LlamaParse / Unstructured
# ══════════════════════════════════════


def test_mineru_uploads_polls_and_reads_markdown_from_zip(state, monkeypatch):
    import io
    import zipfile

    _use_parser("mineru", api_key="mineru-token")
    monkeypatch.setattr(parsers.time, "sleep", lambda *_: None)

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("resume.md", "# 简历\nMinerU 解析结果")

    class ZipResponse(FakeResponse):
        def __init__(self):
            super().__init__(payload={}, status_code=200, content_type="application/zip")
            self.content = buffer.getvalue()

    responses = [
        FakeResponse(payload={"code": 0, "data": {"batch_id": "b1", "file_urls": ["https://upload/x"]}}),
        FakeResponse(payload={}, status_code=200),
        FakeResponse(payload={"code": 0, "data": {"extract_result": [{"state": "running"}]}}),
        FakeResponse(
            payload={"code": 0, "data": {"extract_result": [{"state": "done", "full_zip_url": "https://zip/x"}]}}
        ),
        ZipResponse(),
    ]
    calls = []
    monkeypatch.setattr(parsers.httpx, "Client", lambda *a, **kw: FakeClient(responses, calls))

    result = parsers.parse_document(b"%PDF", "resume.pdf")

    assert result.provider == "mineru"
    assert "MinerU 解析结果" in result.text
    assert calls[0]["url"].endswith("/file-urls/batch")
    assert calls[1]["method"] == "PUT"
    assert calls[-1]["url"] == "https://zip/x"


def test_llamaparse_polls_job_and_fetches_markdown(state, monkeypatch):
    _use_parser("llamaparse", api_key="llama-key")
    monkeypatch.setattr(parsers.time, "sleep", lambda *_: None)
    calls = _patch_client(
        monkeypatch,
        [
            FakeResponse(payload={"id": "job-1"}),
            FakeResponse(payload={"status": "PENDING"}),
            FakeResponse(payload={"status": "SUCCESS"}),
            FakeResponse(payload={"markdown": "# LlamaParse 结果"}),
        ],
    )

    result = parsers.parse_document(b"%PDF", "resume.pdf")

    assert result.provider == "llamaparse"
    assert result.text == "# LlamaParse 结果"
    assert calls[0]["url"].endswith("/api/parsing/upload")
    assert calls[0]["data"]["result_type"] == "markdown"
    assert calls[-1]["url"].endswith("/api/parsing/job/job-1/result/markdown")


def test_unstructured_joins_element_text(state, monkeypatch):
    _use_parser("unstructured", api_key="unstructured-key")
    calls = _patch_client(
        monkeypatch,
        [FakeResponse(payload=[{"text": "第一段"}, {"text": ""}, {"text": "第二段"}])],
    )

    result = parsers.parse_document(b"%PDF", "resume.pdf")

    assert result.provider == "unstructured"
    assert result.text == "第一段\n\n第二段"
    assert calls[0]["headers"]["unstructured-api-key"] == "unstructured-key"
    assert calls[0]["data"]["strategy"] == "hi_res"


def test_unknown_adapter_falls_back_to_local(state, monkeypatch):
    # 目录外的内置 id（比如降级后残留的旧配置）不能让解析直接挂掉
    state.set_setting(
        "parser_providers",
        json.dumps(
            [
                {
                    "id": "legacy-cloud",
                    "name": "旧服务",
                    "base_url": "https://legacy.example",
                    "api_key": "k",
                    "builtin": True,
                    "mode": "",
                    "models": [],
                }
            ]
        ),
    )
    state.set_setting("parser_active_provider", "legacy-cloud")

    result = parsers.parse_document("简历正文".encode("utf-8"), "resume.txt")

    assert result.provider == "local"
    assert "未知的解析服务" in result.message


def test_parse_requires_known_extension_returns_text(state):
    # 非 PDF/DOCX 一律当纯文本，别因为后缀奇怪就报错
    assert parsers.parse_local(b"hello", "notes.md") == "hello"


@pytest.mark.parametrize("filename", ["resume.pdf", "resume.docx"])
def test_remote_provider_without_key_is_not_called(state, monkeypatch, filename):
    _use_parser("unstructured", api_key="")
    monkeypatch.setattr(parsers.httpx, "Client", pytest.fail)

    result = parsers.parse_document(b"", filename)

    # 没有密钥 → 不去打接口，本地也没解析出东西，但不能抛异常
    assert result.provider == "local"
    assert result.text == ""
