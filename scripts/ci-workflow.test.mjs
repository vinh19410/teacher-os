import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const ciPath = join(repoRoot, ".github/workflows/ci.yml");
const qualityPath = join(repoRoot, ".github/workflows/quality.yml");
const e2ePath = join(repoRoot, ".github/workflows/e2e.yml");
const e2eSmokePath = join(repoRoot, ".github/workflows/e2e-smoke.yml");
const setupActionPath = join(
	repoRoot,
	".github/actions/setup-workspace/action.yml",
);
const deployPath = join(repoRoot, ".github/workflows/deploy.yml");
const stagingPath = join(repoRoot, ".github/workflows/deploy-staging.yml");
const alchemyPath = join(repoRoot, "packages/infra/alchemy.run.ts");
function stripInlineCommentOutsideQuotes(line) {
	let quote = null;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (quote) {
			if (ch === "\\" && quote === '"') {
				i++;
			} else if (ch === quote) {
				quote = null;
			}
		} else if (ch === '"' || ch === "'") {
			quote = ch;
		} else if (ch === "#" && i > 0 && /\s/.test(line[i - 1])) {
			return line.slice(0, i).trimEnd();
		}
	}
	return line;
}

function stripComments(yaml) {
	return yaml
		.split("\n")
		.filter((line) => !/^\s*#/.test(line))
		.map(stripInlineCommentOutsideQuotes)
		.join("\n");
}

function extractJobBlock(yaml, jobName) {
	const lines = yaml.split("\n");
	let inJobs = false;
	let start = -1;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^jobs:\s*$/.test(line)) {
			inJobs = true;
			continue;
		}
		if (!inJobs) continue;
		if (/^\S/.test(line) && !/^\s*#/.test(line)) {
			return start === -1 ? null : lines.slice(start, i).join("\n");
		}
		if (line === `  ${jobName}:` || line.startsWith(`  ${jobName}: `)) {
			start = i;
			continue;
		}
		if (start !== -1 && /^ {2}[a-zA-Z0-9_-]+:/.test(line)) {
			return lines.slice(start, i).join("\n");
		}
	}
	return start === -1 ? null : lines.slice(start).join("\n");
}

function splitJobSteps(jobBlock) {
	const stepsIndex = jobBlock.search(/^ {4}steps:[ \t]*$/m);
	if (stepsIndex === -1) return [];
	const stepsBody = jobBlock
		.slice(stepsIndex)
		.replace(/^ {4}steps:[ \t]*\n?/, "");
	return stepsBody
		.split(/(?=^ {6}- )/m)
		.map((s) => s.trimEnd())
		.filter((s) => s.startsWith("      - "));
}

const READYZ_AFTER_FAILED_DEPLOY = {
	name: "Check API readiness after a failed deploy (/readyz)",
	condition:
		"failure() && steps.deploy.outcome == 'failure' && !inputs.dry_run",
};
const REHEARSAL_STEPS = [
	{
		name: "Prepare failed-migration rehearsal",
		condition: "inputs.rehearse_failed_migration",
	},
	{
		name: "Verify failed-migration rehearsal",
		condition:
			"failure() && steps.deploy.outcome == 'failure' && inputs.rehearse_failed_migration && !inputs.dry_run",
	},
	{
		name: "Reject a rehearsal that deployed",
		condition: "inputs.rehearse_failed_migration && !inputs.dry_run",
	},
];

/**
 * Steps of a deploy job without the few that may run under another condition.
 * Each of those must exist once with exactly the listed `if`, so nothing else
 * can use `failure()` to get past a gate.
 */
function assertConditionalSteps(deployJob, allowed, workflowLabel) {
	const steps = splitJobSteps(deployJob);
	const exempt = allowed.map(({ name, condition }) => {
		const matches = steps.filter((step) =>
			step.startsWith(`      - name: ${name}\n`),
		);
		assert.equal(
			matches.length,
			1,
			`${workflowLabel} must have exactly one "${name}" step`,
		);
		assert.deepEqual(
			matches[0].match(/^ {8}if: .*$/gm),
			[`        if: \${{ ${condition} }}`],
			`${workflowLabel} "${name}" must run only under its exact condition`,
		);
		return matches[0];
	});
	return steps.filter((step) => !exempt.includes(step));
}

/** What a deploy step needs so that its failure is seen and then checked. */
function assertFailedDeployIsChecked(deployJob, workflowLabel) {
	const steps = splitJobSteps(deployJob);
	const deployIndex = steps.findIndex((step) =>
		step.startsWith("      - name: Deploy to Cloudflare "),
	);
	assert.match(steps[deployIndex], /^ {8}id: deploy$/m);
	const command = steps[deployIndex].match(/^ {8}run: (.*)$/m)[1];
	if (command.includes(" | ")) {
		assert.match(
			steps[deployIndex],
			/^ {8}shell: bash$/m,
			`${workflowLabel} pipes the deploy: only an explicit bash shell sets pipefail, without it a failed deploy turns green`,
		);
	}
	assert.doesNotMatch(
		command.replace(/\$\{\{.*?\}\}/g, ""),
		/\|\||;/,
		`${workflowLabel} deploy command must not swallow its exit code`,
	);
	const checkIndex = steps.findIndex((step) =>
		step.includes(READYZ_AFTER_FAILED_DEPLOY.name),
	);
	const minutes = (block, indent) =>
		Number(
			block.match(
				new RegExp(`^ {${indent}}timeout-minutes: (\\d+)$`, "m"),
			)?.[1],
		);
	const setupMinutes = 3;
	const spent = steps
		.slice(0, checkIndex + 1)
		.reduce((sum, step) => sum + (minutes(step, 8) || 0), setupMinutes);
	assert.ok(
		spent < minutes(deployJob, 4),
		`${workflowLabel} steps up to the readiness check may take ${spent} minutes, over the job limit: a job timeout skips the check`,
	);
	assert.ok(checkIndex > deployIndex);
	assert.match(steps[checkIndex], /curl [^\n]*--max-time \d+/);
	assert.match(steps[checkIndex], /"\$API_READY_URL"/);
	assert.match(steps[checkIndex], /^ {10}exit 1$/m);
}

function assertReadOnlyWorkflowPermissions(code, workflowLabel) {
	assert.equal(
		(code.match(/\bpermissions:/g) ?? []).length,
		1,
		`${workflowLabel} must declare permissions exactly once at top-level (no job-level escalation)`,
	);
	assert.match(
		code,
		/^permissions:[ \t]*\n {2}contents:[ \t]*read[ \t]*(?:\n(?![ \t])|$)/m,
		`${workflowLabel} must grant only contents: read`,
	);
}

/** Đọc artifact của lượt chạy khác cần `actions: read`; ngoài ra không có quyền nào. */
function assertArtifactReaderPermissions(code, workflowLabel) {
	assert.equal(
		(code.match(/\bpermissions:/g) ?? []).length,
		1,
		`${workflowLabel} must declare permissions exactly once at top-level (no job-level escalation)`,
	);
	assert.match(
		code,
		/^permissions:[ \t]*\n {2}contents:[ \t]*read[ \t]*\n {2}actions:[ \t]*read[ \t]*\n(?![ \t])/m,
		`${workflowLabel} must grant only contents: read and actions: read`,
	);
}

/** Giá trị người dùng nhập chỉ được tới shell qua biến môi trường. */
function assertNoExpressionInShell(code, workflowLabel) {
	const commands = [
		...code.matchAll(/^( *)run: *(.*(?:\n(?:\1 +.*|[ \t]*(?=\n)))*)/gm),
	].map((m) => m[2]);
	assert.ok(commands.length > 0, `${workflowLabel} has no run step`);
	for (const command of commands) {
		assert.ok(
			!command.includes("${{"),
			`${workflowLabel} must not put an expression into a shell command: ${command}`,
		);
	}
}

const TRIAL_SCRIPT = "../../apps/server/scripts/merge-trial-snapshot.ts";

/** Hai workflow chụp cùng một cách, chỉ khác môi trường và tên chế độ. */
function assertTrialSteps(code, { stage, prefix, label }) {
	const steps = code.split(/^ {6}- (?=name: |uses: )/m).slice(1);
	const named = (name) => {
		const found = steps.filter((step) => step.startsWith(`name: ${name}\n`));
		assert.equal(found.length, 1, name);
		return found[0];
	};
	const secretsOf = (step) =>
		[...step.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]).sort();
	const conditionOf = (step) => step.match(/^ {8}if: \$\{\{ (.+) \}\}$/m)?.[1];
	const trialSteps = steps.filter((step) => step.includes(TRIAL_SCRIPT));
	assert.equal(trialSteps.length, 2);
	for (const step of trialSteps) {
		assert.deepEqual(step.match(/--stage[= ]\S+/g), [`--stage ${stage}`]);
	}

	const [take, compare] = trialSteps;
	assert.equal(conditionOf(take), `inputs.mode == '${prefix}snapshot'`);
	assert.match(take, /--mode snapshot /);
	assert.deepEqual(secretsOf(take), [
		"BETTER_AUTH_SECRET",
		"CLOUDFLARE_ACCOUNT_ID",
		"CLOUDFLARE_API_TOKEN",
	]);
	assert.equal(conditionOf(compare), `inputs.mode == '${prefix}compare'`);
	assert.match(compare, /--mode compare /);
	assert.deepEqual(secretsOf(compare), ["BETTER_AUTH_SECRET"]);
	assert.doesNotMatch(code, /--mode[= ]reveal/);

	const download = named("Download the snapshots");
	assert.deepEqual(secretsOf(download), []);
	assert.match(
		download,
		new RegExp(`run: bash scripts/download-merge-trial\\.sh ${stage} `),
	);

	const snapshot = named("Upload the encrypted snapshot");
	const report = named("Upload the encrypted report");
	assert.ok(
		snapshot.includes(
			`path: \${{ runner.temp }}/merge-trial/\${{ inputs.${label} }}.sealed\n`,
		),
	);
	assert.ok(
		snapshot.includes(
			`name: merge-trial-${stage}-\${{ inputs.${label} }}-\${{ github.run_id }}\n`,
		),
	);
	assert.match(snapshot, /if-no-files-found: error\n/);
	assert.match(
		report,
		/path: \$\{\{ runner\.temp \}\}\/merge-trial\/report\.sealed\n/,
	);
	for (const step of [snapshot, report]) {
		assert.match(step, /retention-days: 7\n/);
	}
}

test("workflow YAML helpers preserve quoted # tokens and slice trailing top-level blocks", () => {
	const stripped = stripComments(
		`  - run: echo "step #1" && echo ${"$"}{{ secrets.LEAK }} # trailing comment`,
	);
	assert.match(
		stripped,
		/\bsecrets\.LEAK\b/,
		"quoted # must never hide trailing secrets references",
	);
	assert.doesNotMatch(stripped, /trailing comment/);

	const sample = [
		"jobs:",
		"  first:",
		"    runs-on: ubuntu-latest",
		"  last:",
		"    runs-on: ubuntu-latest",
		"extra_top_level:",
		"  foo: bar",
	].join("\n");
	assert.equal(
		extractJobBlock(sample, "last"),
		"  last:\n    runs-on: ubuntu-latest",
	);
});

test("setup-workspace composite action installs locked workspace without secrets", () => {
	assert.equal(
		existsSync(setupActionPath),
		true,
		"missing .github/actions/setup-workspace/action.yml",
	);
	const raw = readFileSync(setupActionPath, "utf8");
	const code = stripComments(raw);

	assert.match(
		code,
		/using:\s*["']?composite["']?/,
		"must be composite action",
	);
	assert.match(code, /pnpm\/action-setup@v6/, "must setup pnpm");
	assert.match(code, /version:\s*10\.33\.1/, "must pin pnpm 10.33.1");
	assert.match(code, /actions\/setup-node@v7/, "must setup node");
	assert.match(code, /node-version:\s*24/, "must pin node 24");
	assert.match(code, /cache:\s*pnpm/, "must enable pnpm store cache");
	assert.match(
		code,
		/pnpm install --frozen-lockfile/,
		"must run frozen-lockfile install",
	);
	assert.doesNotMatch(
		code,
		/\bsecrets\b/,
		"setup-workspace action must never reference secrets",
	);
	assert.doesNotMatch(
		code,
		/GITHUB_ENV/,
		"setup-workspace action must not mutate GITHUB_ENV",
	);
});

test("reusable quality workflow defines the 4-job parallel quality gate without secrets or concurrency", () => {
	assert.equal(
		existsSync(qualityPath),
		true,
		"missing .github/workflows/quality.yml",
	);
	const raw = readFileSync(qualityPath, "utf8");
	const code = stripComments(raw);

	assert.match(code, /^\s*workflow_call:/m, "must trigger on workflow_call");
	assert.match(
		code,
		/^([ \t]*)turbo-cache:[ \t]*\n(?:\1[ \t]+[^\n]*\n)*?\1[ \t]+type:[ \t]*boolean[ \t]*\n(?:\1[ \t]+[^\n]*\n)*?\1[ \t]+default:[ \t]*false\b/m,
		"must declare boolean input turbo-cache (type: boolean, default: false) within its own block",
	);
	assertReadOnlyWorkflowPermissions(code, "quality.yml");
	assert.doesNotMatch(
		code,
		/^concurrency:/m,
		"quality.yml must not define concurrency (caller governs cancellation so deploys never cancel)",
	);
	assert.doesNotMatch(
		code,
		/\bsecrets\b/,
		"quality.yml must never reference or accept secrets",
	);
	assert.doesNotMatch(
		code,
		/continue-on-error/,
		"quality.yml must never use continue-on-error",
	);
	assert.doesNotMatch(
		code,
		/\b(always|failure)\s*\(|!\s*cancelled\s*\(/,
		"quality.yml must not override failure propagation with always()/failure()/!cancelled()",
	);
	assert.match(code, /VITE_SERVER_URL/, "must set dummy VITE_SERVER_URL");
	assert.match(
		code,
		/pnpm exec biome check \./,
		"must run read-only biome check",
	);
	assert.doesNotMatch(
		code,
		/biome check --write/,
		"must not mutate the tree with biome --write",
	);
	assert.match(code, /pnpm check-types/, "must run pnpm check-types");
	assert.match(code, /pnpm build/, "must run pnpm build");

	const headerBeforeJobs = code.split(/^jobs:\s*$/m)[0] ?? "";
	assert.doesNotMatch(
		headerBeforeJobs,
		/VITEST_SKIP_SLOW/,
		"VITEST_SKIP_SLOW must never be set at top-level env (would skip ledger everywhere)",
	);

	for (const jobName of [
		"checks",
		"test-web",
		"test-server",
		"test-workspace",
	]) {
		const block = extractJobBlock(code, jobName);
		assert.ok(block, `quality.yml must declare job ${jobName}`);
		assert.doesNotMatch(
			block,
			/^ {4}if:/m,
			`job ${jobName} must never declare job-level if: (skipped jobs satisfy needs: [quality])`,
		);
		assert.match(
			block,
			/uses:\s*\.\/\.github\/actions\/setup-workspace/,
			`job ${jobName} must use setup-workspace composite action`,
		);

		const steps = splitJobSteps(block);
		const restoreStep = steps.find((s) =>
			/uses:\s*actions\/cache\/restore@v6\b/.test(s),
		);
		assert.ok(
			restoreStep,
			`job ${jobName} must have an actions/cache/restore@v6 step`,
		);
		assert.match(
			restoreStep,
			/^\s*if:\s*inputs\.turbo-cache\s*&&\s*github\.event_name\s*!=\s*'push'\s*$/m,
			`job ${jobName} restore step must be gated on inputs.turbo-cache && github.event_name != 'push'`,
		);
		assert.match(
			restoreStep,
			new RegExp(`^\\s*key:\\s*turbo-${jobName}-`, "m"),
			`job ${jobName} restore step must namespace key with turbo-${jobName}-`,
		);

		const saveStep = steps.find((s) => /uses:\s*actions\/cache@v6\b/.test(s));
		assert.ok(saveStep, `job ${jobName} must have an actions/cache@v6 step`);
		assert.match(
			saveStep,
			/^\s*if:\s*inputs\.turbo-cache\s*&&\s*github\.event_name\s*==\s*'push'\s*$/m,
			`job ${jobName} cache save step must be gated on inputs.turbo-cache && github.event_name == 'push'`,
		);
		assert.match(
			saveStep,
			new RegExp(`^\\s*key:\\s*turbo-${jobName}-`, "m"),
			`job ${jobName} save step must namespace key with turbo-${jobName}-`,
		);
	}

	const webSteps = splitJobSteps(extractJobBlock(code, "test-web"));
	const webRunStep = webSteps.find((s) => /turbo run test/.test(s));
	assert.ok(webRunStep, "test-web must run turbo run test");
	assert.deepEqual(
		[...webRunStep.matchAll(/--filter=(\S+)/g)].map((m) => m[1]),
		["web"],
		"test-web must filter exclusively to web",
	);

	const serverSteps = splitJobSteps(extractJobBlock(code, "test-server"));
	const serverRunStep = serverSteps.find((s) => /turbo run test/.test(s));
	assert.ok(serverRunStep, "test-server must run turbo run test");
	assert.deepEqual(
		[...serverRunStep.matchAll(/--filter=(\S+)/g)].map((m) => m[1]),
		["server"],
		"test-server must filter exclusively to server",
	);
	assert.match(
		serverRunStep,
		/^\s*VITEST_SKIP_SLOW:\s*["']1["']\s*$/m,
		"test-server must set VITEST_SKIP_SLOW=1 on the exact turbo run test step",
	);

	const workspaceBlock = extractJobBlock(code, "test-workspace");
	const workspaceSteps = splitJobSteps(workspaceBlock);
	const workspaceRunStep = workspaceSteps.find((s) =>
		/turbo run test\b/.test(s),
	);
	assert.ok(workspaceRunStep, "test-workspace must run turbo run test");
	assert.deepEqual(
		[...workspaceRunStep.matchAll(/--filter=(\S+)/g)].map((m) => m[1]).sort(),
		["!server", "!web"],
		"test-workspace turbo run test must exclude only web and server so every other workspace package runs",
	);
	const ledgerRunStep = workspaceSteps.find((s) =>
		/turbo run test:ledger\b/.test(s),
	);
	assert.ok(
		ledgerRunStep,
		"test-workspace must run server#test:ledger so tuition ledger invariants stay gated",
	);
	assert.deepEqual(
		[...ledgerRunStep.matchAll(/--filter=(\S+)/g)].map((m) => m[1]),
		["server"],
		"test:ledger step must target server",
	);
	assert.doesNotMatch(
		workspaceBlock,
		/VITEST_SKIP_SLOW/,
		"test-workspace must never set VITEST_SKIP_SLOW (would skip ledger-invariants)",
	);

	const rootPkg = JSON.parse(
		readFileSync(join(repoRoot, "package.json"), "utf8"),
	);
	const rootTestScript = String(rootPkg.scripts?.test ?? "");
	assert.match(
		rootTestScript,
		/turbo run test/,
		"root test must invoke turbo run test",
	);
	assert.match(
		rootTestScript,
		/test:ci-workflow/,
		"root test must invoke the CI contract",
	);
	const rootSubTests = [
		...rootTestScript.matchAll(/\bpnpm\s+(test:[a-zA-Z0-9:-]+)/g),
	].map((m) => m[1]);
	assert.ok(
		rootSubTests.length >= 4,
		"expected at least 4 root contract test scripts in package.json",
	);
	for (const sub of rootSubTests) {
		assert.match(
			workspaceBlock,
			new RegExp(`\\bpnpm\\s+(?:run\\s+)?${sub.replace(/[-:]/g, "\\$&")}\\b`),
			`test-workspace must run root contract script ${sub}`,
		);
	}

	const checkScript = String(rootPkg.scripts?.check ?? "");
	assert.doesNotMatch(
		checkScript,
		/--write/,
		"root check must not mutate the tree",
	);
	assert.equal(
		checkScript,
		"biome check .",
		"root check must be a read-only biome check",
	);

	const turbo = JSON.parse(readFileSync(join(repoRoot, "turbo.json"), "utf8"));
	assert.deepEqual(
		turbo.tasks?.transit?.dependsOn,
		["^transit"],
		"turbo.json must declare transit: { dependsOn: ['^transit'] } for parallel test hashing",
	);
	assert.deepEqual(
		turbo.tasks?.test?.dependsOn,
		["transit"],
		"turbo.json test must depend on transit (prevents e2e->server#test duplicate 97-file execution while keeping upstream hash invalidation)",
	);
	assert.deepEqual(
		turbo.tasks?.["test:ledger"]?.dependsOn,
		["transit"],
		"turbo.json test:ledger must depend on transit",
	);
	assert.ok(
		Array.isArray(turbo.tasks?.test?.env) &&
			turbo.tasks.test.env.includes("VITEST_SKIP_SLOW") &&
			turbo.tasks.test.env.includes("VERIFY_DEPTH"),
		"turbo.json tasks.test.env must declare VITEST_SKIP_SLOW and VERIFY_DEPTH (strict env mode)",
	);
	assert.ok(
		!turbo.tasks?.test?.passThroughEnv?.includes("VITEST_SKIP_SLOW"),
		"VITEST_SKIP_SLOW must never be in passThroughEnv (would poison full-run cache)",
	);
	assert.ok(
		Array.isArray(turbo.tasks?.["test:ledger"]?.env) &&
			turbo.tasks["test:ledger"].env.includes("VITEST_SKIP_SLOW") &&
			turbo.tasks["test:ledger"].env.includes("VERIFY_DEPTH"),
		"turbo.json tasks['test:ledger'].env must declare VITEST_SKIP_SLOW and VERIFY_DEPTH",
	);
	assert.ok(
		!turbo.tasks?.["test:ledger"]?.passThroughEnv?.includes("VITEST_SKIP_SLOW"),
		"VITEST_SKIP_SLOW must never be in test:ledger passThroughEnv",
	);

	const serverTurboPath = join(repoRoot, "apps/server/turbo.json");
	assert.equal(
		existsSync(serverTurboPath),
		true,
		"missing apps/server/turbo.json for cross-package test inputs",
	);
	const serverTurbo = JSON.parse(readFileSync(serverTurboPath, "utf8"));
	assert.deepEqual(
		serverTurbo.tasks?.test?.inputs,
		[
			"$TURBO_DEFAULT$",
			".env*",
			"../../apps/profile/public/**",
			"../../apps/web/public/placement-seed/**",
			"../../apps/e2e/fixtures/exam-import/**",
		],
		"apps/server/turbo.json must preserve $TURBO_DEFAULT$, .env*, and all 3 cross-package test input globs",
	);

	const dbTurboPath = join(repoRoot, "packages/db/turbo.json");
	assert.equal(
		existsSync(dbTurboPath),
		true,
		"missing packages/db/turbo.json for cross-package dataset test inputs",
	);
	const dbTurbo = JSON.parse(readFileSync(dbTurboPath, "utf8"));
	assert.deepEqual(
		dbTurbo.tasks?.test?.inputs,
		[
			"$TURBO_DEFAULT$",
			".env*",
			"../../docs/reading-ielts/reading-practice/**",
			"../../docs/listening_ielts/**",
		],
		"packages/db/turbo.json must preserve $TURBO_DEFAULT$, .env*, and Reading/Listening dataset input globs",
	);

	const uiTurboPath = join(repoRoot, "packages/ui/turbo.json");
	assert.equal(
		existsSync(uiTurboPath),
		true,
		"missing packages/ui/turbo.json for cross-package listening/study-pack test inputs",
	);
	const uiTurbo = JSON.parse(readFileSync(uiTurboPath, "utf8"));
	assert.deepEqual(
		uiTurbo.tasks?.test?.inputs,
		[
			"$TURBO_DEFAULT$",
			".env*",
			"../../docs/listening_ielts/**",
			"../../packages/db/seed-data/study-packs/**",
			"../../packages/db/seed-data/vocab-library/**",
		],
		"packages/ui/turbo.json must preserve $TURBO_DEFAULT$, .env*, and Listening/Study-pack/Vocabulary test input globs",
	);

	for (const app of ["web", "student", "admin"]) {
		const appPkg = JSON.parse(
			readFileSync(join(repoRoot, `apps/${app}/package.json`), "utf8"),
		);
		if (app === "web") {
			assert.equal(
				appPkg.scripts?.test,
				"vitest run",
				"web test script must be vitest run",
			);
		}
		assert.equal(
			appPkg.scripts?.["check-types"],
			"tsc --noEmit",
			`${app} check-types must run tsc --noEmit (vite build runs once via turbo dependsOn)`,
		);
		const appTurboPath = join(repoRoot, `apps/${app}/turbo.json`);
		assert.equal(
			existsSync(appTurboPath),
			true,
			`missing apps/${app}/turbo.json`,
		);
		const appTurbo = JSON.parse(readFileSync(appTurboPath, "utf8"));
		assert.deepEqual(
			appTurbo.tasks?.build?.outputs,
			["dist/**", "src/routeTree.gen.ts"],
			`apps/${app}/turbo.json build.outputs must cache both dist/** and src/routeTree.gen.ts`,
		);
		assert.deepEqual(
			appTurbo.tasks?.["check-types"]?.dependsOn,
			["$TURBO_EXTENDS$", "build"],
			`apps/${app}/turbo.json check-types.dependsOn must extend ^check-types via $TURBO_EXTENDS$ and depend on build`,
		);
	}
});

test("ci workflow triggers on main and develop and delegates to reusable quality.yml", () => {
	assert.equal(existsSync(ciPath), true, "missing .github/workflows/ci.yml");
	const raw = readFileSync(ciPath, "utf8");
	const code = stripComments(raw);

	assert.match(
		code,
		/pull_request:\s*\n\s*branches:\s*\[main,\s*develop\]\s*\n\s*paths-ignore:\s*\["plans\/\*\*\/\*\.md",\s*"plans\/reports\/\*\*\/\*\.html"\]/,
		"pull_request must target [main, develop] and ignore only plans markdown/html reports",
	);
	assert.match(
		code,
		/push:\s*\n\s*branches:\s*\[main,\s*develop\]\s*\n\s*paths-ignore:\s*\["plans\/\*\*\/\*\.md",\s*"plans\/reports\/\*\*\/\*\.html"\]/,
		"push must cover [main, develop] and ignore only plans markdown/html reports",
	);
	assert.doesNotMatch(
		code,
		/paths-ignore:[^\n]*(?:\bdocs\/|["'\s]\*\*\/\*\.md|["'\s]\*\.md)/,
		"ci.yml paths-ignore must never ignore docs/** or generic *.md (topology-drift tests read docs/production-release-runbook.md)",
	);
	assertReadOnlyWorkflowPermissions(code, "ci.yml");
	assert.doesNotMatch(
		code,
		/\bsecrets\b/,
		"ci.yml must never reference secrets",
	);

	const qualityCaller = extractJobBlock(code, "quality");
	assert.ok(qualityCaller, "ci.yml must declare quality caller job");
	assert.deepEqual(
		[...qualityCaller.matchAll(/^ {4}if:(.*)$/gm)].map((m) => m[1].trim()),
		["github.event_name != 'pull_request' || github.head_ref != 'develop'"],
		"ci.yml quality job may skip only pull_request runs from develop (push runs must always execute)",
	);
	assert.match(
		qualityCaller,
		/^\s*uses:\s*\.\/\.github\/workflows\/quality\.yml\s*$/m,
		"ci.yml quality job must call ./.github/workflows/quality.yml",
	);
	assert.match(
		qualityCaller,
		/turbo-cache:\s*true\b/,
		"ci.yml must enable turbo-cache on quality.yml",
	);
	assert.doesNotMatch(
		qualityCaller,
		/^\s*secrets:/m,
		"ci.yml quality job must not pass secrets",
	);
});

test("staging deploy workflow deploys only from develop and gates deploy on uncached quality", () => {
	assert.equal(
		existsSync(stagingPath),
		true,
		"missing .github/workflows/deploy-staging.yml (topology-drift tests read it)",
	);
	const raw = readFileSync(stagingPath, "utf8");
	const code = stripComments(raw);

	assert.match(
		code,
		/^\s*push:\s*\n\s*branches:\s*\[develop\]\s*$/m,
		"push trigger must cover exactly the develop branch (staging follows develop)",
	);
	assert.doesNotMatch(
		code,
		/branches:\s*\[[^\]]*\b(main|staging)\b/,
		"staging deploy must not trigger on main (prod) or the retired staging branch",
	);
	assert.match(
		code,
		/workflow_dispatch/,
		"must stay runnable manually (staging migration rehearsal)",
	);
	assert.doesNotMatch(
		code,
		/\bpaths(?:-ignore)?:/,
		"deploy-staging.yml must never filter paths (every staging push runs full gates)",
	);
	assert.match(
		code,
		/pnpm alchemy deploy --stage staging \$\{\{ inputs\.dry_run && '--dry-run' \|\| '--yes' \}\}/,
		"a push has no dry_run input and must keep applying with --yes",
	);
	assertReadOnlyWorkflowPermissions(code, "deploy-staging.yml");
	assert.match(
		code,
		/^concurrency:\s*\n\s*group:\s*deploy-staging\s*\n\s*cancel-in-progress:\s*false\s*$/m,
		"deploy-staging.yml must serialize deploys without cancelling in-progress D1 migrations",
	);

	const qualityCaller = extractJobBlock(code, "quality");
	assert.ok(qualityCaller, "deploy-staging.yml must declare quality job");
	assert.doesNotMatch(
		qualityCaller,
		/^ {4}if:/m,
		"deploy-staging.yml quality job must never declare job-level if: (skipped quality would let deploy proceed)",
	);
	assert.match(
		qualityCaller,
		/^\s*uses:\s*\.\/\.github\/workflows\/quality\.yml\s*$/m,
		"deploy-staging.yml quality job must reuse quality.yml",
	);
	assert.match(
		qualityCaller,
		/turbo-cache:\s*false\b/,
		"deploy-staging.yml must run quality with turbo-cache: false",
	);
	assert.doesNotMatch(
		qualityCaller,
		/^\s*secrets:/m,
		"deploy-staging.yml quality job must never receive staging secrets",
	);

	const deployJob = extractJobBlock(code, "deploy");
	assert.ok(deployJob, "deploy-staging.yml must declare deploy job");
	const needs = deployJob.match(/^\s*needs:\s*\[([^\]]*)\]/m);
	assert.ok(needs, "staging deploy job must declare needs");
	assert.deepEqual(
		needs[1].split(",").map((d) => d.trim()),
		["quality"],
		"staging deploy must need exactly quality",
	);
	const gatedSteps = assertConditionalSteps(
		deployJob,
		[READYZ_AFTER_FAILED_DEPLOY, ...REHEARSAL_STEPS],
		"deploy-staging.yml",
	);
	assert.doesNotMatch(
		[deployJob.slice(0, deployJob.indexOf("    steps:")), ...gatedSteps].join(
			"\n",
		),
		/continue-on-error|\b(always|failure)\s*\(|!\s*cancelled\s*\(/,
		"staging deploy job must never bypass quality failure",
	);
	assert.doesNotMatch(deployJob, /continue-on-error/);
	assertFailedDeployIsChecked(deployJob, "deploy-staging.yml");
	const postDeploySteps = gatedSteps.slice(
		gatedSteps.findIndex((step) => /name: Deploy to Cloudflare/.test(step)) + 1,
	);
	assert.ok(postDeploySteps.length > 0, "expected steps after the deploy step");
	for (const step of postDeploySteps) {
		assert.match(
			step,
			/^.*\n\s*if: \$\{\{ !inputs\.dry_run \}\}/,
			`step after deploy must skip on dry-run in deploy-staging.yml: ${step.split("\n")[0]}`,
		);
	}
	assert.match(
		deployJob,
		/uses:\s*\.\/\.github\/actions\/setup-workspace/,
		"staging deploy job must use setup-workspace composite action",
	);
	assert.doesNotMatch(
		code,
		/\bnpx\s+-y\b/,
		"deploy-staging.yml must never run unpinned npx -y with Cloudflare secrets",
	);

	const steps = splitJobSteps(deployJob);
	const deployIdx = steps.findIndex((s) =>
		/name:\s*Deploy to Cloudflare \(stage staging\)/.test(s),
	);
	const readyzIdx = steps.findIndex((s) =>
		/name:\s*Smoke check API readiness \(\/readyz\)/.test(s),
	);
	const seedIdx = steps.findIndex((s) =>
		/name:\s*Seed built-in vocab library \(staging only\)/.test(s),
	);
	const studyPackSeedIdx = steps.findIndex((s) =>
		/name:\s*Seed built-in study packs \(staging only\)/.test(s),
	);
	const wiktionarySeedIdx = steps.findIndex((s) =>
		/name:\s*Seed built-in Wiktionary EN-VI dictionary \(staging only\)/.test(
			s,
		),
	);
	const authIdx = steps.findIndex((s) =>
		/name:\s*Smoke check auth \(sign-up/.test(s),
	);
	assert.ok(
		deployIdx >= 0 &&
			readyzIdx > deployIdx &&
			seedIdx > readyzIdx &&
			studyPackSeedIdx > seedIdx &&
			wiktionarySeedIdx > studyPackSeedIdx &&
			authIdx > wiktionarySeedIdx,
		"staging vocab, study-pack & wiktionary seed steps must run after /readyz and before auth smoke",
	);
	const wiktionaryStep = steps[wiktionarySeedIdx];
	assert.match(
		wiktionaryStep,
		/timeout-minutes:\s*\d+/,
		"staging wiktionary seed step must declare timeout-minutes",
	);
	assert.match(
		wiktionaryStep,
		/pnpm --filter @teacher-os\/db exec tsx scripts\/seed-wiktionary-vi\.ts --d1 --d1-stage staging --mode apply --if-needed --verify --public-logs/,
		"staging wiktionary seed step must run locked tsx with --d1-stage staging --mode apply --if-needed --verify --public-logs",
	);
	assert.doesNotMatch(
		wiktionaryStep,
		/D1_DATABASE_ID/,
		"staging wiktionary seed step must resolve staging DB fail-closed via --d1-stage staging without D1_DATABASE_ID",
	);
	const wiktionaryEnvKeys = [
		...wiktionaryStep.matchAll(/^ {10}([A-Z0-9_]+):/gm),
	].map((m) => m[1]);
	assert.deepEqual(
		wiktionaryEnvKeys.sort(),
		["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
		"staging wiktionary seed step must follow least-privilege and receive only CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN",
	);
	for (const [label, step, scriptName] of [
		["vocab", steps[seedIdx], "seed-vocab-library\\.ts"],
		["study-pack", steps[studyPackSeedIdx], "seed-study-packs\\.ts"],
	]) {
		assert.match(
			step,
			/timeout-minutes:\s*\d+/,
			`staging ${label} seed step must declare timeout-minutes`,
		);
		assert.match(
			step,
			new RegExp(
				`pnpm --filter @teacher-os\\/db exec tsx scripts\\/${scriptName} --d1 --d1-stage staging --if-needed --verify`,
			),
			`staging ${label} seed step must run locked tsx with --d1-stage staging --if-needed --verify`,
		);
		assert.doesNotMatch(
			step,
			/D1_DATABASE_ID/,
			`staging ${label} seed step must resolve staging DB fail-closed via --d1-stage staging without D1_DATABASE_ID`,
		);
		const seedEnvKeys = [...step.matchAll(/^ {10}([A-Z0-9_]+):/gm)].map(
			(m) => m[1],
		);
		assert.deepEqual(
			seedEnvKeys.sort(),
			["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
			`staging ${label} seed step must follow least-privilege and receive only CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN`,
		);
	}

	const profileIdx = steps.findIndex((s) =>
		/name:\s*Smoke check profile\b/.test(s),
	);
	const discordIdx = steps.findIndex((s) =>
		/name:\s*Notify Discord release changelog\b/.test(s),
	);
	assert.ok(
		profileIdx >= 0 &&
			discordIdx > profileIdx &&
			discordIdx === steps.length - 1,
		"staging Discord notify step must run last in deploy job after Smoke check profile",
	);
	const discordStep = steps[discordIdx];
	assert.match(
		discordStep,
		/timeout-minutes:\s*\d+/,
		"staging Discord notify step must declare timeout-minutes",
	);
	assert.match(
		discordStep,
		/node scripts\/notify-discord-changelog\.mjs --stage staging\b/,
		"staging Discord notify step must run notify-discord-changelog.mjs --stage staging",
	);
	const discordEnvKeys = [...discordStep.matchAll(/^ {10}([A-Z0-9_]+):/gm)].map(
		(m) => m[1],
	);
	assert.deepEqual(
		discordEnvKeys,
		["DISCORD_WEBHOOK_URL"],
		"staging Discord notify step must follow least-privilege and receive only DISCORD_WEBHOOK_URL",
	);
});

test("only staging can rehearse a failed migration, and the rehearsal cannot turn a failed deploy green", () => {
	const staging = stripComments(readFileSync(stagingPath, "utf8"));
	assert.match(
		staging,
		/^ {6}rehearse_failed_migration:\n(?: {8}.*\n)*? {8}type: boolean\n {8}default: false$/m,
	);
	assert.doesNotMatch(
		readFileSync(deployPath, "utf8"),
		/rehears/i,
		"deploy.yml must not offer the rehearsal on production",
	);

	const steps = splitJobSteps(extractJobBlock(staging, "deploy"));
	const indexOf = (name) =>
		steps.findIndex((step) => step.startsWith(`      - name: ${name}`));
	const deployIndex = indexOf("Deploy to Cloudflare (stage staging)");
	const [prepare, verify, reject] = REHEARSAL_STEPS.map(({ name }) =>
		indexOf(name),
	);
	assert.equal(prepare, deployIndex - 1);
	assert.ok(verify > deployIndex);
	assert.equal(
		reject,
		deployIndex + 1,
		"a rehearsal that deployed must stop before seeds, smoke checks and Discord",
	);
	assert.match(steps[reject], /^ {10}exit 1$/m);
	assert.match(
		steps[deployIndex],
		/\| tee "\$RUNNER_TEMP\/deploy\.log"/,
		"the rehearsal reads the deploy log",
	);
	for (const index of [prepare, verify]) {
		assert.match(
			steps[index],
			/node packages\/infra\/scripts\/rehearse-failed-migration\.ts (prepare|verify) --stage staging /,
		);
		assert.deepEqual(
			[...steps[index].matchAll(/^ {10}([A-Z0-9_]+):/gm)].map((m) => m[1]),
			["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
		);
	}
});

test("reusable e2e workflow gates PRs to main and workflow_call with 6-shard fully-parallel Playwright without secrets", () => {
	assert.equal(existsSync(e2ePath), true, "missing .github/workflows/e2e.yml");
	const raw = readFileSync(e2ePath, "utf8");
	const code = stripComments(raw);

	assert.match(
		code,
		/pull_request:\s*\n\s*branches:\s*\[main\]/,
		"e2e.yml pull_request must target [main]",
	);
	assert.doesNotMatch(
		code,
		/branches:\s*\[[^\]]*\b(develop|staging)\b/,
		"e2e.yml must not trigger on develop or staging",
	);
	assert.doesNotMatch(
		code,
		/pull_request_target/,
		"e2e.yml must never use pull_request_target (fork PR escalation)",
	);
	assert.doesNotMatch(
		code,
		/^\s*push:/m,
		"e2e.yml must not declare a standalone push trigger (pushes to main run via deploy.yml)",
	);
	assert.doesNotMatch(
		code,
		/\bpaths(?:-ignore)?:/,
		"e2e.yml must never filter paths",
	);
	assert.match(
		code,
		/^\s*workflow_call:/m,
		"e2e.yml must support workflow_call so deploy.yml can reuse it",
	);
	assertReadOnlyWorkflowPermissions(code, "e2e.yml");
	assert.match(
		code,
		/^concurrency:\s*\n\s*group:\s*e2e-\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*github\.ref\s*\}\}\s*\n\s*cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}\s*$/m,
		"e2e.yml concurrency must cancel only pull_request runs and never workflow_call deploys",
	);
	assert.doesNotMatch(
		code,
		/\bsecrets\b/,
		"e2e.yml must never reference or accept secrets",
	);
	assert.doesNotMatch(
		code,
		/continue-on-error/,
		"e2e.yml must never use continue-on-error",
	);

	const e2eJob = extractJobBlock(code, "e2e");
	assert.ok(e2eJob, "e2e.yml must declare an e2e job");
	assert.doesNotMatch(
		e2eJob,
		/^ {4}if:/m,
		"e2e job must never declare job-level if: (a skipped job satisfies needs)",
	);
	assert.match(
		e2eJob,
		/uses:\s*\.\/\.github\/actions\/setup-workspace/,
		"e2e job must use setup-workspace composite action",
	);
	assert.match(
		e2eJob,
		/fail-fast:\s*false/,
		"e2e shards must not cancel each other so every failure is visible",
	);
	const shardList = e2eJob.match(/shard:\s*\[([^\]]*)\]/);
	assert.ok(shardList, "e2e job must declare a shard matrix");
	assert.match(
		e2eJob,
		/shard:\s*\[1, 2, 3, 4, 5, 6\]/,
		"e2e must be split into exactly 6 shards",
	);
	assert.match(
		e2eJob,
		/playwright install --with-deps chromium/,
		"e2e job must install playwright chromium",
	);
	const e2eStep = splitJobSteps(e2eJob).find((s) =>
		/e2e\s+--fully-parallel\s+--shard=/.test(s),
	);
	assert.ok(e2eStep, "e2e job must run e2e with --fully-parallel and --shard");
	assert.doesNotMatch(
		e2eStep,
		/^\s*if:/m,
		"e2e run step must never be conditional",
	);
	const shardTotal = e2eStep.match(
		/e2e\s+--fully-parallel\s+--shard=\$\{\{\s*matrix\.shard\s*\}\}\/(\d+)/,
	);
	assert.ok(shardTotal, "e2e must run with --fully-parallel and --shard=<n>/6");
	assert.equal(
		shardList[1].split(",").length,
		Number(shardTotal[1]),
		"shard matrix size must equal the --shard total",
	);

	for (const path of [
		".github/workflows/ci.yml",
		".github/workflows/quality.yml",
		".github/workflows/deploy-staging.yml",
	]) {
		assert.doesNotMatch(
			stripComments(readFileSync(join(repoRoot, path), "utf8")),
			/playwright|--shard|apps\/e2e|filter e2e|e2e\.yml/i,
			`${path} must not run the e2e suite (main PRs and production deploy only)`,
		);
	}
});

test("e2e-smoke workflow gates PRs to develop on 1 runner without secrets and every e2e:smoke spec exists", () => {
	assert.equal(
		existsSync(e2eSmokePath),
		true,
		"missing .github/workflows/e2e-smoke.yml",
	);
	const raw = readFileSync(e2eSmokePath, "utf8");
	const code = stripComments(raw);

	assert.match(
		code,
		/pull_request:\s*\n\s*branches:\s*\[develop\]\s*\n\s*paths-ignore:\s*\["plans\/\*\*\/\*\.md",\s*"plans\/reports\/\*\*\/\*\.html"\]/,
		"e2e-smoke.yml pull_request must target [develop] and ignore only plans markdown/html reports",
	);
	assert.doesNotMatch(
		code,
		/branches:\s*\[[^\]]*\b(main|staging)\b/,
		"e2e-smoke.yml must target only develop (never main or staging)",
	);
	assert.doesNotMatch(
		code,
		/paths-ignore:[^\n]*(?:\bdocs\/|["'\s]\*\*\/\*\.md|["'\s]\*\.md)/,
		"e2e-smoke.yml paths-ignore must never ignore docs/** or generic *.md",
	);
	assert.doesNotMatch(
		code,
		/pull_request_target/,
		"e2e-smoke.yml must never use pull_request_target (fork PR escalation)",
	);
	assert.doesNotMatch(
		code,
		/^\s*push:/m,
		"e2e-smoke.yml must not declare a push trigger (keep deploy-staging.yml fast)",
	);
	assertReadOnlyWorkflowPermissions(code, "e2e-smoke.yml");
	assert.match(
		code,
		/^concurrency:\s*\n\s*group:\s*e2e-smoke-\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*github\.ref\s*\}\}\s*\n\s*cancel-in-progress:\s*true\s*$/m,
		"e2e-smoke.yml concurrency must cancel superseded PR runs",
	);
	assert.doesNotMatch(
		code,
		/\bsecrets\b/,
		"e2e-smoke.yml must never reference or accept secrets",
	);
	assert.doesNotMatch(
		code,
		/continue-on-error/,
		"e2e-smoke.yml must never use continue-on-error",
	);

	const smokeJob = extractJobBlock(code, "e2e-smoke");
	assert.ok(smokeJob, "e2e-smoke.yml must declare an e2e-smoke job");
	assert.doesNotMatch(
		smokeJob,
		/^ {4}if:/m,
		"e2e-smoke job must never declare job-level if:",
	);
	assert.match(
		smokeJob,
		/^\s*runs-on:\s*ubuntu-latest\s*$/m,
		"e2e-smoke job must run on ubuntu-latest",
	);
	assert.match(
		smokeJob,
		/^\s*timeout-minutes:\s*12\s*$/m,
		"e2e-smoke job must enforce timeout-minutes: 12",
	);
	assert.doesNotMatch(
		smokeJob,
		/\bmatrix:|--shard\b/,
		"e2e-smoke job must run on a single runner without sharding",
	);
	assert.match(
		smokeJob,
		/uses:\s*\.\/\.github\/actions\/setup-workspace/,
		"e2e-smoke job must reuse setup-workspace composite action",
	);

	const fullE2eCacheKey = stripComments(readFileSync(e2ePath, "utf8")).match(
		/^\s*key:\s*(playwright-\S+)\s*$/m,
	)?.[1];
	const smokeCacheKey = smokeJob.match(/^\s*key:\s*(playwright-\S+)\s*$/m)?.[1];
	assert.ok(
		fullE2eCacheKey,
		"e2e.yml must declare a playwright browser cache key",
	);
	assert.equal(
		smokeCacheKey,
		fullE2eCacheKey,
		"e2e-smoke.yml must share the exact ~/.cache/ms-playwright cache key with e2e.yml",
	);
	assert.match(
		smokeJob,
		/path:\s*~\/\.cache\/ms-playwright/,
		"e2e-smoke.yml must cache ~/.cache/ms-playwright",
	);
	assert.match(
		smokeJob,
		/playwright install --with-deps chromium/,
		"e2e-smoke job must install playwright chromium",
	);

	const steps = splitJobSteps(smokeJob);
	const smokeRunStep = steps.find((s) =>
		/pnpm --filter e2e (?:run )?e2e:smoke\b/.test(s),
	);
	assert.ok(
		smokeRunStep,
		"e2e-smoke job must invoke pnpm --filter e2e run e2e:smoke",
	);
	assert.doesNotMatch(
		smokeRunStep,
		/^\s*if:/m,
		"e2e-smoke run step must never be conditional",
	);

	const uploadStep = steps.find((s) => /actions\/upload-artifact@v7\b/.test(s));
	assert.ok(
		uploadStep,
		"e2e-smoke job must upload Playwright report artifacts on failure",
	);
	assert.match(
		uploadStep,
		/^\s*if:\s*failure\(\)\s*$/m,
		"e2e-smoke upload-artifact step must run only on failure()",
	);
	assert.match(
		uploadStep,
		/^\s*retention-days:\s*7\s*$/m,
		"e2e-smoke upload-artifact retention-days must be 7",
	);

	const e2ePkg = JSON.parse(
		readFileSync(join(repoRoot, "apps/e2e/package.json"), "utf8"),
	);
	const smokeScript = String(e2ePkg.scripts?.["e2e:smoke"] ?? "");
	assert.match(
		smokeScript,
		/^playwright test\s+/,
		"apps/e2e/package.json must define single-source e2e:smoke script starting with 'playwright test '",
	);
	const specArgs = smokeScript
		.replace(/^playwright test\s+/, "")
		.trim()
		.split(/\s+/)
		.filter((token) => !token.startsWith("-"));
	const expectedSmokeSpecs = [
		"specs/login.smoke.spec.ts",
		"specs/signup-ui-smoke.spec.ts",
		"specs/no-service-worker.spec.ts",
		"specs/student-portal-provisioning.spec.ts",
		"specs/student-wrong-role-redirect.spec.ts",
		"specs/student-auth-resilience.spec.ts",
		"specs/vocab-srs.spec.ts",
	];
	assert.deepEqual(
		specArgs,
		expectedSmokeSpecs,
		"apps/e2e/package.json e2e:smoke must list the exact 7 smoke specs",
	);
	for (const specRelPath of specArgs) {
		assert.equal(
			existsSync(join(repoRoot, "apps/e2e", specRelPath)),
			true,
			`e2e:smoke spec missing on disk: apps/e2e/${specRelPath}`,
		);
	}
});

test("prod deploy is gated on uncached quality and the reusable e2e workflow", () => {
	const raw = readFileSync(deployPath, "utf8");
	const code = stripComments(raw);

	const e2eCaller = extractJobBlock(code, "e2e");
	assert.ok(e2eCaller, "deploy.yml must declare an e2e caller job");
	assert.doesNotMatch(
		e2eCaller,
		/^ {4}if:/m,
		"deploy.yml e2e job must never declare job-level if: (a skipped job satisfies needs)",
	);
	assert.match(
		e2eCaller,
		/^\s*uses:\s*\.\/\.github\/workflows\/e2e\.yml\s*$/m,
		"deploy.yml e2e job must reuse ./.github/workflows/e2e.yml",
	);
	assert.doesNotMatch(
		e2eCaller,
		/^\s*secrets:/m,
		"deploy.yml e2e job must never receive prod secrets",
	);
	assert.doesNotMatch(
		code,
		/\bpaths(?:-ignore)?:/,
		"deploy.yml must never filter paths (every prod push runs full gates)",
	);
	assertReadOnlyWorkflowPermissions(code, "deploy.yml");
	assert.match(
		code,
		/^concurrency:\s*\n\s*group:\s*deploy-production\s*\n\s*cancel-in-progress:\s*false\s*$/m,
		"deploy.yml must serialize deploys without cancelling in-progress D1 migrations",
	);

	const qualityCaller = extractJobBlock(code, "quality");
	assert.ok(qualityCaller, "deploy.yml must declare quality job");
	assert.doesNotMatch(
		qualityCaller,
		/^ {4}if:/m,
		"deploy.yml quality job must never declare job-level if: (skipped quality would let deploy proceed)",
	);
	assert.match(
		qualityCaller,
		/^\s*uses:\s*\.\/\.github\/workflows\/quality\.yml\s*$/m,
		"deploy.yml quality job must reuse quality.yml",
	);
	assert.match(
		qualityCaller,
		/turbo-cache:\s*false\b/,
		"deploy.yml must run quality with turbo-cache: false",
	);
	assert.doesNotMatch(
		qualityCaller,
		/^\s*secrets:/m,
		"deploy.yml quality job must never receive prod secrets",
	);

	const deployJob = extractJobBlock(code, "deploy");
	assert.ok(deployJob, "deploy.yml must declare deploy job");
	const needs = deployJob.match(/^\s*needs:\s*\[([^\]]*)\]/m);
	assert.ok(needs, "prod deploy job must declare needs");
	assert.deepEqual(
		needs[1].split(",").map((d) => d.trim()),
		["quality", "e2e"],
		"prod deploy must need exactly quality and e2e",
	);
	const gatedSteps = assertConditionalSteps(
		deployJob,
		[READYZ_AFTER_FAILED_DEPLOY],
		"deploy.yml",
	);
	assert.doesNotMatch(
		[deployJob.slice(0, deployJob.indexOf("    steps:")), ...gatedSteps].join(
			"\n",
		),
		/continue-on-error|\b(always|failure)\s*\(|!\s*cancelled\s*\(/,
		"prod deploy job must never bypass quality failure",
	);
	assert.doesNotMatch(deployJob, /continue-on-error/);
	assertFailedDeployIsChecked(deployJob, "deploy.yml");
	const postDeploySteps = gatedSteps.slice(
		gatedSteps.findIndex((step) => /name: Deploy to Cloudflare/.test(step)) + 1,
	);
	assert.ok(postDeploySteps.length > 0, "expected steps after the deploy step");
	for (const step of postDeploySteps) {
		assert.match(
			step,
			/^.*\n\s*if: \$\{\{ !inputs\.dry_run \}\}/,
			`step after deploy must skip on dry-run in deploy.yml: ${step.split("\n")[0]}`,
		);
	}
	assert.match(
		deployJob,
		/uses:\s*\.\/\.github\/actions\/setup-workspace/,
		"prod deploy job must use setup-workspace composite action",
	);
	assert.doesNotMatch(
		code,
		/\bnpx\s+-y\b/,
		"deploy.yml must never run unpinned npx -y with production secrets",
	);
	assert.doesNotMatch(
		code,
		/seed-vocab-library|seedVocabLibrary|vocab_library|seed-study-packs|seedStudyPacks/,
		"deploy.yml must never seed built-in vocab library or study packs while production license gate is closed (#573, #702)",
	);
	assert.match(
		code,
		/pnpm alchemy deploy --stage prod \$\{\{ inputs\.dry_run && '--dry-run' \|\| '--yes' \}\}/,
		"a prod push has no dry_run input and must keep applying with --yes",
	);

	const deploySteps = splitJobSteps(deployJob);
	const profileIdx = deploySteps.findIndex((s) =>
		/name:\s*Smoke check profile\b/.test(s),
	);
	const discordIdx = deploySteps.findIndex((s) =>
		/name:\s*Notify Discord release changelog\b/.test(s),
	);
	assert.ok(
		profileIdx >= 0 &&
			discordIdx > profileIdx &&
			discordIdx === deploySteps.length - 1,
		"prod Discord notify step must run last in deploy job after Smoke check profile",
	);
	const discordStep = deploySteps[discordIdx];
	assert.match(
		discordStep,
		/timeout-minutes:\s*\d+/,
		"prod Discord notify step must declare timeout-minutes",
	);
	assert.match(
		discordStep,
		/node scripts\/notify-discord-changelog\.mjs --stage prod\b/,
		"prod Discord notify step must run notify-discord-changelog.mjs --stage prod",
	);
	const discordEnvKeys = [...discordStep.matchAll(/^ {10}([A-Z0-9_]+):/gm)].map(
		(m) => m[1],
	);
	assert.deepEqual(
		discordEnvKeys,
		["DISCORD_WEBHOOK_URL"],
		"prod Discord notify step must follow least-privilege and receive only DISCORD_WEBHOOK_URL",
	);

	const alchemyRaw = readFileSync(alchemyPath, "utf8");
	const alchemyCode = alchemyRaw
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/^\s*\/\/.*$/gm, "");
	assert.doesNotMatch(
		alchemyCode,
		/\bimportFiles\b/,
		"packages/infra/alchemy.run.ts must not use D1 importFiles (would bypass production license gate)",
	);
});

test("state-migrate.yml triggers only on manual workflow_dispatch with read permissions and serialized concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/state-migrate.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"state-migrate.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"state-migrate.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"state-migrate.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "state-migrate.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'prod'\s*&&\s*'production'\s*\|\|\s*'staging'\s*\}\}/,
		"state-migrate.yml must share the exact deploy concurrency group for stage serialization",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"state-migrate.yml must never cancel in-progress migrations",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"state-migrate.yml must never upload state as an artifact (contains plaintext secrets in memory)",
	);
});

test("audit-663.yml triggers only on manual workflow_dispatch, is read-only, and shares deploy serialization", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/audit-663.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"audit-663.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"audit-663.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"audit-663.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "audit-663.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'prod'\s*&&\s*'production'\s*\|\|\s*'staging'\s*\}\}/,
		"audit-663.yml must share the exact deploy concurrency group for stage serialization",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"audit-663.yml must never cancel in-progress audit runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'prod'\s*&&\s*'production'\s*\|\|\s*'staging'\s*\}\}/,
		"audit-663.yml must map stage to the matching GitHub Environment",
	);
	// Read-only tuyệt đối: không được xuất hiện cờ ghi của script audit ở bất
	// kỳ đâu trong cấu hình thực thi (comments đã strip).
	assert.doesNotMatch(
		code,
		/apply/,
		"audit-663.yml must never pass the write flag or any write mode to the audit script",
	);
	// Pin exact command line (invariant chỉ dẫn, khớp style test lân cận):
	// step chạy đúng script audit ở chế độ đọc, không thêm lệnh nào khác.
	assert.match(
		code,
		/pnpm exec tsx scripts\/audit-663-orphan-materials\.ts --d1 --d1-stage "\$\{\{ inputs\.stage \}\}"/,
		"audit-663.yml must run exactly the read-only audit command (no extra commands in the run step)",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"audit-663.yml must never upload audit output as an artifact",
	);
	// Chỉ đúng 2 secrets Cloudflare được tham chiếu — không secret nào khác.
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"audit-663.yml may only reference the two Cloudflare environment secrets",
	);
});

test("audit-1084.yml triggers only on manual workflow_dispatch, is read-only, masks org IDs, and shares deploy serialization", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/audit-1084.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"audit-1084.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"audit-1084.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"audit-1084.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "audit-1084.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'prod'\s*&&\s*'production'\s*\|\|\s*'staging'\s*\}\}/,
		"audit-1084.yml must share the exact deploy concurrency group for stage serialization",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"audit-1084.yml must never cancel in-progress audit runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'prod'\s*&&\s*'production'\s*\|\|\s*'staging'\s*\}\}/,
		"audit-1084.yml must map stage to the matching GitHub Environment",
	);
	assert.doesNotMatch(
		code,
		/apply/,
		"audit-1084.yml must never pass or mention any write mode",
	);
	assert.match(
		code,
		/pnpm exec tsx scripts\/audit-1084-study-pack-prompts\.ts --d1 --d1-stage "\$\{\{ inputs\.stage \}\}" --public-logs/,
		"audit-1084.yml must run exactly the read-only audit command with --public-logs",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"audit-1084.yml must never upload audit output as an artifact",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"audit-1084.yml may only reference the two Cloudflare environment secrets",
	);
});

test("cleanup-step-ielts.yml triggers only on manual workflow_dispatch, grants read permissions, and shares staging concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/cleanup-step-ielts.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"cleanup-step-ielts.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"cleanup-step-ielts.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"cleanup-step-ielts.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "cleanup-step-ielts.yml");
	assert.match(
		code,
		/group:\s*deploy-staging/,
		"cleanup-step-ielts.yml must share deploy-staging concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"cleanup-step-ielts.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*staging/,
		"cleanup-step-ielts.yml must target staging environment",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"cleanup-step-ielts.yml must never upload artifacts containing sensitive data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"cleanup-step-ielts.yml may only reference the two Cloudflare environment secrets",
	);
});

test("promote-vocab-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/promote-vocab-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"promote-vocab-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"promote-vocab-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"promote-vocab-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "promote-vocab-prod.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.mode\s*==\s*'audit-staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"promote-vocab-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"promote-vocab-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.mode\s*==\s*'audit-staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"promote-vocab-prod.yml must route audit-staging to staging env and dry-run/apply to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"promote-vocab-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"promote-vocab-prod.yml must require explicit --allow-prod and --confirm-prod for apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"promote-vocab-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"promote-vocab-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("import-listening-staging.yml triggers only on manual workflow_dispatch, enforces staging gate, and shares staging concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/import-listening-staging.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"import-listening-staging.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"import-listening-staging.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"import-listening-staging.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "import-listening-staging.yml");
	assert.match(
		code,
		/group:\s*deploy-staging/,
		"import-listening-staging.yml must share deploy-staging concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"import-listening-staging.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*staging/,
		"import-listening-staging.yml must target staging environment only",
	);
	assert.match(
		code,
		/--public-logs/,
		"import-listening-staging.yml must pass --public-logs",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"import-listening-staging.yml must never upload artifacts containing sensitive data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"import-listening-staging.yml may only reference the two Cloudflare environment secrets",
	);
});

test("sync-study-pack-audio-staging.yml triggers only on manual workflow_dispatch, enforces staging gate, and shares staging concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/sync-study-pack-audio-staging.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"sync-study-pack-audio-staging.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"sync-study-pack-audio-staging.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"sync-study-pack-audio-staging.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "sync-study-pack-audio-staging.yml");
	assert.match(
		code,
		/group:\s*deploy-staging/,
		"sync-study-pack-audio-staging.yml must share deploy-staging concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"sync-study-pack-audio-staging.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*staging/,
		"sync-study-pack-audio-staging.yml must target staging environment only",
	);
	assert.match(
		code,
		/CONFIRM_STAGE/,
		"sync-study-pack-audio-staging.yml must enforce confirm_stage gate for apply mode",
	);
	assert.doesNotMatch(
		code,
		/--allow-prod/,
		"sync-study-pack-audio-staging.yml must never pass --allow-prod",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"sync-study-pack-audio-staging.yml must never upload artifacts containing sensitive data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"sync-study-pack-audio-staging.yml may only reference the two Cloudflare environment secrets",
	);
});

test("sync-speech-models.yml is manual, needs a typed confirmation for prod and only gets the Cloudflare secrets", () => {
	const code = stripComments(
		readFileSync(
			join(repoRoot, ".github/workflows/sync-speech-models.yml"),
			"utf8",
		),
	);
	assert.match(code, /\bworkflow_dispatch:/);
	assert.doesNotMatch(code, /\b(push|pull_request|schedule):/);
	assertReadOnlyWorkflowPermissions(code, "sync-speech-models.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
	);
	assert.match(code, /cancel-in-progress:\s*false/);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
	);
	assert.match(
		code,
		/"\$STAGE" = "prod" \] && \[ "\$CONFIRM_PROD" != "prod"/,
		"writing to prod must require typing prod",
	);
	assert.deepEqual([...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])].sort(), [
		"secrets.CLOUDFLARE_ACCOUNT_ID",
		"secrets.CLOUDFLARE_API_TOKEN",
	]);
});

test("import-vocab-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/import-vocab-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"import-vocab-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"import-vocab-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"import-vocab-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "import-vocab-prod.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"import-vocab-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"import-vocab-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"import-vocab-prod.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"import-vocab-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"import-vocab-prod.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"import-vocab-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"import-vocab-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("dedup-vocab-group-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/dedup-vocab-group-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"dedup-vocab-group-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"dedup-vocab-group-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"dedup-vocab-group-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "dedup-vocab-group-prod.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"dedup-vocab-group-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"dedup-vocab-group-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"dedup-vocab-group-prod.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"dedup-vocab-group-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"dedup-vocab-group-prod.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"dedup-vocab-group-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"dedup-vocab-group-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("promote-study-packs-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/promote-study-packs-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"promote-study-packs-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"promote-study-packs-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"promote-study-packs-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "promote-study-packs-prod.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.mode\s*==\s*'audit-staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"promote-study-packs-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"promote-study-packs-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.mode\s*==\s*'audit-staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"promote-study-packs-prod.yml must route audit-staging to staging env and dry-run/apply to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"promote-study-packs-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"promote-study-packs-prod.yml must require explicit --allow-prod and --confirm-prod for apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"promote-study-packs-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"promote-study-packs-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("restructure-class-syllabus-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/restructure-class-syllabus-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"restructure-class-syllabus-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"restructure-class-syllabus-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"restructure-class-syllabus-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(
		code,
		"restructure-class-syllabus-prod.yml",
	);
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"restructure-class-syllabus-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"restructure-class-syllabus-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"restructure-class-syllabus-prod.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"restructure-class-syllabus-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"restructure-class-syllabus-prod.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"restructure-class-syllabus-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"restructure-class-syllabus-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("backfill-vocab-images.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/backfill-vocab-images.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"backfill-vocab-images.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"backfill-vocab-images.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"backfill-vocab-images.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "backfill-vocab-images.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"backfill-vocab-images.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"backfill-vocab-images.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"backfill-vocab-images.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"backfill-vocab-images.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"backfill-vocab-images.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"backfill-vocab-images.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		[
			"secrets.CLOUDFLARE_ACCOUNT_ID",
			"secrets.CLOUDFLARE_API_TOKEN",
			"secrets.GLM_API_KEY",
		],
		"backfill-vocab-images.yml may only reference Cloudflare + GLM_API_KEY environment secrets",
	);
});

test("backfill-vocab-audio.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/backfill-vocab-audio.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"backfill-vocab-audio.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"backfill-vocab-audio.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"backfill-vocab-audio.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "backfill-vocab-audio.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"backfill-vocab-audio.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"backfill-vocab-audio.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"backfill-vocab-audio.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"backfill-vocab-audio.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"backfill-vocab-audio.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"backfill-vocab-audio.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		[
			"secrets.CLOUDFLARE_ACCOUNT_ID",
			"secrets.CLOUDFLARE_API_TOKEN",
			"secrets.VIENEU_API_KEY",
		],
		"backfill-vocab-audio.yml may only reference Cloudflare + VIENEU_API_KEY environment secrets",
	);
});

test("provision-admin.yml triggers only on manual workflow_dispatch, enforces prod & secret-only password gates, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/provision-admin.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"provision-admin.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"provision-admin.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"provision-admin.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "provision-admin.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"provision-admin.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"provision-admin.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"provision-admin.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/--public-logs/,
		"provision-admin.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"provision-admin.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"provision-admin.yml must never upload artifacts containing backup data",
	);
	assert.doesNotMatch(
		code,
		/inputs\.[a-zA-Z0-9_-]*password/i,
		"provision-admin.yml must never accept a password as a workflow input",
	);
	assert.doesNotMatch(
		code,
		/--password/,
		"provision-admin.yml must never pass a --password CLI flag",
	);
	assert.match(
		code,
		/display_name:\s*\n(?:[^\n]*\n)*?\s*default:\s*""/,
		"provision-admin.yml display_name must default to empty string so existing admin names are preserved",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		[
			"secrets.ADMIN_BOOTSTRAP_PASSWORD",
			"secrets.CLOUDFLARE_ACCOUNT_ID",
			"secrets.CLOUDFLARE_API_TOKEN",
		],
		"provision-admin.yml may only reference Cloudflare + ADMIN_BOOTSTRAP_PASSWORD environment secrets",
	);
});

test("seed-wiktionary-vi.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/seed-wiktionary-vi.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"seed-wiktionary-vi.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"seed-wiktionary-vi.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"seed-wiktionary-vi.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "seed-wiktionary-vi.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"seed-wiktionary-vi.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"seed-wiktionary-vi.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"seed-wiktionary-vi.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/mode:\s*\n(?:[^\n]*\n)*?\s*default:\s*dry-run/,
		"seed-wiktionary-vi.yml must default to dry-run mode",
	);
	assert.match(
		code,
		/--public-logs/,
		"seed-wiktionary-vi.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"seed-wiktionary-vi.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"seed-wiktionary-vi.yml must never upload artifacts",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"seed-wiktionary-vi.yml may only reference the two Cloudflare environment secrets",
	);
});

test("sync-class-sessions-prod.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency", () => {
	const raw = readFileSync(
		join(repoRoot, ".github/workflows/sync-class-sessions-prod.yml"),
		"utf8",
	);
	const code = stripComments(raw);

	assert.doesNotMatch(
		code,
		/\bpush:/,
		"sync-class-sessions-prod.yml must never trigger automatically on push",
	);
	assert.doesNotMatch(
		code,
		/\bpull_request:/,
		"sync-class-sessions-prod.yml must never trigger on pull_request",
	);
	assert.match(
		code,
		/\bworkflow_dispatch:/,
		"sync-class-sessions-prod.yml must trigger only on workflow_dispatch",
	);
	assertReadOnlyWorkflowPermissions(code, "sync-class-sessions-prod.yml");
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"sync-class-sessions-prod.yml must share deploy-staging/deploy-production concurrency group",
	);
	assert.match(
		code,
		/cancel-in-progress:\s*false/,
		"sync-class-sessions-prod.yml must never cancel in-progress runs",
	);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		"sync-class-sessions-prod.yml must route staging to staging env and prod to production env",
	);
	assert.match(
		code,
		/mode:\s*\n(?:[^\n]*\n)*?\s*default:\s*dry-run/,
		"sync-class-sessions-prod.yml mode must default to dry-run",
	);
	assert.match(
		code,
		/mark_past_completed:\s*\n(?:[^\n]*\n)*?\s*default:\s*true/,
		"sync-class-sessions-prod.yml mark_past_completed must default to true",
	);
	assert.match(
		code,
		/sync_syllabus_status:\s*\n(?:[^\n]*\n)*?\s*default:\s*true/,
		"sync-class-sessions-prod.yml sync_syllabus_status must default to true",
	);
	assert.match(
		code,
		/\n {6}detach_trimmed_materials:\n(?: {8,}[^\n]*\n)*? {8}default: false\n/,
		"sync-class-sessions-prod.yml must not detach session materials unless requested",
	);
	assert.match(
		code,
		/if \[ "\$DETACH_TRIMMED_MATERIALS" = "true" \]; then\s+args\+=\(--detach-trimmed-materials\)/,
		"sync-class-sessions-prod.yml must pass --detach-trimmed-materials only when the input is true",
	);
	assert.match(
		code,
		/if \[ -n "\$EXPECT_ROLLBACK_DIGEST" \]; then\s+args\+=\(--expect-rollback-digest "\$EXPECT_ROLLBACK_DIGEST"\)/,
		"sync-class-sessions-prod.yml must forward the reviewed rollback digest",
	);
	assert.match(
		code,
		/--public-logs/,
		"sync-class-sessions-prod.yml must always pass --public-logs on this public repo",
	);
	assert.match(
		code,
		/--allow-prod\s+--confirm-prod\s+"\$CONFIRM_PROD"/,
		"sync-class-sessions-prod.yml must require explicit --allow-prod and --confirm-prod for prod apply mode",
	);
	assert.match(
		code,
		/pnpm exec tsx scripts\/sync-class-sessions-prod\.ts/,
		"sync-class-sessions-prod.yml must execute scripts/sync-class-sessions-prod.ts",
	);
	assert.doesNotMatch(
		code,
		/actions\/upload-artifact/,
		"sync-class-sessions-prod.yml must never upload artifacts containing backup data",
	);
	const secretRefs = [...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])];
	assert.deepEqual(
		secretRefs.sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		"sync-class-sessions-prod.yml may only reference the two Cloudflare environment secrets",
	);
});

test("repair-missing-option-banks.yml is manual, defaults to a read-only audit, and gates prod writes", () => {
	const name = "repair-missing-option-banks.yml";
	const code = stripComments(
		readFileSync(join(repoRoot, ".github/workflows", name), "utf8"),
	);

	assert.doesNotMatch(
		code,
		/\b(?:push|pull_request|schedule):/,
		`${name} must never trigger automatically`,
	);
	assert.match(code, /\bworkflow_dispatch:/);
	assertReadOnlyWorkflowPermissions(code, name);
	assert.match(
		code,
		/\n {6}mode:\n(?: {8,}[^\n]*\n)*? {8}default: audit\n/,
		`${name} mode must default to audit`,
	);
	assert.match(
		code,
		/\n {6}show_titles:\n(?: {8,}[^\n]*\n)*? {8}default: false\n/,
		`${name} must hide prompt titles unless requested`,
	);
	assert.match(
		code,
		/group:\s*deploy-\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		`${name} must share the deploy concurrency group`,
	);
	assert.match(code, /cancel-in-progress:\s*false/);
	assert.match(
		code,
		/environment:\s*\$\{\{\s*inputs\.stage\s*==\s*'staging'\s*&&\s*'staging'\s*\|\|\s*'production'\s*\}\}/,
		`${name} must use the matching GitHub Environment`,
	);
	assert.match(
		code,
		/if \[ "\$STAGE" = "prod" \] && \{ \[ "\$RUN_MODE" = "apply" \] \|\| \[ "\$RUN_MODE" = "rollback" \] \|\| \[ "\$RUN_MODE" = "sync-library-apply" \]; \}; then\s*if \[ "\$CONFIRM_PROD" != "prod" \]; then[\s\S]*?exit 1[\s\S]*?--allow-prod --confirm-prod "\$CONFIRM_PROD"/,
		`${name} must stop unconfirmed prod writes for apply, rollback, and sync-library-apply before passing --allow-prod`,
	);
	assert.match(
		code,
		/SYNC_LIBRARY_REFS:\s*\$\{\{\s*inputs\.sync_refs\s*\}\}/,
		`${name} must pass sync_refs through SYNC_LIBRARY_REFS env`,
	);
	assert.doesNotMatch(
		code,
		/sync-library-rollback|--backup-file/,
		`${name} must not expose local backup rollback flags in public CI`,
	);
	assert.doesNotMatch(
		code.slice(code.indexOf("run: |")),
		/\$\{\{/,
		`${name} must pass inputs through env, never inline in the script`,
	);
	assert.doesNotMatch(code, /actions\/upload-artifact/);
	assert.deepEqual(
		[...new Set(code.match(/secrets\.[A-Z_]+/g) ?? [])].sort(),
		["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN"],
		`${name} may only reference the two Cloudflare environment secrets`,
	);
});

test("staging-test-accounts.yml is manual, staging-only, and takes its password from a secret", () => {
	const code = stripComments(
		readFileSync(
			join(repoRoot, ".github/workflows/staging-test-accounts.yml"),
			"utf8",
		),
	);
	assertArtifactReaderPermissions(code, "staging-test-accounts.yml");
	assertNoExpressionInShell(code, "staging-test-accounts.yml");
	const triggers = code.match(/^on:\n((?: .*\n|\n)+)/m)?.[1] ?? "";
	assert.deepEqual(triggers.match(/^ {2}\w+(?=:)/gm), ["  workflow_dispatch"]);
	assert.deepEqual(triggers.match(/^ {6}\w+(?=:)/gm), [
		"      mode",
		"      merge_size",
		"      trial_label",
		"      before_run",
		"      merged_run",
		"      undone_run",
		"      ignore",
	]);
	const scripts = [...code.matchAll(/exec tsx (\S+)/g)].map((m) => m[1]);
	assert.deepEqual(scripts, [
		"scripts/staging-test-accounts.ts",
		"../../apps/server/scripts/merge-rehearsal.ts",
		TRIAL_SCRIPT,
		TRIAL_SCRIPT,
	]);
	// Script chụp toàn bộ nhận môi trường qua tham số, xem `assertTrialSteps`.
	for (const script of scripts.slice(0, 2)) {
		const source = readFileSync(
			join(repoRoot, "packages/auth", script),
			"utf8",
		);
		const stages = [...source.matchAll(/resolveAuthD1Database\(([^)]*)\)/g)];
		assert.equal(stages.length, 1, script);
		assert.match(stages[0][1], /^\{\s*stage: "staging",/, script);
	}
	assert.match(code, /^ {4}environment: staging$/m);
	assert.match(code, /group: deploy-staging\n {2}cancel-in-progress: false/);
	assert.doesNotMatch(
		code,
		/prod/i,
		"staging-test-accounts.yml must have no path to production",
	);
	assert.deepEqual(
		[...new Set([...code.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))].sort(),
		[
			"BETTER_AUTH_SECRET",
			"CLOUDFLARE_ACCOUNT_ID",
			"CLOUDFLARE_API_TOKEN",
			"STAGING_TEST_ACCOUNT_PASSWORD",
		],
	);
	assertTrialSteps(code, {
		stage: "staging",
		prefix: "trial-",
		label: "trial_label",
	});
});

test("staging-test-accounts.yml runs one script per mode and uploads only hashed or encrypted snapshots", () => {
	const code = stripComments(
		readFileSync(
			join(repoRoot, ".github/workflows/staging-test-accounts.yml"),
			"utf8",
		),
	);
	const steps = code.split(/^ {6}- (?=name: |uses: )/m).slice(1);
	const conditions = Object.fromEntries(
		steps
			.filter((step) => step.startsWith("name: "))
			.map((step) => [
				step.match(/^name: (.+)$/m)[1],
				step.match(/^ {8}if: \$\{\{ (.+) \}\}$/m)?.[1],
			]),
	);
	assert.deepEqual(conditions, {
		"Provision or disable staging test accounts":
			"!startsWith(inputs.mode, 'merge-') && !startsWith(inputs.mode, 'trial-')",
		"Seed or snapshot the merge rehearsal data":
			"startsWith(inputs.mode, 'merge-')",
		"Upload the snapshot": "inputs.mode == 'merge-snapshot'",
		"Take the whole snapshot": "inputs.mode == 'trial-snapshot'",
		"Upload the encrypted snapshot": "inputs.mode == 'trial-snapshot'",
		"Download the snapshots": "inputs.mode == 'trial-compare'",
		"Compare the snapshots": "inputs.mode == 'trial-compare'",
		"Upload the encrypted report":
			"!cancelled() && (steps.compare.outcome == 'success' || steps.compare.outcome == 'failure')",
	});
	assert.match(code, /default: disable\n/);
	const [upload, ...others] = steps.filter((step) =>
		step.includes("upload-artifact"),
	);
	assert.equal(others.length, 2);
	assert.match(
		upload,
		/path: \$\{\{ runner\.temp \}\}\/merge-snapshot-\$\{\{ github\.run_id \}\}\.jsonl\n/,
	);
	assert.match(upload, /retention-days: 3\n/);
	assert.match(upload, /if-no-files-found: error\n/);
});

test("merge-trial-snapshot-prod.yml only reads production, encrypts what it uploads, and holds back deploys", () => {
	const name = "merge-trial-snapshot-prod.yml";
	const code = stripComments(
		readFileSync(join(repoRoot, ".github/workflows", name), "utf8"),
	);
	assertArtifactReaderPermissions(code, name);
	assertNoExpressionInShell(code, name);
	const triggers = code.match(/^on:\n((?: .*\n|\n)+)/m)?.[1] ?? "";
	assert.deepEqual(triggers.match(/^ {2}\w+(?=:)/gm), ["  workflow_dispatch"]);
	assert.deepEqual(triggers.match(/^ {6}\w+(?=:)/gm), [
		"      mode",
		"      label",
		"      before_run",
		"      merged_run",
		"      undone_run",
		"      ignore",
	]);
	assert.match(code, /^ {4}environment: production$/m);
	assert.match(code, /^ {4}timeout-minutes: 15$/m);
	assert.match(
		code,
		/^concurrency:\n {2}group: \$\{\{ inputs\.mode == 'snapshot' && 'deploy-production' \|\| 'merge-trial-compare-production' \}\}\n {2}cancel-in-progress: false$/m,
		`${name} must take snapshots in the deploy concurrency group`,
	);
	assert.deepEqual(
		[...code.matchAll(/exec tsx (\S+)/g)].map((m) => m[1]),
		[TRIAL_SCRIPT, TRIAL_SCRIPT],
	);
	assert.equal((code.match(/upload-artifact@/g) ?? []).length, 2);
	assertTrialSteps(code, { stage: "prod", prefix: "", label: "label" });
});

test("the merge trial script can only reach the database through a read-only connection", () => {
	const source = readFileSync(
		join(repoRoot, "packages/auth", TRIAL_SCRIPT),
		"utf8",
	);
	assert.equal((source.match(/createRestConnection\(/g) ?? []).length, 1);
	assert.match(
		source,
		/const connection = createRestConnection\([\s\S]*?\n\t{4}\}\);\n\t{4}return \{\n\t{5}databaseId: id,\n\t{5}connection: new ReadOnlyConnection\(connection\),\n/,
	);
	assert.doesNotMatch(source, /queryAll|drizzleOver/);
});
