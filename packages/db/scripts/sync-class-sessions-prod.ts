/**
 * Manual CLI để audit (`dry-run`) & đồng bộ (`apply`) buổi học cho một lớp `auto`
 * đang học dở khi bản copy giáo trình (`syllabus.class_id = <classId>`) đã đổi
 * trên SQLite cục bộ hoặc Cloudflare D1 (staging / production).
 *
 *   # 1. Dry-run read-only trên production:
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/sync-class-sessions-prod.ts \
 *       --d1 --d1-stage prod --mode dry-run \
 *       --class-id "<class-id>" --public-logs
 *
 *   # 2. Apply trên production (preimage backup + rollback SQL + live preflight + verify):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/sync-class-sessions-prod.ts \
 *       --d1 --d1-stage prod --mode apply \
 *       --allow-prod --confirm-prod prod \
 *       --class-id "<class-id>" --public-logs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	applySyncClassSessionsPlan,
	assertExpectedRollbackDigest,
	auditClassSessions,
	buildSyncClassSessionsPlan,
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	formatClassSessionsAuditReport,
	formatSyncClassSessionsPlanPreview,
	formatSyncClassSessionsRollbackSql,
	redactSensitive,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
	type SyncClassSessionsPlan,
	type SyncClassSessionsSqlRunner,
	verifySyncedClassSessions,
} from "../src/audit/sync-class-sessions";

export type SyncClassSessionsMode = "dry-run" | "apply";
export type SyncClassSessionsD1Stage = "prod" | "staging";

export interface SyncClassSessionsCliArgs {
	mode: SyncClassSessionsMode;
	d1: boolean;
	d1Stage: SyncClassSessionsD1Stage;
	filePath: string | null;
	className: string | null;
	classId: string | null;
	targetOrgId: string | null;
	teacherEmails: string | null;
	markPastCompleted: boolean;
	syncSyllabusStatus: boolean;
	detachTrimmedMaterials: boolean;
	expectRollbackDigest: string | null;
	asOfMs: number | null;
	todayISO: string | null;
	allowProd: boolean;
	confirmProd: string | null;
	dumpPath: string | null;
	publicLogs: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/sync-class-sessions-prod.ts (--d1 [--d1-stage prod|staging] | --file <sqlite-path>) (--class <name> | --class-id <id>) [options]

Modes:
  --mode dry-run               Read-only audit & plan preview (default)
  --mode apply                 Save preimage/rollback SQL, apply sync, and verify invariants

Scope:
  --class <name>               Target class name (normalized Vietnamese match)
  --class-id <id>              Target class exact ID (overrides --class)
  --target-org-id <id>         Target organization.id (optional; auto-resolved via TEACHER_EMAILS -> LEAD_ORG_ID)
  --teacher-emails <csv>       Comma-separated teacher emails for org resolution (or env TEACHER_EMAILS)

Sync Options:
  --mark-past-completed        Mark past upcoming teaching rows as completed (default: true)
  --no-mark-past-completed     Skip marking past upcoming teaching rows as completed
  --sync-syllabus-status       Sync syllabus_lesson.status 1..doneCount='done', rest='upcoming' (default: true)
  --no-sync-syllabus-status    Skip updating syllabus_lesson.status
  --detach-trimmed-materials   Unlink materials from trimmed sessions instead of refusing (default: false;
                               files stay in the material bank)
  --expect-rollback-digest <hex>  Refuse to write unless the plan prints this "Rollback digest"
                               (required for --detach-trimmed-materials when applying to D1 prod)
  --as-of-ms <epoch-ms>        Cutoff epoch ms (compares vietnamSessionEndMs <= asOfMs)
  --today <yyyy-mm-dd>         Cutoff VN calendar date (compares lesson.date < today)

Transport & Safety:
  --d1                         Target Cloudflare D1 REST API
  --d1-stage <prod|staging>    Target D1 stage (default: prod)
  --file <sqlite-path>         Target local SQLite/libsql database file
  --allow-prod                 Required flag when --mode apply targets D1 prod
  --confirm-prod <word>        Required confirmation when --mode apply targets D1 prod (must be "prod")
  --dump <path>                Path prefix for preimage JSON & rollback SQL backup
  --public-logs                Redact class name, raw IDs, URLs, and emails from stdout (for public CI logs)
  --help, -h                   Show this help message
`;

export function parseSyncClassSessionsArgs(
	argv: readonly string[],
): SyncClassSessionsCliArgs {
	let mode: SyncClassSessionsMode = "dry-run";
	let d1 = false;
	let d1Stage: SyncClassSessionsD1Stage = "prod";
	let hasExplicitStage = false;
	let filePath: string | null = null;
	let className: string | null = null;
	let classId: string | null = null;
	let targetOrgId: string | null = null;
	let teacherEmails: string | null = null;
	let markPastCompleted = true;
	let syncSyllabusStatus = true;
	let detachTrimmedMaterials = false;
	let expectRollbackDigest: string | null = null;
	let asOfMs: number | null = null;
	let todayISO: string | null = null;
	let allowProd = false;
	let confirmProd: string | null = null;
	let dumpPath: string | null = null;
	let publicLogs = false;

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
			const [next, nextIdx] = requireNext("--mode", i);
			if (next !== "dry-run" && next !== "apply") {
				throw new Error(`Invalid --mode "${next}": expected dry-run or apply`);
			}
			mode = next;
			i = nextIdx;
		} else if (arg === "--d1") {
			d1 = true;
		} else if (arg === "--d1-stage") {
			const [next, nextIdx] = requireNext("--d1-stage", i);
			if (next !== "prod" && next !== "staging") {
				throw new Error(
					`Invalid --d1-stage "${next}": expected prod or staging`,
				);
			}
			d1Stage = next;
			hasExplicitStage = true;
			i = nextIdx;
		} else if (arg === "--file") {
			[filePath, i] = requireNext("--file", i);
		} else if (arg === "--class") {
			[className, i] = requireNext("--class", i);
		} else if (arg === "--class-id") {
			[classId, i] = requireNext("--class-id", i);
		} else if (arg === "--target-org-id") {
			[targetOrgId, i] = requireNext("--target-org-id", i);
		} else if (arg === "--teacher-emails") {
			[teacherEmails, i] = requireNext("--teacher-emails", i);
		} else if (arg === "--mark-past-completed") {
			markPastCompleted = true;
		} else if (arg === "--no-mark-past-completed") {
			markPastCompleted = false;
		} else if (arg === "--sync-syllabus-status") {
			syncSyllabusStatus = true;
		} else if (arg === "--no-sync-syllabus-status") {
			syncSyllabusStatus = false;
		} else if (arg === "--detach-trimmed-materials") {
			detachTrimmedMaterials = true;
		} else if (arg === "--expect-rollback-digest") {
			const [next, nextIdx] = requireNext("--expect-rollback-digest", i);
			if (!/^[0-9a-f]{16}$/.test(next)) {
				throw new Error(
					"Invalid --expect-rollback-digest: expected the 16 hex characters printed by the dry-run.",
				);
			}
			expectRollbackDigest = next;
			i = nextIdx;
		} else if (arg === "--as-of-ms") {
			const [next, nextIdx] = requireNext("--as-of-ms", i);
			const parsed = Number(next);
			if (!Number.isInteger(parsed) || parsed <= 0) {
				throw new Error(
					`Invalid --as-of-ms "${next}": expected a positive integer epoch ms.`,
				);
			}
			asOfMs = parsed;
			i = nextIdx;
		} else if (arg === "--today") {
			const [next, nextIdx] = requireNext("--today", i);
			const valid = parseStartDateStrict(next);
			if (!valid) {
				throw new Error(
					`Invalid --today "${next}": expected strict yyyy-mm-dd.`,
				);
			}
			todayISO = valid;
			i = nextIdx;
		} else if (arg === "--allow-prod") {
			allowProd = true;
		} else if (arg === "--confirm-prod") {
			[confirmProd, i] = requireNext("--confirm-prod", i);
		} else if (arg === "--dump") {
			[dumpPath, i] = requireNext("--dump", i);
		} else if (arg === "--public-logs") {
			publicLogs = true;
		} else if (arg === "--help" || arg === "-h") {
			return {
				mode: "dry-run",
				d1: false,
				d1Stage: "prod",
				filePath: null,
				className: null,
				classId: null,
				targetOrgId: null,
				teacherEmails: null,
				markPastCompleted: true,
				syncSyllabusStatus: true,
				detachTrimmedMaterials: false,
				expectRollbackDigest: null,
				asOfMs: null,
				todayISO: null,
				allowProd: false,
				confirmProd: null,
				dumpPath: null,
				publicLogs: false,
				help: true,
			};
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	if (!d1 && !filePath) {
		throw new Error(
			"Specify a transport: either --d1 [--d1-stage prod|staging] or --file <sqlite-path>.",
		);
	}
	if (d1 && filePath) {
		throw new Error("Cannot combine --d1 with --file.");
	}
	if (hasExplicitStage && !d1) {
		throw new Error("Flag --d1-stage requires --d1.");
	}
	if (!className && !classId) {
		throw new Error(
			"Specify target class: either --class <name> or --class-id <id>.",
		);
	}
	if (asOfMs !== null && todayISO !== null) {
		throw new Error("Cannot combine --as-of-ms with --today.");
	}
	if (mode === "apply" && d1 && d1Stage === "prod") {
		if (!allowProd) {
			throw new Error(
				"Production apply over D1 requires --allow-prod (or use --mode dry-run to inspect safely).",
			);
		}
		if (confirmProd !== "prod") {
			throw new Error(
				`Production apply over D1 requires --confirm-prod prod (received: "${confirmProd ?? ""}").`,
			);
		}
		if (detachTrimmedMaterials && !expectRollbackDigest) {
			throw new Error(
				"Production apply with --detach-trimmed-materials requires --expect-rollback-digest from a reviewed dry-run.",
			);
		}
	}

	return {
		mode,
		d1,
		d1Stage,
		filePath,
		className: classId ? null : className,
		classId,
		targetOrgId,
		teacherEmails,
		markPastCompleted,
		syncSyllabusStatus,
		detachTrimmedMaterials,
		expectRollbackDigest,
		asOfMs,
		todayISO,
		allowProd,
		confirmProd,
		dumpPath,
		publicLogs,
		help: false,
	};
}

function redactAllSorted(chunk: string, secrets: Set<string>): string {
	const sorted = [...secrets]
		.map((s) => s.trim())
		.filter((s) => s.length >= 4)
		.sort((a, b) => b.length - a.length);
	return redactSensitive(chunk, sorted);
}

function pushSecret(secrets: Set<string>, value: string | null | undefined) {
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length >= 4) secrets.add(trimmed);
	}
}

async function saveSyncBackupArtifacts(
	plan: SyncClassSessionsPlan,
	stageLabel: string,
	dumpPathPrefix: string | null,
): Promise<{ preimageFile: string; rollbackSqlFile: string }> {
	const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
	const basePath = dumpPathPrefix
		? resolve(dumpPathPrefix)
		: resolve(
				process.cwd(),
				`plans/reports/sync-class-sessions-${stageLabel}-${timestamp}`,
			);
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
	await writeFile(
		rollbackSqlFile,
		formatSyncClassSessionsRollbackSql(plan),
		"utf8",
	);
	return { preimageFile, rollbackSqlFile };
}

export async function runSyncClassSessionsCli(
	argv: readonly string[],
	deps?: {
		env?: Record<string, string | undefined>;
		fetchImpl?: typeof fetch;
		writeStdout?: (chunk: string) => void;
	},
): Promise<void> {
	const rawWrite =
		deps?.writeStdout ?? ((s: string) => process.stdout.write(s));
	const args = parseSyncClassSessionsArgs(argv);
	if (args.help) {
		rawWrite(USAGE_TEXT);
		return;
	}

	const env = deps?.env ?? process.env;
	const secrets = new Set<string>();
	const closers: Array<() => void> = [];
	const write = (chunk: string) => {
		rawWrite(args.publicLogs ? redactAllSorted(chunk, secrets) : chunk);
	};

	try {
		let runner: SyncClassSessionsSqlRunner;
		let stageLabel: string;

		if (args.d1) {
			const cfAccountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
			const cfApiToken = env.CLOUDFLARE_API_TOKEN?.trim();
			if (!cfAccountId || !cfApiToken) {
				throw new Error(
					"Missing required environment variables for --d1: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN",
				);
			}
			pushSecret(secrets, cfAccountId);
			pushSecret(secrets, cfApiToken);

			const explicitDbId =
				args.d1Stage === "staging"
					? env.STAGING_D1_DATABASE_ID
					: (env.PROD_D1_DATABASE_ID ?? env.D1_DATABASE_ID);
			pushSecret(secrets, explicitDbId);
			const dbInfo = await resolveVocabD1Database({
				stage: args.d1Stage,
				accountId: cfAccountId,
				apiToken: cfApiToken,
				explicitDatabaseId: explicitDbId,
				fetchImpl: deps?.fetchImpl,
			});
			pushSecret(secrets, dbInfo.id);

			runner = createD1VocabPromoteRunner({
				accountId: cfAccountId,
				databaseId: dbInfo.id,
				apiToken: cfApiToken,
				fetchImpl: deps?.fetchImpl,
			});
			stageLabel = args.d1Stage;
			write(
				`[sync-class-sessions] target D1=${dbInfo.name} (stage=${args.d1Stage}, mode=${args.mode})\n`,
			);
		} else {
			const client = createClient({
				url: pathToFileURL(resolve(args.filePath ?? "")).toString(),
			});
			closers.push(() => client.close());
			runner = createLibsqlVocabPromoteRunner(client);
			stageLabel = "local";
			write(`[sync-class-sessions] local SQLite mode=${args.mode}\n`);
		}

		const explicitTargetOrgId =
			args.targetOrgId?.trim() || env.TARGET_ORG_ID?.trim() || "";
		const teacherEmailsRaw =
			args.teacherEmails?.trim() || env.TEACHER_EMAILS?.trim() || "";
		const leadOrgId = env.LEAD_ORG_ID?.trim() || "";

		if (args.publicLogs) {
			pushSecret(secrets, args.className);
			pushSecret(secrets, args.classId);
			pushSecret(secrets, explicitTargetOrgId);
			pushSecret(secrets, leadOrgId);
			pushSecret(secrets, teacherEmailsRaw);
			for (const email of teacherEmailsRaw.split(",")) {
				pushSecret(secrets, email);
			}
		}

		const resolvedTarget = await resolveTargetTeacherOrgId(runner, {
			explicitTargetOrgId: explicitTargetOrgId || undefined,
			teacherEmails: teacherEmailsRaw || undefined,
			leadOrgId: leadOrgId || undefined,
		});
		const targetOrgId = resolvedTarget.orgId;
		if (args.publicLogs) {
			pushSecret(secrets, targetOrgId);
		}

		write(
			`[sync-class-sessions] Target org resolved via=${resolvedTarget.resolvedVia}, sameAsLeadOrg=${resolvedTarget.sameAsLeadOrg}\n`,
		);

		const audit = await auditClassSessions(runner, {
			targetOrgId,
			className: args.className ?? undefined,
			classId: args.classId ?? undefined,
			...(args.todayISO !== null
				? { todayISO: args.todayISO }
				: args.asOfMs !== null
					? { asOfMs: args.asOfMs }
					: {}),
		});

		if (args.publicLogs) {
			pushSecret(secrets, audit.classInfo.id);
			pushSecret(secrets, audit.classInfo.name);
			pushSecret(secrets, audit.classInfo.syllabusId);
			if (audit.syllabus) {
				pushSecret(secrets, audit.syllabus.id);
				pushSecret(secrets, audit.syllabus.name);
				pushSecret(secrets, audit.syllabus.sourceTemplateId);
			}
			for (const mod of audit.modules) pushSecret(secrets, mod.id);
			for (const fl of audit.flatLessons) pushSecret(secrets, fl.lesson.id);
			for (const enr of audit.enrollments) {
				pushSecret(secrets, enr.id);
				pushSecret(secrets, enr.studentId);
			}
			for (const pkg of audit.sessionPackages) {
				pushSecret(secrets, pkg.id);
			}
			for (const les of audit.lessons) {
				pushSecret(secrets, les.id);
				pushSecret(secrets, les.zoom);
			}
			for (const m of audit.meetings) {
				pushSecret(secrets, m.id);
				pushSecret(secrets, m.joinUrl);
				pushSecret(secrets, m.zoomMeetingId);
				pushSecret(secrets, m.zoomAccountId);
				pushSecret(secrets, m.recordingPassword);
				pushSecret(secrets, m.recordingUrl);
				pushSecret(secrets, m.recordingStorageKey);
				pushSecret(secrets, m.recordingZoomMeetingUuid);
			}
			for (const h of audit.applicableHolidays) {
				pushSecret(secrets, h.id);
				pushSecret(secrets, h.name);
			}
			for (const sh of audit.holidaySessionShifts) pushSecret(secrets, sh.id);
			for (const c of audit.holidaySessionCancels) pushSecret(secrets, c.id);
			for (const a of audit.attendanceAbsenceShifts) pushSecret(secrets, a.id);
			for (const a of audit.classAssignments) pushSecret(secrets, a.id);
			for (const m of audit.lessonMaterials) {
				pushSecret(secrets, m.materialId);
				pushSecret(secrets, m.sourceTitle);
			}
		}

		write(
			`${formatClassSessionsAuditReport(audit, { publicLogs: args.publicLogs })}\n`,
		);

		const plan = buildSyncClassSessionsPlan(audit, {
			markPastCompleted: args.markPastCompleted,
			syncSyllabusStatus: args.syncSyllabusStatus,
			detachTrimmedMaterials: args.detachTrimmedMaterials,
		});

		if (args.publicLogs) {
			for (const l of plan.lessonsToInsert) pushSecret(secrets, l.id);
			for (const sh of plan.holidayShiftsToInsert) pushSecret(secrets, sh.id);
			for (const c of plan.holidayCancelsToInsert) pushSecret(secrets, c.id);
		}

		write(
			`\n${formatSyncClassSessionsPlanPreview(plan, { publicLogs: args.publicLogs })}\n`,
		);

		if (args.mode === "dry-run") {
			write(
				"[sync-class-sessions] DRY-RUN plan preview complete (read-only, no writes performed).\n",
			);
			return;
		}

		if (args.expectRollbackDigest) {
			assertExpectedRollbackDigest(plan, args.expectRollbackDigest);
		}

		const { preimageFile, rollbackSqlFile } = await saveSyncBackupArtifacts(
			plan,
			stageLabel,
			args.dumpPath,
		);
		write(
			`[sync-class-sessions] Preimage backup saved: ${preimageFile} (lessons=${plan.preimage.lessons.length}, meetings=${plan.preimage.meetings.length}, shifts=${plan.preimage.holidaySessionShifts.length}, cancels=${plan.preimage.holidaySessionCancels.length})\n`,
		);
		write(`[sync-class-sessions] Rollback SQL saved: ${rollbackSqlFile}\n`);

		const execRes = await applySyncClassSessionsPlan(runner, plan);
		write(
			`[sync-class-sessions] Executed ${execRes.statementsExecuted} statement(s) on ${stageLabel}.\n`,
		);

		const verifyRes = await verifySyncedClassSessions(runner, plan);
		write(
			`[sync-class-sessions] Verify: ok=${verifyRes.ok}, sessionsTotal=${verifyRes.classSessionsTotal}/${verifyRes.expectedSessionsTotal}, syllabusTotalLessons=${verifyRes.syllabusTotalLessons}, teachingDates=${verifyRes.teachingDatesCount}, pastUpcomingEligible=${verifyRes.pastUpcomingEligibleCount}, mismatchedPackages=${verifyRes.mismatchedPackages}, syllabusStatusMismatches=${verifyRes.syllabusStatusMismatches}, removedUnchanged=${verifyRes.removedLessonsUnchanged}, invoiceUnchanged=${verifyRes.invoiceUnchanged}, preservedRecordingsIntact=${verifyRes.preservedRecordingsIntact}, stateHash=${verifyRes.actualStateHash.slice(0, 12)}\n`,
		);
		if (!verifyRes.ok) {
			throw new Error(
				`Post-sync verification failed: ${verifyRes.mismatches.join("; ")}`,
			);
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(redactAllSorted(msg, secrets));
	} finally {
		for (const close of closers) {
			close();
		}
	}
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	runSyncClassSessionsCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[sync-class-sessions] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
