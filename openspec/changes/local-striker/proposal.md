# Proposal

## Why

Striker today is Claude Code on the person's own computer, driven by keyboard or Claude Code's dictation (which
runs through Anthropic and needs a claude.ai login). The person wants Striker off that computer and on a Linux
server of the fleet (`remote1` in the docs), backed by a local model on Ollama instead of Claude, and operated by
voice in both directions, using speech services that already run on that server (a Whisper server for input, an
OpenAI-compatible TTS server for output).

## What Changes

- A spike first: does a local model on Ollama carry Striker's role at all, measured on real tasks? Everything
  below depends on its result.
- If it does: Striker runs on `remote1` as Claude Code pointed at Ollama (`ANTHROPIC_BASE_URL`), as the owner
  account, with a tightened permission set.
- Voice input: a small push-to-talk client sends audio to the Whisper server and types the transcript into the
  Striker terminal with `hc send`.
- Voice output: a TTS Stop hook speaks Striker's replies through the TTS server.

## Capabilities

None changed yet (`skip_specs`). If the spike succeeds, the plan adds deltas for a new capability
`striker/voice` and for `striker/serve` where Striker's own location changes.

## Impact

`remote1`: Ollama context and VRAM budget (shared with whatever else uses the GPU), a new terminal for Striker,
permission rules. This repo: `striker/CLAUDE.md` (Striker's brief), docs under `docs-site/content/docs/setup/`,
a push-to-talk client. The design is in `design.md`; tasks and plan follow after the spike.
