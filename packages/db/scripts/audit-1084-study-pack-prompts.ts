/**
 * CLI audit read-only cho issue #1084 (TD-21): đếm các dòng `assignment_prompt`
 * đã materialize từ `library_exercise` (mặc định tiền tố
 * `library_exercise:sysex-first-step-gt2-`) trên local SQLite hoặc Cloudflare D1.
 *
 *   # Local SQLite:
 *   pnpm --filter @teacher-os/db exec tsx scripts/audit-1084-study-pack-prompts.ts --file <sqlite-path>
 *
 *   # Cloudflare D1 (read-only; tự bật --public-logs):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/audit-1084-study-pack-prompts.ts --d1 --d1-stage prod --public-logs
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { redactSensitive } from "../src/audit/orphan-materials";
import {
	auditMaterializedStudyPackPrompts,
	createD1MaterializedPromptAuditRunner,
	createLibsqlMaterializedPromptAuditRunner,
	DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX,
	formatMaterializedPromptAuditReport,
	type MaterializedPromptAuditRunner,
	SAFE_LIBRARY_REF_PREFIX_REGEX,
} from "../src/audit/study-pack-materialized-prompts";
import { resolveStudyPackD1Database } from "../src/seed/promote-study-packs";

export interface Audit1084CliArgs {
	filePath: string | null;
	d1: boolean;
	d1Stage: "staging" | "prod" | null;
	prefix: string;
	publicLogs: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/audit-1084-study-pack-prompts.ts (--file <sqlite-path> | --d1 --d1-stage <staging|prod>) [options]

Options:
  --file <path>             Local SQLite file path
  --d1                      Target Cloudflare D1 (read-only; forces --public-logs)
  --d1-stage <staging|prod> Required with --d1 (fail-closed)
  --prefix <ref-prefix>     library_ref prefix (default: ${DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX})
  --public-logs             Mask org_id values in stdout (org#1, org#2, ...)
  --help, -h                Show this help message
`;

export function parseAudit1084Args(argv: readonly string[]): Audit1084CliArgs {
	let filePath: string | null = null;
	let d1 = false;
	let d1StageRaw: string | null = null;
	let prefix = DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX;
	let publicLogs = false;
	let help = false;

	const requireNext = (flag: string, idx: number): [string, number] => {
		const next = argv[idx + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, idx + 1];
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--file") {
			[filePath, i] = requireNext("--file", i);
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--d1-stage") {
			[d1StageRaw, i] = requireNext("--d1-stage", i);
		} else if (arg === "--prefix") {
			[prefix, i] = requireNext("--prefix", i);
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else if (arg === "--help" || arg === "-h") {
			help = true;
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (help) {
		return {
			filePath: null,
			d1: false,
			d1Stage: null,
			prefix,
			publicLogs: false,
			help: true,
		};
	}

	if (!filePath && !d1) {
		throw new Error(
			"Specify a transport: either --file <sqlite-path> or --d1 --d1-stage <staging|prod>.",
		);
	}
	if (filePath && d1) {
		throw new Error("Specify only one transport: either --file or --d1.");
	}
	if (d1StageRaw && !d1) {
		throw new Error("Flag --d1-stage requires --d1.");
	}

	let d1Stage: "staging" | "prod" | null = null;
	if (d1) {
		if (d1StageRaw !== "staging" && d1StageRaw !== "prod") {
			throw new Error(
				`Unsupported --d1-stage "${d1StageRaw ?? ""}": restricted to "staging" or "prod" (fail-closed).`,
			);
		}
		d1Stage = d1StageRaw;
	}

	if (!SAFE_LIBRARY_REF_PREFIX_REGEX.test(prefix)) {
		throw new Error(
			`Invalid --prefix "${prefix}": expected ${SAFE_LIBRARY_REF_PREFIX_REGEX}`,
		);
	}

	return {
		filePath,
		d1,
		d1Stage,
		prefix,
		publicLogs: publicLogs || d1,
		help: false,
	};
}

export async function runAudit1084Cli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		writeStdout?: (chunk: string) => void;
	},
): Promise<void> {
	const write = deps?.writeStdout ?? ((s: string) => process.stdout.write(s));
	const args = parseAudit1084Args(argv);
	if (args.help) {
		write(USAGE_TEXT);
		return;
	}

	const env = deps?.env ?? process.env;
	const secrets: string[] = [];
	let runner: MaterializedPromptAuditRunner;
	let label = "";
	let closeClient: (() => void) | undefined;

	try {
		if (args.d1 && args.d1Stage) {
			const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
			const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
			if (!accountId || !apiToken) {
				throw new Error(
					"--d1 requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN env vars.",
				);
			}
			secrets.push(accountId, apiToken);
			const explicitDatabaseId =
				args.d1Stage === "staging"
					? env.STAGING_D1_DATABASE_ID
					: (env.PROD_D1_DATABASE_ID ?? env.D1_DATABASE_ID);
			if (explicitDatabaseId) {
				secrets.push(explicitDatabaseId);
			}
			const db = await resolveStudyPackD1Database({
				stage: args.d1Stage,
				accountId,
				apiToken,
				explicitDatabaseId,
				fetchImpl: deps?.fetchImpl,
			});
			secrets.push(db.id);
			runner = createD1MaterializedPromptAuditRunner({
				accountId,
				databaseId: db.id,
				apiToken,
				fetchImpl: deps?.fetchImpl,
			});
			label = `d1:${args.d1Stage} (db: ${db.name})`;
		} else {
			const client = createClient({
				url: pathToFileURL(resolve(args.filePath ?? "")).toString(),
			});
			closeClient = () => client.close();
			runner = createLibsqlMaterializedPromptAuditRunner(client);
			label = `file:${args.filePath}`;
		}

		write(`[audit-1084] target=${label} (read-only)\n`);
		const report = await auditMaterializedStudyPackPrompts(runner, {
			prefix: args.prefix,
		});
		write(
			`${formatMaterializedPromptAuditReport(report, { publicLogs: args.publicLogs })}\n`,
		);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		throw new Error(redactSensitive(message, secrets));
	} finally {
		closeClient?.();
	}
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	runAudit1084Cli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[audit-1084] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
