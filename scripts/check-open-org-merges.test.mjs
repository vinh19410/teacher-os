import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	checkDeploy,
	OPEN_MERGES_SQL,
	UNDO_MODULE,
} from "./check-open-org-merges.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
/** A tree of an older release: the merge tool is not there. */
const olderTree = mkdtempSync(join(tmpdir(), "older-release-"));
after(() => rmSync(olderTree, { recursive: true, force: true }));

const PROD = "teacher-os-database-prod-abcdefgh234567ab";
const reply = (result, status = 200) => ({
	ok: status < 400,
	status,
	json: async () => ({ success: status < 400, result }),
});

/** Cloudflare D1 API with the given databases and answers. */
function d1({
	names = [PROD],
	tables = 2,
	merged = 0,
	locked = 0,
	released = 0,
	status,
}) {
	const calls = [];
	const fetchImpl = async (url, init = {}) => {
		calls.push({ url, ...init });
		if (status) return reply(null, status);
		if (init.method !== "POST") {
			return reply(names.map((name) => ({ name, uuid: `id-of-${name}` })));
		}
		const { sql } = JSON.parse(init.body);
		const row =
			sql === OPEN_MERGES_SQL ? { merged, locked, released } : { n: tables };
		return reply([{ results: [row] }]);
	};
	return { calls, fetchImpl };
}

async function run(answers, options = {}) {
	const lines = [];
	const { calls, fetchImpl } = d1(answers);
	const code = await checkDeploy({
		repoRoot: olderTree,
		stage: "prod",
		accountId: "account",
		apiToken: "secret-token",
		log: (line) => lines.push(line),
		fetchImpl,
		...options,
	});
	return { code, calls, output: lines.join("\n") };
}

test("the current tree still has the undo module, and passes without a query", async () => {
	assert.ok(existsSync(join(repoRoot, UNDO_MODULE)));
	const { code, calls } = await run({ merged: 3, locked: 1 }, { repoRoot });
	assert.equal(code, 0);
	assert.equal(calls.length, 0);
});

test("an older build passes when no merge is open, or the tables do not exist", async () => {
	assert.equal((await run({})).code, 0);
	const { code, calls } = await run({ tables: 0, merged: 1 });
	assert.equal(code, 0);
	assert.equal(calls.length, 2);
});

test("an older build is refused while a teacher is merged, locked or released", async () => {
	for (const open of [{ merged: 2 }, { locked: 1 }, { released: 1 }]) {
		const { code, output } = await run(open);
		assert.equal(code, 1);
		assert.match(output, /^::error::This build cannot take a merge back/);
	}
	const { output } = await run({ merged: 2, locked: 1, released: 3 });
	assert.match(
		output,
		/not taken back: 2\. .*unfinished run: 1\. .*without a check: 3\./,
	);
});

test("anything it cannot find out is a refusal, without IDs or the token in the log", async () => {
	const cases = [
		[{ status: 403 }],
		[{ names: [] }],
		[{ names: [PROD, "teacher-os-database-prod-bbbbbbbbbbbbbbbb"] }],
		// Same prefix, different kind of database.
		[{ names: ["teacher-os-database-prod-copy"] }],
		[{ merged: null }],
		[{ released: null }],
		[{}, { apiToken: "" }],
		[{}, { stage: undefined }],
	];
	for (const [answers, options] of cases) {
		const { code, output } = await run(answers, options);
		assert.equal(code, 1, output);
		assert.doesNotMatch(output, /secret-token|id-of-|abcdefgh/);
	}
});

test("it only reads", async () => {
	const { calls } = await run({ merged: 1 });
	for (const { body } of calls.filter(({ method }) => method === "POST")) {
		assert.match(JSON.parse(body).sql, /^SELECT /);
	}
});

for (const [stage, file] of [
	["prod", "deploy.yml"],
	["staging", "deploy-staging.yml"],
])
	test(`the ${stage} deploy runs it before it touches anything`, () => {
		const workflow = readFileSync(
			join(repoRoot, ".github/workflows", file),
			"utf8",
		);
		const at = (text) => {
			const index = workflow.indexOf(text);
			assert.notEqual(index, -1, text);
			return index;
		};
		const check = at(
			`run: node scripts/check-open-org-merges.mjs --stage ${stage}`,
		);
		assert.ok(check < at(`detach-legacy-worker-domains.ts --stage ${stage}`));
		assert.ok(check < at(`Deploy to Cloudflare (stage ${stage})`));
		const step = workflow.slice(workflow.lastIndexOf("- name:", check), check);
		assert.doesNotMatch(step, /\bif:|continue-on-error/);
		assert.match(step, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\./);
	});
