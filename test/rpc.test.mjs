// --mode rpc: Pi as an embedded agent behind a JSONL protocol (upstream docs/rpc.md).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startFakeOpenAI, text, toolCall } from "../harness/fake-openai.mjs";
import { sandbox, startRpc, useFakeModel } from "../harness/pi.mjs";

test("rpc: prompt, tool use, state, a follow-up turn with history, parse errors, orderly shutdown", async (t) => {
	const model = await startFakeOpenAI([
		toolCall("write", { path: "rpc.txt", content: "from rpc\n" }),
		text("Wrote rpc.txt."),
		(body) => text(`You said ${body.messages.filter((m) => m.role === "user").length} things.`),
	]);
	t.after(() => model.close());
	const dirs = sandbox(t);
	const rpc = startRpc(dirs, [...useFakeModel(dirs, model), "--no-session"]);
	t.after(() => rpc.close());

	const state = await rpc.send({ type: "get_state" });
	assert.equal(state.success, true, JSON.stringify(state));
	assert.equal(state.command, "get_state");

	const settled = () => rpc.events.filter((e) => e.type === "agent_settled").length;
	const accepted = await rpc.send({ type: "prompt", message: "write a file" });
	assert.equal(accepted.success, true, JSON.stringify(accepted));
	assert.equal(accepted.data.disposition, "started");
	await rpc.waitFor(() => settled() >= 1);
	assert.equal(readFileSync(join(dirs.work, "rpc.txt"), "utf8"), "from rpc\n");
	assert.ok(rpc.events.some((e) => e.type === "tool_execution_end" && e.toolName === "write" && e.isError === false));

	const second = await rpc.send({ type: "prompt", message: "how many prompts so far?" });
	assert.equal(second.success, true);
	await rpc.waitFor(() => settled() >= 2);
	// The follow-up request carries the whole conversation, tool round included.
	const last = model.requests.at(-1).body.messages;
	assert.equal(last.filter((m) => m.role === "user").length, 2);
	assert.ok(last.some((m) => m.role === "tool"));

	const messages = await rpc.send({ type: "get_messages" });
	assert.equal(messages.success, true);
	assert.match(JSON.stringify(messages.data), /You said 2 things\./);

	rpc.child.stdin.write("{not json\n");
	const parse = await rpc.waitFor((e) => e.type === "response" && e.command === "parse");
	assert.equal(parse.success, false);

	const exit = new Promise((resolve) => rpc.child.once("close", resolve));
	rpc.child.stdin.end();
	assert.equal(await exit, 0, rpc.stderr());
});
