# V1 — Conversation mode spec (design)

**Status:** PROPOSED · read-only research; no source edited.
**Owner:** design sub-agent → implementer: Gemini 4 Neon (review: Claude).
**Depends on:** C2 (mode switch + Chat layout) per the V1 roadmap row (`PROJECT_ARCHITECTURE.md:450`).
**Scope (owner-locked):** PTT release → auto-send of the transcript; auto read-aloud of the final assistant reply; PTT during playback = barge-in (stops TTS); PTT while the agent runs = the existing steer/queue behaviour; a compact status chip (listening / transcribing / thinking / speaking).
**Labeling:** every claim is tagged **VERIFIED** (path + lines actually read) or **PROPOSED**. No API below is invented: each existing API was read in the tree; each new API is marked PROPOSED and lives only in `apps/web/src/vanator/`.
**Fork rule:** new code in new files under `apps/web/src/vanator/voice/`; upstream files touched only at the registration points listed in §4 (fork strategy `PROJECT_ARCHITECTURE.md:100-102`).

## 1. What already exists (VERIFIED)

| Capability | Evidence (path + lines read) |
|---|---|
| PTT: mic button + `mod+shift+d`, Auto/Hold/Toggle modes; "Send while recording" submits automatically | `docs/user/voice-input.md:22-24`; release→stop in hold/auto: `apps/web/src/speech/useDictationShortcut.ts:12-14,116-129`; chord resolves `composer.dictation`: `:156-167`; second press while recording stops: `:176-179`; press during transcribing is ignored: `:168-172` |
| Dictation state machine (`idle / preparing / recording / transcribing / post-processing / error`) and `voiceInputBlocksSubmission` | `packages/client-runtime/src/voice-input/controller.ts:30-36,64-71`; phase writes at `:354,453,582,649,719-721` |
| Shared session: draft commit, queue-a-submission-until-transcript-lands, cancel clears it | `apps/web/src/speech/voiceInputSession.ts:245-251` (commit updates pending text), `:263-267` (idle → run pending submit), `:319-334` (`queueSubmission`), `:340-343` (`cancel` clears it) |
| Composer speech hook: `start/stop/cancel/submitAfterDictation/state/blocksSubmission` | `apps/web/src/speech/useEnvironmentSpeechInput.ts:522-571`; `submitAfterDictation` queues while blocking, else submits now: `:296-303`; composer's `state` is own-owner-only: `:210-214` |
| Composer send path: `submitComposer` — while dictation blocks, it queues the send and dispatches once the transcript lands; otherwise it dispatches immediately | `apps/web/src/components/chat/ChatComposer.tsx:2442-2604` (voice-gated branch `:2459-2524`, dispatch resolve `:2463-2470`, final dispatch `:2577-2603`); published ref `:2605-2610` |
| PTT while the agent runs maps to steer/queue: `resolveComposerDispatchMode({running, alternateModifier:false, activeTurnDefault: followUpBehavior, canSteer})` returns `steer`/`queue` (or `queue` when `canSteer===false`); `planComposerTurn` queues behind a running run; the optimistic message gets `inputIntent` | `packages/client-runtime/src/state/composerDispatch.ts:6-21`; `ChatComposer.tsx:2463-2470`; `followUpBehavior` = `settings.followUpBehavior` (pending approvals force steer): `ChatComposer.tsx:1373-1377`; type `"queue" \| "steer"`: `components/chat/ComposerFooterControls.tsx:209`, `ComposerPrimaryActions.tsx:51`; `planComposerTurn` `shouldQueueBehindActiveRun`: `components/ChatView.logic.ts:1480-1541` (queue-behind-running `:1536-1539`); steer intent: `components/chat/useComposerSend.ts:1496-1500` |
| PTT works while the agent runs: `dictationDisabled` does not include the running phase | `ChatComposer.tsx:2102-2108` |
| Read-aloud singleton with `start(id, markdown, settings[, from])`, `stop()`, `getSnapshot()`, `subscribe()`; states `idle/loading/playing/paused/error` | web wrapper `apps/web/src/speech/readAloud.ts:77-150` (system voice stop cancels `:52-56`); controller `packages/client-runtime/src/readAloud.ts:345-361,581-589`; `start`/`stop` used at `components/chat/MessagesTimeline.tsx:795-799` and `components/chat/ReadAloudBar.tsx:109` |
| Finished-reply text rule (assistant, not streaming, non-empty) and the id format `${routeThreadKey}:${messageId}` used by start/revealer | `MessagesTimeline.tsx:774-784,761,793`; `readAloud` settings read from client settings: `:755`; provider `off` → do not read: `:786-787` |
| Read-aloud settings shape and default `provider:"off"` | `packages/contracts/src/readAloud.ts:24-63` |
| Thread phase (`connecting/running/ready`), latest run, settled run, timeline entries with `kind:"message"` carrying `ChatMessage` (`role`, `text`, `streaming`) | `session-logic.ts:1213-1223` (`derivePhase`), `:202-216` (`isLatestRunSettled`), `:107-114` (TimelineEntry message); use in ChatView: `components/ChatView.tsx:1610` (phase), `:1013` (latestRun), `:1328` (settled), `:1869` (timelineEntries, server + draft) |
| Run statuses: `status === "completed"` distinguishes a finished run from interrupted/stopped | `components/backgroundThreadAnnouncement.ts:48-66` |
| Chip/pill building blocks: `VoiceInputPill`, `VoiceWaveform`, `ComposerSpeechButton`, `ComposerSpeechRecordingPill` | `components/chat/VoiceInputPill.tsx:9-76`; `components/chat/ComposerSpeechButton.tsx:122,154`; rendered in the composer footer: `ChatComposer.tsx:4604-4689` |
| Server speech services (local ASR via transcribe-cpp, local TTS via audio.cpp) behind the existing RPCs the web already calls | `apps/server/src/speech/` file inventory (glob: `SpeechService.ts`, `LocalSpeechSynthesis.ts`, `catalog.json`, …); web reaches them through `runEnvironmentSpeech(...)` (`useEnvironmentSpeechInput.ts:62-73`) and `@t3tools/client-runtime/voice-input` (`voiceInputSession.ts:1-9`) |
| Voice pipeline target behaviour (auto-send, read-aloud, barge-in, chip) | `PROJECT_ARCHITECTURE.md:227-256` (pipeline `:230-241`, V1 row `:250-251`), controls placement `:389` |

**Gap:** nothing today auto-sends on PTT release, auto-reads a finished reply, stops TTS on PTT, or shows a conversation status chip — VERIFIED by absence of any of those in the files above; `docs/vanator/UPSTREAM_TOUCHPOINTS.md:8-10` still lists no rows.

## 2. Design overview (PROPOSED)

One loop, no new speech services: a vanator-owned controller observes four existing signals — the composer's `speechInput.state.phase`, `submitComposer`, `derivePhase`/run status from ChatView, and `readAloudController` — and drives the existing mechanisms:

```
PTT press ──► [barge-in: readAloudController.stop() if reading] ──► speechInput.start()
PTT release ──► speechInput.stop() ──► transcript lands ──► submitComposer()   (existing queue-until-transcript path)
agent runs ──► chip: thinking ──► run settles "completed" + finished reply ──► readAloudController.start()
PTT press during playback ──► stops TTS (barge-in), then records (above)
```

`submitComposer()` with no arguments is deliberately reused: its own voice branch already resolves steer/queue for a running turn and already queues the send until the transcript commits (§1). The loop never calls `resolveComposerDispatchMode` or the RPC layer itself.

## 3. New files (PROPOSED)

| File | Responsibility |
|---|---|
| `apps/web/src/vanator/voice/ConversationController.ts` | Module store `conversationStore` (`subscribe/getSnapshot`, `useConversationStore`): `{ mode, arm, pendingArm, voicePhase, agentPhase, tts }`, plus the pure display derivation `conversationChipState(snapshot): "off" \| "idle" \| "listening" \| "transcribing" \| "thinking" \| "speaking"` and the arm lifecycle helpers. `mode` persists to `localStorage` key `vanator.conversationMode` (no `settings.json`/contracts change — `PROJECT_ARCHITECTURE.md:395` says a settings key is added only where environment ownership requires it). |
| `apps/web/src/vanator/voice/useConversationLoop.ts` | Hook mounted in ChatComposer (touchpoint T1). Watches `speechInput.state.phase`; on each capture's transition out of `recording` (into `transcribing`/`post-processing`/`idle` — never `error`) calls the injected `submit()` **once per capture**; sets `pendingArm`; on entry to `preparing`/`recording` performs barge-in (`readAloudController.stop()` when `getSnapshot().status` ∈ `loading/playing/paused`); promotes `pendingArm → arm` when `agentPhase` becomes `connecting`/`running`; resets capture flags on `idle`/`error`. |
| `apps/web/src/vanator/voice/useConversationReplyReader.ts` | Hook mounted in ChatView (touchpoint T2). On `latestRunSettled && latestRun.status === "completed"` while `arm` is set: find the last `kind:"message"` entry with `role === "assistant"`, `!streaming`, non-empty `text` (same rule as `MessagesTimeline.tsx:774-784`); if `readAloud.provider !== "off"`, call `readAloudController.start(\`${routeThreadKey}:${messageId}\`, text, settings)` (id format `MessagesTimeline.tsx:761,793`, so the existing revealer/highlight/ReadAloudBar work unchanged) and clear the arm; on any other settled status clear the arm; surfaces start errors like `MessagesTimeline.tsx:795-799`. Skips while `tts` already active or a capture is in flight. |
| `apps/web/src/vanator/voice/ConversationStatusChip.tsx` | Compact footer control: a conversation-mode toggle button (always visible when voice input is available) + the status chip (visible when state ≠ `idle`), reusing `VoiceInputPill`/`VoiceWaveform` for look (`VoiceInputPill.tsx:50-76`). Labels are new user-facing strings → run `vp run i18n:generate` / `vp run i18n:check` (AGENTS.md "Languages"); generated translation entries land in `apps/web/src/i18n/translations` and are registered as touchpoint rows (§4). |
| `apps/web/src/vanator/voice/ConversationController.test.ts` | Unit tests of `conversationChipState` + arm lifecycle (table-driven, no browser). |
| `apps/web/src/vanator/voice/useConversationLoop.browser.test.tsx` | Browser tests with mocked speech (§8). |

No server, contracts, or `packages/*` changes (PROPOSED). The loop reuses the existing RPC surface only.

## 4. Upstream touchpoints (PROPOSED — add these rows to `docs/vanator/UPSTREAM_TOUCHPOINTS.md`)

| Upstream file | Region | Minimal change |
|---|---|---|
| `apps/web/src/components/chat/ChatComposer.tsx` | after `submitComposerStable` / `useDictationSubmissionShortcut` (`:2605-2611`) | one hook call: `const conversation = useConversationLoop({ speechInput, phase, submit: submitComposer, mode })` (all locals already in scope: `speechInput` `:2109-2160`, `phase` used `:2433`, `submitComposer` `:2449`) |
| `apps/web/src/components/chat/ChatComposer.tsx` | footer row, beside `composerControls` (`:4626-4636`) or after `ComposerSpeechButton` (`:4683-4688`) | one JSX element: `<ConversationStatusChip />` (reads `conversationStore`; no new props from upstream beyond what the loop hook already stores) |
| `apps/web/src/components/ChatView.tsx` | after `timelineEntries` (`:1869`) — `phase` `:1610`, `activeLatestRun` `:1013`, `latestRunSettled` `:1328`, `routeThreadKey` already in scope | one hook call: `useConversationReplyReader({ phase, latestRun, latestRunSettled, timelineEntries, routeThreadKey })` |
| `docs/vanator/UPSTREAM_TOUCHPOINTS.md` | table `:8-10` | add the three rows above + i18n generated files row |

Total upstream diff: ~4 lines of code + 1 JSX element + doc rows. Nothing else in upstream is edited.

## 5. State machine (PROPOSED)

**Display states** are derived, not stored: `chip = f(mode, voicePhase, agentPhase, arm, tts)`.

| Chip | Condition (all AND) |
|---|---|
| `off` | `mode === false` (chip hidden; toggle still shown) |
| `listening` | mode on ∧ `voicePhase ∈ {preparing, recording}` |
| `transcribing` | mode on ∧ `voicePhase ∈ {transcribing, post-processing}` |
| `thinking` | mode on ∧ `arm` ∧ `agentPhase ∈ {connecting, running}` |
| `speaking` | mode on ∧ `tts ∈ {loading, playing, paused}` |
| `idle` | mode on, none of the above (chip hidden) |

Priority when several hold: `listening` > `transcribing` > `speaking` > `thinking` (a PTT capture always wins the chip; barge-in has already stopped TTS).

**Control transitions** (the loop's effects):

| # | From | Event | Guard | Effect |
|---|---|---|---|---|
| T1 | `off` | toggle on | — | `mode=true`; no arm |
| T2 | any | toggle off | — | `mode=false`; clear `arm`/`pendingArm` (playback, if any, is left to the existing ReadAloudBar) |
| T3 | `idle`/`thinking`/`speaking` | PTT press (`voicePhase → preparing/recording`) | mode on | **barge-in:** if `tts` active → `readAloudController.stop()` first; clear `arm`; start recording (existing `speechInput.start()` via the existing shortcut/mic) |
| T4 | `listening` | PTT release / second press / toggle-stop (`voicePhase → transcribing` or straight to `idle`) | a recording happened this capture | **auto-send:** call `submit()` once — the existing `submitComposer` voice branch queues it until the transcript commits (`ChatComposer.tsx:2459-2524`); set `pendingArm` |
| T5 | capture | `voicePhase → error` | — | no submit; clear capture flags; chip → `idle` (existing error UI stays) |
| T6 | `pendingArm` | `agentPhase → connecting/running` | — | `arm=true`, `pendingArm=false` → chip `thinking` |
| T7 | `thinking` | run settles `status === "completed"` ∧ arm ∧ finished reply ∧ `readAloud.provider !== "off"` | no capture in flight | `readAloudController.start(id, text, settings)` → chip `speaking`; clear `arm` |
| T8 | `thinking` | run settles with any other status, or no finished reply, or provider `off` | — | clear `arm`; chip → `idle` |
| T9 | `speaking` | `tts → idle` (playback finished or stopped) | — | chip → `idle` |
| T10 | `listening` | PTT press during `transcribing` | upstream ignores it (`useDictationShortcut.ts:168-172`) | none — chip stays `transcribing` |

Steer/queue is **not** a state of this machine: at T4 with the agent running, `submitComposer` resolves it from `followUpBehavior`/`canSteer` exactly as a typed message does (§1), and `planComposerTurn` queues behind the running run when `queue` is chosen.

**Known limitation (PROPOSED, accepted for V1):** if T4's submit no-ops (empty transcript) the `pendingArm` survives until the next run start, so one later manual send could be read aloud. Shrinking that window further needs a submit-result signal the current `submitComposer` does not expose (`ChatComposer.tsx:2523` returns `false` even when it queued).

## 6. Behaviour notes

- **Composer scope only:** the hook observes the composer's own `speechInput` state (`useEnvironmentSpeechInput.ts:210-214` shows only the owning editor's state), so dictation into citation/diff/preview editors never auto-sends (PROPOSED decision).
- **Manual Send during recording:** with the loop's submission already queued, a second manual Send is silently ignored by `voiceInputSession.queueSubmission` (`:320-333` returns false when one is pending) — redundant anyway while the mode is on; no change made.
- **Barge-in echo:** stop happens on entering `preparing`/`recording`, i.e. before audio capture reaches transcription; the brief overlap with mic open is accepted for V1 (PROPOSED).
- **Chip coexistence:** the upstream `ComposerSpeechRecordingPill` (`ChatComposer.tsx:4670-4682`) keeps showing waveform/elapsed time; the vanator chip sits at the left of the footer and only adds the loop status — no upstream component is modified (PROPOSED layout, verify visually in the C2/V1 integrated pass).
- **Read-aloud of typed turns:** no — only voice-originated turns arm the reader (T6). While the mode is on, `speaking` still reflects any manual read the user starts (chip reads `readAloudController` state, not just the arm).

## 7. Reuse of existing speech services (VERIFIED paths, PROPOSED wiring)

- **ASR:** unchanged — PTT capture → `VoiceInputSession` → `runEnvironmentSpeech(...)` → environment `SpeechService` (local transcribe-cpp or authorized cloud) → dictionary/cleanup → `commitDraft` (`voiceInputSession.ts:245-251`). The loop adds no audio code.
- **TTS:** unchanged — `readAloudController.start(...)` routes to the system voice or the environment synthesis RPC exactly as the per-message button does (`apps/web/src/speech/readAloud.ts:77-150`); `settings.readAloud` (provider/model/voice/speed/language) keeps governing playback.
- **Server:** no new server files, no new RPCs, no `vanator.sqlite` in V1 (the `voice_turns` record is V3, `PROJECT_ARCHITECTURE.md:452`).

## 8. Test plan (PROPOSED, follows `docs/internals/15_testing.md`)

**Rules applied:** keep bar and "extend before you add" (`15_testing.md:7-15`); logic a component calls gets a unit test beside it, browser tests only where a real browser is required (`:14`); browser conventions `await using screen = await render(...)` from `apps/web/test/render.tsx`, no lifecycle hooks/module mutable state (reset via a top-of-test `setup()`), default router, assertions via `expect.element`/`vi.waitFor`, never sleeps/rAF/timeouts (`:19-46`); run with `vp test run <files>` and `vp run typecheck` (AGENTS.md "Verifying").

1. **Unit — `ConversationController.test.ts`** (no browser): table-driven cases over `conversationChipState` and the arm helpers: mode off → `off`; each `voicePhase` bucket; `thinking` requires `arm`; provider `off`/non-completed settle clears the arm (T8); `speaking` survives `tts→idle` only through T9; priority order (listening beats speaking).
2. **Browser — `useConversationLoop.browser.test.tsx`** (mocked speech service):
   - *Mock pattern for dictation:* `vi.hoisted` mock object + `vi.mock` of `./browserVoiceInput` and `@t3tools/client-runtime/voice-input`, as in `useEnvironmentSpeechInput.browser.test.tsx:31-185` (fake recorder/transcriber pushing `mocks.transcripts`). Render a harness component that feeds the loop hook a scripted `speechInput` (a small object whose `state.phase` the test drives) plus `submit: vi.fn()` — no real microphone.
   - *Mock pattern for TTS:* `vi.mock(import(".../speech/readAloud"), ...)` building a real `createReadAloudController` over a fake `SpeechPlayback` (`play/pause/stop/finished/words`) exactly as `ChatMarkdown.browser.test.tsx:155-187`, so `getSnapshot().status` behaves genuinely (`playing` → `stop()` → `idle`).
   - *Cases:* (a) release path — drive `recording → transcribing → idle`, expect `submit` called exactly once and chip text `transcribing` then hidden; (b) error path — `recording → error`, `submit` never called; (c) barge-in — controller `start(...)` until `playing`, then drive `voicePhase → preparing`, expect `getSnapshot().status === "idle"`; (d) `pendingArm → arm` on `agentPhase` change and chip `thinking`. No timing waits: drive phases synchronously and assert with `vi.waitFor` only where the controller publishes asynchronously.
3. **Reuse, don't duplicate:** steer/queue resolution stays covered upstream (`ChatView.logic.test.ts:693-707` for `planComposerTurn`, `useQueuedRunEdit.browser.test.tsx:387-393` for steer intents); the read-aloud start path stays covered by `ChatMarkdown.browser.test.tsx` and `client-runtime/src/readAloud.test.ts`. The reply-reader hook gets its "completed arm → start with `${routeThreadKey}:${id}`" case folded into the browser file above rather than a third file (15_testing.md:13).
4. **i18n:** `vp run i18n:generate` then `vp run i18n:check` for the four chip labels.
5. **Manual acceptance (V1 row, `PROJECT_ARCHITECTURE.md:450`):** English round trip with local ASR + TTS — hold PTT, speak, release → transcript auto-sends → reply reads aloud; press PTT during playback → speech stops and the new utterance sends; press PTT while the agent works → message steers (or queues, per Settings → follow-up behaviour) — recorded verbatim in the review note (`PROJECT_ARCHITECTURE.md:487-488`).

## 9. Out of scope for V1 (PROPOSED boundaries)

Voice-origin safeguards/read-back (V3), Arabic evaluation (V2), dictionary seeding (V4), `voice_turns` persistence (V3), cloud-TTS changes, mobile surfaces, and any change to dictation behaviour when the toggle is off — with the mode off, upstream behaviour is untouched (verified: the loop only acts when `mode === true`).
