#!/usr/bin/env node
/**
 * Flags text that tells a reader to run a command which downloads and runs
 * code, or decodes and runs it. Used by `guard-malicious-commands.yml` on
 * issues, issue comments and pull request review comments from authors who
 * have never contributed here.
 *
 * Pure: `detectMaliciousCommand(text)` reads a string and returns what it
 * matched; it fetches, runs and writes nothing. The text is treated as data.
 *
 * Library:  import { detectMaliciousCommand, classifyEvent } from './malicious-command-check.mjs'
 * CLI:      node malicious-command-check.mjs --event <event.json> --event-name <name> [--output <file>]
 *           node malicious-command-check.mjs --stdin        (exit 1 on a hit)
 */

import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Authors the workflow looks at. Everyone else is never touched. */
export const SCANNED_ASSOCIATIONS = new Set([
	"NONE",
	"FIRST_TIMER",
	"FIRST_TIME_CONTRIBUTOR",
]);

const FETCH =
	"(?:irm|iwr|invoke-restmethod|invoke-webrequest|net\\.webclient|downloadstring|downloadfile|downloaddata|curl|wget|start-bitstransfer)";
const EXEC = "(?:iex|invoke-expression)";
const SHELL = "(?:sudo\\s+)?(?:ba|z|da|k|c|fi)?sh|python[0-9.]*|node|perl|ruby|php";

/**
 * Undo the cheap tricks that hide a command from a plain search: zero-width
 * characters, PowerShell backtick escapes, caret escapes, and string
 * concatenation (`'i'+'ex'`).
 */
export function normalize(input) {
	let t = String(input ?? "");
	t = t.replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, "");
	t = t.replace(/\u2018|\u2019/g, "'").replace(/\u201C|\u201D/g, '"');
	// markdown/PowerShell backticks between letters: i`ex -> iex
	t = t.replace(/(?<=\w)`(?=\w)/g, "");
	// caret escapes in cmd: ms^ht^a -> mshta
	t = t.replace(/(?<=[A-Za-z])\^(?=[A-Za-z])/g, "");
	// 'a'+'b' and "a"+"b" and 'a' + "b"
	for (let i = 0; i < 8; i++) {
		const next = t.replace(
			/(["'])([^"'\n]*)\1\s*\+\s*(["'])([^"'\n]*)\3/g,
			(_m, q, a, _q2, b) => `${q}${a}${b}${q}`,
		);
		if (next === t) break;
		t = next;
	}
	return t;
}

/** `a` and `b` both appear, at most `gap` characters apart. */
function near(text, a, b, gap = 400) {
	const first = new RegExp(a, "gi");
	let m = first.exec(text);
	while (m) {
		const lo = Math.max(0, m.index - gap);
		const window = text.slice(lo, m.index + m[0].length + gap);
		if (new RegExp(b, "i").test(window)) return true;
		if (m.index === first.lastIndex) first.lastIndex++;
		m = first.exec(text);
	}
	return false;
}

const RULES = [
	{
		id: "powershell-fetch-and-run",
		test: (t) =>
			near(t, `\\b${EXEC}\\b`, `\\b${FETCH}\\b`) ||
			near(t, "\\.\\s*invoke\\s*\\(", `\\b${FETCH}\\b`, 120) ||
			/\[scriptblock\]\s*::\s*create\s*\([^)]*\b(?:irm|iwr|invoke-restmethod|invoke-webrequest|downloadstring)\b/i.test(t),
	},
	{
		id: "powershell-hidden-iex",
		// &('i'+'ex') / .("iex") after normalisation
		test: (t) => /(?:^|[\s;|(])[&.]\s*\(?\s*["']i?(?:ex|nvoke-expression)["']/i.test(t),
	},
	{
		id: "format-built-host",
		// ("{0}cache.{1}bs" -f "sys","s") feeding a fetch or exec
		test: (t) =>
			/\(\s*["'][^"'\n]*\{\d\}[^"'\n]*["']\s*-f\s*["']/i.test(t) &&
			new RegExp(`\\b(?:${EXEC}|${FETCH})\\b`, "i").test(t),
	},
	{
		id: "powershell-encoded-command",
		test: (t) =>
			/\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,200}?\s-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)\s+['"]?[A-Za-z0-9+/]{16,}={0,2}/i.test(t) ||
			/\s-encodedcommand\s+['"]?[A-Za-z0-9+/]{16,}/i.test(t),
	},
	{
		id: "base64-into-exec",
		test: (t) =>
			near(t, "frombase64string", `\\b${EXEC}\\b|\\|\\s*(?:${SHELL})\\b|\\[scriptblock\\]`) ||
			/base64\s+(?:-d|-D|--decode)\b[^\n|]*(?:\|[^\n|]*)*\|\s*(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|python[0-9.]*|perl|node|eval)\b/i.test(t) ||
			/\beval\s+["'`]?\$\(\s*(?:echo|printf)[^)]*base64\s+(?:-d|--decode)/i.test(t),
	},
	{
		id: "download-piped-to-interpreter",
		test: (t) =>
			new RegExp(
				`\\b(?:curl|wget|${FETCH.slice(3, -1)})\\b[^\\n|]*(?:\\|[^\\n|]*)*?\\|\\s*(?:${SHELL}|${EXEC})(?=\\s|$|[-;&)"'\`])`,
				"i",
			).test(t) ||
			// irm https://x | iex  (covered above too) and curl ... | sudo sh
			/\b(?:curl|wget)\b[^\n]*\|\s*sudo\s+(?:-\S+\s+)*(?:ba|z|da)?sh\b/i.test(t),
	},
	{
		id: "shell-substitution-of-download",
		test: (t) =>
			/\b(?:(?:ba|z|da|k)?sh|source|\.)\s+<\(\s*(?:curl|wget)\b/i.test(t) ||
			/\b(?:eval|(?:ba|z|da)?sh\s+-c)\s+["']?\$\(\s*(?:curl|wget)\b/i.test(t) ||
			/\b(?:eval|(?:ba|z|da)?sh\s+-c)\s+["']?`\s*(?:curl|wget)\b/i.test(t),
	},
	{
		id: "python-or-node-inline-download",
		test: (t) =>
			/\b(?:python[0-9.]*|node)\s+-[ce]\s+["'][^\n]*(?:urlopen|urllib|requests\.get|fetch\(|https?\.get|child_process)[^\n]*\b(?:exec|eval|system)\b/i.test(t),
	},
	{
		id: "windows-lolbin-download",
		test: (t) =>
			/\bmshta(?:\.exe)?\s+(?:["']?(?:https?|ftp|javascript|vbscript):)/i.test(t) ||
			/\bcertutil(?:\.exe)?\b[^\n]*-urlcache\b/i.test(t) ||
			/\bbitsadmin(?:\.exe)?\b[^\n]*\/transfer\b/i.test(t) ||
			/\brundll32(?:\.exe)?\b[^\n]*\bjavascript:/i.test(t) ||
			/\bregsvr32(?:\.exe)?\b[^\n]*\/i:\s*["']?(?:https?|ftp):/i.test(t) ||
			/\bmsiexec(?:\.exe)?\b[^\n]*\/i\s*["']?(?:https?|ftp):\/\//i.test(t) ||
			/\bwscript(?:\.exe)?\b[^\n]*(?:https?):\/\//i.test(t) ||
			/\bcmd(?:\.exe)?\s+\/[ck]\s+[^\n]*\b(?:curl|bitsadmin|certutil)\b[^\n]*(?:&&|&|\|)[^\n]*\b(?:start|cmd|\.exe|\.bat)\b/i.test(t),
	},
	{
		id: "download-then-start",
		test: (t) =>
			near(t, "\\bstart-process\\b|\\binvoke-item\\b", `\\b(?:${FETCH.slice(3, -1)})\\b`, 300) &&
			/https?:\/\/|\\{0\\}|\bdownload(?:string|file)\b/i.test(t),
	},
	{
		id: "run-dialog-paste-lure",
		// "Win+R / Win+X, paste ..." beside a command that talks to a host
		test: (t) =>
			/\bwin(?:dows)?(?:\s*key)?\s*\+\s*[rx]\b/i.test(t) &&
			/\bpaste\b|\bctrl\s*\+\s*v\b/i.test(t) &&
			/\b(?:powershell|pwsh|cmd(?:\.exe)?\s+\/[ck]|iex|irm|iwr|curl|wget|mshta|invoke-)\b/i.test(t),
	},
];

/**
 * @param {string} text
 * @returns {{ flagged: boolean, reasons: string[] }}
 */
export function detectMaliciousCommand(text) {
	const normalized = normalize(text);
	if (!normalized.trim()) return { flagged: false, reasons: [] };
	const reasons = [];
	for (const rule of RULES) {
		try {
			if (rule.test(normalized)) reasons.push(rule.id);
		} catch {
			// a rule never throws a verdict out of the guard
		}
	}
	return { flagged: reasons.length > 0, reasons };
}

/**
 * Decide what to do with one webhook event.
 *
 * @param {string} eventName `issue_comment`, `issues` or `pull_request_review_comment`
 * @param {any} payload parsed event JSON
 */
export function classifyEvent(eventName, payload) {
	const none = { scan: false, hit: false, reasons: [], kind: "", id: "", number: "" };
	const action = payload?.action;
	if (action !== "created" && action !== "edited" && action !== "opened") return none;
	let kind;
	let subject;
	let number;
	if (eventName === "issue_comment") {
		kind = "issue_comment";
		subject = payload.comment;
		number = payload.issue?.number;
	} else if (eventName === "pull_request_review_comment") {
		kind = "review_comment";
		subject = payload.comment;
		number = payload.pull_request?.number;
	} else if (eventName === "issues") {
		kind = "issue";
		subject = payload.issue;
		number = payload.issue?.number;
	} else return none;
	if (!subject || number === undefined) return none;

	const assoc = String(subject.author_association ?? "");
	const body = String(subject.body ?? "");
	let scan = SCANNED_ASSOCIATIONS.has(assoc);
	if (!scan && assoc === "CONTRIBUTOR" && action === "edited") {
		// only an edit that adds the line; an old flagged text is not re-judged
		const before = payload.changes?.body?.from;
		scan = typeof before === "string" && !detectMaliciousCommand(before).flagged;
	}
	const base = { ...none, kind, id: String(subject.id ?? ""), number: String(number) };
	if (!scan) return base;
	const verdict = detectMaliciousCommand(body);
	// issues also carry their title
	const titleVerdict =
		kind === "issue" ? detectMaliciousCommand(String(subject.title ?? "")) : { flagged: false, reasons: [] };
	const reasons = [...new Set([...verdict.reasons, ...titleVerdict.reasons])];
	return { ...base, scan: true, hit: reasons.length > 0, reasons };
}

function arg(argv, name) {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
	if (argv.includes("--stdin")) {
		const verdict = detectMaliciousCommand(readFileSync(0, "utf8"));
		process.stdout.write(`${JSON.stringify(verdict)}\n`);
		return verdict.flagged ? 1 : 0;
	}
	const eventPath = arg(argv, "--event");
	const eventName = arg(argv, "--event-name");
	if (!eventPath || !eventName) {
		process.stderr.write("usage: malicious-command-check.mjs --event <file> --event-name <name> [--output <file>] | --stdin\n");
		return 2;
	}
	const result = classifyEvent(eventName, JSON.parse(readFileSync(eventPath, "utf8")));
	const lines = [
		`scan=${result.scan}`,
		`hit=${result.hit}`,
		`kind=${result.kind}`,
		`id=${result.id}`,
		`number=${result.number}`,
		`reasons=${result.reasons.join(",")}`,
	].join("\n");
	const out = arg(argv, "--output");
	if (out) appendFileSync(out, `${lines}\n`);
	else process.stdout.write(`${lines}\n`);
	return 0;
}

const invoked = process.argv[1] && (() => {
	try {
		return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
})();
if (invoked) process.exit(main(process.argv.slice(2)));
