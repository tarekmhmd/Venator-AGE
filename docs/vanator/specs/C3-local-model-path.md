# C3 — Local model path via Ollama through OpenCode (research)

**Status:** RESEARCH ONLY · read-only task; no source edited, nothing installed, nothing committed, no model pulled.
**Depends on:** C1 (baseline), C2 (Chat layout) for the consumer surface; V2 (voice) for ASR/LLM VRAM contention.
**Feeds:** Slice C3 acceptance (`PROJECT_ARCHITECTURE.md:443`); V2 model choice (owner-led).

Every claim is tagged **VERIFIED** (file + line read on this checkout, fork base `d6af543d`) or **PROPOSED** / **ESTIMATE**.
Nothing here was executed; the benchmark and config steps are outlines for the owner-run Slice C3.

## 1. Purpose

Run a local model (via Ollama) inside the app through an OpenCode provider instance, for Chat mode and light tasks, then measure (tokens/s, VRAM, context, first-token latency).

## 2. Verified code survey — agent path (OpenCode instance → local provider)

| Fact | Evidence |
|---|---|
| OpenCode provider instance settings schema: `enabled` (default **off**), `binaryPath`, `serverUrl` (blank ⇒ T3 spawns local server), `serverPassword`, `customModels` (all but `enabled` hidden in the settings form) | `packages/provider-opencode/src/settings.ts:13-61`; `packages/contracts/src/settings.ts:1964-1972` (`DEFAULT_DISABLED_PROVIDER_DRIVERS` includes `opencode`; only `codex`/`claudeAgent` default-enabled) |
| OpenCode driver kind + schema + default `{}` config; instance config merged into `effectiveConfig` | `packages/provider-opencode/src/server/driver.ts:259-270,302-308` |
| Managed local server spawn: `opencode serve --hostname=… --port=…`; env = instance env + `OPENCODE_SERVER_PASSWORD` + `OPENCODE_CONFIG_CONTENT` (fallback `{}`); `extendEnv` false when env is supplied | `packages/provider-opencode/src/server/OpenCodeRuntime.ts:61-70,633,659-667` |
| Model selection format: `providerID/modelID` (e.g. `opencode/big-pickle`); anything else is rejected with "must use provider/model format" | `OpenCodeRuntime.ts:385-404`; `adapter.ts:3893-3898,4183-4186` |
| Prompt payload sends `model` + `agent` + `variant`; context window read from catalog `model.limit` | `adapter.ts:3622-3688`; `OpenCodeRuntime.ts:304-307`; v2 `adapter.ts:802-818` |
| Defaults: OpenCode instance model `openai/gpt-5`; OpenCode text-gen model `opencode/big-pickle` | `packages/contracts/src/model.ts:167,178` |
| Custom models merge into the picker (`isCustom`, default capabilities; strings or `{slug,name,capabilities}`) | `packages/provider-core/src/server/snapshotProbe.ts:205-239`; `packages/contracts/src/model.ts:119-127` |
| OpenCode capabilities: reasoning variant + agent (`build` default, `plan`) descriptors | `packages/provider-opencode/src/server/status.ts:246-271,903-916,918-941` |

## 3. Verified code survey — text generation path (local model → titles/commits)

- Text generator kinds: `openaiCompatible` | `anthropic` (`packages/contracts/src/settings.ts:1010-1039`); config `{kind,label?,baseUrl,apiKey,enabled}`; stored under `settings.textGenerators[instanceId]` (`settings.ts:1687`); wins over provider instance via `textGeneratorForSelection` (`settings.ts:2011-2017`).
- Web presets: OpenAI / OpenRouter / Anthropic / **Custom (OpenAI-compatible)** (`apps/web/src/textGenerators.ts:40-60`); a base URL on port 11434 or host containing `ollama` is branded as the `ollama` driver (`textGenerators.ts:82-95`).
- Server driver: `openaiCompatible` ⇒ `POST {baseUrl}/chat/completions`, `GET {baseUrl}/models`, bearer key, timeouts, test prompt `"Reply with OK."` (`apps/server/src/textGeneration/textGeneratorDrivers.ts:150-183,41-44`).
- OpenCode text generation runs a throwaway session (`provider/model` required) (`apps/server/src/textGeneration/OpenCode2TextGeneration.ts`, `apps/server/src/textGeneration/TextGenerators.ts:125-185`).

Docs confirming intended wiring: `docs/user/text-generation.md:13` (Ollama base URL `http://localhost:11434/v1`), `docs/user/providers-opencode.md:14-15` (managed vs external server).

## 4. Exact config steps (verified keys; steps are the owner's to run)

1. **Ollama** (NOT done here): install + `ollama serve`; pull the candidate GGUF model. Task forbids performing this research-side.
2. **OpenCode instance** (T3): Settings → Providers → OpenCode → enable; leave **Server URL** blank (T3 spawns the managed local server). `binaryPath` e.g. `opencode`.
3. **Local provider endpoint**: for the **managed** server, inject OpenCode config via `OPENCODE_CONFIG_CONTENT` on the spawned process env (`OpenCodeRuntime.ts:61-70,659-667` — the injection point is verified; the OpenCode-side JSON shape for a local/custom provider is **PROPOSED**, not verifiable in T3 source). For an **external** server, set **Server URL** + password (`docs/user/providers-opencode.md:14-15`); managed-policy pins may lock `serverUrl` (`apps/server/src/policy/managedProviders.ts:60-66`).
4. **Local model in the picker**: add a `customModels` entry (CustomModelSetting) to the OpenCode instance — slug in `provider/model` format (e.g. provider `ollama`-style id + model id). Custom slugs are trimmed only (`packages/shared/src/model.ts:424-430`).
5. **Text generator**: Settings → Providers → Text generators → Add generator → **Custom (OpenAI-compatible)** → baseUrl `http://localhost:11434/v1`, kind `openaiCompatible`, **Test** a model.

## 5. Model candidates for 4 GB VRAM (2–3), sizes cited (HF pages read this session) / ESTIMATE

Usable VRAM on the GTX 1650 ≈ **3.3 GB** (**ESTIMATE**, `PROJECT_ARCHITECTURE.md:27`; research `docs/research/local-inference-voice-glm.md:17`).

| Model | Params | Quant | File size | Context | Fit on 4 GB |
|---|---|---|---|---|---|
| Qwen2.5-1.5B-Instruct | 1.5B | Q4_K_M | **1.0–1.12 GB** (VERIFIED: `Qwen/Qwen2.5-1.5B-Instruct-GGUF` Q4_K_M 0.99 GB; org repo 1.12 GB) | 32k native / 8k gen | **Fits comfortably** |
| Qwen3.5-4B | 4B | Q4_K_M | **2.74–3.01 GB** (VERIFIED: unsloth `Qwen3.5-4B-GGUF` 2.74 GB; ggml-org 3.03 GB; bartowski 3.01 GB) | 262k native (`Qwen/Qwen3.5-4B`) | **Fits only at ≤ ~8k ctx** (KV cache eats the rest; ~3.3 GB usable) |
| Gemma 4 E2B-it (QAT Q4_0) | 2.3B eff. (5.1B w/ PLE) | QAT Q4_0 | **3.35 GB** (VERIFIED: `google/gemma-4-E2B-it-qat-q4_0-gguf`) | 128k | **Fits tight** (QAT preferred for llama.cpp/LM Studio/Ollama) |

Recommendation: start with **Qwen2.5-1.5B Q4_K_M** (fast, comfortable); upgrade candidate **Qwen3.5-4B Q4_K_M** @ ≤8k context or **Gemma 4 E2B QAT Q4_0`.

## 6. Benchmark procedure (outline) + pass/fail

- **Procedure:** Ollama serving the candidate; T3 Chat thread on the local model; text generator tested. Capture per run: first-token latency, tokens/s (steady state), context window used, VRAM peak via `nvidia-smi`.
- **PowerShell outline:** start timer; send prompt (OpenAI-compatible client at `http://localhost:11434/v1/chat/completions`); read first byte → first-token ms; accumulate completion → tokens/s; `nvidia-smi --query-gpu=... --format=csv,noheader` before/after / during; context = `usage`/model limit.
- **Pass/fail (PROPOSED for Slice C3):** Chat thread answers on local model; first token < 8 s; tokens/s > 2 (chat-light bar); VRAM peak < ~3500 MiB; context ≥ 4096 (prefer 8k).

## 7. Risks / open items

- Ollama default context 4096 (**VERIFIED** Ollama docs FAQ); ≥8k needs explicit `num_ctx` / KV setting.
- Agent CLIs send large system prompts/tool schemas; 4k–8k context may not suit agent loops — R1 positions local = Chat/light tasks (architecture §15).
- ASR + LLM VRAM contention on 4 GB (**ESTIMATE** budget); `keep_alive` / `OLLAMA_MAX_LOADED_MODELS=1` (**PROPOSED**).
- VENATOR `Qwen3.5-2B-Q4_K_M.gguf` (219 MB) likely truncated — **REQUIRES TESTING** before use (architecture §15).

## 8. Sources

`PROJECT_ARCHITECTURE.md` (§15, §16, §27, §30 C3 row), `docs/research/local-inference-voice-glm.md`, `docs/research/t3code-audit-gemini.md`, HF model pages (Qwen2.5-1.5B-Instruct-GGUF, Qwen3.5-4B-GGUF, gemma-4-E2B-it-qat-q4_0-gguf), T3 fork source at `d6af543d`.
