/**
 * `/readyz` handler tests (issue #31): the probe proves the Worker can run a
 * bounded, schema-dependent catalog query against D1 — without auth, session
 * bootstrap, or internal-error leakage.
 *
 * The only seams match kernel.test.ts: the real buildApp chain plus an
 * in-memory libsql DB with real migrations. Failure paths replace getDb with
 * throwing/rejecting stubs; no session or cookie helpers are needed.
 */

import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { membership } from "@teacher-os/db/schema/membership";
import { organization } from "@teacher-os/db/schema/organization";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { describe, expect, test } from "vitest";
import { type AppDeps, buildApp, type Db } from "./app";
import { PROBE_QUERY } from "./routes/readiness";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

interface TestApp {
	app: ReturnType<typeof buildApp>;
	db: ReturnType<typeof drizzle>;
	getSessionUserCalls: () => number;
}

async function createReadinessApp(
	deps: Partial<AppDeps> = {},
): Promise<TestApp> {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;

	let sessionCalls = 0;
	const app = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGIN,
		getSessionUser: async () => {
			sessionCalls++;
			return null;
		},
		authHandler: () => new Response("auth stub", { status: 404 }),
		...deps,
	});
	return { app, db: libsql, getSessionUserCalls: () => sessionCalls };
}

function callReadyz(app: ReturnType<typeof buildApp>) {
	return app.request("/readyz", { headers: { origin: CORS_ORIGIN } });
}

describe("/readyz", () => {
	test("healthy migrated DB with zero rows returns 200 {ok:true} (empty-safe, no session lookup, no bootstrap write)", async () => {
		const t = await createReadinessApp();
		const res = await callReadyz(t.app);

		expect(res.status).toBe(200);
		expect(await res.text()).toBe('{"ok":true}');
		expect(res.headers.get("content-type")).toContain("application/json");
		expect(res.headers.get("cache-control")).toBe("no-store");

		// Empty-safe: a fresh deploy has no teacher yet and must still be ready.
		expect(await t.db.select().from(organization)).toEqual([]);
		expect(await t.db.select().from(membership)).toEqual([]);
		// The probe never touches the session/better-auth seam.
		expect(t.getSessionUserCalls()).toBe(0);
	});

	test("probe query stays within Cloudflare D1's 100 bound-parameter limit", () => {
		// libsql in-memory has no such cap, so the healthy-DB test above passed
		// while D1 rejected the ~132-parameter probe and staging /readyz
		// answered 503. Guard the compiled statement directly.
		// https://developers.cloudflare.com/d1/platform/limits/
		const { sql: text, params } = new SQLiteSyncDialect().sqlToQuery(
			PROBE_QUERY,
		);
		expect(params.length).toBe(2);
		// The whole name list rides in one JSON parameter, so the contract
		// still covers every table and index (incl. 0006's unique index).
		expect(text).toContain("json_each(?)");
		// Statement length must not grow with the schema: no table name is
		// inlined, the per-table column counts ride in the second parameter.
		expect(text.length).toBeLessThan(500);
		const columnCounts = JSON.parse(String(params[1])) as Record<
			string,
			number
		>;
		expect(Object.keys(columnCounts).length).toBeGreaterThan(80);
		expect(columnCounts.membership).toBe(5);
		for (const table of Object.keys(columnCounts)) {
			expect(text).not.toContain(`'${table}'`);
		}
		const names = JSON.parse(String(params[0])) as string[];
		expect(names).toContain("lesson");
		expect(names).toContain("weekly_student_report_config");
		expect(names).toContain("weekly_student_report_run");
		expect(names).toContain("weekly_student_report_config_schedule_idx");
		expect(names).toContain("weekly_student_report_run_org_idem_uq");
		expect(names).toContain("weekly_student_report_run_org_created_idx");
		expect(names).toContain("weekly_student_report_run_org_week_idx");
		expect(names).toContain("weekly_student_report_run_status_updated_idx");
		expect(names).toContain("comment_bank_org_operation_uidx");
		expect(names).toContain("lesson_date_status_idx");
		expect(names).toContain("notification_record_status_queued_idx");
		expect(names).toContain("vocab_review_log_student_deck_reviewed_idx");
		expect(names).toContain("class_assignment_due_at_idx");
		expect(names).toContain("class_assignment_due_idx");
		expect(names).toContain("teacher_notification");
		expect(names).toContain("teacher_notification_org_read_created_idx");
		expect(names).toContain("grading_feedback_audio_draft");
		expect(names).toContain("grading_feedback_audio_draft_org_idx");
		expect(names).toContain("assignment_test_part_prompt_idx");
		expect(names).toContain("class_assignment_org_prompt_idx");
		expect(names).toContain("study_pack_item_source_idx");
		expect(names).toContain("assignment_prompt_org_manual_created_idx");
		expect(names).toContain("student_email_normalized_idx");
		expect(names).toContain("feedback_form");
		expect(names).toContain("feedback_question");
		expect(names).toContain("feedback_trigger_rule");
		expect(names).toContain("feedback_manual_batch");
		expect(names).toContain("feedback_dispatch");
		expect(names).toContain("feedback_response");
		expect(names).toContain("feedback_response_answer");
		expect(names).toContain("feedback_trigger_rule_active_scope_idx");
		expect(names).toContain("feedback_dispatch_auto_dedupe_uq");
		expect(names).toContain("feedback_dispatch_pending_manual_uq");
		expect(names).toContain("feedback_dispatch_student_pending_idx");
		expect(names).toContain("feedback_response_answer_form_q_rating_idx");
		expect(names).toContain("feedback_response_answer_form_q_opt_idx");
	});

	test("GET / stays a plain liveness probe", async () => {
		const t = await createReadinessApp();
		const res = await t.app.request("/", { headers: { origin: CORS_ORIGIN } });
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("OK");
	});

	test("missing schema (a kernel table absent after migrate) returns generic 503", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP TABLE lesson`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("a table-altering migration absent (0006's unique index dropped, all tables present) is not ready", async () => {
		// Migration 0006 adds no table — counting tables alone would wrongly
		// report 200 on a database stuck before it.
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX comment_bank_org_operation_uidx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("session link reminder index absent (lesson_date_status_idx dropped) is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX lesson_date_status_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("notification_record_status_queued_idx absent is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX notification_record_status_queued_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("vocab_review_log_student_deck_reviewed_idx absent is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX vocab_review_log_student_deck_reviewed_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("class_assignment_due_at_idx absent is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX class_assignment_due_at_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("class_assignment_due_idx absent is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX class_assignment_due_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("teacher_notification_org_read_created_idx absent is not ready", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`DROP INDEX teacher_notification_org_read_created_idx`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("grading_feedback_audio_draft table, index, or quiz_attempt.feedback_audio_key absent is not ready", async () => {
		const missingIdx = await createReadinessApp();
		await missingIdx.db.run(
			sql`DROP INDEX grading_feedback_audio_draft_org_idx`,
		);
		const resIdx = await callReadyz(missingIdx.app);
		expect(resIdx.status).toBe(503);
		expect(await resIdx.text()).toBe('{"ok":false}');

		const missingTable = await createReadinessApp();
		await missingTable.db.run(sql`DROP TABLE grading_feedback_audio_draft`);
		const resTable = await callReadyz(missingTable.app);
		expect(resTable.status).toBe(503);
		expect(await resTable.text()).toBe('{"ok":false}');

		const missingCol = await createReadinessApp();
		await missingCol.db.run(
			sql`ALTER TABLE quiz_attempt DROP COLUMN feedback_audio_key`,
		);
		const resCol = await callReadyz(missingCol.app);
		expect(resCol.status).toBe(503);
		expect(await resCol.text()).toBe('{"ok":false}');
	});

	test("phase 2 performance indexes or quiz_attempt.total_questions absent is not ready", async () => {
		for (const indexName of [
			"assignment_test_part_prompt_idx",
			"class_assignment_org_prompt_idx",
			"study_pack_item_source_idx",
			"assignment_prompt_org_manual_created_idx",
			"student_email_normalized_idx",
		]) {
			const missingIdx = await createReadinessApp();
			await missingIdx.db.run(sql.raw(`DROP INDEX ${indexName}`));
			const resIdx = await callReadyz(missingIdx.app);
			expect(resIdx.status, indexName).toBe(503);
			expect(await resIdx.text()).toBe('{"ok":false}');
		}

		const missingTotalCol = await createReadinessApp();
		await missingTotalCol.db.run(
			sql`ALTER TABLE quiz_attempt DROP COLUMN total_questions`,
		);
		const resTotalCol = await callReadyz(missingTotalCol.app);
		expect(resTotalCol.status).toBe(503);
		expect(await resTotalCol.text()).toBe('{"ok":false}');
	});

	test("notification_record.queued_at column absent marks exactly one table as lacking and is not ready", async () => {
		const t = await createReadinessApp();
		const before = (await t.db.get(PROBE_QUERY)) as { lacking?: number };
		await t.db.run(sql`DROP INDEX notification_record_status_queued_idx`);
		await t.db.run(sql`ALTER TABLE notification_record DROP COLUMN queued_at`);
		const after = (await t.db.get(PROBE_QUERY)) as { lacking?: number };
		expect(before.lacking).toBe(0);
		expect(after.lacking).toBe(1);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("columns added by a later migration absent (DB stuck before 0045) is not ready", async () => {
		// TOS-7 #440 — 0045 chỉ ADD COLUMN nên probe tables+indexes không
		// thấy khác biệt: code mới + DB cũ phải 503 ở readyz thay vì 500
		// "no such column" giữa giờ điểm danh.
		const t = await createReadinessApp();
		await t.db.run(sql`ALTER TABLE lesson DROP COLUMN attendance`);
		await t.db.run(sql`ALTER TABLE lesson DROP COLUMN attendance_note`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("a newer schema (extra table and extra columns) still serves this build", async () => {
		// Redeploying an older commit runs against a database that later
		// migrations already extended; extra objects must not fail readiness.
		const t = await createReadinessApp();
		await t.db.run(sql`ALTER TABLE lesson ADD COLUMN added_later text`);
		await t.db.run(sql`CREATE TABLE added_later (id text PRIMARY KEY)`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('{"ok":true}');
	});

	test("extra columns on one table never hide a missing column on another", async () => {
		const t = await createReadinessApp();
		await t.db.run(sql`ALTER TABLE membership ADD COLUMN added_later_a text`);
		await t.db.run(sql`ALTER TABLE membership ADD COLUMN added_later_b text`);
		await t.db.run(sql`ALTER TABLE lesson DROP COLUMN attendance_note`);
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("student feedback tables, partial index, or lesson.completed_at absent is not ready", async () => {
		const missingTable = await createReadinessApp();
		await missingTable.db.run(sql`DROP TABLE feedback_response_answer`);
		await missingTable.db.run(sql`DROP TABLE feedback_response`);
		await missingTable.db.run(sql`DROP TABLE feedback_dispatch`);
		await missingTable.db.run(sql`DROP TABLE feedback_manual_batch`);
		await missingTable.db.run(sql`DROP TABLE feedback_trigger_rule`);
		await missingTable.db.run(sql`DROP TABLE feedback_question`);
		await missingTable.db.run(sql`DROP TABLE feedback_form`);
		expect((await callReadyz(missingTable.app)).status).toBe(503);

		const missingIndex = await createReadinessApp();
		await missingIndex.db.run(
			sql`DROP INDEX feedback_dispatch_pending_manual_uq`,
		);
		expect((await callReadyz(missingIndex.app)).status).toBe(503);

		const missingCol = await createReadinessApp();
		await missingCol.db.run(sql`ALTER TABLE lesson DROP COLUMN completed_at`);
		expect((await callReadyz(missingCol.app)).status).toBe(503);
	});

	test("weekly_student_report_run table or unique index absent is not ready", async () => {
		const missingTable = await createReadinessApp();
		await missingTable.db.run(sql`DROP TABLE weekly_student_report_run`);
		const resTable = await callReadyz(missingTable.app);
		expect(resTable.status).toBe(503);
		expect(await resTable.text()).toBe('{"ok":false}');

		const missingIndex = await createReadinessApp();
		await missingIndex.db.run(
			sql`DROP INDEX weekly_student_report_run_org_idem_uq`,
		);
		const resIdx = await callReadyz(missingIndex.app);
		expect(resIdx.status).toBe(503);
		expect(await resIdx.text()).toBe('{"ok":false}');
	});

	test("database error (getDb throws) returns the same generic 503", async () => {
		const t = await createReadinessApp({
			getDb: () => {
				throw new Error("D1_ERROR: ns=teacher_os binding unavailable");
			},
		});
		const res = await callReadyz(t.app);
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('{"ok":false}');
	});

	test("query rejection returns the same generic 503 with no internals in the body", async () => {
		const leaking = new Error(
			"no such table: organization — D1_ERROR: sqlite://prod db=abc123",
		);
		const failingDb = {
			get: () => Promise.reject(leaking),
		} as unknown as Db;
		const t = await createReadinessApp({ getDb: () => failingDb });

		const res = await callReadyz(t.app);
		const body = await res.text();
		expect(res.status).toBe(503);
		// Byte-identical to the other failure bodies — the endpoint must not
		// distinguish binding failure from missing schema for an attacker.
		expect(body).toBe('{"ok":false}');
		expect(body).not.toContain("no such table");
		expect(body).not.toContain("D1_ERROR");
		expect(body).not.toContain("organization");
		expect(body).not.toContain("abc123");
	});

	test("every failure mode answers the byte-identical body", {
		timeout: 15_000,
	}, async () => {
		const bodies: string[] = [];

		const dropped = await createReadinessApp();
		await dropped.db.run(sql`DROP TABLE notif`);
		bodies.push(await (await callReadyz(dropped.app)).text());

		const throwing = await createReadinessApp({
			getDb: () => {
				throw new Error("boom");
			},
		});
		bodies.push(await (await callReadyz(throwing.app)).text());

		// A DB object whose driver method is missing exercises the sync-throw
		// branch of the catch-all (the rejecting-get seam is covered above).
		const brokenDb = {} as unknown as Db;
		const broken = await createReadinessApp({ getDb: () => brokenDb });
		bodies.push(await (await callReadyz(broken.app)).text());

		expect(new Set(bodies)).toEqual(new Set(['{"ok":false}']));
	});
});
