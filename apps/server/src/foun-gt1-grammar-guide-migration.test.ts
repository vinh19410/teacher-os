/**
 * Verifies migration 0113 safely upgrades the 8 plain-text Grammar Guide
 * passages in `foun-gt1-discipline` (`b13, b16, b19, b23, b47, b50, b53, b54`)
 * to rich HTML in `study_pack_exercise` and untouched `assignment_prompt`
 * clones (active + `@superseded:`) with byte-for-byte seed parity,
 * idempotency, INF-03 edit safety, and Drizzle migrator compatibility.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	seedStudyPacks,
	verifyStudyPackContentParity,
} from "@teacher-os/db/seed/study-packs";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const SEED_JSON_PATH = fileURLToPath(
	new URL(
		"../../../packages/db/seed-data/study-packs/foun-gt1-discipline.json",
		import.meta.url,
	).href,
);

const OLD_PASSAGES = {
	"sysex-foun-gt1-b13":
		"Grammar Guide — Present Simple of 'to be' (Thì hiện tại đơn với động từ 'to be')\n" +
		"• I + am ('m) / am not ('m not) → I am a student. / I'm not tired.\n" +
		"• He / She / It / Danh từ số ít + is ('s) / is not (isn't) → She is from Hue. / The bus isn't late.\n" +
		"• You / We / They / Danh từ số nhiều + are ('re) / are not (aren't) → They are ready. / We aren't busy today.\n" +
		"• Tip: Dùng 'to be' để giới thiệu tên, tuổi, nghề nghiệp, tính chất và trạng thái ở hiện tại.",
	"sysex-foun-gt1-b16":
		"Grammar Guide — 'Will' for Future Predictions (Dự đoán tương lai với 'will')\n" +
		"• Khẳng định: S + will ('ll) + V (nguyên mẫu) → People will travel in electric cars.\n" +
		"• Phủ định: S + will not (won't) + V (nguyên mẫu) → It won't rain tomorrow.\n" +
		"• Nghi vấn: Will + S + V (nguyên mẫu)? → Will robots teach in schools? — Yes, they will. / No, they won't.\n" +
		"• Tip: Động từ theo sau 'will / won't' luôn ở dạng nguyên mẫu không 'to', không thêm -s/-ed/-ing.",
	"sysex-foun-gt1-b19":
		"Grammar Guide — Past Simple Sentences (Câu ở thì quá khứ đơn)\n" +
		"• Động từ có quy tắc (Regular): V + -ed → walked, visited, studied (đổi y → ied sau phụ âm).\n" +
		"• Động từ bất quy tắc (Irregular): go → went, buy → bought, eat → ate, write → wrote.\n" +
		"• Phủ định (Negative): S + did not (didn't) + V (nguyên mẫu) → I didn't watch TV last night.\n" +
		"• Dấu hiệu thời gian: yesterday, last week/summer, two days ago, in 2022.",
	"sysex-foun-gt1-b23":
		"Grammar Guide — Past Simple of 'to be' (Quá khứ đơn với 'was / were')\n" +
		"• I / He / She / It / Danh từ số ít + was / was not (wasn't) → She was happy yesterday. / It wasn't cold.\n" +
		"• You / We / They / Danh từ số nhiều + were / were not (weren't) → We were at home. / They weren't late.\n" +
		"• Nghi vấn: Was / Were + S + ...? → Were you tired? — Yes, I was. / No, I wasn't.\n" +
		"• Tip: Không bao giờ dùng trợ động từ 'did / didn't' đi cùng với 'was / were'.",
	"sysex-foun-gt1-b47":
		"1. Động từ + to-V: manage to V, ask sb to V, used to V (thói quen trong quá khứ).\n" +
		"2. Giới từ / cụm có 'to' là giới từ + V-ing: insist on V-ing, be used to V-ing (quen với), look forward to V-ing.\n" +
		"3. Cụm thời gian: spend + time + V-ing.\n" +
		"4. Động từ khuyết thiếu / thành ngữ + V nguyên mẫu (bare infinitive): would rather V0, had better V0, should V0.",
	"sysex-foun-gt1-b50":
		"1. So sánh bằng khẳng định: as + adj/adv + as (ví dụ: as tall as, as fast as).\n" +
		"2. So sánh không bằng (phủ định): not as/so + adj + as (với to be) hoặc don't/doesn't/didn't + V + as/so + adj/adv + as (với động từ thường).\n" +
		"3. Với danh từ: as many + danh từ đếm được số nhiều + as; as much + danh từ không đếm được + as.",
	"sysex-foun-gt1-b53":
		"1. Tính từ ngắn (1 âm tiết): adj-er (+ than) | the + adj-est. Nếu tận cùng bằng 1 nguyên âm + 1 phụ âm (như big) thì gấp đôi phụ âm cuối (bigger, biggest).\n" +
		"2. Tính từ dài (từ 2 âm tiết trở lên): more + adj (+ than) | the + most + adj.\n" +
		"3. Tính từ bất quy tắc: good → better → best; bad → worse → worst.",
	"sysex-foun-gt1-b54":
		"1. Trạng từ đuôi '-ly' (fluently, politely, carefully, clearly, happily, gracefully): so sánh hơn dùng 'more + adv', so sánh nhất dùng '(the) most + adv'.\n" +
		"2. Trạng từ ngắn cùng dạng tính từ (high, fast, hard): thêm '-er' hoặc '-est' (higher, faster, harder).\n" +
		"3. Bất quy tắc: well → better → best; badly → worse → worst.",
} as const;

type TargetExerciseId = keyof typeof OLD_PASSAGES;
const TARGET_IDS = Object.keys(OLD_PASSAGES) as TargetExerciseId[];

function loadSeedPassages(): Record<string, string> {
	const parsed = JSON.parse(readFileSync(SEED_JSON_PATH, "utf8")) as {
		exercises: Array<{ id: string; passage: string }>;
	};
	return Object.fromEntries(parsed.exercises.map((ex) => [ex.id, ex.passage]));
}

function migrationFiles(dir = MIGRATIONS_DIR): string[] {
	return readdirSync(dir)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sql: string): string[] {
	return sql
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

function migration0113File(dir = MIGRATIONS_DIR): string {
	const file = migrationFiles(dir).find((name) => name.startsWith("0113_"));
	if (!file) throw new Error("migration 0113 not found");
	return file;
}

async function applyFile(
	client: Client,
	fileName: string,
	dir = MIGRATIONS_DIR,
) {
	const sql = readFileSync(`${dir}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
	}
}

async function applyThrough(
	client: Client,
	maxInclusive: string,
	dir = MIGRATIONS_DIR,
) {
	for (const fileName of migrationFiles(dir)) {
		if (fileName > maxInclusive) break;
		await applyFile(client, fileName, dir);
	}
}

async function seedOrg(client: Client, id: string) {
	await client.execute({
		sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
		args: [id, `Org ${id}`],
	});
}

async function seedStudyPackExercise(
	client: Client,
	opts: {
		id: string;
		skill?: string;
		passage: string;
		updatedAt?: number;
	},
) {
	await client.execute({
		sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES (?, ?, 'g1', 'gap', ?, '5.0', 'IELTS Foundation', '', ?, '', '', '[]', '[]', '', 'ready', ?)",
		args: [
			opts.id,
			opts.skill ?? "grammar",
			`Title ${opts.id}`,
			opts.passage,
			opts.updatedAt ?? 500,
		],
	});
}

async function seedAssignmentPrompt(
	client: Client,
	opts: {
		id: string;
		orgId: string;
		skill?: string;
		passage: string;
		libraryRef?: string | null;
	},
) {
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, questions, library_ref, status) VALUES (?, ?, 'task2', '', ?, 'g1', 'gap', ?, '', ?, '[]', ?, 'ready')",
		args: [
			opts.id,
			opts.orgId,
			opts.skill ?? "grammar",
			`Title ${opts.id}`,
			opts.passage,
			opts.libraryRef === undefined ? null : opts.libraryRef,
		],
	});
}

describe("migration 0113: format 8 Foun/GT1 plain-text grammar guides", () => {
	test("upgrades 8/8 study_pack_exercise (incl. CRLF) and untouched assignment_prompt (active + @superseded:) with byte-for-byte seed parity", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0112_class_assignment_due_indexes.sql");
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");

			for (const id of TARGET_IDS) {
				const oldPassage = OLD_PASSAGES[id];
				await seedStudyPackExercise(client, {
					id,
					passage:
						id === "sysex-foun-gt1-b13"
							? oldPassage.replace(/\n/g, "\r\n")
							: oldPassage,
				});
				await seedAssignmentPrompt(client, {
					id: `ap-active-${id}`,
					orgId: "org-1",
					passage:
						id === "sysex-foun-gt1-b16"
							? oldPassage.replace(/\n/g, "\r\n")
							: oldPassage,
					libraryRef: `library_exercise:${id}`,
				});
				await seedAssignmentPrompt(client, {
					id: `ap-superseded-${id}`,
					orgId: "org-2",
					passage: oldPassage,
					libraryRef: `library_exercise:${id}@superseded:older-prompt`,
				});
			}

			await applyFile(client, migration0113File());

			const expectedById = loadSeedPassages();
			for (const id of TARGET_IDS) {
				const expectedHtml = expectedById[id];
				expect(expectedHtml).toBeDefined();

				const exRes = await client.execute({
					sql: "SELECT passage, updated_at FROM study_pack_exercise WHERE id = ?",
					args: [id],
				});
				expect(exRes.rows[0]?.passage).toBe(expectedHtml);
				expect(Number(exRes.rows[0]?.updated_at)).toBeGreaterThan(500);

				const activeRes = await client.execute({
					sql: "SELECT passage FROM assignment_prompt WHERE id = ?",
					args: [`ap-active-${id}`],
				});
				expect(activeRes.rows[0]?.passage).toBe(expectedHtml);

				const supRes = await client.execute({
					sql: "SELECT passage FROM assignment_prompt WHERE id = ?",
					args: [`ap-superseded-${id}`],
				});
				expect(supRes.rows[0]?.passage).toBe(expectedHtml);
			}
		} finally {
			client.close();
		}
	});

	test("achieves verifyStudyPackContentParity() === true after upgrading downgraded seeded study packs", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0115_study_pack_exercise_image_url.sql");
			await applyFile(
				client,
				"0129_study_pack_exercise_groups_and_provenance.sql",
			);
			await applyFile(client, "0149_slippery_adam_destine.sql");
			await seedStudyPacks(client);

			for (const id of TARGET_IDS) {
				await client.execute({
					sql: "UPDATE study_pack_exercise SET passage = ? WHERE id = ?",
					args: [OLD_PASSAGES[id], id],
				});
			}
			expect(await verifyStudyPackContentParity(client)).toBe(false);

			await applyFile(client, migration0113File());
			expect(await verifyStudyPackContentParity(client)).toBe(true);
		} finally {
			client.close();
		}
	});

	test("preserves teacher-edited, custom null-ref, non-grammar, SQLite wildcard-trap rows, and quiz_attempt snapshots", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0112_class_assignment_due_indexes.sql");
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");

			const teacherEditedPassage = "<p>Teacher customized guide for b13.</p>";
			await seedStudyPackExercise(client, {
				id: "sysex-foun-gt1-b13",
				passage: teacherEditedPassage,
				updatedAt: 700,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-edited",
				orgId: "org-1",
				passage: teacherEditedPassage,
				libraryRef: "library_exercise:sysex-foun-gt1-b13",
			});
			await seedAssignmentPrompt(client, {
				id: "ap-custom-null-ref",
				orgId: "org-1",
				passage: OLD_PASSAGES["sysex-foun-gt1-b13"],
				libraryRef: null,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-wrong-skill",
				orgId: "org-2",
				skill: "reading",
				passage: OLD_PASSAGES["sysex-foun-gt1-b13"],
				libraryRef: "library_exercise:sysex-foun-gt1-b13",
			});
			await seedAssignmentPrompt(client, {
				id: "ap-wildcard-trap",
				orgId: "org-1",
				passage: OLD_PASSAGES["sysex-foun-gt1-b13"],
				libraryRef: "libraryXexercise:sysex-foun-gt1-b13",
			});

			await client.execute({
				sql: "INSERT INTO student (id, org_id, name) VALUES ('stu-1', 'org-1', 'Student 1')",
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, skills) VALUES ('cls-1', 'org-1', 'Class 1', '[]')",
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES ('ca-1', 'org-1', 'cls-1', 'ap-edited', 'Assign 1', '2026-12-05')",
			});
			const frozenSnapshot = JSON.stringify({
				questions: [{ stem: "My name ____ Minh.", answer: "is" }],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot) VALUES ('qa-1', 'org-1', 'ca-1', 'stu-1', 'assignment', 'submitted', ?)",
				args: [frozenSnapshot],
			});

			await applyFile(client, migration0113File());

			const exRes = await client.execute(
				"SELECT passage, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(exRes.rows[0]?.passage).toBe(teacherEditedPassage);
			expect(Number(exRes.rows[0]?.updated_at)).toBe(700);

			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-edited'",
					)
				).rows[0]?.passage,
			).toBe(teacherEditedPassage);
			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-custom-null-ref'",
					)
				).rows[0]?.passage,
			).toBe(OLD_PASSAGES["sysex-foun-gt1-b13"]);
			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-wrong-skill'",
					)
				).rows[0]?.passage,
			).toBe(OLD_PASSAGES["sysex-foun-gt1-b13"]);
			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-wildcard-trap'",
					)
				).rows[0]?.passage,
			).toBe(OLD_PASSAGES["sysex-foun-gt1-b13"]);

			const qaRes = await client.execute(
				"SELECT questions_snapshot FROM quiz_attempt WHERE id = 'qa-1'",
			);
			expect(qaRes.rows[0]?.questions_snapshot).toBe(frozenSnapshot);
		} finally {
			client.close();
		}
	});

	test("is idempotent with updated_at sentinel, validates Drizzle journal/snapshot chain, and upgrades via Drizzle migrator", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as {
			entries: Array<{
				idx: number;
				when: number;
				tag: string;
				breakpoints: boolean;
			}>;
		};
		const entry112 = journal.entries.find((e) => e.idx === 112);
		const entry113 = journal.entries.find((e) => e.idx === 113);
		expect(entry112).toBeDefined();
		expect(entry113).toBeDefined();
		expect(entry113?.tag.startsWith("0113_")).toBe(true);
		expect(entry113?.breakpoints).toBe(true);
		expect(entry113?.when ?? 0).toBeGreaterThan(entry112?.when ?? 0);

		const snap112 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0112_snapshot.json`, "utf8"),
		) as { id: string };
		const snap113 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0113_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap113.prevId).toBe(snap112.id);
		expect(snap113.id.length).toBeGreaterThan(0);

		const expectedById = loadSeedPassages();

		// Idempotency sentinel + executeMultiple flat SQL check
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0112_class_assignment_due_indexes.sql");
			await seedOrg(client, "org-1");
			await seedStudyPackExercise(client, {
				id: "sysex-foun-gt1-b13",
				passage: OLD_PASSAGES["sysex-foun-gt1-b13"],
				updatedAt: 500,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-idem-b13",
				orgId: "org-1",
				passage: OLD_PASSAGES["sysex-foun-gt1-b13"],
				libraryRef: "library_exercise:sysex-foun-gt1-b13",
			});
			const rawMigrationSql = readFileSync(
				`${MIGRATIONS_DIR}/${migration0113File()}`,
				"utf8",
			);
			await client.executeMultiple(rawMigrationSql);
			const afterFirst = await client.execute(
				"SELECT passage, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(afterFirst.rows[0]?.passage).toBe(
				expectedById["sysex-foun-gt1-b13"],
			);
			expect(Number(afterFirst.rows[0]?.updated_at)).toBeGreaterThan(500);
			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-idem-b13'",
					)
				).rows[0]?.passage,
			).toBe(expectedById["sysex-foun-gt1-b13"]);

			await client.execute(
				"UPDATE study_pack_exercise SET updated_at = 1000 WHERE id = 'sysex-foun-gt1-b13'",
			);
			await client.executeMultiple(rawMigrationSql);
			const afterSecond = await client.execute(
				"SELECT passage, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(Number(afterSecond.rows[0]?.updated_at)).toBe(1000);
			expect(afterSecond.rows[0]?.passage).toBe(
				expectedById["sysex-foun-gt1-b13"],
			);
			expect(
				(
					await client.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-idem-b13'",
					)
				).rows[0]?.passage,
			).toBe(expectedById["sysex-foun-gt1-b13"]);
		} finally {
			client.close();
		}

		// Drizzle migrator upgrade 0112 -> 0113
		const drizzleClient = createClient({ url: "file::memory:" });
		try {
			await applyThrough(
				drizzleClient,
				"0112_class_assignment_due_indexes.sql",
			);
			await drizzleClient.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await drizzleClient.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["seeded-through-0112", entry112?.when ?? 0],
			});
			await seedOrg(drizzleClient, "org-1");
			await seedStudyPackExercise(drizzleClient, {
				id: "sysex-foun-gt1-b47",
				passage: OLD_PASSAGES["sysex-foun-gt1-b47"],
			});
			await seedAssignmentPrompt(drizzleClient, {
				id: "ap-drizzle",
				orgId: "org-1",
				passage: OLD_PASSAGES["sysex-foun-gt1-b47"],
				libraryRef: "library_exercise:sysex-foun-gt1-b47",
			});

			const db = drizzle(drizzleClient, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			expect(
				(
					await drizzleClient.execute(
						"SELECT passage FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b47'",
					)
				).rows[0]?.passage,
			).toBe(expectedById["sysex-foun-gt1-b47"]);
			expect(
				(
					await drizzleClient.execute(
						"SELECT passage FROM assignment_prompt WHERE id = 'ap-drizzle'",
					)
				).rows[0]?.passage,
			).toBe(expectedById["sysex-foun-gt1-b47"]);
		} finally {
			drizzleClient.close();
		}
	});
});
