import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import {
	parseAudit1084Args,
	runAudit1084Cli,
} from "../../scripts/audit-1084-study-pack-prompts";
import {
	auditMaterializedStudyPackPrompts,
	createLibsqlMaterializedPromptAuditRunner,
	DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX,
	FIRST_STEP_GT2_PROMOTE_AT_MS,
	formatMaterializedPromptAuditReport,
} from "./study-pack-materialized-prompts";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);

async function makeMigratedDb() {
	const client = createClient({ url: ":memory:" });
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
	return { client, db };
}

describe("study-pack-materialized-prompts audit", () => {
	it("returns zero totals on an empty database", async () => {
		const { client } = await makeMigratedDb();
		try {
			const runner = createLibsqlMaterializedPromptAuditRunner(client);
			const report = await auditMaterializedStudyPackPrompts(runner);
			expect(report.prefix).toBe(DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX);
			expect(report.promoteCutoffMs).toBe(FIRST_STEP_GT2_PROMOTE_AT_MS);
			expect(report.orgs).toEqual([]);
			expect(report.totals).toEqual({
				orgCount: 0,
				promptCount: 0,
				prePromoteCount: 0,
				supersededCount: 0,
				staleActiveCount: 0,
				referencedByAssignmentCount: 0,
				referencedByAttemptCount: 0,
			});
			expect(report.hasPrePromoteRows).toBe(false);
			expect(report.hasStaleActiveRows).toBe(false);
		} finally {
			client.close();
		}
	});

	it("classifies pre-promote stale active rows, post-promote fresh rows, superseded rows, references, and ignores underscore wildcard collisions", async () => {
		const { client, db } = await makeMigratedDb();
		try {
			await db.insert(schema.organization).values([
				{ id: "org-secret-alpha", name: "Org Alpha" },
				{ id: "org-secret-beta", name: "Org Beta" },
			]);
			await db.insert(schema.classTable).values({
				id: "cls-audit-1",
				orgId: "org-secret-alpha",
				name: "Class Audit 1",
				level: "5.5",
				mode: "Online",
				schedule: '{"days":[1],"start":"18:00","end":"19:00"}',
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
			});
			await db.insert(schema.student).values({
				id: "stu-audit-1",
				orgId: "org-secret-alpha",
				name: "Student Audit 1",
				email: "stu-audit-1@local",
				phone: "0900000001",
			});

			// Current source exercises (post-promote 73-exercise shape)
			await db.insert(schema.libraryExercise).values([
				{
					id: "sysex-first-step-gt2-b01",
					skill: "listening",
					part: "s1",
					type: "mcq1",
					title: "Buổi 1 — New Title",
					band: "5.5",
					level: "IELTS First Step",
					intro: "New intro",
					passage: "",
					audioUrl: "",
					audioKey: "study-packs/first-step-gt2/b01.mp3",
					transcript: "New transcript",
					questions: JSON.stringify([
						{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
					]),
					optionBank: "[]",
					note: "New note",
					status: "ready",
				},
				{
					id: "sysex-first-step-gt2-b02",
					skill: "reading",
					part: "p3",
					type: "mcq",
					title: "Buổi 2 — Fresh Title",
					band: "5.5",
					level: "IELTS First Step",
					intro: "Fresh intro",
					passage: "<p>Fresh passage</p>",
					audioUrl: "",
					audioKey: "",
					transcript: "",
					questions: JSON.stringify([
						{ stem: "Q2", opts: ["A", "B"], answer: "B", alts: "" },
					]),
					optionBank: "[]",
					note: "",
					status: "ready",
				},
			]);

			const prePromoteTs = new Date("2026-11-28T05:00:00Z");
			const postPromoteTs = new Date("2026-11-29T12:00:00Z");

			await db.insert(schema.assignmentPrompt).values([
				// Org Alpha: pre-promote stale active row (skill=reading != listening) + referenced by assignment + attempt
				{
					id: "ap-alpha-stale",
					orgId: "org-secret-alpha",
					task: "task2",
					genre: "",
					skill: "reading",
					part: "p3",
					type: "mcq",
					title: "Buổi 1 — Old Title",
					band: "5.5",
					level: "IELTS First Step",
					prompt: "",
					intro: "Old intro",
					passage: "<p>Old passage</p>",
					audioName: "",
					audioUrl: "",
					audioKey: null,
					transcript: "",
					questions: "[]",
					optionBank: "[]",
					note: "",
					status: "ready",
					libraryRef: "library_exercise:sysex-first-step-gt2-b01",
					createdAt: prePromoteTs,
				},
				// Org Alpha: pre-promote retired (@superseded:) row
				{
					id: "ap-alpha-superseded",
					orgId: "org-secret-alpha",
					task: "task2",
					genre: "",
					skill: "reading",
					part: "p3",
					type: "mcq",
					title: "Buổi 2 — Retired",
					band: "5.5",
					level: "IELTS First Step",
					prompt: "",
					intro: "",
					passage: "<p>Old</p>",
					questions: "[]",
					optionBank: "[]",
					status: "ready",
					libraryRef:
						"library_exercise:sysex-first-step-gt2-b02@superseded:ap-alpha-superseded",
					createdAt: prePromoteTs,
				},
				// Org Beta: post-promote fresh synced row (note audioKey '' vs null)
				{
					id: "ap-beta-fresh",
					orgId: "org-secret-beta",
					task: "task2",
					genre: "",
					skill: "reading",
					part: "p3",
					type: "mcq",
					title: "Buổi 2 — Fresh Title",
					band: "5.5",
					level: "IELTS First Step",
					prompt: "",
					intro: "Fresh intro",
					passage: "<p>Fresh passage</p>",
					audioName: "",
					audioUrl: "",
					audioKey: null,
					transcript: "",
					questions: JSON.stringify([
						{ stem: "Q2", opts: ["A", "B"], answer: "B", alts: "" },
					]),
					optionBank: "[]",
					note: "",
					status: "ready",
					libraryRef: "library_exercise:sysex-first-step-gt2-b02",
					createdAt: postPromoteTs,
				},
				// Unrelated prefix & SQL LIKE underscore wildcard trap (must be ignored!)
				{
					id: "ap-alpha-foun",
					orgId: "org-secret-alpha",
					task: "task2",
					genre: "",
					skill: "reading",
					part: "p1",
					type: "tfng",
					title: "Foun GT1",
					prompt: "",
					questions: "[]",
					status: "ready",
					libraryRef: "library_exercise:sysex-foun-gt1-01",
					createdAt: prePromoteTs,
				},
				{
					id: "ap-alpha-wildcard-trap",
					orgId: "org-secret-alpha",
					task: "task2",
					genre: "",
					skill: "reading",
					part: "p1",
					type: "tfng",
					title: "Wildcard trap",
					prompt: "",
					questions: "[]",
					status: "ready",
					libraryRef: "libraryXexercise:sysex-first-step-gt2-b01",
					createdAt: prePromoteTs,
				},
			]);

			await db.insert(schema.classAssignment).values({
				id: "ca-audit-1",
				orgId: "org-secret-alpha",
				classId: "cls-audit-1",
				promptId: "ap-alpha-stale",
				title: "Buổi 1 — Old Title",
				due: "2026-11-28",
			});
			await db.insert(schema.quizAttempt).values({
				id: "qa-audit-1",
				orgId: "org-secret-alpha",
				assignmentId: "ca-audit-1",
				studentId: "stu-audit-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: "{}",
			});

			const runner = createLibsqlMaterializedPromptAuditRunner(client);
			const report = await auditMaterializedStudyPackPrompts(runner);

			expect(report.hasPrePromoteRows).toBe(true);
			expect(report.hasStaleActiveRows).toBe(true);
			expect(report.totals).toEqual({
				orgCount: 2,
				promptCount: 3,
				prePromoteCount: 2,
				supersededCount: 1,
				staleActiveCount: 1,
				referencedByAssignmentCount: 1,
				referencedByAttemptCount: 1,
			});

			expect(report.orgs).toEqual([
				{
					orgId: "org-secret-alpha",
					promptCount: 2,
					minCreatedAtMs: prePromoteTs.getTime(),
					maxCreatedAtMs: prePromoteTs.getTime(),
					prePromoteCount: 2,
					supersededCount: 1,
					staleActiveCount: 1,
					referencedByAssignmentCount: 1,
					referencedByAttemptCount: 1,
				},
				{
					orgId: "org-secret-beta",
					promptCount: 1,
					minCreatedAtMs: postPromoteTs.getTime(),
					maxCreatedAtMs: postPromoteTs.getTime(),
					prePromoteCount: 0,
					supersededCount: 0,
					staleActiveCount: 0,
					referencedByAssignmentCount: 0,
					referencedByAttemptCount: 0,
				},
			]);

			const publicOut = formatMaterializedPromptAuditReport(report, {
				publicLogs: true,
			});
			expect(publicOut).not.toContain("org-secret-alpha");
			expect(publicOut).not.toContain("org-secret-beta");
			expect(publicOut).toContain("org#1:");
			expect(publicOut).toContain("org#2:");
			expect(publicOut).toContain("stale_active=1");

			const localOut = formatMaterializedPromptAuditReport(report, {
				publicLogs: false,
			});
			expect(localOut).toContain("org-secret-alpha:");
			expect(localOut).toContain("org-secret-beta:");

			// Image URL drift on synced row must be flagged as stale
			await db
				.update(schema.libraryExercise)
				.set({
					imageUrl:
						"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
				})
				.where(
					(await import("drizzle-orm")).eq(
						schema.libraryExercise.id,
						"sysex-first-step-gt2-b02",
					),
				);
			const afterImageDrift = await auditMaterializedStudyPackPrompts(runner);
			expect(afterImageDrift.totals.staleActiveCount).toBe(2);

			// A video set only on the source exercise is flagged the same way
			await client.batch([
				"UPDATE study_pack_exercise SET image_url = '' WHERE id = 'sysex-first-step-gt2-b02'",
				"UPDATE study_pack_exercise SET youtube_video = 't6-fT0hjTvc' WHERE id = 'sysex-first-step-gt2-b02'",
			]);
			const afterVideoDrift = await auditMaterializedStudyPackPrompts(runner);
			expect(afterVideoDrift.totals.staleActiveCount).toBe(2);
		} finally {
			client.close();
		}
	});

	it("parseAudit1084Args enforces transport, stage allowlist, and safe prefix validation", () => {
		expect(() => parseAudit1084Args([])).toThrow(/Specify a transport/);
		expect(() =>
			parseAudit1084Args(["--file", "a.db", "--d1", "--d1-stage", "staging"]),
		).toThrow(/either --file or --d1/);
		expect(() => parseAudit1084Args(["--d1", "--d1-stage", "preview"])).toThrow(
			/restricted to "staging" or "prod"/,
		);
		expect(() =>
			parseAudit1084Args(["--file", "a.db", "--prefix", "bad'prefix"]),
		).toThrow(/Invalid --prefix/);

		const d1Parsed = parseAudit1084Args(["--d1", "--d1-stage", "prod"]);
		expect(d1Parsed).toMatchObject({
			d1: true,
			d1Stage: "prod",
			publicLogs: true,
			prefix: DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX,
		});
	});

	it("runAudit1084Cli redacts Cloudflare secrets and database IDs from D1 errors", async () => {
		const secretAccount = "acct-super-secret-999";
		const secretToken = "tok-super-secret-888";
		const secretDbId = "12345678-1234-4234-8234-1234567890ab";

		const fetchMock: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					success: false,
					errors: [
						{
							message: `Denied for account ${secretAccount}, token ${secretToken}, db ${secretDbId}`,
						},
					],
				}),
				{ status: 500, headers: { "content-type": "application/json" } },
			);

		let caught: Error | null = null;
		try {
			await runAudit1084Cli(["--d1", "--d1-stage", "prod"], {
				env: {
					CLOUDFLARE_ACCOUNT_ID: secretAccount,
					CLOUDFLARE_API_TOKEN: secretToken,
					PROD_D1_DATABASE_ID: secretDbId,
				},
				fetchImpl: fetchMock,
				writeStdout: () => {},
			});
		} catch (err) {
			caught = err as Error;
		}
		expect(caught).not.toBeNull();
		expect(caught?.message).not.toContain(secretAccount);
		expect(caught?.message).not.toContain(secretToken);
		expect(caught?.message).not.toContain(secretDbId);
		expect(caught?.message).toContain("[REDACTED]");
	});
});
