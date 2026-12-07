"""文档解析：本地解析 + 可选的云端解析服务。

设置页「文档解析」里选中的提供商走哪家用哪家；云端失败（网络、额度、格式不认识）自动
回退本地解析，保证上传简历不会因为第三方服务趴窝而彻底失败。

适配器（协议细节见各自函数）：

  local        不联网：PDF 走 pdfplumber → PyMuPDF → PyPDF2，DOCX 走 python-docx，其余按纯文本
  mineru       POST /file-urls/batch → PUT 上传 → 轮询 /extract-results/batch/<id> → 下 zip 取 markdown
  llamaparse   POST /api/parsing/upload → 轮询 job → GET /result/{markdown|text}
  unstructured POST 一次拿回元素列表，拼成文本
  custom       POST multipart（字段 file）到自己的地址，返回文本 / Markdown / JSON 里的文本字段
"""

from __future__ import annotations

import io
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List

import httpx

from boss.service_providers import resolve_parser

_TIMEOUT = httpx.Timeout(60.0, connect=15.0)
_POLL_INTERVAL = 3.0
_POLL_ATTEMPTS = 40

MINERU_DEFAULT_BASE = "https://mineru.net/api/v4"
LLAMAPARSE_DEFAULT_BASE = "https://api.cloud.llamaindex.ai"
UNSTRUCTURED_DEFAULT_URL = "https://api.unstructuredapp.io/general/v0/general"


@dataclass
class ParseResult:
    """一次解析的结果：谁解析的、是不是回退来的。"""

    text: str
    provider: str = "local"
    fallback: bool = False
    message: str = ""


def parse_document(content: bytes, filename: str) -> ParseResult:
    """按设置页选中的服务解析文档；云端失败自动回退本地。"""
    cfg = resolve_parser()
    provider = str(cfg.get("provider") or "local").strip().lower()
    message = ""

    if provider != "local":
        adapter = _ADAPTERS.get(str(cfg.get("adapter") or provider))
        if adapter is None:
            message = f"未知的解析服务 {provider}，改用本地解析"
        else:
            try:
                text = adapter(content, filename, cfg).strip()
                if text:
                    return ParseResult(text=text, provider=provider, message=f"{provider} 解析完成")
                message = f"{provider} 返回空内容，改用本地解析"
            except Exception as exc:
                message = f"{provider} 解析失败（{exc}），改用本地解析"
            print(f"[Parse] {message}")

    try:
        text = parse_local(content, filename).strip()
    except Exception as exc:
        return ParseResult(
            text="",
            provider="local",
            fallback=provider != "local",
            message=f"本地解析失败：{exc}",
        )
    return ParseResult(
        text=text,
        provider="local",
        fallback=provider != "local",
        message=message or "本地解析完成",
    )


# ══════════════════════════════════════
#  本地解析（无需网络与密钥）
# ══════════════════════════════════════


def parse_local(content: bytes, filename: str) -> str:
    ext = Path(filename or "").suffix.lower()
    if ext == ".pdf":
        return _local_pdf(content)
    if ext in (".docx", ".doc"):
        return _local_docx(content)
    return content.decode("utf-8", errors="ignore")


def _local_pdf(content: bytes) -> str:
    text = ""
    # 方案1: pdfplumber（版式还原最好）
    try:
        import pdfplumber

        with pdfplumber.open(io.BytesIO(content)) as pdf:
            for page in pdf.pages:
                page_text = page.extract_text()
                if page_text:
                    text += page_text + "\n"
    except Exception as exc:
        print(f"[Parse] pdfplumber 不可用: {exc}")

    # 方案2: PyPDF2
    if not text.strip():
        try:
            from PyPDF2 import PdfReader

            reader = PdfReader(io.BytesIO(content))
            for page in reader.pages:
                page_text = page.extract_text()
                if page_text:
                    text += page_text + "\n"
        except Exception as exc:
            print(f"[Parse] PyPDF2 不可用: {exc}")

    # 方案3: PyMuPDF (fitz)
    if not text.strip():
        try:
            import fitz

            doc = fitz.open(stream=content, filetype="pdf")
            for page in doc:
                text += page.get_text() + "\n"
            doc.close()
        except Exception as exc:
            print(f"[Parse] PyMuPDF 不可用: {exc}")

    return text.strip()


def _local_docx(content: bytes) -> str:
    try:
        from docx import Document as DocxDocument

        doc = DocxDocument(io.BytesIO(content))
        return "\n".join(p.text for p in doc.paragraphs)
    except Exception as exc:
        print(f"[Parse] python-docx 不可用: {exc}")
        return content.decode("utf-8", errors="ignore")


# ══════════════════════════════════════
#  云端解析
# ══════════════════════════════════════


def _check(resp: httpx.Response, action: str) -> None:
    if resp.status_code >= 400:
        raise RuntimeError(f"{action} 失败：HTTP {resp.status_code} {resp.text[:160]}")


def _auth_headers(cfg: Dict[str, Any]) -> Dict[str, str]:
    key = (cfg.get("api_key") or "").strip()
    return {"Authorization": f"Bearer {key}"} if key else {}


def _mineru(content: bytes, filename: str, cfg: Dict[str, Any]) -> str:
    """MinerU 批量解析：申请上传链接 → PUT 文件 → 轮询结果 → 下载 zip 里的 markdown。"""
    if not (cfg.get("api_key") or "").strip():
        raise RuntimeError("MinerU 需要 API Token")
    base = (cfg.get("base_url") or MINERU_DEFAULT_BASE).rstrip("/")
    headers = {**_auth_headers(cfg), "Content-Type": "application/json"}
    payload = {
        "enable_formula": True,
        "enable_table": True,
        "language": (cfg.get("mode") or "ch").strip() or "ch",
        "files": [{"name": filename or "resume.pdf", "is_ocr": True, "data_id": "resume_0"}],
    }

    with httpx.Client(timeout=_TIMEOUT, follow_redirects=True) as client:
        resp = client.post(f"{base}/file-urls/batch", headers=headers, json=payload)
        _check(resp, "MinerU 申请上传链接")
        data = resp.json()
        if data.get("code") not in (0, None):
            raise RuntimeError(f"MinerU 拒绝了请求：{data.get('msg') or data.get('code')}")
        batch = data.get("data") or {}
        batch_id = batch.get("batch_id")
        urls = batch.get("file_urls") or []
        if not batch_id or not urls:
            raise RuntimeError("MinerU 没有返回上传链接")

        upload = client.put(urls[0], content=content)
        if upload.status_code not in (200, 201):
            raise RuntimeError(f"MinerU 上传失败：HTTP {upload.status_code}")

        for attempt in range(_POLL_ATTEMPTS):
            time.sleep(_POLL_INTERVAL)
            res = client.get(f"{base}/extract-results/batch/{batch_id}", headers=headers)
            if res.status_code != 200:
                continue
            try:
                result_payload = res.json()
            except ValueError:
                continue
            if result_payload.get("code") not in (0, None):
                continue
            results = (result_payload.get("data") or {}).get("extract_result") or []
            if not results:
                continue
            item = results[0]
            state = str(item.get("state") or "").lower()
            if state == "failed":
                raise RuntimeError(f"MinerU 解析失败：{item.get('err_msg') or '任务失败'}")
            if state == "done":
                return _mineru_zip_text(client, item.get("full_zip_url") or "")
            if attempt and attempt % 5 == 0:
                print(f"[Parse] MinerU: 状态={state or '等待中'}，继续等待…")

    raise RuntimeError("MinerU 解析超时")


def _mineru_zip_text(client: httpx.Client, zip_url: str) -> str:
    if not zip_url:
        raise RuntimeError("MinerU 没有返回结果包地址")
    resp = client.get(zip_url)
    _check(resp, "MinerU 下载结果")
    with zipfile.ZipFile(io.BytesIO(resp.content)) as archive:
        for name in archive.namelist():
            if name.endswith(".md"):
                return archive.read(name).decode("utf-8", errors="ignore")
    raise RuntimeError("MinerU 结果包里没有 markdown")


def _llamaparse(content: bytes, filename: str, cfg: Dict[str, Any]) -> str:
    """LlamaParse：上传文件 → 轮询任务状态 → 取 markdown / 纯文本结果。"""
    if not (cfg.get("api_key") or "").strip():
        raise RuntimeError("LlamaParse 需要 API Key")
    base = (cfg.get("base_url") or LLAMAPARSE_DEFAULT_BASE).rstrip("/")
    mode = (cfg.get("mode") or "markdown").strip().lower() or "markdown"
    headers = _auth_headers(cfg)

    with httpx.Client(timeout=_TIMEOUT, follow_redirects=True) as client:
        resp = client.post(
            f"{base}/api/parsing/upload",
            headers=headers,
            files={"file": (filename or "resume.pdf", content, "application/octet-stream")},
            data={"result_type": mode, "language": "zh"},
        )
        _check(resp, "LlamaParse 上传")
        job_id = str((resp.json() or {}).get("id") or "")
        if not job_id:
            raise RuntimeError("LlamaParse 没有返回任务 id")

        for _ in range(_POLL_ATTEMPTS):
            time.sleep(_POLL_INTERVAL)
            status_resp = client.get(f"{base}/api/parsing/job/{job_id}", headers=headers)
            if status_resp.status_code != 200:
                continue
            status = str((status_resp.json() or {}).get("status") or "").upper()
            if status in ("SUCCESS", "PARTIAL_SUCCESS"):
                break
            if status in ("ERROR", "CANCELLED"):
                raise RuntimeError(f"LlamaParse 任务失败：{status}")
        else:
            raise RuntimeError("LlamaParse 解析超时")

        result = client.get(f"{base}/api/parsing/job/{job_id}/result/{mode}", headers=headers)
        _check(result, "LlamaParse 取结果")
        return _payload_text(result)


def _unstructured(content: bytes, filename: str, cfg: Dict[str, Any]) -> str:
    """Unstructured 官方 API：一次 POST 拿回元素列表。"""
    if not (cfg.get("api_key") or "").strip():
        raise RuntimeError("Unstructured 需要 API Key")
    url = (cfg.get("base_url") or UNSTRUCTURED_DEFAULT_URL).rstrip("/")
    headers = {
        "unstructured-api-key": cfg["api_key"].strip(),
        "Accept": "application/json",
    }
    with httpx.Client(timeout=_TIMEOUT, follow_redirects=True) as client:
        resp = client.post(
            url,
            headers=headers,
            files={"files": (filename or "resume.pdf", content, "application/octet-stream")},
            data={"strategy": (cfg.get("mode") or "hi_res").strip() or "hi_res"},
        )
        _check(resp, "Unstructured 解析")
        rows = resp.json()

    if isinstance(rows, dict):
        rows = rows.get("elements") or rows.get("data") or []
    parts = [str(row.get("text") or "").strip() for row in rows if isinstance(row, dict)]
    return "\n\n".join(part for part in parts if part)


def _custom(content: bytes, filename: str, cfg: Dict[str, Any]) -> str:
    """自定义解析接口：POST multipart（字段 file），返回文本 / Markdown / JSON。"""
    url = (cfg.get("base_url") or "").strip()
    if not url:
        raise RuntimeError("自定义解析服务没有填地址")
    headers = _auth_headers(cfg)
    data = {"mode": cfg["mode"]} if cfg.get("mode") else None
    with httpx.Client(timeout=_TIMEOUT, follow_redirects=True) as client:
        resp = client.post(
            url,
            headers=headers,
            files={"file": (filename or "resume.pdf", content, "application/octet-stream")},
            data=data,
        )
        _check(resp, "自定义解析服务")

    content_type = (resp.headers.get("content-type") or "").lower()
    if "json" in content_type:
        try:
            payload = resp.json()
        except ValueError:
            payload = {}
        text = _payload_text_from_json(payload)
        if text:
            return text
    return resp.text


def _payload_text(resp: httpx.Response) -> str:
    try:
        payload = resp.json()
    except ValueError:
        return resp.text
    return _payload_text_from_json(payload) or resp.text


def _payload_text_from_json(payload: Any) -> str:
    """从各家五花八门的响应里揪出正文：优先整段字段，其次 pages 列表。"""
    if isinstance(payload, str):
        return payload
    if not isinstance(payload, dict):
        return ""
    for key in ("markdown", "text", "content", "data", "result"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value
        if isinstance(value, dict):
            nested = _payload_text_from_json(value)
            if nested:
                return nested
    pages: List[Any] = payload.get("pages") or []
    parts = []
    for page in pages:
        if isinstance(page, dict):
            parts.append(str(page.get("markdown") or page.get("text") or ""))
        elif isinstance(page, str):
            parts.append(page)
    return "\n\n".join(part for part in parts if part.strip())


_ADAPTERS = {
    "mineru": _mineru,
    "llamaparse": _llamaparse,
    "unstructured": _unstructured,
    "custom": _custom,
}

__all__ = ["ParseResult", "parse_document", "parse_local"]
