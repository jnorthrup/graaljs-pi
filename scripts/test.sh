#!/bin/sh
# Build graal-pi with mlnix, then run the suite on that same GraalNode, isolated
# the way upstream Pi's test.sh isolates Pi: an empty environment, a temporary
# HOME and TMPDIR, no API keys, PATH limited to the operating system's own tools.
#
#   scripts/test.sh                  build (cached) + test
#   MLNIX=/path/to/mlnix             which mlnix to use (default: ~/.mlnix/bin/mlnix, then PATH)
#   NIX_STORE_DIR / MLNIX_STATE_DIR  store and state (default: ~/.mlnix/store, ~/.mlnix/var)
#   GRAAL_PI_OUT=DIR                 build links and junit.xml (default: .out in the checkout)
#   GRAAL_PI_LIVE_MODEL=provider/id  also run test/live.test.mjs against a real model, passing
#   GRAAL_PI_LIVE_ENV=VAR[,VAR]      only these variables (the provider's key) through
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
MLNIX_HOME=${MLNIX_HOME:-$HOME/.mlnix}
if [ -z "${MLNIX:-}" ]; then
	if [ -x "$MLNIX_HOME/bin/mlnix" ]; then MLNIX=$MLNIX_HOME/bin/mlnix
	else MLNIX=$(command -v mlnix || true); fi
fi
[ -n "$MLNIX" ] && [ -x "$MLNIX" ] || { echo "test.sh: no mlnix; run ./bootstrap.sh or set MLNIX" >&2; exit 1; }
store=${NIX_STORE_DIR:-$MLNIX_HOME/store}
state=${MLNIX_STATE_DIR:-$MLNIX_HOME/var}
out=${GRAAL_PI_OUT:-$here/.out}
mkdir -p "$(dirname "$store")" "$out"

t0=$(date +%s)
for attr in graalnode pi graal-pi; do
	# A failed download leaves the finished fetches in the store, so a retry
	# resumes; a hash mismatch fails every attempt and is reported below.
	attempt=1
	until env -i HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin NIX_STORE_DIR="$store" MLNIX_STATE_DIR="$state" \
		"$MLNIX" build "$here/default.nix" -A "$attr" -o "$out/$attr" > "$out/build-$attr.log" 2>&1; do
		if [ $attempt -ge 3 ] || grep -q 'hash mismatch' "$out/build-$attr.log"; then
			echo "test.sh: mlnix build -A $attr failed:" >&2; tail -20 "$out/build-$attr.log" >&2; exit 1
		fi
		echo "test.sh: mlnix build -A $attr failed (attempt $attempt): $(grep -m1 -E 'error|unable' "$out/build-$attr.log"); retrying" >&2
		attempt=$((attempt + 1))
		sleep 5
	done
done
echo "mlnix built graal-pi in $(( $(date +%s) - t0 )) s: $(readlink "$out/graal-pi")"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/graal-pi-test.XXXXXX")
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT INT TERM
mkdir -p "$tmp/home"

# Assemble the child's environment from nothing.
set -- HOME="$tmp/home" TMPDIR="$tmp" PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=C LC_ALL=C TZ=UTC \
	NIX_STORE_DIR="$store" MLNIX="$MLNIX" GRAAL_PI="$out/graal-pi/bin/graal-pi" GRAAL_NODE="$out/graalnode/bin/node" \
	GRAAL_PI_NODE_MODULES="$out/pi/lib/node_modules" GRAAL_PI_TEST_TMP="$tmp"
if [ -n "${GRAAL_PI_LIVE_MODEL:-}" ]; then
	set -- "$@" GRAAL_PI_LIVE_MODEL="$GRAAL_PI_LIVE_MODEL" GRAAL_PI_LIVE_ENV="${GRAAL_PI_LIVE_ENV:-}"
	for v in $(echo "${GRAAL_PI_LIVE_ENV:-}" | tr ',' ' '); do
		eval "val=\${$v:-}"
		[ -n "$val" ] && set -- "$@" "$v=$val"
	done
fi
for v in CI GITHUB_ACTIONS; do
	eval "val=\${$v:-}"
	[ -n "$val" ] && set -- "$@" "$v=$val"
done

cd "$here"
env -i "$@" "$out/graalnode/bin/node" --test --test-concurrency="${GRAAL_PI_TEST_CONCURRENCY:-4}" \
	--test-reporter=spec --test-reporter-destination=stdout \
	--test-reporter=junit --test-reporter-destination="$out/junit.xml" \
	test/*.test.mjs
