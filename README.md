# graaljs-pi

[Pi](https://github.com/earendil-works/pi), the minimal coding-agent harness,
running on GraalJS's Node.js runtime (GraalVM Community, `graalnode24`), with
every package fetched and assembled by **mlnix** and nothing else: no Homebrew,
no npm, no Xcode or Command Line Tools. Its tests run on the same GraalNode, on
a Mac that is made to look stock.

mlnix is the Nix-compatible evaluator and store of
[mlir-nix](https://github.com/jnorthrup/mlir-nix). This repository uses it with
plain `builtins` (no nixpkgs, no stdenv): each derivation's builder is the
system's own `/bin/sh`, and each download is a fixed-output `builtin:fetchurl`
that mlnix checks against a pinned hash.

## Quick start (arm64 macOS, nothing installed)

```sh
git clone https://github.com/jnorthrup/graaljs-pi && cd graaljs-pi
./bootstrap.sh          # installs the pinned mlnix into ~/.mlnix/bin (SHA-256 checked)
bin/graal-pi --version  # mlnix builds GraalNode + Pi into ~/.mlnix/store, then runs Pi
bin/graal-pi            # interactive; or -p "...", --mode json, --mode rpc
```

The first build downloads about 130 MB (GraalNode 105 MB, Pi's 122 npm
packages 25 MB) and takes about a minute; later runs reuse the store. Pi needs a
model: `/login` inside Pi, a provider key in the environment, or a
`models.json` endpoint (see Pi's
[models documentation](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/models.md)).

Without a git client, download the source archive from GitHub instead of
cloning; nothing in the build or the tests runs git.

## What gets built

| `mlnix build -A` | What | Pinned by |
|---|---|---|
| `graalnode` | GraalNode 24 (Node v24.22.3 on GraalJS, GraalVM CE 25.6.5.1), runtime only: the archive's npm, npx and headers are removed | Oracle's published `.sha256` per archive (`nix/graalnode.nix`) |
| `pi` | Pi 1.7.0's `node_modules`: one fetch per package, unpacked with the system tar, no install scripts | upstream's installer lockfile, `pins/pi-install-lock/` |
| `graal-pi` | `bin/graal-pi`, which runs Pi's CLI on that GraalNode by absolute store path | the two above |

`pins/pi-install-lock/` is the lockfile Pi's own installer uses
(`packages/coding-agent/install-lock` at tag `v1.7.0`). Upstream writes it
before Pi's own eight `@earendil-works/pi-*` packages are published, so those
entries have no integrity hash; `tools/pin-pi.mjs` fills them in from the npm
registry, so all 122 packages are hash-checked.

To move to a newer Pi release:

```sh
.out/graalnode/bin/node tools/pin-pi.mjs          # latest release, or give a version
scripts/test.sh                                   # rebuild and test
```

`bin/graal-pi` also sets `PI_SELF_UPDATE_COMMAND` to this pin step, so when
pi.dev reports a newer release, `pi update` inside Pi should re-pin the checkout
and the next `bin/graal-pi` should build it. That path has not run yet: 1.7.0
is the newest release.

## Tests

`scripts/test.sh` builds with mlnix and runs `node --test` on the built
GraalNode. Like upstream Pi's `test.sh`, it starts from an empty environment
with a temporary HOME, no API keys and `PI_OFFLINE=1`. Reports go to the
console (spec) and `.out/junit.xml`.

The suites drive Pi's real CLI and SDK:

- `print`: print mode against `harness/fake-openai.mjs`, a scripted
  OpenAI-compatible endpoint that streams server-sent events, so each run goes
  through Pi's real provider, SSE parsing and tool-call assembly. Covers the
  write/read/edit/bash loop, parallel tool calls, tool errors fed back to the
  model, `--tools`, `AGENTS.md` context, provider errors and exit codes.
- `json`: the documented `--mode json` event stream (lifecycle, tool and
  streaming events; the text deltas rebuild the final message).
- `rpc`: `--mode rpc` as an embedding client uses it: prompts, tool use,
  state, a second turn with history, parse errors, orderly shutdown. Records
  are split on LF only, as upstream's RPC docs require.
- `session`: a session written by one process is continued by the next.
- `tui`: interactive mode in a real pseudo-terminal, driven by macOS's own
  `/usr/bin/expect` (`harness/tui.exp`; BSD `script` rejects Node's stdio,
  which is a socket). The UI draws, a typed prompt reaches the model, the
  streamed answer is drawn, and Ctrl+D exits with status 0.
- `sdk`: Pi's `Agent` in-process with pi-ai's faux provider, the test double
  upstream's own agent tests use.
- `runtime`: the runner is GraalJS (`Graal.versionGraalVM`); GraalNode meets
  Pi's engine range; runtime, closure and launcher are store paths; GraalNode
  and mlnix link only the OS (read from the Mach-O load commands, since
  `otool` is a Command Line Tools shim); WebAssembly and pi-tui's N-API addon
  work; the closure matches the lockfile.
- `live` (opt-in): two real model calls, a plain answer and a turn in which
  the model has to use Pi's write tool. For example
  `GRAAL_PI_LIVE_MODEL=nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning GRAAL_PI_LIVE_ENV=NVIDIA_API_KEY scripts/test.sh`.
  Only the variables named in `GRAAL_PI_LIVE_ENV` reach Pi. CI's `live` job
  runs these when the repository secret `NVIDIA_API_KEY` exists.

### A stock Mac, simulated

`scripts/spartan.sh` runs the whole build and the suite under a
`sandbox-exec` profile that makes `/opt` (Homebrew, MacPorts), `/usr/local`,
`/nix`, `/Library/Developer`, Xcode and per-user toolchains (`~/.local`,
`~/.nvm`, `~/.pyenv`, `~/.sdkman`, `~/.cargo`, `~/.bun`, ...) unreadable and
unrunnable. It also blocks every `/usr/bin` developer shim (git, python3,
clang, make, otool, ...) and the "install Command Line Tools" service. The
build starts from an empty mlnix store. The script checks that the profile
holds before it builds: `/opt/homebrew` must be invisible and `git` must fail.

CI (`.github/workflows/ci.yml`) runs `bootstrap.sh` and `scripts/spartan.sh`
on GitHub's arm64 macOS runners. A weekly canary job pins Pi's latest release
and runs the same suite, which shows when a new Pi or GraalJS release breaks
on GraalNode.

## Limits

- The pinned mlnix binary is for arm64 macOS only. `nix/graalnode.nix` also
  pins GraalNode for x86_64 and aarch64 Linux, but no Linux mlnix is shipped
  here and the Linux path is untested. Oracle publishes no GraalNode 24 for
  Intel Macs.
- The store is `~/.mlnix/store`, not `/nix/store`. A stock Mac has no `/nix`,
  and creating it needs root. Store paths differ from Nix's, which does not
  matter here because nothing comes from a binary cache.
- `sandbox-exec` simulates a stock Mac on a developer machine; it is not a
  security boundary. CI runners start with Homebrew installed, and the profile
  hides it in the same way.

## Licenses

This repository: MIT (`LICENSE`). Pi: MIT. GraalVM Community Edition:
downloaded from Oracle's GitHub releases at build time, not redistributed here.
mlnix: LGPL-2.1. The binary in release `mlnix-909ccde` was built from a
`git stash` of mlir-nix whose compiled sources are identical to public commit
[909ccde](https://github.com/jnorthrup/mlir-nix/commit/909ccde); that source
is attached to the release.
