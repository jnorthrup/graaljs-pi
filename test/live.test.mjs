// Opt-in: one real model call through graal-pi. Skipped unless the runner sets
// GRAAL_PI_LIVE_MODEL (e.g. anthropic/claude-haiku-4-5) and passes the provider's
// key through GRAAL_PI_LIVE_ENV (scripts/test.sh); never runs in default CI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runPi, sandbox } from "../harness/pi.mjs";

const live = process.env.GRAAL_PI_LIVE_MODEL;
const passEnv = (process.env.GRAAL_PI_LIVE_ENV ?? "").split(",").filter(Boolean);

test("live: a real model answers through graal-pi", { skip: !live && "set GRAAL_PI_LIVE_MODEL to run" }, async (t) => {
	const env = Object.fromEntries(passEnv.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
	const r = await runPi(sandbox(t), ["--model", live, "--no-session", "--no-tools", "-p", "Reply with exactly this text and nothing else: graal-pi ok"], {
		env,
		timeout: 180_000,
	});
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, /graal-pi ok/i);
});
