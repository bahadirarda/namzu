import {
	appendFileSync,
	existsSync,
	mkdirSync,
	renameSync,
	rmSync,
	statSync,
} from "node:fs";
import { join } from "node:path";
import type { LogRecord, LogSink, Logger } from "@namzu/sdk";
import { SCOPE_ATTRIBUTE, createLogger } from "@namzu/sdk";
import { namzuHomePath } from "../state/home.js";

/** A log file stops growing here and is rolled over. */
export const TOOL_SERVER_LOG_MAX_BYTES = 5 * 1024 * 1024;
/** The current file and the two before it. */
export const TOOL_SERVER_LOG_KEEP = 3;
/** Values shorter than this are not worth hiding: they would cut ordinary words out of a line. */
const MIN_HIDDEN_VALUE = 6;

/**
 * The file a tool server's log is written to: its own name and nothing else. A name with a path
 * separator, `..`, a leading dot or any other character outside this set has no log file; the
 * Desktop app applies the same rule before it opens one.
 */
export function toolServerLogFileName(name: unknown): string | undefined {
	if (typeof name !== "string") return undefined;
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) || name.includes(".."))
		return undefined;
	return `${name}.log`;
}

/** `<namzu home>/logs/tool-servers`: one folder for every tool server's log. */
export function toolServerLogDir(home?: string): string {
	return join(namzuHomePath(home), "logs", "tool-servers");
}

/** Moves `file` to `.1`, `.1` to `.2` and so on; the oldest goes. */
function rollOver(file: string): void {
	for (let n = TOOL_SERVER_LOG_KEEP - 1; n >= 1; n--) {
		const from = n === 1 ? file : `${file}.${n - 1}`;
		const to = `${file}.${n}`;
		if (!existsSync(from)) continue;
		rmSync(to, { force: true });
		renameSync(from, to);
	}
}

/** One line a person can read in any text viewer: time, level, what happened, the details. */
function lineOf(record: LogRecord, hide: (text: string) => string): string {
	const attributes: string[] = [];
	for (const [key, value] of Object.entries(record.attributes)) {
		if (key === SCOPE_ATTRIBUTE) continue;
		const text = typeof value === "string" ? value : JSON.stringify(value);
		attributes.push(`${key}=${JSON.stringify(text)}`);
	}
	const level = record.severityText.toUpperCase().padEnd(5);
	const stamp = new Date(record.timestamp).toISOString();
	const line = `${stamp} ${level} ${record.body}${attributes.length > 0 ? ` ${attributes.join(" ")}` : ""}`;
	// One record is one line: a newline in a value never starts a second one.
	return hide(line.replace(/[\r\n]+/g, " ⏎ "));
}

export interface ToolServerLogOptions {
	readonly dir?: string;
	/** Values (variables, headers) that must never reach the file, whatever a server prints. */
	readonly secrets?: string[];
}

/** The values of a mapping worth hiding. */
export function hiddenValuesOf(...mappings: unknown[]): string[] {
	const out: string[] = [];
	for (const mapping of mappings) {
		if (
			typeof mapping !== "object" ||
			mapping === null ||
			Array.isArray(mapping)
		)
			continue;
		for (const value of Object.values(mapping)) {
			if (typeof value === "string" && value.length >= MIN_HIDDEN_VALUE)
				out.push(value);
		}
	}
	return out;
}

/**
 * The secret-looking values among command-line arguments: `--api-key=VALUE` and `--api-key VALUE`
 * for a flag whose name says token, key, secret, password, auth or credential.
 */
export function hiddenArgValuesOf(args: unknown): string[] {
	if (!Array.isArray(args)) return [];
	const secretFlag =
		/^-{1,2}[\w-]*(token|key|secret|passw|auth|credential)[\w-]*$/i;
	const out: string[] = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (typeof arg !== "string") continue;
		const eq = arg.indexOf("=");
		if (eq > 0 && secretFlag.test(arg.slice(0, eq))) {
			if (arg.length - eq - 1 >= MIN_HIDDEN_VALUE) out.push(arg.slice(eq + 1));
		} else if (secretFlag.test(arg)) {
			const next = args[i + 1];
			if (
				typeof next === "string" &&
				next.length >= MIN_HIDDEN_VALUE &&
				!next.startsWith("-")
			)
				out.push(next);
		}
	}
	return out;
}

/**
 * A sink that appends to one tool server's log file. It never throws: a log that cannot be written
 * costs the server nothing. The file is private to the person (0600) and rolls over at 5 MB.
 */
export function toolServerLogSink(
	name: string,
	options: ToolServerLogOptions = {},
):
	| { sink: LogSink; append: (level: "info" | "error", text: string) => void }
	| undefined {
	const fileName = toolServerLogFileName(name);
	if (!fileName) return undefined;
	const dir = options.dir ?? toolServerLogDir();
	const file = join(dir, fileName);
	// Read at every line, so a value learned after the logger was made (a variable expanded when the
	// transport is built) is hidden from then on.
	const hide = (text: string) => {
		let out = text;
		for (const secret of [...(options.secrets ?? [])].sort(
			(a, b) => b.length - a.length,
		))
			out = out.split(secret).join("[hidden]");
		return out;
	};
	let ready = false;
	let size = 0;
	const write = (line: string): void => {
		try {
			if (!ready) {
				mkdirSync(dir, { recursive: true, mode: 0o700 });
				try {
					size = statSync(file).size;
				} catch {
					size = 0;
				}
				ready = true;
			}
			if (size >= TOOL_SERVER_LOG_MAX_BYTES) {
				rollOver(file);
				size = 0;
			}
			appendFileSync(file, `${line}\n`, { mode: 0o600 });
			size += Buffer.byteLength(line) + 1;
		} catch {
			// A log that cannot be written must never stop the server.
		}
	};
	return {
		sink: { emit: (record) => write(lineOf(record, hide)) },
		append: (level, text) =>
			write(
				hide(
					`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${text.replace(/[\r\n]+/g, " ⏎ ")}`,
				),
			),
	};
}

/** A logger for one tool server's client, or nothing for a name that has no log file. */
export function toolServerLogger(
	name: string,
	options: ToolServerLogOptions = {},
):
	| { logger: Logger; append: (level: "info" | "error", text: string) => void }
	| undefined {
	const made = toolServerLogSink(name, options);
	if (!made) return undefined;
	return {
		// The pipeline redacts tokens and keys and caps sizes before the sink sees a record.
		logger: createLogger({
			sink: made.sink,
			level: { current: "info" },
			resource: { "service.name": "namzu-tool-server" },
			scope: "connector/mcp",
		}),
		append: made.append,
	};
}
