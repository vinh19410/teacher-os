/**
 * CLI để audit, dry-run và backfill ảnh minh hoạ Reading (WebP 960×540 ≤ 90 KB)
 * cho các bài Homework (`assignment_prompt` có `skill = 'reading'`, `type <> 'diagram'`,
 * `TRIM(image_url) = ''`, không phải `library_exercise:sysex-*`).
 *
 *   # 1. Audit read-only trên Staging:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-homework-reading-images.ts \
 *       --d1 --stage staging --mode audit --public-logs
 *
 *   # 2. Dry-run với manifest ảnh đã chuẩn hoá:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-homework-reading-images.ts \
 *       --d1 --stage staging --mode dry-run --manifest /path/to/homework-manifest.json
 *
 *   # 3. Apply lên Staging (luôn chụp preimage backup JSON + rollback SQL trước khi ghi):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-homework-reading-images.ts \
 *       --d1 --stage staging --mode apply --manifest /path/to/homework-manifest.json
 *
 *   # 4. Promote/Apply lên Production (bắt buộc --allow-prod --confirm-prod prod):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/backfill-homework-reading-images.ts \
 *       --d1 --stage prod --mode apply --allow-prod --confirm-prod prod --manifest /path/to/homework-manifest.json
 */

import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import {
	applyHomeworkReadingBackfillPlan,
	auditHomeworkReadingImages,
	buildHomeworkReadingBackfillPlan,
	createD1StudyPackPromoteRunner,
	createLibsqlStudyPackPromoteRunner,
	headR2Object,
	loadHomeworkImageManifest,
	putR2ObjectBytes,
	resolveR2BucketName,
	resolveStudyPackD1Database,
} from "../src/seed/homework-reading-images";
import type { StudyPackPromoteSqlRunner } from "../src/seed/promote-study-packs";

export type HomeworkBackfillMode = "audit" | "dry-run" | "apply";

export interface HomeworkBackfillArgs {
	mode: HomeworkBackfillMode;
	stage: "staging" | "prod";
	d1: boolean;
	localSqlite: string | null;
	manifestPath: string | null;
	backupDir: string;
	allowProd: boolean;
	confirmProd: string | null;
	publicLogs: boolean;
	r2Bucket: string | null;
	help: boolean;
}

const USAGE = `usage: tsx packages/db/scripts/backfill-homework-reading-images.ts (--d1 | --local <sqlite>) --stage <staging|prod> --mode <audit|dry-run|apply> [options]

Options:
  --mode <audit|dry-run|apply>  audit (default), dry-run, or apply
  --stage <staging|prod>        target stage (default: staging)
  --d1                          connect to Cloudflare D1 & R2
  --local <path>                connect to local SQLite/libsql file (skips R2 network calls)
  --manifest <path>             JSON manifest mapping promptId -> filename + localPath (required for dry-run/apply)
  --backup-dir <dir>            directory for preimage JSON & rollback SQL
  --allow-prod                  required when --stage prod and --mode apply
  --confirm-prod <word>         must equal "prod" when --stage prod and --mode apply
  --public-logs                 redact orgId and passage in audit output
  --r2-bucket <name>            optional explicit library-audio R2 bucket name
  --help, -h                    show help
`;

export function parseHomeworkBackfillArgs(
	argv: readonly string[],
): HomeworkBackfillArgs {
	let mode: HomeworkBackfillMode = "audit";
	let stage: "staging" | "prod" = "staging";
	let d1 = false;
	let localSqlite: string | null = null;
	let manifestPath: string | null = null;
	let backupDir = resolve(tmpdir(), "teacher-os-homework-backups");
	let allowProd = false;
	let confirmProd: string | null = null;
	let publicLogs = false;
	let r2Bucket: string | null = null;

	const requireNext = (flag: string, idx: number): [string, number] => {
		const next = argv[idx + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, idx + 1];
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") {
			return {
				mode,
				stage,
				d1,
				localSqlite,
				manifestPath,
				backupDir,
				allowProd,
				confirmProd,
				publicLogs,
				r2Bucket,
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
		} else if (arg === "--local") {
			const [val, nextIdx] = requireNext("--local", i);
			localSqlite = val;
			i = nextIdx;
		} else if (arg === "--manifest") {
			const [val, nextIdx] = requireNext("--manifest", i);
			manifestPath = val;
			i = nextIdx;
		} else if (arg === "--backup-dir") {
			const [val, nextIdx] = requireNext("--backup-dir", i);
			backupDir = val;
			i = nextIdx;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			const [val, nextIdx] = requireNext("--confirm-prod", i);
			confirmProd = val;
			i = nextIdx;
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else if (arg === "--r2-bucket") {
			const [val, nextIdx] = requireNext("--r2-bucket", i);
			r2Bucket = val;
			i = nextIdx;
		} else {
			throw new Error(`Unknown argument "${arg}"`);
		}
	}

	if (!d1 && !localSqlite) {
		throw new Error("Specify either --d1 or --local <sqlite>.");
	}
	if (d1 && localSqlite) {
		throw new Error("Cannot combine --d1 and --local.");
	}
	if ((mode === "dry-run" || mode === "apply") && !manifestPath) {
		throw new Error(`--manifest <path> is required for --mode ${mode}.`);
	}
	if (mode === "apply" && stage === "prod") {
		if (!allowProd || confirmProd !== "prod") {
			throw new Error(
				"Applying to production requires BOTH --allow-prod and --confirm-prod prod.",
			);
		}
	}

	return {
		mode,
		stage,
		d1,
		localSqlite,
		manifestPath,
		backupDir,
		allowProd,
		confirmProd,
		publicLogs,
		r2Bucket,
		help: false,
	};
}

export async function runHomeworkBackfillCli(
	argv: readonly string[],
	env: Record<string, string | undefined> = process.env,
): Promise<number> {
	const args = parseHomeworkBackfillArgs(argv);
	if (args.help) {
		console.log(USAGE);
		return 0;
	}

	let runner: StudyPackPromoteSqlRunner;
	let closeClient: (() => void) | null = null;
	let checkR2Object: (objectKey: string) => Promise<{ exists: boolean }>;
	let uploadR2Object: (objectKey: string, bytes: Uint8Array) => Promise<void>;

	if (args.d1) {
		const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
		const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
		if (!accountId || !apiToken) {
			throw new Error(
				"--d1 requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.",
			);
		}
		const explicitDbId =
			args.stage === "staging"
				? env.STAGING_D1_DATABASE_ID
				: (env.PROD_D1_DATABASE_ID ?? env.D1_DATABASE_ID);
		const db = await resolveStudyPackD1Database({
			stage: args.stage,
			accountId,
			apiToken,
			explicitDatabaseId: explicitDbId,
		});
		runner = createD1StudyPackPromoteRunner({
			accountId,
			databaseId: db.id,
			apiToken,
		});
		const explicitBucket =
			args.r2Bucket ??
			(args.stage === "staging"
				? env.STAGING_R2_LIBRARY_AUDIO_BUCKET
				: env.PROD_R2_LIBRARY_AUDIO_BUCKET);
		const bucketName = await resolveR2BucketName({
			stage: args.stage,
			accountId,
			apiToken,
			explicitBucket,
		});
		checkR2Object = (objectKey) =>
			headR2Object({ accountId, bucketName, objectKey, apiToken });
		uploadR2Object = (objectKey, bytes) =>
			putR2ObjectBytes({
				accountId,
				bucketName,
				objectKey,
				apiToken,
				bytes,
				contentType: "image/webp",
			});
	} else {
		const localPath = args.localSqlite;
		if (!localPath) {
			throw new Error("Missing --local sqlite path.");
		}
		const dbUrl = localPath.startsWith("file:")
			? localPath
			: `file:${resolve(localPath)}`;
		const client = createClient({ url: dbUrl });
		closeClient = () => client.close();
		runner = createLibsqlStudyPackPromoteRunner(client);
		checkR2Object = async () => ({ exists: false });
		uploadR2Object = async () => undefined;
	}

	try {
		if (args.mode === "audit") {
			const rows = await auditHomeworkReadingImages(runner, {
				publicLogs: args.publicLogs,
			});
			console.log(
				JSON.stringify(
					{ stage: args.stage, missingCount: rows.length, rows },
					null,
					2,
				),
			);
			return 0;
		}

		if (!args.manifestPath) {
			throw new Error("Missing --manifest <path>.");
		}
		const absManifest = resolve(args.manifestPath);
		const manifest = loadHomeworkImageManifest(absManifest);
		const plan = await buildHomeworkReadingBackfillPlan({
			stage: args.stage,
			runner,
			manifest,
			manifestDir: dirname(absManifest),
			checkR2Object,
		});

		if (args.mode === "dry-run") {
			console.log(
				JSON.stringify(
					{
						stage: plan.stage,
						readyToUpdate: plan.items.map((item) => ({
							promptId: item.promptId,
							title: item.title,
							nextImageUrl: item.nextImageUrl,
							needsR2Upload: item.needsR2Upload,
						})),
						skipped: plan.skipped,
					},
					null,
					2,
				),
			);
			return 0;
		}

		const result = await applyHomeworkReadingBackfillPlan({
			plan,
			runner,
			backupDir: args.backupDir,
			uploadR2Object,
		});
		console.log(JSON.stringify({ stage: plan.stage, ...result }, null, 2));
		return 0;
	} finally {
		closeClient?.();
	}
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	runHomeworkBackfillCli(process.argv.slice(2))
		.then((code) => {
			process.exitCode = code;
		})
		.catch((err) => {
			console.error(err instanceof Error ? err.message : String(err));
			process.exitCode = 1;
		});
}
