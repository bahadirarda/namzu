import assert from "node:assert/strict";
import { test } from "node:test";

import { comparablePath, isOwnedTestRoot } from "../test-scratch-root.mjs";

const tmp = "C:\\Users\\runneradmin\\AppData\\Local\\Temp";

test("windows: the exact child of the temporary folder is owned", () => {
	assert.ok(isOwnedTestRoot(`${tmp}\\nz-onExT1`, tmp, "win32"));
});

test("windows: drive letter and path case do not matter", () => {
	assert.ok(
		isOwnedTestRoot(
			"c:\\users\\RunnerAdmin\\appdata\\local\\temp\\nz-onExT1",
			tmp,
			"win32",
		),
	);
});

test("windows: both slash kinds and a trailing separator are the same folder", () => {
	assert.ok(
		isOwnedTestRoot(
			"C:/Users/runneradmin/AppData/Local/Temp/nz-onExT1",
			tmp,
			"win32",
		),
	);
	assert.ok(isOwnedTestRoot(`${tmp}\\nz-onExT1`, `${tmp}\\`, "win32"));
	assert.ok(
		isOwnedTestRoot(
			`${tmp}\\nz-onExT1`,
			"C:/Users/runneradmin/AppData/Local/Temp/",
			"win32",
		),
	);
});

test("windows: refuses other folders, nested ones, short suffixes and wrong prefixes", () => {
	assert.ok(
		!isOwnedTestRoot("C:\\Users\\runneradmin\\nz-onExT1", tmp, "win32"),
	);
	assert.ok(!isOwnedTestRoot(`${tmp}\\other\\nz-onExT1`, tmp, "win32"));
	assert.ok(!isOwnedTestRoot(`${tmp}\\nz-abc`, tmp, "win32"));
	assert.ok(!isOwnedTestRoot(`${tmp}\\xx-onExT1`, tmp, "win32"));
	assert.ok(
		!isOwnedTestRoot(
			"D:\\Users\\runneradmin\\AppData\\Local\\Temp\\nz-onExT1",
			tmp,
			"win32",
		),
	);
});

test("windows: an 8.3 short spelling is not silently treated as the long one", () => {
	assert.ok(
		!isOwnedTestRoot(
			"C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\nz-onExT1",
			tmp,
			"win32",
		),
	);
});

test("posix: comparison stays exact", () => {
	assert.ok(isOwnedTestRoot("/tmp/nz-abcdef", "/tmp", "linux"));
	assert.ok(!isOwnedTestRoot("/TMP/nz-abcdef", "/tmp", "linux"));
	assert.ok(!isOwnedTestRoot("/tmp/sub/nz-abcdef", "/tmp", "linux"));
	assert.ok(!isOwnedTestRoot("/etc/nz-abcdef", "/tmp", "linux"));
	assert.ok(!isOwnedTestRoot("/tmp/nz-abc", "/tmp", "linux"));
	assert.notEqual(
		comparablePath("/tmp/A", "linux"),
		comparablePath("/tmp/a", "linux"),
	);
});

test("windows: a sibling folder sharing the temporary folder's prefix is refused", () => {
	assert.ok(!isOwnedTestRoot(`${tmp}X\\nz-onExT1`, tmp, "win32"));
	assert.ok(!isOwnedTestRoot(`${tmp}\\..\\TempX\\nz-onExT1`, tmp, "win32"));
});

test("windows: a UNC temporary folder matches only itself", () => {
	const unc = "\\\\server\\share\\Temp";
	assert.ok(isOwnedTestRoot(`${unc}\\nz-onExT1`, unc, "win32"));
	assert.ok(isOwnedTestRoot("//SERVER/share/temp/nz-onExT1", unc, "win32"));
	assert.ok(!isOwnedTestRoot("\\\\server\\share\\TempX\\nz-onExT1", unc, "win32"));
	assert.ok(!isOwnedTestRoot(`${tmp}\\nz-onExT1`, unc, "win32"));
});
