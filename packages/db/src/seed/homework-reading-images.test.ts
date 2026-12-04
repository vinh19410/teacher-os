import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import { parseHomeworkBackfillArgs } from "../../scripts/backfill-homework-reading-images";
import * as schema from "../schema/index";
import {
	applyHomeworkReadingBackfillPlan,
	auditHomeworkReadingImages,
	buildHomeworkReadingBackfillPlan,
	createLibsqlStudyPackPromoteRunner,
	formatHomeworkPreimageBackup,
	formatHomeworkRollbackSql,
	loadHomeworkImageManifest,
	parseWebpDimensions,
} from "./homework-reading-images";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../migrations");
const SAMPLE_WEBP_PATH = resolve(
	import.meta.dirname,
	"../../../ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
);

async function setupSeededDb() {
	const client = createClient({ url: "file::memory:" });
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
	await client.execute({
		sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
		args: ["org-1", "Org 1"],
	});

	// 1. Eligible homework reading prompt missing imageUrl
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'p1', 'tfng', 'reading', 'p1', 'tfng', 'HW Solar Energy', '', '<p>Solar power text</p>', '', '[]', NULL, 'ready')",
		args: ["hw-1"],
	});
	// 2. Reading diagram (must be excluded)
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'p1', 'diagram', 'reading', 'p1', 'diagram', 'HW Diagram', '', '<p>Diagram text</p>', '', '[]', NULL, 'ready')",
		args: ["hw-diagram"],
	});
	// 3. System study-pack clone (must be excluded)
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'p3', 'mcq', 'reading', 'p3', 'mcq', 'Cloned Study Pack', '', '<p>Pack</p>', '', '[]', 'library_exercise:sysex-first-step-gt2-b03', 'ready')",
		args: ["hw-sysex"],
	});
	// 4. Homework already having custom imageUrl (must be excluded)
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'p2', 'mcq', 'reading', 'p2', 'mcq', 'HW Existing Image', '', '<p>Existing</p>', 'https://cdn.example.com/keep.webp', '[]', NULL, 'ready')",
		args: ["hw-existing"],
	});
	return client;
}

describe("homework-reading-images backfill pipeline", () => {
	it("parses 960x540 dimensions from real WebP and rejects malformed buffers", () => {
		const realWebp = new Uint8Array(readFileSync(SAMPLE_WEBP_PATH));
		expect(parseWebpDimensions(realWebp)).toEqual({ width: 960, height: 540 });
		expect(() =>
			parseWebpDimensions(new TextEncoder().encode("not a webp")),
		).toThrow();
	});

	it("audits only eligible missing homework reading prompts and redacts PII with --public-logs", async () => {
		const client = await setupSeededDb();
		try {
			const runner = createLibsqlStudyPackPromoteRunner(client);
			const full = await auditHomeworkReadingImages(runner);
			expect(full).toHaveLength(1);
			expect(full[0]?.id).toBe("hw-1");
			expect(full[0]?.orgId).toBe("org-1");
			expect(full[0]?.passage).toContain("Solar power");

			const publicSafe = await auditHomeworkReadingImages(runner, {
				publicLogs: true,
			});
			expect(publicSafe).toHaveLength(1);
			expect(publicSafe[0]?.orgId).toBeUndefined();
			expect(publicSafe[0]?.passage).toBeUndefined();
		} finally {
			client.close();
		}
	});

	it("builds dry-run plan, captures preimage + rollback SQL, uploads to R2, applies idempotently, and rolls back cleanly", async () => {
		const client = await setupSeededDb();
		const tmpDir = mkdtempSync(join(tmpdir(), "hw-backfill-test-"));
		try {
			const runner = createLibsqlStudyPackPromoteRunner(client);
			const manifestPath = join(tmpDir, "manifest.json");
			writeFileSync(
				manifestPath,
				JSON.stringify([
					{
						promptId: "hw-1",
						filename: "hw-solar-energy.webp",
						localPath: SAMPLE_WEBP_PATH,
						tier: "ai-generated",
					},
					{
						promptId: "hw-existing",
						filename: "hw-existing.webp",
						localPath: SAMPLE_WEBP_PATH,
					},
					{
						promptId: "hw-diagram",
						filename: "hw-diagram.webp",
						localPath: SAMPLE_WEBP_PATH,
					},
					{
						promptId: "hw-sysex",
						filename: "hw-sysex.webp",
						localPath: SAMPLE_WEBP_PATH,
					},
				]),
				"utf8",
			);

			const manifest = loadHomeworkImageManifest(manifestPath);
			const r2Store = new Map<string, Uint8Array>();
			const plan = await buildHomeworkReadingBackfillPlan({
				stage: "staging",
				runner,
				manifest,
				checkR2Object: async (key) => ({ exists: r2Store.has(key) }),
			});
			expect(plan.items).toHaveLength(1);
			expect(plan.items[0]?.promptId).toBe("hw-1");
			expect(plan.items[0]?.nextImageUrl).toBe(
				"/public/library-images/hw-solar-energy.webp",
			);
			expect(plan.items[0]?.needsR2Upload).toBe(true);
			expect(plan.skipped).toHaveLength(3);

			const preimageJson = JSON.parse(formatHomeworkPreimageBackup(plan)) as {
				prompts: Array<{ id: string; previousImageUrl: string }>;
			};
			expect(preimageJson.prompts[0]).toMatchObject({
				id: "hw-1",
				previousImageUrl: "",
			});
			const rollbackSql = formatHomeworkRollbackSql(plan);
			expect(rollbackSql).toContain(
				"UPDATE assignment_prompt SET image_url = '' WHERE id = 'hw-1'",
			);

			const backupDir = join(tmpDir, "backups");
			const result = await applyHomeworkReadingBackfillPlan({
				plan,
				runner,
				backupDir,
				uploadR2Object: async (key, bytes) => {
					r2Store.set(key, bytes);
				},
			});
			expect(result.uploadedR2Count).toBe(1);
			expect(result.updatedPromptCount).toBe(1);
			expect(r2Store.has("library-images/hw-solar-energy.webp")).toBe(true);

			const hw1After = await client.execute(
				"SELECT image_url FROM assignment_prompt WHERE id = 'hw-1'",
			);
			expect(hw1After.rows[0]?.image_url).toBe(
				"/public/library-images/hw-solar-energy.webp",
			);
			const existingAfter = await client.execute(
				"SELECT image_url FROM assignment_prompt WHERE id = 'hw-existing'",
			);
			expect(existingAfter.rows[0]?.image_url).toBe(
				"https://cdn.example.com/keep.webp",
			);

			// Idempotent second plan has 0 items to update
			const secondPlan = await buildHomeworkReadingBackfillPlan({
				stage: "staging",
				runner,
				manifest,
				checkR2Object: async (key) => ({ exists: r2Store.has(key) }),
			});
			expect(secondPlan.items).toHaveLength(0);

			// Rollback SQL restores hw-1 back to ''
			await client.execute(readFileSync(result.rollbackSqlPath, "utf8").trim());
			const rolledBack = await client.execute(
				"SELECT image_url FROM assignment_prompt WHERE id = 'hw-1'",
			);
			expect(rolledBack.rows[0]?.image_url).toBe("");
		} finally {
			client.close();
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("enforces --allow-prod and --confirm-prod prod safety gate on apply", () => {
		expect(() =>
			parseHomeworkBackfillArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
				"--manifest",
				"/tmp/m.json",
			]),
		).toThrow(/--allow-prod/);

		expect(() =>
			parseHomeworkBackfillArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
				"--allow-prod",
				"--confirm-prod",
				"staging",
				"--manifest",
				"/tmp/m.json",
			]),
		).toThrow(/--confirm-prod prod/);

		const ok = parseHomeworkBackfillArgs([
			"--d1",
			"--stage",
			"prod",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
			"--manifest",
			"/tmp/m.json",
		]);
		expect(ok.stage).toBe("prod");
		expect(ok.mode).toBe("apply");
		expect(ok.allowProd).toBe(true);
	});
});
