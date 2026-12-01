// Sessions: Pi persists a JSONL transcript and continues it in a later process.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startFakeOpenAI, text } from "../harness/fake-openai.mjs";
import { runPi, sandbox, useFakeModel } from "../harness/pi.mjs";

const walk = (dir) =>
	readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? walk(p) : [p];
	});

test("a session written by one run is continued by the next (--continue)", async (t) => {
	const model = await startFakeOpenAI([text("The codeword is GRAAL-7."), text("You told me nothing; I said GRAAL-7.")]);
	t.after(() => model.close());
	const dirs = sandbox(t);
	const args = useFakeModel(dirs, model);
	const sessions = join(dirs.root, "sessions");

	const first = await runPi(dirs, [...args, "--session-dir", sessions, "-p", "Remember a codeword"]);
	assert.equal(first.code, 0, first.stderr);
	const files = walk(sessions).filter((f) => f.endsWith(".jsonl"));
	assert.equal(files.length, 1, `session files: ${files}`);
	const header = JSON.parse(readFileSync(files[0], "utf8").split("\n")[0]);
	assert.equal(header.type, "session");
	assert.equal(header.cwd, dirs.work);

	const second = await runPi(dirs, [...args, "--session-dir", sessions, "--continue", "-p", "What was the codeword?"]);
	assert.equal(second.code, 0, second.stderr);
	const history = model.requests[1].body.messages;
	assert.deepEqual(
		history.filter((m) => m.role !== "system").map((m) => m.role),
		["user", "assistant", "user"],
	);
	assert.match(JSON.stringify(history), /GRAAL-7/);
	assert.equal(walk(sessions).filter((f) => f.endsWith(".jsonl")).length, 1, "continued, not a new session");
});
