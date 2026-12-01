// Pi's command line on GraalNode: print mode against a scripted model, through
// Pi's real openai-completions provider, SSE streaming and built-in tools.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { httpError, startFakeOpenAI, text, toolCall, toolCalls } from "../harness/fake-openai.mjs";
import { runPi, sandbox, useFakeModel } from "../harness/pi.mjs";

const pinned = JSON.parse(readFileSync(new URL("../pins/pi-install-lock/package-lock.json", import.meta.url), "utf8")).version;

async function withModel(t, script) {
	const model = await startFakeOpenAI(script);
	t.after(() => model.close());
	const dirs = sandbox(t);
	return { model, dirs, args: useFakeModel(dirs, model) };
}

const toolResults = (request) => request.body.messages.filter((m) => m.role === "tool");
const resultText = (m) => (typeof m.content === "string" ? m.content : m.content.map((c) => c.text ?? "").join(""));

test("--version is the pinned release", async (t) => {
	const r = await runPi(sandbox(t), ["--version"]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout.trim(), pinned);
});

test("--help documents the automation modes", async (t) => {
	const r = await runPi(sandbox(t), ["--help"]);
	assert.equal(r.code, 0, r.stderr);
	for (const s of ["--print", "--mode", "rpc", "--no-session", "--tools"]) assert.ok(r.stdout.includes(s), s);
});

test("without a model, print mode fails with guidance instead of hanging", async (t) => {
	const r = await runPi(sandbox(t), ["--no-session", "-p", "hi"], { timeout: 60_000 });
	assert.notEqual(r.code, 0);
	assert.match(r.stdout + r.stderr, /model/i);
});

test("print mode streams a text answer from the model", async (t) => {
	const { model, dirs, args } = await withModel(t, [text("Hello from the fake model.")]);
	const r = await runPi(dirs, [...args, "--no-session", "-p", "Say hello"]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout.trim(), "Hello from the fake model.");
	assert.equal(model.requests.length, 1);
	const body = model.requests[0].body;
	assert.equal(body.stream, true);
	assert.equal(body.model, "fake-model");
	assert.equal(body.messages[0].role, "system");
	assert.deepEqual(body.messages.at(-1), { role: "user", content: [{ type: "text", text: "Say hello" }] });
	assert.deepEqual(body.tools.map((x) => x.function.name).sort(), ["bash", "edit", "read", "write"]);
	assert.match(model.requests[0].headers["user-agent"], new RegExp(`^pi/${pinned.replaceAll(".", "\\.")} `));
});

test("the agent loop runs write, read, edit and bash, feeding each result back", async (t) => {
	const { model, dirs, args } = await withModel(t, [
		toolCall("write", { path: "notes.txt", content: "alpha\n" }),
		toolCall("read", { path: "notes.txt" }),
		toolCall("edit", { path: "notes.txt", edits: [{ oldText: "alpha", newText: "beta" }] }),
		toolCall("bash", { command: "cat notes.txt; echo $((6 * 7))" }),
		text("All four tools ran."),
	]);
	const r = await runPi(dirs, [...args, "--no-session", "-p", "Exercise your tools"]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout.trim(), "All four tools ran.");
	assert.equal(readFileSync(join(dirs.work, "notes.txt"), "utf8"), "beta\n");
	assert.equal(model.requests.length, 5);
	assert.match(resultText(toolResults(model.requests[2]).at(-1)), /alpha/);
	const bash = resultText(toolResults(model.requests[4]).at(-1));
	assert.match(bash, /beta/);
	assert.match(bash, /42/);
	// Each tool result answers the call that asked for it.
	const calls = model.requests[4].body.messages.filter((m) => m.role === "assistant").flatMap((m) => m.tool_calls ?? []);
	assert.deepEqual(
		toolResults(model.requests[4]).map((m) => m.tool_call_id),
		calls.map((c) => c.id),
	);
});

test("parallel tool calls in one turn all execute", async (t) => {
	const { model, dirs, args } = await withModel(t, [
		toolCalls(["write", { path: "a.txt", content: "A" }], ["write", { path: "b.txt", content: "B" }]),
		text("both written"),
	]);
	const r = await runPi(dirs, [...args, "--no-session", "-p", "write two files"]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(readFileSync(join(dirs.work, "a.txt"), "utf8"), "A");
	assert.equal(readFileSync(join(dirs.work, "b.txt"), "utf8"), "B");
	assert.equal(toolResults(model.requests[1]).length, 2);
});

test("a failing tool is reported to the model as an error result, and the run continues", async (t) => {
	const { model, dirs, args } = await withModel(t, [toolCall("read", { path: "missing.txt" }), text("recovered")]);
	const r = await runPi(dirs, [...args, "--no-session", "-p", "read a missing file"]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout.trim(), "recovered");
	assert.match(resultText(toolResults(model.requests[1])[0]), /missing\.txt|ENOENT|not found|no such file/i);
});

test("--tools restricts what the model is offered", async (t) => {
	const { model, dirs, args } = await withModel(t, [text("read-only")]);
	const r = await runPi(dirs, [...args, "--no-session", "--tools", "read", "-p", "look only"]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(model.requests[0].body.tools.map((x) => x.function.name), ["read"]);
});

test("AGENTS.md in the working directory reaches the system prompt", async (t) => {
	const { model, dirs, args } = await withModel(t, [text("ok")]);
	writeFileSync(join(dirs.work, "AGENTS.md"), "Project rule: the build command is `mlnix build`.\n");
	const r = await runPi(dirs, [...args, "--no-session", "-p", "what builds this?"]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(model.requests[0].body.messages[0].content, /the build command is `mlnix build`/);
});

test("a provider error ends the run with a non-zero status and the provider's message", async (t) => {
	const { dirs, args } = await withModel(t, [httpError(400, "fake rejects this request"), httpError(400, "fake rejects this request")]);
	const r = await runPi(dirs, [...args, "--no-session", "-p", "provoke an error"]);
	assert.notEqual(r.code, 0);
	assert.match(r.stdout + r.stderr, /fake rejects this request/);
	assert.ok(!existsSync(join(dirs.work, "notes.txt")));
});
