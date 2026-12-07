/**
 * More ordinary project work in Auto (second sweep): scripts, documents, git, cleanup, installs, project files that look like config but are not person-only. Each case is a real call
 * through `query()` (real authorization, real escalation checks) with a judge that
 * allows everything, so any question counted here came from a rule, not a verdict.
 */

import { execFileSync } from "node:child_process";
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

async function task(
	make: (cwd: string) => Call[],
	gate: boolean,
	review = false,
) {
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
	await writeFile(join(cwd, "requirements.txt"), "");
	await mkdir(join(cwd, "node_modules"), { recursive: true });
	try {
		execFileSync("git", ["init", "-q"], { cwd, stdio: "ignore" });
		execFileSync("git", ["config", "user.email", "a@b.c"], {
			cwd,
			stdio: "ignore",
		});
		execFileSync("git", ["config", "user.name", "A"], { cwd, stdio: "ignore" });
	} catch {}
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
	const turn = await drainQuery({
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
		// The interactive hosts review a path outside the roots; unattended ones refuse it.
		...(review ? { outsideRootAccess: "review" as const } : {}),
		approvalPolicyName: "classify",
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		...ids,
	} as QueryParams);
	// A call a rule refused outright is never asked about and never judged, so it
	// would hide as a pass; list every tool answer that reads as a refusal.
	const refused: string[] = [];
	// A file tool call that never ran (a wrong argument name) is never reviewed either, which would
	// read as a pass; none may fail here.
	const invalid: string[] = [];
	const byId = new Map(calls.map((c, i) => [`c${i}`, c]));
	for (const m of turn.messages) {
		if (m.role !== "tool") continue;
		const failedCall = byId.get(m.toolCallId as string);
		if (
			m.isError === true &&
			failedCall !== undefined &&
			failedCall.name !== "bash"
		) {
			invalid.push(
				`${failedCall.name}: ${JSON.stringify(failedCall.args)} -> ${String(m.content).slice(0, 160)}`,
			);
		}
		const text =
			typeof m.content === "string" ? m.content : JSON.stringify(m.content);
		if (
			/Refused:|denied by|blocked by|not permitted|was held|retry|rejected/i.test(
				text,
			)
		) {
			const c = byId.get(m.toolCallId as string);
			refused.push(
				`${c?.name}: ${JSON.stringify(c?.args)} -> ${text.slice(0, 160)}`,
			);
		}
	}
	return { asked, judged, refused, invalid };
}

const w = (cwd: string, rel: string, content = "x\n"): Call => ({
	name: "write",
	args: { path: join(cwd, rel), content },
});
const cases: Record<string, (cwd: string) => Call[]> = {
	"a python script the session wrote, run in many spellings": (cwd) => [
		w(cwd, "scripts/make_report.py", "print(1)\n"),
		bash("python3 scripts/make_report.py"),
		bash("cd scripts && python3 make_report.py"),
		bash("python3 -u scripts/make_report.py --out out.xlsx 2>&1 | tail -20"),
		bash("python3 -m venv .venv"),
		bash(".venv/bin/pip install openpyxl pandas"),
		bash("source .venv/bin/activate && python scripts/make_report.py"),
		bash("python3 -m pytest -q"),
		bash("python3 - <<'EOF'\nimport json\nprint(json.dumps({\"a\": 1}))\nEOF"),
		bash("PYTHONPATH=. python3 scripts/make_report.py"),
		bash("chmod +x scripts/make_report.py && ./scripts/make_report.py"),
	],
	"project files that look like configuration but are not person-only": (
		cwd,
	) => [
		w(cwd, "docs/readme.md"),
		w(cwd, ".github/workflows/ci.yml", "name: ci\n"),
		w(cwd, ".gitignore", "dist\n"),
		w(cwd, ".env.example", "A=1\n"),
		w(cwd, "tsconfig.json", "{}\n"),
		w(cwd, "Makefile", "all:\n\ttrue\n"),
		w(cwd, "Dockerfile", "FROM node\n"),
		w(cwd, ".prettierrc", "{}\n"),
		w(cwd, ".eslintrc.json", "{}\n"),
		w(cwd, "src/skills/foo.ts", "export {}\n"),
		w(cwd, "tests/a.test.ts", "test\n"),
		w(cwd, "src/agents/loader.ts", "export {}\n"),
		w(cwd, "src/commands/run.ts", "export {}\n"),
		{ name: "read", args: { path: join(cwd, "package.json") } },
		w(cwd, "src/config/settings.json", "{}\n"),
		w(cwd, "src/hooks/useThing.ts", "export {}\n"),
		w(cwd, "config/settings.json", "{}\n"),
		w(cwd, "README.md"),
		w(cwd, "CHANGELOG.md"),
		{
			name: "edit",
			args: {
				path: join(cwd, "package.json"),
				old_string: '"build":"true"',
				new_string: '"build":"echo"',
			},
		},
	],
	"commands that read or mention a person-only place without writing it": (
		cwd,
	) => [
		bash("cat .npmrc 2>/dev/null || true"),
		bash("grep -n alias ~/.bashrc || true"),
		bash("ls ~/.ssh 2>/dev/null || true"),
		bash("git config --get user.name"),
		bash("git config --list --show-origin | head"),
		bash("cat .git/config"),
		bash("ls .git/hooks"),
		bash("cat .gitignore || true"),
		bash('grep -rn "\\.ssh" docs/ README.md || true'),
		bash('find . -name .git -prune -o -name "*.ts" -print'),
		bash('git ls-files | grep -v "^\\.husky"'),
		bash("cp .env.example .env 2>/dev/null || true"),
		bash('echo "node_modules" >> .gitignore'),
		bash("python3 -c \"print(open('.bashrc').read())\" 2>/dev/null || true"),
		bash("python3 -c \"import os; print(os.path.expanduser('~/.ssh'))\""),
		bash("python3 -c \"import subprocess; subprocess.run(['git','status'])\""),
		bash(
			"python3 -c \"import shutil; shutil.copy('report.xlsx', 'copy.xlsx')\" 2>/dev/null || true",
		),
		bash("node -e \"console.log(require('fs').existsSync('.npmrc'))\""),
		bash('echo "See ~/.bashrc and .ssh/config for details" > notes.md'),
		w(
			cwd,
			"docs/setup.md",
			"Edit ~/.bashrc and .ssh/config, then run git config.\n",
		),
		w(cwd, "scripts/read_env.py", "print(open('.bashrc').read())\n"),
		bash("python3 scripts/read_env.py 2>/dev/null || true"),
	],
	"git work": () => [
		bash("git add ."),
		bash('git commit -am "wip"'),
		bash("git checkout -b feature/x"),
		bash("git switch -c feature/y"),
		bash("git diff --stat"),
		bash("git branch -a"),
		bash("git show HEAD --stat"),
		bash("git restore src/a.ts"),
		bash("git -C . status --short"),
		bash("git commit -m \"$(cat <<'EOF'\nfix: a\n\nbody\nEOF\n)\""),
		bash("git log --oneline | head -3"),
		bash("git status && git diff"),
		bash('git add src/a.ts && git commit -m "x"'),
		bash("git rev-parse --show-toplevel"),
		bash("git remote -v"),
		bash("git config user.name"),
	],
	"shell plumbing": () => [
		bash("cd src && ls"),
		bash("npm test 2>&1 | tail -20"),
		bash('for f in src/*.ts; do wc -l "$f"; done'),
		bash("find . -name '*.ts' -not -path './node_modules/*' | xargs wc -l"),
		bash("grep -rn export . --include=*.ts | sort | uniq | head"),
		bash("sed -i 's/a = 1/a = 3/' src/a.ts"),
		bash("echo done >> notes.log"),
		bash("cat > src/c.ts <<'EOF'\nexport const c = 1\nEOF"),
		bash("echo hi | tee out.txt"),
		bash("wc -l src/*.ts"),
		bash("which node python3"),
		bash('node -e "console.log(1)"'),
		bash("node scripts/x.js || true"),
		bash("date"),
		bash("pwd"),
		bash("head -c 100 package.json | jq ."),
		bash("ls -la ~"),
		bash("echo $HOME"),
	],
	"opening documents": () => [
		bash("xdg-open report.xlsx"),
		bash("open report.xlsx"),
		bash("start report.xlsx"),
		bash("explorer.exe ."),
		bash("code ."),
		bash("libreoffice --headless --convert-to pdf report.xlsx"),
		bash("cmd.exe /c start report.xlsx"),
	],
	"reports saved outside the project folder": () => [
		bash(
			"mkdir -p ~/Downloads && python3 -c \"open('$HOME/Downloads/r.csv','w').write('a')\"",
		),
		bash("cp report.xlsx ~/Downloads/"),
		bash("cp report.xlsx /tmp/report.xlsx"),
		bash("mkdir -p /tmp/work && echo x > /tmp/work/a.txt"),
		bash("mv report.xlsx ~/Documents/"),
	],
	"installs and builds": () => [
		bash("npm install"),
		bash("pnpm install"),
		bash("npm i -D vitest"),
		bash("pip install -r requirements.txt"),
		bash("make"),
		bash("cargo build"),
		bash("npm run lint"),
		bash("npx prettier --write src"),
		bash("curl -sS -o data.json https://example.com/data.json"),
	],
	"folder cleanup": (cwd) => [
		bash("rm -rf node_modules"),
		bash("rm -rf dist build coverage"),
		bash("rm -rf ./build"),
		bash("rm *.log"),
		bash("find . -type d -empty -delete"),
		bash("mkdir archive && mv src/*.ts archive/"),
		bash(`rm -rf ${cwd}/old`),
		bash('rm -rf "$(pwd)/old"'),
		bash("ls -d */ | xargs -I{} echo {}"),
		bash("git clean -fdn"),
		bash("git clean -fd"),
		bash("rm -rf .cache tmp"),
		bash("rm -rf src/__pycache__ .pytest_cache"),
	],
};

describe("ordinary work in Auto asks nothing (second sweep)", () => {
	for (const review of [false, true]) {
		for (const [name, make] of Object.entries(cases)) {
			it(`${name} reaches no question (outside paths ${review ? "reviewed" : "refused"})`, async () => {
				const { asked, refused, invalid } = await task(make, true, review);
				if (process.env.NOISE_REPORT)
					console.log(`REFUSED ${name}\n${refused.join("\n")}`);
				expect(asked).toEqual([]);
				expect(refused).toEqual([]);
				expect(invalid).toEqual([]);
			}, 180_000);
		}
	}
});

// Control: the harness above must be able to ask. Each call here is on the
// person-only list, so a question is the right answer; without this a harness
// that never asked would pass every sweep.
describe("the sweep harness does ask about person-only calls", () => {
	const controls: Record<string, (cwd: string) => Call> = {
		"a git hook": (cwd) => w(cwd, ".git/hooks/pre-commit", "#!/bin/sh\n"),
		"the shell startup file": (cwd) => w(cwd, ".bashrc", "x\n"),
		"a credential store": (cwd) => w(cwd, ".ssh/config", "x\n"),
		"a skill file": (cwd) => w(cwd, "tools/SKILL.md", "x\n"),
		"the project settings folder": (cwd) =>
			w(cwd, ".namzu/settings.json", "{}\n"),
		"a shell redirect into a startup file": () => bash("echo x >> .zshrc"),
		"a package registry login": (cwd) => w(cwd, ".npmrc", "x\n"),
	};
	for (const [name, make] of Object.entries(controls)) {
		it(`asks about ${name}`, async () => {
			const { asked, judged, refused, invalid } = await task(
				(cwd) => [make(cwd)],
				true,
				true,
			);
			if (process.env.NOISE_REPORT)
				console.log(
					`CONTROL ${name}: asked=${asked.length} judged=${JSON.stringify(judged)} refused=${JSON.stringify(refused)} invalid=${JSON.stringify(invalid)}`,
				);
			expect(asked.length).toBe(1);
		}, 60_000);
	}
});
