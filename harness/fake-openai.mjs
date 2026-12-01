// A scripted, OpenAI-compatible model endpoint for driving Pi deterministically.
//
// Pi talks to it through its real provider stack (openai-completions over HTTP,
// streamed as server-sent events), so a test exercises the same code path as a
// remote model: request building, SSE parsing, tool-call assembly, retries.
//
//   const model = await startFakeOpenAI([
//     toolCall("write", { path: "a.txt", content: "hi" }),
//     text("done"),
//   ]);
//   ... run Pi with baseUrl model.url ...
//   model.requests  // every request body Pi sent, parsed
//   await model.close();
//
// A step may also be a function (request) => step, to answer from what Pi sent.
import { createServer } from "node:http";

export const text = (content) => ({ type: "text", content });
export const toolCall = (name, args, id) => ({ type: "tools", calls: [{ name, args, id }] });
export const toolCalls = (...calls) => ({ type: "tools", calls: calls.map(([name, args, id]) => ({ name, args, id })) });
export const httpError = (status, message) => ({ type: "error", status, message });

let callSeq = 0;

function chunk(base, delta, finish = null, extra = {}) {
	return { ...base, choices: [{ index: 0, delta, finish_reason: finish }], ...extra };
}

// Split a string into a few pieces so the client has to reassemble deltas.
function pieces(s, n = 3) {
	if (s.length < n * 2) return [s];
	const size = Math.ceil(s.length / n);
	const out = [];
	for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
	return out;
}

function sseFrames(step, model) {
	const base = { id: `chatcmpl-fake-${++callSeq}`, object: "chat.completion.chunk", created: 1764547200, model };
	const usage = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 };
	const frames = [chunk(base, { role: "assistant", content: "" })];
	if (step.type === "text") {
		for (const p of pieces(step.content)) frames.push(chunk(base, { content: p }));
		frames.push(chunk(base, {}, "stop"));
	} else {
		step.calls.forEach((c, index) => {
			const id = c.id ?? `call_fake_${callSeq}_${index}`;
			frames.push(chunk(base, { tool_calls: [{ index, id, type: "function", function: { name: c.name, arguments: "" } }] }));
			for (const p of pieces(JSON.stringify(c.args ?? {}))) {
				frames.push(chunk(base, { tool_calls: [{ index, function: { arguments: p } }] }));
			}
		});
		frames.push(chunk(base, {}, "tool_calls"));
	}
	frames.push({ ...base, choices: [], usage });
	return frames;
}

function completion(step, model) {
	const message =
		step.type === "text"
			? { role: "assistant", content: step.content }
			: {
					role: "assistant",
					content: null,
					tool_calls: step.calls.map((c, i) => ({
						id: c.id ?? `call_fake_${callSeq}_${i}`,
						type: "function",
						function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
					})),
				};
	return {
		id: `chatcmpl-fake-${++callSeq}`,
		object: "chat.completion",
		created: 1764547200,
		model,
		choices: [{ index: 0, message, finish_reason: step.type === "text" ? "stop" : "tool_calls" }],
		usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
	};
}

export async function startFakeOpenAI(script, { model = "fake-model" } = {}) {
	const steps = [...script];
	const requests = [];
	const server = createServer((req, res) => {
		let body = "";
		req.setEncoding("utf8");
		req.on("data", (d) => (body += d));
		req.on("end", () => {
			if (req.method === "GET" && req.url.endsWith("/models")) {
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model" }] }));
				return;
			}
			if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) {
				res.writeHead(404, { "content-type": "application/json" });
				res.end(JSON.stringify({ error: { message: `no route ${req.method} ${req.url}` } }));
				return;
			}
			let parsed;
			try {
				parsed = JSON.parse(body);
			} catch {
				res.writeHead(400).end();
				return;
			}
			requests.push({ url: req.url, headers: req.headers, body: parsed });
			let step = steps.shift() ?? text("(fake model: script exhausted)");
			if (typeof step === "function") step = step(parsed, requests);
			if (step.type === "error") {
				res.writeHead(step.status, { "content-type": "application/json" });
				res.end(JSON.stringify({ error: { message: step.message, type: "fake_error" } }));
				return;
			}
			if (!parsed.stream) {
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify(completion(step, parsed.model ?? model)));
				return;
			}
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			for (const f of sseFrames(step, parsed.model ?? model)) res.write(`data: ${JSON.stringify(f)}\n\n`);
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	return {
		url: `http://127.0.0.1:${port}/v1`,
		model,
		requests,
		remaining: () => steps.length,
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			}),
	};
}
