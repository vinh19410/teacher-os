import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Rehearses a deploy whose D1 migration step fails, and proves that no Worker
 * changed. Staging only.
 *
 * `prepare` runs before the deploy: it records what every Worker runs, then
 * deletes the oldest migration file from this checkout. That file is applied in
 * every database, so Alchemy always stops with `RewrittenMigrationHistoryError`,
 * and it stops before running any migration SQL. Deleting the newest file would
 * not be safe: when it is still pending, the deploy succeeds without it.
 *
 * `verify` runs after the failed deploy. A deploy can fail for many reasons that
 * leave the Workers alone, so it also requires the deploy log to show that the
 * migration step is what failed while every Worker was waiting to be updated.
 *
 * Usage: node packages/infra/scripts/rehearse-failed-migration.ts <prepare|verify>
 *   --stage staging --versions <file> [--deploy-log <file>]
 */
export const WORKER_IDS = ["server", "lms", "landing", "profile"] as const;

type WorkerId = (typeof WORKER_IDS)[number];

/**
 * Ids of the versions each Worker serves. Ids only: the API also returns author
 * emails, and CI logs are public.
 */
export type WorkerVersions = Record<WorkerId, string[]>;

const API = "https://api.cloudflare.com/client/v4/accounts";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../db/src/migrations", import.meta.url).href,
);

interface CloudflareAccess {
	accountId: string;
	apiToken: string;
	fetchImpl?: typeof fetch;
}

function assertStaging(stage: string): void {
	if (stage !== "staging") {
		throw new Error("The failed-migration rehearsal only runs on staging");
	}
}

export async function readWorkerVersions({
	stage,
	accountId,
	apiToken,
	fetchImpl = fetch,
}: CloudflareAccess & { stage: string }): Promise<WorkerVersions> {
	assertStaging(stage);
	if (!accountId || !apiToken) {
		throw new Error(
			"CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required",
		);
	}
	const get = async <T>(path: string): Promise<T> => {
		const res = await fetchImpl(
			`${API}/${encodeURIComponent(accountId)}/workers/scripts${path}`,
			{ headers: { Authorization: `Bearer ${apiToken}` } },
		);
		const payload = (await res.json().catch(() => null)) as {
			success?: boolean;
			result?: T;
		} | null;
		if (!res.ok || payload?.success !== true || !payload.result) {
			throw new Error(`Cloudflare Workers API answered HTTP ${res.status}`);
		}
		return payload.result;
	};

	const scripts = await get<Array<{ id: string }>>("");
	const read = async (id: WorkerId) => {
		const name = new RegExp(`^teacher-os-${id}-${stage}-[a-z0-9]+$`);
		const matches = scripts.filter((script) => name.test(script.id));
		const [match] = matches;
		if (!match || matches.length > 1) {
			throw new Error(
				`Expected one ${id} Worker on ${stage}, found ${matches.length}`,
			);
		}
		// The first deployment in the list is the one serving traffic.
		const {
			deployments: [current],
		} = await get<{
			deployments: Array<{ versions: Array<{ version_id: string }> }>;
		}>(`/${encodeURIComponent(match.id)}/deployments`);
		if (!current?.versions.length) {
			throw new Error(`The ${id} Worker on ${stage} has no deployed version`);
		}
		return current.versions.map((version) => version.version_id).sort();
	};
	const entries = await Promise.all(
		WORKER_IDS.map(async (id) => [id, await read(id)] as const),
	);
	return Object.fromEntries(entries) as WorkerVersions;
}

/** Deletes the first migration by name and returns its file name. */
export function removeOldestMigration(dir: string): string {
	const [oldest] = readdirSync(dir)
		.filter((name) => name.endsWith(".sql"))
		.sort();
	if (!oldest) throw new Error("No migration file to remove");
	rmSync(join(dir, oldest));
	return oldest;
}

/** Lists what the deploy log fails to show; empty when the rehearsal is valid. */
export function findInvalidRehearsal(deployLog: string): string[] {
	const lines = deployLog.split(/\r?\n/);
	const problems: string[] = [];
	if (
		!lines.some((line) =>
			/\[database\] fail\b.*RewrittenMigrationHistoryError/.test(line),
		)
	) {
		problems.push("the deploy did not fail at the migration step");
	}
	for (const id of WORKER_IDS) {
		if (!lines.some((line) => line.trimEnd().endsWith(`[${id}] update`))) {
			problems.push(`the plan did not include an update of ${id}`);
		}
	}
	return problems;
}

export function findChangedWorkers(
	before: WorkerVersions,
	after: WorkerVersions,
): WorkerId[] {
	return WORKER_IDS.filter(
		(id) => JSON.stringify(before[id]) !== JSON.stringify(after[id]),
	);
}

export async function prepare(
	options: CloudflareAccess & {
		stage: string;
		versionsFile: string;
		migrationsDir?: string;
	},
): Promise<void> {
	const versions = await readWorkerVersions(options);
	writeFileSync(options.versionsFile, JSON.stringify(versions));
	const removed = removeOldestMigration(
		options.migrationsDir ?? MIGRATIONS_DIR,
	);
	console.log(
		`Recorded ${WORKER_IDS.length} Workers and removed ${removed} from this checkout. The deploy must now fail.`,
	);
}

export async function verify(
	options: CloudflareAccess & {
		stage: string;
		versionsFile: string;
		deployLogFile: string;
	},
): Promise<void> {
	const problems = findInvalidRehearsal(
		readFileSync(options.deployLogFile, "utf8"),
	);
	const before = JSON.parse(
		readFileSync(options.versionsFile, "utf8"),
	) as WorkerVersions;
	const after = await readWorkerVersions(options);
	for (const id of findChangedWorkers(before, after)) {
		problems.push(`${id} runs a new version`);
	}
	if (problems.length > 0) {
		throw new Error(`Rehearsal failed: ${problems.join("; ")}`);
	}
	for (const id of WORKER_IDS) {
		console.log(`${id}: still on ${after[id].join(", ")}`);
	}
	console.log(
		"Rehearsal passed: the migration step failed and no Worker changed.",
	);
}

function readFlag(args: string[], name: string): string {
	const value = args[args.indexOf(name) + 1];
	if (!args.includes(name) || !value) throw new Error(`${name} is required`);
	return value;
}

async function main(args: string[]): Promise<void> {
	const options = {
		stage: readFlag(args, "--stage"),
		versionsFile: readFlag(args, "--versions"),
		accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
		apiToken: process.env.CLOUDFLARE_API_TOKEN ?? "",
	};
	if (args[0] === "prepare") return prepare(options);
	if (args[0] === "verify") {
		return verify({
			...options,
			deployLogFile: readFlag(args, "--deploy-log"),
		});
	}
	throw new Error("Expected prepare or verify");
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	main(process.argv.slice(2)).catch((error) => {
		console.error(
			`::error::${error instanceof Error ? error.message : String(error)}`,
		);
		process.exitCode = 1;
	});
}
