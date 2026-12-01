#!/bin/sh
# Install graaljs-pi's one package manager, mlnix, on a stock Mac: a pinned
# arm64 macOS binary that links only the operating system (/usr/lib's libSystem,
# libc++ and libz), checked against its SHA-256 before it is installed.
#
#   ./bootstrap.sh            installs ~/.mlnix/bin/mlnix (MLNIX_HOME overrides ~/.mlnix)
#
# Needs only what every Mac has: /bin/sh, curl, gunzip and shasum (or openssl).
# The binary is mlir-nix built for macOS on Linux; its source is public commit
# 909ccde of https://github.com/jnorthrup/mlir-nix and is attached to the same release.
set -eu
release=https://github.com/jnorthrup/graaljs-pi/releases/download/mlnix-909ccde
asset=mlnix-aarch64-darwin.gz
sha256=b8a641b4820aca74c4f1eb73f3668f9f56c84c1ab10b550c95fa619294e74186

MLNIX_HOME=${MLNIX_HOME:-$HOME/.mlnix}
case "$(uname -s)-$(uname -m)" in
Darwin-arm64) ;;
*) echo "bootstrap: the pinned mlnix is built for arm64 macOS, not $(uname -s)-$(uname -m)" >&2; exit 2 ;;
esac

sum() {
	if [ -x /usr/bin/shasum ]; then /usr/bin/shasum -a 256 "$1" | cut -d' ' -f1
	else /usr/bin/openssl dgst -sha256 -r "$1" | cut -d' ' -f1; fi
}

bin=$MLNIX_HOME/bin/mlnix
if [ -x "$bin" ] && [ "$(sum "$bin")" = "$sha256" ]; then
	echo "bootstrap: $bin is already the pinned mlnix"
else
	mkdir -p "$MLNIX_HOME/bin"
	tmp=$MLNIX_HOME/bin/.mlnix.$$
	trap 'rm -f "$tmp"' EXIT INT TERM
	# Retry the whole download: release CDNs sometimes answer with statuses that
	# curl's own --retry does not treat as transient. The checksum decides.
	got=
	for attempt in 1 2 3 4 5; do
		if /usr/bin/curl -fsSL --retry 3 --retry-all-errors "$release/$asset" | /usr/bin/gunzip > "$tmp" 2>/dev/null; then
			got=$(sum "$tmp")
			[ "$got" = "$sha256" ] && break
		fi
		[ $attempt = 5 ] && break
		echo "bootstrap: download attempt $attempt failed${got:+ (SHA-256 $got)}; retrying" >&2
		sleep $((attempt * 3))
	done
	[ "$got" = "$sha256" ] || { echo "bootstrap: could not download $asset with SHA-256 $sha256" >&2; exit 1; }
	chmod 0755 "$tmp"
	mv "$tmp" "$bin"
	echo "bootstrap: installed $bin"
fi
"$bin" --version
