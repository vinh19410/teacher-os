/**
 * Operator CLI để audit, dry-run và bootstrap/promote tài khoản quản trị
 * (Email/Mật khẩu hoặc sửa role/email_verified) trên SQLite local hoặc
 * Cloudflare D1 mà không mở lại lỗ hổng tự đăng ký `#908`.
 *
 * Mật khẩu bootstrap CHỈ được đọc từ biến môi trường `ADMIN_BOOTSTRAP_PASSWORD`
 * (cấm truyền qua cờ dòng lệnh hoặc input workflow).
 *
 *   # 1. Audit read-only trên Staging/Prod:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ADMIN_EMAILS=... \
 *     pnpm --filter @teacher-os/auth exec tsx scripts/provision-admin.ts \
 *       --d1 --stage staging --mode audit --public-logs
 *
 *   # 2. Dry-run cho 1 email trên Production:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ADMIN_EMAILS=... \
 *     pnpm --filter @teacher-os/auth exec tsx scripts/provision-admin.ts \
 *       --d1 --stage prod --mode dry-run --email admin@msmy.io.vn --public-logs
 *
 *   # 3. Apply lên Production (bắt buộc --allow-prod --confirm-prod prod):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ADMIN_EMAILS=... \
 *   ADMIN_BOOTSTRAP_PASSWORD=... \
 *     pnpm --filter @teacher-os/auth exec tsx scripts/provision-admin.ts \
 *       --d1 --stage prod --mode apply --email admin@msmy.io.vn \
 *       --allow-prod --confirm-prod prod --backup-dir /tmp/provision-admin-prod --public-logs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type AdminProvisionSqlRunner,
	applyProvisionAdminPlan,
	auditAdminAccounts,
	buildProvisionAdminPlan,
	createD1AdminProvisionRunner,
	createLibsqlAdminProvisionRunner,
	DEFAULT_ADMIN_DISPLAY_NAME,
	formatAdminAuditReport,
	formatProvisionAdminPlan,
	maskEmailForPublicLogs,
	normalizeAdminEmail,
	type ProvisionAdminPreimage,
	parseAllowlistEmails,
	resolveAuthD1Database,
	scrubSecrets,
	verifyProvisionedAdmin,
} from "../src/provision-admin";

export type ProvisionAdminMode = "audit" | "dry-run" | "apply";
export type ProvisionAdminStage = "staging" | "prod";

export interface ProvisionAdminCliArgs {
	mode: ProvisionAdminMode;
	stage: ProvisionAdminStage;
	d1: boolean;
	filePath: string | null;
	d1DatabaseId: string | null;
	email: string | null;
	name: string;
	explicitName: boolean;
	adminEmails: string | null;
	backupDir: string | null;
	allowProd: boolean;
	confirmProd: string | null;
	publicLogs: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/auth/scripts/provision-admin.ts (--d1 --stage <staging|prod> | --file <sqlite>) [options]

Modes:
  --mode <audit|dry-run|apply>  audit (default), dry-run, or apply
  --stage <staging|prod>        Target D1 stage (required with --d1)
  --d1                          Connect to Cloudflare D1
  --file <sqlite-path>          Connect to local SQLite/libsql file

Target & Allowlist:
  --email <email>               Target admin email (required for dry-run and apply)
  --name <display-name>         Display name for new/promoted admin (default: "${DEFAULT_ADMIN_DISPLAY_NAME}")
  --admin-emails <csv>          Comma-separated ADMIN_EMAILS allowlist (falls back to env.ADMIN_EMAILS)

Safety & Backup:
  --d1-database-id <uuid>       Optional explicit Cloudflare D1 UUID override
  --backup-dir <dir>            Optional directory to save redacted preimage JSON (mode 0600) on apply
  --allow-prod                  Required flag when --d1 --stage prod --mode apply
  --confirm-prod <word>         Must equal "prod" when --d1 --stage prod --mode apply
  --public-logs                 Mask emails and replace raw UUIDs in stdout (for public CI logs)
  --help, -h                    Show this help message

Security:
  ADMIN_BOOTSTRAP_PASSWORD must be passed via environment variable only; --password is forbidden.
`;

export function parseProvisionAdminArgs(
	argv: readonly string[],
): ProvisionAdminCliArgs {
	let mode: ProvisionAdminMode = "audit";
	let stage: ProvisionAdminStage | null = null;
	let d1 = false;
	let filePath: string | null = null;
	let d1DatabaseId: string | null = null;
	let email: string | null = null;
	let name = DEFAULT_ADMIN_DISPLAY_NAME;
	let explicitName = false;
	let adminEmails: string | null = null;
	let backupDir: string | null = null;
	let allowProd = false;
	let confirmProd: string | null = null;
	let publicLogs = false;

	const requireNext = (flag: string, idx: number): [string, number] => {
		const next = argv[idx + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, idx + 1];
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i] ?? "";
		if (arg === "--password" || arg.startsWith("--password=")) {
			throw new Error(
				"Flag --password is forbidden for security reasons; pass ADMIN_BOOTSTRAP_PASSWORD via environment variable only.",
			);
		}
		if (arg === "--mode") {
			const [next, nextIdx] = requireNext("--mode", i);
			if (next !== "audit" && next !== "dry-run" && next !== "apply") {
				throw new Error(
					`Invalid --mode "${next}": expected audit, dry-run, or apply.`,
				);
			}
			mode = next;
			i = nextIdx;
		} else if (arg === "--stage") {
			const [next, nextIdx] = requireNext("--stage", i);
			if (next !== "staging" && next !== "prod") {
				throw new Error(`Invalid --stage "${next}": expected staging or prod.`);
			}
			stage = next;
			i = nextIdx;
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--file") {
			[filePath, i] = requireNext("--file", i);
		} else if (arg === "--d1-database-id") {
			[d1DatabaseId, i] = requireNext("--d1-database-id", i);
		} else if (arg === "--email") {
			[email, i] = requireNext("--email", i);
		} else if (arg === "--name") {
			const [next, nextIdx] = requireNext("--name", i);
			name = next;
			explicitName = true;
			i = nextIdx;
		} else if (arg === "--admin-emails") {
			[adminEmails, i] = requireNext("--admin-emails", i);
		} else if (arg === "--backup-dir") {
			[backupDir, i] = requireNext("--backup-dir", i);
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			[confirmProd, i] = requireNext("--confirm-prod", i);
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else if (arg === "--help" || arg === "-h") {
			return {
				mode: "audit",
				stage: "staging",
				d1: false,
				filePath: null,
				d1DatabaseId: null,
				email: null,
				name: DEFAULT_ADMIN_DISPLAY_NAME,
				explicitName: false,
				adminEmails: null,
				backupDir: null,
				allowProd: false,
				confirmProd: null,
				publicLogs: false,
				help: true,
			};
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (!d1 && !filePath) {
		throw new Error(
			"Specify a transport: either --d1 --stage <staging|prod> or --file <sqlite>.",
		);
	}
	if (d1 && filePath) {
		throw new Error("Cannot combine --d1 with --file.");
	}
	if (d1 && !stage) {
		throw new Error("Flag --d1 requires --stage <staging|prod>.");
	}
	if (mode !== "audit" && !email?.trim()) {
		throw new Error(`Mode "${mode}" requires --email <email>.`);
	}
	if (d1 && stage === "prod" && mode === "apply") {
		if (!allowProd) {
			throw new Error(
				"Production apply over D1 requires --allow-prod (or use --mode dry-run to preview safely).",
			);
		}
		if (confirmProd !== "prod") {
			throw new Error(
				`Production apply over D1 requires --confirm-prod prod (received: "${confirmProd ?? ""}").`,
			);
		}
	}

	return {
		mode,
		stage: stage ?? "staging",
		d1,
		filePath,
		d1DatabaseId,
		email: email ? normalizeAdminEmail(email) : null,
		name,
		explicitName,
		adminEmails,
		backupDir,
		allowProd,
		confirmProd,
		publicLogs,
		help: false,
	};
}

function redactPreimageForBackup(
	preimage: ProvisionAdminPreimage,
	publicLogs: boolean,
): ProvisionAdminPreimage {
	if (!publicLogs) return preimage;
	return {
		capturedAt: preimage.capturedAt,
		targetEmail: maskEmailForPublicLogs(preimage.targetEmail),
		user: preimage.user
			? {
					id: "user#1",
					name: preimage.user.name,
					email: maskEmailForPublicLogs(preimage.user.email),
					role: preimage.user.role,
					emailVerified: preimage.user.emailVerified,
				}
			: null,
		accounts: preimage.accounts.map((acc, idx) => ({
			id: `account#${idx + 1}`,
			accountId: `accountId#${idx + 1}`,
			providerId: acc.providerId,
			hasPassword: acc.hasPassword,
		})),
		activeSessionCount: preimage.activeSessionCount,
	};
}

async function savePreimageBackup(options: {
	backupDir: string;
	preimage: ProvisionAdminPreimage;
	publicLogs: boolean;
}): Promise<string> {
	const dir = resolve(options.backupDir);
	await mkdir(dir, { recursive: true });
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const filePath = resolve(dir, `provision-admin-preimage-${stamp}.json`);
	const sanitized = redactPreimageForBackup(
		options.preimage,
		options.publicLogs,
	);
	await writeFile(filePath, `${JSON.stringify(sanitized, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	return filePath;
}

export async function runProvisionAdminCli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		writeStdout?: (chunk: string) => void;
		hashPasswordImpl?: (password: string) => Promise<string>;
		verifyPasswordImpl?: (data: {
			hash: string;
			password: string;
		}) => Promise<boolean>;
	},
): Promise<void> {
	const write = deps?.writeStdout ?? ((s: string) => process.stdout.write(s));
	const env = deps?.env ?? process.env;
	const bootstrapPassword = env.ADMIN_BOOTSTRAP_PASSWORD;
	const rawSecrets: Array<string | undefined> = [
		env.CLOUDFLARE_API_TOKEN,
		env.CLOUDFLARE_ACCOUNT_ID,
		bootstrapPassword,
	];

	try {
		const args = parseProvisionAdminArgs(argv);
		if (args.help) {
			write(USAGE_TEXT);
			return;
		}

		const allowlist = parseAllowlistEmails(
			args.adminEmails ?? env.ADMIN_EMAILS,
		);
		const closers: Array<() => void> = [];
		let runner: AdminProvisionSqlRunner;

		try {
			if (args.d1) {
				const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
				const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
				if (!accountId || !apiToken) {
					throw new Error(
						"Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN for --d1 mode.",
					);
				}
				const db = await resolveAuthD1Database({
					stage: args.stage,
					accountId,
					apiToken,
					explicitDatabaseId: args.d1DatabaseId ?? undefined,
					fetchImpl: deps?.fetchImpl,
				});
				rawSecrets.push(db.id);
				write(
					`[provision-admin] Target D1 (${args.stage}): ${db.name}${args.publicLogs ? "" : ` (${db.id})`}\n`,
				);
				runner = createD1AdminProvisionRunner({
					accountId,
					databaseId: db.id,
					apiToken,
					extraSecrets: [bootstrapPassword],
					fetchImpl: deps?.fetchImpl,
				});
			} else {
				const resolvedPath = resolve(args.filePath as string);
				const client = createClient({ url: `file:${resolvedPath}` });
				closers.push(() => client.close());
				runner = createLibsqlAdminProvisionRunner(client);
			}

			if (args.mode === "audit") {
				const report = await auditAdminAccounts(runner, {
					adminEmails: allowlist,
					targetEmail: args.email ?? undefined,
				});
				write(
					scrubSecrets(
						formatAdminAuditReport(report, { publicLogs: args.publicLogs }),
						rawSecrets,
					),
				);
				return;
			}

			const hasBootstrapPassword =
				typeof bootstrapPassword === "string" &&
				bootstrapPassword.trim().length > 0;
			const plan = await buildProvisionAdminPlan(runner, {
				email: args.email as string,
				name: args.name,
				explicitName: args.explicitName,
				adminEmails: allowlist,
				hasBootstrapPassword,
			});

			write(
				scrubSecrets(
					formatProvisionAdminPlan(plan, { publicLogs: args.publicLogs }),
					rawSecrets,
				),
			);

			if (args.mode === "dry-run") {
				write("[provision-admin] Dry-run complete: no database writes made.\n");
				return;
			}

			if (args.backupDir) {
				const backupPath = await savePreimageBackup({
					backupDir: args.backupDir,
					preimage: plan.preimage,
					publicLogs: args.publicLogs,
				});
				write(
					`[provision-admin] Saved redacted preimage backup: ${backupPath}\n`,
				);
			}

			const applied = await applyProvisionAdminPlan(runner, plan, {
				bootstrapPassword,
				hashPasswordImpl: deps?.hashPasswordImpl,
				verifyPasswordImpl: deps?.verifyPasswordImpl,
			});
			write(
				`[provision-admin] Applied statements: ${applied.statementsExecuted}\n`,
			);

			const verified = await verifyProvisionedAdmin(runner, plan);
			if (!verified.ok) {
				throw new Error(
					`Post-write verification failed: ${verified.mismatches.join("; ")}`,
				);
			}
			write(
				scrubSecrets(
					`[provision-admin] Verification OK: user=${args.publicLogs ? "user#1" : verified.userId} role=${verified.role} emailVerified=${verified.emailVerified} hasCredentialPassword=${verified.hasCredentialPassword} remainingSessions=${verified.sessionCount}\n`,
					rawSecrets,
				),
			);
		} finally {
			for (const close of closers) {
				close();
			}
		}
	} catch (err) {
		const message = scrubSecrets(
			err instanceof Error ? err.message : String(err),
			rawSecrets,
		);
		throw new Error(message);
	}
}

const entryPath = process.argv[1];
const isDirectRun =
	typeof entryPath === "string" &&
	entryPath.length > 0 &&
	resolve(entryPath) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	runProvisionAdminCli(process.argv.slice(2)).catch((err) => {
		const message = err instanceof Error ? err.message : String(err);
		process.stderr.write(`[provision-admin] ERROR: ${message}\n`);
		process.exitCode = 1;
	});
}
