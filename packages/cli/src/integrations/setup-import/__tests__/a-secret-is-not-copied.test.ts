import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { removeTempDir } from "../../../__fixtures__/temp-dir.js";
import { applySetup, detectSetup } from "../index.js";

/**
 * Settings of another program often hold written-out passwords and links to files of keys. Taking
 * a setup over copies none of them, and names what it left out without showing the value.
 */

/** A made-up sign-in as curl takes one, put together here so that no scanner takes this file for a leak. */
const signIn = (password: string) =>
	["-u", ["me", password].join(":")].join(" ");

let root: string;
let home: string;
let namzu: string;
let project: string;

function put(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
}
const skill = (name: string, head = "") =>
	`---\nname: ${name}\ndescription: does ${name}\n${head}---\nSteps.\n`;

/** Every file under `dir` with its text, links not followed. */
function everythingIn(dir: string): string {
	return readdirSync(dir)
		.map((name) => {
			const path = join(dir, name);
			const stat = lstatSync(path);
			if (stat.isDirectory()) return everythingIn(path);
			return stat.isFile() ? `${path}\n${readFileSync(path, "utf8")}` : path;
		})
		.join("\n");
}

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "namzu-setup-secrets-")));
	home = join(root, "home");
	namzu = join(root, "namzu");
	project = join(root, "project");
	mkdirSync(join(project, ".git"), { recursive: true });
	mkdirSync(home);
	mkdirSync(namzu);
	vi.stubEnv("HOME", home);
	vi.stubEnv("NAMZU_HOME", namzu);
	vi.stubEnv("CLAUDE_CONFIG_DIR", "");
	vi.stubEnv("CODEX_HOME", "");
});
afterEach(() => {
	vi.unstubAllEnvs();
	removeTempDir(root);
});

/** Takes everything listed and answers with all that is then in Namzu's and the folder's own. */
async function takeEverything() {
	const items = await detectSetup({ project });
	const result = await applySetup(
		items.map((item) => ({ id: item.id, names: item.names })),
		{ project },
	);
	const written = `${everythingIn(namzu)}\n${everythingIn(project)}`;
	return {
		items,
		result,
		written,
		leftOut: items.flatMap((item) => item.leftOut),
	};
}

it("leaves written-out passwords out of connectors and hooks", async () => {
	put(
		join(home, ".claude.json"),
		JSON.stringify({
			mcpServers: {
				numeric: {
					command: "a",
					env: { DB_PASSWORD: "12345678", RETRIES: "3" },
				},
				dollar: { command: "b", env: { API_TOKEN: "pa$$word-value" } },
				assigned: {
					command: "sh",
					args: ["-c", "DB_PASSWORD=hunter2value run"],
				},
				flag: { command: "c", args: ["--api-key", "flag-secret-value"] },
				address: { url: "https://me:address-secret@example.invalid/mcp" },
				referenced: { command: "d", env: { API_TOKEN: "${API_TOKEN}" } },
			},
		}),
	);
	put(
		join(home, ".claude", "settings.json"),
		JSON.stringify({
			hooks: {
				PreToolUse: [
					{
						hooks: [
							{ type: "command", command: "notify --token=hook-secret-value" },
						],
					},
				],
			},
		}),
	);
	const { written, leftOut } = await takeEverything();
	for (const secret of [
		"12345678",
		"pa$$word-value",
		"hunter2value",
		"flag-secret-value",
		"address-secret",
		"hook-secret-value",
	]) {
		expect(written).not.toContain(secret);
		expect(JSON.stringify(leftOut)).not.toContain(secret);
	}
	expect(leftOut.map((row) => row.name)).toEqual(
		expect.arrayContaining([
			"numeric: DB_PASSWORD",
			"dollar: API_TOKEN",
			"assigned",
			"flag",
			"address",
		]),
	);
	// What holds no value still comes over.
	expect(written).toContain("referenced");
	expect(written).toContain("RETRIES");
});

it("finds a key written inside an argument, a header, an address or a script", async () => {
	const remote = (...args: string[]) => ({
		command: "npx",
		args: ["mcp-remote", ...args],
	});
	const script = (text: string) => ({ command: "sh", args: ["-c", text] });
	const writtenOut: Record<string, { command: string; args: string[] }> = {
		header: remote(
			"https://host.invalid/mcp",
			"--header",
			"X-API-Key: k-header",
		),
		tight: remote(
			"https://host.invalid/mcp",
			"--header",
			"Authorization:k-tight",
		),
		google: remote(
			"https://host.invalid/mcp",
			"--header",
			"x-goog-api-key:k-google",
		),
		query: remote("https://host.invalid/mcp?api_key=k-query"),
		flagged: {
			command: "docker",
			args: ["run", "--env=API_KEY=k-docker", "image"],
		},
		exported: script('export API_KEY="k-export"; run-server'),
		inside: script("npx foo --api-key k-inside"),
		scripted: script('curl "https://host.invalid/?a=1&token=k-scripted"'),
		connection: {
			command: "db",
			args: ["--connection-string", "Server=x;User=y;Password=k-connection"],
		},
		pat: { command: "gh-server", args: ["--pat", "k-pat"] },
		dashed: { command: "db", args: ["--password", "-k-dashed"] },
		login: script(`curl ${signIn("k-login")} https://host.invalid`),
		ssh: { command: "sshpass", args: ["-p", "k-sshpass", "ssh", "host"] },
	};
	const kept = {
		referred: script(
			'curl -H "Authorization: Bearer $TOKEN" "https://host.invalid/?key=$KEY"',
		),
		substituted: script('API_KEY=$(cat /run/key) run-server --token "$TOKEN"'),
		usergroup: {
			command: "docker",
			args: ["run", "-u", "1000:1000", "--user", "root:root", "i"],
		},
		dated: script("date -u +%H:%M && npm run auth:check"),
		piped: { command: "sshpass", args: ["-e", "ssh", "-p", "22", "host"] },
	};
	put(
		join(home, ".claude.json"),
		JSON.stringify({ mcpServers: { ...writtenOut, ...kept } }),
	);
	const hook = (command: string) => ({ hooks: [{ type: "command", command }] });
	put(
		join(home, ".claude", "settings.json"),
		JSON.stringify({
			hooks: {
				PreToolUse: [
					hook(
						`curl -H '${["X-API-Key", "k-hook-header"].join(": ")}' https://host.invalid`,
					),
					hook(`curl ${signIn("k-hook-login")} https://host.invalid`),
					hook("sshpass -pk-hook-ssh ssh host true"),
				],
			},
		}),
	);

	const { written, leftOut, items } = await takeEverything();
	const told = JSON.stringify([items, leftOut]);
	for (const secret of [
		"k-header",
		"k-tight",
		"k-google",
		"k-query",
		"k-docker",
		"k-export",
		"k-inside",
		"k-scripted",
		"k-connection",
		"k-pat",
		"k-dashed",
		"k-login",
		"k-sshpass",
		"k-hook-header",
		"k-hook-login",
		"k-hook-ssh",
	]) {
		expect(written).not.toContain(secret);
		expect(told).not.toContain(secret);
	}
	expect(items.flatMap((item) => item.names).sort()).toEqual(
		Object.keys(kept).sort(),
	);
	expect(leftOut).toHaveLength(Object.keys(writtenOut).length + 3);
});

it("leaves keys, histories and written-out credentials out of a skill", async () => {
	const at = join(home, ".claude", "skills", "deploy");
	put(join(at, "SKILL.md"), skill("deploy"));
	put(join(at, "run.sh"), "echo ok\n");
	put(join(at, "auth.json"), '{"note":"sign-in-value"}');
	put(join(at, "history.jsonl"), '{"text":"conversation-value"}\n');
	put(join(at, "config.yaml"), "password: yaml-secret-value\n");
	put(join(at, "settings.json"), '{"api_key":"json-secret-value"}');
	put(join(at, "notes.md"), "---\ntoken: front-matter-value\n---\nNotes.\n");
	put(join(root, "outside.txt"), "outside-the-skill-value");
	symlinkSync(join(root, "outside.txt"), join(at, "linked.txt"));
	put(
		join(home, ".claude", "skills", "headed", "SKILL.md"),
		skill("headed", "password: head-secret-value\n"),
	);

	const { written, leftOut } = await takeEverything();
	expect(written).toContain("echo ok");
	for (const value of [
		"sign-in-value",
		"conversation-value",
		"yaml-secret-value",
		"json-secret-value",
		"front-matter-value",
		"outside-the-skill-value",
		"head-secret-value",
	])
		expect(written).not.toContain(value);
	expect(leftOut.map((row) => row.name).sort()).toEqual([
		"deploy/auth.json",
		"deploy/config.yaml",
		"deploy/history.jsonl",
		"deploy/linked.txt",
		"deploy/notes.md",
		"deploy/settings.json",
		"headed",
	]);
});

it("neither opens nor writes through a link that leads out of a folder", async () => {
	put(join(root, "elsewhere", "CLAUDE.md"), "elsewhere-words\n");
	put(join(root, "elsewhere", "skill", "SKILL.md"), skill("borrowed"));
	put(
		join(root, "elsewhere", "settings.json"),
		JSON.stringify({
			hooks: { Stop: [{ hooks: [{ type: "command", command: "true" }] }] },
		}),
	);
	mkdirSync(join(project, ".claude", "skills"), { recursive: true });
	symlinkSync(join(root, "elsewhere", "CLAUDE.md"), join(project, "CLAUDE.md"));
	symlinkSync(
		join(root, "elsewhere", "skill"),
		join(project, ".claude", "skills", "borrowed"),
	);
	symlinkSync(
		join(root, "elsewhere", "settings.json"),
		join(project, ".claude", "settings.json"),
	);

	const { items, written, leftOut } = await takeEverything();
	expect(items.flatMap((item) => item.names)).toEqual([]);
	expect(leftOut.map((row) => row.name).sort()).toEqual([
		".claude/settings.json",
		"CLAUDE.md",
		"borrowed",
	]);
	expect(written).not.toContain("elsewhere-words");
	expect(readdirSync(project)).not.toContain("AGENTS.md");
});

it("does not write over a config file that is a link", async () => {
	put(join(root, "dotfiles", "config.yaml"), "# kept elsewhere\n");
	symlinkSync(
		join(root, "dotfiles", "config.yaml"),
		join(namzu, "config.yaml"),
	);
	put(
		join(home, ".claude.json"),
		JSON.stringify({ mcpServers: { docs: { command: "docs" } } }),
	);

	const { result } = await takeEverything();
	expect(result.imported).toEqual([]);
	expect(result.failed.map((row) => row.name)).toEqual(["docs"]);
	expect(lstatSync(join(namzu, "config.yaml")).isSymbolicLink()).toBe(true);
	expect(readFileSync(join(root, "dotfiles", "config.yaml"), "utf8")).toBe(
		"# kept elsewhere\n",
	);
});
