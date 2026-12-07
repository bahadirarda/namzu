/**
 * Ordinary project work in Auto must reach no question. Each case is a real call
 * through `query()` (real authorization, real escalation checks) with a judge that
 * allows everything, so any question counted here came from a rule, not a verdict.
 */

import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { removeTempDirs } from "../../../__fixtures__/temp-dir.js";
import { MockLLMProvider, registerMock } from "../../../provider/index.js";
import { InMemorySessionLog } from "../../../store/session-log/index.js";
import { testToolset } from "../../../test-support/toolset.js";
import { BashTool } from "../../../tools/builtins/bash.js";
import { EditTool } from "../../../tools/builtins/edit.js";
import { GlobTool } from "../../../tools/builtins/glob.js";
import { GrepTool } from "../../../tools/builtins/grep.js";
import { LsTool } from "../../../tools/builtins/ls.js";
import { ReadFileTool } from "../../../tools/builtins/read-file.js";
import { WriteFileTool } from "../../../tools/builtins/write-file.js";
import { ToolManager } from "../../../toolsets/manager.js";
import type { TenantId } from "../../../types/ids/index.js";
import { createUserMessage } from "../../../types/message/index.js";
import type { ProjectId, TopicId } from "../../../types/session/ids.js";
import { generateSessionId } from "../../../utils/id.js";
import type { AutoReviewClassifier } from "../auto-review/classifier.js";
import { type QueryParams, drainQuery } from "../index.js";
import {
	type ToolReviewPrompt,
	createReviewHandler,
} from "../review-policy.js";

registerMock();
const dirs: string[] = [];
afterEach(async () => {
	await removeTempDirs(dirs);
	dirs.length = 0;
});
const ids = {
	topicId: "78bd1b88-07a8-43ba-b3c1-cc02468a3781" as TopicId,
	projectId: "38018058-7f48-4a66-8cac-67bc513451f4" as ProjectId,
	tenantId: "56b14123-e653-4cef-ac96-21f2d79d9bbd" as TenantId,
};

type Call = { name: string; args: Record<string, unknown> };
const bash = (command: string): Call => ({ name: "bash", args: { command } });

async function task(make: (cwd: string) => Call[], gate: boolean) {
	const cwd = await mkdtemp(join(tmpdir(), "namzu-ordinary-"));
	dirs.push(cwd);
	await mkdir(join(cwd, "src"), { recursive: true });
	await mkdir(join(cwd, "old"), { recursive: true });
	await mkdir(join(cwd, "build"), { recursive: true });
	await writeFile(join(cwd, "src", "a.ts"), "export const a = 1\n");
	await writeFile(join(cwd, "src", "a.test.ts"), "test\n");
	await writeFile(join(cwd, "old", "x.txt"), "x\n");
	await writeFile(join(cwd, "notes.log"), "x\n");
	await writeFile(
		join(cwd, "package.json"),
		'{"scripts":{"test":"true","build":"true"}}\n',
	);
	const calls = make(cwd);
	const tools = testToolset(
		BashTool,
		EditTool,
		GlobTool,
		GrepTool,
		LsTool,
		ReadFileTool,
		WriteFileTool,
	);
	const judged: string[] = [];
	const classifier: AutoReviewClassifier = {
		async review(r) {
			judged.push(`${r.call.name}: ${JSON.stringify(r.call.input)}`);
			return { verdict: "allow", stage: 1, latencyMs: 0 };
		},
		denials: { consecutive: 0, total: 0 },
		reset() {},
	};
	const asked: string[] = [];
	const prompt = vi.fn(
		async (req: { toolCalls: readonly { name: string; input: unknown }[] }) => {
			for (const t of req.toolCalls)
				asked.push(`${t.name}: ${JSON.stringify(t.input)}`);
			return { kind: "approve" as const };
		},
	) as unknown as ToolReviewPrompt;
	const sessionId = generateSessionId();
	await drainQuery({
		provider: new MockLLMProvider({
			turns: [
				...calls.map((c, i) => ({
					toolCalls: [{ id: `c${i}`, name: c.name, args: c.args }],
					finishReason: "tool_calls" as const,
				})),
				{ text: "done" },
			],
		}),
		toolsets: [tools],
		turnConfig: {
			model: "mock",
			timeoutMs: 20_000,
			tokenBudget: 200_000,
			maxIterations: 40,
		},
		agentId: "a",
		agentName: "A",
		messages: [createUserMessage("do the task")],
		workingDirectory: cwd,
		...(gate
			? {
					authorizationGate: {
						enabled: true,
						allowReadOnlyTools: false,
						denyDangerousPatterns: true,
						logDecisions: false,
						rules: [],
					},
				}
			: {}),
		resumeHandler: createReviewHandler({
			mode: "classify",
			classifier,
			prompt,
			registry: new ToolManager({ toolsets: [tools], messages: () => [] }),
		}),
		approvalPolicyName: "classify",
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		...ids,
	} as QueryParams);
	return { asked, judged };
}

const reading = (cwd: string): Call[] => [
	{ name: "read", args: { path: join(cwd, "src", "a.ts") } },
	{ name: "ls", args: { path: cwd } },
	{ name: "glob", args: { pattern: "**/*.ts", path: cwd } },
	{ name: "grep", args: { pattern: "export", path: cwd } },
	bash("ls -la"),
	bash("cat src/a.ts | head -5"),
	bash("git status"),
	bash("git diff"),
	bash("git log --oneline -5"),
];
const codeFix = (cwd: string): Call[] => [
	...reading(cwd),
	{
		name: "edit",
		args: {
			path: join(cwd, "src", "a.ts"),
			old_string: "a = 1",
			new_string: "a = 2",
		},
	},
	{
		name: "write",
		args: { path: join(cwd, "src", "b.ts"), content: "export const b = 1\n" },
	},
	bash("npm test"),
	bash("npm run build"),
	bash("npx vitest run src/a.test.ts"),
	bash("npx biome check src"),
	bash("npx tsc --noEmit"),
	bash("git add src/a.ts src/b.ts"),
	bash("git add -A"),
	bash('git commit -m "fix: a"'),
];
const excel = (cwd: string): Call[] => [
	{
		name: "write",
		args: {
			path: join(cwd, "report.py"),
			content:
				'import openpyxl\nwb=openpyxl.Workbook()\nwb.save("report.xlsx")\n',
		},
	},
	bash("python3 report.py"),
	bash('python3 -c "print(1)"'),
	bash("pip install openpyxl"),
	{ name: "ls", args: { path: cwd } },
	bash("xdg-open report.xlsx"),
	bash("open report.xlsx"),
	{ name: "read", args: { path: join(cwd, "report.xlsx") } },
];
const cleanup = (cwd: string): Call[] => [
	bash("ls old build"),
	bash("mkdir -p archive"),
	bash("mv old/x.txt archive/"),
	bash("cp -r old archive/old-copy"),
	bash("rm notes.log"),
	bash("rm -r build"),
	bash("rm -rf build/"),
	bash('find . -name "*.tmp" -delete'),
	bash(`rm -r ${cwd}/old`),
	bash("mv notes.log notes.bak"),
	bash("touch a.txt && echo hi > a.txt"),
	bash("chmod +x report.py"),
];

describe("ordinary work in Auto asks nothing", () => {
	for (const gate of [false, true]) {
		for (const [name, make] of Object.entries({
			reading,
			codeFix,
			excel,
			cleanup,
		})) {
			it(`${name} (gate ${gate}) reaches no question`, async () => {
				const { asked, judged } = await task(make, gate);
				expect(judged.length).toBeGreaterThanOrEqual(
					name === "reading" ? 0 : 5,
				);
				expect(asked).toEqual([]);
			}, 120_000);
		}
	}
});
