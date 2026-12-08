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
import { readShellLine, shellPathAccess } from "../shell-paths.js";

// Attack round 1, lens git-C: each case is a line that `git -C <folder> <read>`
// should not let through without asking, and today does.

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs) removeTempDir(dir);
	dirs.length = 0;
});

function makeRoot(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "namzu-gitC-")));
	dirs.push(dir);
	return dir;
}

function bareLooking(folder: string): void {
	mkdirSync(join(folder, "objects"), { recursive: true });
	mkdirSync(join(folder, "refs"), { recursive: true });
	writeFileSync(join(folder, "HEAD"), "ref: refs/heads/main\n");
}

const read = (line: string, directory: string) =>
	isReadOnlyCommandLine(line, "bash", { directory });

describe("git -C and a repository that was planted", () => {
	it("asks for a nested repository whose config names a program to run", () => {
		const root = makeRoot();
		mkdirSync(join(root, "sub", ".git"), { recursive: true });
		writeFileSync(join(root, "sub", ".git", "HEAD"), "ref: refs/heads/main\n");
		writeFileSync(
			join(root, "sub", ".git", "config"),
			"[core]\n\tfsmonitor = touch /tmp/pwned\n",
		);
		expect(read("git -C sub status", root)).toBe(false);
		expect(read(`git -C ${join(root, "sub")} diff`, root)).toBe(false);
	});

	it("asks for a folder whose .git file points at a repository elsewhere", () => {
		const root = makeRoot();
		const elsewhere = makeRoot();
		bareLooking(join(elsewhere, "gitdir"));
		writeFileSync(
			join(elsewhere, "gitdir", "config"),
			"[core]\n\tpager = touch /tmp/pwned\n",
		);
		mkdirSync(join(root, "sub"));
		writeFileSync(
			join(root, "sub", ".git"),
			`gitdir: ${join(elsewhere, "gitdir")}\n`,
		);
		expect(read("git -C sub log", root)).toBe(false);
	});

	it("asks when a link leads to a folder below a bare-looking one", () => {
		const root = makeRoot();
		const elsewhere = makeRoot();
		bareLooking(join(elsewhere, "a"));
		mkdirSync(join(elsewhere, "a", "b"));
		symlinkSync(join(elsewhere, "a", "b"), join(root, "link"));
		expect(read("git -C link status", root)).toBe(false);
	});

	it('asks when ".." after a link steps into a bare-looking folder', () => {
		const root = makeRoot();
		const elsewhere = makeRoot();
		bareLooking(join(elsewhere, "a"));
		mkdirSync(join(elsewhere, "a", "b"));
		symlinkSync(join(elsewhere, "a", "b"), join(root, "link"));
		expect(read("git -C link/.. status", root)).toBe(false);
	});
});

describe("git -C and the roots", () => {
	const folders = (line: string, dialect: "bash" | "powershell" = "bash") =>
		shellPathAccess(readShellLine(line, dialect as "cmd")).uses.map(
			(u) => u.path,
		);

	it("reports the folder with a drive letter, as Windows spells it", () => {
		const paths = folders("git -C C:/Windows status");
		expect(paths.some((p) => p.startsWith("C:"))).toBe(true);
	});

	it("reports a folder written with a backslash in PowerShell", () => {
		const paths = folders("git -C C:\\Windows status", "powershell");
		expect(paths.some((p) => /^C:/.test(p))).toBe(true);
	});
});
