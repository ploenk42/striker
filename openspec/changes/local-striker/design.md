# Design: Striker on a fleet server, local model, voice in and out

## Goal

The person talks to Striker by voice and hears its answers, from any device, without their own computer.
Striker keeps its role unchanged (`striker/CLAUDE.md`): it reads the fleet's state, bundles `needs_you`, passes
orders to leads with `striker send`, never works in fleet repos and never guesses the person's answers. Only the
model and the place it runs change.

## Non-goals

- Replacing the leads, coordinators or task agents with the local model. They stay Claude Code with Claude.
- Speech for leads. Only Striker speaks and listens.
- Changing herdr, `hc` or the fleet file format.

## Assumed server

The design assumes a Linux server like `remote1` (see [A second machine](/docs/setup/remote-machine)) with:

| Piece | Assumption |
|---|---|
| GPU | one consumer GPU (24 GB class) shared by several services, no partitioning |
| Ollama | already serving other consumers; one model kept loaded permanently, others swapped in on demand |
| Whisper server | OpenAI-compatible (e.g. speaches), small model (~2 GB VRAM), unloads when idle |
| TTS server | OpenAI-compatible (e.g. openedai-speech) with an XTTS voice (~4 GB VRAM, ~2 s per sentence) and Piper voices |

A first test from the person's computer confirmed that the existing TTS plugin can speak through such a server
once its OpenAI provider accepts a base URL, model and audio format. One pitfall: if the server's hostname has
an IPv6 address that is not reachable, every request first waits for that route to time out (~20 s); use the
IPv4 address or fix the route.

## Architecture

```
 phone / home-automation satellite / PC        remote1
 ┌──────────────┐  audio   ┌────────────────┐
 │ push-to-talk │ ───────► │ Whisper server │
 │ client       │ ◄─ text ─┤                │
 └──────┬───────┘          └────────────────┘
        │ hc send <striker-terminal> "<text>"
        ▼
 ┌──────────────────────────────────────────┐
 │ terminal "striker" (owner account)       │
 │ Claude Code ── ANTHROPIC_BASE_URL ──► Ollama
 │   CLAUDE.md = striker/CLAUDE.md          │
 │   Bash: striker …, hc read/send/wait     │
 │   Stop hook ──► TTS server ──► audio to the device
 └──────────────────────────────────────────┘
```

### 1. Harness: Claude Code against Ollama

Striker stays Claude Code; only the endpoint changes (`ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, a dummy
`ANTHROPIC_AUTH_TOKEN`). This keeps everything Striker relies on: `CLAUDE.md` loading, Bash tool and permission
rules, the status line hook, the TTS Stop hook, and herdr's agent detection (`agent: claude-code`, `working` /
`done`), so Fleet Operations and the Bridge see no difference.

Ollama needs an Anthropic Messages endpoint. If the installed version has none, LiteLLM runs as a translator in
front of it (one more container, no model). Other harnesses (opencode, Goose) were considered and rejected: each
would need its own status reporting, hooks and herdr detection.

### 2. Model and VRAM

Striker's context is large: `striker/CLAUDE.md`, `striker status` (a single repo's status file can be several
thousand tokens), screens read with `hc read`, and the conversation. Target `num_ctx` 65536.

A 30B coding model at 64k does not fit next to a permanently loaded chat model and the Whisper server on one
24 GB GPU. Options, to be measured in the spike:

| Option | Effect |
|---|---|
| A. Swap | Striker evicts the resident model; its next user reloads it (20–40 s), and back. |
| B. KV cache quantization (`OLLAMA_KV_CACHE_TYPE=q8_0`, flash attention) | Roughly halves the context's VRAM. |
| C. Smaller model for Striker (e.g. a 14B with tool use) | Fits beside the resident model; weaker at multi-step tool use. |
| D. Share the resident model (e.g. `gpt-oss:20b`) | No swap at all; known to break on very long tool arguments, Striker's arguments are short. |

D is the cheapest to try first, A is the fallback. The choice is a measurement, not a guess.

### 3. Voice input

Claude Code's dictation needs a claude.ai login and runs through Anthropic, so it is not available here. A
push-to-talk client replaces it:

1. Hold a key (or a button on the phone / home-automation dashboard), record.
2. POST the audio to the Whisper server's `/v1/audio/transcriptions`, with voice activity detection on, so
   silence does not produce phantom phrases.
3. `hc send <striker-terminal> "<transcript>"`, which types it into Striker's input and submits.

First client: a small script on the person's computer (about 100 lines). The device-independent path, which is
the point of the change, goes through home automation (e.g. a Home Assistant Assist pipeline or script that
records on a satellite and calls the same two steps). Which device comes first is an open question.

### 4. Voice output

The TTS plugin's Stop hook speaks the reply's summary through the TTS server, ideally with a voice another
service already keeps loaded, so it costs no extra VRAM. On the server the audio has to reach the person's
device, not the server's own speakers: either a home-automation media player or the client that recorded the
question plays the answer. The plugin's player is replaced by a small "play on device" step accordingly.

### 5. Where Striker runs and what it may do

Striker runs on `remote1` in its own herdr space, as the owner account (it needs `hc` with the owner's rights;
`awayteam` has none). Leads' status files are written by agents and are untrusted input; a local model follows
injected text more easily than Claude. So the permission rules are an allowlist, not a denylist:

- allowed: `striker status|send|start-lead|start-coordinator`, `hc read|wait|ls|label`, reading `fleet.json`,
  `relay.json` and status files;
- denied: everything else, in particular `hc exec`, `hc run`, `hc interrupt`, file writes outside Striker's own
  status file, network tools.

`striker serve` keeps running where it is; whether it moves to `remote1` too is decided in the plan.

## Phases

1. **Spike (decides everything):** on `remote1`, a second Claude Code against Ollama with `striker/CLAUDE.md`,
   run a fixed script of real tasks: get the state, bundle `needs_you` across repos, pass an answer to one lead,
   wait for a lead and summarize its reply, refuse an order that would need guessing. Score each against the
   same run with Claude. Measure VRAM and latency per option A–D. Exit: a written result in this change.
2. **Striker on `remote1`** with the chosen model, permission allowlist, TTS via the TTS server.
3. **Voice input**: client on the person's computer, then the home-automation path.
4. **Docs**: setup page under `docs-site/content/docs/setup/`, `striker/CLAUDE.md` notes for voice turns (short
   answers, no tables when spoken).

## Risks

- **Orchestration quality.** A 20–30B model misreads multi-step state and passes orders inaccurately more often
  than Claude. Mitigation: the spike's score decides; Striker on Claude stays available as fallback.
- **VRAM contention** with the server's other GPU services. Mitigation: options A–D, measured; existing services
  keep priority.
- **Prompt injection** via status files into a model holding the owner's `hc` rights. Mitigation: allowlist,
  no `hc exec`/`hc run`.
- **Latency.** STT (~1 s) + model turn(s) + TTS (~2 s per sentence). A voice round trip under 10 s is the target
  the spike measures.

## Open questions

- Does the installed Ollama speak the Anthropic Messages API, or is LiteLLM needed?
- Which device is the first voice front end: computer, phone, or a home-automation satellite?
- Where is the answer played: the recording device, or the room's media player?
- Does `striker serve` move to `remote1` with Striker?
