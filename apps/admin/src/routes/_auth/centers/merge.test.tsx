// @vitest-environment jsdom
import {
	onlineManager,
	QueryClient,
	QueryClientProvider,
} from "@tanstack/react-query";
import {
	ORG_MERGE_BLOCKER_CODES,
	ORG_MERGE_BLOCKER_MESSAGES,
	ORG_MERGE_LOAD_WARNING,
	ORG_MERGE_PHASES,
	ORG_MERGE_REFERENCE_HEADINGS,
	ORG_MERGE_STEP_MESSAGES,
	type OrgMergeDifference,
	type OrgMergeDryRun,
	type OrgMergeDryRunResponse,
	type OrgMergeRelease,
	type OrgMergeSource,
	type OrgMergeSourceListResponse,
	type OrgMergeState,
	type OrgMergeStepErrorCode,
	type OrgMergeStudentPairCandidate,
	type OrgMergeUndoCheckResponse,
	type OrgMergeUndoDetails,
	type OrgMergeUndoReport,
	orgMergeNoticesSchema,
} from "@teacher-os/api/org-merge-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	Link: ({ to, children }: { to: string; children?: ReactNode }) => (
		<a href={to}>{children}</a>
	),
}));
vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
		warning: vi.fn(),
	},
}));

import {
	canConfirm,
	differenceExamples,
	differenceText,
	refusedBeforeNote,
} from "@/components/org-merge/difference-texts";
import {
	BLOCKER_SOLUTIONS,
	NOTICE_TEXTS,
	TABLE_LABELS,
	UNDO_SOLUTIONS,
} from "@/components/org-merge/merge-texts";
import { createAdminQueryClient } from "@/lib/query-client";
import { mergePollInterval } from "@/lib/repos/org-merge";
import { AdminOrgMergeRoute } from "./merge";

const MINUTE = 60_000;
const at = (offset: number) => new Date(Date.now() + offset).toISOString();

function mergeState(patch: Partial<OrgMergeState> = {}): OrgMergeState {
	return {
		batchId: "batch-secret-1",
		sourceOrgId: "org-secret-source",
		sourceName: "Không gian của Cô Một",
		targetOrgId: "org-secret-target",
		targetName: "Trung tâm Mới",
		teacherName: "Cô Một",
		teacherEmail: "one@test.local",
		phase: "checked",
		actions: ["apply", "cancel"],
		teacherLocked: false,
		lockedAt: null,
		continueAt: null,
		check: { checkId: "check-secret-1", expiresAt: at(14 * MINUTE) },
		createdAt: at(-MINUTE),
		appliedAt: null,
		verifiedAt: null,
		rolledBackAt: null,
		release: null,
		...patch,
	};
}

const settling = (patch: Partial<OrgMergeState> = {}) =>
	mergeState({
		phase: "settling",
		actions: ["undo-check"],
		teacherLocked: true,
		lockedAt: at(-MINUTE),
		appliedAt: at(-MINUTE),
		continueAt: at(4.5 * MINUTE),
		check: null,
		...patch,
	});

const toVerify = () =>
	settling({ phase: "to-verify", actions: ["finish", "undo-check"] });
const merged = (patch: Partial<OrgMergeState> = {}) =>
	settling({
		phase: "merged",
		actions: ["undo-check"],
		teacherLocked: false,
		lockedAt: null,
		verifiedAt: at(0),
		...patch,
	});

/** Chỗ lệch xác nhận được, với dấu riêng của các dòng gây ra nó. */
const mayAccept = (
	check: string,
	rows: number,
	seen = `seen-secret-${check}-${rows}`,
): OrgMergeDifference => ({
	check,
	rows,
	direction: "fewer",
	acceptable: true,
	seen,
});

const noNotices = Object.fromEntries(
	Object.keys(orgMergeNoticesSchema.shape).map((key) => [key, 0]),
) as OrgMergeDryRun["notices"];

function dryRun(patch: Partial<OrgMergeDryRun> = {}): OrgMergeDryRun {
	return {
		ready: true,
		blockers: [],
		notices: { ...noNotices, activeMcpTokens: 1, privatePrompts: 7 },
		tables: [
			{ table: "class", moves: 3, stays: 0 },
			{ table: "student", moves: 24, stays: 2 },
			{ table: "lesson", moves: 1200, stays: 0 },
			{ table: "credit_wallet", moves: 0, stays: 1 },
		],
		collisions: [],
		references: [],
		probes: { tables: 1, uniqueKeys: 1, references: 1 },
		cost: {
			statements: 1,
			totalParameters: 1,
			maxParametersPerStatement: 1,
			maxStatementBytes: 1,
			ledgerRows: 1,
			estimatedRowsWritten: 1,
			takeBackLoad: 1,
		},
		...patch,
	};
}

const undoReport = (
	patch: Partial<OrgMergeUndoReport> = {},
): OrgMergeUndoReport => ({
	batchId: "batch-secret-1",
	state: "clean",
	reasons: [],
	links: [],
	newRows: 12,
	copies: 0,
	creditsNotReturned: 0,
	oldAccountTransactions: 0,
	oldAccountAmount: 0,
	tokensNotReturned: 0,
	historyProfiles: 0,
	leavingStudents: 0,
	studentsStaying: 0,
	openInvoices: 0,
	staysInCenter: [],
	takeBackLoad: 10,
	maxTakeBackLoad: 100,
	...patch,
});

const undoDetails = (
	patch: Partial<OrgMergeUndoDetails> = {},
): OrgMergeUndoDetails => ({
	studentsInBothPlaces: [],
	leavingStudents: [],
	openInvoices: [],
	...patch,
});

const pair = (
	patch: Partial<OrgMergeStudentPairCandidate> = {},
): OrgMergeStudentPairCandidate => ({
	sourceStudentId: "student-secret-a",
	sourceName: "Học viên A",
	sourceEmail: "a@test.local",
	targetStudentId: "student-secret-b",
	targetName: "Học viên A (trung tâm)",
	targetEmail: "a@test.local",
	required: true,
	...patch,
});

const source = (patch: Partial<OrgMergeSource> = {}): OrgMergeSource => ({
	orgId: "org-secret-source",
	name: "Không gian của Cô Một",
	teacherName: "Cô Một",
	teacherEmail: "one@test.local",
	classCount: 3,
	studentCount: 24,
	...patch,
});

interface Reply {
	status: number;
	body: unknown;
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let merges: OrgMergeState[];
let readsFail: boolean;
let reads: number;
let writeReplies: Array<() => Reply | Promise<Reply>>;
let writes: Array<{ path: string; body: unknown }>;
let urls: string[];
let findSources: (search: string) => OrgMergeSourceListResponse;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	merges = [];
	readsFail = false;
	reads = 0;
	writeReplies = [];
	writes = [];
	urls = [];
	findSources = () => ({ sources: [source()], truncated: false });
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = String(input);
		urls.push(url);
		if (!init?.method) {
			if (readsFail) throw new TypeError("offline");
			if (url.endsWith("/api/admin/centers")) {
				return new Response(
					JSON.stringify({
						centers: [
							{
								orgId: "org-secret-target",
								displayName: "Trung tâm Mới",
								status: "active",
								classCount: 0,
								studentCount: 0,
							},
							{
								orgId: "org-paused",
								displayName: "Trung tâm Nghỉ",
								status: "inactive",
								classCount: 0,
								studentCount: 0,
							},
						],
					}),
				);
			}
			if (url.endsWith("/sources")) {
				return new Response(JSON.stringify(findSources("")));
			}
			reads += 1;
			return new Response(JSON.stringify({ merges }));
		}
		// Tìm giáo viên cũng là POST nhưng không đổi gì.
		if (url.endsWith("/sources")) {
			const { search } = JSON.parse(String(init.body));
			return new Response(JSON.stringify(findSources(search)));
		}
		writes.push({
			path: url.split("/api/admin/org-merge/")[1] ?? "",
			body: JSON.parse(String(init.body)),
		});
		const next = writeReplies.shift();
		if (!next) throw new Error(`unexpected write ${url}`);
		const reply = await next();
		return new Response(JSON.stringify(reply.body), { status: reply.status });
	});
});

afterEach(() => {
	act(() => root.unmount());
	client.clear();
	container.remove();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

function renderPage() {
	act(() => {
		root.render(
			<QueryClientProvider client={client}>
				<AdminOrgMergeRoute />
			</QueryClientProvider>,
		);
	});
}

const dialog = () =>
	document.querySelector('[role="dialog"]') as HTMLElement | null;
const buttons = (scope: ParentNode = container) =>
	[...scope.querySelectorAll("button")].filter((el) => !el.closest("details"));
function button(name: string, scope: ParentNode | null = container) {
	const found = buttons(scope ?? container).find(
		(el) => el.textContent === name,
	);
	if (!found) {
		throw new Error(
			`no button ${name} in ${buttons(scope ?? container).map((el) => el.textContent)}`,
		);
	}
	return found;
}
const click = (name: string, scope?: ParentNode | null) =>
	act(async () => button(name, scope).click());
const seen = (text: string | RegExp) =>
	vi.waitFor(() => expect(container.textContent).toMatch(text));
const cardOf = (testId: string) =>
	container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;

const ok =
	(state: OrgMergeState, extra: object = {}) =>
	() => {
		merges = [state, ...merges.filter((m) => m.batchId !== state.batchId)];
		return { status: 200, body: { state, ...extra } };
	};
const refuse =
	(
		code: OrgMergeStepErrorCode,
		state: OrgMergeState | null,
		extra: object = {},
	) =>
	(): Reply => {
		if (state) {
			merges = [state, ...merges.filter((m) => m.batchId !== state.batchId)];
		}
		return {
			status: code === "MERGE_NOT_FOUND" ? 404 : 409,
			body: { error: ORG_MERGE_STEP_MESSAGES[code], code, state, ...extra },
		};
	};
/** Máy chủ đã làm xong nhưng câu trả lời không về tới trình duyệt. */
const lost = (state: OrgMergeState | null) => (): Reply => {
	if (state) merges = [state];
	throw new TypeError("offline");
};

/** Chọn giáo viên, trung tâm rồi xem trước. */
async function openAndCheck() {
	renderPage();
	await vi.waitFor(() =>
		expect(button("Gộp một giáo viên").disabled).toBe(false),
	);
	await click("Gộp một giáo viên");
	await seen("one@test.local");
	await vi.waitFor(() =>
		expect(container.querySelector("select")).toBeTruthy(),
	);
	await act(async () => {
		container.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
	});
	const select = container.querySelector("select") as HTMLSelectElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(
			HTMLSelectElement.prototype,
			"value",
		)?.set?.call(select, "org-secret-target");
		select.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await click("Xem trước");
	await seen("Kết quả xem trước");
}

/** Lần xem trước đạt; `check` là của chính nó, còn `state` được đọc sau. */
const preview = (
	state: OrgMergeState,
	report = dryRun(),
	studentPairs: OrgMergeStudentPairCandidate[] = [],
	check: OrgMergeDryRunResponse["check"] = {
		batchId: state.batchId,
		expiresAt: state.check?.expiresAt ?? at(0),
	},
) => ok(state, { report, studentPairs, check });
/** Trả lời của lần kiểm tra trước khi hoàn tác; `check` như ở `preview`. */
const undoChecked = (
	state: OrgMergeState,
	{
		report = undoReport(),
		details = undoDetails(),
		check = report.state === "clean" ? state.check : null,
	}: Partial<
		Pick<OrgMergeUndoCheckResponse, "report" | "details" | "check">
	> = {},
) => ok(state, { report, details, check });
const planned = (
	studentPairs: OrgMergeStudentPairCandidate[] = [],
	report = dryRun(),
) => preview(mergeState(), report, studentPairs);
const blocked =
	(report: OrgMergeDryRun, studentPairs: OrgMergeStudentPairCandidate[] = []) =>
	() => ({
		status: 200,
		body: { report, studentPairs, check: null, state: null },
	});

/** Trung tâm giữ nguyên giáo viên của lớp, và ghi tiền đã thu bằng cách khác. */
const CENTER_WAITS =
	/tới khi Hoàn tất xong, đừng đổi giáo viên của các lớp.*tạm không dùng được nút Đã nhận.*Công nợ/;

const REASON = "Đối chiếu chạy quá lâu, giáo viên có lớp lúc 19 giờ";

const released = (
	release: Partial<OrgMergeRelease> = {},
	patch: Partial<OrgMergeState> = {},
) =>
	mergeState({
		phase: "released",
		actions: ["resume"],
		appliedAt: at(-60 * MINUTE),
		check: null,
		release: {
			releasedAt: at(-30 * MINUTE),
			releasedBy: "Quản trị A",
			reason: REASON,
			lastFailure: null,
			rowsLeft: [],
			...release,
		},
		...patch,
	});

describe("merge list", () => {
	it("puts the locked teacher first and says since when, what next and from when", async () => {
		merges = [settling(), merged({ batchId: "other", teacherName: "Cô Hai" })];
		renderPage();
		await seen("Cô Một đang chỉ xem được, không lưu được gì");
		const [first, second] = container.querySelectorAll("li[class], ul > li");
		expect(first?.textContent).toContain("Cô Một");
		expect(second?.textContent).toContain("Cô Hai");
		const card = cardOf("locked-merge");
		expect(card.textContent).toMatch(/Từ \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
		expect(card.textContent).toContain("Khóa không tự mở");
		expect(card.textContent).toContain("Việc tiếp theo: Hết giờ chờ");
		expect(card.textContent).toMatch(/Hoàn tất được từ \d{2}:\d{2}/);
		expect(cardOf("merge-countdown").textContent).toMatch(/^4:\d{2}$/);
		expect(button("Hoàn tất", card).disabled).toBe(true);
		expect(button("Gộp một giáo viên").disabled).toBe(true);
	});

	it("offers only the steps the server allows in every phase", async () => {
		const labels = {
			apply: "Gộp tiếp",
			finish: "Hoàn tất",
			"undo-check": /Hoàn tác|Kiểm tra lại để hoàn tác/,
			cancel: /Hủy lần gộp|Thôi hoàn tác/,
			release: /Mở khóa khi chưa đối chiếu/,
			resume: /Khóa lại để đối chiếu/,
		} as const;
		for (const phase of ORG_MERGE_PHASES) {
			for (const actions of [
				[],
				["apply", "cancel"],
				["finish", "undo-check", "undo", "release"],
				["resume"],
			] as OrgMergeState["actions"][]) {
				merges = [mergeState({ phase, actions, lockedAt: at(-5 * MINUTE) })];
				client.clear();
				act(() => root.unmount());
				root = createRoot(container);
				renderPage();
				await seen("Cô Một");
				const names = [
					...container.querySelectorAll<HTMLButtonElement>(
						'[data-testid="merge-card"] button:enabled',
					),
				].map((el) => el.textContent ?? "");
				for (const [action, label] of Object.entries(labels)) {
					if (names.some((name) => name.match(label))) {
						expect(actions, `${phase} shows ${label}`).toContain(action);
					}
				}
			}
		}
	});

	it("says what the center leaves alone, only while its data waits for the check", async () => {
		const told: string[] = [];
		const undone: string[] = [];
		for (const phase of ORG_MERGE_PHASES) {
			merges = [mergeState({ phase, lockedAt: at(-5 * MINUTE) })];
			client.clear();
			act(() => root.unmount());
			root = createRoot(container);
			renderPage();
			await seen("Cô Một");
			const text = container.textContent ?? "";
			if (CENTER_WAITS.test(text)) told.push(phase);
			if (/cả hai bên tạm không dùng được nút Đã nhận.*Công nợ/.test(text)) {
				undone.push(phase);
			}
		}
		expect(told).toEqual(["settling", "to-verify", "released"]);
		expect(undone).toEqual([
			"undo-settling",
			"undo-to-verify",
			"undo-released",
		]);
	});

	it("keeps the steps of a running merge shut for one minute", async () => {
		merges = [
			settling({
				phase: "interrupted",
				actions: ["apply", "cancel"],
				lockedAt: at(-20_000),
				appliedAt: null,
				continueAt: null,
			}),
		];
		renderPage();
		await seen("Bấm tiếp được từ");
		expect(button("Gộp tiếp").disabled).toBe(true);
		expect(button("Hủy lần gộp").disabled).toBe(true);

		merges = [{ ...(merges[0] as OrgMergeState), lockedAt: at(-2 * MINUTE) }];
		await act(async () => void (await client.refetchQueries()));
		await vi.waitFor(() => expect(button("Gộp tiếp").disabled).toBe(false));
		await click("Hủy lần gộp");
		expect(dialog()?.textContent).toContain("lưu lại được ngay");
		writeReplies = [ok(mergeState({ phase: "cancelled", actions: [] }))];
		await click("Hủy lần gộp", dialog());
		await seen("Đã hủy hoặc đã hoàn tác (1)");
		expect(writes).toEqual([
			{ path: "cancel", body: { batchId: "batch-secret-1" } },
		]);
	});

	it("finishes once when pressed twice, then releases the page", async () => {
		merges = [toVerify()];
		writeReplies = [ok(merged())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await act(async () => {
			const finish = button("Hoàn tất");
			finish.click();
			finish.click();
		});
		await seen("Đã đối chiếu xong");
		expect(writes).toEqual([
			{ path: "finish", body: { batchId: "batch-secret-1" } },
		]);
		expect(toast.success).toHaveBeenCalledWith(
			"Đã gộp xong và mở khóa cho giáo viên.",
		);
		expect(cardOf("locked-merge")).toBeNull();
		expect(button("Gộp một giáo viên").disabled).toBe(false);
	});

	it("shows damage that cannot be accepted and keeps the lock", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					{ check: "misplaced:invoice", rows: 3, direction: "changed" },
					mayAccept("rows:lesson", 1),
				],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen(ORG_MERGE_STEP_MESSAGES.VERIFICATION_FAILED);
		const problem = cardOf("merge-problem");
		expect(cardOf("merge-damaged").textContent).toContain(
			"Nằm sai nơi: Hóa đơn",
		);
		expect(cardOf("merge-damaged").textContent).toContain("misplaced:invoice");
		expect(cardOf("merge-damaged").textContent).toContain(
			"Không xác nhận được",
		);
		expect(cardOf("merge-changed").textContent).toContain(
			"Số dòng khác lúc vừa chuyển: Buổi học của từng học viên",
		);
		expect(problem.querySelector("input")).toBeNull();
		expect(() => button("Xác nhận và hoàn tất")).toThrow();
		expect(cardOf("locked-merge").contains(problem)).toBe(true);
		expect(button("Hoàn tất").disabled).toBe(false);
	});

	it("sends exactly the changes that were read and confirmed", async () => {
		const differences = [
			mayAccept("rows:lesson", 1),
			mayAccept("students:active", 2),
		];
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), { differences }),
			ok(merged()),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		const changed = cardOf("merge-changed");
		expect(changed.textContent).toContain("mất 1 dòng");
		expect(changed.textContent).toContain("2 lượt học rời lớp");
		expect(document.body.innerHTML).not.toContain("seen-secret");
		expect(button("Xác nhận và hoàn tất").disabled).toBe(true);
		await tickAll();
		await click("Xác nhận và hoàn tất");
		await seen("Đã đối chiếu xong");
		expect(writes.map(({ body }) => body)).toEqual([
			{ batchId: "batch-secret-1" },
			{
				batchId: "batch-secret-1",
				acceptedChanges: [
					{
						check: "rows:lesson",
						rows: 1,
						seen: "seen-secret-rows:lesson-1",
					},
					{
						check: "students:active",
						rows: 2,
						seen: "seen-secret-students:active-2",
					},
				],
			},
		]);
	});

	it("replaces the list with the last answer and asks for all of it again", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [mayAccept("rows:lesson", 1), mayAccept("rows:course", 2)],
			}),
			// Một chỗ cùng số nhưng khác dòng, một chỗ hết lệch, một chỗ mới.
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					mayAccept("rows:lesson", 1, "seen-again"),
					mayAccept("rows:material", 1),
				],
			}),
			ok(merged()),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		await tickAll();
		await click("Xác nhận và hoàn tất");
		await seen("Dữ liệu lại đổi sau khi bạn xác nhận");
		expect(writes).toHaveLength(2);
		expect(cardOf("merge-changed").textContent).toContain("rows:material");
		expect(cardOf("merge-changed").textContent).not.toContain("rows:course");
		expect(cardOf("merge-changed").querySelector("input:checked")).toBeNull();
		expect(button("Xác nhận và hoàn tất").disabled).toBe(true);

		await tickAll();
		await click("Xác nhận và hoàn tất");
		await seen("Đã đối chiếu xong");
		expect(writes[2]?.body).toEqual({
			batchId: "batch-secret-1",
			acceptedChanges: [
				{ check: "rows:lesson", rows: 1, seen: "seen-again" },
				{
					check: "rows:material",
					rows: 1,
					seen: "seen-secret-rows:material-1",
				},
			],
		});
	});

	it("never sends an old confirmation with a plain finish", async () => {
		merges = [toVerify()];
		const again = refuse("VERIFICATION_FAILED", toVerify(), {
			differences: [mayAccept("rows:lesson", 1)],
		});
		writeReplies = [again, again];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		await tickAll();
		await click("Hoàn tất");
		await vi.waitFor(() => expect(writes).toHaveLength(2));
		await seen("Xác nhận và hoàn tất");
		expect(writes[1]?.body).toEqual({ batchId: "batch-secret-1" });
		expect(button("Xác nhận và hoàn tất").disabled).toBe(true);
	});

	it("asks again when other rows are behind the same number", async () => {
		merges = [toVerify()];
		writeReplies = ["seen-first", "seen-second"].map((mark) =>
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [mayAccept("rows:lesson", 1, mark)],
			}),
		);
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		await tickAll();
		await click("Xác nhận và hoàn tất");
		await seen("kể cả chỗ trông như cũ");
		expect(cardOf("merge-changed").querySelector("input")?.checked).toBe(false);
		expect(button("Xác nhận và hoàn tất").disabled).toBe(true);
	});

	it("names the way out of an invoice marked as paid during the wait", async () => {
		const differences = [
			{ check: "money:paid-without-payment", rows: 2, direction: "more" },
		];
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), { differences }),
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					...differences,
					{ check: "exposed:test", rows: 1, direction: "changed" },
				],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen(
			"chủ trung tâm mở Học phí, gán khoản tiền ở mục Giao dịch chưa khớp",
		);
		const damaged = () => cardOf("merge-damaged").textContent ?? "";
		expect(damaged()).toContain("2 hóa đơn");
		expect(damaged()).toContain(
			"Nếu không có khoản chuyển khoản nào, bấm Hoàn tác",
		);
		expect(damaged()).not.toContain("Gửi bảng này");
		expect(() => button("Xác nhận và hoàn tất")).toThrow();
		expect(button("Hoàn tác").disabled).toBe(false);

		await click("Hoàn tất");
		await seen("Bộ đề trong kho chung có chứa đề riêng");
		expect(damaged()).toContain(
			"Chỗ nào không ghi cách xử lý thì gửi bảng này",
		);
	});

	it("offers no take-back for such an invoice once the data has returned", async () => {
		const returned = settling({ phase: "undo-to-verify", actions: ["finish"] });
		merges = [returned];
		writeReplies = [
			refuse("VERIFICATION_FAILED", returned, {
				differences: [
					{ check: "money:paid-without-payment", rows: 1, direction: "more" },
				],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("giáo viên mở Học phí");
		expect(cardOf("merge-damaged").textContent).toContain(
			"Nếu không có khoản chuyển khoản nào, báo bộ phận kỹ thuật",
		);
		expect(cardOf("merge-damaged").textContent).not.toContain("bấm Hoàn tác");
	});

	it("lets both people press again when two of them finish at once", async () => {
		const returned = settling({
			phase: "undo-to-verify",
			actions: ["finish"],
		});
		merges = [returned];
		writeReplies = [
			refuse("DATA_CHANGED", returned),
			ok(merged({ phase: "undone", actions: [] })),
		];
		renderPage();
		await seen("dừng giữa chừng thì bấm lại");
		const before = reads;
		await click("Hoàn tất");
		await seen("Có người khác vừa thao tác trên lần gộp này");
		expect(container.textContent).not.toContain("xem trước lại");
		expect(reads).toBeGreaterThan(before);
		await click("Hoàn tất");
		await seen("Dữ liệu đã trở về không gian riêng");
		expect(cardOf("merge-problem")).toBeNull();
	});

	it("says that finishing goes on where it stopped", async () => {
		const returned = settling({
			phase: "undo-to-verify",
			actions: ["finish"],
		});
		merges = [returned];
		writeReplies = [
			() => ({
				status: 500,
				body: {
					error: ORG_MERGE_STEP_MESSAGES.OUTCOME_UNKNOWN,
					code: "OUTCOME_UNKNOWN",
					state: null,
				},
			}),
			ok(merged({ phase: "undone", actions: [] })),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("bấm lại để làm tiếp từ chỗ đang dở");
		await vi.waitFor(() => expect(button("Hoàn tất").disabled).toBe(false));
		await click("Hoàn tất");
		await seen("Dữ liệu đã trở về không gian riêng");
	});

	it("lists the rows written late with the ids an operator needs", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("LATE_ROWS_REFUSED", toVerify(), {
				lateRows: [
					{ table: "enrollment", rows: 12, ids: ["late-a", "late-b"] },
					{ table: "lesson_material.material_id", rows: 1, ids: [] },
					{ table: "brand_new_table", rows: 1, ids: ["late-c"] },
				],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen(ORG_MERGE_STEP_MESSAGES.LATE_ROWS_REFUSED);
		const late = cardOf("merge-late-rows");
		const [first, link, unknown] = late.querySelectorAll(":scope > ul > li");
		expect(first?.textContent).toContain("Lượt ghi danh");
		expect(first?.textContent).toContain("12 dòng");
		expect(first?.textContent).toMatch(/late-alate-b.*và 10 dòng nữa/);
		expect(link?.textContent).toContain(
			"Liên kết sẽ bị cắt: Tài liệu của buổi học",
		);
		expect(unknown?.textContent).toMatch(/Dữ liệu khác.*brand_new_table/);
		expect(late.textContent).toContain("Phải sửa xong");
		expect(() => button("Xác nhận và hoàn tất")).toThrow();
		expect(urls.join(" ")).not.toContain("late-");
		expect(window.location.href).not.toContain("late-");
	});

	it("asks the server again soon after the waiting time is over", () => {
		const now = Date.now();
		expect(mergePollInterval(undefined, now)).toBe(false);
		expect(mergePollInterval([merged()], now)).toBe(false);
		expect(mergePollInterval([toVerify()], now)).toBe(15_000);
		expect(mergePollInterval([settling()], now)).toBe(15_000);
		expect(
			mergePollInterval([settling({ continueAt: at(3_000) })], now),
		).toBeLessThanOrEqual(3_100);
		expect(
			mergePollInterval([settling({ continueAt: at(-MINUTE) })], now),
		).toBe(5_000);
	});
});

describe("releasing without the check", () => {
	const mayRelease = (patch: Partial<OrgMergeState> = {}) =>
		settling({
			phase: "to-verify",
			actions: ["finish", "undo-check", "release"],
			continueAt: at(-MINUTE),
			...patch,
		});
	const type = (text: string) =>
		act(async () => {
			const field = dialog()?.querySelector("textarea") as HTMLTextAreaElement;
			Object.getOwnPropertyDescriptor(
				HTMLTextAreaElement.prototype,
				"value",
			)?.set?.call(field, text);
			field.dispatchEvent(new Event("input", { bubbles: true }));
		});
	const RELEASE = "Mở khóa khi chưa đối chiếu…";
	const CONFIRM = "Mở khóa, chưa đối chiếu";

	it("says what the step does not do, then sends the trimmed reason once", async () => {
		merges = [mayRelease()];
		writeReplies = [ok(released())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		const names = buttons(cardOf("locked-merge")).map((el) => el.textContent);
		expect(names.at(-1)).toBe(RELEASE);
		await click(RELEASE);
		const text = dialog()?.textContent ?? "";
		expect(text).toContain("Hãy thử Hoàn tất trước");
		expect(text).toContain("Cô Một lưu lại được ngay");
		expect(text).toContain("Dữ liệu CHƯA được đối chiếu");
		expect(text).toContain("không hoàn tác lần gộp");
		expect(text).toContain(
			"Chưa gộp được lần nào khác cho Cô Một hoặc Trung tâm Mới",
		);
		expect(text).toContain("Đừng ghi tên, email hay số điện thoại");
		await type(`  ${REASON}  `);
		await act(async () => {
			const confirm = button(CONFIRM, dialog());
			confirm.click();
			confirm.click();
		});
		await seen("chưa ai đối chiếu");
		expect(writes).toEqual([
			{ path: "release", body: { batchId: "batch-secret-1", reason: REASON } },
		]);
		expect(dialog()).toBeNull();
		expect(toast.success).not.toHaveBeenCalled();
		expect(toast.warning).toHaveBeenCalledWith(
			"Đã mở khóa cho giáo viên. Dữ liệu chưa được đối chiếu.",
			expect.anything(),
		);
	});

	it.each([
		["", "Viết ít nhất 10 ký tự."],
		["   ngắn     ", "Viết ít nhất 10 ký tự."],
		["a".repeat(501), "Dài quá 500 ký tự"],
	])("refuses the reason %j and goes to the field", async (typed, error) => {
		merges = [mayRelease()];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click(RELEASE);
		await type(typed);
		expect(dialog()?.textContent).not.toContain(error);
		await click(CONFIRM, dialog());
		const field = dialog()?.querySelector("textarea");
		expect(dialog()?.textContent).toContain(error);
		expect(field?.getAttribute("aria-invalid")).toBe("true");
		expect(document.activeElement).toBe(field);
		expect(writes).toEqual([]);
	});

	it("keeps what was typed when the server refuses", async () => {
		merges = [mayRelease()];
		writeReplies = [refuse("TOO_EARLY", settling())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click(RELEASE);
		await type(REASON);
		await click(CONFIRM, dialog());
		await seen(ORG_MERGE_STEP_MESSAGES.TOO_EARLY);
		expect(cardOf("locked-merge")).toBeTruthy();
		expect(() => button(RELEASE)).toThrow();

		merges = [mayRelease()];
		await act(async () => void (await client.refetchQueries()));
		await vi.waitFor(() => expect(button(RELEASE)).toBeTruthy());
		await click(RELEASE);
		expect(dialog()?.querySelector("textarea")?.value).toBe(REASON);
	});

	it.each([
		["released", "Dữ liệu đã chuyển sang trung tâm và giáo viên lưu lại được"],
		["undo-released", "Dữ liệu đã trả về nơi cũ và giáo viên lưu lại được"],
	] as const)(
		"shows %s as open work with who, when and why",
		async (phase, happened) => {
			merges = [
				released(
					{
						lastFailure: {
							step: phase === "released" ? "finish" : "undo",
							code: "OUTCOME_UNKNOWN",
							at: at(-40 * MINUTE),
							differences: null,
						},
						rowsLeft: [{ table: "lesson", rows: 1200 }],
					},
					{ phase },
				),
			];
			renderPage();
			await seen(happened);
			const card = cardOf("merge-card");
			expect(card.closest("details")).toBeNull();
			expect(card.textContent).toContain("Chưa đối chiếu");
			expect(card.textContent).not.toMatch(
				/Đã gộp|Đã hoàn tác|(gộp|hoàn tác) xong/,
			);
			expect(card.querySelector(".bg-success, .bg-success-soft")).toBeNull();
			const panel = cardOf("merge-release").textContent ?? "";
			expect(panel).toMatch(
				/Mở khóa lúc\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}, bởi Quản trị A/,
			);
			expect(panel).toContain(REASON);
			expect(panel).toMatch(
				phase === "released"
					? /Hoàn tất lúc .*: chạy quá lâu/
					: /Hoàn tác lúc .*: chạy quá lâu/,
			);
			expect(panel).toMatch(/Buổi học của từng học viênlesson1\.200/);
			expect(buttons(card).map((el) => el.textContent)).toEqual([
				"Khóa lại để đối chiếu…",
			]);
			// Các giáo viên khác vẫn gộp được.
			expect(button("Gộp một giáo viên").disabled).toBe(false);
		},
	);

	it("tells rows that were not counted from no rows left", async () => {
		merges = [released({ rowsLeft: null, releasedBy: null })];
		renderPage();
		await seen("Không đo được số dòng còn nằm sai nơi");
		expect(cardOf("merge-release").textContent).toContain(
			"bởi một tài khoản không còn nữa",
		);
		expect(cardOf("merge-release").textContent).toContain(
			"Chưa có lần nào chạy hỏng",
		);
		expect(container.textContent).not.toContain("không còn dòng nào");

		merges = [released()];
		await act(async () => void (await client.refetchQueries()));
		await seen("Lúc mở khóa không còn dòng nào nằm sai nơi");
		expect(container.textContent).not.toContain("Không đo được");
	});

	it("warns before locking again, then waits for the check as before", async () => {
		merges = [released()];
		writeReplies = [ok(settling())];
		renderPage();
		await seen("chưa ai đối chiếu");
		await click("Khóa lại để đối chiếu…");
		const text = dialog()?.textContent ?? "";
		expect(text).toContain("Cô Một lại chỉ xem được, không lưu được gì");
		expect(text).toContain("Giờ chờ chạy lại từ đầu");
		await click("Khóa lại", dialog());
		await seen(/Hoàn tất được từ \d{2}:\d{2}/);
		expect(writes).toEqual([
			{ path: "resume", body: { batchId: "batch-secret-1" } },
		]);
		expect(cardOf("merge-release")).toBeNull();
		expect(button("Hoàn tất").disabled).toBe(true);
		expect(toast.success).not.toHaveBeenCalled();
	});

	it("says that another merge has to end before locking again", async () => {
		const other = settling({ batchId: "other", teacherName: "Cô Hai" });
		merges = [other, released()];
		writeReplies = [refuse("ANOTHER_RUN_ACTIVE", released())];
		renderPage();
		await seen("chưa ai đối chiếu");
		await click("Khóa lại để đối chiếu…");
		await click("Khóa lại", dialog());
		await seen(ORG_MERGE_STEP_MESSAGES.ANOTHER_RUN_ACTIVE);
		expect(cardOf("merge-release")).toBeTruthy();
	});

	it("asks the teacher, not the center, about changes after a take-back", async () => {
		const returned = settling({
			phase: "undo-to-verify",
			actions: ["finish", "release"],
		});
		const differences = [
			mayAccept("rows:lesson", 1),
			{ ...mayAccept("bank:sourceLink", 2), direction: "changed" as const },
		];
		merges = [returned];
		writeReplies = [
			refuse("VERIFICATION_FAILED", returned, { differences }),
			ok(merged({ phase: "undone", actions: [] })),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-changed")).toBeTruthy());
		const changed = cardOf("merge-changed");
		expect(changed.textContent).toContain("hỏi lại giáo viên");
		expect(changed.textContent).toContain("do giáo viên hoặc học viên làm");
		expect(changed.textContent).not.toContain("người của trung tâm");
		expect(changed.textContent).toContain(
			"Liên kết ngân hàng của giáo viên khác lúc trước khi gộp",
		);
		await tickAll();
		await click("Xác nhận và hoàn tất");
		await seen("Dữ liệu đã trở về không gian riêng");
		expect(writes[1]?.body).toEqual({
			batchId: "batch-secret-1",
			acceptedChanges: differences.map(({ check, rows, seen }) => ({
				check,
				rows,
				seen,
			})),
		});
	});

	it("leads from the preview to the merge that is still unchecked", async () => {
		const report = dryRun({
			ready: false,
			blockers: [{ code: "RELEASED_MERGE_UNVERIFIED", count: 1 }],
		});
		merges = [
			released(
				{},
				{
					batchId: "other",
					sourceOrgId: "x",
					targetOrgId: "y",
					teacherName: "Cô Hai",
				},
			),
			released({}, { sourceOrgId: "z", teacherName: "Cô Ba" }),
		];
		writeReplies = [blocked(report)];
		await openAndCheck();
		expect(cardOf("merge-blockers").textContent).toContain(
			ORG_MERGE_BLOCKER_MESSAGES.RELEASED_MERGE_UNVERIFIED,
		);
		await click("Mở lần gộp cần đối chiếu");
		await seen("Gộp giáo viên vào trung tâm");
		expect(document.activeElement?.tagName).toBe("LI");
		expect(document.activeElement?.textContent).toContain("Cô Ba");
	});
});

describe("new merge", () => {
	it("explains every blocker and offers no way to go on", async () => {
		writeReplies = [
			blocked(
				dryRun({
					ready: false,
					blockers: [
						{ code: "TARGET_BANK_NOT_LINKED", count: 1 },
						{ code: "LINKED_WITH_CENTER", count: 4 },
					],
					references: [
						{
							column: "class.syllabus_id",
							leftBehind: 0,
							pointsAcross: 0,
							intoCenter: 4,
							fromCenter: 0,
							foreign: 0,
						},
					],
				}),
			),
		];
		await openAndCheck();
		expect(writes).toEqual([
			{
				path: "dry-run",
				body: {
					sourceOrgId: "org-secret-source",
					targetOrgId: "org-secret-target",
					studentPairs: [],
				},
			},
		]);
		const plan = cardOf("merge-plan");
		// Tên cột của báo cáo kỹ thuật không giúp gì cho người phải xử lý.
		expect(plan.textContent).not.toMatch(/intoCenter|fromCenter/);
		for (const heading of Object.values(ORG_MERGE_REFERENCE_HEADINGS)) {
			expect(plan.querySelector("thead")?.textContent).toContain(heading);
		}
		expect(plan.textContent).toContain("Chưa gộp được, còn 2 việc");
		expect(plan.textContent).toContain(
			ORG_MERGE_BLOCKER_MESSAGES.TARGET_BANK_NOT_LINKED,
		);
		expect(plan.textContent).toContain(
			BLOCKER_SOLUTIONS.TARGET_BANK_NOT_LINKED,
		);
		expect(plan.textContent).toContain("class.syllabus_id");
		expect(() => button("Gộp vào trung tâm…")).toThrow();
	});

	it("says how far a merge is over the limit and does not add library sets twice", async () => {
		writeReplies = [
			blocked(
				dryRun({
					ready: false,
					blockers: [{ code: "TOO_MANY_ROWS", count: 1_234 }],
					notices: {
						...noNotices,
						privateTests: 5,
						libraryTestsWithOwnPrompts: 2,
					},
				}),
			),
		];
		await openAndCheck();
		expect(cardOf("merge-blockers").textContent).toContain(
			`${ORG_MERGE_BLOCKER_MESSAGES.TOO_MANY_ROWS} (vượt khoảng 1.234 dòng)`,
		);
		const items = [...cardOf("merge-summary").querySelectorAll("li")].map(
			(item) => item.textContent,
		);
		expect(items).toEqual([
			"5 bộ đề giữ riêng cho giáo viên.",
			expect.stringMatching(/^Trong số bộ đề đó, 2 bộ .* bản sạch/),
		]);
	});

	it("makes the required pairs approved in a new check before merging", async () => {
		const optional = pair({
			sourceStudentId: "student-secret-c",
			sourceName: "Học viên C",
			sourceEmail: "",
			required: false,
		});
		writeReplies = [
			blocked(
				dryRun({
					ready: false,
					blockers: [{ code: "STUDENT_DUPLICATES_UNRESOLVED", count: 1 }],
				}),
				[pair(), optional],
			),
			planned([pair(), optional]),
		];
		await openAndCheck();
		await seen("Học viên trùng");
		const boxes = container.querySelectorAll<HTMLInputElement>(
			'[data-testid="merge-pairs"] input',
		);
		// Hai cặp cùng trỏ vào một hồ sơ ở trung tâm: chọn cặp sau thì bỏ cặp trước.
		await act(async () => boxes[1]?.click());
		await act(async () => boxes[0]?.click());
		expect([...boxes].map((box) => box.checked)).toEqual([true, false]);
		await seen("Danh sách cặp đã duyệt vừa đổi");
		await click("Xem trước lại", cardOf("merge-plan"));
		await seen("Gộp được");
		expect(writes[1]?.body).toMatchObject({
			studentPairs: [
				{
					sourceStudentId: "student-secret-a",
					targetStudentId: "student-secret-b",
				},
			],
		});
		expect(button("Gộp vào trung tâm…").disabled).toBe(false);

		await act(async () =>
			container
				.querySelector<HTMLInputElement>('[data-testid="merge-pairs"] input')
				?.click(),
		);
		await seen("Còn 1 cặp trùng email chưa duyệt");
		expect(() => button("Gộp vào trung tâm…")).toThrow();
	});

	it("says how much is still owed next to the number of invoices", async () => {
		const report = dryRun({
			tables: [{ table: "invoice", moves: 12, stays: 0 }],
		});
		Object.assign(report.notices, {
			openInvoices: 4,
			openInvoiceAmount: 3_600_000,
		});
		writeReplies = [planned([], report)];
		await openAndCheck();
		expect(cardOf("merge-summary").textContent).toMatch(
			/Hóa đơn4 chưa thu đủ, còn nợ 3\.600\.000 đ/,
		);
	});

	it("says what moves and what changes for the teacher, then merges once", async () => {
		writeReplies = [planned(), ok(settling())];
		await openAndCheck();
		const plan = cardOf("merge-plan");
		// Hai giáo viên có thể trùng tên: email phân biệt được họ.
		expect(cardOf("merge-parties").textContent).toMatch(
			/Cô Một.*one@test\.local.*Trung tâm Mới/,
		);
		expect(plan.textContent).toMatch(/3Lớp học|Lớp học3/);
		expect(plan.textContent).toContain("2 hồ sơ cũ ở lại");
		expect(plan.textContent).toContain("1.200 dòng dữ liệu đi kèm");
		expect(plan.textContent).toContain("7 đề bài giữ riêng cho giáo viên.");
		expect(plan.textContent).toMatch(/Kết quả này dùng được tới \d{2}:\d{2}/);

		await click("Gộp vào trung tâm…");
		const text = dialog()?.textContent ?? "";
		expect(text).toContain("Gộp Cô Một vào Trung tâm Mới?");
		expect(text).toContain("one@test.local");
		expect(text).toMatch(/không lưu được.*ít nhất khoảng 6 phút/);
		expect(text).toContain("giáo viên đứng lớp");
		expect(text).toContain("tài khoản của trung tâm");
		expect(text).toContain("MCP) bị tắt hẳn");
		expect(text).toContain("Hoàn tác cũng không bật lại");
		expect(text).toMatch(CENTER_WAITS);
		await act(async () => {
			const confirm = button("Gộp vào trung tâm", dialog());
			confirm.click();
			confirm.click();
		});
		await seen("Cô Một đang chỉ xem được");
		expect(dialog()).toBeNull();
		expect(writes.slice(1)).toEqual([
			{ path: "apply", body: { batchId: "batch-secret-1" } },
		]);
		expect(document.activeElement?.tagName).toBe("LI");
		expect(document.activeElement?.textContent).toContain("Cô Một");
	});

	it("reads the state again after a lost answer instead of repeating the merge", async () => {
		writeReplies = [planned(), lost(settling())];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen("Trạng thái đang hiện vừa được đọc lại từ máy chủ");
		await seen("Cô Một đang chỉ xem được");
		expect(writes.map((w) => w.path)).toEqual(["dry-run", "apply"]);
	});

	it("shuts every step until the state could be read again", async () => {
		merges = [toVerify()];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		writeReplies = [
			() => {
				readsFail = true;
				merges = [merged()];
				throw new TypeError("offline");
			},
		];
		await click("Hoàn tất");
		await seen("cũng chưa đọc lại được trạng thái");
		expect(button("Hoàn tất").disabled).toBe(true);
		expect(button("Hoàn tác").disabled).toBe(true);
		readsFail = false;
		await click("Tải lại trạng thái");
		await seen("Đã đối chiếu xong");
		expect(button("Hoàn tác").disabled).toBe(false);
		expect(writes).toHaveLength(1);
	});

	it.each(["DATA_CHANGED", "CHECK_EXPIRED"] as const)(
		"stays on the plan and asks for a new check after %s",
		async (code) => {
			writeReplies = [
				planned(),
				refuse(code, mergeState({ phase: "check-expired", actions: [] })),
				planned(),
			];
			await openAndCheck();
			await click("Gộp vào trung tâm…");
			await click("Gộp vào trung tâm", dialog());
			await seen(ORG_MERGE_STEP_MESSAGES[code]);
			expect(() => button("Gộp vào trung tâm…")).toThrow();
			await click("Xem trước lại", cardOf("merge-plan"));
			await vi.waitFor(() =>
				expect(button("Gộp vào trung tâm…").disabled).toBe(false),
			);
			expect(container.textContent).not.toContain(
				ORG_MERGE_STEP_MESSAGES[code],
			);
		},
	);

	it("shows the new blockers when the data stopped being ready", async () => {
		writeReplies = [
			planned(),
			refuse("BLOCKED", mergeState(), {
				mergeReport: dryRun({
					ready: false,
					blockers: [{ code: "ATTEMPTS_ACTIVE", count: 2 }],
				}),
			}),
		];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen(BLOCKER_SOLUTIONS.ATTEMPTS_ACTIVE);
		expect(
			container.querySelectorAll('[data-testid="merge-blockers"]'),
		).toHaveLength(1);
		expect(() => button("Gộp vào trung tâm…")).toThrow();
	});

	it("leads to the unfinished merge when another run holds the lock", async () => {
		const other = settling({ batchId: "batch-other", teacherName: "Cô Hai" });
		writeReplies = [
			planned(),
			() => {
				merges = [other, mergeState()];
				return refuse("ANOTHER_RUN_ACTIVE", null)();
			},
		];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen(ORG_MERGE_STEP_MESSAGES.ANOTHER_RUN_ACTIVE);
		await seen("Cô Hai đang chỉ xem được");
	});

	it("reopens an earlier check with fresh numbers before asking", async () => {
		merges = [mergeState()];
		writeReplies = [planned()];
		renderPage();
		await seen("Đã xem trước và gộp được");
		await click("Xem trước lại");
		await seen("Kết quả xem trước");
		expect(writes.map((w) => w.path)).toEqual(["dry-run"]);
		expect(button("Gộp vào trung tâm…").disabled).toBe(false);
	});
});

describe("taking a merge back", () => {
	it("lists what must be solved first", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(merged(), {
				report: undoReport({
					state: "manual",
					reasons: [
						{ code: "CLASS_HAS_OTHER_TEACHER", count: 1 },
						{ code: "ATTEMPTS_ACTIVE", count: 1 },
					],
					links: [{ reference: "lesson.class_id", rows: 2 }],
				}),
				details: undoDetails(),
			}),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Chưa hoàn tác được"),
		);
		expect(dialog()?.textContent).toContain(
			UNDO_SOLUTIONS.CLASS_HAS_OTHER_TEACHER,
		);
		expect(dialog()?.textContent).toContain(BLOCKER_SOLUTIONS.ATTEMPTS_ACTIVE);
		expect(dialog()?.textContent).toContain("lesson.class_id");
		expect(() => button("Hoàn tác", dialog())).toThrow();
	});

	it("takes back exactly the check that was read, then waits and finishes", async () => {
		const checked = merged({
			actions: ["undo-check", "undo"],
			check: { checkId: "check-secret-2", expiresAt: at(10 * MINUTE) },
		});
		merges = [merged()];
		writeReplies = [
			undoChecked(checked, {
				report: undoReport({ creditsNotReturned: 5 }),
				details: undoDetails(),
			}),
			ok(settling({ phase: "undo-to-verify", actions: ["finish"] })),
			ok(mergeState({ phase: "undone", actions: [], rolledBackAt: at(0) })),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("5 credit đã tiêu"),
		);
		expect(dialog()?.textContent).toContain("ít nhất khoảng 6 phút");
		await click("Hoàn tác", dialog());
		await seen("Dữ liệu đã trả về nơi cũ, chưa đối chiếu");
		expect(() => button("Hoàn tác")).toThrow();
		await click("Hoàn tất");
		await seen("Đã hủy hoặc đã hoàn tác (1)");
		expect(writes).toEqual([
			{ path: "undo-check", body: { batchId: "batch-secret-1" } },
			{
				path: "undo",
				body: { batchId: "batch-secret-1", checkId: "check-secret-2" },
			},
			{ path: "finish", body: { batchId: "batch-secret-1" } },
		]);
	});

	it("names who studies on both sides and in which classes", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(merged(), {
				report: undoReport({
					state: "manual",
					reasons: [{ code: "STUDENT_IN_BOTH_PLACES", count: 2 }],
				}),
				details: undoDetails({
					studentsInBothPlaces: [
						{
							name: "Học viên Hai Nơi",
							classes: [
								{ name: "Lớp Tối", returns: true },
								{ name: "Lớp Trung tâm", returns: false },
							],
						},
					],
				}),
			}),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Học viên Hai Nơi"),
		);
		expect(dialog()?.textContent).toContain("Lớp Tối: về cùng giáo viên");
		expect(dialog()?.textContent).toContain("Lớp Trung tâm: ở lại trung tâm");
		expect(dialog()?.textContent).toContain(
			UNDO_SOLUTIONS.STUDENT_IN_BOTH_PLACES,
		);
	});

	it("says before taking back who leaves, what is owed and what does not return", async () => {
		const checked = merged({
			actions: ["undo-check", "undo"],
			check: { checkId: "check-secret-2", expiresAt: at(10 * MINUTE) },
		});
		merges = [merged()];
		writeReplies = [
			undoChecked(checked, {
				report: undoReport({
					tokensNotReturned: 2,
					historyProfiles: 3,
					studentsStaying: 4,
					leavingStudents: 201,
					openInvoices: 1,
					staysInCenter: [
						{ table: "comment_bank", rows: 5 },
						{ table: "class", rows: 1 },
					],
				}),
				details: undoDetails({
					leavingStudents: Array.from({ length: 200 }, (_, index) => ({
						name: `Học viên Mới ${index + 1}`,
						classes: [{ name: "Lớp Tối", returns: true }],
					})),
					openInvoices: [{ studentName: "Học viên Nợ", amountDue: 900_000 }],
				}),
			}),
			ok(settling({ phase: "undo-to-verify", actions: ["finish"] })),
			ok(mergeState({ phase: "undone", actions: [], rolledBackAt: at(0) })),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() => expect(dialog()).toBeTruthy());
		const text = dialog()?.textContent ?? "";
		expect(text).toMatch(/2 kết nối ứng dụng AI .* phải tạo kết nối mới/);
		expect(text).toContain("4 học viên cũ của giáo viên nay chỉ còn học");
		expect(text).toContain("3 hồ sơ chỉ còn tên");
		expect(text).toContain("Nhận xét mẫu (5), Lớp học (1)");
		expect(text).toContain("Học viên mới rời trung tâm (201)");
		expect(text).toContain("Còn 1 học viên nữa chưa hiện");
		expect(text).toContain("Học viên Nợcòn 900.000 đ");
		expect(text).not.toContain("hóa đơn nữa");

		await click("Hoàn tác", dialog());
		await seen("Dữ liệu đã trả về nơi cũ, chưa đối chiếu");
		expect(cardOf("undone-limits").textContent).toContain("(MCP)");
		await click("Hoàn tất");
		await seen("Đã hủy hoặc đã hoàn tác (1)");
		expect(cardOf("undone-limits").textContent).toContain(
			"phải tạo kết nối mới",
		);
	});

	it.each([
		[101, true],
		[100, false],
	])(
		"warns about a take-back of size %i without stopping it",
		async (takeBackLoad, warns) => {
			const checked = merged({
				actions: ["undo-check", "undo"],
				check: { checkId: "undo-secret-1", expiresAt: at(14 * MINUTE) },
			});
			merges = [merged()];
			writeReplies = [
				undoChecked(checked, {
					report: undoReport({ takeBackLoad }),
					details: undoDetails(),
				}),
			];
			renderPage();
			await seen("Đã đối chiếu xong");
			await click("Hoàn tác");
			await vi.waitFor(() => expect(dialog()).toBeTruthy());
			expect(dialog()?.textContent?.includes(ORG_MERGE_LOAD_WARNING)).toBe(
				warns,
			);
			expect(button("Hoàn tác", dialog()).disabled).toBe(false);
		},
	);

	it("asks for a new check instead of taking back with an old one", async () => {
		merges = [merged()];
		const old = merged({
			actions: ["undo-check"],
			check: { checkId: "old", expiresAt: at(-1_000) },
		});
		writeReplies = [
			undoChecked(old, { report: undoReport(), details: undoDetails() }),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Kết quả kiểm tra này đã cũ"),
		);
		expect(() => button("Hoàn tác", dialog())).toThrow();
	});
});

/** Đánh dấu đã đọc từng chỗ lệch. */
const tickAll = async () => {
	for (const box of cardOf("merge-changed").querySelectorAll("input")) {
		await act(async () => box.click());
	}
};
const reread = () => act(async () => void (await client.refetchQueries()));

describe("two people on the same merge", () => {
	const checkedAs = (checkId: string) =>
		merged({
			actions: ["undo-check", "undo"],
			check: { checkId, expiresAt: at(10 * MINUTE) },
		});

	it("never takes back under a check that somebody else made later", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(checkedAs("check-read"), {
				report: undoReport(),
				details: undoDetails(),
			}),
			undoChecked(checkedAs("check-again"), {
				report: undoReport({ leavingStudents: 1 }),
				details: undoDetails({
					leavingStudents: [
						{
							name: "Học viên Mới",
							classes: [{ name: "Lớp Tối", returns: true }],
						},
					],
				}),
			}),
			ok(settling({ phase: "undo-settling", actions: [] })),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(button("Hoàn tác", dialog()).disabled).toBe(false),
		);

		merges = [checkedAs("check-other-tab")];
		await reread();
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("vừa kiểm tra lại ở nơi khác"),
		);
		expect(() => button("Hoàn tác", dialog())).toThrow();
		await click("Kiểm tra lại", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Học viên Mới"),
		);
		await click("Hoàn tác", dialog());
		await seen("Dữ liệu đã trả về nơi cũ");
		expect(writes.at(-1)?.body).toEqual({
			batchId: "batch-secret-1",
			checkId: "check-again",
		});
	});

	it("never uses the check in the state when it came with another report", async () => {
		// Người khác kiểm tra xen giữa: báo cáo là của lần này, `state` là của họ.
		merges = [merged()];
		writeReplies = [
			undoChecked(checkedAs("check-of-somebody-else"), {
				check: { checkId: "check-read", expiresAt: at(9 * MINUTE) },
			}),
			undoChecked(checkedAs("check-again")),
			ok(settling({ phase: "undo-settling", actions: [] })),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("vừa kiểm tra lại ở nơi khác"),
		);
		expect(() => button("Hoàn tác", dialog())).toThrow();
		await click("Kiểm tra lại", dialog());
		await vi.waitFor(() =>
			expect(button("Hoàn tác", dialog()).disabled).toBe(false),
		);
		await click("Hoàn tác", dialog());
		await seen("Dữ liệu đã trả về nơi cũ");
		expect(writes.map(({ path }) => path)).toEqual([
			"undo-check",
			"undo-check",
			"undo",
		]);
		expect(writes.at(-1)?.body).toMatchObject({ checkId: "check-again" });
	});

	it("asks for a new check when its own is no longer the stored one", async () => {
		const stale = merged({ actions: ["undo-check", "undo"] });
		merges = [merged()];
		writeReplies = [
			undoChecked(stale, {
				check: { checkId: "check-read", expiresAt: at(9 * MINUTE) },
			}),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Trả dữ liệu về"),
		);
		// Trạng thái không có lần kiểm tra nào: của mình đã bị bỏ, phải kiểm lại.
		expect(() => button("Hoàn tác", dialog())).toThrow();
		expect(button("Kiểm tra lại", dialog()).disabled).toBe(false);
	});

	it("merges the batch of the preview on screen and trusts its expiry", async () => {
		const own = { batchId: "batch-own", expiresAt: at(9 * MINUTE) };
		writeReplies = [
			preview(
				mergeState({
					batchId: "batch-own",
					check: { checkId: "x", expiresAt: at(-1) },
				}),
				dryRun(),
				[],
				own,
			),
			ok(settling({ batchId: "batch-own" })),
		];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen("Cô Một đang chỉ xem được");
		expect(writes.at(-1)).toEqual({
			path: "apply",
			body: { batchId: "batch-own" },
		});
	});

	it("offers nothing in the open dialog once somebody else has taken it back", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(checkedAs("check-read"), {
				report: undoReport(),
				details: undoDetails(),
			}),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() => expect(dialog()).toBeTruthy());
		merges = [settling({ phase: "undo-settling", actions: [] })];
		await reread();
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("vừa đổi ở nơi khác"),
		);
		expect(
			buttons(dialog() as HTMLElement)
				.map((el) => el.textContent)
				.filter(Boolean),
		).toEqual(["Đóng"]);
	});

	it("does not release a merge that turned into a take-back meanwhile", async () => {
		merges = [settling({ phase: "to-verify", actions: ["finish", "release"] })];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Mở khóa khi chưa đối chiếu…");
		const text = "không hoàn tác lần gộp";
		expect(dialog()?.textContent).toContain(text);
		merges = [
			settling({ phase: "undo-to-verify", actions: ["finish", "release"] }),
		];
		await reread();
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("vừa đổi ở nơi khác"),
		);
		expect(dialog()?.textContent).toContain(text);
		expect(() => button("Mở khóa, chưa đối chiếu", dialog())).toThrow();
		await click("Đóng", dialog());
		expect(dialog()).toBeNull();
	});

	it("drops an error once the phase it belongs to is gone", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [mayAccept("rows:lesson", 1)],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		await reread();
		expect(cardOf("merge-problem")).toBeTruthy();
		merges = [released()];
		await reread();
		await seen("chưa ai đối chiếu");
		expect(cardOf("merge-problem")).toBeNull();
		// Khóa lại rồi về đúng bước cũ thì danh sách lệch cũ cũng không sống lại.
		merges = [toVerify()];
		await reread();
		await seen("Bấm Hoàn tất ngay");
		expect(cardOf("merge-problem")).toBeNull();
	});

	it("says that a newer preview replaced the one being confirmed", async () => {
		writeReplies = [
			planned(),
			refuse("WRONG_PHASE", mergeState({ phase: "cancelled", actions: [] })),
			planned(),
		];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen("đã bị hủy hoặc đã có lần xem trước mới hơn");
		expect(container.textContent).toContain("Chưa có dữ liệu nào thay đổi");
		expect(container.textContent).not.toContain(
			ORG_MERGE_STEP_MESSAGES.WRONG_PHASE,
		);
		expect(() => button("Gộp vào trung tâm…")).toThrow();
		await click("Xem trước lại", cardOf("merge-plan"));
		await vi.waitFor(() =>
			expect(button("Gộp vào trung tâm…").disabled).toBe(false),
		);
	});

	it("says the same when the server names the reason", async () => {
		writeReplies = [planned(), refuse("CHECK_REPLACED", mergeState())];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await click("Gộp vào trung tâm", dialog());
		await seen("đã bị hủy hoặc đã có lần xem trước mới hơn");
		expect(cardOf("merge-plan")).toBeTruthy();
		expect(() => button("Gộp vào trung tâm…")).toThrow();
	});

	it("says that a take-back was refused because of a newer check", async () => {
		const checked = merged({
			actions: ["undo-check", "undo"],
			check: { checkId: "check-secret-u", expiresAt: at(9 * MINUTE) },
		});
		merges = [merged()];
		writeReplies = [
			undoChecked(checked, { report: undoReport(), details: undoDetails() }),
			refuse("CHECK_REPLACED", checked),
		];
		renderPage();
		await seen("Đã gộp");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(button("Hoàn tác", dialog()).disabled).toBe(false),
		);
		await click("Hoàn tác", dialog());
		await seen("vừa kiểm tra lại ở nơi khác");
		expect(dialog()).toBeNull();
		expect(document.activeElement).toBe(cardOf("merge-problem"));
	});

	it("takes the button away when the preview runs out or is replaced while being confirmed", async () => {
		const short = mergeState({
			check: { checkId: "check-secret-1", expiresAt: at(1_500) },
		});
		writeReplies = [preview(short), planned()];
		await openAndCheck();
		await click("Gộp vào trung tâm…");
		await vi.waitFor(
			() => expect(dialog()?.textContent).toContain("đã quá hạn"),
			{ timeout: 4_000 },
		);
		expect(() => button("Gộp vào trung tâm", dialog())).toThrow();
		await act(async () =>
			buttons(dialog() as HTMLElement)
				.find((el) => el.textContent === "Đóng")
				?.click(),
		);
		await click("Xem trước lại", cardOf("merge-plan"));
		await click("Gộp vào trung tâm…");
		merges = [mergeState({ phase: "cancelled", actions: [] })];
		await reread();
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("đã có lần xem trước mới hơn"),
		);
		expect(() => button("Gộp vào trung tâm", dialog())).toThrow();
		expect(writes.map((w) => w.path)).toEqual(["dry-run", "dry-run"]);
	});
});

describe("students with a profile on both sides", () => {
	const siblings = pair({
		sourceName: "Trần Gia Bảo",
		targetName: "Trần Ngọc Nhi",
	});
	const same = pair({
		sourceStudentId: "student-secret-s",
		sourceName: "Lê  minh",
		targetStudentId: "student-secret-t",
		targetName: "Lê Minh",
	});
	const loose = pair({
		sourceStudentId: "student-secret-c",
		sourceName: "Phạm Lan",
		sourceEmail: "",
		targetStudentId: "student-secret-d",
		targetName: "Phạm Lan",
		required: false,
	});
	const boxes = () => [
		...container.querySelectorAll<HTMLInputElement>(
			'[data-testid="merge-pairs"] input',
		),
	];

	it("warns about two names behind one address and says how to keep them apart", async () => {
		writeReplies = [
			blocked(
				dryRun({
					ready: false,
					blockers: [{ code: "STUDENT_DUPLICATES_UNRESOLVED", count: 2 }],
				}),
				[siblings, same],
			),
		];
		await openAndCheck();
		const pairs = cardOf("merge-pairs");
		expect(pairs.textContent).not.toMatch(/có vẻ là cùng một người|Bắt buộc/);
		const [first, second] = pairs.querySelectorAll("li");
		expect(first?.textContent).toContain("Khác tên");
		expect(first?.textContent).toMatch(
			/hai người khác nhau.*sửa email của một hồ sơ rồi xem trước lại/,
		);
		expect(second?.textContent).not.toContain("Khác tên");
		const note = boxes()[0]?.getAttribute("aria-describedby") ?? "";
		expect(document.getElementById(note)?.textContent).toContain(
			"hai người khác nhau",
		);
		expect(cardOf("merge-blockers").textContent).toContain("sửa email");
	});

	it("names every approved pair before merging, and who stays double", async () => {
		const all = [siblings, same, loose];
		writeReplies = [planned(all), planned(all)];
		await openAndCheck();
		await act(async () => boxes()[0]?.click());
		await act(async () => boxes()[1]?.click());
		await click("Xem trước lại", cardOf("merge-plan"));
		await seen("Gộp được");
		await click("Gộp vào trung tâm…");
		const text = dialog()?.textContent ?? "";
		expect(text).toContain("Ghép 2 học viên");
		expect(text).toMatch(/Trần Gia Bảo.*Trần Ngọc Nhi.*Khác tên/);
		expect(text).toContain("Lê Minh");
		expect(text).toMatch(/1 cặp.*không ghép/);
	});

	it("puts the pairs with two names first and counts them", async () => {
		const many = Array.from({ length: 3 }, (_, index) =>
			pair({
				sourceStudentId: `student-secret-s${index}`,
				sourceName: `Bạn ${index}`,
				targetStudentId: `student-secret-t${index}`,
				targetName: `Bạn ${index}`,
			}),
		);
		const all = [...many, siblings];
		writeReplies = [planned(all), planned(all)];
		await openAndCheck();
		for (const index of all.keys()) {
			await act(async () => boxes()[index]?.click());
		}
		await click("Xem trước lại", cardOf("merge-plan"));
		await seen("Gộp được");
		await click("Gộp vào trung tâm…");
		expect(dialog()?.textContent).toContain(
			"Ghép 4 học viên, trong đó 1 cặp khác tên",
		);
		const names = [
			...(dialog()?.querySelectorAll('[tabindex="0"] li') ?? []),
		].map((el) => el.textContent);
		expect(names).toHaveLength(4);
		expect(names[0]).toContain("Trần Gia Bảo");
		expect(names[1]).toContain("Bạn 0");
	});

	it("sends the approved pairs again when the preview is reopened", async () => {
		writeReplies = [planned([loose]), planned([loose]), planned([loose])];
		await openAndCheck();
		await act(async () => boxes()[0]?.click());
		await click("Xem trước lại", cardOf("merge-plan"));
		await seen("Gộp được");
		await click("Đóng", cardOf("merge-plan"));
		await click("Xem trước lại");
		await seen("Kết quả xem trước");
		expect(writes.at(-1)?.body).toMatchObject({
			studentPairs: [
				{
					sourceStudentId: "student-secret-c",
					targetStudentId: "student-secret-d",
				},
			],
		});
		expect(boxes()[0]?.checked).toBe(true);
		expect(container.textContent).not.toContain("duyệt lại");
	});

	it("says that approvals made elsewhere are not known here", async () => {
		merges = [mergeState()];
		writeReplies = [planned([loose])];
		renderPage();
		await seen("Đã xem trước và gộp được");
		await click("Xem trước lại");
		await seen("Kết quả xem trước");
		expect(cardOf("merge-pairs").textContent).toMatch(
			/lần xem trước cũ.*duyệt lại/i,
		);
	});
});

describe("finding the teacher", () => {
	const type = (text: string) =>
		act(async () => {
			const input = container.querySelector(
				'input[type="search"]',
			) as HTMLInputElement;
			Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set?.call(input, text);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
	const open = async () => {
		renderPage();
		await vi.waitFor(() =>
			expect(button("Gộp một giáo viên").disabled).toBe(false),
		);
		await click("Gộp một giáo viên");
		await seen("one@test.local");
	};

	it("says that the list is cut and finds the others on the server", async () => {
		const late = source({
			orgId: "org-secret-late",
			teacherName: "Thu Hà",
			teacherEmail: "late@test.local",
		});
		const asked: string[] = [];
		findSources = (search) => {
			asked.push(search);
			if (search === "") return { sources: [source()], truncated: true };
			return {
				sources: search === "thu ha" ? [late] : [],
				truncated: false,
			};
		};
		await open();
		await seen(/Chỉ hiện 1 giáo viên đầu.*tên hoặc email/);
		await act(async () =>
			container.querySelector<HTMLInputElement>('input[type="radio"]')?.click(),
		);
		await type("thu");
		await type("thu ha");
		await seen("late@test.local");
		expect(asked).toEqual(["", "thu ha"]);
		// Tên người được tìm không nằm trong địa chỉ, vì địa chỉ vào log.
		expect(urls.join()).not.toContain("thu");
		// Người đã chọn vẫn còn đó và vẫn đang được chọn.
		expect(
			[...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
				.filter((el) => el.checked)
				.map((el) => el.closest("label")?.textContent),
		).toEqual([expect.stringContaining("one@test.local")]);
		expect(container.textContent).not.toContain("Chỉ hiện");
		await type("không có");
		await seen("Không có giáo viên nào khớp");
	});

	it("shows no search for a short complete list", async () => {
		await open();
		expect(container.querySelector('input[type="search"]')).toBeNull();
		expect(container.textContent).not.toContain("Chỉ hiện");
	});
});

describe("two teachers of the same name", () => {
	it.each([
		["cancel", "Hủy lần gộp", mergeState({ phase: "check-expired" })],
		["release", "Mở khóa khi chưa đối chiếu…", undefined],
		["resume", "Khóa lại để đối chiếu…", released()],
	])("names the address on the card and before %s", async (_, name, state) => {
		merges = [
			state ?? settling({ phase: "to-verify", actions: ["finish", "release"] }),
		];
		renderPage();
		await seen("one@test.local");
		await click(name);
		expect(dialog()?.textContent).toContain("Cô Một (one@test.local)");
	});

	it("names the address before taking back", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(
				merged({
					actions: ["undo-check", "undo"],
					check: { checkId: "check-secret-u", expiresAt: at(9 * MINUTE) },
				}),
				{ report: undoReport(), details: undoDetails() },
			),
		];
		renderPage();
		await seen("one@test.local");
		await click("Hoàn tác");
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("Cô Một (one@test.local)"),
		);
	});
});

describe("what was wrong before a release", () => {
	const failed = (
		differences: { check: string; rows: number }[] | null,
	): Partial<OrgMergeRelease> => ({
		lastFailure: {
			step: "finish",
			code: "VERIFICATION_FAILED",
			at: at(-40 * MINUTE),
			differences,
		},
	});

	it("lists it as damage that nobody can confirm", async () => {
		merges = [
			released(
				failed([
					{ check: "money:paid-without-payment", rows: 2 },
					{ check: "rows:invoice", rows: 1 },
				]),
			),
		];
		renderPage();
		await seen("Đã lệch từ trước khi mở khóa");
		expect(cardOf("merge-release").textContent).toContain(
			"không còn dòng nào nằm sai nơi",
		);
		expect(cardOf("merge-release").textContent).not.toContain("chưa chạy");
		const card = cardOf("merge-earlier-damage");
		expect(card.textContent).toContain("2 hóa đơn");
		expect(card.textContent).toContain("mục Giao dịch chưa khớp");
		expect(card.textContent).toContain("lệch 1 dòng");
		expect(card.textContent).toContain("không xác nhận được");
		expect(card.querySelector("input")).toBeNull();
	});

	it("tells nothing compared from nothing wrong", async () => {
		merges = [released(failed(null))];
		renderPage();
		await seen("Không rõ có chỗ lệch nào");
		expect(cardOf("merge-release").textContent).toContain(
			"Các phép kiểm khác vẫn chưa chạy",
		);
		merges = [released(failed([]))];
		await reread();
		await vi.waitFor(() =>
			expect(container.textContent).not.toContain("Không rõ có chỗ lệch nào"),
		);
		expect(cardOf("merge-earlier-damage")).toBeNull();
	});

	it("says that unreadable details are not known, and still locks again", async () => {
		merges = [released({ reason: null, lastFailure: null, rowsLeft: null })];
		renderPage();
		await seen("không đọc lại được chi tiết đã lưu");
		expect(cardOf("merge-release").textContent).toMatch(
			/Lần chạy hỏng gần nhấtKhông rõ/,
		);
		expect(container.textContent).not.toContain("Chưa có lần nào chạy hỏng");
		expect(button("Khóa lại để đối chiếu…").disabled).toBe(false);
	});
});

describe("confirming differences", () => {
	it("explains a changed package, and leaves a lost one to support", async () => {
		const packages = {
			...mayAccept("packages:changed", 1),
			direction: "changed" as const,
			examples: ["Lan (Lớp Sáng)"],
		};
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), { differences: [packages] }),
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					{ check: "packages:changed", rows: 1, direction: "changed" },
					{ check: "rows:session_package", rows: 1, direction: "fewer" },
					{ check: "bank:sourceLink", rows: 1, direction: "changed" },
				],
			}),
		];
		renderPage();
		await seen("Cần hoàn tất");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-changed")).toBeTruthy());
		const changed = cardOf("merge-changed").textContent;
		expect(changed).toContain("Số buổi trong gói học khác");
		expect(changed).not.toMatch(/giá hoặc|về giá/i);
		expect(changed).toMatch(/tự chỉnh số buổi khi thêm hoặc xóa buổi học/);
		expect(changed).toContain("Gồm: Lan (Lớp Sáng).");
		await tickAll();
		await click("Xác nhận và hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-damaged")).toBeTruthy());
		expect(cardOf("merge-changed")).toBeNull();
		const damaged = cardOf("merge-damaged").textContent;
		expect(damaged).toContain("Gói học của học viên đang ghi danh");
		expect(damaged).toContain("bộ phận kỹ thuật");
		expect(damaged).not.toContain("Chỗ lệch khác");
	});

	it("shows which part was wrong before the release and offers no confirmation", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					{
						check: "rows:lesson",
						rows: 3,
						direction: "fewer",
						refusedBefore: 1,
					},
				],
			}),
		];
		renderPage();
		await seen("Cần hoàn tất");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-damaged")).toBeTruthy());
		const { textContent } = cardOf("merge-damaged");
		expect(textContent).toContain("mất 3 dòng");
		expect(textContent).toMatch(
			/Trước khi mở khóa đã thiếu 1 dòng; phải sửa phần đó trước\. Phần lệch thêm có từ sau/,
		);
		expect(textContent).toContain("bộ phận kỹ thuật");
		expect(cardOf("merge-changed")).toBeNull();
	});

	it("says that nobody can have changed the price of a package", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					{ check: "packages:price", rows: 2, direction: "changed" },
				],
			}),
		];
		renderPage();
		await seen("Cần hoàn tất");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-damaged")).toBeTruthy());
		const { textContent } = cardOf("merge-damaged");
		expect(textContent).toContain("2 lượt học");
		expect(textContent).toMatch(
			/không có chức năng nào đổi giá.*bộ phận kỹ thuật.*sửa/,
		);
		expect(textContent).not.toContain("Chỗ lệch khác");
	});

	it.each(
		Object.keys(TABLE_LABELS)
			.map((table) => mayAccept(`rows:${table}`, 2))
			.filter(canConfirm),
	)("asks a question about the lost rows of $check", (difference) => {
		const text = differenceExamples(difference, "chủ trung tâm");
		expect(text).toMatch(
			/ Hỏi chủ trung tâm: từ lúc chuyển đã (xóa|gỡ|bỏ|đưa) .*nào.*, và có chủ ý không\.$/,
		);
	});

	it.each([
		["lesson", "đã xóa buổi học nào, của học viên nào,"],
		["class_session_meeting", "đã xóa phòng Zoom hoặc video của buổi học nào,"],
		["enrollment", "đã gỡ học viên nào khỏi lớp,"],
	])("asks about the lost rows of %s in plain words", (table, question) => {
		expect(differenceExamples(mayAccept(`rows:${table}`, 1), "ai")).toContain(
			question,
		);
	});

	it("tells what was wrong before the release from what came after", () => {
		expect(refusedBeforeNote({ check: "rows:lesson", rows: 5 }, 3)).toMatch(
			/^Trước khi mở khóa đã thiếu 3 dòng; phải sửa phần đó trước\. Phần lệch thêm có từ sau/,
		);
		expect(refusedBeforeNote({ check: "students:active", rows: 2 }, 2)).toBe(
			"Trước khi mở khóa đã lệch 2 lượt học; phải sửa phần đó trước.",
		);
	});

	it("names rows to ask about, and what to ask when they are gone", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					{
						...mayAccept("students:active", 7),
						examples: ["Lan, lớp Sáng", "Minh, lớp Tối"],
					},
					{
						...mayAccept("bank:sourceLink", 1),
						examples: ["số tài khoản"],
					},
					mayAccept("rows:org_event", 2),
				],
			}),
		];
		renderPage();
		await seen("Cần hoàn tất");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-changed")).toBeTruthy());
		const [students, bank, events] =
			cardOf("merge-changed").querySelectorAll("li");
		expect(students?.textContent).toContain(
			"Ví dụ: Lan, lớp Sáng; Minh, lớp Tối; và những dòng khác.",
		);
		expect(bank?.textContent).toContain("Phần đã đổi: số tài khoản.");
		expect(events?.textContent).toMatch(
			/không còn đọc được tên\. Hỏi chủ trung tâm: từ lúc chuyển đã xóa sự kiện.* nào/,
		);
	});

	it("asks about each difference on its own", async () => {
		merges = [toVerify()];
		writeReplies = [
			refuse("VERIFICATION_FAILED", toVerify(), {
				differences: [
					mayAccept("rows:lesson", 1),
					mayAccept("students:active", 2),
				],
			}),
		];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await seen("Xác nhận và hoàn tất");
		const boxes = [...cardOf("merge-changed").querySelectorAll("input")];
		expect(boxes).toHaveLength(2);
		expect(boxes[0]?.closest("label")?.textContent).toContain(
			"Buổi học của từng học viên",
		);
		await act(async () => boxes[0]?.click());
		expect(button("Xác nhận và hoàn tất").disabled).toBe(true);
		await act(async () => boxes[1]?.click());
		expect(button("Xác nhận và hoàn tất").disabled).toBe(false);
	});

	it.each([
		["brand:new-check", "Chỗ lệch khác"],
		["rows:brand_new_table", "Số dòng khác lúc vừa chuyển"],
		["rows:invoice", "Hóa đơn"],
		["money:invoice-amount", "Hóa đơn có số tiền khác"],
		["total:invoiceAmount", "Tổng tiền hóa đơn"],
		["packages:price", "có giá khác lúc vừa chuyển"],
	])(
		"never lets %s be confirmed, whatever the server says",
		async (check, text) => {
			merges = [toVerify()];
			writeReplies = [
				refuse("VERIFICATION_FAILED", toVerify(), {
					differences: [mayAccept(check, 4), mayAccept("rows:lesson", 1)],
				}),
			];
			renderPage();
			await seen("Bấm Hoàn tất ngay");
			await click("Hoàn tất");
			await vi.waitFor(() => expect(cardOf("merge-damaged")).toBeTruthy());
			expect(cardOf("merge-damaged").textContent).toContain(text);
			expect(cardOf("merge-damaged").textContent).toContain("bộ phận kỹ thuật");
			expect(cardOf("merge-problem").querySelector("input")).toBeNull();
			expect(() => button("Xác nhận và hoàn tất")).toThrow();
		},
	);
});

describe("where the keyboard goes", () => {
	const inCard = () =>
		document.activeElement?.tagName === "LI"
			? document.activeElement.textContent
			: null;

	it("goes to the card after finishing", async () => {
		merges = [toVerify()];
		writeReplies = [ok(merged())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		button("Hoàn tất").focus();
		await click("Hoàn tất");
		await seen("Đã đối chiếu xong");
		expect(inCard()).toContain("Cô Một");
	});

	it("goes to the reason when a step is refused", async () => {
		merges = [
			merged({
				actions: ["undo-check", "undo"],
				check: { checkId: "check-secret-2", expiresAt: at(10 * MINUTE) },
			}),
		];
		writeReplies = [
			undoChecked(merges[0] as OrgMergeState, {
				report: undoReport(),
				details: undoDetails(),
			}),
			refuse("DATA_CHANGED", merges[0] as OrgMergeState),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() => expect(dialog()).toBeTruthy());
		await click("Hoàn tác", dialog());
		await seen(ORG_MERGE_STEP_MESSAGES.DATA_CHANGED);
		expect(document.activeElement).toBe(cardOf("merge-problem"));
	});

	it("goes back to the card when the take-back dialog is closed", async () => {
		merges = [merged()];
		writeReplies = [
			undoChecked(merged(), {
				report: undoReport({ state: "manual" }),
				details: undoDetails(),
			}),
		];
		renderPage();
		await seen("Đã đối chiếu xong");
		await click("Hoàn tác");
		await vi.waitFor(() => expect(dialog()).toBeTruthy());
		await click("Đóng", dialog());
		expect(inCard()).toContain("Cô Một");
	});

	/** Đưa tiêu điểm vào khung lỗi như sau một bước hỏng, rồi trạng thái đổi. */
	const failThenChange = async (next: OrgMergeState) => {
		merges = [toVerify()];
		writeReplies = [refuse("LATE_ROWS_REFUSED", toVerify())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(cardOf("merge-problem")),
		);
		merges = [next];
		await reread();
		await vi.waitFor(() => expect(cardOf("merge-problem")).toBeNull());
	};

	it("says why an error is gone when somebody else moves the merge on", async () => {
		await failThenChange(merged());
		const notice = cardOf("merge-notice");
		expect(document.activeElement).toBe(notice);
		expect(notice.textContent).toMatch(
			/Cô Một \(one@test\.local\) vào Trung tâm Mới vừa đổi.*Đã đối chiếu xong/,
		);
		expect(notice.closest("li")?.textContent).toContain("Đã gộp");
	});

	it("says so when the merge that was in the way has moved on", async () => {
		const other = settling({
			batchId: "batch-secret-2",
			teacherName: "Cô Hai",
		});
		merges = [released()];
		writeReplies = [refuse("ANOTHER_RUN_ACTIVE", released())];
		renderPage();
		await seen("chưa ai đối chiếu");
		merges = [other, released()];
		await click("Khóa lại để đối chiếu…");
		await click("Khóa lại", dialog());
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(cardOf("merge-problem")),
		);
		expect(
			container.querySelectorAll('[data-testid="merge-problem"]'),
		).toHaveLength(1);
		merges = [
			merged({ batchId: "batch-secret-2", teacherName: "Cô Hai" }),
			released(),
		];
		await reread();
		await vi.waitFor(() => expect(cardOf("merge-problem")).toBeNull());
		expect(document.activeElement).toBe(cardOf("merge-notice"));
		expect(cardOf("merge-notice").textContent).toMatch(
			/^Trạng thái các lần gộp vừa đổi/,
		);
	});

	it("follows a merge without taking the keyboard back twice", async () => {
		await failThenChange(settling({ phase: "undo-to-verify", actions: [] }));
		const other = document.createElement("input");
		document.body.append(other);
		act(() => other.focus());
		merges = [merged({ phase: "undone", actions: [] })];
		await reread();
		await vi.waitFor(() =>
			expect(cardOf("merge-notice").textContent).toContain(
				"Dữ liệu đã trở về không gian riêng",
			),
		);
		expect(document.activeElement).toBe(other);
		other.remove();
	});

	it("takes the notice away with the next step", async () => {
		await failThenChange(released());
		expect(cardOf("merge-notice")).toBeTruthy();
		writeReplies = [ok(settling())];
		await click("Khóa lại để đối chiếu…");
		await click("Khóa lại", dialog());
		await seen("Đang chờ đối chiếu");
		expect(cardOf("merge-notice")).toBeNull();
		expect(inCard()).toContain("Cô Một");
	});

	it("leaves the keyboard alone when it was not in the error", async () => {
		merges = [toVerify()];
		writeReplies = [refuse("LATE_ROWS_REFUSED", toVerify())];
		renderPage();
		await seen("Bấm Hoàn tất ngay");
		await click("Hoàn tất");
		await vi.waitFor(() => expect(cardOf("merge-problem")).toBeTruthy());
		const other = document.createElement("input");
		document.body.append(other);
		act(() => other.focus());
		merges = [merged()];
		await reread();
		await vi.waitFor(() => expect(cardOf("merge-problem")).toBeNull());
		expect(document.activeElement).toBe(other);
		expect(cardOf("merge-notice")).toBeNull();
		other.remove();
	});

	it("says what happened when the merge is cancelled under an open dialog", async () => {
		merges = [
			settling({
				phase: "interrupted",
				actions: ["apply", "cancel"],
				lockedAt: at(-5 * MINUTE),
				continueAt: null,
			}),
		];
		renderPage();
		await seen("Đang gộp hoặc bị dừng");
		button("Gộp tiếp").focus();
		await click("Gộp tiếp");
		await vi.waitFor(() =>
			expect(dialog()?.contains(document.activeElement)).toBe(true),
		);
		merges = [mergeState({ phase: "cancelled", actions: [] })];
		await reread();
		await vi.waitFor(() => expect(dialog()).toBeNull());
		const notice = cardOf("merge-notice");
		expect(document.activeElement).toBe(notice);
		expect(notice.closest("details")).toBeNull();
		expect(notice.textContent).toMatch(/vừa đổi.*Đã hủy trước khi/);
		expect(writes).toEqual([]);
	});

	it("goes to the heading when the card moved into the closed list", async () => {
		merges = [mergeState()];
		writeReplies = [ok(mergeState({ phase: "cancelled", actions: [] }))];
		renderPage();
		await seen("Đã xem trước và gộp được");
		await click("Hủy lần gộp");
		await click("Hủy lần gộp", dialog());
		await seen("Đã hủy hoặc đã hoàn tác (1)");
		expect(document.activeElement?.tagName).toBe("H1");
		expect(cardOf("merge-notice")).toBeNull();
	});
});

describe("without a network", () => {
	afterEach(() => onlineManager.setOnline(true));

	/** Tên nút trên thẻ, rồi nút trong hộp thoại nếu bước đó có hỏi lại. */
	it.each<[path: string, state: () => OrgMergeState, ...names: string[]]>([
		["finish", toVerify, "Hoàn tất"],
		["resume", () => released(), "Khóa lại để đối chiếu…", "Khóa lại"],
		["undo-check", () => merged(), "Hoàn tác"],
		["cancel", () => mergeState(), "Hủy lần gộp", "Hủy lần gộp"],
		[
			"apply",
			() =>
				settling({
					phase: "interrupted",
					actions: ["apply", "cancel"],
					lockedAt: at(-5 * MINUTE),
				}),
			"Gộp tiếp",
			"Gộp vào trung tâm",
		],
	])(
		"fails %s at once and never sends it later",
		async (path, state, open, confirm) => {
			client = createAdminQueryClient();
			merges = [state()];
			writeReplies = [lost(null)];
			renderPage();
			await vi.waitFor(() => expect(button(open)).toBeTruthy());
			onlineManager.setOnline(false);
			readsFail = true;
			await click(open);
			if (confirm) await click(confirm, dialog());
			await seen("Hãy kiểm tra mạng rồi tải lại trạng thái");
			expect(dialog()).toBeNull();
			expect(writes.map((w) => w.path)).toEqual([path]);
			readsFail = false;
			await act(async () => onlineManager.setOnline(true));
			await click("Tải lại trạng thái");
			await vi.waitFor(() => expect(button(open).disabled).toBe(false));
			expect(writes).toHaveLength(1);
		},
	);

	it.each([
		["undo", "Hoàn tác", ["undo-check", "undo"]],
		["release", "Mở khóa, chưa đối chiếu", ["release"]],
	])(
		"fails %s from its dialog at once and never sends it later",
		async (path, confirm, sent) => {
			client = createAdminQueryClient();
			const checked = merged({
				actions: ["undo-check", "undo"],
				check: { checkId: "check-secret-u", expiresAt: at(9 * MINUTE) },
			});
			merges = [
				path === "undo"
					? merged()
					: settling({ phase: "to-verify", actions: ["finish", "release"] }),
			];
			writeReplies =
				path === "undo" ? [undoChecked(checked), lost(null)] : [lost(null)];
			renderPage();
			await seen("Cô Một");
			await vi.waitFor(() => expect(cardOf("merge-problem")).toBeNull());
			await click(path === "undo" ? "Hoàn tác" : "Mở khóa khi chưa đối chiếu…");
			await vi.waitFor(() => expect(dialog()).toBeTruthy());
			const reason = dialog()?.querySelector("textarea");
			if (reason) {
				await act(async () => {
					Object.getOwnPropertyDescriptor(
						HTMLTextAreaElement.prototype,
						"value",
					)?.set?.call(reason, REASON);
					reason.dispatchEvent(new Event("input", { bubbles: true }));
				});
			}
			onlineManager.setOnline(false);
			readsFail = true;
			await click(confirm, dialog());
			await seen("Hãy kiểm tra mạng rồi tải lại trạng thái");
			expect(dialog()).toBeNull();
			readsFail = false;
			await act(async () => onlineManager.setOnline(true));
			await click("Tải lại trạng thái");
			expect(writes.map((w) => w.path)).toEqual(sent);
		},
	);
});

it("keeps ids out of the page and the addresses", async () => {
	writeReplies = [planned([pair()]), ok(settling())];
	await openAndCheck();
	expect(container.textContent).not.toMatch(/secret/);
	await click("Gộp vào trung tâm…");
	await click("Gộp vào trung tâm", dialog());
	await seen("Cô Một đang chỉ xem được");
	expect(container.textContent).not.toMatch(/secret/);
	expect(urls.join(" ")).not.toMatch(/secret/);
	expect(window.location.href).not.toMatch(/secret/);
	expect(reads).toBeGreaterThan(1);
});

it("has words for every reason and notice", () => {
	for (const code of ORG_MERGE_BLOCKER_CODES) {
		expect(BLOCKER_SOLUTIONS[code].length).toBeGreaterThan(10);
	}
	for (const text of Object.values(NOTICE_TEXTS)) {
		expect(text(3)).not.toContain("undefined");
	}
});

it.each<[string, OrgMergeDifference["direction"], string | RegExp, string]>([
	[
		"rows:comment_bank",
		"fewer",
		"Số dòng khác lúc vừa chuyển: Nhận xét mẫu",
		"mất 3 dòng",
	],
	[
		"kept:credit_usage_log",
		"more",
		"Số dòng ở nơi cũ khác lúc vừa chuyển: Sổ credit",
		"thêm 3 dòng",
	],
	[
		"unowned:prompt",
		"changed",
		"Mất dấu giữ riêng cho giáo viên: Đề bài",
		"3 dòng",
	],
	["exposed:test", "changed", /^Bộ đề trong kho chung.*đề riêng/, "3 bộ đề"],
	["total:attempts", "fewer", /không bằng nhau: Lượt làm bài$/, "mất 3 dòng"],
	["total:invoiceAmount", "more", /^Tổng tiền hóa đơn/, "thêm 3 đ"],
	["students:active", "more", /đang học/, "3 lượt học vào lớp lại"],
	["surveys:enabled-rules", "fewer", /khảo sát/, "3 quy tắc vừa tắt"],
	["money:invoice-amount", "fewer", /số tiền/, "3 hóa đơn giảm tiền"],
	[
		"money:transaction-amount",
		"changed",
		/tiền/,
		"3 giao dịch có tăng có giảm",
	],
	["money:matched-transactions", "fewer", /không còn khớp/, "3 giao dịch"],
	["money:invoices-not-matching", "more", /không khớp/, "3 hóa đơn"],
	["money:paid-without-payment", "more", /đánh dấu đã thu/, "3 hóa đơn"],
	["money:wallet-center", "fewer", /credit/, "mất 3 credit"],
	// Dòng nằm sai nơi không phải là thêm hay mất.
	["misplaced:invoice", "changed", "Nằm sai nơi: Hóa đơn", "3 dòng"],
	[
		"notRestored:class.syllabus_id",
		"changed",
		/^Chưa trả lại.*: Lớp học$/,
		"3 dòng",
	],
	["people:tokensLeftAtCenter", "changed", /ở trung tâm chưa tắt/, "3 kết nối"],
	["bank:sourceLink", "changed", /ở nơi cũ chưa đúng/, "3 chỗ"],
	["new-check:thing", "changed", "Chỗ lệch khác", "3 dòng"],
])("reads the check %s (%s) as a sentence", (check, direction, what, value) => {
	const text = differenceText({ check, rows: 3, direction });
	expect(text.what).toMatch(what);
	expect(text.value).toBe(value);
});
