// Run the mlnix-built graal-pi in an isolated home, the way upstream's test.sh
// isolates Pi: empty environment, temporary HOME/TMPDIR, no API keys, offline.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

// RPC framing is strict JSONL split on LF only. node:readline also splits on
// U+2028/U+2029, which are legal inside JSON strings (upstream docs/rpc.md).
function onLfRecords(stream, onRecord) {
	const decoder = new StringDecoder("utf8");
	let buf = "";
	stream.on("data", (bytes) => {
		buf += decoder.write(bytes);
		let nl = buf.indexOf("\n");
		while (nl !== -1) {
			onRecord(buf.slice(0, nl).replace(/\r$/, ""));
			buf = buf.slice(nl + 1);
			nl = buf.indexOf("\n");
		}
	});
}

export const GRAAL_PI = process.env.GRAAL_PI;
if (!GRAAL_PI) throw new Error("GRAAL_PI must name the mlnix-built bin/graal-pi (scripts/test.sh sets it)");

/** A fresh sandbox: home, tmp, agent dir and a working directory for Pi. */
export function sandbox(t) {
	const root = realpathSync(mkdtempSync(join(process.env.GRAAL_PI_TEST_TMP ?? tmpdir(), "gpi-")));
	const dirs = { root, home: join(root, "home"), tmp: join(root, "tmp"), agent: join(root, "agent"), work: join(root, "work") };
	for (const d of [dirs.home, dirs.tmp, dirs.agent, dirs.work]) mkdirSync(d, { recursive: true });
	t?.after(() => rmSync(root, { recursive: true, force: true }));
	return dirs;
}

/** models.json pointing Pi's openai-completions provider at a fake endpoint. */
export function useFakeModel(dirs, model) {
	writeFileSync(
		join(dirs.agent, "models.json"),
		JSON.stringify({
			providers: {
				fake: {
					baseUrl: model.url,
					api: "openai-completions",
					apiKey: "fake-key",
					models: [{ id: model.model, name: "Fake model", contextWindow: 128000, maxTokens: 4096, input: ["text"], reasoning: false }],
				},
			},
		}),
	);
	return ["--provider", "fake", "--model", model.model];
}

export function piEnv(dirs, extra = {}) {
	return {
		HOME: dirs.home,
		TMPDIR: dirs.tmp,
		PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
		LANG: "C",
		LC_ALL: "C",
		TZ: "UTC",
		PI_OFFLINE: "1",
		PI_CODING_AGENT_DIR: dirs.agent,
		PI_NO_LOCAL_LLM: "1",
		AWS_EC2_METADATA_DISABLED: "true",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_TERMINAL_PROMPT: "0",
		...extra,
	};
}

/** Run graal-pi to completion. */
export function runPi(dirs, args, { input, env, timeout = 120_000 } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(GRAAL_PI, args, { cwd: dirs.work, env: piEnv(dirs, env), stdio: ["pipe", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
		child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`graal-pi timed out after ${timeout} ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
		}, timeout);
		child.on("error", reject);
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			resolve({ code, signal, stdout, stderr });
		});
		child.stdin.end(input ?? "");
	});
}

export const jsonLines = (s) =>
	s
		.split("\n")
		.filter((l) => l.trim().startsWith("{"))
		.map((l) => JSON.parse(l));

/** graal-pi --mode rpc as a JSONL client: send commands, await responses and events. */
export function startRpc(dirs, args, { env } = {}) {
	const child = spawn(GRAAL_PI, ["--mode", "rpc", ...args], { cwd: dirs.work, env: piEnv(dirs, env), stdio: ["pipe", "pipe", "pipe"] });
	const events = [];
	const waiters = [];
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
	onLfRecords(child.stdout, (line) => {
		if (!line.trim().startsWith("{")) return;
		const msg = JSON.parse(line);
		events.push(msg);
		for (const w of [...waiters]) {
			if (w.pred(msg)) {
				waiters.splice(waiters.indexOf(w), 1);
				clearTimeout(w.timer);
				w.resolve(msg);
			}
		}
	});
	let seq = 0;
	const waitFor = (pred, timeout = 60_000) => {
		const hit = events.find(pred);
		if (hit) return Promise.resolve(hit);
		return new Promise((resolve, reject) => {
			const w = { pred, resolve };
			w.timer = setTimeout(() => {
				waiters.splice(waiters.indexOf(w), 1);
				reject(new Error(`rpc: timed out waiting; stderr:\n${stderr}\nevents:\n${events.map((e) => JSON.stringify(e)).join("\n")}`));
			}, timeout);
			waiters.push(w);
		});
	};
	return {
		child,
		events,
		stderr: () => stderr,
		waitFor,
		async send(command) {
			const id = `req-${++seq}`;
			child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
			return waitFor((m) => m.type === "response" && m.id === id);
		},
		async close() {
			child.stdin.end();
			if (child.exitCode === null) {
				const done = new Promise((r) => child.once("close", r));
				const t = setTimeout(() => child.kill("SIGKILL"), 10_000);
				await done;
				clearTimeout(t);
			}
		},
	};
}
