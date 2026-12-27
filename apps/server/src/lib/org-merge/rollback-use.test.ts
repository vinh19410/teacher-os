import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ingestTransaction } from "../payments/ingest-transaction";
import { readMergeBatch } from "./merge-batch";
import { startUndo } from "./merge-control";
import { SETTLE_MS } from "./merge-run";
import {
	asStudent,
	CLASS,
	completeLesson,
	ORG_RULE,
	PENDING,
	PROMPT,
	SURVEYED,
	seedLiveClass,
} from "./merge-scenario-fixtures";
import {
	addSecondSource,
	compare,
	createMergeHarness,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	type Snapshot,
	SOURCE,
	SOURCE_TWO,
	scopeOf,
	scopeTwo,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
	TEACHER_TWO,
	undo,
} from "./merge-test-fixtures";
import {
	cancelRollback,
	checkRollback,
	finishRollback,
	previewRollback,
	rollbackOrgMerge,
} from "./rollback-run";
import { lockForRun } from "./write-lock-steps";

// Mỗi test dựng cả cơ sở dữ liệu rồi gộp và tách, có khi hai lần.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const OWNER = "center-owner";
const NOTHING = { changed: [], added: {}, removed: {} };

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedEveryTable(h.db, TARGET, "b");
	await seedLiveClass(h);
	await makeOld(h);
});
afterEach(() => h.close());

const now = () => new Date(h.clock.now);
const check = (batchId: string) => checkRollback(h.db, batchId, now());
/** Xem trước rồi hoàn tác, chưa đối chiếu. */
async function takeBack(batchId: string) {
	const { checkId } = succeeded(await check(batchId));
	if (!checkId) throw new Error("not clean");
	const input = { batchId, checkId, adminUserId: OWNER };
	succeeded(await startUndo(h.db, input, now()));
	return input;
}
async function lock(batchId: string) {
	const batch = await readMergeBatch(h.db, batchId);
	if (!batch) throw new Error("no batch");
	return lockForRun(h.db, batch, OWNER, now());
}
const run = (statement: string) => h.client.execute(statement);

async function created(
	who: string,
	path: string,
	body: unknown,
): Promise<string> {
	const res = await h.request(who, path, { body });
	const answer = (await res.json()) as { id: string };
	expect([path, res.status, answer]).toEqual([path, 201, expect.anything()]);
	return answer.id;
}

const readingPrompt = (title: string) => ({
	skill: "reading",
	part: "p1",
	type: "tfng",
	title,
	band: "6.5",
	source: "",
	prompt: "",
	passage: "Một đoạn văn",
	intro: "",
	transcript: "",
	cueTopic: "",
	cuePoints: "",
	audioName: "",
	imageUrl: "",
	questions: [{ stem: "Ong biết múa.", opts: null, answer: "TRUE", alts: "" }],
	optionBank: [],
	note: "",
	status: "ready",
});

const pay = (accountNumber: string, content: string, id = "txn-1") =>
	ingestTransaction(
		h.db,
		{
			transactionId: id,
			transferType: "in",
			amount: 500_000,
			accountNumber,
			content,
			paymentCode: null,
			referenceCode: `ref-${id}`,
			transactionDate: "2026-06-01 10:00:00",
			rawJson: "{}",
		},
		{ saveNoCode: true },
	);

describe("a normal week at the center, then back", () => {
	test("assignments, attempts, payments and shared content keep working on both sides", async () => {
		const before = await snapshot(h);
		const batchId = await merge(h);

		// Chủ trung tâm giao một đề của kho chung cho lớp vừa chuyển sang.
		const shared = await created(
			OWNER,
			"/api/assignments/prompts",
			readingPrompt("Đề kho chung"),
		);
		const assignment = await created(
			OWNER,
			`/api/classes/${CLASS}/assignments`,
			{
				promptId: shared,
				due: "2026-06-25",
				studentIds: [PENDING, SURVEYED],
			},
		);
		// Học viên làm bài và nộp.
		const opened = await asStudent(
			h,
			PENDING,
			`/assignments/${assignment}/quiz/start`,
			{ orgId: SOURCE, body: {} },
		);
		expect(opened.status).toBeLessThan(300);
		const { quiz_attempt = [] } = await snapshot(h);
		const attempt = quiz_attempt.find(
			(row) => row.assignment_id === assignment,
		);
		const submitted = await asStudent(
			h,
			PENDING,
			`/attempts/${String(attempt?.id)}/submit`,
			{ orgId: SOURCE, body: {} },
		);
		expect(submitted.status).toBe(200);
		// Phụ huynh trả tiền vào tài khoản của trung tâm.
		expect(await pay("9999999999", "TOSAB12CD34 hoc phi")).toBe("matched");
		// Giáo viên soạn đề mới, và chủ trung tâm dùng đề của họ cho lớp khác.
		const own = await created(
			TEACHER,
			"/api/assignments/prompts",
			readingPrompt("Đề mới của cô"),
		);
		const share = await h.request(OWNER, "/api/content-bank/share", {
			body: { kind: "prompt", itemId: PROMPT },
		});
		expect(share.status).toBe(200);
		await run("UPDATE class SET status = 'active' WHERE id = 'class:b'");
		const elsewhere = await created(OWNER, "/api/classes/class:b/assignments", {
			promptId: PROMPT,
			studentIds: ["student:b"],
			due: "2026-06-25",
		});

		h.clock.now += 24 * 3_600_000;
		const answers = async () =>
			Promise.all(
				[assignment, "live-assignment"].map(async (id) => {
					const res = await asStudent(
						h,
						id === assignment ? PENDING : SURVEYED,
						`/assignments/${id}/quiz`,
						{ orgId: TARGET },
					);
					return [res.status, await res.json()];
				}),
			);
		const seen = await answers();
		expect(seen.map(([status]) => status)).toEqual([200, 200]);

		expect(await previewRollback(h.db, batchId, now())).toMatchObject({
			state: "clean",
			reasons: [],
			links: [],
			// Mỗi bên nhận một bản sao đề.
			copies: 2,
		});
		await undo(h, batchId);

		// Học viên không thấy gì khác, kể cả khi ứng dụng còn nhớ mã trung tâm.
		const withoutPromptId = (value: unknown) =>
			JSON.parse(
				JSON.stringify(value, (key, v) => (key === "promptId" ? "" : v)),
			);
		expect(withoutPromptId(await answers())).toEqual(withoutPromptId(seen));

		const after = await snapshot(h);
		const { changed, removed } = compare(before, after);
		expect(removed).toEqual({});
		// Dữ liệu cũ chỉ khác ở việc đã xảy ra: hóa đơn được trả.
		expect(new Set(changed.map(({ cell }) => cell))).toEqual(
			new Set(["invoice.status", "invoice.paid_amount", "invoice.method"]),
		);
		const homeOf = (table: string, id: string) =>
			after[table]?.find((row) => row.id === id)?.org_id;
		expect({
			assignment: homeOf("class_assignment", assignment),
			attempt: homeOf("quiz_attempt", String(attempt?.id)),
			ownPrompt: homeOf("assignment_prompt", own),
			sharedPrompt: homeOf("assignment_prompt", shared),
			teacherPrompt: homeOf("assignment_prompt", PROMPT),
			elsewhere: homeOf("class_assignment", elsewhere),
			payment: after.payment_transaction?.find(
				(row) => row.provider_txn_id === "txn-1",
			)?.org_id,
		}).toEqual({
			assignment: SOURCE,
			attempt: SOURCE,
			ownPrompt: SOURCE,
			sharedPrompt: TARGET,
			teacherPrompt: SOURCE,
			elsewhere: TARGET,
			payment: SOURCE,
		});

		// Cả hai bên mở được bài đang dùng và làm việc tiếp.
		const titles = async (who: string) => {
			const res = await h.request(who, "/api/kernel");
			const body = (await res.json()) as {
				assignmentPrompts: { id: string; title: string }[];
				classAssignments: { id: string; promptId: string }[];
			};
			return new Map(
				body.classAssignments.map((row) => [
					row.id,
					body.assignmentPrompts.find((p) => p.id === row.promptId)?.title,
				]),
			);
		};
		expect((await titles(TEACHER)).get(assignment)).toBe("Đề kho chung");
		expect((await titles(OWNER)).get(elsewhere)).toBe("Bài đọc riêng");
		await created(TEACHER, `/api/classes/${CLASS}/assignments`, {
			promptId: own,
			studentIds: [PENDING],
			due: "2026-06-28",
		});
	});

	test("a survey sent by the center's copy of the rule is not sent again", async () => {
		const batchId = await merge(h);
		h.clock.now += 60_000;
		await completeLesson(h, 3);
		const pending = async (orgId: string) => {
			const res = await asStudent(h, SURVEYED, "/feedback/pending", { orgId });
			const { items } = (await res.json()) as {
				items: { dispatchId: string }[];
			};
			return items.map(({ dispatchId }) => dispatchId);
		};
		const sent = await pending(TARGET);
		expect(sent).toHaveLength(1);
		await undo(h, batchId);
		expect(await pending(SOURCE)).toEqual(sent);
		const [dispatch] = await h.db
			.select()
			.from(schema.feedbackDispatch)
			.where(eq(schema.feedbackDispatch.id, sent[0] ?? ""));
		expect(dispatch).toMatchObject({
			orgId: SOURCE,
			triggerRuleId: `${ORG_RULE}-3`,
			autoDedupeKey: `auto:${ORG_RULE}-3:enroll-${SURVEYED}`,
		});
	});

	test("a new student of the class goes home with the class", async () => {
		const batchId = await merge(h);
		await h.db
			.insert(schema.student)
			.values(
				["newcomer", "walk-in"].map((id) => ({ id, orgId: TARGET, name: id })),
			);
		await h.db.insert(schema.enrollment).values({
			id: "enroll-newcomer",
			orgId: TARGET,
			classId: CLASS,
			studentId: "newcomer",
		});
		await undo(h, batchId);
		const { student = [] } = await snapshot(h);
		const homeOf = (id: string) => student.find((s) => s.id === id)?.org_id;
		expect([homeOf("newcomer"), homeOf("walk-in")]).toEqual([SOURCE, TARGET]);
	});

	test("folders and groups that stay behind are left out, not the content", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		await makeOld(h);
		const batchId = await merge(h);
		await run(
			"UPDATE material SET folder_id = 'material_folder:b' WHERE id = 'material:a'",
		);
		await run(
			"UPDATE vocab_deck SET group_id = 'vocab_group:b' WHERE id = 'vocab_deck:a'",
		);
		await run(
			"UPDATE material_folder SET parent_id = 'material_folder:a' WHERE id = 'material_folder:b'",
		);
		const before = await snapshot(h);
		await undo(h, batchId);
		const cells = compare(before, await snapshot(h)).changed.filter(
			({ cell }) =>
				/folder_id|parent_id|group_id|material_folder.name/.test(cell),
		);
		expect(cells.map(({ cell, id, to }) => [cell, id, to]).sort()).toEqual([
			["material.folder_id", "material:a", null],
			["material_folder.name", "material_folder:b", "name:b (materi)"],
			["material_folder.parent_id", "material_folder:b", null],
			["vocab_deck.group_id", "vocab_deck:a", null],
		]);
	});

	test("a value somebody changed at the center is kept", async () => {
		await h.db.insert(schema.materialFolder).values(
			[SOURCE, TARGET].map((orgId) => ({
				id: `folder-${orgId}`,
				orgId,
				name: "Unit 1",
			})),
		);
		const batchId = await merge(h);
		await run(
			`UPDATE material_folder SET name = 'Unit 1 mới' WHERE id = 'folder-${SOURCE}'`,
		);
		await undo(h, batchId);
		const { material_folder = [] } = await snapshot(h);
		expect(
			material_folder
				.filter((f) => String(f.id).startsWith("folder-"))
				.map((f) => [f.org_id, f.name])
				.sort(),
		).toEqual([
			[TARGET, "Unit 1"],
			[SOURCE, "Unit 1 mới"],
		]);
	});
});

describe("money", () => {
	test("spent credits stay spent, and the report says how many", async () => {
		await h.db
			.insert(schema.creditWallet)
			.values({ orgId: SOURCE, balance: 40 });
		const batchId = await merge(h);
		await run(
			`UPDATE credit_wallet SET balance = 15 WHERE org_id = '${TARGET}'`,
		);
		expect(await previewRollback(h.db, batchId, now())).toMatchObject({
			state: "clean",
			creditsNotReturned: 25,
		});
		await undo(h, batchId);
		const { credit_wallet = [] } = await snapshot(h);
		expect(
			Object.fromEntries(credit_wallet.map((w) => [w.org_id, w.balance])),
		).toEqual({ [SOURCE]: 15, [TARGET]: 0 });
	});

	test("transfers to the old account are counted, and the account goes home", async () => {
		const batchId = await merge(h);
		await pay("1111111111", "TOSAB12CD34 hoc phi");
		await pay("1111111111", "khong co ma", "txn-2");
		expect(await previewRollback(h.db, batchId, now())).toMatchObject({
			state: "clean",
			oldAccountTransactions: 2,
			oldAccountAmount: 1_000_000,
		});
		await undo(h, batchId);
		expect(await pay("1111111111", "khong co ma", "txn-3")).toBe("unmatched");
		const { payment_transaction = [] } = await snapshot(h);
		expect(
			payment_transaction
				.filter((p) => String(p.provider_txn_id).startsWith("txn-"))
				.map((p) => [p.provider_txn_id, p.org_id])
				.sort(),
		).toEqual([
			["txn-1", SOURCE],
			["txn-2", TARGET],
			["txn-3", SOURCE],
		]);
	});
});

describe("small states the teacher would notice", () => {
	test("an account the center added later stays on its list", async () => {
		const past = async (orgId: string) => {
			const { org_bank_link = [] } = await snapshot(h);
			const link = org_bank_link.find((row) => row.org_id === orgId);
			return JSON.parse(String(link?.past_bank_account_xids)) as string[];
		};
		const before = await past(SOURCE);
		const batchId = await merge(h);
		expect(await past(TARGET)).toEqual(["1111111111"]);
		await run(
			`UPDATE org_bank_link SET past_bank_account_xids = '["1111111111","3333333333"]' WHERE org_id = '${TARGET}'`,
		);
		await undo(h, batchId);
		expect(await past(TARGET)).toEqual(["3333333333"]);
		expect(await past(SOURCE)).toEqual(before);
	});

	test("notifications read at the center stay read at home", async () => {
		await h.db.insert(schema.teacherNotification).values(
			["read-later", "still-unread"].map((id) => ({
				id,
				orgId: SOURCE,
				studentId: PENDING,
				eventType: "assignment_submitted" as const,
				title: "Đã nộp bài",
				body: "",
				idempotencyKey: id,
			})),
		);
		await makeOld(h);
		const batchId = await merge(h);
		h.clock.now += 60_000;
		await h.db.insert(schema.teacherNotificationRead).values({
			notificationId: "read-later",
			userId: TEACHER,
			readAt: now(),
		});
		await undo(h, batchId);
		const { teacher_notification = [] } = await snapshot(h);
		const readAt = (id: string) =>
			teacher_notification.find((row) => row.id === id)?.read_at;
		expect(readAt("read-later")).toEqual(expect.any(Number));
		expect(readAt("still-unread")).toBeNull();
	});
});

describe("the steps of taking back", () => {
	test("checking writes no data, and changing one's mind unlocks the teacher", async () => {
		const batchId = await merge(h);
		const before = await snapshot(h);
		succeeded(await check(batchId));
		expect(await lock(batchId)).toBe(true);
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
		succeeded(await cancelRollback(h.db, batchId));
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "verified",
			locked: false,
		});
	});

	test("nothing happens without the lock", async () => {
		const batchId = await merge(h);
		const before = await snapshot(h);
		succeeded(await check(batchId));
		const input = { batchId, adminUserId: OWNER };
		expect(await rollbackOrgMerge(h.db, input, now())).toEqual({
			ok: false,
			reason: "changed",
		});
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
	});

	test("the teacher is locked until late rows are home", async () => {
		const batchId = await merge(h);
		const input = await takeBack(batchId);
		// Yêu cầu đã bắt đầu từ trước vẫn ghi vào trung tâm.
		await h.db.insert(schema.lesson).values({
			id: "late",
			orgId: TARGET,
			classId: CLASS,
			enrollmentId: `enroll-${PENDING}`,
			day: 1,
			time: "19:00",
			dur: 90,
		});
		expect(await finishRollback(h.db, batchId, now())).toMatchObject({
			reason: "too-early",
		});
		const locked = await h.request(TEACHER, "/api/classes", {
			body: { name: "Lớp", level: "", type: "ielts" },
		});
		expect(locked.status).toBe(423);
		h.clock.now += SETTLE_MS;
		succeeded(await finishRollback(h.db, batchId, now()));
		const { lesson = [] } = await snapshot(h);
		expect(lesson.find((row) => row.id === "late")?.org_id).toBe(SOURCE);
		// Chạy lại không đổi gì; sau khi tách có thể gộp lại từ đầu.
		const done = await snapshot(h);
		succeeded(await startUndo(h.db, input, now()));
		succeeded(await finishRollback(h.db, batchId, now()));
		expect(await snapshot(h)).toEqual(done);
		await undo(h, await merge(h));
		expect(compare(done, await snapshot(h))).toEqual(NOTHING);
	});
});

describe("what a person has to solve first", () => {
	const enroll = (studentId: string, classId: string) => async () => {
		await h.db.insert(schema.enrollment).values({
			id: `crossed-${studentId}`,
			orgId: TARGET,
			classId,
			studentId,
		});
		return () =>
			run(`DELETE FROM enrollment WHERE id = 'crossed-${studentId}'`);
	};

	test.each<[string, () => Promise<() => Promise<unknown>>]>([
		[
			"CLASS_HAS_OTHER_TEACHER",
			async () => {
				await h.addUser(TEACHER_TWO);
				await h.addMember(TEACHER_TWO, TARGET, "class_teacher");
				await h.db.insert(schema.classTeacherAssignment).values({
					id: "other",
					orgId: TARGET,
					classId: CLASS,
					userId: TEACHER_TWO,
				});
				return () =>
					run("DELETE FROM class_teacher_assignment WHERE id = 'other'");
			},
		],
		["STUDENT_IN_BOTH_PLACES", enroll(SURVEYED, "class:b")],
		["STUDENT_IN_BOTH_PLACES", enroll("student:b", CLASS)],
		[
			"TEACHER_NOT_IN_CENTER",
			async () => {
				const moveTo = (orgId: string) =>
					run(
						`UPDATE membership SET org_id = '${orgId}' WHERE user_id = '${TEACHER}'`,
					);
				await moveTo(SOURCE);
				return () => moveTo(TARGET);
			},
		],
		[
			"ATTEMPTS_ACTIVE",
			async () => {
				await run(
					`UPDATE quiz_attempt SET submitted_at = ${h.clock.now} WHERE id = 'live-attempt'`,
				);
				return () =>
					run(
						"UPDATE quiz_attempt SET submitted_at = started_at WHERE id = 'live-attempt'",
					);
			},
		],
	])("%s", async (code, breakIt) => {
		const batchId = await merge(h);
		const repair = await breakIt();
		const before = await snapshot(h);
		expect(await check(batchId)).toMatchObject({
			checkId: null,
			report: { state: "manual", reasons: [{ code }] },
		});
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
		await repair();
		await undo(h, batchId);
	});

	test("DUPLICATE_PROFILE_USED: a paired profile that was used again", async () => {
		await h.db.insert(schema.student).values({
			id: "kept",
			orgId: TARGET,
			name: "Học viên",
			email: `user-${SURVEYED}@example.com`,
		});
		await makeOld(h);
		const before = await snapshot(h);
		const pairs = [{ sourceStudentId: SURVEYED, targetStudentId: "kept" }];
		const batchId = await merge(h, scopeOf(pairs));
		await h.db.insert(schema.invoice).values({
			id: "new-invoice",
			orgId: TARGET,
			studentId: "kept",
			enrollmentId: `enroll-${SURVEYED}`,
			amount: 1,
		});
		expect(await check(batchId)).toMatchObject({
			checkId: null,
			report: {
				reasons: [{ code: "DUPLICATE_PROFILE_USED", count: 1 }],
				links: [{ reference: "invoice.student_id", rows: 1 }],
			},
		});
		await run("DELETE FROM invoice WHERE id = 'new-invoice'");
		await undo(h, batchId);
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
	});
});

describe("two teachers", () => {
	let start_: Snapshot;
	beforeEach(async () => {
		await addSecondSource(h);
		await seedEveryTable(h.db, SOURCE, "a");
		await seedEveryTable(h.db, SOURCE_TWO, "c");
		// Cả ba nơi có cùng tên và cùng mã thư viện.
		for (const [table, column] of [
			["material_folder", "name"],
			["course_category", "name"],
			["vocab_group", "normalized_name"],
			["assignment_prompt", "library_ref"],
			["assignment_test", "library_ref"],
			["study_pack", "source_pack_id"],
			["student_invitation", "email"],
			["comment_bank", "operation_id"],
		] as const) {
			await run(
				`UPDATE "${table}" SET "${column}" = 'same' WHERE id LIKE '%:_'`,
			);
		}
		await makeOld(h);
		start_ = await snapshot(h);
	});

	const rowsOf = (state: Snapshot, orgId: string) =>
		Object.fromEntries(
			Object.entries(state)
				.filter(([table]) => !/^org_merge|^user_write_lock/.test(table))
				.map(([table, rows]) => [
					table,
					rows.filter((row) => row.org_id === orgId),
				]),
		);

	test.each([
		["first", [0, 1]],
		["last", [1, 0]],
	] as const)(
		"taken back one at a time, the %s one first",
		async (_, order) => {
			const sources = [SOURCE, SOURCE_TWO];
			const batches = [await merge(h), await merge(h, scopeTwo)];
			for (const index of order) {
				await undo(h, batches[index] ?? "");
				const orgId = sources[index] ?? "";
				expect(rowsOf(await snapshot(h), orgId)).toEqual(rowsOf(start_, orgId));
			}
			expect(compare(start_, await snapshot(h))).toEqual(NOTHING);
		},
	);

	test("a student who joined the other teacher's class has to be sorted out", async () => {
		const first = await merge(h);
		const second = await merge(h, scopeTwo);
		await h.db.insert(schema.enrollment).values({
			id: "crossed",
			orgId: TARGET,
			classId: "class:c",
			studentId: SURVEYED,
		});
		for (const batchId of [first, second]) {
			expect(await check(batchId)).toMatchObject({
				report: {
					reasons: [{ code: "STUDENT_IN_BOTH_PLACES", count: 1 }],
					links: [{ reference: "enrollment.student_id", rows: 1 }],
				},
			});
		}
	});
});
