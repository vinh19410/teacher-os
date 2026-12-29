// @vitest-environment jsdom

import {
	DEFAULT_MESSAGE_TEMPLATES,
	type MessageTemplateCategory,
	type MessageTemplateDto,
	type MessageTemplateListResponse,
} from "@teacher-os/api/message-template-contracts";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	invoiceRow,
	lessonRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";

const mockSearch = vi.hoisted(() => ({
	current: {} as { category?: MessageTemplateCategory; q?: string },
	listeners: new Set<() => void>(),
}));
const mockNavigate = vi.hoisted(() =>
	vi.fn(
		(opts: {
			search?:
				| Record<string, unknown>
				| ((prev: Record<string, unknown>) => Record<string, unknown>);
		}) => {
			if (typeof opts?.search === "function") {
				mockSearch.current = opts.search(
					mockSearch.current as Record<string, unknown>,
				) as typeof mockSearch.current;
			} else if (opts?.search) {
				mockSearch.current = {
					...(opts.search as typeof mockSearch.current),
				};
			}
			for (const listener of mockSearch.listeners) {
				listener();
			}
		},
	),
);
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@tanstack/react-router", async () => {
	const { useSyncExternalStore } = await import("react");
	return {
		createFileRoute: () => (options: Record<string, unknown>) => ({
			...options,
			options,
		}),
		useSearch: () =>
			useSyncExternalStore(
				(cb) => {
					mockSearch.listeners.add(cb);
					return () => {
						mockSearch.listeners.delete(cb);
					};
				},
				() => mockSearch.current,
			),
		useNavigate: () => mockNavigate,
	};
});
vi.mock("sonner", () => ({ toast: toastMock }));

import { TemplatesWorkspace } from "@/components/templates/templates-workspace";
import { validateTemplatesSearch } from "./index";

function seedTemplates(): MessageTemplateDto[] {
	return DEFAULT_MESSAGE_TEMPLATES.map((seed, idx) => ({
		id: `tpl-${idx + 1}`,
		category: seed.category,
		defaultSlug: seed.slug,
		isDefault: true,
		title: seed.title,
		description: seed.description,
		body: seed.body,
		sortOrder: seed.sortOrder,
		createdAt: "2026-12-05T00:00:00.000Z",
		updatedAt: "2026-12-05T00:00:00.000Z",
	}));
}

function listPayload(
	items: MessageTemplateDto[],
	canAccessFinance = true,
): MessageTemplateListResponse {
	const visible = items.filter(
		(i) => canAccessFinance || i.category !== "tuition",
	);
	return {
		items: visible,
		counts: {
			all: visible.length,
			tuition: canAccessFinance
				? visible.filter((i) => i.category === "tuition").length
				: 0,
			feedback: visible.filter((i) => i.category === "feedback").length,
			daily_lesson: visible.filter((i) => i.category === "daily_lesson").length,
		},
	};
}

beforeEach(() => {
	mockSearch.current = {};
	mockSearch.listeners.clear();
	mockNavigate.mockClear();
	toastMock.success.mockClear();
	toastMock.error.mockClear();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("validateTemplatesSearch", () => {
	it("parses valid category and q while dropping invalid or blank values", () => {
		expect(validateTemplatesSearch({})).toEqual({});
		expect(
			validateTemplatesSearch({ category: "tuition", q: "hoc phi" }),
		).toEqual({
			category: "tuition",
			q: "hoc phi",
		});
		expect(validateTemplatesSearch({ category: "all", q: "   " })).toEqual({});
		expect(validateTemplatesSearch({ category: "invalid", q: 123 })).toEqual({
			q: "123",
		});
	});
});

describe("TemplatesWorkspace (/templates)", () => {
	it("renders all 10 seeded templates, filters by category chip and debounced 300ms search", async () => {
		const templates = seedTemplates();
		startKernelServer(snapshotFixture(), (req) => {
			if (req.method === "GET" && req.path === "/api/message-templates") {
				return { status: 200, body: listPayload(templates) };
			}
			return undefined;
		});

		renderWithKernel(<TemplatesWorkspace />);
		expect(await screen.findByText("Thông báo học phí kỳ mới")).toBeTruthy();
		expect(screen.getByText("Xin feedback giữa khóa")).toBeTruthy();
		expect(
			screen.getByText("Tổng kết bài học & bài tập sau buổi"),
		).toBeTruthy();
		expect(screen.getByText("Gửi lịch học & bài giảng cả tuần")).toBeTruthy();

		// Click category chip -> updates search param via navigate
		fireEvent.click(screen.getByRole("button", { name: "Xin feedback" }));
		expect(mockSearch.current.category).toBe("feedback");
		expect(screen.queryByText("Thông báo học phí kỳ mới")).toBeNull();
		expect(screen.getByText("Xin feedback giữa khóa")).toBeTruthy();

		// Switch back to Tất cả, type search query with 300ms debounce
		fireEvent.click(screen.getByRole("button", { name: "Tất cả" }));

		vi.useFakeTimers();
		const searchInput = screen.getByTestId("templates-search-input");
		fireEvent.change(searchInput, { target: { value: "hoc phi" } });
		expect(mockSearch.current.q).toBeUndefined();
		act(() => {
			vi.advanceTimersByTime(300);
		});
		expect(mockSearch.current.q).toBe("hoc phi");
		vi.useRealTimers();

		expect(screen.getByText("Thông báo học phí kỳ mới")).toBeTruthy();
		expect(screen.queryByText("Xin feedback giữa khóa")).toBeNull();
	});

	it("supports creating with variable chips, editing, duplicating, deleting, and resetting defaults", async () => {
		let templates = seedTemplates();
		let seq = 100;
		const server = startKernelServer(snapshotFixture(), (req) => {
			if (req.method === "GET" && req.path === "/api/message-templates") {
				return { status: 200, body: listPayload(templates) };
			}
			if (req.method === "POST" && req.path === "/api/message-templates") {
				const body = req.body as {
					category: MessageTemplateCategory;
					title: string;
					description: string;
					body: string;
				};
				const created: MessageTemplateDto = {
					id: `tpl-${++seq}`,
					category: body.category,
					defaultSlug: null,
					isDefault: false,
					title: body.title,
					description: body.description,
					body: body.body,
					sortOrder: seq,
					createdAt: "2026-12-05T00:00:00.000Z",
					updatedAt: "2026-12-05T00:00:00.000Z",
				};
				templates = [...templates, created];
				return { status: 201, body: { template: created } };
			}
			if (
				req.method === "PATCH" &&
				req.path.startsWith("/api/message-templates/")
			) {
				const id = req.path.split("/").pop() ?? "";
				const body = req.body as Partial<MessageTemplateDto>;
				templates = templates.map((t) => (t.id === id ? { ...t, ...body } : t));
				return {
					status: 200,
					body: { template: templates.find((t) => t.id === id) },
				};
			}
			if (req.method === "POST" && req.path.endsWith("/duplicate")) {
				const id = req.path.split("/")[3] ?? "";
				const src = templates.find((t) => t.id === id);
				if (!src) {
					return { status: 404, body: { error: "Not found" } };
				}
				const dup: MessageTemplateDto = {
					...src,
					id: `tpl-${++seq}`,
					defaultSlug: null,
					isDefault: false,
					title: `${src.title} (Bản sao)`,
				};
				templates = [...templates, dup];
				return { status: 201, body: { template: dup } };
			}
			if (
				req.method === "DELETE" &&
				req.path.startsWith("/api/message-templates/")
			) {
				const id = req.path.split("/").pop() ?? "";
				templates = templates.filter((t) => t.id !== id);
				return { status: 200, body: { deleted: true } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/message-templates/reset-defaults"
			) {
				templates = seedTemplates();
				return {
					status: 200,
					body: { ...listPayload(templates), restoredCount: 1 },
				};
			}
			return undefined;
		});

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Thông báo học phí kỳ mới");

		// Create template with variable chip insertion
		fireEvent.click(screen.getByTestId("templates-create-btn"));
		const editor = await screen.findByRole("dialog", {
			name: "Tạo mẫu tin nhắn",
		});
		fireEvent.change(within(editor).getByTestId("template-editor-title"), {
			target: { value: "Mẫu nhắc cuối tuần" },
		});
		fireEvent.change(within(editor).getByTestId("template-editor-body"), {
			target: { value: "Chào " },
		});
		fireEvent.click(
			within(editor).getByTestId("template-var-chip-student_name"),
		);
		expect(
			(
				within(editor).getByTestId(
					"template-editor-body",
				) as HTMLTextAreaElement
			).value,
		).toBe("Chào {{student_name}}");

		fireEvent.click(within(editor).getByTestId("template-editor-submit-btn"));
		expect(await screen.findByText("Mẫu nhắc cuối tuần")).toBeTruthy();

		// Duplicate created template
		fireEvent.click(screen.getByTestId("template-duplicate-btn-tpl-101"));
		expect(
			await screen.findByText("Mẫu nhắc cuối tuần (Bản sao)"),
		).toBeTruthy();
		expect(
			server.writes.some(
				(w) =>
					w.method === "POST" &&
					w.path === "/api/message-templates/tpl-101/duplicate",
			),
		).toBe(true);

		// Edit template
		fireEvent.click(screen.getByTestId("template-edit-btn-tpl-101"));
		const editDialog = await screen.findByRole("dialog", {
			name: "Chỉnh sửa mẫu tin nhắn",
		});
		fireEvent.change(within(editDialog).getByTestId("template-editor-title"), {
			target: { value: "Mẫu nhắc đã sửa" },
		});
		fireEvent.click(
			within(editDialog).getByTestId("template-editor-submit-btn"),
		);
		expect(await screen.findByText("Mẫu nhắc đã sửa")).toBeTruthy();

		// Delete template
		fireEvent.click(screen.getByTestId("template-delete-btn-tpl-101"));
		const delDialog = await screen.findByRole("dialog", {
			name: "Xóa mẫu tin nhắn",
		});
		fireEvent.click(
			within(delDialog).getByTestId("template-delete-confirm-btn"),
		);
		await waitFor(() => {
			expect(screen.queryByText("Mẫu nhắc đã sửa")).toBeNull();
		});

		// Reset defaults modal (missing_only default)
		fireEvent.click(screen.getByTestId("templates-reset-defaults-btn"));
		const resetDialog = await screen.findByRole("dialog", {
			name: "Khôi phục mẫu mặc định",
		});
		fireEvent.click(
			within(resetDialog).getByTestId("template-reset-confirm-btn"),
		);
		await waitFor(() => {
			expect(
				server.writes.some(
					(w) =>
						w.method === "POST" &&
						w.path === "/api/message-templates/reset-defaults" &&
						(w.body as { mode?: string })?.mode === "missing_only",
				),
			).toBe(true);
		});
	});

	it("hides tuition category for class_teacher and hides write actions for ta", async () => {
		const templates = seedTemplates();
		startKernelServer(
			snapshotFixture({
				viewer: { role: "ta", canAccessFinance: false },
			}),
			(req) => {
				if (req.method === "GET" && req.path === "/api/message-templates") {
					return { status: 200, body: listPayload(templates, false) };
				}
				return undefined;
			},
		);

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Xin feedback giữa khóa");

		expect(screen.queryByRole("button", { name: "Gửi học phí" })).toBeNull();
		expect(screen.queryByText("Thông báo học phí kỳ mới")).toBeNull();
		expect(screen.queryByTestId("templates-create-btn")).toBeNull();
		expect(screen.queryByTestId("templates-reset-defaults-btn")).toBeNull();
		expect(screen.queryByTestId("template-edit-btn-tpl-4")).toBeNull();
		expect(screen.queryByTestId("template-delete-btn-tpl-4")).toBeNull();
		// TA can still open composer and copy
		expect(screen.getByTestId("template-use-btn-tpl-4")).toBeTruthy();
	});

	it("composer modal fills real data, warns on missing vars, and copies to clipboard", async () => {
		const templates = seedTemplates();
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		startKernelServer(
			snapshotFixture({
				students: [studentRow({ id: "st-1", name: "Trần Bảo Ngọc" })],
				classes: [
					classRow({
						id: "cl-1",
						name: "IELTS Foundation",
						sessionsDone: 3,
						sessionsTotal: 16,
					}),
				],
				enrollments: [
					enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
				],
				invoices: [
					invoiceRow({
						id: "inv-abcdef12",
						studentId: "st-1",
						enrollmentId: "en-1",
						amount: 4_500_000,
						paidAmount: 500_000,
						due: "2026-12-20",
					}),
				],
			}),
			(req) => {
				if (req.method === "GET" && req.path === "/api/message-templates") {
					return { status: 200, body: listPayload(templates) };
				}
				if (
					req.method === "GET" &&
					req.path === "/api/invoices/inv-abcdef12/payment"
				) {
					return {
						status: 200,
						body: {
							invoiceCode: "INV-ABCDEF12",
							amount: 4_500_000,
							paidAmount: 500_000,
							amountDue: 4_000_000,
							status: "unpaid",
							due: "2026-12-20",
							note: "",
							payable: false,
							reason: "NO_BANK_LINK",
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Thông báo học phí kỳ mới");
		fireEvent.click(screen.getByTestId("template-use-btn-tpl-1"));

		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});
		fireEvent.change(within(dialog).getByTestId("composer-student-select"), {
			target: { value: "st-1" },
		});
		fireEvent.change(within(dialog).getByTestId("composer-class-select"), {
			target: { value: "cl-1" },
		});

		await waitFor(() => {
			const preview = within(dialog).getByTestId(
				"template-composer-preview",
			) as HTMLTextAreaElement;
			expect(preview.value).toContain("Trần Bảo Ngọc");
			expect(preview.value).toContain("4.000.000đ");
		});

		// Missing bank_name / pay_link triggers visible warning callout
		expect(
			within(dialog).getByTestId("template-composer-missing-vars"),
		).toBeTruthy();

		await act(async () => {
			fireEvent.click(within(dialog).getByTestId("template-composer-copy-btn"));
			await Promise.resolve();
		});
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(
			within(dialog).getByTestId("template-composer-copy-btn").textContent,
		).toContain("Đã sao chép");
	});

	it("resets selectedInvoice to new student's invoice when switching student in composer", async () => {
		const templates = seedTemplates();
		startKernelServer(
			snapshotFixture({
				students: [
					studentRow({ id: "st-1", name: "Học viên A" }),
					studentRow({ id: "st-2", name: "Học viên B" }),
				],
				classes: [classRow({ id: "cl-1", name: "IELTS Focus" })],
				enrollments: [
					enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
					enrollmentRow({ id: "en-2", classId: "cl-1", studentId: "st-2" }),
				],
				invoices: [
					invoiceRow({
						id: "inv-st1",
						studentId: "st-1",
						enrollmentId: "en-1",
						amount: 4_500_000,
						paidAmount: 0,
						status: "unpaid",
					}),
					invoiceRow({
						id: "inv-st2",
						studentId: "st-2",
						enrollmentId: "en-2",
						amount: 2_200_000,
						paidAmount: 0,
						status: "unpaid",
					}),
				],
			}),
			(req) => {
				if (req.path === "/api/message-templates") {
					return { status: 200, body: listPayload(templates) };
				}
				if (req.path.startsWith("/api/invoices/")) {
					return {
						status: 200,
						body: {
							invoiceCode: "INV-2",
							amount: 2_200_000,
							paidAmount: 0,
							amountDue: 2_200_000,
							status: "unpaid",
							due: "2026-12-20",
							note: "",
							payable: false,
							reason: "NO_BANK_LINK",
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Thông báo học phí kỳ mới");
		fireEvent.click(screen.getByTestId("template-use-btn-tpl-1"));
		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});

		fireEvent.change(within(dialog).getByTestId("composer-student-select"), {
			target: { value: "st-1" },
		});
		await waitFor(() => {
			const preview = within(dialog).getByTestId(
				"template-composer-preview",
			) as HTMLTextAreaElement;
			expect(preview.value).toContain("Học viên A");
			expect(preview.value).toContain("4.500.000đ");
		});

		fireEvent.change(within(dialog).getByTestId("composer-student-select"), {
			target: { value: "st-2" },
		});
		await waitFor(() => {
			const preview = within(dialog).getByTestId(
				"template-composer-preview",
			) as HTMLTextAreaElement;
			expect(preview.value).toContain("Học viên B");
			expect(preview.value).toContain("2.200.000đ");
			expect(preview.value).not.toContain("4.500.000đ");
		});
	});

	it("does not offer a student who moved elsewhere, nor their invoices", async () => {
		const templates = seedTemplates();
		const tuition = templates.find((t) => t.category === "tuition");
		startKernelServer(
			{
				...snapshotFixture({
					students: [studentRow({ id: "st-1", name: "Học viên Một" })],
					invoices: [
						invoiceRow({ id: "inv-moved", studentId: "moved" }),
						invoiceRow({ id: "inv-one", studentId: "st-1" }),
					],
				}),
				historyStudents: [{ id: "moved", name: "Học viên Cũ" }],
			},
			(req) =>
				req.method === "GET" && req.path === "/api/message-templates"
					? { status: 200, body: listPayload(templates) }
					: undefined,
		);
		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText(tuition?.title ?? "");
		fireEvent.click(screen.getByTestId(`template-use-btn-${tuition?.id}`));
		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});
		const invoices = within(dialog).getByTestId(
			"composer-invoice-select",
		) as HTMLSelectElement;
		expect([...invoices.options].map(({ value }) => value)).toEqual([
			"",
			"inv-one",
		]);
		expect(within(dialog).queryByText(/Học viên Cũ/)).toBeNull();
	});

	it("autofills weekly template opened from /templates after picking a class and supports manual edit reset", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-20T03:00:00Z"));

		const templates = seedTemplates();
		const weeklyTpl = templates.find(
			(t) => t.defaultSlug === "daily-lesson-weekly-prep",
		);
		expect(weeklyTpl).toBeDefined();

		startKernelServer(
			snapshotFixture({
				students: [studentRow({ id: "st-vy", name: "Vy" })],
				classes: [
					classRow({
						id: "cls-vy",
						name: "[IB] Vy 1-1",
						schedule: '{"days":[0,2],"start":"19:00","end":"20:30"}',
						startDate: "2026-12-21",
						sessionsTotal: 2,
					}),
				],
				enrollments: [
					enrollmentRow({
						id: "en-vy",
						classId: "cls-vy",
						studentId: "st-vy",
					}),
				],
				lessons: [
					lessonRow({
						id: "l-20",
						classId: "cls-vy",
						enrollmentId: "en-vy",
						day: 1,
						date: "2026-12-21",
						time: "19:00",
						dur: 90,
					}),
					lessonRow({
						id: "l-21",
						classId: "cls-vy",
						enrollmentId: "en-vy",
						day: 3,
						date: "2026-12-23",
						time: "19:00",
						dur: 90,
					}),
				],
				vocabGroups: [
					{
						id: "grp-w7",
						name: "WEEK 7",
						createdAt: "2026-12-01T00:00:00.000Z",
						updatedAt: "2026-12-01T00:00:00.000Z",
					},
				],
				vocabDecks: [
					{
						id: "dk-1",
						classId: "cls-vy",
						groupId: "grp-w7",
						title: "Lesson 1",
						lessonNumber: 1,
						lang: "en",
						wordCount: 15,
						createdAt: "2026-12-01T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (req.method === "GET" && req.path === "/api/message-templates") {
					return { status: 200, body: listPayload(templates) };
				}
				return undefined;
			},
		);

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Gửi lịch học & bài giảng cả tuần");
		fireEvent.click(screen.getByTestId(`template-use-btn-${weeklyTpl?.id}`));

		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});
		const weekSelect = within(dialog).getByTestId(
			"composer-week-select",
		) as HTMLSelectElement;
		const vocabSelect = within(dialog).getByTestId(
			"composer-vocab-group-select",
		) as HTMLSelectElement;
		expect(weekSelect.disabled).toBe(true);
		expect(vocabSelect.disabled).toBe(true);
		expect(
			within(dialog).getByTestId("template-composer-missing-vars"),
		).toBeTruthy();

		fireEvent.change(within(dialog).getByTestId("composer-class-select"), {
			target: { value: "cls-vy" },
		});

		await waitFor(() => {
			expect(weekSelect.disabled).toBe(false);
			expect(vocabSelect.disabled).toBe(false);
			const preview = within(dialog).getByTestId(
				"template-composer-preview",
			) as HTMLTextAreaElement;
			expect(preview.value).toContain(
				"Chào các bạn, lớp [IB] Vy 1-1 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰",
			);
			expect(preview.value).toContain(
				"/student/classes/cls-vy/sessions/2026-12-21",
			);
			expect(preview.value).toContain(
				"/student/classes/cls-vy/sessions/2026-12-23",
			);
			expect(preview.value).toContain(
				"/student/practice/vocabulary/groups/grp-w7",
			);
		});
		expect(
			within(dialog).getByTestId("composer-vocab-auto-status").textContent,
		).toContain("WEEK 7");
		expect(
			within(dialog).queryByTestId("template-composer-missing-vars"),
		).toBeNull();

		const preview = within(dialog).getByTestId(
			"template-composer-preview",
		) as HTMLTextAreaElement;
		const autoText = preview.value;
		fireEvent.change(preview, { target: { value: "Đã sửa tay" } });
		const resetBtn = within(dialog).getByTestId(
			"template-composer-reset-draft-btn",
		);
		fireEvent.click(resetBtn);
		expect(preview.value).toBe(autoText);
	});

	it("groups daily_lesson variable chips into common, session, and week clusters inside TemplateEditorModal", async () => {
		const templates = seedTemplates();
		startKernelServer(snapshotFixture(), (req) => {
			if (req.method === "GET" && req.path === "/api/message-templates") {
				return { status: 200, body: listPayload(templates) };
			}
			return undefined;
		});

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Gửi lịch học & bài giảng cả tuần");

		fireEvent.click(screen.getByTestId("templates-create-btn"));
		const editor = await screen.findByRole("dialog", {
			name: "Tạo mẫu tin nhắn",
		});
		fireEvent.change(within(editor).getByTestId("template-editor-category"), {
			target: { value: "daily_lesson" },
		});

		const commonGroup = within(editor).getByTestId("template-var-group-common");
		const sessionGroup = within(editor).getByTestId(
			"template-var-group-session",
		);
		const weekGroup = within(editor).getByTestId("template-var-group-week");

		expect(within(commonGroup).getAllByRole("button")).toHaveLength(4);
		expect(within(sessionGroup).getAllByRole("button")).toHaveLength(7);
		expect(within(weekGroup).getAllByRole("button")).toHaveLength(4);

		fireEvent.click(
			within(weekGroup).getByTestId("template-var-chip-week_schedule"),
		);
		expect(
			(
				within(editor).getByTestId(
					"template-editor-body",
				) as HTMLTextAreaElement
			).value,
		).toBe("{{week_schedule}}");
		expect(
			within(editor).getByTestId("template-editor-sample-preview").textContent,
		).toContain("19:00–20:30 (T2+T4)");
	});

	it("places focus and caret synchronously on commit without waiting for requestAnimationFrame and keeps consecutive weekly tokens unnested (#1364)", async () => {
		vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
		const templates = seedTemplates();
		startKernelServer(snapshotFixture(), (req) => {
			if (req.method === "GET" && req.path === "/api/message-templates") {
				return { status: 200, body: listPayload(templates) };
			}
			return undefined;
		});

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Gửi lịch học & bài giảng cả tuần");

		fireEvent.click(screen.getByTestId("templates-create-btn"));
		const editor = await screen.findByRole("dialog", {
			name: "Tạo mẫu tin nhắn",
		});
		fireEvent.change(within(editor).getByTestId("template-editor-category"), {
			target: { value: "daily_lesson" },
		});

		const textarea = within(editor).getByTestId(
			"template-editor-body",
		) as HTMLTextAreaElement;
		const keys = [
			"week_schedule",
			"week_lessons",
			"week_vocabulary",
			"week_range",
		] as const;
		let expected = "";
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			const token = `{{${key}}}`;
			fireEvent.click(within(editor).getByTestId(`template-var-chip-${key}`));
			expected += token;
			expect(textarea.value).toBe(expected);
			expect(document.activeElement).toBe(textarea);
			expect(textarea.selectionStart).toBe(expected.length);
			expect(textarea.selectionEnd).toBe(expected.length);
			if (i < keys.length - 1) {
				const pos = textarea.selectionStart;
				const next = `${textarea.value.slice(0, pos)}\n${textarea.value.slice(textarea.selectionEnd)}`;
				fireEvent.change(textarea, { target: { value: next } });
				textarea.setSelectionRange(pos + 1, pos + 1);
				expected += "\n";
			}
		}

		expect(textarea.value).toBe(
			"{{week_schedule}}\n{{week_lessons}}\n{{week_vocabulary}}\n{{week_range}}",
		);
	});

	it("moves caret directly when replacing an identical selected token without leaking pendingCaretRef (#1364)", async () => {
		vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
		const templates = seedTemplates();
		startKernelServer(snapshotFixture(), (req) => {
			if (req.method === "GET" && req.path === "/api/message-templates") {
				return { status: 200, body: listPayload(templates) };
			}
			return undefined;
		});

		renderWithKernel(<TemplatesWorkspace />);
		await screen.findByText("Gửi lịch học & bài giảng cả tuần");

		fireEvent.click(screen.getByTestId("templates-create-btn"));
		const editor = await screen.findByRole("dialog", {
			name: "Tạo mẫu tin nhắn",
		});
		fireEvent.change(within(editor).getByTestId("template-editor-category"), {
			target: { value: "daily_lesson" },
		});

		const textarea = within(editor).getByTestId(
			"template-editor-body",
		) as HTMLTextAreaElement;
		const token = "{{week_schedule}}";
		fireEvent.click(
			within(editor).getByTestId("template-var-chip-week_schedule"),
		);
		expect(textarea.value).toBe(token);

		// Select the entire identical token and click the same chip -> next === body
		textarea.setSelectionRange(0, token.length);
		fireEvent.click(
			within(editor).getByTestId("template-var-chip-week_schedule"),
		);
		expect(textarea.value).toBe(token);
		expect(document.activeElement).toBe(textarea);
		expect(textarea.selectionStart).toBe(token.length);
		expect(textarea.selectionEnd).toBe(token.length);

		// Subsequent normal edit must not trigger a leaked pendingCaretRef override
		const setSelectionRangeSpy = vi.spyOn(
			HTMLTextAreaElement.prototype,
			"setSelectionRange",
		);
		const nextText = `X${token}`;
		fireEvent.change(textarea, {
			target: { value: nextText, selectionStart: 1, selectionEnd: 1 },
		});
		expect(textarea.value).toBe(nextText);
		expect(setSelectionRangeSpy).not.toHaveBeenCalled();
		expect(textarea.selectionStart).toBe(1);
		expect(textarea.selectionEnd).toBe(1);
	});
});
