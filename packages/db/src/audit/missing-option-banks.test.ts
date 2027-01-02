import {
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	parseRepairOptionBanksArgs,
	runRepairOptionBanksCli,
} from "../../scripts/repair-missing-option-banks";
import { createLibsqlVocabPromoteRunner } from "../seed/promote-vocab";
import {
	auditMissingOptionBanks,
	classifyMissingBank,
	countAssignedLibraryMissing,
	countAssignedOrgMissing,
	formatMissingBankAudit,
	type OptionBankSqlRunner,
	parseSyncLibraryRefs,
	promptRef,
} from "./missing-option-banks";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);
const TITLE = "W7 · Public Libraries (Matching Headings)";
const PASSAGE = "Secret passage text";
const HEADINGS = ["Funding", "Meaning of the word", "Opening hours"];

const q = (answer: string, type?: string, opts?: string[]) => ({
	stem: `Stem ${answer}`,
	answer,
	alts: "",
	...(type ? { type } : {}),
	opts: opts ?? null,
});
const row = (
	type: string,
	questions: unknown[],
	optionBank: unknown[] = [],
	extra: { skill?: string; groups?: unknown[] } = {},
) => ({
	skill: extra.skill ?? "reading",
	type,
	questions: JSON.stringify(questions),
	optionBank: JSON.stringify(optionBank),
	groups: JSON.stringify(extra.groups ?? []),
});
const group = (
	type: string,
	startIndex: number,
	count: number,
	optionBank: string[] = [],
) => ({ id: `g${startIndex}`, type, startIndex, count, optionBank });

describe("classifyMissingBank", () => {
	it.each([
		["headings bank rỗng", row("headings", [q("ii"), q("i")]), "empty_bank"],
		[
			"đề trộn có câu matching",
			row("ynng", [q("YES"), q("B", "features")]),
			"empty_bank",
		],
		[
			"dạng matching chỉ có ở thư viện",
			row("match_names", [q("A")]),
			"empty_bank",
		],
		[
			"đáp án không phải nhãn (đề import sai dạng)",
			row("headings", [q("TRUE"), q("FALSE")]),
			"unlabelled_answers",
		],
		[
			"bank headings chỉ có nhãn La Mã",
			row("headings", [q("ii")], ["i", "ii", "iii"]),
			"placeholder_bank",
		],
		[
			"bank features chỉ có nhãn chữ cái",
			row("features", [q("A")], ["A", "B", "C"]),
			"placeholder_bank",
		],
		[
			"reading/summary có bank placeholder",
			row("summary", [q("A")], ["A", "B", "C"], { skill: "reading" }),
			"placeholder_bank",
		],
		[
			"listening/flow có đáp án vượt bank",
			row("flow", [q("D")], ["First", "Second"], { skill: "listening" }),
			"invalid_bank",
		],
		["đáp án vượt bank", row("headings", [q("v")], HEADINGS), "invalid_bank"],
		[
			"nhóm matching thiếu bank dù bank cấp đề có sẵn",
			row("tfng", [q("TRUE"), q("ii")], HEADINGS, {
				groups: [group("tfng", 0, 1), group("headings", 1, 1)],
			}),
			"group_empty_bank",
		],
	])("%s", (_name, input, expected) => {
		expect(classifyMissingBank(input)).toBe(expected);
	});

	it.each([
		["headings đủ bank", row("headings", [q("ii")], HEADINGS)],
		["tfng không cần bank", row("tfng", [q("TRUE")])],
		["summary không bank", row("summary", [q("water")])],
		["info dùng nhãn đoạn văn", row("info", [q("B")], ["A", "B", "C"])],
		[
			"features dùng lại lựa chọn, nhiều câu hơn lựa chọn",
			row("features", [q("A"), q("A"), q("B")], ["Darwin", "Brunel"]),
		],
		[
			"bank thư viện hơn 8 mục",
			row(
				"headings",
				[q("x")],
				Array.from({ length: 10 }, (_, i) => `Heading ${i}`),
			),
		],
		[
			"nhóm có bank riêng, bank cấp đề rỗng",
			row("headings", [q("ii")], [], {
				groups: [group("headings", 0, 1, HEADINGS)],
			}),
		],
		[
			"nhóm mà từng câu tự có lựa chọn",
			row("features", [q("A", undefined, ["Darwin", "Brunel"])], [], {
				groups: [group("features", 0, 1)],
			}),
		],
		["đề không có câu hỏi", row("headings", [])],
	])("bỏ qua: %s", (_name, input) => {
		expect(classifyMissingBank(input)).toBeNull();
	});
});

describe("audit và nạp bank trên SQLite", () => {
	let client: Client;
	let db: LibSQLDatabase<typeof schema>;
	let runner: OptionBankSqlRunner;

	const prompt = (
		id: string,
		overrides: Partial<typeof schema.assignmentPrompt.$inferInsert> = {},
	) => ({
		id,
		orgId: "org-secret",
		task: "task2",
		genre: "",
		skill: "reading",
		part: "p2",
		type: "headings",
		title: TITLE,
		prompt: "",
		passage: PASSAGE,
		questions: JSON.stringify([q("ii"), q("i")]),
		status: "ready",
		...overrides,
	});
	const bankOf = async (id: string) => {
		const [stored] = await db
			.select({ optionBank: schema.assignmentPrompt.optionBank })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, id));
		return stored?.optionBank;
	};
	const cli = async (
		mode: string,
		banks: unknown,
		using: OptionBankSqlRunner = runner,
	) => {
		let out = "";
		await runRepairOptionBanksCli(["--file", "unused.db", "--mode", mode], {
			runner: using,
			env: { OPTION_BANKS_JSON: JSON.stringify(banks) },
			writeStdout: (chunk) => {
				out += chunk;
			},
		});
		return out;
	};
	const refOf = async (id: string) => {
		const audit = await auditMissingOptionBanks(runner);
		const finding = audit.findings.find((item) => item.id === id);
		if (!finding) throw new Error(`no finding for ${id}`);
		return finding.ref;
	};
	const entryFor = async (id: string, title = TITLE) => ({
		title,
		ref: await refOf(id),
		optionBank: HEADINGS,
	});

	beforeEach(async () => {
		client = createClient({ url: ":memory:" });
		db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		runner = createLibsqlVocabPromoteRunner(client);
		await db
			.insert(schema.organization)
			.values({ id: "org-secret", name: "Org" });
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-secret",
			name: "Class",
			level: "IELTS",
			mode: "Online",
			schedule: "",
			sessionsDone: 0,
			sessionsTotal: 1,
			status: "active",
		});
		await db.insert(schema.student).values(
			["st-1", "st-2"].map((id) => ({
				id,
				orgId: "org-secret",
				name: id,
				email: `${id}@test.local`,
				phone: "",
			})),
		);
		await db.insert(schema.assignmentPrompt).values([
			prompt("p-missing"),
			prompt("p-ok", { title: "OK", optionBank: JSON.stringify(HEADINGS) }),
			prompt("p-clone", {
				title: "Clone",
				libraryRef: "library_exercise:sysex-1",
			}),
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-1",
			orgId: "org-secret",
			classId: "cls-1",
			promptId: "p-missing",
			title: TITLE,
			due: "2026-12-22",
		});
		await db.insert(schema.quizAttempt).values([
			{
				id: "qa-1",
				orgId: "org-secret",
				assignmentId: "ca-1",
				studentId: "st-1",
				questionsSnapshot: "[]",
			},
			{
				id: "qa-2",
				orgId: "org-secret",
				assignmentId: "ca-1",
				studentId: "st-2",
				questionsSnapshot: "[]",
				status: "submitted",
			},
		]);
		await db.insert(schema.libraryExercise).values({
			id: "sysex-1",
			skill: "reading",
			type: "headings",
			title: "System exercise",
			questions: JSON.stringify([q("i")]),
			status: "ready",
		});
	});
	afterEach(() => client.close());

	it("liệt kê đúng đề thiếu, số lượt làm và khả năng sửa", async () => {
		const audit = await auditMissingOptionBanks(runner);
		expect(audit.scanned).toEqual({
			assignment_prompt: 3,
			study_pack_exercise: 1,
			library_test_part: 0,
		});
		expect(
			audit.findings.map((item) => [item.id, item.origin, item.repairable]),
		).toEqual([
			["p-clone", "library_clone", false],
			["p-missing", "org", true],
			["sysex-1", "system", false],
		]);
		expect(audit.findings[1]).toMatchObject({
			assignedCount: 1,
			inProgressCount: 1,
			submittedCount: 1,
		});
		expect(countAssignedOrgMissing(audit)).toBe(1);
	});

	it("quét hết khi số đề vượt một trang", async () => {
		await db
			.insert(schema.assignmentPrompt)
			.values(
				Array.from({ length: 205 }, (_, i) =>
					prompt(`bulk-${String(i).padStart(3, "0")}`),
				),
			);
		const audit = await auditMissingOptionBanks(runner);
		expect(audit.scanned.assignment_prompt).toBe(208);
		expect(
			audit.findings.filter((item) => item.id.startsWith("bulk-")),
		).toHaveLength(205);
	});

	it("báo cáo không lộ org, id, bài đọc; tiêu đề chỉ in khi yêu cầu", async () => {
		const audit = await auditMissingOptionBanks(runner);
		const hidden = formatMissingBankAudit(audit, { showTitles: false });
		for (const secret of ["org-secret", "p-missing", PASSAGE, "Public Libr"]) {
			expect(hidden).not.toContain(secret);
		}
		expect(formatMissingBankAudit(audit, { showTitles: true })).toContain(
			TITLE,
		);
	});

	it("chỉ báo sửa được khi có bank hợp lệ cho đề", async () => {
		await db.insert(schema.assignmentPrompt).values([
			prompt("p-nine", {
				questions: JSON.stringify(Array.from({ length: 9 }, () => q("i"))),
			}),
			prompt("p-null", { optionBank: "null" }),
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-null",
			orgId: "org-secret",
			classId: "cls-1",
			promptId: "p-null",
			title: TITLE,
			due: "2026-12-22",
		});
		const audit = await auditMissingOptionBanks(runner);
		const byId = new Map(audit.findings.map((item) => [item.id, item]));
		expect(byId.get("p-nine")?.repairable).toBe(false);
		expect(byId.get("p-null")?.reason).toBe("unreadable_bank");
		expect(countAssignedOrgMissing(audit)).toBe(2);
	});

	it("chỉ ghi và hoàn tác đúng đề được nhắm, không đụng bản sao cùng nội dung", async () => {
		await db
			.insert(schema.assignmentPrompt)
			.values(prompt("p-twin", { optionBank: JSON.stringify(HEADINGS) }));
		const banks = [await entryFor("p-missing")];
		await cli("apply", banks);
		await cli("rollback", banks);
		expect(await bankOf("p-missing")).toBe("[]");
		expect(await bankOf("p-twin")).toBe(JSON.stringify(HEADINGS));
	});

	it("cùng danh sách nhưng đáp án lưu khác nhau thì dừng", async () => {
		await db.insert(schema.assignmentPrompt).values(
			prompt("p-reordered", {
				questions: JSON.stringify([
					{ ...q("ii"), answer: "iii" },
					{ ...q("i"), answer: "ii" },
				]),
			}),
		);
		await expect(
			cli("apply", [
				await entryFor("p-missing"),
				await entryFor("p-reordered"),
			]),
		).rejects.toThrow(/stored answers differ/);
		expect(await bankOf("p-missing")).toBe("[]");
	});

	it("dry-run không ghi; apply ghi, chạy lại không đổi, rollback trả về rỗng", async () => {
		const attempts = await db.select().from(schema.quizAttempt);
		const banks = [await entryFor("p-missing")];
		expect(await cli("dry-run", banks)).toContain("action=write");
		expect(await bankOf("p-missing")).toBe("[]");

		expect(await cli("apply", banks)).toContain("wrote 1 prompt(s)");
		expect(await bankOf("p-missing")).toBe(JSON.stringify(HEADINGS));
		expect(await cli("apply", banks)).toContain("wrote 0 prompt(s)");
		expect(countAssignedOrgMissing(await auditMissingOptionBanks(runner))).toBe(
			0,
		);
		expect(await db.select().from(schema.quizAttempt)).toEqual(attempts);

		expect(await cli("rollback", banks)).toContain("wrote 1 prompt(s)");
		expect(await bankOf("p-missing")).toBe("[]");
	});

	it("một mục sai thì không ghi mục nào", async () => {
		const good = await entryFor("p-missing");
		const clone = await entryFor("p-clone", "Clone");
		const cases: Array<[unknown[], RegExp]> = [
			[[good, { ...good, ref: "0".repeat(16) }], /no prompt matches/],
			[[good, clone], /comes from the library/],
			[[{ ...good, optionBank: ["Only"] }], /Invalid option bank JSON/],
			[
				[{ ...good, optionBank: Array.from({ length: 9 }, (_, i) => `H${i}`) }],
				/8-row limit/,
			],
		];
		for (const [banks, message] of cases) {
			await expect(cli("apply", banks)).rejects.toThrow(message);
			expect(await bankOf("p-missing")).toBe("[]");
		}
	});

	it("lỗi giữa chừng thì báo rõ mục nào đã ghi", async () => {
		await db.insert(schema.assignmentPrompt).values(prompt("p-second"));
		const banks = [await entryFor("p-missing"), await entryFor("p-second")];
		const failing: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await runner.run(statements.slice(0, 1));
				throw new Error("D1 timeout");
			},
		};
		await expect(cli("apply", banks, failing)).rejects.toThrow(
			/target state: 1 of 2 write.*D1 timeout/,
		);
		expect(await bankOf("p-second")).toBe("[]");

		let isDown = false;
		const offline: OptionBankSqlRunner = {
			async queryRows(sql, params) {
				if (isDown) throw new Error("D1 unreachable");
				return runner.queryRows(sql, params);
			},
			async run() {
				isDown = true;
				throw new Error("D1 timeout");
			},
		};
		await expect(cli("apply", banks, offline)).rejects.toThrow(
			/dry-run before retrying.*D1 timeout.*D1 unreachable/,
		);
		expect(await cli("apply", banks)).toContain("wrote 1 prompt(s)");
	});

	it("không ghi đè bank giáo viên vừa tự nhập, kể cả giữa lúc apply", async () => {
		const banks = [await entryFor("p-missing")];
		const teacherBank = JSON.stringify(["X", "Y", "Z"]);
		const racing: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await db
					.update(schema.assignmentPrompt)
					.set({ optionBank: teacherBank })
					.where(eq(schema.assignmentPrompt.id, "p-missing"));
				await runner.run(statements);
			},
		};
		await expect(cli("apply", banks, racing)).rejects.toThrow(
			/Verification failed/,
		);
		expect(await bankOf("p-missing")).toBe(teacherBank);
		for (const mode of ["apply", "rollback"]) {
			await expect(cli(mode, banks)).rejects.toThrow(/different option bank/);
		}
	});
});

describe("parseRepairOptionBanksArgs", () => {
	it("mặc định audit và ẩn tiêu đề", () => {
		expect(
			parseRepairOptionBanksArgs(["--d1", "--d1-stage", "prod"]),
		).toMatchObject({ mode: "audit", stage: "prod", showTitles: false });
	});

	it.each([
		"",
		"--d1",
		"--file a.db --d1 --d1-stage prod",
		"--file a.db --mode write",
		"--d1 --d1-stage prod --mode apply",
		"--d1 --d1-stage prod --mode rollback --allow-prod",
		"--d1 --d1-stage prod --mode apply --allow-prod --confirm-prod yes",
		"--d1 --d1-stage prod --mode sync-library-apply",
		"--d1 --d1-stage prod --mode sync-library-apply --allow-prod --confirm-prod yes",
		"--d1 --d1-stage prod --mode sync-library-rollback --backup-file /tmp/b.json",
		"--file a.db --mode audit --backup-file /tmp/b.json",
		"--file a.db --mode sync-library-rollback",
	])("từ chối: %s", (argv) => {
		expect(() =>
			parseRepairOptionBanksArgs(argv.split(" ").filter(Boolean)),
		).toThrow();
	});

	it("cho phép các mode đồng bộ thư viện hợp lệ", () => {
		expect(
			parseRepairOptionBanksArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"sync-library-dry-run",
			]),
		).toMatchObject({ mode: "sync-library-dry-run", stage: "prod" });
		expect(
			parseRepairOptionBanksArgs([
				"--d1",
				"--d1-stage",
				"prod",
				"--mode",
				"sync-library-apply",
				"--allow-prod",
				"--confirm-prod",
				"prod",
			]),
		).toMatchObject({ mode: "sync-library-apply", stage: "prod" });
		expect(
			parseRepairOptionBanksArgs([
				"--file",
				"a.db",
				"--mode",
				"sync-library-rollback",
				"--backup-file",
				"/tmp/b.json",
			]),
		).toMatchObject({
			mode: "sync-library-rollback",
			backupFile: "/tmp/b.json",
		});
	});
});

describe("parseSyncLibraryRefs", () => {
	it("parse các ref hex 16 ký tự hợp lệ và từ chối input sai không echo raw input", () => {
		const a = "3688ea3291518c61";
		const b = "da45c0f7a704189d";
		expect(parseSyncLibraryRefs(`${a}, ${b}`)).toEqual([a, b]);
		expect(parseSyncLibraryRefs(`${a}\n${b}`)).toEqual([a, b]);
		expect(() => parseSyncLibraryRefs("")).toThrow(/at least one/i);
		expect(() => parseSyncLibraryRefs(`${a},${a}`)).toThrow(/once/i);
		expect(() => parseSyncLibraryRefs("secret-token-value")).toThrow(
			/16-char lowercase hex/i,
		);
		try {
			parseSyncLibraryRefs("secret-token-value");
		} catch (err) {
			expect(String(err)).not.toContain("secret-token-value");
		}
		const tooMany = Array.from({ length: 51 }, (_, i) =>
			i.toString(16).padStart(16, "0"),
		).join(",");
		expect(() => parseSyncLibraryRefs(tooMany)).toThrow(/50/);
	});
});

describe("chẩn đoán và đồng bộ an toàn bản sao thư viện (Phase 4)", () => {
	let client: Client;
	let db: LibSQLDatabase<typeof schema>;
	let runner: OptionBankSqlRunner;
	let tempDir: string;

	const PARAGRAPH_BANK = [
		"Paragraph A",
		"Paragraph B",
		"Paragraph C",
		"Paragraph D",
		"Paragraph E",
		"Paragraph F",
		"Paragraph G",
	];
	const ORGS_BANK = [
		"Exploration Architecture",
		"DESERTEC",
		"ABB Power Technologies",
		"Aerospace Centre",
		"Abengoa",
		"The European Parliament",
		"e-Parliament",
	];

	const B05_SOURCE_QUESTIONS = [
		q("q1", "info"),
		q("q2", "info"),
		q("q3", "info"),
		q("q4", "info"),
		q("q5", "ynng"),
		q("q6", "ynng"),
		q("q7", "ynng"),
		q("q8", "ynng"),
		q("q9", "note"),
		q("q10", "note"),
		q("q11", "note"),
		q("q12", "note"),
		q("q13", "note"),
	].map((item, idx) => ({
		...item,
		answer:
			[
				"E",
				"B",
				"C",
				"B",
				"YES",
				"NOT GIVEN",
				"NO",
				"YES",
				"food bills",
				"modern intensive farming",
				"organic farming",
				"Greener Food Standard",
				"farmers and consumers",
			][idx] ?? "",
		alts: idx === 8 ? "costs" : "",
	}));

	const B05_CLONE_QUESTIONS = B05_SOURCE_QUESTIONS.map((item, idx) =>
		idx >= 1 && idx <= 3 ? { ...item, type: "features" } : item,
	);

	const B05_GROUPS = [
		{
			id: "g1",
			type: "info",
			instruction: "Which paragraph contains...",
			startIndex: 0,
			count: 4,
			optionBank: PARAGRAPH_BANK,
		},
		{
			id: "g2",
			type: "ynng",
			instruction: "YES / NO / NOT GIVEN",
			startIndex: 4,
			count: 4,
			optionBank: [],
		},
		{
			id: "g3",
			type: "note",
			instruction: "Complete the summary",
			startIndex: 8,
			count: 5,
			optionBank: [],
		},
	];

	const B13_SOURCE_QUESTIONS = [
		q("q1", "info"),
		q("q2", "info"),
		q("q3", "info"),
		q("q4", "info"),
		q("q5", "info"),
		q("q6", "features"),
		q("q7", "features"),
		q("q8", "features"),
		q("q9", "features"),
		q("q10", "note"),
		q("q11", "note"),
		q("q12", "note"),
		q("q13", "note"),
	].map((item, idx) => ({
		...item,
		answer:
			[
				"E",
				"B",
				"G",
				"A",
				"E",
				"F",
				"G",
				"E",
				"A",
				"mirrors",
				"steam",
				"depressions",
				"irrigation",
			][idx] ?? "",
	}));

	const B13_CLONE_QUESTIONS = B13_SOURCE_QUESTIONS.map((item, idx) => {
		if (idx >= 1 && idx <= 4) return { ...item, type: "features" };
		if (idx >= 5 && idx <= 8) return { ...item, type: "shortans" };
		return item;
	});

	const B13_GROUPS = [
		{
			id: "g1",
			type: "info",
			instruction: "Which paragraph...",
			startIndex: 0,
			count: 5,
			optionBank: PARAGRAPH_BANK,
		},
		{
			id: "g2",
			type: "features",
			instruction: "Match each statement with the correct organisation, A-G.",
			startIndex: 5,
			count: 4,
			optionBank: ORGS_BANK,
		},
		{
			id: "g3",
			type: "note",
			instruction: "Complete the summary",
			startIndex: 9,
			count: 4,
			optionBank: [],
		},
	];

	const cli = async (
		extraArgs: string[],
		env: Record<string, string | undefined> = {},
		using: OptionBankSqlRunner = runner,
	) => {
		let out = "";
		await runRepairOptionBanksCli(["--file", "unused.db", ...extraArgs], {
			runner: using,
			env,
			writeStdout: (chunk) => {
				out += chunk;
			},
		});
		return out;
	};

	const insertPrompt = async (
		id: string,
		overrides: Partial<typeof schema.assignmentPrompt.$inferInsert> = {},
	) => {
		await db.insert(schema.assignmentPrompt).values({
			id,
			orgId: "org-secret",
			task: "task2",
			genre: "",
			skill: "reading",
			part: "p2",
			type: "info",
			title: `Secret Title ${id}`,
			prompt: "",
			passage: `Secret passage ${id}`,
			intro: "Old mixed intro",
			questions: JSON.stringify(B05_CLONE_QUESTIONS),
			optionBank: JSON.stringify(PARAGRAPH_BANK),
			groups: "[]",
			status: "ready",
			libraryRef: "library_exercise:sysex-b05",
			...overrides,
		});
	};

	const assignWithAttempt = async (
		promptId: string,
		attemptId: string,
		opts: {
			status?: string;
			questionsSnapshot?: string;
			optionBankSnapshot?: string | null;
		} = {},
	) => {
		const assignmentId = `ca-${attemptId}`;
		await db
			.insert(schema.classAssignment)
			.values({
				id: assignmentId,
				orgId: "org-secret",
				classId: "cls-1",
				promptId,
				title: `Assigned ${promptId}`,
				due: "2026-12-28",
			})
			.onConflictDoNothing();
		await db.insert(schema.quizAttempt).values({
			id: attemptId,
			orgId: "org-secret",
			assignmentId,
			studentId: attemptId === "qa-sub" ? "st-2" : "st-1",
			status: opts.status ?? "submitted",
			questionsSnapshot:
				opts.questionsSnapshot ?? JSON.stringify(B05_CLONE_QUESTIONS),
			optionBankSnapshot:
				opts.optionBankSnapshot === undefined
					? JSON.stringify({ optionBank: PARAGRAPH_BANK })
					: opts.optionBankSnapshot,
		});
	};

	beforeEach(async () => {
		tempDir = mkdtempSync(join(tmpdir(), "opt-bank-sync-"));
		client = createClient({ url: ":memory:" });
		db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		runner = createLibsqlVocabPromoteRunner(client);
		await db
			.insert(schema.organization)
			.values({ id: "org-secret", name: "Org" });
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-secret",
			name: "Class",
			level: "IELTS",
			mode: "Online",
			schedule: "",
			sessionsDone: 0,
			sessionsTotal: 1,
			status: "active",
		});
		await db.insert(schema.student).values(
			["st-1", "st-2"].map((id) => ({
				id,
				orgId: "org-secret",
				name: id,
				email: `${id}@test.local`,
				phone: "",
			})),
		);
		await db.insert(schema.libraryExercise).values([
			{
				id: "sysex-b05",
				skill: "reading",
				part: "p2",
				type: "info",
				title: "Buổi 5 — The True Cost of Food",
				intro: "Clean b05 intro",
				passage: "Clean b05 passage",
				questions: JSON.stringify(B05_SOURCE_QUESTIONS),
				optionBank: "[]",
				groups: JSON.stringify(B05_GROUPS),
				status: "ready",
				updatedAt: new Date(1766800000000),
			},
			{
				id: "sysex-b13",
				skill: "reading",
				part: "p2",
				type: "info",
				title: "Buổi 13 — Out of Africa: Saharan Solar Energy",
				intro: "Clean b13 intro",
				passage: "Clean b13 passage",
				questions: JSON.stringify(B13_SOURCE_QUESTIONS),
				optionBank: "[]",
				groups: JSON.stringify(B13_GROUPS),
				status: "ready",
				updatedAt: new Date(1766800000000),
			},
		]);
	});

	afterEach(() => {
		client.close();
		rmSync(tempDir, { recursive: true, force: true });
	});

	it("chẩn đoán và sync sạch b05 (in_progress+submitted) và b13 (submitted, legacy shortans), giữ nguyên quiz_attempt và cột org", async () => {
		await insertPrompt("p-b05", {
			title: "Buổi 5 old",
			source: "custom-source",
			wordBank: '["keep-me"]',
			writingPart: "task1",
			writingType: "line",
			writingPrompt: "Keep writing prompt",
			imageUrl: "/public/library-images/spex-custom.png",
		});
		await assignWithAttempt("p-b05", "qa-ip", {
			status: "in_progress",
			optionBankSnapshot: JSON.stringify({ optionBank: PARAGRAPH_BANK }),
		});
		await db.insert(schema.classAssignment).values({
			id: "ca-b05-2",
			orgId: "org-secret",
			classId: "cls-1",
			promptId: "p-b05",
			title: "B05",
			due: "2026-12-28",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-b05-sub",
			orgId: "org-secret",
			assignmentId: "ca-b05-2",
			studentId: "st-2",
			status: "submitted",
			questionsSnapshot: JSON.stringify(B05_CLONE_QUESTIONS),
			optionBankSnapshot: null,
		});

		await insertPrompt("p-b13", {
			title: "Buổi 13 old",
			libraryRef: "library_exercise:sysex-b13",
			questions: JSON.stringify(B13_CLONE_QUESTIONS),
			imageUrl: "",
		});
		await assignWithAttempt("p-b13", "qa-sub", {
			status: "submitted",
			questionsSnapshot: JSON.stringify(B13_CLONE_QUESTIONS),
			optionBankSnapshot: JSON.stringify({ optionBank: PARAGRAPH_BANK }),
		});

		const refB05 = promptRef("assignment_prompt", "p-b05");
		const refB13 = promptRef("assignment_prompt", "p-b13");
		const attemptsBefore = await db.select().from(schema.quizAttempt);

		const audit = await auditMissingOptionBanks(runner);
		expect(countAssignedLibraryMissing(audit)).toBe(2);
		expect(countAssignedOrgMissing(audit)).toBe(0);
		const auditText = formatMissingBankAudit(audit, { showTitles: false });
		expect(auditText).toContain(
			"assigned library prompts missing a visible bank: 2",
		);
		expect(auditText).toContain(`ref=${refB05}`);
		expect(auditText).toContain("source_state=clean");
		expect(auditText).toContain("syncable=yes");
		expect(auditText).toContain("frozen_bank_attempts=1");
		for (const secret of [
			"org-secret",
			"p-b05",
			"p-b13",
			"sysex-b05",
			"sysex-b13",
			"library_exercise:",
			"Clean b05 passage",
			"food bills",
			"Buổi 5 old",
		]) {
			expect(auditText).not.toContain(secret);
		}

		const dryRunOut = await cli(["--mode", "sync-library-dry-run"], {
			SYNC_LIBRARY_REFS: `${refB05},${refB13}`,
		});
		expect(dryRunOut).toContain("action=write");
		expect(dryRunOut).toContain("dry-run only");
		expect(dryRunOut).not.toContain("library_exercise:");
		expect(dryRunOut).not.toContain("sysex-b05");

		const backupPath = join(tempDir, "backup.json");
		const applyOut = await cli(
			["--mode", "sync-library-apply", "--backup-file", backupPath],
			{ SYNC_LIBRARY_REFS: `${refB05},${refB13}` },
		);
		expect(applyOut).toContain("wrote 2 prompt(s), verified 2");
		expect(statSync(backupPath).mode & 0o777).toBe(0o600);

		// Verify DB rows
		const [b05After] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-b05"));
		expect(b05After).toMatchObject({
			title: "Buổi 5 — The True Cost of Food",
			intro: "Clean b05 intro",
			passage: "Clean b05 passage",
			optionBank: "[]",
			imageUrl: "/public/library-images/spex-custom.png",
			source: "custom-source",
			wordBank: '["keep-me"]',
			writingPart: "task1",
			writingType: "line",
			writingPrompt: "Keep writing prompt",
			libraryRef: "library_exercise:sysex-b05",
		});
		expect(JSON.parse(b05After?.groups ?? "[]")).toHaveLength(3);

		const [b13After] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-b13"));
		expect(JSON.parse(b13After?.groups ?? "[]")[1].optionBank).toEqual(
			ORGS_BANK,
		);
		expect(await db.select().from(schema.quizAttempt)).toEqual(attemptsBefore);

		// Idempotency
		const secondOut = await cli(["--mode", "sync-library-apply"], {
			SYNC_LIBRARY_REFS: `${refB05},${refB13}`,
		});
		expect(secondOut).toContain("action=unchanged");
		expect(secondOut).toContain("wrote 0 prompt(s), verified 2");
		expect(
			countAssignedLibraryMissing(await auditMissingOptionBanks(runner)),
		).toBe(0);

		// Local rollback restores exact preimage
		const rbOut = await cli([
			"--mode",
			"sync-library-rollback",
			"--backup-file",
			backupPath,
		]);
		expect(rbOut).toContain("wrote 2 prompt(s), verified 2");
		const [b05Rolled] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-b05"));
		expect(b05Rolled?.groups).toBe("[]");
		expect(b05Rolled?.intro).toBe("Old mixed intro");
		expect(b05Rolled?.imageUrl).toBe("/public/library-images/spex-custom.png");

		// Idempotent rollback
		const rbSecond = await cli([
			"--mode",
			"sync-library-rollback",
			"--backup-file",
			backupPath,
		]);
		expect(rbSecond).toContain("wrote 0 prompt(s), verified 2");

		// Reject rollback if modified externally
		await db
			.update(schema.assignmentPrompt)
			.set({ intro: "Edited afterwards" })
			.where(eq(schema.assignmentPrompt.id, "p-b05"));
		await expect(
			cli(["--mode", "sync-library-rollback", "--backup-file", backupPath]),
		).rejects.toThrow(/changed/i);

		// Backup write refuses overwriting existing file (flag: "wx")
		writeFileSync(join(tempDir, "existing.json"), "{}");
		await expect(
			cli(
				[
					"--mode",
					"sync-library-apply",
					"--backup-file",
					join(tempDir, "existing.json"),
				],
				{ SYNC_LIBRARY_REFS: refB05 },
			),
		).rejects.toThrow();
		expect(readFileSync(join(tempDir, "existing.json"), "utf8")).toBe("{}");
	});

	it("hỗ trợ @superseded: clone đang được giao và bảo toàn image_url rỗng nhận ảnh từ nguồn", async () => {
		await db
			.update(schema.libraryExercise)
			.set({ imageUrl: "/public/library-images/spex-source.png" })
			.where(eq(schema.libraryExercise.id, "sysex-b05"));
		await insertPrompt("p-sup", {
			libraryRef: "library_exercise:sysex-b05@superseded:p-sup",
			imageUrl: "",
		});
		await assignWithAttempt("p-sup", "qa-sup", { optionBankSnapshot: null });
		const ref = promptRef("assignment_prompt", "p-sup");
		const audit = await auditMissingOptionBanks(runner);
		const finding = audit.findings.find((item) => item.id === "p-sup");
		expect(finding).toMatchObject({
			origin: "superseded",
			sourceState: "clean",
			syncable: true,
		});
		expect(countAssignedLibraryMissing(audit)).toBe(1);

		await cli(["--mode", "sync-library-apply"], { SYNC_LIBRARY_REFS: ref });
		const [after] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-sup"));
		expect(after?.imageUrl).toBe("/public/library-images/spex-source.png");
		expect(after?.libraryRef).toBe(
			"library_exercise:sysex-b05@superseded:p-sup",
		);
	});

	it("từ chối fail-closed mọi sync_blocker và không ghi một phần", async () => {
		await db.insert(schema.libraryExercise).values([
			{
				id: "sysex-draft",
				skill: "reading",
				type: "headings",
				title: "Draft",
				questions: JSON.stringify([q("a", "headings")]),
				optionBank: JSON.stringify(HEADINGS),
				status: "draft",
			},
			{
				id: "sysex-broken",
				skill: "reading",
				type: "headings",
				title: "Broken",
				questions: JSON.stringify([q("i", "headings")]),
				optionBank: "[]",
				status: "ready",
			},
			{
				id: "sysex-bad-groups",
				skill: "reading",
				type: "info",
				title: "Bad groups",
				questions: JSON.stringify([q("A", "info")]),
				optionBank: JSON.stringify(["Paragraph A"]),
				groups:
					'[{"id":"g1","type":"info","startIndex":0,"count":2,"optionBank":["Paragraph A"]}]',
				status: "ready",
			},
		]);

		const extraOrgs = [
			"org-part",
			"org-missing-src",
			"org-clone-draft",
			"org-skill",
			"org-qcount",
			"org-fallback",
			"org-ans",
			"org-snap-bad",
			"org-snap-multipart",
		];
		await db
			.insert(schema.organization)
			.values(extraOrgs.map((orgId) => ({ id: orgId, name: orgId })));

		await insertPrompt("p-good");
		await insertPrompt("p-part", {
			orgId: "org-part",
			libraryRef: "library_test_part:ltp-1",
		});
		await insertPrompt("p-missing-src", {
			orgId: "org-missing-src",
			libraryRef: "library_exercise:sysex-nope",
		});
		await insertPrompt("p-draft-src", {
			libraryRef: "library_exercise:sysex-draft",
			type: "headings",
			questions: JSON.stringify([q("i", "headings")]),
			optionBank: "[]",
		});
		await insertPrompt("p-broken-src", {
			libraryRef: "library_exercise:sysex-broken",
			type: "headings",
			questions: JSON.stringify([q("i", "headings")]),
			optionBank: "[]",
		});
		await insertPrompt("p-clone-draft", {
			orgId: "org-clone-draft",
			status: "draft",
		});
		await insertPrompt("p-skill", { orgId: "org-skill", skill: "listening" });
		await insertPrompt("p-qcount", {
			orgId: "org-qcount",
			questions: JSON.stringify(B05_CLONE_QUESTIONS.slice(0, 5)),
		});
		await insertPrompt("p-bad-groups", {
			libraryRef: "library_exercise:sysex-bad-groups",
			questions: JSON.stringify([q("A", "info")]),
			optionBank: "[]",
		});
		await insertPrompt("p-fallback", {
			orgId: "org-fallback",
			type: "features",
			questions: JSON.stringify(
				B05_CLONE_QUESTIONS.map((item, idx) =>
					idx === 0 ? { ...item, type: null } : item,
				),
			),
		});
		await insertPrompt("p-ans", {
			orgId: "org-ans",
			questions: JSON.stringify(
				B05_CLONE_QUESTIONS.map((item, idx) =>
					idx === 0 ? { ...item, answer: "Z" } : item,
				),
			),
		});
		await insertPrompt("p-snap-bad", { orgId: "org-snap-bad" });
		await db.insert(schema.classTable).values([
			{
				id: "cls-snap-bad",
				orgId: "org-snap-bad",
				name: "Class",
				level: "IELTS",
				mode: "Online",
				schedule: "",
				sessionsDone: 0,
				sessionsTotal: 1,
				status: "active",
			},
			{
				id: "cls-mp",
				orgId: "org-snap-multipart",
				name: "Class",
				level: "IELTS",
				mode: "Online",
				schedule: "",
				sessionsDone: 0,
				sessionsTotal: 1,
				status: "active",
			},
		]);
		await db.insert(schema.student).values([
			{
				id: "st-snap-bad",
				orgId: "org-snap-bad",
				name: "S",
				email: "sb@test.local",
				phone: "",
			},
			{
				id: "st-mp",
				orgId: "org-snap-multipart",
				name: "S",
				email: "mp@test.local",
				phone: "",
			},
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-bad-snap",
			orgId: "org-snap-bad",
			classId: "cls-snap-bad",
			promptId: "p-snap-bad",
			title: "Bad snap",
			due: "2026-12-28",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-bad-snap",
			orgId: "org-snap-bad",
			assignmentId: "ca-bad-snap",
			studentId: "st-snap-bad",
			status: "submitted",
			questionsSnapshot: "{not-json",
			optionBankSnapshot: null,
		});
		await insertPrompt("p-snap-multipart", { orgId: "org-snap-multipart" });
		await db.insert(schema.assignmentTest).values({
			id: "at-1",
			orgId: "org-snap-multipart",
			title: "Practice",
			skill: "reading",
			status: "ready",
		});
		await db.insert(schema.assignmentTestPart).values([
			{
				id: "atp-1",
				testId: "at-1",
				promptId: "p-snap-multipart",
				position: 0,
				part: "p2",
			},
			{
				id: "atp-2",
				testId: "at-1",
				promptId: "p-good",
				position: 1,
				part: "p3",
			},
		]);
		await db.insert(schema.quizAttempt).values({
			id: "qa-mp",
			orgId: "org-snap-multipart",
			testId: "at-1",
			mode: "practice",
			studentId: "st-mp",
			status: "submitted",
			questionsSnapshot: JSON.stringify(B05_CLONE_QUESTIONS),
		});

		const audit = await auditMissingOptionBanks(runner);
		const blockerOf = (id: string) =>
			audit.findings.find((item) => item.id === id)?.syncBlocker;

		expect(blockerOf("p-part")).toBe("unsupported_source");
		expect(blockerOf("p-missing-src")).toBe("source_missing");
		expect(blockerOf("p-draft-src")).toBe("source_not_ready");
		expect(blockerOf("p-broken-src")).toBe("source_broken");
		expect(blockerOf("p-clone-draft")).toBe("clone_not_ready");
		expect(blockerOf("p-skill")).toBe("skill_mismatch");
		expect(blockerOf("p-qcount")).toBe("question_count_mismatch");
		expect(blockerOf("p-bad-groups")).toBe("group_coverage_mismatch");
		expect(blockerOf("p-fallback")).toBe("type_fallback_mismatch");
		expect(blockerOf("p-ans")).toBe("answer_mismatch");
		expect(blockerOf("p-snap-bad")).toBe("snapshot_mismatch");
		expect(blockerOf("p-snap-multipart")).toBe("snapshot_mismatch");

		// All-or-nothing batch: 1 bad ref prevents writing p-good
		const refGood = promptRef("assignment_prompt", "p-good");
		const refBad = promptRef("assignment_prompt", "p-ans");
		await expect(
			cli(["--mode", "sync-library-apply"], {
				SYNC_LIBRARY_REFS: `${refGood},${refBad}`,
			}),
		).rejects.toThrow(/Nothing was written/);
		const [goodAfter] = await db
			.select({ groups: schema.assignmentPrompt.groups })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-good"));
		expect(goodAfter?.groups).toBe("[]");
	});

	it("CAS chặn race khi quiz_attempt tăng hoặc study_pack_exercise đổi giữa plan và apply", async () => {
		await insertPrompt("p-race-att");
		const refAtt = promptRef("assignment_prompt", "p-race-att");
		const racingAttempt: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await assignWithAttempt("p-race-att", "qa-new-race");
				await runner.run(statements);
			},
		};
		await expect(
			cli(
				["--mode", "sync-library-apply"],
				{ SYNC_LIBRARY_REFS: refAtt },
				racingAttempt,
			),
		).rejects.toThrow(/Verification failed/);

		await db.insert(schema.organization).values([
			{ id: "org-race-src", name: "Race" },
			{ id: "org-b", name: "B" },
		]);
		await insertPrompt("p-race-src", { orgId: "org-race-src" });
		const refSrc = promptRef("assignment_prompt", "p-race-src");
		const racingSource: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await db
					.update(schema.libraryExercise)
					.set({ updatedAt: new Date(1766900000000) })
					.where(eq(schema.libraryExercise.id, "sysex-b05"));
				await runner.run(statements);
			},
		};
		await expect(
			cli(
				["--mode", "sync-library-apply"],
				{ SYNC_LIBRARY_REFS: refSrc },
				racingSource,
			),
		).rejects.toThrow(/Verification failed/);
	});

	it("từ chối ghi đè bản sao khoẻ khác nguồn và báo rõ lỗi D1 giữa chừng", async () => {
		await insertPrompt("p-healthy", {
			questions: JSON.stringify(B05_SOURCE_QUESTIONS),
			optionBank: "[]",
			groups: JSON.stringify(B05_GROUPS),
			intro: "Teacher-edited intro",
		});
		const refHealthy = promptRef("assignment_prompt", "p-healthy");
		await expect(
			cli(["--mode", "sync-library-apply"], { SYNC_LIBRARY_REFS: refHealthy }),
		).rejects.toThrow(/does not have a missing option bank/i);

		await db.insert(schema.organization).values([
			{ id: "org-a", name: "A" },
			{ id: "org-b", name: "B" },
		]);
		await insertPrompt("p-a", { orgId: "org-a" });
		await insertPrompt("p-b", { orgId: "org-b" });
		const refA = promptRef("assignment_prompt", "p-a");
		const refB = promptRef("assignment_prompt", "p-b");
		const partialFail: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await runner.run(statements.slice(0, 1));
				throw new Error("D1 timeout");
			},
		};
		await expect(
			cli(
				["--mode", "sync-library-apply"],
				{ SYNC_LIBRARY_REFS: `${refA},${refB}` },
				partialFail,
			),
		).rejects.toThrow(
			/target state: 1\(ref=[0-9a-f]{16}\) of 2 write.*D1 timeout/,
		);
	});

	it("chặn lệch special type (mcq_many/shadowing/classify) và answerSet", async () => {
		await db.insert(schema.libraryExercise).values({
			id: "sysex-special",
			skill: "reading",
			type: "mcq_many",
			title: "Special",
			questions: JSON.stringify([
				{
					stem: "S1",
					answer: "A",
					alts: "",
					type: "mcq_many",
					opts: ["One", "Two", "Three"],
					answerSet: "grp-a",
				},
			]),
			optionBank: "[]",
			groups: JSON.stringify([
				{
					id: "g1",
					type: "mcq_many",
					startIndex: 0,
					count: 1,
					optionBank: [],
				},
			]),
			status: "ready",
		});
		await insertPrompt("p-special", {
			libraryRef: "library_exercise:sysex-special",
			type: "features",
			questions: JSON.stringify([
				{
					stem: "S1",
					answer: "A",
					alts: "",
					type: "features",
					opts: null,
				},
			]),
			optionBank: JSON.stringify(["A", "B"]),
		});
		const audit = await auditMissingOptionBanks(runner);
		const found = audit.findings.find((item) => item.id === "p-special");
		expect(found?.syncable).toBe(false);
		expect(found?.syncBlocker).toBe("answer_mismatch");
	});

	it("từ chối mcq lệch opts, shadowing/classify lệch type, answerSet lệch và không đếm snapshot hỏng vào frozen_bank_attempts", async () => {
		await db.insert(schema.libraryExercise).values([
			{
				id: "sysex-mcq-opts",
				skill: "reading",
				type: "info",
				title: "MCQ Opts",
				questions: JSON.stringify([
					{
						stem: "Q1",
						answer: "A",
						alts: "",
						type: "info",
						opts: null,
					},
					{
						stem: "Q2",
						answer: "A",
						alts: "",
						type: "mcq",
						opts: ["Alpha", "Beta", "Gamma"],
					},
				]),
				optionBank: "[]",
				groups: JSON.stringify([
					{
						id: "g1",
						type: "info",
						startIndex: 0,
						count: 1,
						optionBank: ["Paragraph A", "Paragraph B"],
					},
					{
						id: "g2",
						type: "mcq",
						startIndex: 1,
						count: 1,
						optionBank: [],
					},
				]),
				status: "ready",
			},
			{
				id: "sysex-shadow",
				skill: "reading",
				type: "info",
				title: "Shadow",
				questions: JSON.stringify([
					{ stem: "Q1", answer: "A", alts: "", type: "shadowing", opts: null },
				]),
				optionBank: "[]",
				groups: JSON.stringify([
					{
						id: "g1",
						type: "shadowing",
						startIndex: 0,
						count: 1,
						optionBank: [],
					},
				]),
				status: "ready",
			},
			{
				id: "sysex-ans-set",
				skill: "reading",
				type: "features",
				title: "AnswerSet",
				questions: JSON.stringify([
					{
						stem: "Q1",
						answer: "A",
						alts: "",
						type: "features",
						answerSet: "set-1",
						opts: null,
					},
				]),
				optionBank: JSON.stringify(["Alice", "Bob"]),
				groups: "[]",
				status: "ready",
			},
		]);
		await insertPrompt("p-mcq-opts", {
			libraryRef: "library_exercise:sysex-mcq-opts",
			type: "features",
			questions: JSON.stringify([
				{ stem: "Q1", answer: "A", alts: "", type: "features", opts: null },
				{
					stem: "Q2",
					answer: "A",
					alts: "",
					type: "mcq",
					opts: ["Beta", "Alpha", "Gamma"],
				},
			]),
			optionBank: JSON.stringify(["A", "B"]),
		});
		await insertPrompt("p-shadow", {
			libraryRef: "library_exercise:sysex-shadow",
			type: "features",
			questions: JSON.stringify([
				{ stem: "Q1", answer: "A", alts: "", type: "features", opts: null },
			]),
			optionBank: JSON.stringify(["A", "B"]),
		});
		await insertPrompt("p-ans-set", {
			libraryRef: "library_exercise:sysex-ans-set",
			type: "features",
			questions: JSON.stringify([
				{ stem: "Q1", answer: "A", alts: "", type: "features", opts: null },
			]),
			optionBank: "[]",
		});
		await insertPrompt("p-bad-frozen");
		await assignWithAttempt("p-bad-frozen", "qa-bad-frozen", {
			optionBankSnapshot: '{"optionBank":[123]}',
		});

		const audit = await auditMissingOptionBanks(runner);
		const byId = new Map(audit.findings.map((item) => [item.id, item]));
		expect(byId.get("p-mcq-opts")?.syncBlocker).toBe("answer_mismatch");
		expect(byId.get("p-shadow")?.syncBlocker).toBe("answer_mismatch");
		expect(byId.get("p-ans-set")?.syncBlocker).toBe("answer_mismatch");
		expect(byId.get("p-bad-frozen")?.frozenBankAttempts).toBe(0);
	});

	it("rollback CAS chặn ghi đè khi image_url bị sửa giữa lúc dựng plan và ghi", async () => {
		await insertPrompt("p-rb-img", { imageUrl: "" });
		const ref = promptRef("assignment_prompt", "p-rb-img");
		const backupPath = join(tempDir, "rb-img.json");
		await cli(["--mode", "sync-library-apply", "--backup-file", backupPath], {
			SYNC_LIBRARY_REFS: ref,
		});
		const racingRollback: OptionBankSqlRunner = {
			queryRows: runner.queryRows,
			async run(statements) {
				await db
					.update(schema.assignmentPrompt)
					.set({ imageUrl: "/public/library-images/spex-race.png" })
					.where(eq(schema.assignmentPrompt.id, "p-rb-img"));
				await runner.run(statements);
			},
		};
		await expect(
			cli(
				["--mode", "sync-library-rollback", "--backup-file", backupPath],
				{},
				racingRollback,
			),
		).rejects.toThrow(/Rollback verification failed.*ref=/);
		const [after] = await db
			.select({ imageUrl: schema.assignmentPrompt.imageUrl })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-rb-img"));
		expect(after?.imageUrl).toBe("/public/library-images/spex-race.png");
	});

	it("backup cũ chưa có video vẫn hoàn tác được và giữ nguyên video đang lưu", async () => {
		await insertPrompt("p-rb-video", {});
		const backupPath = join(tempDir, "rb-video.json");
		await cli(["--mode", "sync-library-apply", "--backup-file", backupPath], {
			SYNC_LIBRARY_REFS: promptRef("assignment_prompt", "p-rb-video"),
		});
		const backup = readFileSync(backupPath, "utf8");
		expect(backup).toContain('"youtubeId"');
		writeFileSync(
			backupPath,
			JSON.stringify(
				JSON.parse(backup, (key, value) =>
					key === "youtubeId" ? undefined : value,
				),
			),
		);
		await db
			.update(schema.assignmentPrompt)
			.set({ youtubeId: "t6-fT0hjTvc" })
			.where(eq(schema.assignmentPrompt.id, "p-rb-video"));
		await cli(["--mode", "sync-library-rollback", "--backup-file", backupPath]);
		const [after] = await db
			.select({ youtubeId: schema.assignmentPrompt.youtubeId })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "p-rb-video"));
		expect(after?.youtubeId).toBe("t6-fT0hjTvc");
	});
});
