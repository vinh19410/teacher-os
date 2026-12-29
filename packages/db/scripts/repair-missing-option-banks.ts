/**
 * Manual CLI để quét và bổ sung ngân hàng lựa chọn (`option_bank`) bị thiếu ở
 * các đề dạng matching trên SQLite cục bộ hoặc Cloudflare D1, và đồng bộ an
 * toàn các bản sao thư viện (`library_exercise:*`, kể cả `@superseded:*`) từ
 * nguồn `study_pack_exercise` đã sạch.
 *
 *   # 1. Quét read-only (thêm --show-titles để in tiêu đề đề bài):
 *   pnpm --filter @teacher-os/db exec tsx scripts/repair-missing-option-banks.ts \
 *     --d1 --d1-stage prod --mode audit
 *
 *   # 2. Đề do giáo viên tạo — xem trước, ghi, hoàn tác bằng cùng một JSON:
 *   #    [{"title":"...","ref":"<ref từ audit>","optionBank":["...","..."]}]
 *   OPTION_BANKS_JSON='...' pnpm --filter @teacher-os/db exec tsx \
 *     scripts/repair-missing-option-banks.ts --d1 --d1-stage prod \
 *     --mode dry-run|apply|rollback [--allow-prod --confirm-prod prod]
 *
 *   # 3. Bản sao thư viện — xem trước hoặc đồng bộ theo ref tường minh:
 *   SYNC_LIBRARY_REFS='<ref1>,<ref2>' pnpm --filter @teacher-os/db exec tsx \
 *     scripts/repair-missing-option-banks.ts --d1 --d1-stage prod \
 *     --mode sync-library-dry-run|sync-library-apply \
 *     [--backup-file /path/outside/repo.json] [--allow-prod --confirm-prod prod]
 *
 *   # 4. Hoàn tác cục bộ cho sync-library-apply (chỉ CLI local):
 *   pnpm --filter @teacher-os/db exec tsx scripts/repair-missing-option-banks.ts \
 *     --file ./local.db --mode sync-library-rollback --backup-file /path/to/backup.json
 *
 * Chỉ rollback các mục `apply` mà log đầu tiên ghi `action=write`. Với CI
 * public, `sync-library-apply` dùng Cloudflare D1 Time Travel để hoàn tác.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import {
	applyLibrarySyncPlan,
	applyLibrarySyncRollbackPlan,
	applyOptionBankPlan,
	auditMissingOptionBanks,
	buildLibrarySyncPlan,
	buildLibrarySyncRollbackPlan,
	buildOptionBankPlan,
	formatLibrarySyncPlan,
	formatLibrarySyncRollbackPlan,
	formatMissingBankAudit,
	formatOptionBankPlan,
	type OptionBankSqlRunner,
	parseLibrarySyncBackup,
	parseOptionBankEntries,
	parseSyncLibraryRefs,
	serializeLibrarySyncBackup,
} from "../src/audit/missing-option-banks";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	resolveVocabD1Database,
} from "../src/seed/promote-vocab";

const MODES = [
	"audit",
	"dry-run",
	"apply",
	"rollback",
	"sync-library-dry-run",
	"sync-library-apply",
	"sync-library-rollback",
] as const;
type Mode = (typeof MODES)[number];
type Stage = "staging" | "prod";

const WRITE_MODES: ReadonlySet<Mode> = new Set([
	"apply",
	"rollback",
	"sync-library-apply",
	"sync-library-rollback",
]);

export interface RepairOptionBanksArgs {
	mode: Mode;
	filePath: string | null;
	stage: Stage | null;
	showTitles: boolean;
	backupFile: string | null;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/repair-missing-option-banks.ts (--file <sqlite-path> | --d1 --d1-stage <staging|prod>) [options]

Options:
  --mode <mode>          audit (default, read-only), dry-run, apply, rollback,
                         sync-library-dry-run, sync-library-apply, or sync-library-rollback
  --backup-file <path>   Local preimage JSON path (optional for sync-library-apply,
                         required for sync-library-rollback; never use in public CI)
  --show-titles          Print prompt titles in the audit (logs are public on CI)
  --allow-prod           Required for write modes on prod
  --confirm-prod prod    Required for write modes on prod
  --help, -h             Show this help message

dry-run/apply/rollback read OPTION_BANKS_JSON.
sync-library-dry-run/sync-library-apply read SYNC_LIBRARY_REFS.
`;

export function parseRepairOptionBanksArgs(
	argv: readonly string[],
): RepairOptionBanksArgs {
	let mode: Mode = "audit";
	let filePath: string | null = null;
	let d1 = false;
	let stage: Stage | null = null;
	let showTitles = false;
	let backupFile: string | null = null;
	let allowProd = false;
	let confirmProd = "";
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const value = () => {
			const next = argv[++i];
			if (!next || next.startsWith("--")) {
				throw new Error(`Missing value for ${arg}`);
			}
			return next;
		};
		if (arg === "--mode") {
			const next = value();
			const known = MODES.find((item) => item === next);
			if (!known) throw new Error(`Invalid --mode "${next}"`);
			mode = known;
		} else if (arg === "--file") {
			filePath = value();
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--d1-stage") {
			const next = value();
			if (next !== "staging" && next !== "prod") {
				throw new Error(`Invalid --d1-stage "${next}"`);
			}
			stage = next;
		} else if (arg === "--backup-file") {
			backupFile = value();
		} else if (arg === "--show-titles") {
			showTitles = true;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			confirmProd = value();
		} else if (arg === "--help" || arg === "-h") {
			return { mode, filePath, stage, showTitles, backupFile, help: true };
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	if (d1 === (filePath !== null)) {
		throw new Error("Specify exactly one of --file or --d1.");
	}
	if (d1 !== (stage !== null)) {
		throw new Error("--d1 and --d1-stage <staging|prod> go together.");
	}
	if (
		backupFile !== null &&
		mode !== "sync-library-apply" &&
		mode !== "sync-library-rollback"
	) {
		throw new Error(
			"--backup-file is only supported with sync-library-apply or sync-library-rollback.",
		);
	}
	if (mode === "sync-library-rollback" && backupFile === null) {
		throw new Error("--mode sync-library-rollback requires --backup-file.");
	}
	if (
		stage === "prod" &&
		WRITE_MODES.has(mode) &&
		!(allowProd && confirmProd === "prod")
	) {
		throw new Error(
			`--mode ${mode} on prod requires --allow-prod --confirm-prod prod.`,
		);
	}
	return { mode, filePath, stage, showTitles, backupFile, help: false };
}

export async function runRepairOptionBanksCli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		runner?: OptionBankSqlRunner;
		writeStdout?: (chunk: string) => void;
	},
): Promise<void> {
	const log = (line: string) =>
		(deps?.writeStdout ?? ((s: string) => process.stdout.write(s)))(
			`${line}\n`,
		);
	const args = parseRepairOptionBanksArgs(argv);
	if (args.help) {
		log(USAGE_TEXT);
		return;
	}
	const env = deps?.env ?? process.env;
	const secrets: string[] = [];
	let close: (() => void) | undefined;
	try {
		let runner = deps?.runner;
		if (!runner && args.stage) {
			const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
			const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
			if (!accountId || !apiToken) {
				throw new Error(
					"--d1 requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.",
				);
			}
			secrets.push(accountId, apiToken);
			const database = await resolveVocabD1Database({
				stage: args.stage,
				accountId,
				apiToken,
				explicitDatabaseId:
					args.stage === "staging"
						? env.STAGING_D1_DATABASE_ID
						: env.PROD_D1_DATABASE_ID,
				fetchImpl: deps?.fetchImpl,
			});
			secrets.push(database.id);
			runner = createD1VocabPromoteRunner({
				accountId,
				databaseId: database.id,
				apiToken,
				fetchImpl: deps?.fetchImpl,
			});
		}
		if (!runner) {
			const client = createClient({
				url: pathToFileURL(resolve(args.filePath ?? "")).toString(),
			});
			close = () => client.close();
			runner = createLibsqlVocabPromoteRunner(client);
		}

		log(`[option-banks] stage=${args.stage ?? "local"} mode=${args.mode}`);
		if (args.mode === "audit") {
			const audit = await auditMissingOptionBanks(runner);
			log(formatMissingBankAudit(audit, { showTitles: args.showTitles }));
			return;
		}
		if (
			args.mode === "sync-library-dry-run" ||
			args.mode === "sync-library-apply"
		) {
			const refs = parseSyncLibraryRefs(env.SYNC_LIBRARY_REFS ?? "");
			const items = await buildLibrarySyncPlan(runner, refs);
			log(formatLibrarySyncPlan(items));
			if (args.mode === "sync-library-dry-run") {
				log("[option-banks] dry-run only, nothing was written.");
				return;
			}
			if (args.stage) {
				log(
					"[option-banks] D1 Time Travel reminder: capture a bookmark before running sync-library-apply so you can restore the database if anything looks unexpected.",
				);
			}
			const hasWrites = items.some((item) => item.action === "write");
			if (args.backupFile && hasWrites) {
				const targetPath = resolve(args.backupFile);
				await mkdir(dirname(targetPath), { recursive: true });
				await writeFile(targetPath, serializeLibrarySyncBackup(items), {
					encoding: "utf8",
					flag: "wx",
					mode: 0o600,
				});
				log("[option-banks] wrote local preimage backup.");
			}
			const written = await applyLibrarySyncPlan(runner, items);
			log(
				`[option-banks] wrote ${written} prompt(s), verified ${items.length}.`,
			);
			return;
		}
		if (args.mode === "sync-library-rollback") {
			const backupRaw = await readFile(resolve(args.backupFile ?? ""), "utf8");
			const backup = parseLibrarySyncBackup(backupRaw);
			const items = await buildLibrarySyncRollbackPlan(runner, backup);
			log(formatLibrarySyncRollbackPlan(items));
			if (args.stage) {
				log(
					"[option-banks] D1 Time Travel reminder: capture a bookmark before running sync-library-rollback on D1.",
				);
			}
			const written = await applyLibrarySyncRollbackPlan(runner, items);
			log(
				`[option-banks] wrote ${written} prompt(s), verified ${items.length}.`,
			);
			return;
		}
		const entries = parseOptionBankEntries(env.OPTION_BANKS_JSON ?? "");
		const items = await buildOptionBankPlan(
			runner,
			entries,
			args.mode === "rollback" ? "rollback" : "fill",
		);
		log(formatOptionBankPlan(entries, items));
		if (args.mode === "dry-run") {
			log("[option-banks] dry-run only, nothing was written.");
			return;
		}
		const written = await applyOptionBankPlan(runner, items);
		log(`[option-banks] wrote ${written} prompt(s), verified ${items.length}.`);
	} catch (err) {
		throw new Error(
			redactSensitive(
				err instanceof Error ? err.message : String(err),
				secrets,
			),
		);
	} finally {
		close?.();
	}
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	runRepairOptionBanksCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[option-banks] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
