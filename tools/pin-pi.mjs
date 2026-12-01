#!/usr/bin/env node
// Pin a Pi release for mlnix: copy upstream's installer lockfile
// (packages/coding-agent/install-lock at tag v<version>) into pins/, and fill
// the integrity hashes it leaves out for Pi's own packages (upstream writes the
// lock before those are published) from the npm registry.
//
//   graalnode tools/pin-pi.mjs [VERSION]     default: npm's `latest` for pi-coding-agent
//
// Runs on GraalNode (or any Node >= 22) with built-ins only.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = "earendil-works/pi";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "pins", "pi-install-lock");

async function get(url, as = "json") {
	const res = await fetch(url, { headers: { "user-agent": "graaljs-pi-pin" } });
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	return as === "json" ? res.json() : res.text();
}

const nameOf = (key, entry) => entry.name ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);

async function main() {
	let version = process.argv[2];
	// "Latest" is what installs get: the npm dist-tag (no API rate limit, unlike api.github.com).
	if (!version) version = (await get("https://registry.npmjs.org/-/package/@earendil-works%2Fpi-coding-agent/dist-tags")).latest;
	const raw = (f) => `https://raw.githubusercontent.com/${repo}/v${version}/packages/coding-agent/install-lock/${f}`;
	const manifestText = await get(raw("package.json"), "text");
	const lock = await get(raw("package-lock.json"));
	if (lock.version !== version) throw new Error(`lockfile is for ${lock.version}, not ${version}`);

	let filled = 0;
	for (const [key, entry] of Object.entries(lock.packages)) {
		if (key === "") continue;
		const name = nameOf(key, entry);
		if (!entry.resolved?.startsWith("https://registry.npmjs.org/")) throw new Error(`${key}: unexpected source ${entry.resolved}`);
		if (entry.integrity) continue;
		const meta = await get(`https://registry.npmjs.org/${name.replace("/", "%2F")}/${entry.version}`);
		if (meta.dist.tarball !== entry.resolved) throw new Error(`${key}: registry tarball ${meta.dist.tarball} != ${entry.resolved}`);
		if (!meta.dist.integrity?.startsWith("sha512-")) throw new Error(`${key}: no sha512 integrity in the registry`);
		entry.integrity = meta.dist.integrity;
		filled++;
	}
	mkdirSync(outDir, { recursive: true });
	writeFileSync(join(outDir, "package.json"), manifestText);
	writeFileSync(join(outDir, "package-lock.json"), `${JSON.stringify(lock, null, "\t")}\n`);
	const count = Object.keys(lock.packages).length - 1;
	console.log(`pinned Pi ${version}: ${count} packages, ${filled} integrity hashes filled from registry.npmjs.org`);
}

main().catch((e) => {
	console.error(`pin-pi: ${e.message}`);
	process.exit(1);
});
