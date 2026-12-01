# graaljs-pi: the Pi coding agent on GraalJS's Node.js runtime, with every
# package fetched and assembled by mlnix (no nixpkgs, no npm, no Homebrew).
#
#   mlnix build -A graal-pi        the launcher: bin/graal-pi
#   mlnix build -A graalnode       GraalNode 24 (GraalVM Community)
#   mlnix build -A pi              Pi's pinned node_modules closure
{ system ? builtins.currentSystem }:
let
  lib = import ./nix/lib.nix { inherit system; };
  piLock = ./pins/pi-install-lock/package-lock.json;
  piVersion = (builtins.fromJSON (builtins.readFile piLock)).version;
in
rec {
  graalnode = import ./nix/graalnode.nix { inherit lib; };

  # The lockfile Pi's own installer uses (upstream packages/coding-agent/install-lock),
  # with the integrity of Pi's own packages filled in by tools/pin-pi.mjs.
  pi = import ./nix/npm-lock.nix {
    inherit lib;
    name = "pi-coding-agent-${piVersion}";
    lockfile = piLock;
  };

  graal-pi = import ./nix/graal-pi.nix { inherit lib graalnode pi piVersion; };

  default = graal-pi;
}
