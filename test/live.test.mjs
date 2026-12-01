// Opt-in: real model calls through graal-pi. Skipped unless the runner sets
// GRAAL_PI_LIVE_MODEL (e.g. nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning)
// and passes the provider's key through GRAAL_PI_LIVE_ENV (scripts/test.sh);
// never part of the default run.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runPi, sandbox } from "../harness/pi.mjs";

const live = process.env.GRAAL_PI_LIVE_MODEL;
const skip = !live && "set GRAAL_PI_LIVE_MODEL to run";
const env = () =>
	Object.fromEntries(
		(process.env.GRAAL_PI_LIVE_ENV ?? "")
			.split(",")
			.filter((k) => k && process.env[k])
			.map((k) => [k, process.env[k]]),
	);
const shown = (r) => `exit ${r.code}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;

test("live: a real model answers through graal-pi", { skip }, async (t) => {
	const r = await runPi(sandbox(t), ["--model", live, "--no-session", "--no-tools", "-p", "Reply with exactly this text and nothing else: graal-pi ok"], {
		env: env(),
		timeout: 180_000,
	});
	assert.equal(r.code, 0, shown(r));
	assert.match(r.stdout, /graal-pi ok/i, shown(r));
});

test("live: a real model drives Pi's write tool", { skip }, async (t) => {
	const dirs = sandbox(t);
	const r = await runPi(
		dirs,
		[
			"--model",
			live,
			"--no-session",
			"--tools",
			"write,read",
			"-p",
			"Use the write tool to create the file proof.txt in the current directory. Its entire content must be the single word graal. Then reply with the word done.",
		],
		{ env: env(), timeout: 240_000 },
	);
	assert.equal(r.code, 0, shown(r));
	const proof = join(dirs.work, "proof.txt");
	assert.ok(existsSync(proof), `no proof.txt\n${shown(r)}`);
	assert.equal(readFileSync(proof, "utf8").trim(), "graal");
});
