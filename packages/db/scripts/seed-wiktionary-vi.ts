/**
 * Idempotent CLI để nạp từ điển Anh–Việt (Kaikki.org / Wiktionary CC BY-SA 4.0)
 * từ `packages/db/seed-data/wiktionary-vi/` vào SQLite local hoặc Cloudflare D1 (staging / prod).
 *
 * Usage:
 *   # Local SQLite:
 *   pnpm --filter @teacher-os/db exec tsx scripts/seed-wiktionary-vi.ts --file <sqlite-path> --verify
 *
 *   # Cloudflare D1 staging (apply):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/seed-wiktionary-vi.ts --d1 --d1-stage staging --mode apply --if-needed --verify --public-logs
 *
 *   # Cloudflare D1 production (dry-run mặc định; apply bắt buộc --allow-prod --confirm-prod prod):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/seed-wiktionary-vi.ts --d1 --d1-stage prod --mode apply --allow-prod --confirm-prod prod --if-needed --verify --public-logs
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	assertDictionaryViTableReady,
	buildWiktionaryViUpsertStatements,
	createD1RestWiktionaryRunner,
	createLibsqlWiktionaryRunner,
	ensureWiktionaryViSeeded,
	loadWiktionaryViSeedData,
	resolveVocabD1Database,
	verifyWiktionaryViSeed,
	type WiktionaryViDataset,
	type WiktionaryViSqlRunner,
	type WiktionaryViVerifyResult,
} from "../src/seed/wiktionary-vi";

const PUBLIC_D1_NAME_RE = /teacher-os-database-[a-z0-9-]+/gi;
const PUBLIC_UUID_RE =
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function sanitizePublicError(
	message: string,
	secrets: readonly string[],
	publicLogs: boolean,
): string {
	let output = redactSensitive(message, secrets);
	if (publicLogs) {
		output = output
			.replace(PUBLIC_D1_NAME_RE, "[REDACTED_DB]")
			.replace(PUBLIC_UUID_RE, "[REDACTED_UUID]");
	}
	return output;
}

export type SeedWiktionaryMode = "dry-run" | "apply";
export type SeedWiktionaryStage = "staging" | "prod";

export interface SeedWiktionaryCliArgs {
	filePath: string | null;
	d1: boolean;
	d1Stage: SeedWiktionaryStage;
	mode: SeedWiktionaryMode;
	allowProd: boolean;
	confirmProd: string | null;
	ifNeeded: boolean;
	verify: boolean;
	prune: boolean;
	publicLogs: boolean;
	dataDir: string | null;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/seed-wiktionary-vi.ts (--file <sqlite-path> | --d1 --d1-stage <staging|prod>) [options]

Options:
  --mode <dry-run|apply>    dry-run reads DB & prints plan; apply writes rows (default: apply for --file/staging, dry-run for prod)
  --allow-prod              Required flag when --mode apply targets --d1 --d1-stage prod
  --confirm-prod <word>     Required confirmation when --mode apply targets --d1 --d1-stage prod (must be "prod")
  --if-needed               Skip upsert when DB count and source_version already match manifest
  --verify                  Verify count, uniform source_version, and canonical words after execution
  --prune                   Delete rows whose source_version differs from the current snapshot (cannot combine with --if-needed)
  --public-logs             Omit raw D1 database names/UUIDs from stdout (safe for public CI logs)
  --data-dir <dir>          Override snapshot directory containing manifest.json & entries.ndjson.gz
  --help, -h                Show this help message
`;

export function parseArgs(argv: readonly string[]): SeedWiktionaryCliArgs {
	let filePath: string | null = null;
	let d1 = false;
	let d1Stage: SeedWiktionaryStage | null = null;
	let explicitMode: SeedWiktionaryMode | null = null;
	let allowProd = false;
	let confirmProd: string | null = null;
	let ifNeeded = false;
	let verify = false;
	let prune = false;
	let publicLogs = false;
	let dataDir: string | null = null;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--file") {
			const next = argv[i + 1];
			if (!next || next.startsWith("--")) {
				throw new Error("Missing path argument for --file <sqlite-path>");
			}
			filePath = next;
			i++;
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--d1-stage") {
			const next = argv[i + 1];
			if (next !== "staging" && next !== "prod") {
				throw new Error(
					`Invalid --d1-stage "${next ?? ""}": expected "staging" or "prod".`,
				);
			}
			d1Stage = next;
			i++;
		} else if (arg === "--mode") {
			const next = argv[i + 1];
			if (next !== "dry-run" && next !== "apply") {
				throw new Error(
					`Invalid --mode "${next ?? ""}": expected "dry-run" or "apply".`,
				);
			}
			explicitMode = next;
			i++;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			const next = argv[i + 1];
			if (!next || next.startsWith("--")) {
				throw new Error("Missing value for --confirm-prod");
			}
			confirmProd = next;
			i++;
		} else if (arg === "--if-needed") {
			ifNeeded = true;
		} else if (arg === "--verify") {
			verify = true;
		} else if (arg === "--prune") {
			prune = true;
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else if (arg === "--data-dir") {
			const next = argv[i + 1];
			if (!next || next.startsWith("--")) {
				throw new Error("Missing directory argument for --data-dir");
			}
			dataDir = next;
			i++;
		} else if (arg === "--help" || arg === "-h") {
			return {
				filePath: null,
				d1: false,
				d1Stage: "staging",
				mode: "dry-run",
				allowProd: false,
				confirmProd: null,
				ifNeeded: false,
				verify: false,
				prune: false,
				publicLogs: false,
				dataDir: null,
				help: true,
			};
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (!filePath && !d1) {
		throw new Error(
			"Must specify either --file <sqlite-path> or --d1. Run with --help for usage.",
		);
	}
	if (filePath && d1) {
		throw new Error("Specify only one transport: either --file or --d1.");
	}
	if (d1Stage && !d1) {
		throw new Error("Flag --d1-stage requires --d1.");
	}
	if (d1 && !d1Stage) {
		throw new Error("Flag --d1 requires --d1-stage <staging|prod>.");
	}
	if (ifNeeded && prune) {
		throw new Error("Cannot combine --if-needed with --prune.");
	}

	const resolvedStage: SeedWiktionaryStage = d1Stage ?? "staging";
	const mode: SeedWiktionaryMode =
		explicitMode ?? (d1 && resolvedStage === "prod" ? "dry-run" : "apply");

	if (d1 && resolvedStage === "prod" && mode === "apply") {
		if (!allowProd) {
			throw new Error(
				"Applying wiktionary-vi seed to prod D1 requires --allow-prod.",
			);
		}
		if (confirmProd !== "prod") {
			throw new Error(
				"Applying wiktionary-vi seed to prod D1 requires --confirm-prod prod.",
			);
		}
	}

	return {
		filePath,
		d1,
		d1Stage: resolvedStage,
		mode,
		allowProd,
		confirmProd,
		ifNeeded,
		verify,
		prune,
		publicLogs,
		dataDir,
		help: false,
	};
}

function formatVerifySummary(v: WiktionaryViVerifyResult): string {
	const parts = [
		`count=${v.actualCount}/${v.expectedCount}`,
		`minVersion=${v.minSourceVersion ?? "none"}`,
		`maxVersion=${v.maxSourceVersion ?? "none"}`,
		`versionMatch=${v.sourceVersionMatch}`,
	];
	if (v.missingCanonicalWords.length > 0) {
		parts.push(`missing=[${v.missingCanonicalWords.join(",")}]`);
	}
	if (v.invalidCanonicalWords.length > 0) {
		parts.push(`invalid=[${v.invalidCanonicalWords.join(",")}]`);
	}
	return parts.join(", ");
}

export async function runSeedWiktionaryViCli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		writeStdout?: (chunk: string) => void;
		timeoutMs?: number;
		retryDelayMs?: number;
		dataset?: WiktionaryViDataset;
	},
): Promise<void> {
	const write =
		deps?.writeStdout ?? ((chunk: string) => process.stdout.write(chunk));
	const args = parseArgs(argv);
	if (args.help) {
		write(USAGE_TEXT);
		return;
	}

	const env = deps?.env ?? process.env;
	const fetchImpl = deps?.fetchImpl ?? fetch;
	const timeoutMs = deps?.timeoutMs ?? 25_000;
	const retryDelayMs = deps?.retryDelayMs ?? 1_000;

	const dataset =
		deps?.dataset ??
		loadWiktionaryViSeedData(args.dataDir ? resolve(args.dataDir) : undefined);
	write(
		`[wiktionary-vi-seed] Loaded snapshot ${dataset.manifest.sourceVersion} (${dataset.manifest.entryCount} entries, license=${dataset.manifest.license})\n`,
	);

	let closeClient: (() => void) | undefined;
	const secretsToRedact: string[] = [];

	try {
		let runner: WiktionaryViSqlRunner;
		let targetLabel: string;

		if (args.filePath) {
			const absPath = resolve(args.filePath);
			const client = createClient({ url: pathToFileURL(absPath).toString() });
			closeClient = () => client.close();
			runner = createLibsqlWiktionaryRunner(client);
			targetLabel = args.publicLogs ? "sqlite" : absPath;
		} else {
			const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
			const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
			if (!accountId || !apiToken) {
				throw new Error(
					"Missing required environment variables for --d1: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN",
				);
			}
			secretsToRedact.push(accountId, apiToken);

			const explicitDbId =
				args.d1Stage === "prod"
					? (env.PROD_D1_DATABASE_ID ?? env.D1_DATABASE_ID)
					: (env.STAGING_D1_DATABASE_ID ?? env.D1_DATABASE_ID);
			if (explicitDbId?.trim()) {
				secretsToRedact.push(explicitDbId.trim());
			}

			const targetDb = await resolveVocabD1Database({
				stage: args.d1Stage,
				accountId,
				apiToken,
				explicitDatabaseId: explicitDbId,
				fetchImpl,
				timeoutMs,
			});
			secretsToRedact.push(targetDb.id);
			if (args.publicLogs) {
				secretsToRedact.push(targetDb.name);
			}

			if (env.GITHUB_ACTIONS === "true") {
				const safeMaskId = targetDb.id.replace(/[\r\n]/g, "");
				if (safeMaskId.length > 0) {
					write(`::add-mask::${safeMaskId}\n`);
				}
			}

			targetLabel = args.publicLogs
				? `d1:${args.d1Stage}`
				: `d1:${args.d1Stage}:${targetDb.name}`;
			write(
				`[wiktionary-vi-seed] Verified target ${targetLabel} (mode=${args.mode})\n`,
			);

			runner = createD1RestWiktionaryRunner({
				accountId,
				databaseId: targetDb.id,
				apiToken,
				fetchImpl,
				timeoutMs,
				retryDelayMs,
			});
		}

		await assertDictionaryViTableReady(runner, targetLabel);

		if (args.mode === "dry-run") {
			const statements = buildWiktionaryViUpsertStatements(dataset, {
				prune: args.prune,
			});
			const current = await verifyWiktionaryViSeed(runner, dataset);
			write(
				`[wiktionary-vi-seed] DRY-RUN on ${targetLabel}: plannedStatements=${statements.length}, current(${formatVerifySummary(current)})\n`,
			);
			return;
		}

		const result = await ensureWiktionaryViSeeded(runner, {
			dataset,
			ifNeeded: args.ifNeeded,
			verify: args.verify,
			prune: args.prune,
			onProgress(done, total) {
				if (done === total || done % 50 === 0) {
					write(
						`[wiktionary-vi-seed] Progress: ${done}/${total} SQL chunks applied\n`,
					);
				}
			},
		});

		if (!result.seeded) {
			write(
				`[wiktionary-vi-seed] Already up-to-date (${result.sourceVersion}, entries=${result.entryCount}); skipped upsert.\n`,
			);
		} else {
			write(
				`[wiktionary-vi-seed] Applied ${result.statementsExecuted} SQL chunks (${result.entryCount} entries, version=${result.sourceVersion}).\n`,
			);
		}

		if (result.verification) {
			write(
				`[wiktionary-vi-seed] Verify: ${result.verification.ok ? "OK" : "FAILED"} (${formatVerifySummary(result.verification)})\n`,
			);
			if (!result.verification.ok) {
				throw new Error(
					`Verification failed: ${formatVerifySummary(result.verification)}`,
				);
			}
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(sanitizePublicError(msg, secretsToRedact, args.publicLogs));
	} finally {
		closeClient?.();
	}
}

const entryArg = process.argv[1];
const isDirectExecution =
	entryArg !== undefined &&
	import.meta.url === pathToFileURL(resolve(entryArg)).href;

if (isDirectExecution) {
	runSeedWiktionaryViCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[wiktionary-vi-seed] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
