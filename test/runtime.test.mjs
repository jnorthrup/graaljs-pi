// The runtime under the harness: GraalJS (not V8), from the mlnix store, linked
// against nothing but the OS, with what Pi needs from Node (WebAssembly, N-API).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { foreignDylibs, machoLinks } from "../harness/macho.mjs";
import { GRAAL_PI } from "../harness/pi.mjs";

const GRAAL_NODE = process.env.GRAAL_NODE;
const NODE_MODULES = process.env.GRAAL_PI_NODE_MODULES;
const STORE = process.env.NIX_STORE_DIR;
const MLNIX = process.env.MLNIX;
const darwin = process.platform === "darwin";

const node = (...args) => execFileSync(GRAAL_NODE, args, { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } }).trim();

test("the test runner itself is GraalNode", () => {
	assert.equal(typeof Graal, "object", "globalThis.Graal exists only on GraalJS");
	assert.equal(realpathSync(process.execPath), realpathSync(GRAAL_NODE));
});

test("GraalNode identifies as GraalVM and meets Pi's engine range (node >= 22.19)", () => {
	const info = JSON.parse(node("-p", "JSON.stringify({graal: Graal.versionGraalVM, runtime: Graal.isGraalRuntime(), node: process.versions.node})"));
	assert.match(info.graal, /^\d+\.\d+\.\d+/);
	assert.equal(info.runtime, true);
	const [major, minor] = info.node.split(".").map(Number);
	assert.ok(major > 22 || (major === 22 && minor >= 19), `node ${info.node} < 22.19`);
	const engines = JSON.parse(readFileSync(join(NODE_MODULES, "@earendil-works/pi-coding-agent/package.json"), "utf8")).engines;
	assert.equal(engines.node, ">=22.19.0", "Pi raised its engine floor; re-check GraalNode's Node version");
});

test("runtime, closure and launcher all live in the mlnix store", { skip: !STORE && "NIX_STORE_DIR unset" }, () => {
	for (const p of [GRAAL_NODE, NODE_MODULES, GRAAL_PI]) assert.ok(realpathSync(p).startsWith(`${STORE}/`), `${p} is outside ${STORE}`);
	const launcher = readFileSync(realpathSync(GRAAL_PI), "utf8");
	const exec = launcher.split("\n").find((l) => l.startsWith("exec "));
	assert.ok(exec, "launcher has an exec line");
	// Both the runtime and the CLI are absolute store paths: nothing is looked up on PATH.
	const paths = [...exec.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((p) => p.startsWith("/"));
	assert.equal(paths.length, 2, exec);
	for (const p of paths) assert.ok(p.startsWith(`${STORE}/`), `${p} is not a store path`);
});

test("GraalNode links only the operating system (no Homebrew, no toolchain)", { skip: !darwin && "Mach-O check is macOS-only" }, () => {
	const { dylibs, rpaths } = machoLinks(realpathSync(GRAAL_NODE));
	assert.ok(dylibs.includes("/usr/lib/libSystem.B.dylib"), dylibs.join(" "));
	assert.deepEqual(foreignDylibs(realpathSync(GRAAL_NODE)), []);
	// @rpath resolves inside the runtime's own tree, never to a system-wide prefix.
	for (const r of rpaths) assert.match(r, /^@(loader|executable)_path\//, `rpath ${r}`);
});

test("mlnix, the only package manager, links only the operating system", { skip: !(darwin && MLNIX) && "MLNIX unset or not macOS" }, () => {
	const { dylibs } = machoLinks(realpathSync(MLNIX));
	assert.ok(dylibs.length > 0);
	assert.deepEqual(foreignDylibs(realpathSync(MLNIX)), [], `mlnix at ${MLNIX} links ${dylibs.join(" ")}`);
});

test("WebAssembly works (Pi's undici, quickjs-wasi and photon depend on it)", async () => {
	// (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
	const add = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
	const { instance } = await WebAssembly.instantiate(add);
	assert.equal(instance.exports.add(40, 2), 42);
	const quickjs = readFileSync(join(NODE_MODULES, "quickjs-wasi/quickjs.wasm"));
	assert.ok(WebAssembly.validate(quickjs), "quickjs.wasm validates");
	await WebAssembly.compile(quickjs);
});

test("pi-tui's prebuilt N-API addon loads", { skip: !(darwin && process.arch === "arm64") && "darwin-arm64 prebuild only" }, () => {
	const m = { exports: {} };
	process.dlopen(m, join(NODE_MODULES, "@earendil-works/pi-tui/native/darwin/prebuilds/darwin-arm64/darwin-platform.node"));
	assert.equal(typeof m.exports.isModifierPressed, "function");
});

test("the closure is exactly the pinned lockfile, with no install scripts' leftovers", () => {
	const lock = JSON.parse(readFileSync(new URL("../pins/pi-install-lock/package-lock.json", import.meta.url), "utf8"));
	for (const [key, entry] of Object.entries(lock.packages)) {
		if (key === "") continue;
		const pkg = JSON.parse(readFileSync(join(NODE_MODULES, "..", key, "package.json"), "utf8"));
		assert.equal(pkg.version, entry.version, key);
	}
	// npm would have created .bin links and .package-lock.json; mlnix creates neither.
	const top = readdirSync(NODE_MODULES);
	assert.ok(!top.includes(".bin") && !top.includes(".package-lock.json"));
	assert.ok(statSync(join(NODE_MODULES, "@earendil-works/pi-coding-agent/dist/bundle/cli.js")).isFile());
});
