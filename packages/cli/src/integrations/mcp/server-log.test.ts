import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../../__fixtures__/temp-dir.js";
import {
	TOOL_SERVER_LOG_MAX_BYTES,
	hiddenArgValuesOf,
	hiddenValuesOf,
	toolServerLogDir,
	toolServerLogFileName,
	toolServerLogger,
} from "./server-log.js";
import { connectMcpServers } from "./servers.js";

let dir: string;
let previousHome: string | undefined;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "namzu-tool-server-log-"));
	previousHome = process.env.NAMZU_HOME;
});
afterEach(() => {
	if (previousHome === undefined) process.env.NAMZU_HOME = undefined;
	else process.env.NAMZU_HOME = previousHome;
	removeTempDir(dir);
});

describe("the log file name", () => {
	it.each(["notes", "a.b-c_d", "A1"])("accepts %s", (name) => {
		expect(toolServerLogFileName(name)).toBe(`${name}.log`);
	});
	it.each([
		"../x",
		"..",
		".hidden",
		"a/b",
		"a\\b",
		"/etc/x",
		"",
		"a..b",
		"ünï",
		"a b",
		"x".repeat(65),
	])("refuses %j", (name) => {
		expect(toolServerLogFileName(name)).toBeUndefined();
	});
});

describe("a tool server log", () => {
	it("writes one readable line per record under the folder, with the file private", () => {
		const made = toolServerLogger("notes", { dir });
		made?.logger.info("Connected to MCP server", {
			"namzu.mcp.server_name": "notes",
		});
		made?.logger.warn("MCP server stderr", {
			"namzu.mcp.stderr": "line one\nline two",
		});
		const text = readFileSync(join(dir, "notes.log"), "utf8");
		const lines = text.trimEnd().split("\n");
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatch(
			/^\d{4}-\d\d-\d\dT[\d:.]+Z INFO\s+Connected to MCP server/,
		);
		expect(lines[1]).toContain("line one\\nline two");
		if (process.platform !== "win32")
			expect(statSync(join(dir, "notes.log")).mode & 0o077).toBe(0);
	});

	it("has no logger for a name that cannot be a file name", () => {
		expect(toolServerLogger("../escape", { dir })).toBeUndefined();
		expect(readdirSync(dir)).toEqual([]);
	});

	it("never writes a variable or header value, however a server prints it", () => {
		const secrets = hiddenValuesOf(
			{ API_KEY: "sk-live-ABCDEF123456", SHORT: "abc" },
			{ Authorization: "Bearer zzzz-top-secret" },
		);
		const made = toolServerLogger("notes", { dir, secrets });
		made?.logger.warn("MCP server stderr", {
			"namzu.mcp.stderr":
				"using sk-live-ABCDEF123456 and Bearer zzzz-top-secret now",
		});
		made?.append("error", "MCP server failed: bad key sk-live-ABCDEF123456");
		const text = readFileSync(join(dir, "notes.log"), "utf8");
		expect(text).not.toContain("sk-live-ABCDEF123456");
		expect(text).not.toContain("zzzz-top-secret");
		expect(text).toContain("[hidden]");
		// A value too short to hide would cut ordinary words out; it is left alone.
		expect(secrets).not.toContain("abc");
	});

	it("passes the shared redactor: a token-looking string is replaced", () => {
		const made = toolServerLogger("notes", { dir });
		made?.logger.error("MCP transport error", {
			"exception.message":
				"Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789",
		});
		expect(readFileSync(join(dir, "notes.log"), "utf8")).not.toContain(
			"abcdefghijklmnopqrstuvwxyz0123456789",
		);
	});

	it("rolls over at the limit and keeps three files", () => {
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "notes.log");
		writeFileSync(file, "x".repeat(TOOL_SERVER_LOG_MAX_BYTES));
		const made = toolServerLogger("notes", { dir });
		made?.append("info", "first after the limit");
		expect(readFileSync(file, "utf8")).toContain("first after the limit");
		expect(statSync(`${file}.1`).size).toBe(TOOL_SERVER_LOG_MAX_BYTES);
		writeFileSync(file, "y".repeat(TOOL_SERVER_LOG_MAX_BYTES));
		toolServerLogger("notes", { dir })?.append("info", "second");
		toolServerLogger("notes", { dir })?.append("info", "third");
		writeFileSync(file, "z".repeat(TOOL_SERVER_LOG_MAX_BYTES));
		toolServerLogger("notes", { dir })?.append("info", "fourth");
		expect(readdirSync(dir).sort()).toEqual([
			"notes.log",
			"notes.log.1",
			"notes.log.2",
		]);
	});

	it("a log folder that cannot be created never throws", () => {
		const blocker = join(dir, "file");
		writeFileSync(blocker, "x");
		const made = toolServerLogger("notes", { dir: join(blocker, "inside") });
		expect(() => made?.logger.info("hello")).not.toThrow();
	});
});

describe("a server that cannot start", () => {
	it("leaves its reason and what it printed in its own log, without its variable values", async () => {
		process.env.NAMZU_HOME = dir;
		const secret = "sk-live-FIXTURE-0123456789";
		const connection = await connectMcpServers(
			{
				broken: {
					command: process.execPath,
					args: [
						"-e",
						`console.error('starting with ${secret}'); process.exit(3)`,
					],
					env: { API_KEY: secret },
				},
			},
			{ cwd: dir },
		);
		await connection.close();
		const text = readFileSync(join(toolServerLogDir(), "broken.log"), "utf8");
		expect(text).toMatch(/ERROR/);
		expect(text).not.toContain(secret);
		expect(text).toContain("starting with");
	}, 30_000);

	it("writes the reason for a server that was refused before it started", async () => {
		process.env.NAMZU_HOME = dir;
		const connection = await connectMcpServers(
			{ empty: { command: "   " } as never },
			{ cwd: dir },
		);
		await connection.close();
		expect(
			readFileSync(join(toolServerLogDir(), "empty.log"), "utf8"),
		).toContain("MCP server did not start");
	});
});

describe("hiddenArgValuesOf", () => {
	it("picks the values of secret-looking flags and nothing else", () => {
		expect(
			hiddenArgValuesOf([
				"-y",
				"@scope/server",
				"--api-key=abcdef123",
				"--token",
				"tok-123456",
				"--port",
				"8080",
			]),
		).toEqual(["abcdef123", "tok-123456"]);
		expect(hiddenArgValuesOf(undefined)).toEqual([]);
	});
});
