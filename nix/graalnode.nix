# GraalJS's Node.js 24 runtime (GraalVM Community, native standalone).
# Pins: https://github.com/oracle/graaljs/releases/tag/graal-25.6.5.1; each sha256
# is the .sha256 file Oracle publishes beside the archive.
#
# Only the runtime is kept: bin/node, lib/ and the licenses. The archive's npm,
# npx and C headers are dropped, so nothing in this tree can install packages
# behind mlnix's back.
{ lib }:
let
  version = "25.6.5.1";
  pins = {
    aarch64-darwin = { os = "macos-aarch64"; sha256 = "da68016f1098ee82f54ba3daf6b201ab6596e2c242ec05aa07a7154764e1c823"; };
    x86_64-linux = { os = "linux-amd64"; sha256 = "b8b2a8ca1a879452c52db82b2411869d4307f9c5aba03a9eff41226608e04b1d"; };
    aarch64-linux = { os = "linux-aarch64"; sha256 = "3609f95ee009a52e8d036a3478ff8a435ba2e8128f72d24a2847c449aa55a6c1"; };
  };
  pin = pins.${lib.system} or (throw "graalnode: no GraalNode 24 archive is pinned for ${lib.system}");
  file = "graalnode24-community-${version}-${pin.os}.tar.gz";
  src = lib.fetch {
    url = "https://github.com/oracle/graaljs/releases/download/graal-${version}/${file}";
    name = file;
    inherit (pin) sha256;
  };
in
lib.run "graalnode24-community-${version}" { inherit src; } ''
  mkdir -p "$out"
  tar -xzf "$src" -C "$out" --strip-components=1
  rm -rf "$out/npm" "$out/include" "$out/bin/npm" "$out/bin/npx"
  test -x "$out/bin/node"
''
