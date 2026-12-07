"""
面试助手配置 - 兼容 offer-helper 的 LLM 配置体系

对话模型优先从 boss_state (SQLite settings 表) 读取，回退到环境变量；
向量化 / 文档解析由设置页「向量化」「文档解析」里的提供商决定，每次调用时现读
（见 `boss.service_providers`），这里只在启动时打印一条当前生效的配置。
"""
import os
import sys
from pathlib import Path

# 确保能导入父项目模块
_PARENT = Path(__file__).parent.parent.parent
if str(_PARENT) not in sys.path:
    sys.path.insert(0, str(_PARENT))


class AssistantConfig:
    """面试辅助配置"""

    def __init__(self):
        # LLM 配置（优先从 boss_state 读取，回退环境变量）
        self.deepseek_api_key: str = ""
        self.deepseek_base_url: str = "https://api.deepseek.com/v1"
        self.llm_model: str = "deepseek-chat"
        self.server_port: int = 3001
        self.temperature: float = 0.7
        self.max_tokens: int = 500

        # 向量化 / 文档解析：仅用于启动日志，真正生效的配置每次调用时现读
        self.embedding_provider: str = ""
        self.parser_provider: str = "local"

        # 从 offer-helper 的 boss_state 加载 AI 配置
        self._load_from_boss_state()

    def _load_from_boss_state(self):
        """从 boss_state SQLite 读取配置"""
        try:
            from boss.state import get_db, get_setting

            get_db()

            key = get_setting("ai_api_key")
            if key:
                self.deepseek_api_key = key

            url = get_setting("ai_base_url")
            if url:
                self.deepseek_base_url = url

            model = get_setting("ai_model")
            if model:
                self.llm_model = model

            print(f"[AssistantConfig] 从 boss_state 加载配置: model={self.llm_model}")
        except Exception as e:
            print(f"[AssistantConfig] boss_state 加载失败，使用环境变量: {e}")
            # 回退环境变量
            env_key = os.getenv("DEEPSEEK_API_KEY", "")
            if env_key:
                self.deepseek_api_key = env_key

        try:
            from boss.service_providers import resolve_embedding, resolve_parser

            self.embedding_provider = resolve_embedding().get("provider") or ""
            self.parser_provider = resolve_parser().get("provider") or "local"
            print(f"[AssistantConfig] 向量化={self.embedding_provider or '未配置'} 文档解析={self.parser_provider}")
        except Exception as e:
            print(f"[AssistantConfig] 读取向量化 / 文档解析配置失败: {e}")

    def validate(self):
        """验证必要配置"""
        if not self.deepseek_api_key:
            print("[WARN] AI API Key 未配置，请在设置页配置或设置 DEEPSEEK_API_KEY 环境变量")


# 全局配置实例
config = AssistantConfig()
