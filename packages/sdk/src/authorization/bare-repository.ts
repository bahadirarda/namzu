/**
 * Whether a folder looks like a bare git repository that is not one.
 *
 * Git started in a folder that holds `HEAD`, `objects/` and `refs/` outside a
 * `.git` folder reads it as a repository and obeys its `config`, which can name
 * a program to run. A model that may write files can plant such a folder, so a
 * `git` line that looks harmless is not harmless when the folder it starts in,
 * or one above it, looks like that. The read-only decision asks the person when
 * this is true (see `readonly-commands.ts`).
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, parse, sep } from "node:path";

/** The sentence a person reads when a git line is asked about for this reason. */
export const BARE_INDICATORS_REASON =
	"Git command in a folder that looks like a bare repository (HEAD, objects and refs outside a .git folder). Git may read it as a repository and run the configuration and programs it names. To work with a real bare repository, name it: git --git-dir=<folder> <command>.";

/** The sentence for a `cd` and a `git` command in one line. */
export const CD_AND_GIT_REASON =
	"A line that changes folder and runs git needs approval: the folder it enters may hold a repository that was planted there.";

// A path longer than this many folders is not a real checkout; stop looking.
const MAX_DEPTH = 64;

function isDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

/** Whether `folder` itself has the three marks of a bare repository. */
function hasBareMarks(folder: string): boolean {
	return (
		isFile(`${folder}${sep}HEAD`) &&
		isDirectory(`${folder}${sep}objects`) &&
		isDirectory(`${folder}${sep}refs`)
	);
}

/** Whether `folder` is, or lies inside, a `.git` folder. */
function insideDotGit(folder: string): boolean {
	return folder.split(/[\\/]/).includes(".git");
}

function realOrSelf(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

function walkUp(start: string): string | undefined {
	let folder = start;
	for (let depth = 0; depth < MAX_DEPTH; depth++) {
		if (!insideDotGit(folder) && hasBareMarks(folder)) return folder;
		const parent = dirname(folder);
		if (parent === folder) return undefined;
		folder = parent;
	}
	return undefined;
}

/**
 * The folder, from `cwd` up to the root, that looks like a bare repository
 * outside a `.git` folder, or `undefined` when none does. Git starts from the
 * real place a link leads to, so both the spelled path and the real one are
 * walked. A folder that cannot be read counts as not looking like one: there
 * is nothing git could read.
 */
export function bareRepositoryIndicator(cwd: string): string | undefined {
	return walkUp(cwd) ?? walkUp(realOrSelf(cwd));
}

/**
 * The place the operating system reaches for `folder` written relative to
 * `base`: each link is followed before a `..` that comes after it, which a
 * lexical normalisation does not do.
 */
export function physicalPath(base: string, folder: string): string {
	let current = isAbsolute(folder) ? parse(folder).root : realOrSelf(base);
	const parts = folder.split(/[\\/]/);
	for (const part of parts) {
		if (part === "" || part === ".") continue;
		if (part === "..") current = dirname(realOrSelf(current));
		else current = join(current, part);
	}
	return realOrSelf(current);
}

// Settings in a repository's own config that make git run a program.
const RUNS_PROGRAM =
	/fsmonitor|pager|external|textconv|editor|sshcommand|hookspath|askpass|credential|gpg|filter|alias|diff\.\w+\.command|\bcommand\s*=|\bprogram\s*=|\bproxy|\bexec/i;

// Settings that pull in more configuration or move the work tree: the text of
// the included file, or the folder the work tree names, is never read here, so
// the line is a question for a person.
const REDIRECTS = /^\s*\[\s*include|\bworktree\s*=|\bworktreeconfig\s*=/im;

function configIsDangerous(path: string): boolean {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return false;
	}
	return RUNS_PROGRAM.test(text) || REDIRECTS.test(text);
}

function holdsPlantedRepository(folder: string): boolean {
	const dotGit = join(folder, ".git");
	if (isFile(dotGit)) return true;
	if (!isDirectory(dotGit)) return false;
	return (
		configIsDangerous(join(dotGit, "config")) ||
		configIsDangerous(join(dotGit, "config.worktree"))
	);
}

/**
 * Whether `folder`, or a folder above it, holds a repository of its own that
 * git would read the configuration of in a way that can run a program or move
 * the work tree: a `.git` file that points elsewhere, or a `.git` folder whose
 * config (or `config.worktree`) names one, or includes another file. Git
 * searches upward, so every folder from `folder` up to (not including) `stop`
 * is looked at; with no `stop`, up to the root.
 */
export function plantedRepositoryIn(folder: string, stop?: string): boolean {
	let current = folder;
	for (let depth = 0; depth < MAX_DEPTH; depth++) {
		if (current === stop) return false;
		if (holdsPlantedRepository(current)) return true;
		const parent = dirname(current);
		if (parent === current) return false;
		current = parent;
	}
	return false;
}
