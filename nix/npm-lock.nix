# node_modules from an npm lockfile (v2/v3), without npm: one fixed-output
# fetch per package, checked against the lockfile's own integrity (sha512 SRI),
# unpacked with the host's tar at the lockfile's node_modules path. Install
# scripts never run (upstream Pi installs with --ignore-scripts too).
{ lib, name, lockfile }:
let
  lock = builtins.fromJSON (builtins.readFile lockfile);
  keys = builtins.filter (k: k != "") (builtins.attrNames lock.packages);
  entry = k: lock.packages.${k};

  # "node_modules/a/node_modules/@s/b" -> "@s/b"
  pkgName = k:
    let parts = builtins.split "node_modules/" k;
    in builtins.elemAt parts (builtins.length parts - 1);

  npmOs = if lib.isDarwin then "darwin" else "linux";
  npmCpu = if builtins.match "aarch64-.*" lib.system != null then "arm64" else "x64";
  # npm's os/cpu lists: plain names allow, "!name" forbids.
  allows = list: v:
    let negs = builtins.filter (x: builtins.substring 0 1 x == "!") list;
    in if negs != [ ] then !(builtins.elem "!${v}" list) else builtins.elem v list;

  wanted = k:
    let e = entry k; in
    !(e.dev or false) && !(e.link or false) && e ? resolved
    && (!(e ? os) || allows e.os npmOs)
    && (!(e ? cpu) || allows e.cpu npmCpu);

  installed = builtins.filter wanted keys;

  tarball = k:
    let e = entry k; in
    lib.fetch {
      url = e.resolved;
      hash = e.integrity;
      name = lib.storeName "${pkgName k}-${e.version}.tgz";
    };
in
lib.run name {
  manifest = lib.concatMapLines (k: "${k} ${tarball k}") installed;
  passthru_count = toString (builtins.length installed);
} ''
  mkdir -p "$out/lib"
  n=0
  while read -r key tgz; do
    mkdir -p "$out/lib/$key"
    tar -xzf "$tgz" -C "$out/lib/$key" --strip-components=1
    n=$((n + 1))
  done <<EOF
  $manifest
  EOF
  test "$n" = "$passthru_count"
''
