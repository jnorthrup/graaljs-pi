// --mode json: the JSONL event stream documented in upstream docs/json.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startFakeOpenAI, text, toolCall } from "../harness/fake-openai.mjs";
import { jsonLines, runPi, sandbox, useFakeModel } from "../harness/pi.mjs";

test("json mode emits the documented lifecycle, tool and streaming events", async (t) => {
	const model = await startFakeOpenAI([toolCall("bash", { command: "echo graal" }), text("The shell said graal.")]);
	t.after(() => model.close());
	const dirs = sandbox(t);
	const r = await runPi(dirs, [...useFakeModel(dirs, model), "--no-session", "--mode", "json", "run echo"]);
	assert.equal(r.code, 0, r.stderr);
	const events = jsonLines(r.stdout);
	const types = events.map((e) => e.type);

	for (const ty of ["agent_start", "turn_start", "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_end", "turn_end", "agent_end"]) {
		assert.ok(types.includes(ty), `missing ${ty} in ${types.join(",")}`);
	}
	assert.ok(types.indexOf("agent_start") < types.indexOf("tool_execution_start"));
	assert.ok(types.indexOf("tool_execution_start") < types.indexOf("tool_execution_end"));
	assert.ok(types.lastIndexOf("agent_end") > types.lastIndexOf("tool_execution_end"));
	assert.equal(types.filter((x) => x === "turn_start").length, 2, "one turn for the tool call, one for the answer");

	const start = events.find((e) => e.type === "tool_execution_start");
	const end = events.find((e) => e.type === "tool_execution_end");
	assert.equal(start.toolName, "bash");
	assert.deepEqual(start.args, { command: "echo graal" });
	assert.equal(end.toolCallId, start.toolCallId);
	assert.equal(end.isError, false);
	assert.match(JSON.stringify(end.result), /graal/);
	assert.equal(typeof end.durationMs, "number");

	// The streamed text deltas reconstruct the authoritative final message.
	const deltas = events
		.filter((e) => e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta")
		.map((e) => e.assistantMessageEvent.delta)
		.join("");
	const final = events.filter((e) => e.type === "message_end" && e.message.role === "assistant").at(-1);
	const finalText = final.message.content.filter((c) => c.type === "text").map((c) => c.text).join("");
	assert.equal(finalText, "The shell said graal.");
	assert.ok(deltas.endsWith(finalText), `deltas ${JSON.stringify(deltas)}`);

	// The tool call streamed as deltas too, ending with the complete call.
	const tcEnd = events.find((e) => e.type === "message_update" && e.assistantMessageEvent?.type === "toolcall_end");
	assert.equal(tcEnd.assistantMessageEvent.toolCall.name, "bash");
});
