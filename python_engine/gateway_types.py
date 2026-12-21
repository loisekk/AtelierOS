"""Typed models, provider defaults, capability contracts, and secret redaction for ProviderGatewayService."""

from __future__ import annotations

import re
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field

ProviderType = Literal[
    "openai",
    "anthropic",
    "gemini",
    "deepseek",
    "groq",
    "openrouter",
    "ollama",
    "lmstudio",
    "vllm",
    "openai_compat",
]

ProviderHealthState = Literal[
    "untested",
    "connecting",
    "connected",
    "degraded",
    "failed",
    "auth_error",
    "missing_credentials",
]

CostSource = Literal["provider_reported", "pricing_table_estimate", "unknown"]


class ProviderDescriptor(BaseModel):
    provider_type: ProviderType
    display_name: str
    default_endpoint: str
    is_local: bool
    requires_api_key: bool
    supports_discovery: bool
    litellm_prefix: str
    discovery_path: str
    auth_mode: Literal["bearer", "anthropic_header", "google_api_key", "optional_bearer", "none"]


PROVIDER_CATALOG: dict[ProviderType, ProviderDescriptor] = {
    "openai": ProviderDescriptor(
        provider_type="openai",
        display_name="OpenAI",
        default_endpoint="https://api.openai.com/v1",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="openai",
        discovery_path="/models",
        auth_mode="bearer",
    ),
    "anthropic": ProviderDescriptor(
        provider_type="anthropic",
        display_name="Anthropic",
        default_endpoint="https://api.anthropic.com/v1",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="anthropic",
        discovery_path="/models",
        auth_mode="anthropic_header",
    ),
    "gemini": ProviderDescriptor(
        provider_type="gemini",
        display_name="Google Gemini API",
        default_endpoint="https://generativelanguage.googleapis.com/v1beta",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="gemini",
        discovery_path="/models",
        auth_mode="google_api_key",
    ),
    "deepseek": ProviderDescriptor(
        provider_type="deepseek",
        display_name="DeepSeek",
        default_endpoint="https://api.deepseek.com/v1",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="deepseek",
        discovery_path="/models",
        auth_mode="bearer",
    ),
    "groq": ProviderDescriptor(
        provider_type="groq",
        display_name="Groq",
        default_endpoint="https://api.groq.com/openai/v1",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="groq",
        discovery_path="/models",
        auth_mode="bearer",
    ),
    "openrouter": ProviderDescriptor(
        provider_type="openrouter",
        display_name="OpenRouter",
        default_endpoint="https://openrouter.ai/api/v1",
        is_local=False,
        requires_api_key=True,
        supports_discovery=True,
        litellm_prefix="openrouter",
        discovery_path="/models",
        auth_mode="bearer",
    ),
    "ollama": ProviderDescriptor(
        provider_type="ollama",
        display_name="Ollama (Local)",
        default_endpoint="http://127.0.0.1:11434",
        is_local=True,
        requires_api_key=False,
        supports_discovery=True,
        litellm_prefix="ollama_chat",
        discovery_path="/api/tags",
        auth_mode="none",
    ),
    "lmstudio": ProviderDescriptor(
        provider_type="lmstudio",
        display_name="LM Studio (Local)",
        default_endpoint="http://127.0.0.1:1234/v1",
        is_local=True,
        requires_api_key=False,
        supports_discovery=True,
        litellm_prefix="openai",
        discovery_path="/models",
        auth_mode="optional_bearer",
    ),
    "vllm": ProviderDescriptor(
        provider_type="vllm",
        display_name="vLLM (Local OpenAI-Compat)",
        default_endpoint="http://127.0.0.1:8001/v1",
        is_local=True,
        requires_api_key=False,
        supports_discovery=True,
        litellm_prefix="openai",
        discovery_path="/models",
        auth_mode="optional_bearer",
    ),
    "openai_compat": ProviderDescriptor(
        provider_type="openai_compat",
        display_name="OpenAI-Compatible Endpoint",
        default_endpoint="http://127.0.0.1:8080/v1",
        is_local=False,
        requires_api_key=False,
        supports_discovery=True,
        litellm_prefix="openai",
        discovery_path="/models",
        auth_mode="optional_bearer",
    ),
}


class ModelCapabilities(BaseModel):
    streaming: bool | None = None
    tool_calling: bool | None = None
    vision: bool | None = None
    structured_output: bool | None = None
    context_window: int | None = None


class ModelEntry(BaseModel):
    id: str
    display_name: str
    source: Literal["discovered", "manual"] = "discovered"
    capabilities: ModelCapabilities = Field(default_factory=ModelCapabilities)
    input_cost_per_mtok: float | None = None
    output_cost_per_mtok: float | None = None


class RoutingPolicy(BaseModel):
    fallback_provider_ids: list[str] = Field(default_factory=list)
    fallback_models: list[str] = Field(default_factory=list)
    max_retries: int = Field(default=2, ge=0, le=5)
    retry_base_delay_s: float = Field(default=0.4, ge=0.0, le=10.0)
    max_retry_after_s: float = Field(default=30.0, ge=0.0, le=120.0)
    allow_private_lan: bool = False


class BudgetPolicy(BaseModel):
    max_tokens_per_request: int | None = Field(default=None, ge=1)
    max_monthly_usd: float | None = Field(default=None, ge=0.0)


class GatewayProviderConfig(BaseModel):
    id: str
    provider_type: ProviderType
    display_name: str
    endpoint_url: str | None = None
    secret_ref: str | None = None
    has_secret: bool = False
    masked_hint: str | None = None
    models: list[ModelEntry] = Field(default_factory=list)
    default_model: str | None = None
    routing_policy: RoutingPolicy = Field(default_factory=RoutingPolicy)
    budget_policy: BudgetPolicy = Field(default_factory=BudgetPolicy)
    health_state: ProviderHealthState = "untested"
    last_checked_at: str | None = None
    enabled: bool = True


class ConnectionTestResult(BaseModel):
    provider_id: str
    status: ProviderHealthState
    reachable: bool
    auth_valid: bool | None = None
    discovery_supported: bool
    discovered_models: list[ModelEntry] = Field(default_factory=list)
    capabilities_summary: ModelCapabilities = Field(default_factory=ModelCapabilities)
    latency_ms: float
    checked_at: str
    error_code: str | None = None
    message: str


class UsageTelemetry(BaseModel):
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None


class GatewayErrorCategory(str, Enum):
    AUTH_ERROR = "auth_error"
    MISSING_CREDENTIALS = "missing_credentials"
    INVALID_REQUEST = "invalid_request"
    POLICY_VIOLATION = "policy_violation"
    RATE_LIMIT = "rate_limit"
    UPSTREAM_UNAVAILABLE = "upstream_unavailable"
    TIMEOUT = "timeout"
    UNSUPPORTED_CAPABILITY = "unsupported_capability"
    UNKNOWN_ERROR = "unknown_error"


class GatewayCompletionRequest(BaseModel):
    provider_id: str
    model: str | None = None
    messages: list[dict[str, Any]]
    temperature: float = 0.3
    max_tokens: int = 2048
    stream: bool = False
    requires_tools: bool = False
    requires_vision: bool = False
    requires_structured_output: bool = False
    response_format: dict[str, Any] | None = None
    tools: list[dict[str, Any]] | None = None
    correlation_id: str | None = None
    timeout_s: float = 60.0


class GatewayCompletionResult(BaseModel):
    correlation_id: str
    provider_id: str
    provider_type: ProviderType
    model_resolved: str
    content: str
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    streamed: bool
    fallback_used: bool
    fallback_chain: list[str] = Field(default_factory=list)
    usage: UsageTelemetry = Field(default_factory=UsageTelemetry)
    cost_usd: float | None = None
    cost_source: CostSource = "unknown"
    latency_ms: float
    ttft_ms: float | None = None
    attempts: int
    error_code: str | None = None


_SECRET_PATTERNS = (
    re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]{8,}", re.IGNORECASE),
    re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}\b"),
    re.compile(r"\bAIza[A-Za-z0-9_\-]{12,}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bgsk_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bxai-[A-Za-z0-9_\-]{12,}\b"),
)


def redact_secrets(text: str, extra_secrets: list[str] | None = None) -> str:
    """Strip known API key patterns and active in-memory secrets from diagnostics."""
    if not text:
        return ""
    masked = text
    for secret in extra_secrets or ():
        s = (secret or "").strip()
        if len(s) >= 4 and s in masked:
            masked = masked.replace(s, "[REDACTED]")
    for idx, pattern in enumerate(_SECRET_PATTERNS):
        if idx == 0:
            masked = pattern.sub(r"\1[REDACTED]", masked)
        else:
            masked = pattern.sub("[REDACTED]", masked)
    return masked
