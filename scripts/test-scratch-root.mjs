import { Buffer } from "node:buffer";
import { mkdirSync, mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";

export const TEST_ROOT_PREFIX = "nz-";
const MAX_TEMP_BYTES = 50;

export function testScratchBases() {
	return process.platform === "win32"
		? [tmpdir()]
		: [tmpdir(), "/tmp", "/private/tmp"];
}

export function createTestScratchRoot(bases = testScratchBases()) {
	const failures = [];
	for (const base of bases) {
		let root;
		try {
			const parent = realpathSync(base);
			// Use the canonical spelling because peer runtime paths resolve symlinks.
			checkBudget(join(parent, `${TEST_ROOT_PREFIX}XXXXXX`, "t"));
			root = mkdtempSync(join(parent, TEST_ROOT_PREFIX));
			const temporaryFiles = join(root, "t");
			checkBudget(temporaryFiles);
			mkdirSync(temporaryFiles, { mode: 0o700 });
			return { root, parent, temporaryFiles };
		} catch (error) {
			if (root) rmdirSync(root);
			failures.push(`${base}: ${error.message}`);
		}
	}
	const variable = process.platform === "win32" ? "TEMP" : "TMPDIR";
	throw new Error(
		`Cannot create a test scratch directory. Set ${variable} to a short writable directory. ${failures.join("; ")}`,
	);
}

function checkBudget(path) {
	if (process.platform === "win32") return;
	const bytes = Buffer.byteLength(path);
	if (bytes > MAX_TEMP_BYTES) {
		throw new Error(
			`Test scratch path is ${bytes} bytes, over the ${MAX_TEMP_BYTES}-byte budget for Unix socket fixtures`,
		);
	}
}

/**
 * Canonical spelling of a path for comparison. On Windows the file system is
 * case-insensitive and accepts both slash kinds, so the same folder can be
 * spelled several ways (`C:\\Users\\x`, `c:/users/X/`); POSIX paths are
 * compared exactly.
 */
export function comparablePath(value, platform = process.platform) {
	if (platform !== "win32") return value;
	const normalized = path.win32.normalize(value).replace(/[\\/]+$/, "");
	return normalized.toLowerCase();
}

/**
 * Whether `candidate` is a direct child of `temporaryRoot` named like a test
 * scratch root. Anything else, on any platform, is refused.
 */
export function isOwnedTestRoot(
	candidate,
	temporaryRoot,
	platform = process.platform,
) {
	const lib = platform === "win32" ? path.win32 : path.posix;
	const name = lib.basename(candidate);
	const suffix = name.slice(TEST_ROOT_PREFIX.length);
	return (
		comparablePath(lib.dirname(candidate), platform) ===
			comparablePath(temporaryRoot, platform) &&
		name.startsWith(TEST_ROOT_PREFIX) &&
		suffix.length >= 6 &&
		!suffix.includes("/") &&
		!suffix.includes("\\")
	);
}
