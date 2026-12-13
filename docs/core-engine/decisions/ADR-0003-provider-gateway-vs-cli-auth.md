# ADR-0003: Provider API Gateway vs. Coding CLI Authentication

- **Status:** Accepted (Phase 0 Architecture Lock)
- **Date:** 2026-12-13
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md), [ADR-0002](ADR-0002-persistence-and-migrations.md)

---

## Context

Currently:
1. `python_engine/router.py` routes LangGraph DAG steps through `litellm.acompletion()` using a hardcoded 6-model dictionary (`MODEL_REGISTRY` across `FAST`, `SMART`, `HEAVY` for `anthropic` and `openai`) and checks only `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` env vars.
2. `client/atelier-planner/src/data/models.ts` defines a separate hardcoded `MODEL_REGISTRY` (`glm-3`, `qwen-2.5`, `llama-3.3`, `claude-opus`, `gpt-4o`, `anthropic-sonnet`, `ollama-code`), while `AgentModal.tsx:52` defaults to `'glm-4'` and has an `<input type="password">` (`apiKey`) whose value is discarded on Save.
3. Locally installed coding CLIs use their **own** credential stores and subscriptions:
   - `opencode 1.19.6` holds `10` credentials in `~\.local\share\opencode\auth.json` plus `OPENROUTER_API_KEY`.
   - `agy 1.5.30` holds its own interactive Google login (`agy login` / `agy models` -> `gemini-4-hydrogen-{low,medium,high,xhigh}`).
   - `claude 2.1.220` holds its own Claude Code login.

Conflating AtelierOS's LiteLLM API gateway with a coding CLI's internal auth/subscription produces false cost figures, broken routing claims, and credential leakage risks.

---

## Decision

1. **Strict Separation of API Gateway vs. CLI Runtime Auth**
   - **API Gateway (`python_engine` + LiteLLM):** Routes **only** LLM API calls initiated by AtelierOS itself (orchestrator planning, decomposition, summarization, context compaction, verification/review prompts, or API-backed non-CLI agents).
   - **CLI Runtime (`opencode`, `gemini`, `agy`):** By default uses the CLI's own native auth/subscription/provider configuration (`cli-native` auth mode). AtelierOS must **never** scrape, copy, or inspect CLI credential files (`~/.local/share/opencode/auth.json`, `~/.gemini/`, etc.).
   - **Explicit Opt-In Bridge:** Only when a user explicitly configures a supported CLI profile to target an AtelierOS-configured provider/gateway endpoint (and the adapter verifies the flags/env override) may the UI display `Route: Via AtelierOS Gateway`; otherwise the UI must show two distinct fields:
     - `API Gateway`: configured provider/model/health for AtelierOS orchestration calls.
     - `CLI Runtime`: adapter binary/version + CLI-reported model/account/status (or `"CLI-managed auth"`).

2. **Reuse LiteLLM Inside `python_engine` (No Second Proxy)**
   - Evolve `python_engine/router.py` into a capability-aware `ProviderGatewayService` supporting:
     - Cloud APIs: OpenAI, Anthropic, Google Gemini API, DeepSeek, Groq, OpenRouter.
     - Local servers: Ollama, LM Studio, vLLM, generic OpenAI-compatible base URLs (with SSRF/private-network warnings & explicit localhost allowlist).
   - Maintain **one single retry owner** (disable LiteLLM implicit retries where our gateway controls backoff, or configure one unified policy): retry transient network / `429` / `503` honoring `Retry-After`; **fail fast** on `401`/`403`/invalid-request/policy errors; fallback only along user-authorized compatible model chains; record every route, fallback, latency, TTFT, and token/cost figure (marking `cost_source: "provider_reported" | "pricing_table_estimate" | "unknown"`).

3. **OS-Backed Credential Vault (Zero Plaintext Secrets)**
   - Store API keys strictly in the **OS native credential store** (Windows Credential Manager via Rust `keyring` or Win32 `CredWriteW`/`CredReadW` + DPAPI protection, exposed through a write-only/masked Rust vault service).
   - SQLite (`provider_configs`) stores only `secret_ref` (vault key identifier), endpoint URL (validated), model inventory cache, capability flags (`tools`, `vision`, `structured_output`, `streaming`), and policies.
   - Frontend TypeScript state, logs, crash dumps, and `ExecutionEvent` payloads receive **only** `{ hasSecret: boolean, maskedHint?: "...abcd" }` — never plaintext secret material.

---

## Consequences

- **Positive:** Eliminates `AgentModal.tsx`'s dead password field; unifies `models.ts` with real discovered/validated gateway models; ensures accurate spend attribution (never fabricating CLI subscription costs as API dollar amounts).
- **Negative / Trade-off:** Users who want unified billing across CLIs must still understand that CLI subscriptions (`agy`, `claude`, `opencode`) bill outside AtelierOS unless explicitly pointed at an API key/endpoint.
- **Reversibility:** Provider descriptors and secret vault backends sit behind a Python/Rust `SecretStore` + `ProviderAdapter` interface, making future providers or key rotation straightforward.
