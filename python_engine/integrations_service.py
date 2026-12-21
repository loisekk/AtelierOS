"""Built-in External Integrations Catalog, OAuth 2.0 PKCE Flow & Connector Capabilities.

Strictly separates credential persistence (Rust OS Vault via Supervisor RPC)
from SQLite metadata (`integrations` and `oauth_pkce_states`), never leaks raw
tokens to SQLite/frontend responses, and never fabricates connected statuses or
unsupported vendor API claims.
"""

from __future__ import annotations

import asyncio
import base64
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
from typing import Any, Callable
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

from capability_registry import CapabilityManifest, CapabilityRiskClass, ApprovalPolicy
from endpoint_security import EndpointSecurityError, validate_endpoint_url


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class IntegrationError(RuntimeError):
    """Structured error raised by Integration service and connector calls."""

    def __init__(self, message: str, *, status: str = "error", code: str = "integration_error") -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


@dataclass(frozen=True, slots=True)
class IntegrationCatalogSpec:
    id: str
    provider_key: str
    display_name: str
    category: str
    auth_kind: str
    default_scopes: tuple[str, ...]
    optional_scopes: tuple[str, ...]
    authorize_url: str | None
    token_url: str | None
    revoke_url: str | None
    test_endpoint: str | None
    official_mcp_url: str | None
    supports_pat: bool
    limitations: tuple[str, ...]
    capability_ids: tuple[str, ...]
    required_config_keys: tuple[str, ...] = ("clientId",)


BUILTIN_INTEGRATION_SPECS: tuple[IntegrationCatalogSpec, ...] = (
    IntegrationCatalogSpec(
        id="github",
        provider_key="github",
        display_name="GitHub",
        category="code",
        auth_kind="oauth2_pkce",
        default_scopes=("read:user",),
        optional_scopes=("public_repo", "repo"),
        authorize_url="https://github.com/login/oauth/authorize",
        token_url="https://github.com/login/oauth/access_token",
        revoke_url=None,
        test_endpoint="https://api.github.com/user",
        official_mcp_url="https://api.githubcopilot.com/mcp/",
        supports_pat=True,
        limitations=(
            "Write actions (creating issues/PR comments) require explicit repo scope and human approval.",
            "Official GitHub remote MCP (api.githubcopilot.com/mcp/) requires Copilot MCP access or OAuth token.",
            "Enterprise Server instances require overriding baseUrl.",
        ),
        capability_ids=(
            "integration.github.get_profile",
            "integration.github.list_repos",
            "integration.github.create_issue",
        ),
        required_config_keys=(),
    ),
    IntegrationCatalogSpec(
        id="gmail",
        provider_key="gmail",
        display_name="Gmail",
        category="email",
        auth_kind="oauth2_pkce",
        default_scopes=("https://www.googleapis.com/auth/gmail.readonly",),
        optional_scopes=(
            "https://www.googleapis.com/auth/gmail.compose",
            "https://www.googleapis.com/auth/gmail.send",
        ),
        authorize_url="https://accounts.google.com/o/oauth2/v2/auth",
        token_url="https://oauth2.googleapis.com/token",
        revoke_url="https://oauth2.googleapis.com/revoke",
        test_endpoint="https://gmail.googleapis.com/gmail/v1/users/me/profile",
        official_mcp_url="https://gmailmcp.googleapis.com/mcp/v1",
        supports_pat=False,
        limitations=(
            "Requires a user-configured Google Cloud OAuth Desktop clientId.",
            "Sending emails (gmail.send) is external_write and always requires explicit human approval.",
            "Official Google Gmail MCP endpoint is in developer preview and requires project allowlisting.",
        ),
        capability_ids=(
            "integration.gmail.list_messages",
            "integration.gmail.send_message",
        ),
    ),
    IntegrationCatalogSpec(
        id="google_calendar",
        provider_key="google_calendar",
        display_name="Google Calendar",
        category="calendar",
        auth_kind="oauth2_pkce",
        default_scopes=("https://www.googleapis.com/auth/calendar.readonly",),
        optional_scopes=("https://www.googleapis.com/auth/calendar.events",),
        authorize_url="https://accounts.google.com/o/oauth2/v2/auth",
        token_url="https://oauth2.googleapis.com/token",
        revoke_url="https://oauth2.googleapis.com/revoke",
        test_endpoint="https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1",
        official_mcp_url="https://calendarmcp.googleapis.com/mcp/v1",
        supports_pat=False,
        limitations=(
            "Requires a Google Cloud OAuth Desktop clientId configured by the user.",
            "Event creation/modification requires calendar.events scope and human approval.",
            "Official Google Calendar MCP endpoint is in developer preview.",
        ),
        capability_ids=(
            "integration.google_calendar.list_events",
            "integration.google_calendar.create_event",
        ),
    ),
    IntegrationCatalogSpec(
        id="linkedin",
        provider_key="linkedin",
        display_name="LinkedIn",
        category="social",
        auth_kind="oauth2_pkce",
        default_scopes=("openid", "profile", "email"),
        optional_scopes=("w_member_social",),
        authorize_url="https://www.linkedin.com/oauth/v2/authorization",
        token_url="https://www.linkedin.com/oauth/v2/accessToken",
        revoke_url=None,
        test_endpoint="https://api.linkedin.com/v2/userinfo",
        official_mcp_url=None,
        supports_pat=False,
        limitations=(
            "Self-serve APIs cover OIDC identity (/v2/userinfo) and member post creation (w_member_social -> POST /rest/posts) only.",
            "Deprecated r_liteprofile and r_emailaddress scopes are retired and intentionally excluded.",
            "Reading member feeds, messages, connections, or managing Company Pages requires gated LinkedIn Partner APIs and is unsupported.",
        ),
        capability_ids=(
            "integration.linkedin.get_profile",
            "integration.linkedin.create_post",
        ),
    ),
    IntegrationCatalogSpec(
        id="zapier",
        provider_key="zapier",
        display_name="Zapier",
        category="automation",
        auth_kind="mcp_oauth",
        default_scopes=(),
        optional_scopes=("zapier:mcp",),
        authorize_url=None,
        token_url=None,
        revoke_url=None,
        test_endpoint=None,
        official_mcp_url="https://mcp.zapier.com",
        supports_pat=True,
        limitations=(
            "Zapier acts strictly as a user-authorized integration governed by your Zapier plan and task quota, never a free unlimited action provider.",
            "Requires configuring your user-specific Zapier MCP server URL (mcp.zapier.com) and Bearer/OAuth credential.",
            "External Zap execution actions are external_write and require human approval.",
        ),
        capability_ids=("integration.zapier.trigger_hook",),
        required_config_keys=("mcpEndpoint",),
    ),
    IntegrationCatalogSpec(
        id="microsoft_365",
        provider_key="microsoft_365",
        display_name="Outlook / Microsoft 365",
        category="email_calendar",
        auth_kind="oauth2_pkce",
        default_scopes=("User.Read", "Mail.Read", "Calendars.Read", "offline_access"),
        optional_scopes=("Mail.Send", "Calendars.ReadWrite"),
        authorize_url="https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        token_url="https://login.microsoftonline.com/common/oauth2/v2.0/token",
        revoke_url=None,
        test_endpoint="https://graph.microsoft.com/v1.0/me",
        official_mcp_url=None,
        supports_pat=False,
        limitations=(
            "Requires an Entra ID (Azure AD) App Registration clientId; set config.tenantId for single-tenant orgs.",
            "Work/school tenants may require Microsoft 365 Admin Consent before granting Graph scopes.",
            "Sending Outlook email (Mail.Send) is external_write and always requires explicit approval.",
        ),
        capability_ids=(
            "integration.microsoft_365.list_messages",
            "integration.microsoft_365.send_mail",
        ),
    ),
    IntegrationCatalogSpec(
        id="slack",
        provider_key="slack",
        display_name="Slack",
        category="messaging",
        auth_kind="oauth2_pkce",
        default_scopes=("users:read", "channels:read"),
        optional_scopes=("channels:history", "chat:write"),
        authorize_url="https://slack.com/oauth/v2/authorize",
        token_url="https://slack.com/api/oauth.v2.access",
        revoke_url="https://slack.com/api/auth.revoke",
        test_endpoint="https://slack.com/api/auth.test",
        official_mcp_url="https://mcp.slack.com/mcp",
        supports_pat=True,
        limitations=(
            "Workspace administrators may restrict third-party app installs or message history scopes.",
            "Posting messages (chat:write) is external_write and always requires human approval.",
            "Accepts either Slack OAuth v2 PKCE or a workspace-approved bot/user token in Rust Vault.",
        ),
        capability_ids=(
            "integration.slack.list_channels",
            "integration.slack.post_message",
        ),
        required_config_keys=(),
    ),
    IntegrationCatalogSpec(
        id="notion",
        provider_key="notion",
        display_name="Notion",
        category="knowledge",
        auth_kind="oauth2_pkce",
        default_scopes=(),
        optional_scopes=(),
        authorize_url="https://api.notion.com/v1/oauth/authorize",
        token_url="https://api.notion.com/v1/oauth/token",
        revoke_url=None,
        test_endpoint="https://api.notion.com/v1/users/me",
        official_mcp_url="https://mcp.notion.com/mcp",
        supports_pat=True,
        limitations=(
            "Notion only exposes pages and databases explicitly shared with the integration.",
            "Official Notion MCP workspace search requires an active Notion AI plan.",
            "Supports OAuth (with Basic client credentials) or Internal Integration Token stored in Rust Vault.",
        ),
        capability_ids=(
            "integration.notion.search",
            "integration.notion.append_block",
        ),
        required_config_keys=(),
    ),
)

_SPEC_BY_ID: dict[str, IntegrationCatalogSpec] = {spec.id: spec for spec in BUILTIN_INTEGRATION_SPECS}


@dataclass(frozen=True, slots=True)
class IntegrationToolDef:
    capability_id: str
    integration_id: str
    name: str
    display_name: str
    description: str
    risk_class: CapabilityRiskClass
    approval_policy: ApprovalPolicy
    input_schema: dict[str, Any]
    required_scopes: tuple[str, ...] = ()


INTEGRATION_TOOL_DEFS: tuple[IntegrationToolDef, ...] = (
    IntegrationToolDef(
        capability_id="integration.github.get_profile",
        integration_id="github",
        name="github_get_profile",
        display_name="GitHub: Get Authenticated User",
        description="Read the connected GitHub account profile via api.github.com/user.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={"type": "object", "properties": {}, "additionalProperties": False},
    ),
    IntegrationToolDef(
        capability_id="integration.github.list_repos",
        integration_id="github",
        name="github_list_repos",
        display_name="GitHub: List Repositories",
        description="List repositories accessible to the connected GitHub account.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {"perPage": {"type": "integer", "minimum": 1, "maximum": 50}},
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.github.create_issue",
        integration_id="github",
        name="github_create_issue",
        display_name="GitHub: Create Issue",
        description="Create a GitHub issue in a permitted owner/repo.",
        risk_class="external_write",
        approval_policy="always_approve",
        required_scopes=("repo",),
        input_schema={
            "type": "object",
            "required": ["owner", "repo", "title"],
            "properties": {
                "owner": {"type": "string", "minLength": 1, "maxLength": 100},
                "repo": {"type": "string", "minLength": 1, "maxLength": 100},
                "title": {"type": "string", "minLength": 1, "maxLength": 200},
                "body": {"type": "string", "maxLength": 8000},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.gmail.list_messages",
        integration_id="gmail",
        name="gmail_list_messages",
        display_name="Gmail: List Messages",
        description="Search recent Gmail message IDs matching an optional Gmail query.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {
                "q": {"type": "string", "maxLength": 300},
                "maxResults": {"type": "integer", "minimum": 1, "maximum": 25},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.gmail.send_message",
        integration_id="gmail",
        name="gmail_send_message",
        display_name="Gmail: Send Email",
        description="Send an RFC 2822 email through Gmail (external send, requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["to", "subject", "body"],
            "properties": {
                "to": {"type": "string", "minLength": 3, "maxLength": 254},
                "subject": {"type": "string", "minLength": 1, "maxLength": 200},
                "body": {"type": "string", "minLength": 1, "maxLength": 16000},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.google_calendar.list_events",
        integration_id="google_calendar",
        name="calendar_list_events",
        display_name="Google Calendar: List Upcoming Events",
        description="List upcoming events from the primary Google Calendar.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {"maxResults": {"type": "integer", "minimum": 1, "maximum": 50}},
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.google_calendar.create_event",
        integration_id="google_calendar",
        name="calendar_create_event",
        display_name="Google Calendar: Create Event",
        description="Create an event in the primary Google Calendar (requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["summary", "startIso", "endIso"],
            "properties": {
                "summary": {"type": "string", "minLength": 1, "maxLength": 200},
                "startIso": {"type": "string", "minLength": 10, "maxLength": 64},
                "endIso": {"type": "string", "minLength": 10, "maxLength": 64},
                "description": {"type": "string", "maxLength": 2000},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.linkedin.get_profile",
        integration_id="linkedin",
        name="linkedin_get_profile",
        display_name="LinkedIn: Get OIDC Member Profile",
        description="Read authenticated member profile via /v2/userinfo (OIDC scopes only).",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={"type": "object", "properties": {}, "additionalProperties": False},
    ),
    IntegrationToolDef(
        capability_id="integration.linkedin.create_post",
        integration_id="linkedin",
        name="linkedin_create_post",
        display_name="LinkedIn: Publish Member Post",
        description="Publish a post as the authenticated LinkedIn member via POST /rest/posts (w_member_social, requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["authorUrn", "commentary"],
            "properties": {
                "authorUrn": {"type": "string", "minLength": 8, "maxLength": 120},
                "commentary": {"type": "string", "minLength": 1, "maxLength": 3000},
                "visibility": {"type": "string", "enum": ["PUBLIC", "CONNECTIONS"]},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.zapier.trigger_hook",
        integration_id="zapier",
        name="zapier_trigger_webhook",
        display_name="Zapier: Trigger Authorized Hook",
        description="Trigger a user-configured Zapier webhook/endpoint using explicit Zapier quota approval.",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["payload"],
            "properties": {"payload": {"type": "object"}},
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.microsoft_365.list_messages",
        integration_id="microsoft_365",
        name="outlook_list_messages",
        display_name="Outlook / M365: List Messages",
        description="List recent emails in the signed-in Microsoft 365 inbox via Graph /me/messages.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {"top": {"type": "integer", "minimum": 1, "maximum": 25}},
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.microsoft_365.send_mail",
        integration_id="microsoft_365",
        name="outlook_send_mail",
        display_name="Outlook / M365: Send Mail",
        description="Send an email via Microsoft Graph /me/sendMail (requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["to", "subject", "body"],
            "properties": {
                "to": {"type": "string", "minLength": 3, "maxLength": 254},
                "subject": {"type": "string", "minLength": 1, "maxLength": 200},
                "body": {"type": "string", "minLength": 1, "maxLength": 16000},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.slack.list_channels",
        integration_id="slack",
        name="slack_list_channels",
        display_name="Slack: List Public Channels",
        description="List public workspace channels via Slack conversations.list.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 100}},
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.slack.post_message",
        integration_id="slack",
        name="slack_post_message",
        display_name="Slack: Post Message",
        description="Post a message to a Slack channel via chat.postMessage (requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["channel", "text"],
            "properties": {
                "channel": {"type": "string", "minLength": 1, "maxLength": 64},
                "text": {"type": "string", "minLength": 1, "maxLength": 4000},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.notion.search",
        integration_id="notion",
        name="notion_search",
        display_name="Notion: Search Shared Pages",
        description="Search Notion pages and databases explicitly shared with the integration.",
        risk_class="read_only_external",
        approval_policy="grant_or_approve",
        input_schema={
            "type": "object",
            "properties": {
                "query": {"type": "string", "maxLength": 200},
                "pageSize": {"type": "integer", "minimum": 1, "maximum": 25},
            },
            "additionalProperties": False,
        },
    ),
    IntegrationToolDef(
        capability_id="integration.notion.append_block",
        integration_id="notion",
        name="notion_append_paragraph",
        display_name="Notion: Append Paragraph Block",
        description="Append a paragraph block to a shared Notion page (requires approval).",
        risk_class="external_write",
        approval_policy="always_approve",
        input_schema={
            "type": "object",
            "required": ["blockId", "text"],
            "properties": {
                "blockId": {"type": "string", "minLength": 16, "maxLength": 64},
                "text": {"type": "string", "minLength": 1, "maxLength": 2000},
            },
            "additionalProperties": False,
        },
    ),
)

_TOOL_BY_ID: dict[str, IntegrationToolDef] = {t.capability_id: t for t in INTEGRATION_TOOL_DEFS}

_SENSITIVE_CFG_KEYS = frozenset(
    {
        "accesstoken",
        "access_token",
        "refreshtoken",
        "refresh_token",
        "clientsecret",
        "client_secret",
        "apikey",
        "api_key",
        "token",
        "secret",
        "webhooksecret",
        "webhook_secret",
        "password",
    }
)


def _strip_and_reject_plaintext_secrets(cfg: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    for k, v in cfg.items():
        if str(k).lower() in _SENSITIVE_CFG_KEYS:
            if isinstance(v, str) and v.strip():
                raise IntegrationError(
                    f"Config field '{k}' must not hold plaintext secrets; pass token via Vault parameters instead",
                    status="error",
                    code="plaintext_secret_forbidden",
                )
            continue
        cleaned[str(k)] = v
    return cleaned


class _LoopbackOAuthServer:
    """Single-request localhost listener to capture browser OAuth redirect ?code=...&state=...."""

    def __init__(self) -> None:
        self.code: str | None = None
        self.state: str | None = None
        self.error: str | None = None
        self._event = threading.Event()

        parent = self

        class _Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:  # noqa: N802
                parsed = urlparse(self.path)
                if parsed.path != "/oauth/callback":
                    self.send_response(404)
                    self.end_headers()
                    return
                qs = parse_qs(parsed.query)
                parent.error = (qs.get("error") or [None])[0]
                parent.code = (qs.get("code") or [None])[0]
                parent.state = (qs.get("state") or [None])[0]
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                body = (
                    "<html><body style='font-family:sans-serif;background:#111;color:#eee;padding:24px'>"
                    "<h3>AtelierOS Authorization Complete</h3>"
                    "<p>You may close this tab and return to AtelierOS.</p>"
                    "</body></html>"
                )
                self.wfile.write(body.encode("utf-8"))
                parent._event.set()

        self._server = HTTPServer(("127.0.0.1", 0), _Handler)
        self.port: int = int(self._server.server_address[1])
        self.redirect_uri = f"http://127.0.0.1:{self.port}/oauth/callback"
        self._thread = threading.Thread(target=self._serve_loop, daemon=True)
        self._thread.start()

    def _serve_loop(self) -> None:
        self._server.timeout = 1.0
        deadline = datetime.now(timezone.utc).timestamp() + 180.0
        while not self._event.is_set() and datetime.now(timezone.utc).timestamp() < deadline:
            self._server.handle_request()
        try:
            self._server.server_close()
        except Exception:
            pass

    def close(self) -> None:
        self._event.set()
        try:
            self._server.server_close()
        except Exception:
            pass


class IntegrationsService:
    """Manages official integration catalog state, OAuth PKCE handshakes, and connector execution."""

    def __init__(
        self,
        sup_client: Any,
        *,
        http_transport: httpx.AsyncBaseTransport | None = None,
        resolve_ips: Callable[[str, int], list[str]] | None = None,
    ) -> None:
        self._sup = sup_client
        self._http_transport = http_transport
        self._resolve_ips = resolve_ips
        self._loopback_callbacks: dict[str, _LoopbackOAuthServer] = {}

    def _build_client(self, timeout_s: float = 15.0) -> httpx.AsyncClient:
        kwargs: dict[str, Any] = {"timeout": timeout_s, "follow_redirects": False}
        if self._http_transport is not None:
            kwargs["transport"] = self._http_transport
        return httpx.AsyncClient(**kwargs)

    def _validate_url(self, url: str) -> str:
        try:
            return validate_endpoint_url(
                url,
                is_local_provider=False,
                allow_private_lan=False,
                resolve_ips=self._resolve_ips,
            )
        except EndpointSecurityError as exc:
            raise IntegrationError(str(exc), status="error", code="ssrf_blocked") from exc

    async def ensure_catalog_seeded(self) -> list[dict[str, Any]]:
        existing_list = await self._sup.db_list_integrations()
        existing_map = {str(item["id"]): item for item in existing_list}
        for spec in BUILTIN_INTEGRATION_SPECS:
            if spec.id in existing_map:
                continue
            initial_status = "available" if spec.supports_pat and not spec.required_config_keys else "not_configured"
            cfg_defaults: dict[str, Any] = {}
            if spec.official_mcp_url:
                cfg_defaults["officialMcpUrl"] = spec.official_mcp_url
            if spec.provider_key == "microsoft_365":
                cfg_defaults["tenantId"] = "common"
            saved = await self._sup.db_upsert_integration(
                {
                    "id": spec.id,
                    "providerKey": spec.provider_key,
                    "displayName": spec.display_name,
                    "category": spec.category,
                    "authKind": spec.auth_kind,
                    "status": initial_status,
                    "enabled": False,
                    "scopesJson": json.dumps(list(spec.default_scopes)),
                    "grantedScopesJson": "[]",
                    "configJson": json.dumps(cfg_defaults),
                    "capabilitiesJson": json.dumps(list(spec.capability_ids)),
                    "limitationsJson": json.dumps(list(spec.limitations)),
                }
            )
            existing_map[spec.id] = saved
        return [existing_map[spec.id] for spec in BUILTIN_INTEGRATION_SPECS]

    async def list_catalog(self) -> list[dict[str, Any]]:
        await self.ensure_catalog_seeded()
        rows = await self._sup.db_list_integrations()
        enriched: list[dict[str, Any]] = []
        for row in rows:
            spec = _SPEC_BY_ID.get(str(row["id"]))
            item = dict(row)
            cfg = json.loads(item.get("configJson") or "{}")
            has_secret = bool(item.get("secretRef"))
            item["catalogMeta"] = {
                "supportsPat": spec.supports_pat if spec else False,
                "optionalScopes": list(spec.optional_scopes) if spec else [],
                "officialMcpUrl": spec.official_mcp_url if spec else cfg.get("officialMcpUrl"),
                "requiredConfigKeys": list(spec.required_config_keys) if spec else [],
                "hasVaultSecret": has_secret,
            }
            enriched.append(item)
        return enriched

    async def configure_integration(
        self,
        integration_id: str,
        *,
        enabled: bool | None = None,
        config: dict[str, Any] | None = None,
        scopes: list[str] | None = None,
        access_token: str | None = None,
        client_secret: str | None = None,
        account_label: str | None = None,
        mcp_server_id: str | None = None,
    ) -> dict[str, Any]:
        await self.ensure_catalog_seeded()
        cur = await self._sup.db_get_integration(integration_id)
        spec = _SPEC_BY_ID.get(integration_id)
        if cur is None and spec is None:
            raise IntegrationError(f"Unknown integration '{integration_id}'", status="unsupported")

        cur_cfg = json.loads((cur or {}).get("configJson") or "{}")
        if config is not None:
            safe_cfg = _strip_and_reject_plaintext_secrets(config)
            for k in ("baseUrl", "mcpEndpoint", "webhookUrl"):
                if isinstance(safe_cfg.get(k), str) and safe_cfg[k].strip():
                    self._validate_url(safe_cfg[k])
            cur_cfg.update(safe_cfg)

        if spec and spec.id == "linkedin" and scopes:
            for s in scopes:
                if s in ("r_liteprofile", "r_emailaddress"):
                    raise IntegrationError(
                        f"LinkedIn scope '{s}' is deprecated and unsupported; use openid/profile/email or w_member_social",
                        status="unsupported",
                        code="deprecated_linkedin_scope",
                    )

        next_scopes = scopes if scopes is not None else json.loads((cur or {}).get("scopesJson") or "[]")
        secret_ref = (cur or {}).get("secretRef")
        refresh_secret_ref = (cur or {}).get("refreshSecretRef")

        if access_token is not None:
            raw_tok = access_token.strip()
            if raw_tok:
                await self._sup.set_integration_secret(integration_id, raw_tok)
                secret_ref = f"atelier:integration:{integration_id}"
            else:
                await self._sup.delete_integration_secret(integration_id)
                secret_ref = None

        if client_secret is not None and client_secret.strip():
            existing_refresh = {}
            try:
                cur_ref_resp = await self._sup.get_integration_refresh_secret(integration_id)
                if cur_ref_resp.get("hasSecret") and cur_ref_resp.get("secret"):
                    parsed_ref = json.loads(str(cur_ref_resp["secret"]))
                    if isinstance(parsed_ref, dict):
                        existing_refresh = parsed_ref
            except Exception:
                existing_refresh = {}
            existing_refresh["client_secret"] = client_secret.strip()
            await self._sup.set_integration_refresh_secret(
                integration_id, json.dumps(existing_refresh)
            )
            refresh_secret_ref = f"atelier:integration_refresh:{integration_id}"

        has_tok_resp = await self._sup.get_integration_secret(integration_id, status_only=True)
        has_token = bool(has_tok_resp.get("present")) or bool(secret_ref)

        if has_token:
            next_status = "connected"
            granted_scopes = json.dumps(next_scopes)
        elif spec and spec.required_config_keys and any(not cur_cfg.get(k) for k in spec.required_config_keys):
            next_status = "not_configured"
            granted_scopes = "[]"
        elif cur_cfg.get("clientId") or (spec and spec.supports_pat):
            next_status = "requires_auth" if cur_cfg.get("clientId") else "available"
            granted_scopes = "[]"
        else:
            next_status = "not_configured"
            granted_scopes = "[]"

        next_enabled = enabled if enabled is not None else bool((cur or {}).get("enabled", False))
        return await self._sup.db_upsert_integration(
            {
                "id": integration_id,
                "providerKey": (cur or {}).get("providerKey") or (spec.provider_key if spec else integration_id),
                "displayName": (cur or {}).get("displayName") or (spec.display_name if spec else integration_id),
                "category": (cur or {}).get("category") or (spec.category if spec else "extension"),
                "authKind": (cur or {}).get("authKind") or (spec.auth_kind if spec else "oauth2_pkce"),
                "status": next_status,
                "enabled": next_enabled,
                "scopesJson": json.dumps(next_scopes),
                "grantedScopesJson": granted_scopes,
                "secretRef": secret_ref,
                "refreshSecretRef": refresh_secret_ref,
                "accountLabel": account_label if account_label is not None else (cur or {}).get("accountLabel"),
                "mcpServerId": mcp_server_id if mcp_server_id is not None else (cur or {}).get("mcpServerId"),
                "configJson": json.dumps(cur_cfg),
                "capabilitiesJson": (cur or {}).get("capabilitiesJson") or json.dumps(list(spec.capability_ids) if spec else []),
                "limitationsJson": (cur or {}).get("limitationsJson") or json.dumps(list(spec.limitations) if spec else []),
                "lastTestedAt": _utc_now_iso() if access_token else (cur or {}).get("lastTestedAt"),
                "lastError": None,
            }
        )

    def _resolve_oauth_endpoints(
        self, spec: IntegrationCatalogSpec, cfg: dict[str, Any]
    ) -> tuple[str, str]:
        if not spec.authorize_url or not spec.token_url:
            raise IntegrationError(
                f"Integration '{spec.id}' uses '{spec.auth_kind}' and does not expose a generic OAuth PKCE endpoint",
                status="unsupported",
                code="oauth_unsupported",
            )
        auth_url = spec.authorize_url
        tok_url = spec.token_url
        if spec.id == "microsoft_365":
            tenant = str(cfg.get("tenantId") or "common").strip() or "common"
            if "/" in tenant or "?" in tenant or " " in tenant:
                raise IntegrationError("Invalid Entra ID tenantId", status="error")
            auth_url = f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize"
            tok_url = f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"
        self._validate_url(auth_url)
        self._validate_url(tok_url)
        return auth_url, tok_url

    async def start_oauth_pkce(
        self,
        integration_id: str,
        *,
        redirect_uri: str | None = None,
        scopes: list[str] | None = None,
        start_listener: bool = False,
    ) -> dict[str, Any]:
        await self.ensure_catalog_seeded()
        cur = await self._sup.db_get_integration(integration_id)
        spec = _SPEC_BY_ID.get(integration_id)
        if cur is None or spec is None:
            raise IntegrationError(f"Unknown integration '{integration_id}'", status="unsupported")

        cfg = json.loads(cur.get("configJson") or "{}")
        client_id = str(cfg.get("clientId") or "").strip()
        if not client_id:
            raise IntegrationError(
                f"Configure an OAuth clientId for '{spec.display_name}' before starting OAuth PKCE",
                status="not_configured",
                code="missing_client_id",
            )

        auth_url, _ = self._resolve_oauth_endpoints(spec, cfg)
        use_scopes = scopes if scopes is not None else json.loads(cur.get("scopesJson") or "[]")
        if spec.id == "linkedin":
            for s in use_scopes:
                if s in ("r_liteprofile", "r_emailaddress"):
                    raise IntegrationError(
                        f"LinkedIn scope '{s}' is deprecated/unsupported",
                        status="unsupported",
                    )

        effective_redirect = redirect_uri or ""
        if start_listener:
            old = self._loopback_callbacks.pop(integration_id, None)
            if old:
                old.close()
            srv = _LoopbackOAuthServer()
            self._loopback_callbacks[integration_id] = srv
            effective_redirect = srv.redirect_uri
        elif not effective_redirect:
            effective_redirect = "http://127.0.0.1:41010/oauth/callback"

        pkce = await self._sup.oauth_pkce_start(
            integration_id=integration_id,
            redirect_uri=effective_redirect,
            scopes_json=json.dumps(use_scopes),
            ttl_seconds=600,
        )

        params: dict[str, str] = {
            "client_id": client_id,
            "redirect_uri": pkce["redirectUri"],
            "response_type": "code",
            "state": pkce["state"],
            "code_challenge": pkce["codeChallenge"],
            "code_challenge_method": "S256",
        }
        if use_scopes:
            params["scope"] = " ".join(use_scopes)
        if spec.id in ("gmail", "google_calendar"):
            params["access_type"] = "offline"
            params["prompt"] = "consent"
        if spec.id == "notion":
            params["owner"] = "user"

        authorize_full_url = f"{auth_url}?{urlencode(params)}"
        await self._sup.db_upsert_integration(
            {
                **{
                    "id": cur["id"],
                    "providerKey": cur["providerKey"],
                    "displayName": cur["displayName"],
                    "category": cur["category"],
                    "authKind": cur["authKind"],
                    "status": "requires_auth",
                    "enabled": bool(cur["enabled"]),
                    "scopesJson": json.dumps(use_scopes),
                    "grantedScopesJson": cur.get("grantedScopesJson") or "[]",
                    "secretRef": cur.get("secretRef"),
                    "refreshSecretRef": cur.get("refreshSecretRef"),
                    "accountLabel": cur.get("accountLabel"),
                    "mcpServerId": cur.get("mcpServerId"),
                    "configJson": cur.get("configJson") or "{}",
                    "capabilitiesJson": cur.get("capabilitiesJson") or "[]",
                    "limitationsJson": cur.get("limitationsJson") or "[]",
                    "lastTestedAt": cur.get("lastTestedAt"),
                    "lastError": None,
                }
            }
        )
        return {
            "ok": True,
            "integrationId": integration_id,
            "state": pkce["state"],
            "redirectUri": pkce["redirectUri"],
            "authorizeUrl": authorize_full_url,
            "expiresAt": pkce["expiresAt"],
        }

    def poll_loopback_callback(self, integration_id: str) -> dict[str, Any]:
        srv = self._loopback_callbacks.get(integration_id)
        if srv is None:
            return {"ready": False}
        if srv.error:
            return {"ready": True, "error": srv.error}
        if srv.code and srv.state:
            return {"ready": True, "code": srv.code, "state": srv.state}
        return {"ready": False}

    async def complete_oauth_pkce(
        self, integration_id: str, *, code: str, state: str
    ) -> dict[str, Any]:
        await self.ensure_catalog_seeded()
        cur = await self._sup.db_get_integration(integration_id)
        spec = _SPEC_BY_ID.get(integration_id)
        if cur is None or spec is None:
            raise IntegrationError(f"Unknown integration '{integration_id}'", status="unsupported")

        srv = self._loopback_callbacks.pop(integration_id, None)
        if srv:
            srv.close()

        clean_code = code.strip()
        if not clean_code:
            raise IntegrationError("Authorization code must not be empty", status="error")

        cfg = json.loads(cur.get("configJson") or "{}")
        client_id = str(cfg.get("clientId") or "").strip()
        if not client_id:
            raise IntegrationError("Integration clientId missing", status="not_configured")

        _, token_url = self._resolve_oauth_endpoints(spec, cfg)
        consumed = await self._sup.oauth_pkce_consume(state=state.strip(), integration_id=integration_id)
        code_verifier = str(consumed["codeVerifier"])

        client_secret: str | None = None
        try:
            ref_resp = await self._sup.get_integration_refresh_secret(integration_id)
            if ref_resp.get("hasSecret") and ref_resp.get("secret"):
                parsed_ref = json.loads(str(ref_resp["secret"]))
                if isinstance(parsed_ref, dict) and parsed_ref.get("client_secret"):
                    client_secret = str(parsed_ref["client_secret"])
        except Exception:
            client_secret = None

        form_data: dict[str, str] = {
            "grant_type": "authorization_code",
            "code": clean_code,
            "redirect_uri": str(consumed["redirectUri"]),
            "client_id": client_id,
            "code_verifier": code_verifier,
        }
        headers = {"Accept": "application/json"}
        if spec.id == "notion":
            if not client_secret:
                raise IntegrationError(
                    "Notion OAuth requires configuring a confidential clientSecret in Vault",
                    status="not_configured",
                )
            basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
            headers["Authorization"] = f"Basic {basic}"
        elif client_secret:
            form_data["client_secret"] = client_secret

        try:
            async with self._build_client(20.0) as client:
                resp = await client.post(token_url, data=form_data, headers=headers)
        except Exception as exc:
            err_msg = f"OAuth token exchange HTTP failure: {exc}"
            await self._record_error(cur, err_msg, status="error")
            raise IntegrationError(err_msg, status="error") from exc

        try:
            tok_payload = resp.json()
        except Exception:
            tok_payload = {}

        if resp.status_code >= 400 or tok_payload.get("error"):
            err_msg = str(
                tok_payload.get("error_description")
                or tok_payload.get("error")
                or f"Token exchange returned HTTP {resp.status_code}"
            )
            await self._record_error(cur, err_msg, status="error")
            raise IntegrationError(err_msg, status="error")

        access_token = str(
            tok_payload.get("access_token")
            or (tok_payload.get("authed_user") or {}).get("access_token")
            or ""
        ).strip()
        if not access_token:
            err_msg = "OAuth token endpoint did not return an access_token"
            await self._record_error(cur, err_msg, status="error")
            raise IntegrationError(err_msg, status="error")

        await self._sup.set_integration_secret(integration_id, access_token)
        refresh_envelope: dict[str, Any] = {}
        if client_secret:
            refresh_envelope["client_secret"] = client_secret
        if tok_payload.get("refresh_token"):
            refresh_envelope["refresh_token"] = str(tok_payload["refresh_token"])
        if tok_payload.get("expires_in"):
            refresh_envelope["expires_in"] = int(tok_payload["expires_in"])
        refresh_ref = cur.get("refreshSecretRef")
        if refresh_envelope:
            await self._sup.set_integration_refresh_secret(
                integration_id, json.dumps(refresh_envelope)
            )
            refresh_ref = f"atelier:integration_refresh:{integration_id}"

        raw_scope = tok_payload.get("scope") or ""
        if isinstance(raw_scope, str) and raw_scope.strip():
            granted = [s for s in raw_scope.replace(",", " ").split() if s]
        else:
            granted = json.loads(consumed.get("scopesJson") or "[]")

        await self._sup.db_upsert_integration(
            {
                "id": cur["id"],
                "providerKey": cur["providerKey"],
                "displayName": cur["displayName"],
                "category": cur["category"],
                "authKind": cur["authKind"],
                "status": "connected",
                "enabled": True,
                "scopesJson": cur.get("scopesJson") or "[]",
                "grantedScopesJson": json.dumps(granted),
                "secretRef": f"atelier:integration:{integration_id}",
                "refreshSecretRef": refresh_ref,
                "accountLabel": cur.get("accountLabel"),
                "mcpServerId": cur.get("mcpServerId"),
                "configJson": cur.get("configJson") or "{}",
                "capabilitiesJson": cur.get("capabilitiesJson") or "[]",
                "limitationsJson": cur.get("limitationsJson") or "[]",
                "lastTestedAt": _utc_now_iso(),
                "lastError": None,
            }
        )
        return await self.test_connection(integration_id)

    async def _record_error(
        self, cur: dict[str, Any], err_msg: str, *, status: str = "error"
    ) -> dict[str, Any]:
        return await self._sup.db_upsert_integration(
            {
                "id": cur["id"],
                "providerKey": cur["providerKey"],
                "displayName": cur["displayName"],
                "category": cur["category"],
                "authKind": cur["authKind"],
                "status": status,
                "enabled": bool(cur.get("enabled")),
                "scopesJson": cur.get("scopesJson") or "[]",
                "grantedScopesJson": cur.get("grantedScopesJson") or "[]",
                "secretRef": cur.get("secretRef"),
                "refreshSecretRef": cur.get("refreshSecretRef"),
                "accountLabel": cur.get("accountLabel"),
                "mcpServerId": cur.get("mcpServerId"),
                "configJson": cur.get("configJson") or "{}",
                "capabilitiesJson": cur.get("capabilitiesJson") or "[]",
                "limitationsJson": cur.get("limitationsJson") or "[]",
                "lastTestedAt": _utc_now_iso(),
                "lastError": err_msg[:500],
            }
        )

    async def _require_token(self, integration_id: str) -> str:
        resp = await self._sup.get_integration_secret(integration_id, status_only=False)
        tok = str(resp.get("secret") or "").strip() if resp.get("hasSecret") else ""
        if not tok:
            raise IntegrationError(
                f"Integration '{integration_id}' requires authentication before invoking operations",
                status="requires_auth",
                code="missing_token",
            )
        return tok

    async def test_connection(self, integration_id: str) -> dict[str, Any]:
        await self.ensure_catalog_seeded()
        cur = await self._sup.db_get_integration(integration_id)
        spec = _SPEC_BY_ID.get(integration_id)
        if cur is None or spec is None:
            raise IntegrationError(f"Unknown integration '{integration_id}'", status="unsupported")

        cfg = json.loads(cur.get("configJson") or "{}")
        if spec.id == "zapier":
            endpoint = str(cfg.get("mcpEndpoint") or "").strip()
            if not endpoint:
                return await self._record_error(
                    cur, "Zapier MCP/hook endpoint is not configured", status="not_configured"
                )
            self._validate_url(endpoint)
            tok_resp = await self._sup.get_integration_secret(integration_id, status_only=True)
            if not tok_resp.get("present") and not cur.get("secretRef"):
                return await self._record_error(
                    cur, "Zapier Bearer credential missing from OS Vault", status="requires_auth"
                )
            return await self._sup.db_upsert_integration(
                {
                    **cur,
                    "status": "connected",
                    "lastTestedAt": _utc_now_iso(),
                    "lastError": None,
                }
            )

        tok_resp = await self._sup.get_integration_secret(integration_id, status_only=False)
        token = str(tok_resp.get("secret") or "").strip() if tok_resp.get("hasSecret") else ""
        if not token:
            next_st = (
                "not_configured"
                if (spec.required_config_keys and any(not cfg.get(k) for k in spec.required_config_keys))
                else "requires_auth"
            )
            return await self._record_error(
                cur, "No credential stored in OS Vault for this integration", status=next_st
            )

        assert spec.test_endpoint is not None
        self._validate_url(spec.test_endpoint)
        headers: dict[str, str] = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        if spec.id == "github":
            headers["User-Agent"] = "AtelierOS-Integration"
            headers["X-GitHub-Api-Version"] = "2022-11-28"
        elif spec.id == "notion":
            headers["Notion-Version"] = "2022-06-28"

        try:
            async with self._build_client(15.0) as client:
                resp = await client.get(spec.test_endpoint, headers=headers)
        except Exception as exc:
            return await self._record_error(cur, f"Connection test request failed: {exc}", status="error")

        if resp.status_code == 401 or resp.status_code == 403:
            return await self._record_error(
                cur, f"Provider rejected token (HTTP {resp.status_code})", status="requires_auth"
            )
        if resp.status_code >= 400:
            return await self._record_error(
                cur, f"Provider error during connection test (HTTP {resp.status_code})", status="error"
            )

        body = resp.json() if resp.content else {}
        if spec.id == "slack" and not body.get("ok", True):
            return await self._record_error(
                cur, f"Slack auth.test failed: {body.get('error', 'unknown_error')}", status="requires_auth"
            )

        label = (
            body.get("login")
            or body.get("emailAddress")
            or body.get("email")
            or body.get("userPrincipalName")
            or body.get("mail")
            or body.get("user")
            or body.get("name")
            or ((body.get("items") or [{}])[0].get("summary") if isinstance(body.get("items"), list) else None)
            or cur.get("accountLabel")
            or spec.display_name
        )

        return await self._sup.db_upsert_integration(
            {
                "id": cur["id"],
                "providerKey": cur["providerKey"],
                "displayName": cur["displayName"],
                "category": cur["category"],
                "authKind": cur["authKind"],
                "status": "connected",
                "enabled": True,
                "scopesJson": cur.get("scopesJson") or "[]",
                "grantedScopesJson": cur.get("grantedScopesJson") or cur.get("scopesJson") or "[]",
                "secretRef": f"atelier:integration:{integration_id}",
                "refreshSecretRef": cur.get("refreshSecretRef"),
                "accountLabel": str(label)[:120],
                "mcpServerId": cur.get("mcpServerId"),
                "configJson": cur.get("configJson") or "{}",
                "capabilitiesJson": cur.get("capabilitiesJson") or "[]",
                "limitationsJson": cur.get("limitationsJson") or "[]",
                "lastTestedAt": _utc_now_iso(),
                "lastError": None,
            }
        )

    async def disconnect_integration(self, integration_id: str) -> dict[str, Any]:
        await self.ensure_catalog_seeded()
        cur = await self._sup.db_get_integration(integration_id)
        spec = _SPEC_BY_ID.get(integration_id)
        if cur is None:
            raise IntegrationError(f"Unknown integration '{integration_id}'", status="unsupported")

        if spec and spec.revoke_url:
            try:
                tok_resp = await self._sup.get_integration_secret(integration_id, status_only=False)
                tok = str(tok_resp.get("secret") or "").strip()
                if tok:
                    self._validate_url(spec.revoke_url)
                    async with self._build_client(10.0) as client:
                        if spec.id == "slack":
                            await client.post(
                                spec.revoke_url, headers={"Authorization": f"Bearer {tok}"}
                            )
                        else:
                            await client.post(spec.revoke_url, data={"token": tok})
            except Exception:
                pass

        await self._sup.delete_integration_secret(integration_id)
        await self._sup.delete_integration_refresh_secret(integration_id)
        cfg = json.loads(cur.get("configJson") or "{}")
        next_st = (
            "requires_auth"
            if cfg.get("clientId")
            else ("available" if spec and spec.supports_pat and not spec.required_config_keys else "not_configured")
        )
        return await self._sup.db_upsert_integration(
            {
                "id": cur["id"],
                "providerKey": cur["providerKey"],
                "displayName": cur["displayName"],
                "category": cur["category"],
                "authKind": cur["authKind"],
                "status": next_st,
                "enabled": False,
                "scopesJson": cur.get("scopesJson") or "[]",
                "grantedScopesJson": "[]",
                "secretRef": None,
                "refreshSecretRef": None,
                "accountLabel": None,
                "mcpServerId": cur.get("mcpServerId"),
                "configJson": cur.get("configJson") or "{}",
                "capabilitiesJson": cur.get("capabilitiesJson") or "[]",
                "limitationsJson": cur.get("limitationsJson") or "[]",
                "lastTestedAt": _utc_now_iso(),
                "lastError": None,
            }
        )

    async def execute_capability(
        self, capability_id: str, arguments: dict[str, Any]
    ) -> dict[str, Any]:
        tool_def = _TOOL_BY_ID.get(capability_id)
        if tool_def is None:
            raise IntegrationError(
                f"Unsupported integration capability '{capability_id}'",
                status="unsupported",
                code="unsupported_capability",
            )
        cur = await self._sup.db_get_integration(tool_def.integration_id)
        if cur is None or not cur.get("enabled") or cur.get("status") != "connected":
            raise IntegrationError(
                f"Integration '{tool_def.integration_id}' is not enabled and connected",
                status="requires_auth",
                code="integration_not_connected",
            )

        token = await self._require_token(tool_def.integration_id)
        cfg = json.loads(cur.get("configJson") or "{}")

        async with self._build_client(20.0) as client:
            if capability_id == "integration.github.get_profile":
                return await self._get_json(
                    client,
                    "https://api.github.com/user",
                    headers={"Authorization": f"Bearer {token}", "User-Agent": "AtelierOS"},
                )
            if capability_id == "integration.github.list_repos":
                per_page = int(arguments.get("perPage") or 10)
                return await self._get_json(
                    client,
                    f"https://api.github.com/user/repos?sort=updated&per_page={per_page}",
                    headers={"Authorization": f"Bearer {token}", "User-Agent": "AtelierOS"},
                )
            if capability_id == "integration.github.create_issue":
                owner = str(arguments["owner"]).strip()
                repo = str(arguments["repo"]).strip()
                return await self._post_json(
                    client,
                    f"https://api.github.com/repos/{owner}/{repo}/issues",
                    headers={"Authorization": f"Bearer {token}", "User-Agent": "AtelierOS"},
                    body={"title": arguments["title"], "body": arguments.get("body", "")},
                )
            if capability_id == "integration.gmail.list_messages":
                qs = urlencode(
                    {k: v for k, v in {"q": arguments.get("q"), "maxResults": arguments.get("maxResults", 10)}.items() if v}
                )
                return await self._get_json(
                    client,
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages?{qs}",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if capability_id == "integration.gmail.send_message":
                raw_mime = (
                    f"To: {arguments['to']}\r\n"
                    f"Subject: {arguments['subject']}\r\n"
                    f"Content-Type: text/plain; charset=utf-8\r\n\r\n"
                    f"{arguments['body']}"
                )
                encoded = base64.urlsafe_b64encode(raw_mime.encode("utf-8")).decode("ascii")
                return await self._post_json(
                    client,
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                    headers={"Authorization": f"Bearer {token}"},
                    body={"raw": encoded},
                )
            if capability_id == "integration.google_calendar.list_events":
                max_res = int(arguments.get("maxResults") or 10)
                return await self._get_json(
                    client,
                    f"https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&maxResults={max_res}",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if capability_id == "integration.google_calendar.create_event":
                return await self._post_json(
                    client,
                    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                    headers={"Authorization": f"Bearer {token}"},
                    body={
                        "summary": arguments["summary"],
                        "description": arguments.get("description", ""),
                        "start": {"dateTime": arguments["startIso"]},
                        "end": {"dateTime": arguments["endIso"]},
                    },
                )
            if capability_id == "integration.linkedin.get_profile":
                return await self._get_json(
                    client,
                    "https://api.linkedin.com/v2/userinfo",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if capability_id == "integration.linkedin.create_post":
                return await self._post_json(
                    client,
                    "https://api.linkedin.com/rest/posts",
                    headers={
                        "Authorization": f"Bearer {token}",
                        "LinkedIn-Version": "202411",
                        "X-Restli-Protocol-Version": "2.0.0",
                    },
                    body={
                        "author": arguments["authorUrn"],
                        "commentary": arguments["commentary"],
                        "visibility": arguments.get("visibility", "PUBLIC"),
                        "distribution": {"feedDistribution": "MAIN_FEED"},
                        "lifecycleState": "PUBLISHED",
                    },
                )
            if capability_id == "integration.zapier.trigger_hook":
                target = str(cfg.get("webhookUrl") or cfg.get("mcpEndpoint") or "").strip()
                if not target:
                    raise IntegrationError("Zapier target URL not configured", status="not_configured")
                return await self._post_json(
                    client,
                    target,
                    headers={"Authorization": f"Bearer {token}"},
                    body=dict(arguments["payload"]),
                )
            if capability_id == "integration.microsoft_365.list_messages":
                top = int(arguments.get("top") or 10)
                return await self._get_json(
                    client,
                    f"https://graph.microsoft.com/v1.0/me/messages?$top={top}",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if capability_id == "integration.microsoft_365.send_mail":
                return await self._post_json(
                    client,
                    "https://graph.microsoft.com/v1.0/me/sendMail",
                    headers={"Authorization": f"Bearer {token}"},
                    body={
                        "message": {
                            "subject": arguments["subject"],
                            "body": {"contentType": "Text", "content": arguments["body"]},
                            "toRecipients": [{"emailAddress": {"address": arguments["to"]}}],
                        }
                    },
                )
            if capability_id == "integration.slack.list_channels":
                limit = int(arguments.get("limit") or 20)
                return await self._get_json(
                    client,
                    f"https://slack.com/api/conversations.list?limit={limit}&types=public_channel",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if capability_id == "integration.slack.post_message":
                return await self._post_json(
                    client,
                    "https://slack.com/api/chat.postMessage",
                    headers={"Authorization": f"Bearer {token}"},
                    body={"channel": arguments["channel"], "text": arguments["text"]},
                )
            if capability_id == "integration.notion.search":
                return await self._post_json(
                    client,
                    "https://api.notion.com/v1/search",
                    headers={"Authorization": f"Bearer {token}", "Notion-Version": "2022-06-28"},
                    body={
                        "query": arguments.get("query", ""),
                        "page_size": int(arguments.get("pageSize") or 10),
                    },
                )
            if capability_id == "integration.notion.append_block":
                block_id = str(arguments["blockId"]).strip()
                return await self._patch_json(
                    client,
                    f"https://api.notion.com/v1/blocks/{block_id}/children",
                    headers={"Authorization": f"Bearer {token}", "Notion-Version": "2022-06-28"},
                    body={
                        "children": [
                            {
                                "object": "block",
                                "type": "paragraph",
                                "paragraph": {
                                    "rich_text": [{"type": "text", "text": {"content": arguments["text"]}}]
                                },
                            }
                        ]
                    },
                )

        raise IntegrationError(f"Unhandled integration capability '{capability_id}'", status="unsupported")

    async def _get_json(
        self, client: httpx.AsyncClient, url: str, *, headers: dict[str, str]
    ) -> dict[str, Any]:
        self._validate_url(url)
        resp = await client.get(url, headers={**headers, "Accept": "application/json"})
        return self._decode_provider_response(resp)

    async def _post_json(
        self, client: httpx.AsyncClient, url: str, *, headers: dict[str, str], body: dict[str, Any]
    ) -> dict[str, Any]:
        self._validate_url(url)
        resp = await client.post(url, headers={**headers, "Accept": "application/json"}, json=body)
        return self._decode_provider_response(resp)

    async def _patch_json(
        self, client: httpx.AsyncClient, url: str, *, headers: dict[str, str], body: dict[str, Any]
    ) -> dict[str, Any]:
        self._validate_url(url)
        resp = await client.patch(url, headers={**headers, "Accept": "application/json"}, json=body)
        return self._decode_provider_response(resp)

    @staticmethod
    def _decode_provider_response(resp: httpx.Response) -> dict[str, Any]:
        if resp.status_code >= 400:
            raise IntegrationError(
                f"External provider returned HTTP {resp.status_code}",
                status="requires_auth" if resp.status_code in (401, 403) else "error",
            )
        if not resp.content:
            return {"ok": True, "statusCode": resp.status_code}
        data = resp.json()
        if isinstance(data, list):
            return {"items": data[:25], "count": len(data)}
        if isinstance(data, dict):
            return data
        return {"value": data}


class IntegrationCapabilityProvider:
    """Exposes built-in integration connectors as governed CapabilityManifests."""

    provider_id = "integrations_core"

    def __init__(self, service: IntegrationsService) -> None:
        self._service = service

    async def discover_capabilities(self) -> list[CapabilityManifest]:
        try:
            catalog = await self._service.list_catalog()
        except Exception:
            catalog = []
        by_id = {str(item["id"]): item for item in catalog}
        manifests: list[CapabilityManifest] = []
        for t in INTEGRATION_TOOL_DEFS:
            rec = by_id.get(t.integration_id) or {}
            enabled = bool(rec.get("enabled"))
            status = str(rec.get("status") or "not_configured")
            ready = enabled and status == "connected"
            manifests.append(
                CapabilityManifest(
                    capability_id=t.capability_id,
                    provider_id=self.provider_id,
                    kind="extension",
                    name=t.name,
                    display_name=t.display_name,
                    description=t.description,
                    version="1.0.0",
                    input_schema=t.input_schema,
                    source_ref=f"integration:{t.integration_id}",
                    risk_class=t.risk_class,
                    approval_policy=t.approval_policy,
                    trust_state="trusted",
                    availability="ready" if ready else "unavailable",
                    required_scopes=t.required_scopes,
                    enabled=enabled,
                )
            )
        return manifests

    async def probe_availability(self) -> dict[str, Any]:
        catalog = await self._service.list_catalog()
        connected = [str(item["id"]) for item in catalog if item.get("enabled") and item.get("status") == "connected"]
        return {"providerId": self.provider_id, "available": True, "connectedIntegrations": connected}

    async def invoke(
        self, capability_id: str, arguments: dict[str, Any], *, context: Any
    ) -> Any:
        _ = context
        return await self._service.execute_capability(capability_id, arguments)

    async def cancel(self, invocation_id: str) -> None:
        _ = invocation_id
        return None

    async def shutdown(self) -> None:
        for srv in self._service._loopback_callbacks.values():
            srv.close()
        self._service._loopback_callbacks.clear()
