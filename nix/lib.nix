# Plain builtins only: no nixpkgs, no stdenv, no package manager but mlnix.
# Builders are the host's own /bin/sh with the stock system tools (/usr/bin/tar,
# /usr/bin/gzip, ...); fetching is mlnix's builtin:fetchurl (<nix/fetchurl.nix>).
{ system ? builtins.currentSystem }:
rec {
  inherit system;

  isDarwin = builtins.match ".*-darwin" system != null;

  # Stock macOS (and any Linux) directories; never Homebrew, MacPorts or /usr/local.
  hostPath = "/usr/bin:/bin:/usr/sbin:/sbin";

  # A fixed-output download. Give exactly one of sha256 (hex, as upstream
  # publishes it) or hash (SRI, e.g. an npm lockfile's integrity).
  fetch = { url, name, sha256 ? null, hash ? null }:
    import <nix/fetchurl.nix> ({ inherit url name; }
      // (if hash != null then { inherit hash; } else { inherit sha256; }));

  # A derivation whose builder is /bin/sh running SCRIPT under `set -eu`.
  run = name: env: script:
    derivation ({
      inherit name system;
      builder = "/bin/sh";
      args = [ "-eu" "-c" script ];
      PATH = hostPath;
    } // env);

  # Store path names allow [A-Za-z0-9+-._?=] only.
  storeName = s: builtins.replaceStrings [ "@" "/" ] [ "" "-" ] s;

  concatMapLines = f: xs: builtins.concatStringsSep "\n" (map f xs);
}
