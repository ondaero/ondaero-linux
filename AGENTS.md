# Ondaero for Linux: for AI agents

The GNOME extension and its daemon (JavaScript, Rust).

**Tasks are in Ondaero.** Before any work read [docs/ai-collaboration.md](docs/ai-collaboration.md): take the task from
Ondaero, claim it, write the result back, and mark it done only when its acceptance criteria are met.

## Checks

```sh
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm ci && npx eslint
node --experimental-default-type=module --test tests/extension/*.test.js
# the rest, and what they need: CONTRIBUTING.md
```

## Rules here

- docs/dbus-api.md is the contract between the extension and the daemon: change both together.
- Keep what works: reuse what is there, change only what the task is about, follow the code around it.
- What a person may see is decided by the hub, never by the app. Its protocol is `docs/protocol.md` of ondaero-hub.
- No tokens, codes or keys in Git, prompts, tasks or logs.
- Pushing, releasing and deploying need a person's yes.
