/**
 * Manual CLI để quét và bổ sung ngân hàng lựa chọn (`option_bank`) bị thiếu ở
 * các đề dạng matching trên SQLite cục bộ hoặc Cloudflare D1.
 *
 *   # 1. Quét read-only (thêm --show-titles để in tiêu đề đề bài):
 *   pnpm --filter @teacher-os/db exec tsx scripts/repair-missing-option-banks.ts \
 *     --d1 --d1-stage prod --mode audit
 *
 *   # 2. Xem trước, 3. ghi, 4. hoàn tác, đều dùng cùng một JSON:
 *   #    [{"title":"...","ref":"<ref từ audit>","optionBank":["...","..."]}]
 *   OPTION_BANKS_JSON='...' pnpm --filter @teacher-os/db exec tsx \
 *     scripts/repair-missing-option-banks.ts --d1 --d1-stage prod \
 *     --mode dry-run|apply|rollback [--allow-prod --confirm-prod prod]
 *
 * Chỉ rollback các mục mà log của lượt apply đầu tiên ghi `action=write`. Mục
 * `unchanged` ở lượt đó là bank giáo viên tự nhập, phải bỏ khỏi JSON.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import {
	applyOptionBankPlan,
	auditMissingOptionBanks,
	buildOptionBankPlan,
	formatMissingBankAudit,
	formatOptionBankPlan,
	type OptionBankSqlRunner,
	parseOptionBankEntries,
} from "../src/audit/missing-option-banks";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	resolveVocabD1Database,
} from "../src/seed/promote-vocab";

const MODES = ["audit", "dry-run", "apply", "rollback"] as const;
type Mode = (typeof MODES)[number];
type Stage = "staging" | "prod";

export interface RepairOptionBanksArgs {
	mode: Mode;
	filePath: string | null;
	stage: Stage | null;
	showTitles: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/repair-missing-option-banks.ts (--file <sqlite-path> | --d1 --d1-stage <staging|prod>) [options]

Options:
  --mode <mode>          audit (default, read-only), dry-run, apply or rollback
  --show-titles          Print prompt titles in the audit (logs are public on CI)
  --allow-prod           Required for apply/rollback on prod
  --confirm-prod prod    Required for apply/rollback on prod
  --help, -h             Show this help message

Every mode except audit reads the option banks from OPTION_BANKS_JSON.
`;

export function parseRepairOptionBanksArgs(
	argv: readonly string[],
): RepairOptionBanksArgs {
	let mode: Mode = "audit";
	let filePath: string | null = null;
	let d1 = false;
	let stage: Stage | null = null;
	let showTitles = false;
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
		} else if (arg === "--show-titles") {
			showTitles = true;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			confirmProd = value();
		} else if (arg === "--help" || arg === "-h") {
			return { mode, filePath, stage, showTitles, help: true };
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
		stage === "prod" &&
		(mode === "apply" || mode === "rollback") &&
		!(allowProd && confirmProd === "prod")
	) {
		throw new Error(
			`--mode ${mode} on prod requires --allow-prod --confirm-prod prod.`,
		);
	}
	return { mode, filePath, stage, showTitles, help: false };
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
