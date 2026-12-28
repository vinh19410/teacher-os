/**
 * Refuses to deploy a build that cannot take a merge back while a merged teacher
 * is still inside a center, while anyone is locked by an unfinished run, or while
 * a take-back was released before its check. Such a build has no undo and ignores
 * the write lock. A build that has the tool passes without a query.
 *
 * Usage: node scripts/check-open-org-merges.mjs --stage <staging|prod>
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Present in every build that can take a merge back. */
export const UNDO_MODULE = "apps/server/src/lib/org-merge/rollback-run.ts";

/** A released merge is still `applied`, so it already counts as merged. */
export const OPEN_MERGES_SQL =
	"SELECT (SELECT count(*) FROM org_merge_batch WHERE status IN ('applied', 'verified')) AS merged, (SELECT count(*) FROM user_write_lock) AS locked, (SELECT count(*) FROM org_merge_batch WHERE status = 'rolled_back' AND released_at IS NOT NULL) AS released";
const TABLES_SQL =
	"SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('org_merge_batch', 'user_write_lock')";

const API = "https://api.cloudflare.com/client/v4/accounts";

/** Counts of merges a build without the tool would strand; `null` before the tables exist. */
export async function countOpenMerges({
	stage,
	accountId,
	apiToken,
	fetchImpl = fetch,
}) {
	if (stage !== "staging" && stage !== "prod") {
		throw new Error("--stage must be staging or prod");
	}
	if (!accountId || !apiToken) {
		throw new Error(
			"CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required",
		);
	}
	const base = `${API}/${encodeURIComponent(accountId)}/d1/database`;
	const call = async (url, init = {}) => {
		const res = await fetchImpl(url, {
			...init,
			headers: {
				Authorization: `Bearer ${apiToken}`,
				"Content-Type": "application/json",
			},
		});
		const payload = await res.json().catch(() => null);
		if (!res.ok || payload?.success !== true) {
			throw new Error(`Cloudflare D1 API answered HTTP ${res.status}`);
		}
		return payload;
	};
	const prefix = `teacher-os-database-${stage}-`;
	const namePattern = new RegExp(`^${prefix}[a-z2-7]{16}$`);
	const { result: databases } = await call(
		`${base}?name=${encodeURIComponent(prefix)}&per_page=100`,
	);
	const matches = databases.filter(({ name }) => namePattern.test(name));
	if (matches.length !== 1) {
		throw new Error(
			`expected exactly one D1 database for ${stage}, found ${matches.length}`,
		);
	}
	const query = async (sql) => {
		const { result } = await call(`${base}/${matches[0].uuid}/query`, {
			method: "POST",
			body: JSON.stringify({ sql }),
		});
		const row = result?.[0]?.results?.[0];
		if (!row) throw new Error("D1 returned no row");
		return row;
	};
	const { n } = await query(TABLES_SQL);
	if (n === 0) return null;
	const { merged, locked, released } = await query(OPEN_MERGES_SQL);
	if (![merged, locked, released].every(Number.isInteger)) {
		throw new Error("D1 returned an unexpected row");
	}
	return { merged, locked, released };
}

/** Exit code; anything it cannot find out counts as a refusal. */
export async function checkDeploy({
	repoRoot,
	log = console.log,
	...connection
}) {
	if (existsSync(join(repoRoot, UNDO_MODULE))) {
		log("This build can take a merge back: OK.");
		return 0;
	}
	try {
		const open = await countOpenMerges(connection);
		if (!open || open.merged + open.locked + open.released === 0) {
			log("This build cannot take a merge back, and no merge is open: OK.");
			return 0;
		}
		log(
			`::error::This build cannot take a merge back. Merged teachers not taken back: ${open.merged}. Teachers locked by an unfinished run: ${open.locked}. Take-backs released without a check: ${open.released}. Take every merge back and finish it with the current release first.`,
		);
	} catch (err) {
		log(
			`::error::Could not find out whether a merge is open: ${err instanceof Error ? err.message : "unknown error"}`,
		);
	}
	return 1;
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const at = process.argv.indexOf("--stage");
	process.exitCode = await checkDeploy({
		repoRoot: join(dirname(fileURLToPath(import.meta.url)), ".."),
		stage: at === -1 ? undefined : process.argv[at + 1],
		accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
		apiToken: process.env.CLOUDFLARE_API_TOKEN,
	});
}
