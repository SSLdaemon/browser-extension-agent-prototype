# Browser LLM Action Extension

A Chrome extension for giving an AI agent practical control of the current browser tab: read the page, inspect visible state, fill forms, click ordinary controls, and stop before irreversible user-authority actions such as final submit, payment, checkout, or application submission.

This project is inspired by the product shape described in XDA's article on Claude in Chrome: the best browser AI experience does not need to replace the browser. It should sit inside the browser the user already uses, understand the page they are looking at, and perform useful agentic tasks without forcing a new workflow.

## Origins And Attribution

This project is based on Daniel Demmel's MIT-licensed [browser-llm-script-interaction-extension](https://github.com/daaain/browser-llm-script-interaction-extension). The original project established the WXT extension foundation, Chrome sidepanel chat experience, provider configuration, browser tool bridge, persistent debug logging, and deterministic extension tests that made this prototype possible.

This branch keeps that foundation and extends it toward a more safety-conscious browser-agent prototype. The main additions are first-class dropdown selection, structured form inspection, final-authority action gating, provider capability messaging, improved tool-result rendering, stronger tab-scoped execution tests, broader deterministic Playwright scenarios, and an updated AI SDK v6 tool pipeline.

The upstream copyright and MIT license notice are retained in `LICENSE`. If this prototype is published or redistributed, please preserve that notice and describe the work as a derivative browser-agent prototype rather than an entirely original project.

## Current Status

This is an active prototype for Chrome/Chromium. It is not ready for use in a primary logged-in browser profile.

The extension can already:

- Run as a Chrome sidepanel chat interface.
- Connect to OpenAI, LM Studio, OpenRouter, or custom OpenAI-compatible endpoints.
- Use browser tools to find elements, extract text, summarize pages, click controls, type into fields, and capture screenshots.
- Keep conversations scoped per tab.
- Fill multi-field forms and stop before final submission in the tested workflow.
- Show tool calls and tool results in the chat UI.
- Warn when screenshot vision support depends on provider API mode.
- Run deterministic unit and Playwright E2E tests against the extension.

## Product Direction

The goal is a local-first browser agent that can handle everyday web tasks with the user still in command.

Good target workflows:

- Fill a job, school, housing, grant, or delivery application form from user-provided details.
- Prepare a shopping cart for review without placing the order.
- Compare products, flights, appointments, or listings across open pages.
- Read the current page and answer questions without copy/paste.
- Use screenshots when page structure alone is not enough.
- Help a developer or support agent inspect a broken web app and report what is happening.

Authority rule: the agent may prepare, draft, fill, search, compare, and navigate. The user approves final actions.

## Safety Model

Do not use this extension in a primary browser profile with sensitive logged-in sessions yet.

Browser agents are exposed to prompt injection from web pages. A malicious page can try to instruct the model to ignore the user, leak data, or click something unsafe. This project currently reduces risk by keeping the tool set narrow and by requiring user approval before final irreversible actions, but it does not yet implement a complete prompt-injection defense.

The current prototype requests broad page access so the sidepanel can inspect and automate arbitrary current tabs during development. That should move to origin-scoped permission prompts or optional host permissions before public release.

The long-term safety model should include:

- Explicit user approval before final submit, payment, checkout, account changes, sending messages, or deleting data.
- Site and origin permissions for automation.
- Clear action previews before high-impact actions.
- Better separation between page content, user instructions, and agent control logic.
- Audit logs for tool calls and model decisions.
- Stronger prompt-injection handling before use on sensitive sites.

## How It Works

```text
Sidepanel chat
  -> background service worker
  -> AI SDK model call
  -> tool call request
  -> content script or Chrome tabs API
  -> tool result back to the model and UI
```

Core pieces:

- `entrypoints/sidepanel/` - React chat UI, message rendering, tool result display.
- `entrypoints/options/` - provider configuration, tool toggles, screenshot vision status.
- `entrypoints/content.ts` - content-script bridge that exposes page tools.
- `utils/llm-service.ts` - AI SDK streaming, model/provider setup, tool step handling.
- `utils/ai-tools.ts` - AI SDK tool definitions and screenshot model output.
- `utils/llm-helper.ts` - browser-page helper functions used by content scripts.
- `utils/message-handler.ts` - background message routing.
- `tests/unit/` - Vitest coverage for tool and service behavior.
- `tests/e2e/` - Playwright coverage for Chrome extension workflows.

## Browser Tools

Current tool surface:

- `find` - locate visible or matching page elements by text or selector.
- `click` - click a safe target by selector or text.
- `type` - fill text into an input, textarea, or editable field.
- `select` - choose a dropdown option by value, visible label, or index.
- `formMap` - inspect forms, labels, required fields, field values, dropdown options, and submit controls.
- `extract` - extract page text or element content.
- `summary` - summarize page structure and visible content.
- `screenshot` - capture a PNG screenshot of the visible tab.
- `getResponsePage` - retrieve paginated long tool responses.

The tool set intentionally avoids arbitrary script execution, arbitrary network calls, and final-authority actions.

The `click` tool classifies final-authority controls before dispatching the event. Submit, purchase, payment, booking, sending, and destructive controls return an approval-required result instead of clicking. Typing with `pressEnter: true` also checks whether Enter could submit a final-authority form; when it could, the field is filled, Enter is skipped, and the tool returns an approval-required result.

## Provider Notes

OpenAI-compatible does not always mean vision-compatible for tool results.

Official OpenAI is configured through the AI SDK Responses path so screenshot tool results can be passed as image input. OpenAI-compatible chat-completions endpoints may receive screenshot results as text or JSON instead of true image input. The options page now surfaces that difference so you can choose the right provider for visual tasks.

Recommended development setup:

- Local text/tool testing: LM Studio with a tool-capable model.
- Vision testing: official OpenAI Responses-compatible models, or a provider proven to support multimodal tool results.
- Browser regression testing: Playwright Chrome extension project.

## Quick Start

Install dependencies:

```sh
npx --yes pnpm@10.12.4 install --frozen-lockfile
```

Build the Chrome extension:

```sh
npx --yes pnpm@10.12.4 build:chrome
```

Load it in Chrome/Chromium:

1. Open `chrome://extensions/`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select `.output/chrome-mv3/`.
5. Open the extension sidepanel and configure a provider from the options page.

Development mode:

```sh
npx --yes pnpm@10.12.4 dev:chrome
```

## Configuration

1. Open the extension options page.
2. Choose a provider: LM Studio, OpenAI, OpenRouter, or Custom.
3. Set endpoint, model, and API key if required.
4. Enable automatic tool use.
5. Enable screenshot tool only when the provider/model path can handle screenshots usefully.
6. Use a separate browser profile for testing.

LM Studio default:

```text
Endpoint: http://localhost:1234/v1/chat/completions
Model: local-model or the loaded model id
API key: blank
```

OpenAI default:

```text
Endpoint: https://api.openai.com/v1/chat/completions
Model: a current multimodal/tool-capable model
API key: required
```

## Testing

Run unit tests:

```sh
npx --yes pnpm@10.12.4 test:ci
```

Typecheck:

```sh
npx --yes pnpm@10.12.4 typecheck
```

Lint:

```sh
npx --yes pnpm@10.12.4 lint
```

Build Chrome:

```sh
npx --yes pnpm@10.12.4 build:chrome
```

Run deterministic Chrome E2E tests:

```sh
npx --yes pnpm@10.12.4 build:chrome
npx --yes pnpm@10.12.4 exec playwright test --project=chrome-extension
```

Live LLM diagnostics are opt-in because they need a running local/provider endpoint:

```sh
RUN_LIVE_LLM_E2E=1 npx --yes pnpm@10.12.4 exec playwright test tests/e2e/streaming.spec.ts --project=chrome-extension
```

Manual product test sheet: [docs/browser-agent-test-sheet.md](docs/browser-agent-test-sheet.md)

## Feature Roadmap

Near-term product features:

- Action approval queue for final submit, checkout, payment, account changes, sending messages, and destructive actions.
- Task mode presets: form filling, shopping cart preparation, research/comparison, page Q&A, developer inspection.
- Better form understanding: labels, validation messages, required fields, radio groups, file inputs, date pickers, and multi-step forms.
- Durable user profile vault for reusable form data, with explicit per-task consent.
- Visual grounding loop: screenshot, element map, and page text combined into one model-readable page state.
- Browser navigation tools with guardrails: open URL, back/forward, tab selection, and wait-for-page-state.
- Site permission model so the user can allow or deny automation by origin.
- Tool execution timeline and replayable debug logs.
- Provider capability contracts for tool calling, streaming, vision, and multimodal tool outputs.
- Mock-provider test harness for deterministic agent loops without relying on live LLMs.

Safety and trust features:

- Prompt-injection classifier and page-content trust boundaries.
- User-visible action previews before high-impact actions.
- Secret redaction in logs and model context.
- Domain-scoped memory with easy reset.
- "Stop now" and "undo where possible" controls.
- Per-tool risk levels and policy enforcement.

Quality features:

- Full browser smoke for screenshot vision.
- Golden tests for application forms, carts, bookings, and multi-step flows.
- Accessibility-aware element finding.
- Cross-window screenshot reliability.
- Performance budgets for long pages and large tool results.

## Development Notes

The repo currently uses WXT, React, TypeScript, AI SDK v6, Vitest, Playwright, and Biome.

Known practical notes:

- The Chrome build output is `.output/chrome-mv3/`.
- Deterministic E2E tests use the built extension, so rebuild before running them.
- Development commands use `pnpm@10.12.4` through `npx` so a global pnpm install is not required.
- The extension requests broad host access for reliable content scripts and screenshots during prototyping; this should be paired with a stronger user-facing permission model before public release.

## License

MIT. This repository retains the upstream copyright notice for Daniel Demmel's original work and includes additional prototype changes built on that foundation.
