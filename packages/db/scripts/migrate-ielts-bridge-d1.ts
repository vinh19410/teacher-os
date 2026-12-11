/**
 * Safe D1 / local SQLite migration CLI for the cleaned 62-exercise IELTS Bridge
 * study pack (`syspack-ielts-bridge`, LMS-FB-23/25/27).
 *
 * Examples:
 *   # 1. Dry-run against local SQLite:
 *   pnpm --filter @teacher-os/db exec tsx scripts/migrate-ielts-bridge-d1.ts --file ./local.db --mode dry-run
 *
 *   # 2. Dry-run against Cloudflare D1 staging:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/migrate-ielts-bridge-d1.ts --d1 --d1-stage staging --mode dry-run
 *
 *   # 3. Apply to Cloudflare D1 production (requires explicit double lock + D1 Time Travel bookmark):
 *   # Step 0: pnpm dlx wrangler@4 d1 time-travel info <prod-db-name>
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/migrate-ielts-bridge-d1.ts --d1 --mode apply --allow-prod --confirm-prod prod
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	applyIeltsBridgeMigrationPlan,
	buildIeltsBridgeMigrationPlan,
	formatIeltsBridgeRollbackSql,
	type IeltsBridgeMigrationPlan,
	verifyIeltsBridgeMigration,
} from "../src/seed/migrate-ielts-bridge";
import {
	createD1StudyPackPromoteRunner,
	createLibsqlStudyPackPromoteRunner,
	resolveStudyPackD1Database,
	type StudyPackPromoteSqlRunner,
} from "../src/seed/promote-study-packs";

export type MigrateIeltsBridgeMode = "dry-run" | "apply";

export interface MigrateIeltsBridgeArgs {
	mode: MigrateIeltsBridgeMode;
	d1: boolean;
	d1Stage: "staging" | null;
	filePath: string | null;
	dataDir: string | null;
	allowProd: boolean;
	confirmProd: string | null;
	dumpPath: string | null;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/migrate-ielts-bridge-d1.ts (--file <sqlite-path> | --d1 [--d1-stage staging | --allow-prod --confirm-prod prod]) [options]

Modes:
  --mode dry-run            Read-only audit & diff preview (default)
  --mode apply              Save preimage + rollback SQL, upsert 62 clean exercises, refresh unattempted prompts, and verify SHA-256

Target & Safety:
  --file <sqlite-path>      Target local SQLite/libsql database file
  --d1                      Target Cloudflare D1 via REST API
  --d1-stage staging        Target staging D1 database (fail-closed)
  --allow-prod              Required flag when targeting production D1
  --confirm-prod <word>     Required confirmation when --mode apply targets production D1 (must be "prod")
  --data-dir <path>         Optional override path for seed-data/study-packs directory
  --dump <path>             Path prefix for preimage JSON & rollback SQL backup
  --help, -h                Show this help message

D1 Time Travel Bookmark (run BEFORE --mode apply on production):
  pnpm dlx wrangler@4 d1 time-travel info <database-name>
  # Rollback if needed:
  pnpm dlx wrangler@4 d1 time-travel restore <database-name> --bookmark=<bookmark>
`;

export function parseMigrateIeltsBridgeArgs(
	argv: readonly string[],
): MigrateIeltsBridgeArgs {
	let mode: MigrateIeltsBridgeMode = "dry-run";
	let d1 = false;
	let d1Stage: "staging" | null = null;
	let filePath: string | null = null;
	let dataDir: string | null = null;
	let allowProd = false;
	let confirmProd: string | null = null;
	let dumpPath: string | null = null;

	const requireNext = (flag: string, i: number): [string, number] => {
		const next = argv[i + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, i + 1];
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--mode") {
			const [val, nextIdx] = requireNext("--mode", i);
			if (val !== "dry-run" && val !== "apply") {
				throw new Error(
					`Invalid --mode "${val}": expected "dry-run" or "apply".`,
				);
			}
			mode = val;
			i = nextIdx;
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--d1-stage") {
			const [val, nextIdx] = requireNext("--d1-stage", i);
			if (val !== "staging") {
				throw new Error(
					`Invalid --d1-stage "${val}": only "staging" is allowed (use --allow-prod --confirm-prod prod for production).`,
				);
			}
			d1Stage = val;
			i = nextIdx;
		} else if (arg === "--file") {
			[filePath, i] = requireNext("--file", i);
		} else if (arg === "--data-dir") {
			[dataDir, i] = requireNext("--data-dir", i);
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			[confirmProd, i] = requireNext("--confirm-prod", i);
		} else if (arg === "--dump") {
			[dumpPath, i] = requireNext("--dump", i);
		} else if (arg === "--help" || arg === "-h") {
			return {
				mode: "dry-run",
				d1: false,
				d1Stage: null,
				filePath: null,
				dataDir: null,
				allowProd: false,
				confirmProd: null,
				dumpPath: null,
				help: true,
			};
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (!d1 && !filePath) {
		throw new Error("Specify a target: either --file <sqlite-path> or --d1.");
	}
	if (d1 && filePath) {
		throw new Error("Cannot combine --d1 with --file.");
	}
	if (allowProd && !d1) {
		throw new Error("Flag --allow-prod requires --d1.");
	}
	if (allowProd && d1Stage) {
		throw new Error("Cannot combine --allow-prod with --d1-stage.");
	}
	if (d1 && !d1Stage && !allowProd) {
		throw new Error(
			"Targeting Cloudflare D1 requires --d1-stage staging or --allow-prod.",
		);
	}
	if (d1 && allowProd && mode === "apply" && confirmProd !== "prod") {
		throw new Error(
			`Production D1 apply requires --allow-prod --confirm-prod prod (received confirm-prod="${confirmProd ?? ""}").`,
		);
	}

	return {
		mode,
		d1,
		d1Stage,
		filePath,
		dataDir,
		allowProd,
		confirmProd,
		dumpPath,
		help: false,
	};
}

async function saveBackupArtifacts(
	plan: IeltsBridgeMigrationPlan,
	dumpPathPrefix: string | null,
): Promise<{ preimageFile: string; rollbackSqlFile: string }> {
	const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
	const basePath = dumpPathPrefix
		? resolve(dumpPathPrefix)
		: resolve(process.cwd(), `plans/reports/migrate-ielts-bridge-${timestamp}`);
	const preimageFile = basePath.endsWith(".json")
		? basePath
		: `${basePath}-preimage.json`;
	const rollbackSqlFile = basePath.endsWith(".json")
		? basePath.replace(/\.json$/, "-rollback.sql")
		: `${basePath}-rollback.sql`;

	await mkdir(dirname(preimageFile), { recursive: true });
	await writeFile(
		preimageFile,
		`${JSON.stringify(plan.preimage, null, 2)}\n`,
		"utf8",
	);
	await writeFile(rollbackSqlFile, formatIeltsBridgeRollbackSql(plan), "utf8");
	return { preimageFile, rollbackSqlFile };
}

export async function runMigrateIeltsBridgeCli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		writeStdout?: (chunk: string) => void;
	},
): Promise<void> {
	const write = deps?.writeStdout ?? ((s: string) => process.stdout.write(s));
	const args = parseMigrateIeltsBridgeArgs(argv);
	if (args.help) {
		write(USAGE_TEXT);
		return;
	}

	const env = deps?.env ?? process.env;
	const secrets: string[] = [];
	let closeClient: (() => void) | undefined;

	try {
		let runner: StudyPackPromoteSqlRunner;
		let targetLabel = "local-sqlite";
		let d1DbName: string | null = null;

		if (args.d1) {
			const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
			const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
			if (!accountId || !apiToken) {
				throw new Error(
					"Missing required environment variables for --d1: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN",
				);
			}
			secrets.push(accountId, apiToken);
			const stage = args.d1Stage ? "staging" : "prod";
			const resolvedDb = await resolveStudyPackD1Database({
				stage,
				accountId,
				apiToken,
				explicitDatabaseId:
					stage === "staging"
						? env.STAGING_D1_DATABASE_ID
						: (env.PROD_D1_DATABASE_ID ?? env.D1_DATABASE_ID),
				fetchImpl: deps?.fetchImpl,
			});
			secrets.push(resolvedDb.id);
			d1DbName = resolvedDb.name;
			targetLabel = `D1(${resolvedDb.name})`;
			runner = createD1StudyPackPromoteRunner({
				accountId,
				databaseId: resolvedDb.id,
				apiToken,
				fetchImpl: deps?.fetchImpl,
			});
		} else {
			const client = createClient({
				url: pathToFileURL(resolve(args.filePath ?? "")).toString(),
			});
			closeClient = () => client.close();
			runner = createLibsqlStudyPackPromoteRunner(client);
			targetLabel = `sqlite(${resolve(args.filePath ?? "")})`;
		}

		write(`[migrate-ielts-bridge] target=${targetLabel} mode=${args.mode}\n`);
		if (d1DbName) {
			write(
				`[migrate-ielts-bridge] D1 Time Travel bookmark (capture BEFORE apply):\n  pnpm dlx wrangler@4 d1 time-travel info ${d1DbName}\n  # Rollback: pnpm dlx wrangler@4 d1 time-travel restore ${d1DbName} --bookmark=<bookmark>\n`,
			);
		}

		const plan = await buildIeltsBridgeMigrationPlan(runner, {
			dataDir: args.dataDir ?? undefined,
		});

		write(
			`[migrate-ielts-bridge] Plan: pack=${plan.diff.packAction}, exercises=${plan.diff.exercises.total} (+${plan.diff.exercises.toInsert} / ~${plan.diff.exercises.toUpdate} / =${plan.diff.exercises.unchanged}), items=${plan.diff.items.total} (+${plan.diff.items.toInsert} / ~${plan.diff.items.toUpdate} / =${plan.diff.items.unchanged}), r2AudioKeys=${plan.audioKeysCount}/32\n`,
		);
		write(
			`[migrate-ielts-bridge] Materialized prompts: found=${plan.diff.prompts.totalFound}, updateInPlace(0-attempt)=${plan.diff.prompts.toUpdateInPlace}, alreadySynced=${plan.diff.prompts.alreadySynced}, skippedWithAttempts(protected)=${plan.diff.prompts.skippedWithAttempts}\n`,
		);
		write(
			"[migrate-ielts-bridge] Student data invariant: quiz_attempt & quiz_attempt.questions_snapshot writes = 0\n",
		);

		if (args.mode === "dry-run") {
			write(
				`[migrate-ielts-bridge] DRY-RUN complete (read-only, 0 writes). Expected parity sha256=${plan.contentHash.slice(0, 12)}...\n`,
			);
			return;
		}

		const { preimageFile, rollbackSqlFile } = await saveBackupArtifacts(
			plan,
			args.dumpPath,
		);
		write(`[migrate-ielts-bridge] Preimage saved: ${preimageFile}\n`);
		write(`[migrate-ielts-bridge] Rollback SQL saved: ${rollbackSqlFile}\n`);

		const execRes = await applyIeltsBridgeMigrationPlan(runner, plan);
		write(
			`[migrate-ielts-bridge] Executed ${execRes.statementsExecuted} statement(s).\n`,
		);

		const verify = await verifyIeltsBridgeMigration(runner, plan);
		write(
			`[migrate-ielts-bridge] Verify: ok=${verify.ok}, pack=${verify.counts.pack}/1, exercises=${verify.counts.exercises}/62, items=${verify.counts.items}/62, r2AudioKeys=${verify.counts.listeningAudioKeys}/32, sha256=${verify.actualHash.slice(0, 12)}...\n`,
		);
		if (!verify.ok) {
			throw new Error(`Verification failed: ${verify.mismatches.join("; ")}`);
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(redactSensitive(msg, secrets));
	} finally {
		closeClient?.();
	}
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	runMigrateIeltsBridgeCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[migrate-ielts-bridge] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
