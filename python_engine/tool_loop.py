"""Shared bounded gateway tool-calling loop routed through ToolInvocationPipeline.

Ensures BOTH CEO turns and subagent worker runs execute permitted built-in,
MCP, Knowledge, and Integration tools exclusively through RunCapabilitySnapshot
and ToolInvocationPipeline with schema validation, single-use approvals, and
secret redaction.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import hashlib
import json
import re
from typing import Any, Callable
import uuid

from capability_registry import RunCapabilitySnapshot
from gateway_types import GatewayCompletionRequest
from invocation_pipeline import ToolInvocationPipeline, ToolPipelineError

_SAFE_TOOL_NAME_RE = re.compile(r"[^A-Za-z0-9_-]+")


def _build_tool_spec_mapping(
    snapshot: RunCapabilitySnapshot,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """Convert snapshot manifests into provider-safe OpenAI function tool specs + reverse lookup."""
    specs: list[dict[str, Any]] = []
    api_to_cap: dict[str, str] = {}
    used_names: set[str] = set()

    for cap_id in sorted(snapshot.manifests.keys()):
        manifest = snapshot.manifests[cap_id]
        raw_spec = manifest.to_model_tool_spec()
        fn_block = dict(raw_spec.get("function") or {})
        base = _SAFE_TOOL_NAME_RE.sub("_", cap_id).strip("_")[:48] or "tool"
        api_name = base
        if api_name in used_names:
            suffix = hashlib.sha256(cap_id.encode("utf-8")).hexdigest()[:8]
            api_name = f"{base[:40]}_{suffix}"
        used_names.add(api_name)
        api_to_cap[api_name] = cap_id
        api_to_cap[cap_id] = cap_id
        fn_block["name"] = api_name
        specs.append({"type": "function", "function": fn_block})

    return specs, api_to_cap


def _extract_response_fields(
    res: Any, default_provider_id: str, default_model: str | None
) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    if isinstance(res, dict):
        content = str(res.get("content") or "")
        tool_calls = list(res.get("tool_calls") or [])
        raw_u = res.get("usage") or {}
        model_res = res.get("model_resolved") or default_model
        cost_usd = res.get("cost_usd")
        cost_source = str(res.get("cost_source") or "unknown")
    else:
        content = str(getattr(res, "content", "") or "")
        tool_calls = list(getattr(res, "tool_calls", []) or [])
        u = getattr(res, "usage", None)
        raw_u = {
            "prompt_tokens": getattr(u, "prompt_tokens", None) if u else None,
            "completion_tokens": getattr(u, "completion_tokens", None) if u else None,
            "total_tokens": getattr(u, "total_tokens", None) if u else None,
        }
        model_res = getattr(res, "model_resolved", default_model)
        cost_usd = getattr(res, "cost_usd", None)
        cost_source = str(getattr(res, "cost_source", "unknown") or "unknown")

    usage = {
        "sourceKind": "gateway_api",
        "providerId": default_provider_id or "gateway",
        "model": model_res,
        "inputTokens": raw_u.get("prompt_tokens"),
        "outputTokens": raw_u.get("completion_tokens"),
        "totalTokens": raw_u.get("total_tokens"),
        "costUsd": cost_usd,
        "billingSource": cost_source
        if cost_source in ("provider_reported", "pricing_table_estimate", "unknown")
        else "unknown",
        "estimated": cost_source == "pricing_table_estimate",
    }
    return content, tool_calls, usage


def _accumulate_usage(acc: dict[str, Any], step: dict[str, Any]) -> dict[str, Any]:
    if not acc:
        return dict(step)
    out = dict(acc)
    for k in ("inputTokens", "outputTokens", "totalTokens"):
        a = out.get(k)
        b = step.get(k)
        if a is not None or b is not None:
            out[k] = int(a or 0) + int(b or 0)
    if out.get("costUsd") is not None or step.get("costUsd") is not None:
        out["costUsd"] = round(float(out.get("costUsd") or 0.0) + float(step.get("costUsd") or 0.0), 8)
    out["model"] = step.get("model") or out.get("model")
    return out


@dataclass
class ToolLoopOutcome:
    content: str
    usage: dict[str, Any]
    tool_trace: list[dict[str, Any]] = field(default_factory=list)
    iterations: int = 1


async def run_bounded_tool_loop(
    *,
    complete_fn: Callable[[GatewayCompletionRequest], Any],
    base_request: GatewayCompletionRequest,
    snapshot: RunCapabilitySnapshot | None = None,
    pipeline: ToolInvocationPipeline | None = None,
    session_id: str | None = None,
    approval_id: str | None = None,
    max_iterations: int = 6,
    max_tool_calls: int = 12,
) -> ToolLoopOutcome:
    messages = [dict(m) for m in base_request.messages]
    tool_specs: list[dict[str, Any]] | None = None
    api_to_cap: dict[str, str] = {}
    if snapshot is not None and pipeline is not None:
        built_specs, api_to_cap = _build_tool_spec_mapping(snapshot)
        if built_specs:
            tool_specs = built_specs

    combined_usage: dict[str, Any] = {}
    tool_trace: list[dict[str, Any]] = []
    final_content = ""
    iters_run = 0
    total_tool_calls = 0

    cap_iters = max(1, min(16, int(max_iterations)))
    cap_calls = max(1, min(32, int(max_tool_calls)))

    for idx in range(cap_iters):
        iters_run = idx + 1
        req = GatewayCompletionRequest(
            provider_id=base_request.provider_id,
            model=base_request.model,
            messages=messages,
            temperature=base_request.temperature,
            max_tokens=base_request.max_tokens,
            stream=False,
            requires_tools=base_request.requires_tools,
            requires_vision=base_request.requires_vision,
            requires_structured_output=base_request.requires_structured_output,
            response_format=base_request.response_format,
            tools=tool_specs,
            correlation_id=base_request.correlation_id,
            timeout_s=base_request.timeout_s,
        )
        res = complete_fn(req)
        if asyncio.iscoroutine(res):
            res = await res

        content, tool_calls, step_usage = _extract_response_fields(
            res, base_request.provider_id, base_request.model
        )
        combined_usage = _accumulate_usage(combined_usage, step_usage)
        final_content = content

        if (
            not tool_calls
            or pipeline is None
            or snapshot is None
            or total_tool_calls >= cap_calls
        ):
            break

        messages.append(
            {
                "role": "assistant",
                "content": content or "",
                "tool_calls": tool_calls,
            }
        )

        for tc in tool_calls:
            if total_tool_calls >= cap_calls:
                break
            total_tool_calls += 1
            call_id = str(tc.get("id") or f"call_{uuid.uuid4().hex[:8]}")
            fn = tc.get("function") or {}
            fn_name = str(fn.get("name") or tc.get("name") or "").strip()
            raw_args = fn.get("arguments") if isinstance(fn, dict) else tc.get("arguments")
            if isinstance(raw_args, dict):
                args_dict = raw_args
            elif isinstance(raw_args, str) and raw_args.strip():
                try:
                    parsed_args = json.loads(raw_args)
                    args_dict = parsed_args if isinstance(parsed_args, dict) else {"value": parsed_args}
                except Exception as exc:
                    err_payload = {
                        "ok": False,
                        "error": "invalid_tool_arguments",
                        "message": f"Malformed JSON tool arguments: {exc}",
                    }
                    tool_trace.append({"capabilityId": fn_name, "ok": False, "error": "invalid_tool_arguments"})
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call_id,
                            "name": fn_name,
                            "content": json.dumps(err_payload),
                        }
                    )
                    continue
            else:
                args_dict = {}

            cap_id = api_to_cap.get(fn_name, fn_name)
            try:
                inv_res = await pipeline.invoke(
                    snapshot=snapshot,
                    capability_id=cap_id,
                    arguments=args_dict,
                    session_id=session_id or snapshot.run_id,
                    approval_id=approval_id,
                )
                tool_trace.append(
                    {
                        "capabilityId": cap_id,
                        "invocationId": inv_res.invocation_id,
                        "actionDigest": inv_res.action_digest,
                        "ok": True,
                        "redacted": inv_res.redacted,
                    }
                )
                tool_msg = json.dumps(
                    {"ok": True, "capabilityId": cap_id, "output": inv_res.output},
                    ensure_ascii=False,
                    default=str,
                )
            except ToolPipelineError as exc:
                tool_trace.append(
                    {
                        "capabilityId": cap_id,
                        "ok": False,
                        "error": exc.code,
                        "message": exc.message,
                        "details": exc.details,
                    }
                )
                tool_msg = json.dumps(
                    {
                        "ok": False,
                        "capabilityId": cap_id,
                        "error": exc.code,
                        "message": exc.message,
                        "details": exc.details,
                    },
                    ensure_ascii=False,
                )
            except Exception as exc:
                tool_trace.append(
                    {
                        "capabilityId": cap_id,
                        "ok": False,
                        "error": "invocation_failed",
                        "message": str(exc)[:300],
                    }
                )
                tool_msg = json.dumps(
                    {
                        "ok": False,
                        "capabilityId": cap_id,
                        "error": "invocation_failed",
                        "message": str(exc)[:300],
                    },
                    ensure_ascii=False,
                )

            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "name": fn_name,
                    "content": tool_msg,
                }
            )

    return ToolLoopOutcome(
        content=final_content,
        usage=combined_usage,
        tool_trace=tool_trace,
        iterations=iters_run,
    )
