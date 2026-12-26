/**
 * CLI audit, dry-run và backfill giọng đọc VieNeu Cloud TTS (`michael`) cho các bộ từ vựng
 * tự tạo (`vocab_deck.source_library_deck_id IS NULL`) trên SQLite local hoặc Cloudflare D1 + R2.
 *
 *   # 1. Audit read-only trên Staging:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-vocab-audio.ts \
 *       --d1 --stage staging --mode audit --public-logs
 *
 *   # 2. Apply lên Staging (lưu preimage JSON + rollback SQL trước khi ghi):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... VIENEU_API_KEY=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-vocab-audio.ts \
 *       --d1 --stage staging --mode apply --limit 20 --public-logs
 *
 *   # 3. Apply lên Production (bắt buộc --allow-prod --confirm-prod prod):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... VIENEU_API_KEY=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-vocab-audio.ts \
 *       --d1 --stage prod --mode apply --allow-prod --confirm-prod prod --force --public-logs
 */
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { normalizeVieneuVoiceSlug } from "@teacher-os/api/lib/vieneu-vocab-audio";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	applyVocabAudioBackfill,
	buildBackfillVocabAudioAuditReport,
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	createR2AudioHeader,
	createR2AudioUploader,
	createVieneuBackfillGeneratorFromEnv,
	findCustomVocabWordsForAudioBackfill,
	formatBackfillVocabAudioAuditReport,
	resolveMediaR2BucketName,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
	type VocabPromoteSqlRunner,
} from "../src/seed/backfill-vocab-audio";

export type VocabAudioBackfillMode = "audit" | "dry-run" | "apply";
export type VocabAudioBackfillStage = "staging" | "prod";

export interface VocabAudioBackfillCliArgs {
	mode: VocabAudioBackfillMode;
	stage: VocabAudioBackfillStage;
	d1: boolean;
	filePath: string | null;
	orgId: string | null;
	teacherEmails: string | null;
	groupNames: string[];
	deckTitles: string[];
	includeCloned: boolean;
	force: boolean;
	limit: number | null;
	concurrency: number;
	delayMs: number;
	reuseOrgDuplicates: boolean;
	r2Bucket: string | null;
	backupDir: string;
	allowProd: boolean;
	confirmProd: string | null;
	publicLogs: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/backfill-vocab-audio.ts (--d1 [--stage staging|prod] | --file <sqlite>) [options]

Modes:
  --mode <audit|dry-run|apply>  audit (default), dry-run, or apply
  --stage <staging|prod>        Target D1/R2 stage (default: staging)
  --d1                          Connect to Cloudflare D1 & R2
  --file <sqlite-path>          Connect to local SQLite/libsql file (apply skips R2 upload if local)

Selection:
  --org-id <id>                 Optional org filter
  --teacher-emails <csv>        Optional comma-separated emails to resolve target org
  --group-names <list>          Semicolon-separated vocab_group names
  --deck-titles <list>          Semicolon-separated vocab_deck titles
  --include-cloned              Also include decks cloned from library (default: custom decks only)
  --force                       Overwrite legacy audio (always skips existing vieneu-<voice>-* keys for idempotent resume)
  --limit <n>                   Max words to process (optional)

Generation & Safety:
  --concurrency <1..5>          Parallel VieNeu calls (default: 2)
  --delay-ms <ms>               Delay after each generated clip (default: 250)
  --no-reuse                    Disable reusing existing VieNeu audio_key within the same org
  --r2-bucket <name>            Optional explicit R2 media bucket name
  --backup-dir <dir>            Directory for preimage JSON & rollback SQL
  --allow-prod                  Required flag when --d1 --stage prod --mode apply
  --confirm-prod <word>         Must equal "prod" when --d1 --stage prod --mode apply
  --public-logs                 Mask raw org/deck/word IDs in stdout (for public CI logs)
  --help, -h                    Show this help message
`;

function splitSemicolonList(raw: string): string[] {
	return raw
		.split(/[;\r\n]+/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

export function parseVocabAudioBackfillArgs(
	argv: readonly string[],
): VocabAudioBackfillCliArgs {
	let mode: VocabAudioBackfillMode = "audit";
	let stage: VocabAudioBackfillStage = "staging";
	let d1 = false;
	let filePath: string | null = null;
	let orgId: string | null = null;
	let teacherEmails: string | null = null;
	const groupNames: string[] = [];
	const deckTitles: string[] = [];
	let includeCloned = false;
	let force = false;
	let limit: number | null = null;
	let concurrency = 2;
	let delayMs = 250;
	let reuseOrgDuplicates = true;
	let r2Bucket: string | null = null;
	let backupDir = resolve(tmpdir(), "teacher-os-vocab-audio-backups");
	let allowProd = false;
	let confirmProd: string | null = null;
	let publicLogs = false;

	const requireNext = (flag: string, i: number): [string, number] => {
		const next = argv[i + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, i + 1];
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") {
			return {
				mode,
				stage,
				d1,
				filePath,
				orgId,
				teacherEmails,
				groupNames,
				deckTitles,
				includeCloned,
				force,
				limit,
				concurrency,
				delayMs,
				reuseOrgDuplicates,
				r2Bucket,
				backupDir,
				allowProd,
				confirmProd,
				publicLogs,
				help: true,
			};
		}
		if (arg === "--mode") {
			const [val, nextIdx] = requireNext("--mode", i);
			if (val !== "audit" && val !== "dry-run" && val !== "apply") {
				throw new Error(`Invalid --mode "${val}"`);
			}
			mode = val;
			i = nextIdx;
		} else if (arg === "--stage") {
			const [val, nextIdx] = requireNext("--stage", i);
			if (val !== "staging" && val !== "prod") {
				throw new Error(`Invalid --stage "${val}"`);
			}
			stage = val;
			i = nextIdx;
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--file") {
			const [val, nextIdx] = requireNext("--file", i);
			filePath = val;
			i = nextIdx;
		} else if (arg === "--org-id") {
			const [val, nextIdx] = requireNext("--org-id", i);
			orgId = val;
			i = nextIdx;
		} else if (arg === "--teacher-emails") {
			const [val, nextIdx] = requireNext("--teacher-emails", i);
			teacherEmails = val;
			i = nextIdx;
		} else if (arg === "--group-names") {
			const [val, nextIdx] = requireNext("--group-names", i);
			groupNames.push(...splitSemicolonList(val));
			i = nextIdx;
		} else if (arg === "--deck-titles") {
			const [val, nextIdx] = requireNext("--deck-titles", i);
			deckTitles.push(...splitSemicolonList(val));
			i = nextIdx;
		} else if (arg === "--include-cloned") {
			includeCloned = true;
		} else if (arg === "--force") {
			force = true;
		} else if (arg === "--limit") {
			const [val, nextIdx] = requireNext("--limit", i);
			const parsed = Number.parseInt(val, 10);
			if (!Number.isFinite(parsed) || parsed <= 0) {
				throw new Error(`Invalid --limit "${val}"`);
			}
			limit = parsed;
			i = nextIdx;
		} else if (arg === "--concurrency") {
			const [val, nextIdx] = requireNext("--concurrency", i);
			const parsed = Number.parseInt(val, 10);
			if (!Number.isFinite(parsed) || parsed < 1 || parsed > 5) {
				throw new Error(`Invalid --concurrency "${val}" (must be 1..5)`);
			}
			concurrency = parsed;
			i = nextIdx;
		} else if (arg === "--delay-ms") {
			const [val, nextIdx] = requireNext("--delay-ms", i);
			const parsed = Number.parseInt(val, 10);
			if (!Number.isFinite(parsed) || parsed < 0) {
				throw new Error(`Invalid --delay-ms "${val}"`);
			}
			delayMs = parsed;
			i = nextIdx;
		} else if (arg === "--no-reuse") {
			reuseOrgDuplicates = false;
		} else if (arg === "--r2-bucket") {
			const [val, nextIdx] = requireNext("--r2-bucket", i);
			r2Bucket = val;
			i = nextIdx;
		} else if (arg === "--backup-dir") {
			const [val, nextIdx] = requireNext("--backup-dir", i);
			backupDir = resolve(val);
			i = nextIdx;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			const [val, nextIdx] = requireNext("--confirm-prod", i);
			confirmProd = val;
			i = nextIdx;
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else {
			throw new Error(`Unknown argument "${arg}"`);
		}
	}

	if (d1 && filePath) {
		throw new Error("Pass either --d1 or --file, not both.");
	}
	if (!d1 && !filePath) {
		throw new Error("Missing target: pass --d1 or --file <sqlite-path>.");
	}
	if (d1 && stage === "prod" && mode === "apply") {
		if (!allowProd || confirmProd !== "prod") {
			throw new Error(
				'Refusing production D1/R2 write without --allow-prod and --confirm-prod "prod".',
			);
		}
	}

	return {
		mode,
		stage,
		d1,
		filePath,
		orgId,
		teacherEmails,
		groupNames,
		deckTitles,
		includeCloned,
		force,
		limit,
		concurrency,
		delayMs,
		reuseOrgDuplicates,
		r2Bucket,
		backupDir,
		allowProd,
		confirmProd,
		publicLogs,
		help: false,
	};
}

async function runCli(): Promise<number> {
	const args = parseVocabAudioBackfillArgs(process.argv.slice(2));
	if (args.help) {
		console.log(USAGE_TEXT);
		return 0;
	}

	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
	const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
	const vieneuApiKey = process.env.VIENEU_API_KEY?.trim() ?? "";
	const voiceSlug = normalizeVieneuVoiceSlug(process.env.VIENEU_TTS_VOICE);
	const secrets = [apiToken, vieneuApiKey].filter((s) => s.length > 0);

	let runner: VocabPromoteSqlRunner;
	let r2BucketName: string | null = null;
	const closeClient: Array<() => void> = [];

	try {
		if (args.d1) {
			if (!accountId || !apiToken) {
				throw new Error(
					"CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required with --d1.",
				);
			}
			const db = await resolveVocabD1Database({
				stage: args.stage,
				accountId,
				apiToken,
			});
			runner = createD1VocabPromoteRunner({
				accountId,
				databaseId: db.id,
				apiToken,
			});
			if (args.mode === "apply") {
				r2BucketName = await resolveMediaR2BucketName({
					stage: args.stage,
					accountId,
					apiToken,
					explicitBucket: args.r2Bucket ?? undefined,
				});
			}
		} else {
			const client = createClient({
				url: `file:${resolve(args.filePath ?? "")}`,
			});
			closeClient.push(() => client.close());
			runner = createLibsqlVocabPromoteRunner(client);
		}

		let resolvedOrgId = args.orgId?.trim() || null;
		if (!resolvedOrgId && args.teacherEmails) {
			const orgRes = await resolveTargetTeacherOrgId(runner, {
				teacherEmails: args.teacherEmails,
				leadOrgId: process.env.LEAD_ORG_ID ?? null,
			});
			resolvedOrgId = orgRes.orgId;
		}

		const targets = await findCustomVocabWordsForAudioBackfill(runner, {
			orgId: resolvedOrgId,
			groupNames: args.groupNames,
			deckTitles: args.deckTitles,
			includeCloned: args.includeCloned,
			force: args.force,
			voiceSlug,
			limit: args.limit ?? undefined,
		});

		const audit = buildBackfillVocabAudioAuditReport(targets, {
			publicLogs: args.publicLogs,
		});
		console.log(formatBackfillVocabAudioAuditReport(audit));

		if (args.mode === "audit" || args.mode === "dry-run") {
			return 0;
		}

		const generateAudio = createVieneuBackfillGeneratorFromEnv(process.env);
		const uploadAudio =
			args.d1 && r2BucketName
				? createR2AudioUploader({
						accountId,
						apiToken,
						bucketName: r2BucketName,
					})
				: async () => undefined;
		const headAudio =
			args.d1 && r2BucketName
				? createR2AudioHeader({
						accountId,
						apiToken,
						bucketName: r2BucketName,
					})
				: undefined;

		const result = await applyVocabAudioBackfill({
			stage: args.d1 ? args.stage : "local",
			voiceSlug,
			runner,
			targets,
			generateAudio,
			uploadAudio,
			headAudio,
			force: args.force,
			backupDir: args.backupDir,
			concurrency: args.concurrency,
			delayMs: args.delayMs,
			reuseOrgDuplicates: args.reuseOrgDuplicates,
			secretsToRedact: secrets,
			onProgress: (ev) => {
				if (ev.completed % 25 === 0 || ev.completed === ev.total) {
					const tokenPart =
						ev.tokensRemaining !== null
							? `, tokensRemaining=${ev.tokensRemaining}`
							: "";
					console.log(
						`[vocab-audio-backfill] Progress: ${ev.completed}/${ev.total}, generated=${ev.generated}, reused=${ev.reused}, skipped=${ev.skipped}, failed=${ev.failed}${tokenPart}`,
					);
				}
			},
		});

		const finalTokenPart =
			result.lastTokensRemaining !== null
				? `, tokensRemaining=${result.lastTokensRemaining}`
				: "";
		console.log(
			`[vocab-audio-backfill] Done: total=${result.total}, generated=${result.generated}, reused=${result.reused}, skipped=${result.skipped}, failed=${result.failed.length}, stoppedEarly=${result.stoppedEarly}, stopReason=${result.stopReason ?? "none"}${finalTokenPart}`,
		);
		if (!args.publicLogs && result.rollbackSqlPath) {
			console.log(
				`[vocab-audio-backfill] Rollback SQL: ${result.rollbackSqlPath}`,
			);
		}
		if (result.stoppedEarly) {
			return 2;
		}
		if (result.failed.length > 0) {
			for (const fail of result.failed.slice(0, 20)) {
				console.error(
					`[vocab-audio-backfill] Failed entry: code=${fail.code ?? "UNKNOWN"} status=${fail.status ?? "n/a"} error=${fail.error}`,
				);
			}
			return 1;
		}
		return 0;
	} catch (err) {
		const raw = err instanceof Error ? err.message : String(err);
		console.error(
			`[vocab-audio-backfill] Error: ${redactSensitive(raw, secrets)}`,
		);
		return 1;
	} finally {
		for (const fn of closeClient) fn();
	}
}

const isEntrypoint =
	process.argv[1] !== undefined &&
	pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
	runCli().then(
		(code) => process.exit(code),
		(err) => {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(1);
		},
	);
}
