import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, it } from "vitest";
import {
	parseMigrateIeltsBridgeArgs,
	runMigrateIeltsBridgeCli,
} from "../../scripts/migrate-ielts-bridge-d1";
import * as schema from "../schema/index";
import {
	applyIeltsBridgeMigrationPlan,
	buildIeltsBridgeMigrationPlan,
	IELTS_BRIDGE_AUDIO_KEY_PREFIX,
	IELTS_BRIDGE_EXPECTED_EXERCISES,
	IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS,
	IELTS_BRIDGE_PACK_ID,
	loadIeltsBridgeSeedBundle,
	verifyIeltsBridgeMigration,
} from "./migrate-ielts-bridge";
import { createLibsqlStudyPackPromoteRunner } from "./promote-study-packs";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);

async function openMigratedDb(dir: string, name = "test.db") {
	const dbPath = join(dir, name);
	const client = createClient({ url: `file:${dbPath}` });
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
	return { dbPath, client };
}

describe("migrate-ielts-bridge-d1 safe migration pipeline (LMS-FB-23/25/27)", () => {
	const tmpDirs: string[] = [];

	afterEach(() => {
		for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("enforces strict CLI safety flags (--allow-prod --confirm-prod prod) and prints D1 Time Travel guidance", () => {
		expect(() => parseMigrateIeltsBridgeArgs([])).toThrow(
			"either --file <sqlite-path> or --d1",
		);
		expect(() => parseMigrateIeltsBridgeArgs(["--d1"])).toThrow(
			"requires --d1-stage staging or --allow-prod",
		);
		expect(() =>
			parseMigrateIeltsBridgeArgs(["--d1", "--mode", "apply", "--allow-prod"]),
		).toThrow("--allow-prod --confirm-prod prod");
		expect(() =>
			parseMigrateIeltsBridgeArgs([
				"--d1",
				"--mode",
				"apply",
				"--allow-prod",
				"--confirm-prod",
				"staging",
			]),
		).toThrow("--allow-prod --confirm-prod prod");
		expect(() =>
			parseMigrateIeltsBridgeArgs([
				"--d1",
				"--d1-stage",
				"staging",
				"--allow-prod",
			]),
		).toThrow("Cannot combine --allow-prod with --d1-stage");

		const validProdApply = parseMigrateIeltsBridgeArgs([
			"--d1",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
		]);
		expect(validProdApply.mode).toBe("apply");
		expect(validProdApply.allowProd).toBe(true);
		expect(validProdApply.confirmProd).toBe("prod");
	});

	it("loads clean 62-exercise IELTS Bridge seed bundle with 32/32 R2 audioKeys intact", () => {
		const seed = loadIeltsBridgeSeedBundle();
		expect(seed.packs).toHaveLength(1);
		expect(seed.packs[0]?.id).toBe(IELTS_BRIDGE_PACK_ID);
		expect(seed.exercises).toHaveLength(IELTS_BRIDGE_EXPECTED_EXERCISES);
		expect(seed.items).toHaveLength(IELTS_BRIDGE_EXPECTED_EXERCISES);

		const listeningAudioKeys = seed.exercises
			.filter((e) => e.skill === "listening")
			.map((e) => e.audioKey);
		expect(listeningAudioKeys).toHaveLength(
			IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS,
		);
		for (const key of listeningAudioKeys) {
			expect(key.startsWith(IELTS_BRIDGE_AUDIO_KEY_PREFIX)).toBe(true);
		}
	});

	it("preserves quiz_attempt.questions_snapshot, updates only 0-attempt prompts in-place, keeps 32/32 audioKeys, and is idempotent", async () => {
		const dir = mkdtempSync(join(tmpdir(), "migrate-ielts-bridge-"));
		tmpDirs.push(dir);
		const { dbPath, client } = await openMigratedDb(dir);

		const originalAttemptSnapshot = JSON.stringify([
			{
				stem: "Legacy Q1 stem before clean",
				opts: ["A", "B", "C", "D"],
				answer: "C",
				alts: "",
				type: "mcq",
			},
		]);

		try {
			// Seed pre-existing org, class, student, dirty b03 exercise, and two prompts (0-attempt vs attempted)
			await client.batch([
				"INSERT INTO organization (id, name) VALUES ('org-bridge-1', 'Bridge Test Org')",
				"INSERT INTO class (id, org_id, name, level, type, skills, mode, schedule, sessions_total, sessions_done, status, start_date, notes) VALUES ('cls-bridge-1', 'org-bridge-1', 'IELTS Bridge 01', '5.5', 'ielts', '[\"reading\",\"listening\"]', 'Online', '{\"days\":[1],\"start\":\"18:00\",\"end\":\"19:00\"}', 10, 0, 'active', '2026-11-01', '')",
				"INSERT INTO student (id, org_id, name, email, phone) VALUES ('stu-bridge-1', 'org-bridge-1', 'Nguyen Van A', 'a@test.local', '0901111111')",
				`INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, image_url, transcript, questions, option_bank, groups, note, status)
				 VALUES ('sysex-ielts-bridge-b03', 'reading', 'p3', 'mcq', 'Buổi 3 — Neuroaesthetics', '6.0', 'IELTS Bridge', 'Old intro', 'Dirty passage --> leaked answer explanation', '', NULL, '', '', '[{"stem":"Old Q","opts":["A","B"],"answer":"A","alts":""}]', '[]', '[]', '', 'ready')`,
				`INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, image_url, transcript, questions, option_bank, groups, note, status)
				 VALUES ('sysex-ielts-bridge-b04', 'listening', 's1', 'mcq_many', 'Buổi 4 — Joining the leisure club', '5.5', 'IELTS Bridge', 'Old intro', '', '', 'study-packs/first-step-gt2/sysex-first-step-gt2-b04.mp3', '', 'Old transcript', '[{"stem":"Questions 1 (lựa chọn 1/2)","opts":["A","B"],"answer":"A","alts":""}]', '[]', '[]', '', 'ready')`,
				// Unattempted prompt for b03 (should be updated in-place!)
				`INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, level, source, prompt, intro, passage, transcript, cue_topic, cue_points, audio_name, audio_url, image_url, questions, option_bank, groups, note, status, library_ref)
				 VALUES ('ap-b03-unattempted', 'org-bridge-1', 'task2', '', 'reading', 'p3', 'mcq', 'Buổi 3 — Neuroaesthetics', '6.0', 'IELTS Bridge', '', '', 'Old intro', 'Dirty passage --> leaked answer explanation', '', '', '', '', '', '', '[{"stem":"Old Q","opts":["A","B"],"answer":"A","alts":""}]', '[]', '[]', '', 'ready', 'library_exercise:sysex-ielts-bridge-b03')`,
				// Attempted prompt for b04 (MUST NOT BE TOUCHED!)
				`INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, level, source, prompt, intro, passage, transcript, cue_topic, cue_points, audio_name, audio_url, audio_key, image_url, questions, option_bank, groups, note, status, library_ref)
				 VALUES ('ap-b04-attempted', 'org-bridge-1', 'task2', '', 'listening', 's1', 'mcq_many', 'Buổi 4 — Joining the leisure club', '5.5', 'IELTS Bridge', '', '', 'Old intro', '', 'Old transcript', '', '', 'sysex-first-step-gt2-b04.mp3', '', 'study-packs/first-step-gt2/sysex-first-step-gt2-b04.mp3', '', '[{"stem":"Questions 1 (lựa chọn 1/2)","opts":["A","B"],"answer":"A","alts":""}]', '[]', '[]', '', 'ready', 'library_exercise:sysex-ielts-bridge-b04')`,
				"INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES ('ca-b04-attempted', 'org-bridge-1', 'cls-bridge-1', 'ap-b04-attempted', 'Buổi 4 — Joining the leisure club', '2026-11-15')",
				{
					sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, answers) VALUES (?, ?, ?, ?, 'assignment', 'submitted', ?, ?)",
					args: [
						"qa-b04-1",
						"org-bridge-1",
						"ca-b04-attempted",
						"stu-bridge-1",
						originalAttemptSnapshot,
						'{"0":"A"}',
					],
				},
			]);

			// 1. Dry-run CLI makes ZERO writes
			let dryStdout = "";
			await runMigrateIeltsBridgeCli(["--file", dbPath, "--mode", "dry-run"], {
				writeStdout: (chunk) => {
					dryStdout += chunk;
				},
			});
			expect(dryStdout).toContain("DRY-RUN complete");
			expect(dryStdout).toContain("updateInPlace(0-attempt)=1");
			expect(dryStdout).toContain("skippedWithAttempts(protected)=1");
			const dryCheck = await client.execute(
				"SELECT passage FROM study_pack_exercise WHERE id = 'sysex-ielts-bridge-b03'",
			);
			expect(String(dryCheck.rows[0]?.passage)).toContain("-->");

			// 2. Apply CLI updates 62 exercises, refreshes 0-attempt prompt, leaves attempted prompt & snapshot untouched
			const dumpPrefix = join(dir, "bridge-backup");
			let applyStdout = "";
			await runMigrateIeltsBridgeCli(
				["--file", dbPath, "--mode", "apply", "--dump", dumpPrefix],
				{
					writeStdout: (chunk) => {
						applyStdout += chunk;
					},
				},
			);
			expect(applyStdout).toContain(
				"Verify: ok=true, pack=1/1, exercises=62/62, items=62/62, r2AudioKeys=32/32",
			);
			expect(existsSync(`${dumpPrefix}-preimage.json`)).toBe(true);
			expect(existsSync(`${dumpPrefix}-rollback.sql`)).toBe(true);
			expect(readFileSync(`${dumpPrefix}-rollback.sql`, "utf8")).toContain(
				"quiz_attempt / quiz_attempt.questions_snapshot is NEVER modified",
			);

			// Unattempted b03 prompt was refreshed in-place with clean passage & 4 IELTS groups
			const unattemptedPrompt = await client.execute(
				"SELECT passage, groups FROM assignment_prompt WHERE id = 'ap-b03-unattempted'",
			);
			expect(String(unattemptedPrompt.rows[0]?.passage)).not.toContain("-->");
			expect(
				JSON.parse(String(unattemptedPrompt.rows[0]?.groups ?? "[]")),
			).toHaveLength(4);

			// Attempted b04 prompt was NOT modified (keeps legacy questions & groups='[]')
			const attemptedPrompt = await client.execute(
				"SELECT questions, groups, audio_key FROM assignment_prompt WHERE id = 'ap-b04-attempted'",
			);
			expect(String(attemptedPrompt.rows[0]?.questions)).toContain(
				"lựa chọn 1/2",
			);
			expect(String(attemptedPrompt.rows[0]?.groups)).toBe("[]");
			expect(String(attemptedPrompt.rows[0]?.audio_key)).toBe(
				"study-packs/first-step-gt2/sysex-first-step-gt2-b04.mp3",
			);

			// Student quiz_attempt.questions_snapshot is 100% BYTE-IDENTICAL
			const attemptRow = await client.execute(
				"SELECT questions_snapshot, answers, status FROM quiz_attempt WHERE id = 'qa-b04-1'",
			);
			expect(String(attemptRow.rows[0]?.questions_snapshot)).toBe(
				originalAttemptSnapshot,
			);
			expect(String(attemptRow.rows[0]?.answers)).toBe('{"0":"A"}');
			expect(String(attemptRow.rows[0]?.status)).toBe("submitted");

			// 3. Re-running plan after apply reports 0 updates (idempotent)
			const runner = createLibsqlStudyPackPromoteRunner(client);
			const secondPlan = await buildIeltsBridgeMigrationPlan(runner);
			expect(secondPlan.diff.packAction).toBe("unchanged");
			expect(secondPlan.diff.exercises.toUpdate).toBe(0);
			expect(secondPlan.diff.exercises.unchanged).toBe(62);
			expect(secondPlan.diff.prompts.toUpdateInPlace).toBe(0);
			expect(secondPlan.diff.prompts.alreadySynced).toBe(1);
			expect(secondPlan.diff.prompts.skippedWithAttempts).toBe(1);

			// Single-use guard check
			await applyIeltsBridgeMigrationPlan(runner, secondPlan);
			const verifyRes = await verifyIeltsBridgeMigration(runner, secondPlan);
			expect(verifyRes.ok).toBe(true);
			await expect(
				applyIeltsBridgeMigrationPlan(runner, secondPlan),
			).rejects.toThrow("already been applied");
		} finally {
			client.close();
		}
	}, 30_000);

	it("fails closed if an existing DB row has a mismatched R2 audio_key", async () => {
		const dir = mkdtempSync(join(tmpdir(), "migrate-ielts-bridge-audio-"));
		tmpDirs.push(dir);
		const { client } = await openMigratedDb(dir);

		try {
			await client.execute(
				`INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, image_url, transcript, questions, option_bank, groups, note, status)
				 VALUES ('sysex-ielts-bridge-b02', 'listening', 's4', 'notes', 'B02', '5.5', 'IELTS Bridge', '', '', '', 'study-packs/other-bucket/custom-audio.mp3', '', '', '[]', '[]', '[]', '', 'ready')`,
			);
			const runner = createLibsqlStudyPackPromoteRunner(client);
			await expect(buildIeltsBridgeMigrationPlan(runner)).rejects.toThrow(
				"refusing to alter existing R2 audio_key",
			);
		} finally {
			client.close();
		}
	});
});
