import { fileURLToPath } from "node:url";
import type { Client } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
import {
	listAssignmentPrompts,
	listAssignmentTests,
} from "./lib/assignments/assignment-service";
import { createD1TestClient } from "./lib/d1-test-client";
import { createD1TestDatabase } from "./lib/d1-test-database";
import { requeueFailedNotifications } from "./lib/notifications/requeue";
import { listVocabDecks } from "./lib/vocab/vocab-service";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const ORIGIN = "http://localhost:8001";
const ORG = "org-1";

/** Cả hai đều vượt 50 byte, giới hạn của D1 cho một mẫu LIKE. */
const LONG_TERMS = {
	Vietnamese: "luyện đọc hiểu đề thi thử tiếng anh học kỳ hai năm hai nghìn",
	ASCII: "reading practice for the second term mock exam of this year!",
};
const CASES = Object.entries(LONG_TERMS).map(([language, term], i) => ({
	language,
	term,
	id: `match-${i}`,
}));

let db: Db;

beforeAll(async () => {
	const client = createD1TestClient();
	const raw = drizzle(client as unknown as Client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = createD1TestDatabase(client);

	await db.insert(schema.organization).values({ id: ORG, name: "Org 1" });
	await db.insert(schema.user).values({
		id: "t-1",
		name: "Cô Lan",
		email: "lan@test.local",
		role: "teacher",
	});
	await db
		.insert(schema.membership)
		.values({ id: "mem-1", orgId: ORG, userId: "t-1", role: "teacher" });

	const rows = [
		...CASES.map(({ id, term }) => ({ id, text: `Bộ ${term} (1)` })),
		{ id: "other", text: "Không liên quan" },
	];
	for (const { id, text } of rows) {
		await db.insert(schema.assignmentPrompt).values({
			id,
			orgId: ORG,
			task: "task2",
			genre: "",
			skill: "reading",
			part: "p1",
			band: "6.5",
			type: "tfng",
			title: text,
			prompt: "",
			passage: "",
			questions: "[]",
			optionBank: "[]",
			source: "",
			status: "ready",
		});
		await db.insert(schema.assignmentTest).values({
			id,
			orgId: ORG,
			title: text,
			skill: "reading",
			status: "draft",
		});
		await db.insert(schema.vocabDeck).values({ id, orgId: ORG, title: text });
		await db.insert(schema.lead).values({
			id,
			orgId: ORG,
			name: text,
			phone: "0909123456",
			ipHash: "a".repeat(64),
		});
		await db.insert(schema.student).values({
			id,
			orgId: ORG,
			name: "Minh",
			email: `${id}@example.com`,
			phone: "0901234567",
		});
		await db.insert(schema.notificationRecord).values({
			id,
			orgId: ORG,
			studentId: id,
			eventType: "class_enrolled",
			eventGroup: "class_invite",
			idempotencyKey: id,
			title: text,
			body: "",
			channels: "email",
			status: "failed",
		});
	}
});

async function searchRoute(path: string, term: string): Promise<string[]> {
	const app = buildApp({
		getDb: () => db,
		corsOrigin: ORIGIN,
		getSessionUser: async () => ({
			userId: "t-1",
			userName: "Cô Lan",
			role: "teacher",
		}),
		authHandler: async () => new Response(null, { status: 404 }),
	});
	const res = await app.request(`${path}?q=${encodeURIComponent(term)}`, {
		headers: { origin: ORIGIN },
	});
	expect(res.status).toBe(200);
	const body = (await res.json()) as { rows: { id: string }[]; total: number };
	expect(body.total).toBe(body.rows.length);
	return body.rows.map(({ id }) => id);
}

const page = { limit: 20, offset: 0 };
const idsOf = ({ items }: { items: { id: string }[] }) =>
	items.map(({ id }) => id);

describe.each(CASES)(
	"a $language search term longer than D1's LIKE pattern limit",
	({ term, id }) => {
		test("has 60 characters", () => {
			expect(term).toHaveLength(60);
		});

		test("finds assignment prompts", async () => {
			const found = await listAssignmentPrompts(db, ORG, {
				query: term,
				...page,
			});
			expect(idsOf(found)).toEqual([id]);
		});

		test("finds assignment tests", async () => {
			const found = await listAssignmentTests(db, ORG, {
				query: term,
				...page,
			});
			expect(idsOf(found)).toEqual([id]);
		});

		test("finds vocabulary decks", async () => {
			const found = await listVocabDecks(db, ORG, { query: term, ...page });
			if (!found.ok) throw new Error(found.error);
			expect(idsOf(found.data)).toEqual([id]);
		});

		test("finds leads", async () => {
			expect(await searchRoute("/api/leads", term)).toEqual([id]);
		});

		test("finds notifications in the log", async () => {
			expect(await searchRoute("/api/notification-logs", term)).toEqual([id]);
		});

		test("selects failed notifications to send again", async () => {
			const { requeuedIds } = await requeueFailedNotifications(db, ORG, {
				q: term,
			});
			expect(requeuedIds).toEqual([id]);
		});
	},
);

test("a student's current email selects an in-app notification to send again but does not show it in the log", async () => {
	await db.insert(schema.student).values({
		id: "in-app",
		orgId: ORG,
		name: "Hoa",
		email: "current@example.com",
		phone: "0901234567",
	});
	await db.insert(schema.notificationRecord).values({
		id: "in-app",
		orgId: ORG,
		studentId: "in-app",
		eventType: "class_enrolled",
		eventGroup: "class_invite",
		idempotencyKey: "in-app",
		title: "Mời vào lớp",
		body: "",
		channels: "in_app",
		status: "failed",
	});

	const term = "CURRENT@example";
	expect(await searchRoute("/api/notification-logs", term)).toEqual([]);
	const { requeuedIds } = await requeueFailedNotifications(db, ORG, {
		q: term,
	});
	expect(requeuedIds).toEqual(["in-app"]);
});

test.each([
	["a different letter case", "UNIT 5"],
	["a literal percent sign", "100%"],
	["a literal underscore", "part_1"],
	["a literal backslash", "a\\b"],
])(
	"a short term with %s finds only the leads and decks that contain it",
	async (_, term) => {
		const names = {
			"short-match": "Unit 5: 100% part_1 a\\b",
			"short-other": "Unit 6: 1000 partX1 a/b",
		};
		for (const [id, text] of Object.entries(names)) {
			await db
				.insert(schema.vocabDeck)
				.values({ id, orgId: ORG, title: "Bộ từ", topic: text })
				.onConflictDoNothing();
			await db
				.insert(schema.lead)
				.values({
					id,
					orgId: ORG,
					name: text,
					phone: "0909123456",
					ipHash: "a".repeat(64),
				})
				.onConflictDoNothing();
		}

		expect(await searchRoute("/api/leads", term)).toEqual(["short-match"]);
		const decks = await listVocabDecks(db, ORG, { query: term, ...page });
		if (!decks.ok) throw new Error(decks.error);
		expect(idsOf(decks.data)).toEqual(["short-match"]);
	},
);

test("a student's current email finds an email notification sent to the previous address", async () => {
	await db.insert(schema.student).values({
		id: "moved",
		orgId: ORG,
		name: "Hoa",
		email: "new-address@example.com",
		phone: "0901234567",
	});
	await db.insert(schema.notificationRecord).values({
		id: "moved",
		orgId: ORG,
		studentId: "moved",
		eventType: "class_enrolled",
		eventGroup: "class_invite",
		idempotencyKey: "moved",
		title: "Mời vào lớp",
		body: "",
		channels: "email",
		recipientEmail: "old-address@example.com",
		status: "sent",
	});

	expect(await searchRoute("/api/notification-logs", "new-address")).toEqual([
		"moved",
	]);
});

test("a term that mixes ASCII capitals and accented capitals finds the same title", async () => {
	const title = "Cô Ấm";
	await db
		.insert(schema.assignmentTest)
		.values({ id: "mixed", orgId: ORG, title, skill: "reading" });

	const found = await listAssignmentTests(db, ORG, { query: title, ...page });
	expect(idsOf(found)).toEqual(["mixed"]);
});
