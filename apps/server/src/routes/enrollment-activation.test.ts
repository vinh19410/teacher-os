import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";
import type { Db } from "../app";
import { updateClassAssignmentDeadline } from "../lib/assignments/class-assignment-service";
import { backfillClassAssignmentTargetsForStudent } from "./enrollment-activation";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("enrollment activation catch-up after deadline extension (EC-17b)", () => {
	test("extending an overdue targetScope='class' assignment into the future backfills it for a newly activated student", async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
		const db = libsql as unknown as Db;

		try {
			await db.insert(schema.organization).values({
				id: "org-1",
				name: "Academy 1",
			});
			await db.insert(schema.classTable).values({
				id: "cl-1",
				orgId: "org-1",
				name: "IELTS 7.0",
				status: "active",
			});
			await db.insert(schema.student).values([
				{
					id: "st-old",
					orgId: "org-1",
					name: "Old Student",
					email: "old@test.local",
				},
				{
					id: "st-new",
					orgId: "org-1",
					name: "New Student",
					email: "new@test.local",
				},
			]);
			await db.insert(schema.enrollment).values([
				{
					id: "en-old",
					orgId: "org-1",
					classId: "cl-1",
					studentId: "st-old",
					status: "active",
				},
				{
					id: "en-new",
					orgId: "org-1",
					classId: "cl-1",
					studentId: "st-new",
					status: "active",
				},
			]);
			await db.insert(schema.assignmentPrompt).values({
				id: "pr-1",
				orgId: "org-1",
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				title: "Class-Wide Overdue Essay",
				prompt: "<p>Write essay</p>",
				status: "ready",
			});
			await db.insert(schema.classAssignment).values({
				id: "ca-class-wide",
				orgId: "org-1",
				classId: "cl-1",
				promptId: "pr-1",
				title: "Class-Wide Overdue Essay",
				due: "2026-12-10",
				dueAt: new Date(Date.parse("2026-12-10T23:59:00+07:00")),
				targetScope: "class",
				note: "",
			});
			await db.insert(schema.classAssignmentTarget).values({
				id: "cat-old",
				orgId: "org-1",
				assignmentId: "ca-class-wide",
				studentId: "st-old",
				submittedAt: null,
			});

			const now = new Date(Date.parse("2026-12-16T15:00:00+07:00"));

			// Before extending: overdue assignment is NOT backfilled
			const beforeInserted = await backfillClassAssignmentTargetsForStudent(
				db,
				"org-1",
				"cl-1",
				"st-new",
				now,
			);
			expect(beforeInserted).toBe(0);

			// Extend deadline into future
			const updated = await updateClassAssignmentDeadline(
				db,
				"org-1",
				"cl-1",
				"ca-class-wide",
				{ due: "2026-12-20", dueTime: "21:00", notifyStudents: false },
				{ now: () => now },
			);
			expect(updated.ok).toBe(true);

			// After extending: newly activated student automatically gets target
			const afterInserted = await backfillClassAssignmentTargetsForStudent(
				db,
				"org-1",
				"cl-1",
				"st-new",
				now,
			);
			expect(afterInserted).toBe(1);

			const targets = await db
				.select({ studentId: schema.classAssignmentTarget.studentId })
				.from(schema.classAssignmentTarget)
				.where(eq(schema.classAssignmentTarget.assignmentId, "ca-class-wide"));
			expect(targets.map((t) => t.studentId).sort()).toEqual([
				"st-new",
				"st-old",
			]);
		} finally {
			client.close();
		}
	});
});
