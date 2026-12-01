// Pi's SDK in-process on GraalJS, driven by pi-ai's own faux provider, the test
// double upstream's agent tests use (packages/agent/test/e2e.test.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const NM = process.env.GRAAL_PI_NODE_MODULES;

// Resolve "pkg/sub" through the package's exports map, as Node's ESM resolver would.
function entry(pkg, sub = ".") {
	const dir = join(NM, pkg);
	const exp = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).exports;
	let target = typeof exp === "string" ? exp : exp[sub];
	while (target && typeof target === "object") target = target.import ?? target.default;
	if (!target) throw new Error(`${pkg} exports no ${sub}`);
	return import(pathToFileURL(join(dir, target)).href);
}

test("Agent + faux provider: a tool round trip with events, on GraalJS", async () => {
	const ai = await entry("@earendil-works/pi-ai", "./compat");
	const { Agent } = await entry("@earendil-works/pi-agent-core");
	const { obj, str } = await entry("@earendil-works/pi-schema");

	const faux = ai.registerFauxProvider();
	try {
		faux.setResponses([
			ai.fauxAssistantMessage([ai.fauxToolCall("calculate", { expression: "123 * 456" })], { stopReason: "toolUse" }),
			ai.fauxAssistantMessage("123 * 456 = 56088"),
		]);
		const calculate = {
			name: "calculate",
			label: "Calculator",
			description: "Evaluate arithmetic",
			parameters: obj({ expression: str({ description: "expression" }) }),
			execute: async (_id, args) => {
				const value = Function(`"use strict"; return (${args.expression})`)();
				return { content: [{ type: "text", text: `${args.expression} = ${value}` }], details: undefined };
			},
		};
		const agent = new Agent({
			streamFn: ai.streamSimple,
			initialState: { systemPrompt: "Use the calculator.", model: faux.getModel(), thinkingLevel: "off", tools: [calculate] },
		});
		const seen = [];
		agent.subscribe((e) => seen.push(e.type));

		await agent.prompt("What is 123 * 456?");

		assert.equal(agent.state.isStreaming, false);
		const toolResult = agent.state.messages.find((m) => m.role === "toolResult");
		assert.ok(toolResult, "a toolResult message");
		assert.equal(toolResult.content[0].text, "123 * 456 = 56088");
		const last = agent.state.messages.at(-1);
		assert.equal(last.role, "assistant");
		assert.equal(last.content.find((c) => c.type === "text").text, "123 * 456 = 56088");
		for (const ty of ["agent_start", "tool_execution_start", "tool_execution_end", "agent_end"]) assert.ok(seen.includes(ty), ty);
		assert.equal(faux.getPendingResponseCount(), 0);
		assert.equal(faux.state.callCount, 2);
	} finally {
		faux.unregister();
	}
});
