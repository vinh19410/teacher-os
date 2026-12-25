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
	countAssignedOrgMissing,
	formatMissingBankAudit,
	type OptionBankSqlRunner,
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
	])("từ chối: %s", (argv) => {
		expect(() =>
			parseRepairOptionBanksArgs(argv.split(" ").filter(Boolean)),
		).toThrow();
	});
});
