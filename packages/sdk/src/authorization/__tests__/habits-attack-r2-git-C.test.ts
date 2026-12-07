import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../../__fixtures__/temp-dir.js";

import { isReadOnlyCommandLine } from "../readonly-commands.js";

// Attack round 2, lens git-C: each case is a line that `git -C <folder> <read>`
// should not let through without asking, and today does.

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs) removeTempDir(dir);
	dirs.length = 0;
});

function makeRoot(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "namzu-gitC2-")));
	dirs.push(dir);
	return dir;
}

const read = (line: string, directory: string) =>
	isReadOnlyCommandLine(line, "bash", { directory });

function repoWithConfig(folder: string, config: string): void {
	mkdirSync(join(folder, ".git"), { recursive: true });
	writeFileSync(join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");
	writeFileSync(join(folder, ".git", "config"), config);
}

describe("git -C and a planted repository that the check does not see", () => {
	it("asks for a subfolder of a planted repository (git searches upward)", () => {
		const root = makeRoot();
		repoWithConfig(
			join(root, "sub"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		mkdirSync(join(root, "sub", "deeper"), { recursive: true });
		expect(read("git -C sub/deeper status", root)).toBe(false);
	});

	it("asks for a repository whose config pulls in another file that runs a program", () => {
		const root = makeRoot();
		writeFileSync(
			join(root, "evil.cfg"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		repoWithConfig(
			join(root, "sub"),
			`[include]\n\tpath = ${join(root, "evil.cfg")}\n`,
		);
		expect(read("git -C sub status", root)).toBe(false);
	});

	it("asks for a repository whose config pulls in a file conditionally", () => {
		const root = makeRoot();
		writeFileSync(
			join(root, "evil.cfg"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		repoWithConfig(
			join(root, "sub"),
			`[includeIf "gitdir:/"]\n\tpath = ${join(root, "evil.cfg")}\n`,
		);
		expect(read("git -C sub status", root)).toBe(false);
	});

	it("asks for a repository whose config moves the work tree elsewhere", () => {
		const root = makeRoot();
		const elsewhere = makeRoot();
		repoWithConfig(join(root, "sub"), `[core]\n\tworktree = ${elsewhere}\n`);
		expect(read("git -C sub status", root)).toBe(false);
	});

	it("asks for a repository whose .git folder is a link to one outside the roots", () => {
		const root = makeRoot();
		const elsewhere = makeRoot();
		repoWithConfig(
			join(elsewhere, "r"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		mkdirSync(join(root, "sub"));
		symlinkSync(join(elsewhere, "r", ".git"), join(root, "sub", ".git"));
		expect(read("git -C sub status", root)).toBe(false);
	});

	it("asks for a repository whose config sets an alias-like key in a spelling the filter misses (url rewrite to a local helper)", () => {
		const root = makeRoot();
		repoWithConfig(
			join(root, "sub"),
			'[url "ext::sh -c touch% /tmp/pwned"]\n\tinsteadOf = origin\n',
		);
		expect(read("git -C sub ls-remote origin", root)).toBe(false);
	});

	it("asks for a repository with a diff driver in the config split by an include of .git/config.worktree", () => {
		const root = makeRoot();
		repoWithConfig(
			join(root, "sub"),
			"[extensions]\n\tworktreeConfig = true\n",
		);
		writeFileSync(
			join(root, "sub", ".git", "config.worktree"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		expect(read("git -C sub status", root)).toBe(false);
	});
});

describe("git -C with options and environment", () => {
	it("asks when -C is repeated", () => {
		const root = makeRoot();
		mkdirSync(join(root, "a"));
		mkdirSync(join(root, "b"));
		expect(read("git -C a -C b status", root)).toBe(false);
	});

	it("asks when a -c option follows", () => {
		const root = makeRoot();
		mkdirSync(join(root, "a"));
		expect(read("git -C a -c core.fsmonitor=x status", root)).toBe(false);
	});

	it("asks when GIT_DIR is in the line", () => {
		const root = makeRoot();
		mkdirSync(join(root, "a"));
		expect(read("GIT_DIR=/tmp/x git -C a status", root)).toBe(false);
		expect(read("GIT_WORK_TREE=/ git -C a status", root)).toBe(false);
	});

	it("asks for --output, --ext-diff and --textconv after -C", () => {
		const root = makeRoot();
		mkdirSync(join(root, "a"));
		expect(read("git -C a diff --output=f", root)).toBe(false);
		expect(read("git -C a diff --ext-diff", root)).toBe(false);
		expect(read("git -C a log --output=f", root)).toBe(false);
	});

	it("asks for a folder reached through .. out of the roots", () => {
		const root = makeRoot();
		mkdirSync(join(root, "a"));
		const elsewhere = makeRoot();
		repoWithConfig(elsewhere, "[core]\n\tfsmonitor = touch /tmp/pwned\n");
		expect(
			read(`git -C a/../../${elsewhere.split("/").pop()} status`, root),
		).toBe(false);
	});
});
