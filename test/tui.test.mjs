// Interactive mode: Pi's terminal UI on GraalNode in a real pseudo-terminal,
// driven by macOS's own /usr/bin/expect (harness/tui.exp).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { startFakeOpenAI, text } from "../harness/fake-openai.mjs";
import { GRAAL_PI, piEnv, sandbox, useFakeModel } from "../harness/pi.mjs";

const EXPECT = "/usr/bin/expect";
const driver = fileURLToPath(new URL("../harness/tui.exp", import.meta.url));

test("tui: the interactive UI draws, sends a typed prompt, renders the streamed answer, exits on Ctrl+D", { skip: !existsSync(EXPECT) && "no /usr/bin/expect" }, async (t) => {
	const model = await startFakeOpenAI([text("TUI-ANSWER-7 arrived.")]);
	t.after(() => model.close());
	const dirs = sandbox(t);
	const args = useFakeModel(dirs, model);
	// --no-approve: skip the trust dialog for the scratch project folder.
	const child = spawn(EXPECT, [driver, "TUI-ANSWER-7", GRAAL_PI, ...args, "--no-session", "--no-approve"], {
		cwd: dirs.work,
		env: { ...piEnv(dirs), TERM: "xterm-256color" },
		stdio: ["ignore", "pipe", "pipe"],
	});
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
	child.stderr.setEncoding("utf8").on("data", (d) => (out += d));
	const code = await new Promise((resolve) => child.on("close", resolve));
	assert.equal(code, 0, out);
	assert.match(out, /tui: ok, exit 0/);
	assert.equal(model.requests.length, 1);
	assert.deepEqual(model.requests[0].body.messages.at(-1), { role: "user", content: [{ type: "text", text: "Say hi" }] });
});
