// @vitest-environment jsdom

import {
	PRIVATE_PROMPTS_CODE,
	type PrivatePromptsErrorResponse,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ComponentType } from "react";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	CLASS_SCOPE_FORBIDDEN_TOAST,
	isCenterOnlyPath,
} from "@/lib/class-scope";
import {
	CONTENT_FORBIDDEN_MESSAGE,
	contentOwnershipLabel,
} from "@/lib/content-ownership";
import { resetAppQueryClientForTest } from "@/lib/query-client";
import {
	classTeacherSnapshot,
	NOW,
	ownership,
	promptRow,
	startClassTeacherServer,
	viewerRow,
} from "@/test/class-teacher-fixture";
import {
	classRow,
	enrollmentRow,
	type KernelServer,
	renderWithKernel,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
// Client đăng nhập giữ `fetch` gốc từ lúc nạp nên không đi qua máy chủ giả.
vi.mock("@/lib/auth-client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/auth-client")>()),
	authClient: {
		updateUser: async () => ({ data: {}, error: null }),
		linkSocial: async () => ({ data: {}, error: null }),
		listAccounts: async () => ({ data: [], error: null }),
	},
}));
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
	warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const routes = import.meta.glob<{
	Route: {
		component: ComponentType;
		validateSearch?: (search: Record<string, unknown>) => object;
		options: { notFoundComponent?: ComponentType };
	};
}>(["../routes/_auth/**/*.tsx", "!../routes/_auth/**/*.test.tsx"]);

async function open(
	file: string,
	{
		params = {},
		search = {},
		snapshot = classTeacherSnapshot(),
		reply,
	}: {
		params?: Record<string, string>;
		search?: Record<string, unknown>;
		snapshot?: ReturnType<typeof classTeacherSnapshot>;
		reply?: KernelServer["onWrite"];
	} = {},
) {
	routerState.params = params;
	const load = routes[`../routes/_auth/${file}`];
	if (!load) throw new Error(`Không có route ${file}`);
	const { component: Page, validateSearch } = (await load()).Route;
	routerState.search = { ...(validateSearch?.(search) ?? search) };
	const server = startClassTeacherServer(snapshot, reply);
	renderWithKernel(<Page />);
	return server;
}

const asRole = (role: string) =>
	classTeacherSnapshot({ viewer: viewerRow(role) });
const openClass = (
	tab: string,
	options: Omit<Parameters<typeof open>[1] & object, "params" | "search"> = {},
) =>
	open("classes/$classId.tsx", {
		params: { classId: "cl-1" },
		search: { tab },
		...options,
	});
/** Bấm nút chia sẻ rồi đồng ý trong hộp thoại xác nhận. */
async function shareWith(trigger: HTMLElement) {
	fireEvent.click(trigger);
	const dialog = await screen.findByRole("dialog", {
		name: "Đưa vào kho chung?",
	});
	fireEvent.click(within(dialog).getByRole("button", { name: "Đưa vào kho" }));
}

const button = (name: string | RegExp) =>
	screen.queryByRole("button", { name });

// Lần đầu nạp trang lớp mất vài giây; không tính vào thời gian của một test.
beforeAll(async () => {
	await routes["../routes/_auth/classes/$classId.tsx"]?.();
}, 60_000);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
	resetRouterState();
	resetAppQueryClientForTest();
	sessionStorage.clear();
	routerState.routeContext = {
		session: { data: { user: { name: "Giáo viên A" } } },
	};
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	resetAppQueryClientForTest();
});

describe("payment label", () => {
	it("shows paid or unpaid in the class roster and never an amount", async () => {
		await openClass("roster");
		await screen.findByText("Học viên Một");
		// Hai vị trí của nhãn loại trừ nhau bằng `display: none` ở cùng một mốc
		// màn hình, nên mỗi màn hình chỉ thấy và chỉ đọc một nhãn.
		const labels = screen.getAllByTestId("payment-status-badge");
		const besideName = labels.filter((label) => label.closest(".md\\:hidden"));
		const inColumn = labels.filter((label) =>
			label.closest("td.hidden.md\\:table-cell"),
		);
		expect(besideName.length + inColumn.length).toBe(labels.length);
		for (const shown of [besideName, inColumn]) {
			expect(shown.map((label) => label.textContent)).toEqual([
				"Đã đóng phí",
				"Chưa đóng phí",
			]);
		}
		expect(besideName[0]?.closest("td")?.textContent).toContain("Học viên Một");
		expect(
			screen.getByText("Học phí").closest("th.hidden.md\\:table-cell"),
		).toBeTruthy();
		expect(screen.queryByText("Chưa lập phiếu")).toBeNull();
		expect(document.body.textContent).not.toMatch(/\d\s?[₫đ]\b/);
	});

	it("shows no label when the center has not made an invoice", async () => {
		await openClass("roster", {
			snapshot: classTeacherSnapshot({
				enrollments: [enrollmentRow({ id: "en-1", studentId: "st-1" })],
			}),
		});
		await screen.findByText("Học viên Một");
		expect(screen.queryByTestId("payment-status-badge")).toBeNull();
		expect(screen.queryByText("Chưa lập phiếu")).toBeNull();
	});

	it("shows the label beside the class on the student page, without a tuition tab", async () => {
		await open("students/$studentId.tsx", {
			params: { studentId: "st-2" },
			search: { tab: "tuition" },
		});
		expect(
			(await screen.findByTestId("payment-status-badge")).textContent,
		).toBe("Chưa đóng phí");
		expect(screen.queryByRole("tab", { name: "Học phí" })).toBeNull();
	});

	it("keeps the tuition column and actions for a teacher", async () => {
		await openClass("roster", { snapshot: asRole("teacher") });
		await screen.findAllByText("Chưa lập phiếu");
		expect(screen.queryByTestId("payment-status-badge")).toBeNull();
		expect(screen.getByText("Thao tác")).toBeTruthy();
	});
});

describe("center-level actions", () => {
	it("hides class creation and student enrolment", async () => {
		await open("classes/index.tsx");
		await screen.findByText("IELTS Writing");
		expect(button("+ Tạo lớp")).toBeNull();
		cleanup();
		await open("students/index.tsx");
		await screen.findAllByText("Học viên Một");
		expect(button("Thêm học viên")).toBeNull();
		expect(button("Nợ học phí")).toBeNull();
	});

	it("keeps them for a teacher", async () => {
		await open("classes/index.tsx", { snapshot: asRole("teacher") });
		expect(
			await screen.findByRole("button", { name: "+ Tạo lớp" }),
		).toBeTruthy();
		cleanup();
		await open("students/index.tsx", { snapshot: asRole("teacher") });
		expect(
			await screen.findByRole("button", { name: "Thêm học viên" }),
		).toBeTruthy();
	});

	it("sends a class teacher away from the create-class link", async () => {
		await open("classes/index.tsx", { search: { action: "create" } });
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				CLASS_SCOPE_FORBIDDEN_TOAST,
				expect.anything(),
			),
		);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/dashboard",
			replace: true,
		});
	});

	it("sends a class teacher away from the weekly report without loading it", async () => {
		const server = await open("analytics.tsx", {
			search: { tab: "weekly-report" },
		});
		await waitFor(() => expect(routerState.navigate).toHaveBeenCalled());
		expect(
			server.writes.filter((req) => req.path.includes("weekly-reports")),
		).toEqual([]);
	});

	it("names the center-only pages", () => {
		for (const path of ["/leads", "/courses", "/placement-test/results"]) {
			expect(isCenterOnlyPath(path)).toBe(true);
		}
		for (const path of [
			"/classes/cl-1",
			"/assignments",
			"/syllabus/sy-1",
			"/coursesx",
		]) {
			expect(isCenterOnlyPath(path)).toBe(false);
		}
	});

	it("hides holidays and events on the schedule", async () => {
		await open("schedule.tsx");
		await screen.findAllByText(/IELTS Writing/);
		expect(screen.queryByTestId("holiday-open")).toBeNull();
		expect(screen.queryByTestId("schedule-add-event")).toBeNull();
	});

	it("shows only personal settings in the profile", async () => {
		const server = await open("profile.tsx");
		await screen.findByText("Tên hiển thị, ảnh đại diện và liên kết Google.");
		expect(document.body.textContent).not.toContain("MCP");
		expect(
			server.writes.filter((req) => /mcp-tokens|bank-link/.test(req.path)),
		).toEqual([]);
	});
});

describe("own class", () => {
	it("tells a class teacher that an unassigned class is out of reach", async () => {
		const page = await routes["../routes/_auth/classes/$classId.tsx"]?.();
		const NotFound = page?.Route.options.notFoundComponent;
		if (!NotFound) throw new Error("Trang lớp thiếu notFoundComponent");
		startClassTeacherServer();
		renderWithKernel(<NotFound />);
		expect(await screen.findByText(/chưa được phân công lớp này/)).toBeTruthy();
	});

	it("keeps session actions but hides the class profile and the source syllabus", async () => {
		await openClass("sessions");
		await screen.findAllByTestId(/^session-select-/);
		fireEvent.click(screen.getByTestId("class-more-actions"));
		await screen.findByRole("menuitem", { name: "Sắp xếp buổi" });
		for (const name of ["Chỉnh sửa", "Tạm dừng lớp", "Sửa học phí"]) {
			expect(screen.queryByRole("menuitem", { name })).toBeNull();
		}
	});

	it("lets a class teacher add materials to the class", async () => {
		await openClass("materials");
		expect(await screen.findByText(/chỉ dùng cho lớp này/)).toBeTruthy();
		expect(button("Chọn từ kho tài liệu")).toBeTruthy();
	});
});

describe("own content", () => {
	const bank = (options: Parameters<typeof open>[1] = {}) =>
		open("assignments/index.tsx", { search: { view: "bank" }, ...options });

	it("labels ownership", () => {
		expect(contentOwnershipLabel(undefined)).toBeNull();
		expect(contentOwnershipLabel(ownership())).toBe("Của bạn");
		expect(contentOwnershipLabel(ownership({ shared: true }))).toBe(
			"Của bạn · đã vào kho chung",
		);
		expect(
			contentOwnershipLabel(ownership({ isMine: false, ownerName: null })),
		).toBe("Của giáo viên đã rời trung tâm");
	});

	it("changes only editable prompts, duplicates any and never the share action", async () => {
		await bank();
		await screen.findAllByText("Đề tôi soạn");
		expect(document.body.textContent).toContain("Của bạn");
		expect(document.body.textContent).toContain("Của bạn · đã vào kho chung");
		// Đề chung và đề đã vào kho đều đang sẵn sàng, nhưng không hạ về nháp được.
		expect(screen.queryByRole("button", { name: "Hạ về bản nháp" })).toBeNull();
		expect(
			screen.getAllByRole("button", { name: "Chuyển sang Sẵn sàng" }),
		).toHaveLength(1);
		expect(
			within(
				screen.getByRole("list", { name: "Đề trong ngân hàng" }),
			).getAllByRole("button", { name: "Nhân bản" }),
		).toHaveLength(3);
		expect(button(/Đưa vào kho chung/)).toBeNull();
	});

	const privateToMe = ownership({ classId: null });
	const createdPrompts = (server: KernelServer) =>
		server.writes.filter(
			(req) => req.method === "POST" && req.path === "/api/assignments/prompts",
		);

	it.each(["the bank", "the class page"])(
		"keeps a copy of a class-less prompt class-less in %s",
		async (place) => {
			const server = await bank({
				...(place === "the class page"
					? { search: { view: "bank", classId: "cl-1" } }
					: {}),
				snapshot: classTeacherSnapshot({
					assignmentPrompts: [promptRow({ ownership: privateToMe })],
				}),
			});
			const list = await screen.findByRole("list", {
				name: "Đề trong ngân hàng",
			});
			fireEvent.click(within(list).getByRole("button", { name: "Nhân bản" }));
			await waitFor(() => expect(createdPrompts(server)).toHaveLength(1));
			expect(createdPrompts(server)[0]?.body).not.toHaveProperty("classId");
		},
	);

	it("copies a prompt of the shared bank into the only class", async () => {
		const server = await bank({
			snapshot: classTeacherSnapshot({ assignmentPrompts: [promptRow()] }),
		});
		const list = await screen.findByRole("list", {
			name: "Đề trong ngân hàng",
		});
		fireEvent.click(within(list).getByRole("button", { name: "Nhân bản" }));
		await waitFor(() => expect(createdPrompts(server)).toHaveLength(1));
		expect(createdPrompts(server)[0]?.body).toMatchObject({ classId: "cl-1" });
	});

	it.each([
		["class-less", null],
		["class", "cl-1"],
	])("writes a part of a %s test for the same readers", async (_, classId) => {
		const server = await open("assignments/tests/$id.tsx", {
			params: { id: "ts-mine" },
			snapshot: classTeacherSnapshot({
				assignmentTests: classTeacherSnapshot()
					.assignmentTests.filter((test) => test.id === "ts-mine")
					.map((test) => ({
						...test,
						skill: "speaking",
						ownership: ownership({ classId }),
					})),
			}),
		});
		const create = await screen.findAllByRole("button", { name: "Soạn mới" });
		// Ô thứ hai là Part 2, chỉ cần nhập các trường chữ thường.
		if (create[1]) fireEvent.click(create[1]);
		for (const field of ["title", "cueTopic"]) {
			const input = document.getElementById(`assignment-field-${field}`);
			if (!input) throw new Error(`Không thấy trường ${field}`);
			fireEvent.change(input, { target: { value: "Describe a trip" } });
		}
		fireEvent.click(screen.getByRole("button", { name: "Lưu vào ngân hàng" }));
		await waitFor(() => expect(createdPrompts(server)).toHaveLength(1));
		const body = createdPrompts(server)[0]?.body as { classId?: string };
		expect(body.classId ?? null).toBe(classId);
	});

	it("lets the center share a private prompt, then reloads the bank", async () => {
		const server = await bank({
			snapshot: classTeacherSnapshot({
				viewer: viewerRow("owner"),
				assignmentPrompts: [
					promptRow(),
					promptRow({
						id: "pr-other",
						title: "Đề của giáo viên lớp",
						ownership: ownership({ isMine: false }),
					}),
				],
			}),
			search: { view: "bank", preview: "pr-other" },
			reply: (req, srv) => {
				if (req.path !== "/api/content-bank/share") return undefined;
				srv.snapshot.assignmentPrompts = srv.snapshot.assignmentPrompts.map(
					(prompt) =>
						prompt.ownership
							? { ...prompt, ownership: { ...prompt.ownership, shared: true } }
							: prompt,
				);
				return {
					status: 200,
					body: { kind: "prompt", id: "pr-other", shared: true },
				};
			},
		});
		const row = (await screen.findAllByText("Đề của giáo viên lớp"))[0];
		if (row) fireEvent.click(row);
		const share = await screen.findByRole("button", {
			name: "Đưa vào kho chung: Đề của giáo viên lớp",
		});
		await shareWith(share);
		await waitFor(() =>
			expect(button("Đưa vào kho chung: Đề của giáo viên lớp")).toBeNull(),
		);
		expect(
			server.writes.find((req) => req.path === "/api/content-bank/share"),
		).toMatchObject({
			method: "POST",
			body: { kind: "prompt", itemId: "pr-other" },
		});
		expect(document.body.textContent).toContain(
			"Của Giáo viên A · đã vào kho chung",
		);
	});

	it("refuses to open a bank prompt in the editor", async () => {
		await open("assignments/new.tsx", { search: { promptId: "pr-bank" } });
		expect(await screen.findByText("Bạn không sửa được đề này")).toBeTruthy();
	});

	const leftClass = ownership({ canEdit: false, classId: "cl-left" });

	it("explains why own content used by a class they left is read-only", async () => {
		const snapshot = classTeacherSnapshot({
			assignmentPrompts: [
				promptRow({ id: "pr-left", title: "Đề lớp cũ", ownership: leftClass }),
			],
		});
		await bank({ snapshot });
		const reason = /một lớp bạn không còn phụ trách/;
		expect(await screen.findByText(reason)).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Hạ về bản nháp" })).toBeNull();
		cleanup();
		await open("assignments/new.tsx", {
			search: { promptId: "pr-left" },
			snapshot,
		});
		expect(await screen.findByText(reason)).toBeTruthy();
	});

	it("says the assignment changed when the server refuses a status change", async () => {
		await bank({
			snapshot: classTeacherSnapshot({
				assignmentPrompts: [
					promptRow({ id: "pr-ready", ownership: ownership() }),
				],
			}),
			reply: (req) =>
				req.method === "GET"
					? undefined
					: { status: 403, body: { code: "CLASS_SCOPE_FORBIDDEN" } },
		});
		const lower = await screen.findAllByRole("button", {
			name: "Hạ về bản nháp",
		});
		if (lower[0]) fireEvent.click(lower[0]);
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(CONTENT_FORBIDDEN_MESSAGE),
		);
	});

	const PRIVATE_REFUSAL =
		"Có đề chưa được chia sẻ. Đề cần chia sẻ: “Đề tôi soạn”.";
	const refusePrivate = {
		status: 409,
		body: {
			error: "Có đề chưa được chia sẻ.",
			code: PRIVATE_PROMPTS_CODE,
			privatePrompts: [{ id: "pr-mine", title: "Đề tôi soạn" }],
		} satisfies PrivatePromptsErrorResponse,
	};
	const testWithParts = (
		promptIds: string[],
		testOverrides: { ownership?: ReturnType<typeof ownership> } = {},
	) =>
		classTeacherSnapshot({
			viewer: viewerRow("owner"),
			assignmentTests: classTeacherSnapshot()
				.assignmentTests.filter((test) => test.id === "ts-mine")
				.map((test) => ({
					...test,
					...testOverrides,
					parts: promptIds.map((promptId, position) => ({
						testId: test.id,
						promptId,
						part: `task${position + 1}`,
						position,
						qStartOverride: null,
					})),
				})),
		});
	const openTest = (
		snapshot: ReturnType<typeof classTeacherSnapshot>,
		reply?: KernelServer["onWrite"],
	) =>
		open("assignments/tests/$id.tsx", {
			params: { id: "ts-mine" },
			snapshot,
			reply,
		});
	const shareTest = "Đưa vào kho chung: Bộ đề tôi soạn";
	const isDisabled = (name: string) =>
		(screen.getByRole("button", { name }) as HTMLButtonElement).disabled;

	it("makes the center share the private prompts before the test", async () => {
		const server = await openTest(
			testWithParts(["pr-bank", "pr-mine"]),
			(req, srv) => {
				if (req.path !== "/api/content-bank/share") return undefined;
				srv.snapshot.assignmentPrompts = srv.snapshot.assignmentPrompts.map(
					(prompt) =>
						prompt.id === "pr-mine"
							? { ...prompt, ownership: ownership({ shared: true }) }
							: prompt,
				);
				return {
					status: 200,
					body: { kind: "prompt", id: "pr-mine", shared: true },
				};
			},
		);
		const notice = await screen.findByRole("region", {
			name: "Đề riêng trong bộ đề",
		});
		expect(notice.textContent).toContain("Bộ đề còn 1 đề riêng");
		expect(notice.textContent).not.toContain("Đề của trung tâm");
		expect(isDisabled(shareTest)).toBe(true);
		const reasonId = screen
			.getByRole("button", { name: shareTest })
			.getAttribute("aria-describedby");
		expect(document.getElementById(reasonId ?? "")?.textContent).toContain(
			"trước, rồi mới đưa được bộ đề",
		);

		await shareWith(
			within(notice).getByRole("button", {
				name: "Đưa vào kho chung: Đề tôi soạn",
			}),
		);
		await waitFor(() => expect(isDisabled(shareTest)).toBe(false));
		expect(
			screen.queryByRole("region", { name: "Đề riêng trong bộ đề" }),
		).toBeNull();
		expect(
			server.writes
				.filter((req) => req.path === "/api/content-bank/share")
				.map((req) => req.body),
		).toEqual([{ kind: "prompt", itemId: "pr-mine" }]);
	});

	it("shows why the server refused to share a test and reloads its parts", async () => {
		await openTest(testWithParts([]), (req, srv) => {
			if (req.path !== "/api/content-bank/share") return undefined;
			// Giáo viên vừa thêm đề riêng sau khi trang này được tải.
			srv.snapshot.assignmentTests = testWithParts(["pr-mine"]).assignmentTests;
			return refusePrivate;
		});
		await shareWith(await screen.findByRole("button", { name: shareTest }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(PRIVATE_REFUSAL),
		);
		await waitFor(() => expect(isDisabled(shareTest)).toBe(true));
	});

	const openPicker = async () => {
		const pick = await screen.findAllByRole("button", {
			name: "Chọn từ ngân hàng",
		});
		// Mọi đề mẫu đều là Task 2, ô thứ hai của bộ đề Writing.
		if (pick[1]) fireEvent.click(pick[1]);
		const dialog = await screen.findByRole("dialog");
		return (title: string) => {
			const option = within(dialog)
				.getByText(title)
				.closest<HTMLButtonElement>("button");
			if (!option) throw new Error(`Không thấy đề ${title}`);
			return option;
		};
	};

	it("does not offer private prompts to a test in the shared bank", async () => {
		await openTest(
			testWithParts([], { ownership: ownership({ shared: true }) }),
		);
		const option = await openPicker();
		expect(option("Đề tôi soạn").disabled).toBe(true);
		expect(option("Đề tôi soạn").textContent).toContain(
			"cần đưa vào kho chung trước",
		);
		expect(option("Đề của trung tâm").disabled).toBe(false);
		expect(option("Đề đã vào kho").disabled).toBe(false);
	});

	it("lets a private test use private prompts", async () => {
		await openTest(testWithParts([]));
		const option = await openPicker();
		expect(option("Đề tôi soạn").disabled).toBe(false);
	});

	it("shows the server's reason in the test builder when parts are refused", async () => {
		await openTest(testWithParts([]), (req) =>
			req.method === "PUT" ? refusePrivate : undefined,
		);
		const option = await openPicker();
		fireEvent.click(option("Đề tôi soạn"));
		expect((await screen.findByRole("alert")).textContent).toBe(
			PRIVATE_REFUSAL,
		);
	});

	it("shows the sentence of a refusal that has no code, but no technical one", async () => {
		const sentence =
			"Không gắn được đề này vì bản sao của nó đang ở nơi khác. Hãy chọn đề khác.";
		let error = sentence;
		await openTest(testWithParts([]), (req) =>
			req.method === "PUT" ? { status: 409, body: { error } } : undefined,
		);
		const option = await openPicker();
		fireEvent.click(option("Đề tôi soạn"));
		expect((await screen.findByRole("alert")).textContent).toBe(sentence);
		error = "revision conflict";
		fireEvent.click((await openPicker())("Đề tôi soạn"));
		await waitFor(() =>
			expect(screen.getByRole("alert").textContent).toMatch(
				/^(?!.*(revision|nơi khác)).+/,
			),
		);
	});

	it("keeps the reason visible when a new test is created without its parts", async () => {
		const bank = classTeacherSnapshot({
			viewer: viewerRow("owner"),
			assignmentPrompts: [promptRow()],
		});
		await open("assignments/tests/new.tsx", {
			snapshot: bank,
			reply: (req) => {
				if (req.method === "PUT") return refusePrivate;
				return req.method === "POST"
					? { status: 200, body: { id: "ts-new" } }
					: undefined;
			},
		});
		fireEvent.change(await screen.findByLabelText(/^Tiêu đề/), {
			target: { value: "Bộ đề mới" },
		});
		fireEvent.change(screen.getByLabelText(/^Preset/), {
			target: { value: "Academic IELTS Writing" },
		});
		const option = await openPicker();
		fireEvent.click(option("Đề của trung tâm"));
		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ đề" }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Đã tạo bộ đề nhưng chưa gán được các part.",
				{ description: PRIVATE_REFUSAL },
			),
		);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/assignments/tests/$id",
			params: { id: "ts-new" },
		});
	});

	it("asks which class a new prompt is for, and only a class teacher", async () => {
		const twoClasses = {
			classes: [
				classRow({ id: "cl-1", name: "Lớp một" }),
				classRow({ id: "cl-2", name: "Lớp hai" }),
			],
		};
		await open("assignments/new.tsx", {
			search: { classId: "cl-2" },
			snapshot: classTeacherSnapshot(twoClasses),
		});
		const select = (await screen.findByLabelText(
			"Dùng cho lớp",
		)) as HTMLSelectElement;
		expect(select.value).toBe("cl-2");
		expect(
			within(select)
				.getAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["Chỉ mình tôi", "Lớp một", "Lớp hai"]);
		cleanup();
		await open("assignments/new.tsx", {
			snapshot: classTeacherSnapshot({
				...twoClasses,
				viewer: viewerRow("teacher"),
			}),
		});
		await screen.findAllByText(/Tiêu đề/);
		expect(screen.queryByLabelText("Dùng cho lớp")).toBeNull();
	});

	it("marks own materials and shares them for the center", async () => {
		await open("materials/index.tsx");
		await screen.findByText("Tài liệu tôi thêm");
		expect(screen.getByText("Của bạn")).toBeTruthy();
		expect(button(/Đưa vào kho chung/)).toBeNull();
		expect(button(/Tạo thư mục|Thư mục mới/)).toBeNull();
		cleanup();
		await open("materials/index.tsx", { snapshot: asRole("teacher") });
		expect(
			await screen.findByRole("button", {
				name: "Đưa vào kho chung: Tài liệu tôi thêm",
			}),
		).toBeTruthy();
	});

	it("shows center vocabulary decks read-only and creates decks for a class", async () => {
		const server = await open("vocab/index.tsx");
		fireEvent.click(await screen.findByTestId("vocab-view-deck-dk-bank"));
		expect(await screen.findByText("thành phố")).toBeTruthy();
		expect(server.writes.map((req) => req.path)).toContain(
			"/api/kernel/vocab/decks/dk-bank/words",
		);
		expect(
			await screen.findByTestId("vocab-delete-deck-dk-class"),
		).toBeTruthy();
		expect(screen.queryByTestId("vocab-delete-deck-dk-bank")).toBeNull();
		expect(
			(screen.getByTestId("vocab-authoring-class") as HTMLSelectElement).value,
		).toBe("cl-1");
	});
});
