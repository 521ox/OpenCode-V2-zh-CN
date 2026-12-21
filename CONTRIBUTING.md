# Contributing to OpenCode

The changes most likely to be accepted are:

- Bug fixes
- Additional LSPs and formatters
- LLM performance improvements
- Environment-specific fixes
- Missing standard behavior
- Documentation improvements

This guide governs the community fork `521ox/OpenCode-V2-zh-CN`, whose default branch is `v2-custom-lite`. Major product decisions and UI/core feature designs require the owner's agreement before implementation.

Want to take on an issue? Leave a comment and a maintainer may assign it unless it is already being worked on.

> [!NOTE]
> PRs that ignore these guardrails will likely be closed.

## Adding Providers

New providers should rarely require OpenCode changes. Add the provider to [models.dev](https://github.com/anomalyco/models.dev) first.

## Development

OpenCode requires the Bun version in the `packageManager` field of [`package.json`](./package.json) or newer. From the repository root:

```bash
bun install
bun dev [directory]
```

`bun dev` runs the V2 CLI and TUI. Pass a directory to open another project, or `.` to open this repository.

To test a development TUI against your installed OpenCode V2 background service and live sessions:

```bash
bun run dev:live [directory]
```

Other interfaces have root scripts (run the backend alongside the client in separate terminals when developing against a local server):

```bash
bun dev serve --port 4096
bun run dev:desktop
bun run dev:site
```

For **OpenCode (Rune)** in `packages/desktop`, always run Cargo and `scripts/*` commands with `packages/desktop` as the working directory — never pass `--manifest-path packages/desktop/Cargo.toml` from the monorepo root:

```bash
# Fast native desktop iteration (macOS / Linux)
cd packages/desktop && scripts/dev-fast.sh
# Fast native desktop iteration (Windows PowerShell)
cd packages/desktop && pwsh scripts/dev-fast.ps1
# WebGPU browser app (wasm32)
cd packages/desktop && pwsh scripts/web.ps1
```

When compiling `packages/cli` (`cd packages/cli && bun run build` or `bun run build:node`), the build embeds the Rune Web bundle from `packages/desktop/target/web` (`index.html`, `boot.js`, `app.js`, `app_bg.wasm`). Build it first with `cd packages/desktop && pwsh scripts/web.ps1 -NoServe` (or point `OPENCODE_WEB_DIR` at a prebuilt bundle), or pass `--skip-web-ui` (`bun run script/build.ts --single --skip-web-ui`) for a headless CLI binary without embedded web UI assets.

### Packages

- `packages/schema`: shared wire and storage contracts
- `packages/core`: domain behavior and persistence
- `packages/protocol`: public API definitions
- `packages/server`: HTTP server and runtime composition
- `packages/client`: generated TypeScript clients
- `packages/cli`: command-line entrypoint and service lifecycle
- `packages/tui`: terminal interface
- `packages/desktop`: OpenCode (Rune) native desktop and WebGPU browser workspace (Rust)
- `packages/plugin`: plugin API

### Verification

Run typechecks, and tests where defined, from the affected package rather than the repository root:

```bash
cd packages/core
bun run test
bun typecheck
```

Follow package-specific instructions in nearby `AGENTS.md` files. Note that `packages/desktop` (OpenCode Rune) has no automated tests by policy; verify changes there by running the app and `cd packages/desktop && scripts/guardrails.sh` (or `pwsh scripts/guardrails.ps1` on Windows) — see [`packages/desktop/AGENTS.md`](./packages/desktop/AGENTS.md). After changing the public Protocol or Server `HttpApi`, run `bun run generate` from `packages/client`; never edit generated client files directly.

Follow the repository [style guide](./AGENTS.md).

## Pull Requests

### Issue → branch → PR → checks/review → merge

1. Record the problem, intended outcome and scope in an issue; reuse an existing issue when it already covers the work. A small self-contained correction such as a typo may explain the exception in its PR rather than create a redundant issue. An issue is context, not authorization for an agent to take on arbitrary work.
2. For an authorized task, create a short feature branch from current `v2-custom-lite`. Follow the branch naming rules in `AGENTS.md`; never implement directly on the default branch.
3. Open a focused PR targeting `v2-custom-lite`, initially draft while incomplete. Link the issue (`Closes #123` when this PR resolves it), explain the change, and record verification results and limitations. Every change is delivered through a PR.
4. Assign one implementation owner per PR. Agent PRs identify the responsible agent alias and its actual runtime session ID. Do not invent session IDs or change Git authorship to match an alias. The PR must stand on its own without session access. Keep corrections and review evidence in the same PR thread.
5. Pass the required checks and any additional checks/review appropriate to the change. Record independent agent review against the evaluated head SHA when required by the task or engineering policy. A comment recording independent review is not a GitHub approval; the same GitHub account cannot approve its own PR. Do not require an unavailable external approver or pretend approval occurred.
6. Once the authorized task meets these gates, the responsible agent may merge it using a **merge commit**, without asking again solely for routine merge permission. Honor any task-specific integration owner (including the parent owner of a delegated PR). Do not bypass branch protection, push directly, force-push the default branch, or delete it. Major product decisions and releases outside the upstream-sync procedure require separate owner authorization.

Use merge commits for upstream synchronization to preserve official ancestry. After each accepted upstream sync is merged, the integration owner dispatches `release-custom-cli.yml` for that merge and verifies its public prerelease. This is part of sync delivery and needs no second approval. See the [release procedure](UPSTREAM_SYNC.md#publish-the-sync). An ordinary PR, including a README update, does not trigger publication. Installing an executable remains a separate action.

### Required fork CI and its limits

`custom-check.yml` runs on every PR to `v2-custom-lite` (including drafts and documentation-only changes), pushes to that branch, and manual dispatch. Stable required check names are:

- **`custom-source`**: GitHub-hosted Ubuntu; actionlint for the fork check/release workflows, repository lint, canonical `typecheck:tsc` for AI, Schema, Core, Protocol, Client, Server, Plugin, UI, Codemode, TUI and CLI, and the complete release-artifact/release-manifest suites (with their existing platform conditions). Running those suites on Linux matches the manual release preflight. Package checks run directly without Turbo or remote-cache credentials.
- **`custom-windows`**: GitHub-hosted Windows; existing CLI localization and smoke-helper fixtures, native direct-execution and environment-tool catalog fixtures, plus three explicitly selected release-artifact tests: Windows extraction-tool selection, rejection of invalid SystemRoot, and the ASCII archive/PATH-priority regression. This focused selection is not a passing full Windows archive suite. These are source tests, not a compiled service or release build.

The initial Windows gate on [run 40645176941](https://github.com/521ox/OpenCode-V2-zh-CN/actions/runs/40645176941) failed both full-tree ZIP/TAR roundtrips containing `你好.txt` with system bsdtar/libarchive 3.8.9 on en-US Windows. This is consistent with [libarchive #3063](https://github.com/libarchive/libarchive/issues/3063), but the exact shared root cause is not proven. Windows Unicode archive compatibility remains unresolved under [issue #2](https://github.com/521ox/OpenCode-V2-zh-CN/issues/2). The owner accepted the above platform split for the new PR baseline; Linux success does not establish Windows Unicode archive success. The manual six-platform release workflow and its native archive verification remain unchanged.

Both use the frozen lockfile and declared Bun version. PR code receives no repository secrets, checkout credentials are not persisted, and token permissions are read-only. Dependency cache saves exclude PR events. Upstream-only check workflows remain in source but are restricted to the official repository and their upstream target branches; their check names are not required here.

This is a CLI/custom baseline, **not full-monorepo green**. The November 15 Windows root check fails on the upstream grey checker's path exceptions; separate root typechecking fails on Site's package-local SolidStart imports under the hoisted install. Two Client default-condition reconnect failures reproduce on accepted-base source with current dependencies. This workflow neither changes those tests nor reports them as passing. See the current evidence in `UPSTREAM_SYNC.md`; older Console/Site observations are historical, not interchangeable current results. Browser/Electron, Nix, Rust process-daemon, live providers, full Core/Client suites and six-platform builds are outside this baseline.

The implementation owner must add relevant evidence in the PR for changed behavior outside that baseline: affected-package tests/typechecks; generated Protocol/Client checks for API changes; migration/compatibility checks for persistence changes; browser/component checks for UI changes; native Rust/Nix checks for those areas; and compiled service smoke for build/service changes. Upstream syncs require checks for the actual integrated delta. Run the canonical root `bun run check` when evaluating repository-wide health and disclose failures rather than relabel a scoped pass. A baseline failure needs diagnosis and an explicit scoped acceptance decision, not test edits or silent skips to manufacture green.

Workflow changes also need actionlint and inspection of event filters, runner labels, permissions and release isolation. Keep required names stable or coordinate their branch-rule update with the maintainer. Branch protection is configured on GitHub, not enforced by this document.

### Keep It Focused

- Keep PRs small and focused.
- Explain the problem and why the change fixes it.
- Check whether the functionality already exists.
- For UI changes, include before-and-after screenshots or video.
- For logic changes, explain what you tested and how a reviewer can verify it.

### Keep It Brief

Write a short, concrete explanation that a maintainer can verify. If the change cannot be explained briefly, the PR may be too large.

### Use Conventional Titles

Use `type(scope): summary`. Supported types are `feat`, `fix`, `docs`, `chore`, `refactor`, and `test`. The scope is optional.

Examples:

- `docs: update contributing guide`
- `fix(tui): restore scroll position`
- `feat(desktop): add workspace search`

## Issues

Use this fork's bug, feature or maintenance-task template. Describe the problem, desired outcome, scope and reproduction or acceptance evidence as applicable. Search existing issues before opening another. Issue creation and comments do not automatically schedule implementation or authorize a release.
