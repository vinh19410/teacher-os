import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { createClient } from "@libsql/client";
import { describe, expect, test } from "vitest";
import {
	parseArgs,
	runSeedWiktionaryViCli,
} from "../../scripts/seed-wiktionary-vi";
import {
	CANONICAL_VERIFY_WORDS,
	createD1RestWiktionaryRunner,
	createLibsqlWiktionaryRunner,
	ensureWiktionaryViSeeded,
	extractWiktionaryViEntries,
	loadWiktionaryViSeedData,
	type WiktionaryViDataset,
} from "./wiktionary-vi";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);
const SNAPSHOT_DIR = fileURLToPath(
	new URL("../../seed-data/wiktionary-vi", import.meta.url).href,
);

async function applyDictionaryViMigration(
	client: ReturnType<typeof createClient>,
): Promise<void> {
	const sql = readFileSync(
		join(MIGRATIONS_DIR, "0133_dictionary_vi_entries.sql"),
		"utf8",
	);
	for (const part of sql.split("--> statement-breakpoint")) {
		const stmt = part.trim();
		if (stmt) await client.execute(stmt);
	}
}

describe("wiktionary-vi ETL & seed pipeline", () => {
	test("extractWiktionaryViEntries normalizes, merges POS, ranks non-archaic senses, and strips third-party audio URLs", async () => {
		const jsonlLines = [
			// Non-English entry should be skipped
			JSON.stringify({
				lang_code: "fr",
				word: "create",
				pos: "verb",
				senses: [{ glosses: ["Tạo (sai ngôn ngữ)"] }],
			}),
			// Invalid normalized words should be skipped
			JSON.stringify({
				lang_code: "en",
				word: "two words",
				pos: "noun",
				senses: [{ glosses: ["Cụm nhiều từ"] }],
			}),
			JSON.stringify({
				lang_code: "en",
				word: "hello123",
				pos: "noun",
				senses: [{ glosses: ["Có chữ số"] }],
			}),
			// Multi-line verb entry with archaic/slang demotion, IPA selection, and third-party audio fields
			JSON.stringify({
				lang_code: "en",
				word: "Create",
				pos: "verb",
				sounds: [
					{ ipa: "krē-ātʹ" },
					{ ipa: "[kɹiˈeɪt]" },
					{
						ipa: "/kɹiˈeɪt/",
						audio: "en-us-create.ogg",
						mp3_url: "https://upload.wikimedia.org/evil/create.mp3",
						ogg_url: "https://commons.wikimedia.org/evil/create.ogg",
						wav_url: "https://commons.wikimedia.org/evil/create.wav",
					},
				],
				senses: [
					{
						tags: ["archaic"],
						glosses: ["Nghĩa cổ không ưu tiên."],
					},
					{
						glosses: ["Gốc", "Tạo ra, sáng tạo. [từ thế kỷ XIV]"],
						examples: [
							{
								text: "Artists create new worlds.",
								translation: "Nghệ sĩ sáng tạo ra những thế giới mới.",
							},
						],
					},
				],
			}),
			// Second line for same word + same POS merges cleanly
			JSON.stringify({
				lang_code: "en",
				word: "create",
				pos: "verb",
				senses: [
					{ glosses: ["Tạo ra, sáng tạo."] }, // duplicate (deduped)
					{
						glosses: ["Gây ra, làm nảy sinh."],
						examples: [{ text: "Create a problem." }], // EN-only example kept on definition
					},
				],
			}),
			// Noun meaning for same word (should appear after verb)
			JSON.stringify({
				lang_code: "en",
				word: "create",
				pos: "noun",
				senses: [{ glosses: ["Vật được tạo ra."] }],
			}),
			// Bare IPA wrapped cleanly
			JSON.stringify({
				lang_code: "en",
				word: "ephemeral",
				pos: "adj",
				sounds: [{ ipa: "ɪ.ˈfɛm.rəl" }],
				senses: [{ glosses: ["Phù du, chóng tàn."] }],
			}),
		];

		const result = await extractWiktionaryViEntries(jsonlLines);
		expect(result.entries.map((e) => e.word)).toEqual(["create", "ephemeral"]);
		expect(result.sourceVersion).toMatch(/^kaikki-vi-[0-9a-f]{12}$/);

		const createEntry = result.entries[0];
		expect(createEntry?.phonetic).toBe("/kɹiˈeɪt/");
		expect(createEntry?.translation).toBe("Tạo ra, sáng tạo.");
		expect(createEntry?.payload.meanings.map((m) => m.partOfSpeech)).toEqual([
			"verb",
			"noun",
		]);
		expect(
			createEntry?.payload.meanings[0]?.definitions.map((d) => d.definition),
		).toEqual([
			"Tạo ra, sáng tạo.",
			"Gây ra, làm nảy sinh.",
			"Nghĩa cổ không ưu tiên.",
		]);
		// Bilingual example appears in payload.examples and is NOT duplicated into definition.example
		expect(createEntry?.payload.examples).toEqual([
			{
				en: "Artists create new worlds.",
				vi: "Nghệ sĩ sáng tạo ra những thế giới mới.",
			},
		]);
		expect(
			createEntry?.payload.meanings[0]?.definitions[0]?.example,
		).toBeUndefined();
		// Monolingual example stays on definition.example
		expect(createEntry?.payload.meanings[0]?.definitions[1]?.example).toBe(
			"Create a problem.",
		);

		const ephemeralEntry = result.entries[1];
		expect(ephemeralEntry?.phonetic).toBe("/ɪ.ˈfɛm.rəl/");
		expect(ephemeralEntry?.payload.meanings[0]?.partOfSpeech).toBe("adjective");

		// Security: zero third-party URLs anywhere in serialized entries
		const serialized = JSON.stringify(result.entries);
		expect(serialized).not.toMatch(/https?:\/\//i);
		expect(serialized).not.toContain("mp3_url");
		expect(serialized).not.toContain("ogg_url");
	});

	test("loadWiktionaryViSeedData loads committed Kaikki snapshot with verified SHA-256 and zero third-party URLs", () => {
		expect(existsSync(join(SNAPSHOT_DIR, "manifest.json"))).toBe(true);
		expect(existsSync(join(SNAPSHOT_DIR, "entries.ndjson.gz"))).toBe(true);

		const rawNdjson = new TextDecoder().decode(
			gunzipSync(readFileSync(join(SNAPSHOT_DIR, "entries.ndjson.gz"))),
		);
		expect(rawNdjson).not.toMatch(
			/https?:\/\/[^\s"]+\.(mp3|ogg|wav|m4a|opus)/i,
		);
		expect(rawNdjson).not.toMatch(
			/upload\.wikimedia\.org|commons\.wikimedia\.org/i,
		);

		const dataset = loadWiktionaryViSeedData(SNAPSHOT_DIR);
		expect(dataset.manifest.source).toBe("kaikki-vi");
		expect(dataset.manifest.license).toBe("CC BY-SA 4.0");
		expect(dataset.entries.length).toBeGreaterThan(100_000);
		expect(dataset.entries.length).toBe(dataset.manifest.entryCount);

		const byWord = new Map(dataset.entries.map((e) => [e.word, e]));
		for (const canonical of CANONICAL_VERIFY_WORDS) {
			const hit = byWord.get(canonical);
			expect(hit, `Missing canonical word "${canonical}"`).toBeDefined();
			expect(hit?.translation.trim().length).toBeGreaterThan(0);
			expect(hit?.payload.meanings.length).toBeGreaterThan(0);
		}
	}, 20_000);

	test("ensureWiktionaryViSeeded is idempotent, honors --if-needed, --verify, and --prune on libsql", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await applyDictionaryViMigration(client);
			const runner = createLibsqlWiktionaryRunner(client);

			const datasetV1: WiktionaryViDataset = {
				manifest: {
					source: "kaikki-vi",
					license: "CC BY-SA 4.0",
					sourceUrl:
						"https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz",
					generatedAt: "2026-12-13T00:00:00.000Z",
					entryCount: 2,
					sha256: "a".repeat(64),
					sourceVersion: "kaikki-vi-aaaaaaaaaaaa",
				},
				entries: [
					{
						word: "create",
						phonetic: "/kɹiˈeɪt/",
						translation: "Tạo ra.",
						payload: {
							meanings: [
								{
									partOfSpeech: "verb",
									definitions: [{ definition: "Tạo ra." }],
								},
							],
							examples: [],
						},
					},
					{
						word: "obsoleteword",
						phonetic: null,
						translation: "Từ cũ.",
						payload: {
							meanings: [
								{
									partOfSpeech: "noun",
									definitions: [{ definition: "Từ cũ." }],
								},
							],
							examples: [],
						},
					},
				],
			};

			const first = await ensureWiktionaryViSeeded(runner, {
				dataset: datasetV1,
				verify: true,
				updatedAtMs: 1_700_000_000_000,
			});
			expect(first.seeded).toBe(true);
			expect(first.verification?.ok).toBe(true);

			// Second run with ifNeeded=true skips upsert completely
			const second = await ensureWiktionaryViSeeded(runner, {
				dataset: datasetV1,
				ifNeeded: true,
				verify: true,
			});
			expect(second.seeded).toBe(false);
			expect(second.statementsExecuted).toBe(0);
			expect(second.verification?.ok).toBe(true);

			// Upgrade to V2 with prune=true removes obsoleteword
			const [firstEntry] = datasetV1.entries;
			if (!firstEntry) throw new Error("missing first fixture entry");
			const datasetV2: WiktionaryViDataset = {
				manifest: {
					...datasetV1.manifest,
					entryCount: 1,
					sourceVersion: "kaikki-vi-bbbbbbbbbbbb",
				},
				entries: [firstEntry],
			};
			const third = await ensureWiktionaryViSeeded(runner, {
				dataset: datasetV2,
				prune: true,
				verify: true,
				updatedAtMs: 1_700_000_100_000,
			});
			expect(third.seeded).toBe(true);
			expect(third.verification?.ok).toBe(true);
			expect(third.verification?.actualCount).toBe(1);
		} finally {
			client.close();
		}
	});

	test("seed-wiktionary-vi CLI parseArgs enforces prod safety gates", () => {
		expect(() => parseArgs(["--d1"])).toThrow(/--d1-stage/);
		expect(() =>
			parseArgs(["--file", "local.sqlite", "--if-needed", "--prune"]),
		).toThrow(/Cannot combine/);

		const prodDefault = parseArgs(["--d1", "--d1-stage", "prod"]);
		expect(prodDefault.mode).toBe("dry-run");

		expect(() =>
			parseArgs(["--d1", "--d1-stage", "prod", "--mode", "apply"]),
		).toThrow(/--allow-prod/);
		expect(() =>
			parseArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"apply",
				"--allow-prod",
			]),
		).toThrow(/--confirm-prod prod/);
		expect(() =>
			parseArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"apply",
				"--allow-prod",
				"--confirm-prod",
				"staging",
			]),
		).toThrow(/--confirm-prod prod/);

		const validProd = parseArgs([
			"--d1",
			"--d1-stage",
			"prod",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
			"--if-needed",
			"--verify",
			"--public-logs",
		]);
		expect(validProd.mode).toBe("apply");
		expect(validProd.publicLogs).toBe(true);
	});

	test("runSeedWiktionaryViCli executes read-only dry-run, masks dbId, and redacts DB names/UUIDs in --public-logs errors", async () => {
		const fixtureDataset: WiktionaryViDataset = {
			manifest: {
				source: "kaikki-vi",
				license: "CC BY-SA 4.0",
				sourceUrl:
					"https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz",
				generatedAt: "2026-12-13T00:00:00.000Z",
				entryCount: 1,
				sha256: "c".repeat(64),
				sourceVersion: "kaikki-vi-cccccccccccc",
			},
			entries: [
				{
					word: "create",
					phonetic: "/kɹiˈeɪt/",
					translation: "Tạo ra.",
					payload: {
						meanings: [
							{
								partOfSpeech: "verb",
								definitions: [{ definition: "Tạo ra." }],
							},
						],
						examples: [],
					},
				},
			],
		};

		const prodDbId = "11111111-2222-3333-4444-555555555555";
		const prodDbName = "teacher-os-database-prod-abcdefghijklmnop";
		const sqlQueries: string[] = [];
		const stdoutChunks: string[] = [];

		const dryRunFetch: typeof fetch = async (input, init) => {
			const url = String(input);
			if (url.includes("/d1/database?")) {
				return new Response(
					JSON.stringify({
						success: true,
						result: [{ uuid: prodDbId, name: prodDbName }],
						result_info: { total_pages: 1 },
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			const body = JSON.parse(String(init?.body ?? "{}")) as { sql?: string };
			const sql = body.sql ?? "";
			sqlQueries.push(sql);
			if (sql.includes("'organization'")) {
				return new Response(
					JSON.stringify({
						success: true,
						result: [
							{
								success: true,
								results: [
									{ name: "organization" },
									{ name: "vocab_group" },
									{ name: "vocab_deck" },
									{ name: "vocab_word" },
								],
							},
						],
					}),
					{ status: 200 },
				);
			}
			if (sql.includes("name='dictionary_vi_entry'")) {
				return new Response(
					JSON.stringify({
						success: true,
						result: [
							{ success: true, results: [{ name: "dictionary_vi_entry" }] },
						],
					}),
					{ status: 200 },
				);
			}
			if (sql.includes("COUNT(*)")) {
				return new Response(
					JSON.stringify({
						success: true,
						result: [
							{
								success: true,
								results: [
									{
										cnt: 1,
										min_ver: "kaikki-vi-cccccccccccc",
										max_ver: "kaikki-vi-cccccccccccc",
									},
								],
							},
						],
					}),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					result: [
						{
							success: true,
							results: [
								{
									word: "create",
									translation: "Tạo ra.",
									payload_json: JSON.stringify(
										fixtureDataset.entries[0]?.payload,
									),
									source_version: "kaikki-vi-cccccccccccc",
								},
							],
						},
					],
				}),
				{ status: 200 },
			);
		};

		await runSeedWiktionaryViCli(
			["--d1", "--d1-stage", "prod", "--public-logs"],
			{
				env: {
					CLOUDFLARE_ACCOUNT_ID: "cf-acct-secret-id",
					CLOUDFLARE_API_TOKEN: "cf-api-secret-token",
					GITHUB_ACTIONS: "true",
				},
				fetchImpl: dryRunFetch,
				writeStdout: (chunk) => stdoutChunks.push(chunk),
				dataset: fixtureDataset,
			},
		);

		const stdoutText = stdoutChunks.join("");
		expect(stdoutText).toContain(`::add-mask::${prodDbId}`);
		expect(stdoutText).toContain("DRY-RUN on d1:prod:");
		expect(stdoutText).not.toContain(prodDbName);
		expect(
			sqlQueries.every((q) => q.trimStart().toUpperCase().startsWith("SELECT")),
		).toBe(true);

		// Error path in resolveVocabD1Database with --public-logs must redact DB names, UUIDs, accountId & token
		const secondProdId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
		const secondProdName = "teacher-os-database-prod-zzzzzzzzzzzzzzzz";
		const multiDbFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					result: [
						{ uuid: prodDbId, name: prodDbName },
						{ uuid: secondProdId, name: secondProdName },
					],
					result_info: { total_pages: 1 },
				}),
				{ status: 200 },
			);

		let caughtMessage = "";
		try {
			await runSeedWiktionaryViCli(
				["--d1", "--d1-stage", "prod", "--public-logs"],
				{
					env: {
						CLOUDFLARE_ACCOUNT_ID: "cf-acct-secret-id",
						CLOUDFLARE_API_TOKEN: "cf-api-secret-token",
					},
					fetchImpl: multiDbFetch,
					writeStdout: () => {},
					dataset: fixtureDataset,
				},
			);
		} catch (err) {
			caughtMessage = err instanceof Error ? err.message : String(err);
		}
		expect(caughtMessage).toContain("[REDACTED_DB]");
		expect(caughtMessage).not.toContain(prodDbName);
		expect(caughtMessage).not.toContain(secondProdName);
		expect(caughtMessage).not.toContain(prodDbId);
		expect(caughtMessage).not.toContain(secondProdId);
		expect(caughtMessage).not.toContain("cf-acct-secret-id");
		expect(caughtMessage).not.toContain("cf-api-secret-token");

		// Missing dictionary_vi_entry table on local SQLite fails cleanly
		const tempDir = mkdtempSync(join(tmpdir(), "wikt-cli-test-"));
		const sqlitePath = join(tempDir, "empty.sqlite");
		try {
			const c = createClient({ url: `file:${sqlitePath}` });
			await c.execute("CREATE TABLE other (id TEXT PRIMARY KEY)");
			c.close();
			await expect(
				runSeedWiktionaryViCli(["--file", sqlitePath], {
					writeStdout: () => {},
					dataset: fixtureDataset,
				}),
			).rejects.toThrow(/migration 0133 not applied/);
		} finally {
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	test("createD1RestWiktionaryRunner retries transient 429/503 and fails immediately on 403", async () => {
		let retryCalls = 0;
		const retryRunner = createD1RestWiktionaryRunner({
			accountId: "acct-1",
			databaseId: "db-1111",
			apiToken: "token-secret-xyz",
			retryDelayMs: 0,
			fetchImpl: async () => {
				retryCalls += 1;
				if (retryCalls <= 2) {
					return new Response(
						JSON.stringify({
							success: false,
							errors: [{ message: "rate limited" }],
						}),
						{ status: 429 },
					);
				}
				if (retryCalls === 3) {
					return new Response(
						JSON.stringify({
							success: false,
							errors: [{ message: "upstream busy" }],
						}),
						{ status: 503 },
					);
				}
				return new Response(
					JSON.stringify({
						success: true,
						result: [{ success: true, results: [{ ok: 1 }] }],
					}),
					{ status: 200 },
				);
			},
		});

		const rows = await retryRunner.queryRows("SELECT 1 AS ok;");
		expect(rows).toEqual([{ ok: 1 }]);
		expect(retryCalls).toBe(4);

		let forbiddenCalls = 0;
		const forbiddenRunner = createD1RestWiktionaryRunner({
			accountId: "acct-1",
			databaseId: "db-1111",
			apiToken: "token-secret-xyz",
			retryDelayMs: 0,
			fetchImpl: async () => {
				forbiddenCalls += 1;
				return new Response(
					JSON.stringify({
						success: false,
						errors: [{ message: "forbidden for token-secret-xyz on db-1111" }],
					}),
					{ status: 403 },
				);
			},
		});

		let forbiddenMsg = "";
		try {
			await forbiddenRunner.queryRows("SELECT 1;");
		} catch (err) {
			forbiddenMsg = err instanceof Error ? err.message : String(err);
		}
		expect(forbiddenCalls).toBe(1);
		expect(forbiddenMsg).toContain("403");
		expect(forbiddenMsg).not.toContain("token-secret-xyz");
		expect(forbiddenMsg).not.toContain("db-1111");
	});
});
