# bin/graal-pi: Pi's CLI on GraalNode. The script names its runtime and its
# node_modules by store path, so it needs nothing from PATH (no `node` there).
{ lib, graalnode, pi, piVersion }:
let
  cli = "${pi}/lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js";
in
lib.run "graal-pi-${piVersion}" { inherit graalnode pi cli; runtime = graalnode.name; inherit piVersion; } ''
  test -f "$cli"
  mkdir -p "$out/bin"
  {
    echo '#!/bin/sh'
    echo "# Pi $piVersion on $runtime, assembled by mlnix."
    echo "exec \"$graalnode/bin/node\" \"$cli\" \"\$@\""
  } > "$out/bin/graal-pi"
  chmod 0555 "$out/bin/graal-pi"
  ln -s "$graalnode/bin/node" "$out/bin/graalnode"
''
