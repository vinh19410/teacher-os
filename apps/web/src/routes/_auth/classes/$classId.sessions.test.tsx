// @vitest-environment jsdom

import { RECORDING_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	type KernelServer,
	lessonRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
	syllabusRow,
	type WriteHandler,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { Route } from "./$classId";

const ClassDetail = (Route as unknown as { component: () => React.ReactNode })
	.component;

// Monday 12/10/2026, 10:00 Vietnam time. The class meets Mondays.
const MONDAY = new Date("2026-10-12T03:00:00Z");
const TODAY = "2026-10-12";
const NEXT_WEEK = "2026-10-19";

/** Class with dated Monday sessions today and next week; one row per
 * enrolled student per session (the kernel's slot bag). */
function mondayClass(studentIds: string[]) {
	const lessons = studentIds.flatMap((sid, n) =>
		[TODAY, NEXT_WEEK].map((date) =>
			lessonRow({
				id: `les-${sid}-${date}`,
				enrollmentId: `en-${n}`,
				day: 1,
				date,
				type: studentIds.length > 1 ? "1:2" : "1:1",
				topic: "Line chart",
			}),
		),
	);
	return snapshotFixture({
		classes: [
			classRow({
				id: "cl-1",
				name: "IELTS Writing",
				schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
				startDate: TODAY,
				sessionsTotal: 2,
				syllabusId: "sy-c",
				notes: "ghi chú cũ",
			}),
		],
		syllabi: [
			syllabusRow({
				id: "sy-c",
				name: "Writing (bản lớp)",
				classId: "cl-1",
				sourceTemplateId: "sy-t",
			}),
		],
		students: studentIds.map((id, n) =>
			studentRow({ id, name: `Học viên ${n + 1}` }),
		),
		enrollments: studentIds.map((sid, n) =>
			enrollmentRow({ id: `en-${n}`, studentId: sid }),
		),
		lessons,
	});
}

/** Holds every write until `land()` — to observe the in-flight UI. */
function heldWrites(): { handler: WriteHandler; land: () => void } {
	let release: () => void = () => {};
	return {
		handler: () =>
			new Promise((resolve) => {
				release = () => resolve(undefined);
			}),
		land: () => release(),
	};
}

let server: KernelServer;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(MONDAY);
	resetRouterState();
	routerState.params = { classId: "cl-1" };
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

async function openSessionsTab() {
	renderWithKernel(<ClassDetail />);
	fireEvent.click(
		await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
	);
}

function pickerRow(dateLabel: string): HTMLElement {
	const rows = screen
		.getAllByTestId("session-row")
		.filter((row) => row.textContent?.includes(dateLabel));
	if (rows.length !== 1) {
		throw new Error(
			`Expected exactly 1 session-row containing "${dateLabel}", found ${rows.length}`,
		);
	}
	return rows[0];
}

/** Nút sao chép link của một buổi; `null` khi buổi đó không cho gửi link. */
function copyLinkOf(dateISO: string): HTMLElement | null {
	const [, month, day] = dateISO.split("-");
	return within(openSession(`${day}/${month}`)).queryByTestId(
		`session-copy-link-${dateISO}`,
	);
}

/** Chọn buổi trong danh sách rồi trả về khung chi tiết của đúng buổi đó. */
function openSession(dateLabel: string): HTMLElement {
	fireEvent.click(within(pickerRow(dateLabel)).getByRole("button"));
	const detail = screen.getByTestId("session-detail");
	expect(
		within(detail).getByRole("heading", { level: 2 }).textContent,
	).toContain(dateLabel);
	return detail;
}

describe("1:1 class — in-place check-in", () => {
	it("checks today's session in with one POST of that session's lesson", async () => {
		server = startKernelServer(mondayClass(["st-1"]));
		await openSessionsTab();
		fireEvent.click(
			within(openSession("12/10")).getByRole("button", { name: "Điểm danh" }),
		);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith("Đã điểm danh."),
		);
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: `/api/lessons/les-st-1-${TODAY}/check-in`,
				body: {},
			},
		]);
	});

	it("keeps every write action on the one selected session", async () => {
		server = startKernelServer(mondayClass(["st-1"]));
		await openSessionsTab();
		const adjust = () =>
			screen.getAllByRole("button", { name: "Dời, sửa hoặc hủy buổi" });
		// Mở trang là buổi hôm nay được chọn sẵn; danh sách không có nút ghi nào.
		expect(
			within(pickerRow("12/10"))
				.getByRole("button")
				.getAttribute("aria-current"),
		).toBe("true");
		expect(adjust()).toHaveLength(1);

		openSession("19/10");
		expect(adjust()).toHaveLength(1);
		expect(
			within(pickerRow("12/10"))
				.getByRole("button")
				.getAttribute("aria-current"),
		).toBeNull();
		fireEvent.click(adjust()[0]);
		expect(screen.getByRole("dialog").textContent).toContain("19/10");
		expect(server.writes).toEqual([]);
	});

	it("stays on the checked-in session instead of jumping to the next unmarked one", async () => {
		// Thứ Ba 20/10: buổi 12/10 và 19/10 đều đã qua mà chưa điểm danh.
		vi.setSystemTime(new Date("2026-10-20T03:00:00Z"));
		server = startKernelServer(mondayClass(["st-1"]), (_req, srv) => {
			srv.snapshot.lessons = srv.snapshot.lessons.map((lesson) =>
				lesson.date === NEXT_WEEK
					? { ...lesson, status: "completed", attendance: "present" }
					: lesson,
			);
			return undefined;
		});
		await openSessionsTab();
		// Không chọn buổi nào: trang tự mở buổi chưa điểm danh gần nhất.
		const detail = () => screen.getByTestId("session-detail");
		const heading = () =>
			within(detail()).getByRole("heading", { level: 2 }).textContent;
		expect(heading()).toContain("19/10");
		fireEvent.click(
			within(detail()).getByRole("button", { name: "Điểm danh" }),
		);
		await waitFor(() =>
			expect(pickerRow("19/10").textContent).toContain("1/1 có mặt"),
		);
		expect(heading()).toContain("19/10");
		expect(
			within(detail()).queryByRole("button", { name: "Điểm danh" }),
		).toBeNull();
		expect(server.writes).toHaveLength(1);
	});

	it("offers no check-in for a session that has not happened yet", async () => {
		server = startKernelServer(mondayClass(["st-1"]));
		await openSessionsTab();
		expect(
			within(openSession("19/10")).queryByRole("button", { name: "Điểm danh" }),
		).toBeNull();
	});

	it("locks the other class actions while a check-in is saving", async () => {
		const held = heldWrites();
		server = startKernelServer(mondayClass(["st-1"]), held.handler);
		await openSessionsTab();
		fireEvent.click(
			within(openSession("12/10")).getByRole("button", { name: "Điểm danh" }),
		);
		const saving = await within(openSession("12/10")).findByRole("button", {
			name: "Đang lưu…",
		});
		expect((saving as HTMLButtonElement).disabled).toBe(true);
		expect(
			(
				within(openSession("19/10")).getByRole("button", {
					name: "Dời, sửa hoặc hủy buổi",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		// #391: "Gỡ giáo trình" sống ở tab "Giáo trình" — busy khoá toàn trang.
		fireEvent.click(screen.getByRole("tab", { name: "Giáo trình" }));
		expect(
			(
				(await screen.findByRole("button", {
					name: "Gỡ giáo trình",
				})) as HTMLButtonElement
			).disabled,
		).toBe(true);
		held.land();
		await waitFor(() => expect(toast.success).toHaveBeenCalled());
		expect(server.writes).toHaveLength(1);
	});
});

describe("one action at a time across the class page", () => {
	it("blocks check-in while the curriculum removal is still saving", async () => {
		const held = heldWrites();
		server = startKernelServer(mondayClass(["st-1"]), held.handler);
		renderWithKernel(<ClassDetail />);
		// #391: "Gỡ giáo trình" sống ở tab "Giáo trình".
		fireEvent.click(await screen.findByRole("tab", { name: "Giáo trình" }));
		fireEvent.click(screen.getByRole("button", { name: "Gỡ giáo trình" }));
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole("button", {
				name: "Gỡ giáo trình",
			}),
		);
		await waitFor(() => expect(server.writes).toHaveLength(1));
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		const checkIn = within(openSession("12/10")).getByRole("button", {
			name: "Điểm danh",
		}) as HTMLButtonElement;
		expect(checkIn.disabled).toBe(true);
		fireEvent.click(checkIn);
		held.land();
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith("Đã gỡ giáo trình."),
		);
		expect(server.writes).toHaveLength(1);
	});
});

describe("group class — attendance roster", () => {
	it("exposes a stable per-session testid that opens the roster modal", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		// #403: harness design:compare click modal qua testid này — selector
		// phải khớp appSteps của t-attendance trong
		// scripts/design-compare/screens.json (buổi TODAY = index 1 fixture).
		fireEvent.click(
			within(openSession("12/10")).getByTestId("session-attendance-open-1"),
		);
		expect(screen.getByRole("dialog")).toBeTruthy();
	});

	it("checks in the chosen student only", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		fireEvent.click(
			within(openSession("12/10")).getByRole("button", {
				name: "Điểm danh",
			}),
		);
		const roster = screen.getByRole("dialog");
		const group = within(roster).getByRole("radiogroup", {
			name: "Trạng thái điểm danh của Học viên 2",
		});
		fireEvent.click(within(group).getByRole("radio", { name: "Có mặt" }));
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0]).toEqual({
			method: "PUT",
			path: `/api/lessons/les-st-2-${TODAY}/attendance`,
			body: { attendance: "present", note: "" },
		});
	});
});

describe("Điều chỉnh buổi (whole-class occurrence)", () => {
	async function openAdjust(dateLabel: string) {
		fireEvent.click(
			within(openSession(dateLabel)).getByRole("button", {
				name: "Dời, sửa hoặc hủy buổi",
			}),
		);
		return screen.getByRole("dialog");
	}

	it("only lets a session be completed once it has happened", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Hoàn thành buổi",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(dialog.textContent).toContain("Buổi diễn ra sau hôm nay");
	});

	it("cancels the whole session after a confirmation that names everyone affected", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy buổi" }));
		expect(server.writes).toEqual([]);

		const confirm = within(dialog).getByRole("alertdialog");
		expect(confirm.textContent).toContain("2 học viên sẽ bị hủy");
		expect(confirm.textContent).toContain("Học viên 1");
		expect(confirm.textContent).toContain("Học viên 2");
		fireEvent.click(within(confirm).getByRole("button", { name: "Xác nhận" }));

		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0]).toMatchObject({
			method: "POST",
			path: `/api/classes/cl-1/sessions/${NEXT_WEEK}/cancel`,
		});
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				expect.stringContaining("Đã hủy buổi."),
			),
		);
	});

	it("completes today's session for the class after confirmation", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("12/10");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Hoàn thành buổi" }),
		);
		fireEvent.click(
			within(within(dialog).getByRole("alertdialog")).getByRole("button", {
				name: "Xác nhận",
			}),
		);
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0].path).toBe(
			`/api/classes/cl-1/sessions/${TODAY}/check-in`,
		);
	});

	it("saves an edited topic for the occurrence of the clicked date", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		fireEvent.change(within(dialog).getByLabelText("Chủ đề"), {
			target: { value: "Bar chart" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu thay đổi" }),
		);
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0]).toMatchObject({
			path: `/api/classes/cl-1/sessions/${NEXT_WEEK}/edit`,
			body: { topic: "Bar chart" },
		});
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				expect.stringContaining("Đã cập nhật buổi."),
			),
		);
	});

	it("says so instead of writing when nothing was changed", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu thay đổi" }),
		);
		expect(
			within(dialog).getByText("Chưa có thay đổi nào để lưu."),
		).toBeTruthy();
		expect(server.writes).toEqual([]);
	});

	it("omits the Link Zoom input from the session edit form", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		expect(within(dialog).queryByLabelText(/Link Zoom/i)).toBeNull();
	});

	it("accepts dd/mm/yyyy in Dời sang ngày and submits the ISO moveDate", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("19/10");
		const moveInput = within(dialog).getByLabelText(
			"Dời sang ngày",
		) as HTMLInputElement;
		expect(moveInput.type).toBe("text");
		expect(moveInput.placeholder).toBe("dd/mm/yyyy");

		fireEvent.change(moveInput, { target: { value: "26/10/2026" } });
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Hủy buổi",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Xóa buổi học",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu thay đổi" }),
		);
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0]).toMatchObject({
			path: `/api/classes/cl-1/sessions/${NEXT_WEEK}/edit`,
			body: { moveDate: "2026-10-26" },
		});
	});

	it("blocks submit with an inline alert and disables session actions on an invalid move date", async () => {
		server = startKernelServer(mondayClass(["st-1", "st-2"]));
		await openSessionsTab();
		const dialog = await openAdjust("12/10");
		const moveInput = within(dialog).getByLabelText("Dời sang ngày");

		fireEvent.change(moveInput, { target: { value: "31/02/2026" } });
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Hoàn thành buổi",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Hủy buổi",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(
				within(dialog).getByRole("button", {
					name: "Xóa buổi học",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu thay đổi" }),
		);
		expect(within(dialog).getByRole("alert").textContent).toContain(
			"dd/mm/yyyy",
		);
		expect(server.writes).toEqual([]);

		fireEvent.change(moveInput, { target: { value: "" } });
		expect(within(dialog).queryByRole("alert")).toBeNull();
	});
});

describe("class notes", () => {
	it("saves the typed notes and blocks a second save while the first is in flight", async () => {
		const held = heldWrites();
		server = startKernelServer(mondayClass(["st-1"]), held.handler);
		renderWithKernel(<ClassDetail />);
		fireEvent.click(await screen.findByRole("tab", { name: "Ghi chú" }));
		fireEvent.change(screen.getByDisplayValue("ghi chú cũ"), {
			target: { value: "Nhắc học viên mang đề" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
		const saving = await screen.findByRole("button", { name: "Đang lưu…" });
		expect((saving as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(saving);

		held.land();
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith("Đã lưu ghi chú."),
		);
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: "/api/classes/cl-1/notes",
				body: { notes: "Nhắc học viên mang đề" },
			},
		]);
	});
});

describe("session materials", () => {
	const BANK = [
		{
			id: "m-1",
			folderId: null,
			title: "Đề Writing Task 1",
			description: "",
			kind: "file",
			url: null,
			mimeType: "application/pdf",
			sizeBytes: 2048,
			originalName: "de.pdf",
			usageCount: 1,
			createdAt: "2026-10-01T00:00:00.000Z",
			updatedAt: "2026-10-01T00:00:00.000Z",
		},
		{
			id: "m-2",
			folderId: null,
			title: "Bài đọc BBC",
			description: "",
			kind: "link",
			url: "https://www.bbc.co.uk/learning",
			mimeType: null,
			sizeBytes: null,
			originalName: null,
			usageCount: 0,
			createdAt: "2026-10-01T00:00:00.000Z",
			updatedAt: "2026-10-01T00:00:00.000Z",
		},
	];
	const SESSION_PATH = `/api/classes/cl-1/sessions/${NEXT_WEEK}/materials`;

	/** Stateful fake of the material routes: `attached` holds the session's ids. */
	function materialsHandler(attached: string[]): WriteHandler {
		return (req) => {
			const path = req.path.split("?")[0];
			if (req.method === "GET" && path === SESSION_PATH) {
				return {
					status: 200,
					body: {
						items: BANK.filter((m) => attached.includes(m.id)).map(
							(m, position) => ({
								...m,
								position,
								attachedAt: "2026-10-02T00:00:00.000Z",
							}),
						),
					},
				};
			}
			if (req.method === "GET" && path === "/api/materials/folders") {
				return { status: 200, body: { folders: [] } };
			}
			if (req.method === "GET" && path === "/api/materials") {
				return { status: 200, body: { items: BANK } };
			}
			if (req.method === "POST" && path === SESSION_PATH) {
				const { materialId } = req.body as { materialId: string };
				attached.push(materialId);
				return {
					status: 201,
					body: { item: { ...BANK.find((m) => m.id === materialId) } },
				};
			}
			if (req.method === "DELETE" && path.startsWith(`${SESSION_PATH}/`)) {
				const id = path.slice(SESSION_PATH.length + 1);
				attached.splice(attached.indexOf(id), 1);
				return { status: 200, body: { ok: true } };
			}
			return undefined;
		};
	}

	async function openMaterials(dateLabel: string) {
		fireEvent.click(
			within(openSession(dateLabel)).getByRole("button", {
				name: /^Tài liệu buổi/,
			}),
		);
		return screen.findByRole("dialog", { name: /^Tài liệu buổi/ });
	}

	it("lists the attached materials of a dated session and detaches one", async () => {
		server = startKernelServer(
			mondayClass(["st-1"]),
			materialsHandler(["m-1"]),
		);
		await openSessionsTab();
		const dialog = await openMaterials("19/10");
		expect(await within(dialog).findByText("Đề Writing Task 1")).toBeTruthy();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Gỡ Đề Writing Task 1" }),
		);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã gỡ tài liệu khỏi buổi học.",
			),
		);
		expect(
			server.writes.some(
				(w) => w.method === "DELETE" && w.path === `${SESSION_PATH}/m-1`,
			),
		).toBe(true);
		expect(
			await within(dialog).findByTestId("session-materials-empty"),
		).toBeTruthy();
	});

	it("attaches from the bank and disables materials already attached", async () => {
		server = startKernelServer(
			mondayClass(["st-1"]),
			materialsHandler(["m-1"]),
		);
		await openSessionsTab();
		const dialog = await openMaterials("19/10");
		await within(dialog).findByText("Đề Writing Task 1");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Chọn từ ngân hàng" }),
		);
		const picker = await screen.findByRole("dialog", {
			name: "Chọn từ ngân hàng tài liệu",
		});
		const attached = await within(picker).findByRole("button", {
			name: "Đã gắn Đề Writing Task 1",
		});
		expect((attached as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(
			await within(picker).findByRole("button", { name: "Gắn Bài đọc BBC" }),
		);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã gắn tài liệu vào buổi học.",
			),
		);
		expect(
			server.writes.find((w) => w.method === "POST" && w.path === SESSION_PATH)
				?.body,
		).toEqual({ materialId: "m-2" });
		expect(
			await within(picker).findByRole("button", {
				name: "Đã gắn Bài đọc BBC",
			}),
		).toBeTruthy();
	});

	it("blocks an unsupported session upload before sending anything", async () => {
		server = startKernelServer(mondayClass(["st-1"]), materialsHandler([]));
		await openSessionsTab();
		const dialog = await openMaterials("19/10");
		await within(dialog).findByTestId("session-materials-empty");
		fireEvent.change(
			within(dialog).getByLabelText("Chọn file tải lên cho buổi học"),
			{
				target: {
					files: [
						new File(["x"], "virus.exe", { type: "application/x-msdownload" }),
					],
				},
			},
		);
		expect((await within(dialog).findByRole("alert")).textContent).toMatch(
			/Định dạng chưa hỗ trợ/,
		);
		expect(server.writes.some((w) => w.method === "PUT")).toBe(false);
	});

	it("hides session materials for a legacy class without dated sessions", async () => {
		const snapshot = mondayClass(["st-1"]);
		snapshot.lessons = snapshot.lessons.map((l) => ({ ...l, date: null }));
		server = startKernelServer(snapshot);
		await openSessionsTab();
		expect(
			screen.queryAllByRole("button", { name: /^Tài liệu buổi/ }),
		).toHaveLength(0);
		expect(
			screen.getByText(
				/Tài liệu theo buổi chỉ dùng được cho lớp có lịch theo ngày/,
			),
		).toBeTruthy();
	});

	it("hides the materials button on a holiday session row (#645)", async () => {
		const snapshot = mondayClass(["st-1"]);
		snapshot.lessons = snapshot.lessons.map((l) =>
			l.date === TODAY ? { ...l, status: "holiday" as const } : l,
		);
		server = startKernelServer(snapshot);
		await openSessionsTab();
		// Buổi holiday vô hình với học sinh — không mở được modal tài liệu.
		expect(
			within(openSession("12/10")).queryByRole("button", {
				name: /^Tài liệu buổi/,
			}),
		).toBeNull();
		// Row thường giữ nguyên nút.
		expect(
			within(openSession("19/10")).getByRole("button", {
				name: /^Tài liệu buổi/,
			}),
		).toBeTruthy();
	});

	it("keeps Tài liệu button and modal working while hiding expandable Tài liệu / Mục tiêu details (#1158)", async () => {
		const snapshot = mondayClass(["st-1"]);
		snapshot.lessons = snapshot.lessons.map((l) => ({ ...l, topic: "" }));
		snapshot.syllabi = [
			syllabusRow({
				id: "sy-c",
				name: "Writing (bản lớp)",
				classId: "cl-1",
				sourceTemplateId: "sy-t",
				totalLessons: 2,
				modules: [
					{
						id: "m-6",
						title: "Module 6 — Internet & Changing World",
						description: "",
						lessons: [
							{
								id: "l-18",
								title: "Buổi 18",
								materials: "",
								objectives: "",
								kind: "lesson",
								status: "upcoming",
							},
							{
								id: "l-19",
								title: "Buổi 19",
								materials: "IELTS Bridge Textbook tr. 108–112",
								objectives: "Speaking chủ đề Internet",
								kind: "lesson",
								status: "upcoming",
							},
						],
					},
				],
			}),
		];

		server = startKernelServer(snapshot, materialsHandler([]));
		await openSessionsTab();

		expect(
			screen.queryAllByRole("button", {
				name: /Mở rộng chi tiết bài học|Thu gọn chi tiết bài học/,
			}),
		).toHaveLength(0);

		const row = openSession("19/10");
		expect(row.textContent).toContain("Module 6 — Internet & Changing World");
		expect(row.textContent).toContain("Buổi 19");
		expect(row.textContent).not.toContain("Tài liệu:");
		expect(row.textContent).not.toContain("Mục tiêu:");
		expect(row.textContent).not.toContain("IELTS Bridge Textbook");
		expect(row.textContent).not.toContain("Speaking chủ đề Internet");
		expect(row.textContent).not.toContain("Chưa có tài liệu");
		expect(row.textContent).not.toContain("Chưa có mục tiêu");

		expect(
			within(row).getByTestId(`session-copy-link-${NEXT_WEEK}`),
		).toBeTruthy();
		expect(
			within(row).getByRole("button", { name: "Dời, sửa hoặc hủy buổi" }),
		).toBeTruthy();

		const dialog = await openMaterials("19/10");
		expect(
			await within(dialog).findByTestId("session-materials-empty"),
		).toBeTruthy();
	});

	it("names the final exam session in the list and in its detail", async () => {
		const snapshot = mondayClass(["st-1"]);
		snapshot.lessons = snapshot.lessons.map((l) => ({ ...l, topic: "" }));
		const curriculumLesson = (id: string, title: string, kind: string) => ({
			id,
			title,
			materials: "",
			objectives: "",
			kind,
			status: "upcoming",
		});
		snapshot.syllabi = [
			syllabusRow({
				id: "sy-c",
				name: "Writing (bản lớp)",
				classId: "cl-1",
				sourceTemplateId: "sy-t",
				totalLessons: 2,
				modules: [
					{
						id: "m-8",
						title: "Module 8 — Health",
						description: "",
						lessons: [
							curriculumLesson("l-25", "Buổi 25", "lesson"),
							curriculumLesson("l-26", "Buổi 26", "final"),
						],
					},
				],
			}),
		];
		server = startKernelServer(snapshot);
		await openSessionsTab();

		expect(pickerRow("12/10").textContent).toContain("Module 8 — Health");
		expect(pickerRow("19/10").textContent).toContain("Thi cuối kỳ");
		expect(pickerRow("19/10").textContent).not.toContain("Module 8");
		expect(within(openSession("12/10")).queryByText("Thi cuối kỳ")).toBeNull();
		expect(within(openSession("19/10")).getByText("Thi cuối kỳ")).toBeTruthy();
	});
});

describe("manual 0-lesson bucket với holiday shift — badge Đã dời (#665)", () => {
	/** Lớp manual 2 buổi (hôm nay + tuần sau), không enrollment → bucket 0 lesson. */
	function manualShiftedClass(
		overrides: Partial<Parameters<typeof snapshotFixture>[0]> = {},
	) {
		return snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Writing",
					schedulingMode: "manual",
					// days 0-6 Mon-first (parseStoredSchedule) — [0] = Thứ 2.
					schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 2,
					syllabusId: "sy-c",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-c",
					name: "Writing (bản lớp)",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
			],
			classSessions: [
				{
					id: "cs-1",
					classId: "cl-1",
					date: TODAY,
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
				{
					id: "cs-2",
					classId: "cl-1",
					date: NEXT_WEEK,
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
			],
			students: [],
			enrollments: [],
			lessons: [],
			holidayShifts: [
				{ classId: "cl-1", originalDate: TODAY, makeupDate: "2026-12-21" },
			],
			...overrides,
		});
	}

	it("hiển thị badge Đã dời cho bucket 0 lesson có shift trùng ngày, vắng «Sắp tới»", async () => {
		server = startKernelServer(manualShiftedClass());
		await openSessionsTab();
		const row = openSession("12/10");
		expect(within(row).getByText("Nghỉ lễ — Đã dời lịch")).toBeTruthy();
		expect(within(row).queryByText("Sắp tới")).toBeNull();
		// Bucket không shift giữ nguyên hành vi «Sắp tới».
		expect(within(openSession("19/10")).getByText("Sắp tới")).toBeTruthy();
	});

	it("giữ badge cũ qua status holiday khi bucket có lesson row holiday", async () => {
		server = startKernelServer(
			manualShiftedClass({
				students: [studentRow({ id: "st-1", name: "Học viên 1" })],
				enrollments: [
					enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
				],
				lessons: [
					lessonRow({
						id: "les-hol",
						enrollmentId: "en-1",
						day: 1,
						date: TODAY,
						status: "holiday",
					}),
				],
			}),
		);
		await openSessionsTab();
		// Đúng 1 badge — không double-badge với nhánh flagged mới.
		expect(
			within(openSession("12/10")).getAllByText("Nghỉ lễ — Đã dời lịch"),
		).toHaveLength(1);
	});

	it("lớp auto giữ «Dự kiến» — flag không lộ qua projection", async () => {
		server = startKernelServer(
			manualShiftedClass({
				classes: [
					classRow({
						id: "cl-1",
						name: "IELTS Writing",
						// days 0-6 Mon-first — [0] = Thứ 2, khớp startDate thứ Hai.
						schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
						startDate: TODAY,
						sessionsTotal: 2,
					}),
				],
				classSessions: undefined,
			}),
		);
		await openSessionsTab();
		const row = openSession("12/10");
		expect(within(row).getByText("Dự kiến")).toBeTruthy();
		expect(within(row).queryByText("Nghỉ lễ — Đã dời lịch")).toBeNull();
	});

	it("shift của lớp khác không badge chéo (filter classId)", async () => {
		server = startKernelServer(
			manualShiftedClass({
				holidayShifts: [
					{ classId: "cl-2", originalDate: TODAY, makeupDate: "2026-12-21" },
				],
			}),
		);
		await openSessionsTab();
		const row = openSession("12/10");
		expect(within(row).getByText("Hôm nay")).toBeTruthy();
		expect(within(row).queryByText("Nghỉ lễ — Đã dời lịch")).toBeNull();
	});

	it("thiếu holidayShifts (deploy skew server cũ) giữ trạng thái buổi bình thường", async () => {
		server = startKernelServer(
			manualShiftedClass({ holidayShifts: undefined }),
		);
		await openSessionsTab();
		const row = openSession("12/10");
		expect(within(row).getByText("Hôm nay")).toBeTruthy();
		expect(within(row).queryByText("Nghỉ lễ — Đã dời lịch")).toBeNull();
	});
});

describe("paused class sessions & read-only attendance (#694)", () => {
	it("shows Xem điểm danh for paused group session with recorded history, renders Chưa điểm danh (never Đã học), and omits inline Điểm danh", async () => {
		const base = mondayClass(["st-1", "st-2"]);
		base.classes[0].status = "paused";
		base.lessons[0].status = "completed";
		base.lessons[0].attendance = "present";
		server = startKernelServer(base);
		await openSessionsTab();

		const rowToday = openSession("12/10");
		expect(
			within(rowToday).queryByRole("button", { name: "Điểm danh" }),
		).toBeNull();
		const viewBtn = within(rowToday).getByRole("button", {
			name: "Xem điểm danh",
		});
		fireEvent.click(viewBtn);

		const dialog = screen.getByRole("dialog");
		expect(dialog.getAttribute("aria-label")).toContain("Xem điểm danh —");
		const row1 = within(dialog)
			.getByText("Học viên 1")
			.closest("div.border-b") as HTMLElement;
		const row2 = within(dialog)
			.getByText("Học viên 2")
			.closest("div.border-b") as HTMLElement;
		expect(within(row1).getByText("Có mặt")).toBeTruthy();
		expect(within(row2).getByText("Chưa điểm danh")).toBeTruthy();
		expect(within(row2).queryByText("Đã học")).toBeNull();
		expect(within(row2).queryByText("Có mặt")).toBeNull();
		expect(
			within(dialog).queryByRole("button", { name: "Điểm danh" }),
		).toBeNull();
	});

	it("hides inline 1:1 Điểm danh button and hides 0-recorded group Điểm danh → when paused", async () => {
		const single = mondayClass(["st-1"]);
		single.classes[0].status = "paused";
		server = startKernelServer(single);
		await openSessionsTab();

		const rowToday = openSession("12/10");
		expect(
			within(rowToday).queryByRole("button", { name: "Điểm danh" }),
		).toBeNull();

		cleanup();
		const groupUnrecorded = mondayClass(["st-1", "st-2"]);
		groupUnrecorded.classes[0].status = "paused";
		server = startKernelServer(groupUnrecorded);
		await openSessionsTab();

		const groupToday = openSession("12/10");
		expect(
			within(groupToday).queryByRole("button", { name: /Điểm danh/ }),
		).toBeNull();
	});

	it("disables Hoàn thành buổi in SessionActionsModal when paused while keeping Hủy buổi enabled", async () => {
		const base = mondayClass(["st-1", "st-2"]);
		base.classes[0].status = "paused";
		server = startKernelServer(base);
		await openSessionsTab();

		fireEvent.click(
			within(openSession("12/10")).getByRole("button", {
				name: "Dời, sửa hoặc hủy buổi",
			}),
		);
		const dialog = screen.getByRole("dialog");
		const completeBtn = within(dialog).getByRole("button", {
			name: "Hoàn thành buổi",
		}) as HTMLButtonElement;
		expect(completeBtn.disabled).toBe(true);
		expect(dialog.textContent).toContain("Lớp đang tạm dừng");
		const cancelBtn = within(dialog).getByRole("button", {
			name: "Hủy buổi",
		}) as HTMLButtonElement;
		expect(cancelBtn.disabled).toBe(false);
	});

	it("handles stale 409 CLASS_PAUSED on occurrence complete with Vietnamese message and snapshot refresh", async () => {
		const base = mondayClass(["st-1", "st-2"]);
		server = startKernelServer(base, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === `/api/classes/cl-1/sessions/${TODAY}/check-in`
			) {
				srv.snapshot.classes[0].status = "paused";
				return { status: 409, body: { error: "paused", code: "CLASS_PAUSED" } };
			}
			return undefined;
		});
		await openSessionsTab();

		fireEvent.click(
			within(openSession("12/10")).getByRole("button", {
				name: "Dời, sửa hoặc hủy buổi",
			}),
		);
		const dialog = screen.getByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Hoàn thành buổi" }),
		);
		const confirm = within(dialog).getByRole("alertdialog");
		fireEvent.click(within(confirm).getByRole("button", { name: "Xác nhận" }));

		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining("Lớp đang tạm dừng"),
			),
		);
		await waitFor(() =>
			expect(screen.getByTestId("class-status-badge").textContent).toBe(
				"Tạm dừng",
			),
		);
	});

	it("handles 409 RECORDING_LOCKED on delete and moveDate with Vietnamese guidance, formError, and snapshot refresh", async () => {
		const base = mondayClass(["st-1", "st-2"]);
		server = startKernelServer(base, (req) => {
			if (
				req.method === "DELETE" &&
				req.path === `/api/classes/cl-1/sessions/${NEXT_WEEK}`
			) {
				return {
					status: 409,
					body: {
						error: "Buổi học đang có video ghi hình",
						code: RECORDING_ERROR_CODES.LOCKED,
						reason: "recording-locked",
					},
				};
			}
			if (
				req.method === "POST" &&
				req.path === `/api/classes/cl-1/sessions/${NEXT_WEEK}/edit`
			) {
				return {
					status: 409,
					body: {
						error: "Ngày đích đang có video ghi hình",
						code: RECORDING_ERROR_CODES.LOCKED,
						reason: "recording-locked",
					},
				};
			}
			return undefined;
		});
		await openSessionsTab();
		const initialLoads = server.snapshotLoads;

		fireEvent.click(
			within(openSession("19/10")).getByRole("button", {
				name: "Dời, sửa hoặc hủy buổi",
			}),
		);
		const dialog = screen.getByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Xóa buổi học" }),
		);
		const confirm = within(dialog).getByRole("alertdialog");
		fireEvent.click(within(confirm).getByRole("button", { name: "Xác nhận" }));

		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining("video recording"),
			),
		);
		await waitFor(() =>
			expect(dialog.textContent).toContain("video recording"),
		);
		await waitFor(() =>
			expect(server.snapshotLoads).toBeGreaterThan(initialLoads),
		);

		const moveInput = within(dialog).getByLabelText("Dời sang ngày");
		fireEvent.change(moveInput, { target: { value: "26/10/2026" } });
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Lưu thay đổi" }),
		);

		await waitFor(() =>
			expect(dialog.textContent).toContain(
				"Ngày đích đang có video recording lưu trên hệ thống — chọn ngày khác.",
			),
		);
	});

	it("hiển thị badge Chỉ lưu đoạn chính, link Bản gốc Zoom và mật khẩu ở danh sách buổi chỉ cho buổi R2 nhiều đoạn", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const snap = mondayClass(["st-1"]);
		snap.sessionMeetings = [
			{
				id: "m-normal",
				classId: "cl-1",
				date: TODAY,
				joinUrl: "https://zoom.us/j/111",
				zoomMeetingId: "111",
				recordingPassword: null,
				recordingUrl: "",
				recordingStatus: "ready",
				recordingSource: "r2",
				hasRecordingVideo: true,
				recordingPartial: false,
				recordingExpiresAt: "2027-02-18T18:30:00Z",
				recordingError: null,
				recordingSyncedAt: "2026-10-12T14:00:00Z",
			},
			{
				id: "m-partial",
				classId: "cl-1",
				date: NEXT_WEEK,
				joinUrl: "https://zoom.us/j/222",
				zoomMeetingId: "222",
				recordingPassword: "Part77",
				recordingUrl: "https://zoom.us/rec/share/partial-2",
				recordingStatus: "ready",
				recordingSource: "r2",
				hasRecordingVideo: true,
				recordingPartial: true,
				recordingExpiresAt: "2027-02-25T18:30:00Z",
				recordingError: null,
				recordingSyncedAt: "2026-10-19T14:00:00Z",
			},
		];
		server = startKernelServer(snap);
		await openSessionsTab();

		const normalRow = openSession("12/10");
		expect(within(normalRow).queryByText("Chỉ lưu đoạn chính")).toBeNull();
		expect(
			within(normalRow).queryByRole("link", { name: /Bản gốc Zoom/i }),
		).toBeNull();

		const partialRow = openSession("19/10");
		expect(within(partialRow).getByText("Chỉ lưu đoạn chính")).toBeTruthy();
		const zoomLink = within(partialRow).getByRole("link", {
			name: /Bản gốc Zoom/i,
		});
		expect(zoomLink.getAttribute("href")).toBe(
			"https://zoom.us/rec/share/partial-2",
		);
		expect(within(partialRow).getByText("Part77")).toBeTruthy();
		fireEvent.click(
			within(partialRow).getByRole("button", {
				name: /Sao chép mật khẩu bản gốc Zoom/i,
			}),
		);
		await waitFor(() => expect(writeText).toHaveBeenCalledWith("Part77"));
	});

	it("renders 'Tạo link Zoom tự động (N)' excluding excused_shift and cancelled rows, and calls bulk endpoint", async () => {
		const snap = mondayClass(["st-1"]);
		snap.classes[0].sessionsTotal = 3;
		snap.lessons.push(
			lessonRow({
				id: "les-st-1-2026-10-26",
				enrollmentId: "en-0",
				day: 1,
				date: "2026-10-26",
				type: "1:1",
				status: "absent",
				attendance: "excused_shift",
				topic: "Line chart",
			}),
		);
		server = startKernelServer(snap, async (req) => {
			if (req.method === "POST" && req.path === "/api/classes/cl-1/zoom/bulk") {
				return { status: 200, body: { created: 1, failed: 0, errors: [] } };
			}
			return undefined;
		});
		await openSessionsTab();

		// Chỉ 2 buổi (12/10 và 19/10) thiếu Zoom; buổi 26/10 là absent+excused_shift nên bị loại trừ.
		const zoomBtn = screen.getByRole("button", {
			name: /Tạo link Zoom tự động/,
		});
		expect(zoomBtn.textContent).toContain("(2)");

		fireEvent.click(zoomBtn);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã tạo 1/2 link Zoom cho lớp.",
			),
		);
		expect(server.writes).toContainEqual({
			method: "POST",
			path: "/api/classes/cl-1/zoom/bulk",
			body: {},
		});
	});

	it("renders '+ Thêm buổi thủ công' + helper description on manual class and personal makeup badge", async () => {
		const snap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "Lớp Kèm Cấp Tốc",
					syllabusId: null,
					schedulingMode: "manual",
					mode: "Offline",
					sessionsTotal: 2,
				}),
			],
			students: [studentRow({ id: "st-1", name: "Học viên 1" })],
			enrollments: [
				enrollmentRow({ id: "en-0", classId: "cl-1", studentId: "st-1" }),
			],
			classSessions: [
				{
					id: "cs-1",
					classId: "cl-1",
					date: TODAY,
					time: "19:00",
					dur: 90,
					topic: "Buổi gốc",
					zoom: "",
				},
			],
			lessons: [
				lessonRow({
					id: "les-src",
					enrollmentId: "en-0",
					day: 1,
					date: TODAY,
					type: "1:1",
					status: "absent",
					attendance: "excused_shift",
					topic: "Buổi gốc",
				}),
				lessonRow({
					id: "les-mk",
					enrollmentId: "en-0",
					day: 1,
					date: NEXT_WEEK,
					type: "1:1",
					status: "upcoming",
					topic: "Buổi gốc (Bù)",
				}),
			],
			absenceShifts: [
				{
					id: "abs-1",
					classId: "cl-1",
					enrollmentId: "en-0",
					sourceLessonId: "les-src",
					makeupLessonId: "les-mk",
					originalDate: TODAY,
					makeupDate: NEXT_WEEK,
				},
			],
		});
		server = startKernelServer(snap);
		await openSessionsTab();

		expect(
			screen.getByText(/Thêm buổi thủ công dùng để thêm một buổi học riêng lẻ/),
		).toBeTruthy();
		const addManualBtn = screen.getByRole("button", {
			name: "+ Thêm buổi thủ công",
		});
		fireEvent.click(addManualBtn);
		const dialog = screen.getByRole("dialog", {
			name: "Thêm buổi học thủ công",
		});
		expect(
			within(dialog).getByText(/Dùng để thêm một buổi học riêng lẻ/),
		).toBeTruthy();
		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));

		// Buổi gốc hiển thị badge "Đã dời sang 19/10", buổi bù cá nhân (không có classSessions riêng) hiển thị "Buổi bù từ 12/10".
		const originRow = openSession("Thứ Hai, 12/10");
		expect(within(originRow).getByText("Đã dời sang 19/10")).toBeTruthy();
		const makeupRow = openSession("Thứ Hai, 19/10");
		expect(within(makeupRow).getByText("Buổi bù từ 12/10")).toBeTruthy();
	});

	it("opens 5-status picker from 'Vắng / Khác' on dated 1:1 row and submits excused_shift", async () => {
		server = startKernelServer(mondayClass(["st-1"]));
		await openSessionsTab();

		const row = openSession("12/10");
		expect(within(row).getByRole("button", { name: "Điểm danh" })).toBeTruthy();
		fireEvent.click(within(row).getByRole("button", { name: "Vắng / Khác" }));

		const modal = screen.getByRole("dialog");
		const group = within(modal).getByRole("radiogroup", {
			name: "Trạng thái điểm danh của Học viên 1",
		});
		fireEvent.click(
			within(group).getByRole("radio", { name: /Vắng dời buổi/ }),
		);

		await waitFor(() =>
			expect(server.writes).toContainEqual({
				method: "PUT",
				path: `/api/lessons/les-st-1-${TODAY}/attendance`,
				body: { attendance: "excused_shift", note: "" },
			}),
		);
	});

	it("keys attendance modal by dateISO across multiple excused_shift sessions and excludes them from sliceableSessions", async () => {
		const snap = mondayClass(["st-1"]);
		snap.lessons = [
			lessonRow({
				id: "les-shift-1",
				enrollmentId: "en-0",
				day: 1,
				date: "2026-10-05",
				type: "1:1",
				status: "absent",
				attendance: "excused_shift",
			}),
			lessonRow({
				id: "les-shift-2",
				enrollmentId: "en-0",
				day: 1,
				date: TODAY,
				type: "1:1",
				status: "absent",
				attendance: "excused_shift",
			}),
			lessonRow({
				id: "les-ok-1",
				enrollmentId: "en-0",
				day: 1,
				date: NEXT_WEEK,
				type: "1:1",
				status: "upcoming",
			}),
			lessonRow({
				id: "les-ok-2",
				enrollmentId: "en-0",
				day: 1,
				date: "2026-10-26",
				type: "1:1",
				status: "upcoming",
			}),
		];
		snap.absenceShifts = [
			{
				id: "abs-1",
				classId: "cl-1",
				enrollmentId: "en-0",
				sourceLessonId: "les-shift-1",
				makeupLessonId: "les-ok-1",
				originalDate: "2026-10-05",
				makeupDate: NEXT_WEEK,
			},
			{
				id: "abs-2",
				classId: "cl-1",
				enrollmentId: "en-0",
				sourceLessonId: "les-shift-2",
				makeupLessonId: "les-ok-2",
				originalDate: TODAY,
				makeupDate: "2026-10-26",
			},
		];
		server = startKernelServer(snap);
		await openSessionsTab();

		// Hai buổi toàn excused_shift đều mang index 0 ("—") nhưng mở modal phải đúng ngày được bấm (Thứ Hai, 12/10, không mở nhầm 05/10).
		const secondShiftedRow = openSession("Thứ Hai, 12/10");
		fireEvent.click(
			within(secondShiftedRow).getByRole("button", { name: "Sửa điểm danh" }),
		);
		const attendanceDialog = screen.getByRole("dialog");
		expect(within(attendanceDialog).getByText(/12\/10/)).toBeTruthy();
		const closeBtns = within(attendanceDialog).getAllByRole("button", {
			name: "Đóng",
		});
		const closeBtn = closeBtns[0];
		if (!closeBtn) throw new Error("missing close button");
		fireEvent.click(closeBtn);

		// Cắt sách theo buổi không bao gồm các buổi toàn excused_shift.
		fireEvent.click(screen.getByRole("button", { name: /Cắt sách theo buổi/ }));
		const sliceDialog = screen.getByRole("dialog");
		expect(within(sliceDialog).queryByText(/05\/10/)).toBeNull();
		expect(within(sliceDialog).queryByText(/12\/10/)).toBeNull();
		expect(within(sliceDialog).getByText(/19\/10/)).toBeTruthy();
	});
});

describe("copy student session preview link", () => {
	it("copies session URL for active/completed sessions, updates WCAG aria-label + single aria-live, switches rows cleanly, and resets after 2000ms", async () => {
		const snap = mondayClass(["st-1"]);
		snap.lessons = [
			lessonRow({
				id: "les-completed",
				enrollmentId: "en-0",
				day: 1,
				date: TODAY,
				type: "1:1",
				status: "completed",
				attendance: "present",
			}),
			lessonRow({
				id: "les-upcoming",
				enrollmentId: "en-0",
				day: 1,
				date: NEXT_WEEK,
				type: "1:1",
				status: "upcoming",
			}),
		];
		server = startKernelServer(snap);

		const copiedUrls: string[] = [];
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: vi.fn(async (text: string) => {
					copiedUrls.push(text);
				}),
			},
		});

		await openSessionsTab();

		const linkBtn = (dateISO: string) => copyLinkOf(dateISO) as HTMLElement;
		expect(linkBtn(TODAY).textContent).toContain("Sao chép link");
		expect(linkBtn(TODAY).getAttribute("aria-label")).toBe(
			"Sao chép link buổi Thứ Hai, 12/10",
		);
		expect(linkBtn(NEXT_WEEK).getAttribute("aria-label")).toBe(
			"Sao chép link buổi Thứ Hai, 19/10",
		);
		expect(screen.getAllByTestId("session-copy-live-status")).toHaveLength(1);

		vi.useFakeTimers({ now: MONDAY });
		try {
			const clickBtn1 = linkBtn(NEXT_WEEK);
			await act(async () => {
				fireEvent.click(clickBtn1);
				await Promise.resolve();
			});

			expect(copiedUrls).toEqual([
				`${window.location.origin}/student/classes/cl-1/sessions/${NEXT_WEEK}`,
			]);
			expect(linkBtn(NEXT_WEEK).textContent).toContain("Đã sao chép");
			expect(linkBtn(NEXT_WEEK).getAttribute("aria-label")).toBe(
				"Đã sao chép link buổi Thứ Hai, 19/10",
			);
			expect(screen.getByTestId("session-copy-live-status").textContent).toBe(
				"Đã sao chép link buổi Thứ Hai, 19/10.",
			);
			expect(toast.success).toHaveBeenCalledWith(
				"Đã sao chép link buổi Thứ Hai, 19/10.",
			);

			// Clicking another session immediately resets the previous button
			const clickBtn2 = linkBtn(TODAY);
			await act(async () => {
				fireEvent.click(clickBtn2);
				await Promise.resolve();
			});

			expect(copiedUrls).toEqual([
				`${window.location.origin}/student/classes/cl-1/sessions/${NEXT_WEEK}`,
				`${window.location.origin}/student/classes/cl-1/sessions/${TODAY}`,
			]);
			expect(linkBtn(NEXT_WEEK).textContent).toContain("Sao chép link");
			expect(linkBtn(NEXT_WEEK).getAttribute("aria-label")).toBe(
				"Sao chép link buổi Thứ Hai, 19/10",
			);
			expect(linkBtn(TODAY).textContent).toContain("Đã sao chép");
			expect(linkBtn(TODAY).getAttribute("aria-label")).toBe(
				"Đã sao chép link buổi Thứ Hai, 12/10",
			);
			expect(screen.getByTestId("session-copy-live-status").textContent).toBe(
				"Đã sao chép link buổi Thứ Hai, 12/10.",
			);

			act(() => {
				vi.advanceTimersByTime(2000);
			});

			expect(linkBtn(TODAY).textContent).toContain("Sao chép link");
			expect(linkBtn(TODAY).getAttribute("aria-label")).toBe(
				"Sao chép link buổi Thứ Hai, 12/10",
			);
			expect(screen.getByTestId("session-copy-live-status").textContent).toBe(
				"",
			);
		} finally {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(MONDAY);
		}
	});

	it("keeps copy link visible when class is paused and hides it for cancelled, holiday, shiftedAway, and allShiftedAbsent sessions", async () => {
		const pausedSnap = mondayClass(["st-1"]);
		pausedSnap.classes[0].status = "paused";
		server = startKernelServer(pausedSnap);
		const pausedRender = renderWithKernel(<ClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);
		expect(copyLinkOf(TODAY)).toBeTruthy();
		expect(copyLinkOf(NEXT_WEEK)).toBeTruthy();
		pausedRender.unmount();

		const mixedSnap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Writing",
					schedulingMode: "manual",
					schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
					startDate: "2026-10-05",
					sessionsTotal: 5,
					syllabusId: "sy-c",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-c",
					name: "Writing (bản lớp)",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
			],
			classSessions: [
				{
					id: "cs-cancel",
					classId: "cl-1",
					date: "2026-10-05",
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
				{
					id: "cs-holiday",
					classId: "cl-1",
					date: TODAY,
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
				{
					id: "cs-shifted-away",
					classId: "cl-1",
					date: NEXT_WEEK,
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
				{
					id: "cs-excused-shift",
					classId: "cl-1",
					date: "2026-10-26",
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
				{
					id: "cs-active",
					classId: "cl-1",
					date: "2026-11-02",
					time: "19:00",
					dur: 90,
					topic: "",
					zoom: "",
				},
			],
			students: [studentRow({ id: "st-1", name: "Học viên 1" })],
			enrollments: [
				enrollmentRow({ id: "en-0", classId: "cl-1", studentId: "st-1" }),
			],
			lessons: [
				lessonRow({
					id: "les-cancel",
					enrollmentId: "en-0",
					day: 1,
					date: "2026-10-05",
					status: "cancelled",
				}),
				lessonRow({
					id: "les-holiday",
					enrollmentId: "en-0",
					day: 1,
					date: TODAY,
					status: "holiday",
				}),
				lessonRow({
					id: "les-excused-shift",
					enrollmentId: "en-0",
					day: 1,
					date: "2026-10-26",
					status: "absent",
					attendance: "excused_shift",
				}),
				lessonRow({
					id: "les-active",
					enrollmentId: "en-0",
					day: 1,
					date: "2026-11-02",
					status: "upcoming",
				}),
			],
			holidayShifts: [
				{
					classId: "cl-1",
					originalDate: NEXT_WEEK,
					makeupDate: "2026-12-21",
				},
			],
		});
		server = startKernelServer(mixedSnap);
		await openSessionsTab();

		expect(copyLinkOf("2026-10-05")).toBeNull();
		expect(copyLinkOf(TODAY)).toBeNull();
		expect(copyLinkOf(NEXT_WEEK)).toBeNull();
		expect(copyLinkOf("2026-10-26")).toBeNull();
		expect(copyLinkOf("2026-11-02")).toBeTruthy();
	});

	it("hides copy link for projected auto-schedule sessions and legacy undated sessions", async () => {
		const projectedSnap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Writing",
					schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 2,
					syllabusId: "sy-c",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-c",
					name: "Writing (bản lớp)",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
			],
			students: [],
			enrollments: [],
			lessons: [],
		});
		server = startKernelServer(projectedSnap);
		const projectedMount = renderWithKernel(<ClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);
		expect(screen.getAllByText("Dự kiến").length).toBeGreaterThan(0);
		expect(screen.queryByTestId(`session-copy-link-${TODAY}`)).toBeNull();
		projectedMount.unmount();

		const legacySnap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Legacy",
					schedule: "T2, 19:00-20:30",
					startDate: "",
					sessionsTotal: 2,
					syllabusId: "sy-c",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-c",
					name: "Writing (bản lớp)",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
			],
			students: [studentRow({ id: "st-1", name: "Học viên 1" })],
			enrollments: [
				enrollmentRow({ id: "en-0", classId: "cl-1", studentId: "st-1" }),
			],
			lessons: [
				lessonRow({
					id: "les-legacy",
					enrollmentId: "en-0",
					day: 1,
					date: null,
					status: "upcoming",
				}),
			],
		});
		server = startKernelServer(legacySnap);
		await openSessionsTab();
		expect(screen.queryByRole("button", { name: /Sao chép link/ })).toBeNull();
	});

	it("shows error toast, clears previous copied state on clipboard rejection/unavailability, and cleans timer on unmount", async () => {
		server = startKernelServer(mondayClass(["st-1"]));
		let shouldReject = false;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: vi.fn(async () => {
					if (shouldReject) {
						throw new Error("Permission denied");
					}
				}),
			},
		});

		const mount = renderWithKernel(<ClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		const linkBtn = (dateISO: string) => copyLinkOf(dateISO) as HTMLElement;

		const clickBtn1 = linkBtn(TODAY);
		await act(async () => {
			fireEvent.click(clickBtn1);
			await Promise.resolve();
		});
		expect(linkBtn(TODAY).textContent).toContain("Đã sao chép");

		// Reject on next click clears copied state and shows error toast
		shouldReject = true;
		const clickBtn2 = linkBtn(NEXT_WEEK);
		await act(async () => {
			fireEvent.click(clickBtn2);
			await Promise.resolve();
		});
		expect(linkBtn(TODAY).textContent).toContain("Sao chép link");
		expect(linkBtn(NEXT_WEEK).textContent).toContain("Sao chép link");
		expect(toast.error).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);

		// Missing clipboard API also shows error without setting copied state
		toast.error.mockClear();
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: undefined,
		});
		const clickBtn3 = linkBtn(NEXT_WEEK);
		await act(async () => {
			fireEvent.click(clickBtn3);
			await Promise.resolve();
		});
		expect(linkBtn(NEXT_WEEK).textContent).toContain("Sao chép link");
		expect(toast.error).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);

		// Restore clipboard, trigger 2000ms timer, then unmount before it fires
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn(async () => {}) },
		});
		vi.useFakeTimers({ now: MONDAY });
		try {
			const clickBtn4 = linkBtn(NEXT_WEEK);
			await act(async () => {
				fireEvent.click(clickBtn4);
				await Promise.resolve();
			});
			expect(linkBtn(NEXT_WEEK).textContent).toContain("Đã sao chép");
			mount.unmount();
			act(() => {
				vi.advanceTimersByTime(2000);
			});
		} finally {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(MONDAY);
		}
	});

	it("resets copied feedback immediately when switching to another class with matching session dates", async () => {
		const twoClassSnap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Writing 1",
					schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 1,
					syllabusId: "sy-1",
				}),
				classRow({
					id: "cl-2",
					name: "IELTS Writing 2",
					schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 1,
					syllabusId: "sy-2",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-1",
					name: "Writing 1",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
				syllabusRow({
					id: "sy-2",
					name: "Writing 2",
					classId: "cl-2",
					sourceTemplateId: "sy-t",
				}),
			],
			students: [studentRow({ id: "st-1", name: "Học viên 1" })],
			enrollments: [
				enrollmentRow({
					id: "en-1",
					classId: "cl-1",
					studentId: "st-1",
				}),
				enrollmentRow({
					id: "en-2",
					classId: "cl-2",
					studentId: "st-1",
				}),
			],
			lessons: [
				lessonRow({
					id: "les-c1",
					classId: "cl-1",
					enrollmentId: "en-1",
					day: 1,
					date: TODAY,
					type: "1:1",
					status: "upcoming",
				}),
				lessonRow({
					id: "les-c2",
					classId: "cl-2",
					enrollmentId: "en-2",
					day: 1,
					date: TODAY,
					type: "1:1",
					status: "upcoming",
				}),
			],
		});
		server = startKernelServer(twoClassSnap);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn(async () => {}) },
		});

		function RerenderableClassDetail() {
			const [, bump] = useReducer((n: number) => n + 1, 0);
			return (
				<>
					<button
						type="button"
						data-testid="rerender-class-detail"
						onClick={bump}
						hidden
					/>
					<ClassDetail />
				</>
			);
		}

		renderWithKernel(<RerenderableClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		const copyBtnClass1 = screen.getByTestId(`session-copy-link-${TODAY}`);
		await act(async () => {
			fireEvent.click(copyBtnClass1);
			await Promise.resolve();
		});
		expect(copyBtnClass1.textContent).toContain("Đã sao chép");

		routerState.params = { classId: "cl-2" };
		fireEvent.click(screen.getByTestId("rerender-class-detail"));
		await screen.findByText("IELTS Writing 2");

		const copyBtnClass2 = screen.getByTestId(`session-copy-link-${TODAY}`);
		expect(copyBtnClass2.textContent).toContain("Sao chép link");
		expect(copyBtnClass2.textContent).not.toContain("Đã sao chép");
		expect(screen.getByTestId("session-copy-live-status").textContent).toBe("");
	});
});

describe("Class sessions template composer trigger", () => {
	beforeEach(() => {
		resetRouterState();
		routerState.params = { classId: "cl-1" };
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(MONDAY);
	});
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("fetches zero templates until clicked, hides trigger on cancelled/holiday sessions, fills session context, copies, and resets when class changes", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const twoClassSnap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "IELTS Writing 1",
					schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 2,
					syllabusId: "sy-1",
				}),
				classRow({
					id: "cl-2",
					name: "IELTS Writing 2",
					schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
					startDate: TODAY,
					sessionsTotal: 1,
					syllabusId: "sy-2",
				}),
			],
			syllabi: [
				syllabusRow({
					id: "sy-1",
					name: "Writing 1",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
				syllabusRow({
					id: "sy-2",
					name: "Writing 2",
					classId: "cl-2",
					sourceTemplateId: "sy-t",
				}),
			],
			students: [studentRow({ id: "st-1", name: "Học viên Một" })],
			enrollments: [
				enrollmentRow({
					id: "en-1",
					classId: "cl-1",
					studentId: "st-1",
				}),
				enrollmentRow({
					id: "en-2",
					classId: "cl-2",
					studentId: "st-1",
				}),
			],
			lessons: [
				lessonRow({
					id: "les-c1",
					classId: "cl-1",
					enrollmentId: "en-1",
					day: 1,
					date: TODAY,
					type: "1:1",
					topic: "Task 1 Maps",
					status: "upcoming",
				}),
				lessonRow({
					id: "les-c1-cancelled",
					classId: "cl-1",
					enrollmentId: "en-1",
					day: 1,
					date: NEXT_WEEK,
					type: "1:1",
					topic: "Cancelled Lesson",
					status: "cancelled",
				}),
				lessonRow({
					id: "les-c2",
					classId: "cl-2",
					enrollmentId: "en-2",
					day: 1,
					date: TODAY,
					type: "1:1",
					topic: "Task 2 Essays",
					status: "upcoming",
				}),
			],
			classAssignments: [
				{
					id: "ca-today",
					classId: "cl-1",
					promptId: "pr-1",
					title: "Viết đoạn mô tả biểu đồ",
					due: "2026-10-16",
					dueAt: null,
					note: "",
					sessionDate: TODAY,
					createdAt: "2026-10-10T00:00:00.000Z",
					targets: [],
				},
			],
		});

		const server = startKernelServer(twoClassSnap, (req) => {
			if (req.path.startsWith("/api/message-templates")) {
				return {
					status: 200,
					body: {
						items: [
							{
								id: "tpl-daily-1",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Tổng kết buổi học",
								description: "",
								body: "Chào {{student_name}}, lớp {{class_name}} ngày {{session_date}} ({{session_time}}) học {{session_topic}} | BTVN: {{homework}} | {{session_link}}",
								sortOrder: 0,
								isDefault: true,
								defaultSlug: "daily_1",
								createdAt: "",
								updatedAt: "",
							},
						],
						counts: { all: 1, tuition: 0, feedback: 0, daily_lesson: 1 },
					},
				};
			}
			return { status: 200, body: {} };
		});

		function RerenderableClassDetail() {
			const [, bump] = useReducer((n: number) => n + 1, 0);
			return (
				<>
					<button
						type="button"
						data-testid="rerender-class-detail"
						onClick={bump}
						hidden
					/>
					<ClassDetail />
				</>
			);
		}

		renderWithKernel(<RerenderableClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		expect(
			server.writes.some((w) => w.path.includes("/api/message-templates")),
		).toBe(false);
		openSession("19/10");
		expect(
			screen.queryByTestId(`session-template-open-${NEXT_WEEK}`),
		).toBeNull();

		openSession("12/10");
		fireEvent.click(screen.getByTestId(`session-template-open-${TODAY}`));

		const preview = (await screen.findByTestId(
			"template-composer-preview",
		)) as HTMLTextAreaElement;
		await waitFor(() => {
			expect(preview.value).toContain("Học viên Một");
			expect(preview.value).toContain("IELTS Writing 1");
			expect(preview.value).toContain("12/10/2026");
			expect(preview.value).toContain("19:00–20:30");
			expect(preview.value).toContain("Task 1 Maps");
			expect(preview.value).toContain(
				"Viết đoạn mô tả biểu đồ (hạn 16/10/2026)",
			);
			expect(preview.value).toContain(
				`/student/classes/cl-1/sessions/${TODAY}`,
			);
		});

		fireEvent.click(screen.getByTestId("template-composer-copy-btn"));
		await waitFor(() => {
			expect(writeText).toHaveBeenCalledWith(preview.value);
		});

		routerState.params = { classId: "cl-2" };
		fireEvent.click(screen.getByTestId("rerender-class-detail"));
		await screen.findByText("IELTS Writing 2");
		await waitFor(() => {
			expect(screen.queryByTestId("template-composer-preview")).toBeNull();
		});
	});

	it("opens group session composer with class-wide 'các bạn' greeting fallback and lists attendees", async () => {
		const groupSnap = mondayClass(["st-1", "st-2"]);
		startKernelServer(groupSnap, (req) => {
			if (req.path.startsWith("/api/message-templates")) {
				return {
					status: 200,
					body: {
						items: [
							{
								id: "tpl-daily-group",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Tổng kết buổi nhóm",
								description: "",
								body: "Chào {{student_name}}, lớp {{class_name}} hôm nay học {{session_topic}}.",
								sortOrder: 0,
								isDefault: true,
								defaultSlug: "daily_1",
								createdAt: "",
								updatedAt: "",
							},
						],
						counts: { all: 1, tuition: 0, feedback: 0, daily_lesson: 1 },
					},
				};
			}
			return { status: 200, body: {} };
		});

		renderWithKernel(<ClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);
		fireEvent.click(screen.getByTestId(`session-template-open-${TODAY}`));

		const preview = (await screen.findByTestId(
			"template-composer-preview",
		)) as HTMLTextAreaElement;
		await waitFor(() => {
			expect(preview.value).toContain("Chào các bạn, lớp IELTS Writing");
			expect(preview.value).toContain("Line chart");
		});
		const studentSelect = screen.getByTestId("composer-student-select");
		expect(
			within(studentSelect).getByRole("option", { name: "Cả lớp (các bạn)" }),
		).toBeTruthy();
		expect(
			within(studentSelect).getByRole("option", { name: "Học viên 1" }),
		).toBeTruthy();
		expect(
			within(studentSelect).getByRole("option", { name: "Học viên 2" }),
		).toBeTruthy();
	});

	it("opens weekly composer from header button with lazy fetch, class-wide greeting, autofill, none omission, external warning, single aria-live, and reset on class change", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const snap = snapshotFixture({
			classes: [
				classRow({
					id: "cl-1",
					name: "[IB] Vy 1-1",
					schedule: '{"days":[0,2],"start":"19:00","end":"20:30"}',
					startDate: "2026-10-12",
					sessionsTotal: 2,
				}),
				classRow({
					id: "cl-2",
					name: "Class Two",
					schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
					startDate: "2026-10-12",
					sessionsTotal: 1,
				}),
			],
			students: [studentRow({ id: "st-1", name: "Vy" })],
			enrollments: [
				enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
				enrollmentRow({ id: "en-2", classId: "cl-2", studentId: "st-1" }),
			],
			lessons: [
				lessonRow({
					id: "l-mon",
					classId: "cl-1",
					enrollmentId: "en-1",
					day: 1,
					date: "2026-10-12",
					time: "19:00",
					dur: 90,
				}),
				lessonRow({
					id: "l-wed",
					classId: "cl-1",
					enrollmentId: "en-1",
					day: 3,
					date: "2026-10-14",
					time: "19:00",
					dur: 90,
				}),
				lessonRow({
					id: "l-c2",
					classId: "cl-2",
					enrollmentId: "en-2",
					day: 1,
					date: "2026-10-12",
					time: "19:00",
					dur: 90,
				}),
			],
			vocabGroups: [
				{
					id: "grp-w7",
					name: "WEEK 7",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "grp-other",
					name: "OTHER CLASS",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "grp-pending",
					name: "PENDING PACK",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "dk-1",
					classId: "cl-1",
					groupId: "grp-w7",
					title: "Lesson 1",
					lessonNumber: 1,
					lang: "en",
					wordCount: 20,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "dk-other",
					classId: "cl-99",
					groupId: "grp-other",
					title: "Lesson 1",
					lessonNumber: 1,
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "dk-pending",
					classId: "cl-99",
					groupId: "grp-pending",
					title: "Lesson 2",
					lessonNumber: 2,
					lang: "en",
					wordCount: 12,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
			vocabSuggestions: [
				{
					id: "sug-1",
					deckId: "dk-pending",
					studentId: "st-1",
					note: null,
					createdAt: "2026-10-01T00:00:00.000Z",
				},
			],
		});

		const server = startKernelServer(snap, (req) => {
			if (req.path.startsWith("/api/message-templates")) {
				return {
					status: 200,
					body: {
						items: [
							{
								id: "tpl-recap",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Tổng kết buổi học",
								description: "",
								body: "Chào {{student_name}}, học {{session_topic}}.",
								sortOrder: 0,
								isDefault: true,
								defaultSlug: "daily-lesson-recap",
								createdAt: "",
								updatedAt: "",
							},
							{
								id: "tpl-weekly",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Gửi lịch học & bài giảng cả tuần",
								description: "",
								body: [
									"Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰",
									"",
									"🔗 Xem trước bài giảng & tài liệu tại:",
									"{{week_lessons}}",
									"{{week_vocabulary}}",
									"",
									"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ!",
								].join("\n"),
								sortOrder: 3,
								isDefault: true,
								defaultSlug: "daily-lesson-weekly-prep",
								createdAt: "",
								updatedAt: "",
							},
						],
						counts: { all: 2, tuition: 0, feedback: 0, daily_lesson: 2 },
					},
				};
			}
			return { status: 200, body: {} };
		});

		function RerenderableClassDetail() {
			const [, bump] = useReducer((n: number) => n + 1, 0);
			return (
				<>
					<button
						type="button"
						data-testid="rerender-class-detail"
						onClick={bump}
						hidden
					/>
					<ClassDetail />
				</>
			);
		}

		renderWithKernel(<RerenderableClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		// Zero template fetches before clicking
		expect(
			server.writes.some((w) => w.path.includes("/api/message-templates")),
		).toBe(false);

		fireEvent.click(screen.getByTestId("class-weekly-template-open-btn"));
		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});

		const preview = (await within(dialog).findByTestId(
			"template-composer-preview",
		)) as HTMLTextAreaElement;
		await waitFor(() => {
			expect(preview.value).toContain(
				"Chào các bạn, lớp [IB] Vy 1-1 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰",
			);
			expect(preview.value).toContain(
				"Lesson 1: http://localhost:3000/student/classes/cl-1/sessions/2026-10-12",
			);
			expect(preview.value).toContain(
				"Lesson 2: http://localhost:3000/student/classes/cl-1/sessions/2026-10-14",
			);
			expect(preview.value).toContain(
				"Vocabulary (WEEK 7): http://localhost:3000/student/practice/vocabulary/groups/grp-w7",
			);
		});

		expect(
			(
				within(dialog).getByTestId(
					"composer-student-select",
				) as HTMLSelectElement
			).value,
		).toBe("");
		expect(
			(within(dialog).getByTestId("composer-class-select") as HTMLSelectElement)
				.disabled,
		).toBe(true);
		expect(
			within(dialog).getByTestId("composer-vocab-auto-status").textContent,
		).toContain("WEEK 7");
		expect(
			within(dialog).queryByTestId("template-composer-missing-vars"),
		).toBeNull();

		// Select "none" -> omits standalone line cleanly without triple newlines or missing warning
		const vocabSelect = within(dialog).getByTestId(
			"composer-vocab-group-select",
		);
		fireEvent.change(vocabSelect, { target: { value: "none" } });
		await waitFor(() => {
			expect(preview.value).not.toContain("Vocabulary (WEEK 7)");
			expect(preview.value).not.toContain("{{week_vocabulary}}");
			expect(preview.value).not.toContain("\n\n\n");
		});
		expect(
			within(dialog).queryByTestId("template-composer-missing-vars"),
		).toBeNull();

		// Select pending / other_org group -> warning shown, single aria-live="polite" in modal
		fireEvent.change(vocabSelect, { target: { value: "group:grp-pending" } });
		expect(
			await within(dialog).findByTestId("composer-vocab-external-warning"),
		).toBeTruthy();
		expect(dialog.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);

		fireEvent.change(vocabSelect, { target: { value: "group:grp-other" } });
		expect(
			within(dialog).getByTestId("composer-vocab-external-warning").textContent,
		).toContain("chưa được giao cho lớp");

		// Copy matches preview
		fireEvent.click(within(dialog).getByTestId("template-composer-copy-btn"));
		await waitFor(() => {
			expect(writeText).toHaveBeenCalledWith(preview.value);
		});

		// Switching classId closes weekly modal
		routerState.params = { classId: "cl-2" };
		fireEvent.click(screen.getByTestId("rerender-class-detail"));
		await screen.findByText("Class Two");
		await waitFor(() => {
			expect(screen.queryByTestId("template-composer-preview")).toBeNull();
		});
	});

	it("hides weekly header button for projected, legacy undated, and all-cancelled classes", async () => {
		// Projected class (0 lessons)
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({
						id: "cl-1",
						name: "Projected Class",
						schedule: '{"days":[0,2],"start":"19:00","end":"20:30"}',
						startDate: TODAY,
						sessionsTotal: 2,
					}),
				],
			}),
		);
		await openSessionsTab();
		expect(screen.queryByTestId("class-weekly-template-open-btn")).toBeNull();
		cleanup();

		// Legacy undated class
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({
						id: "cl-1",
						name: "Legacy Class",
						schedule: "T2 19:00",
						startDate: "01/08",
						sessionsTotal: 1,
					}),
				],
				students: [studentRow({ id: "st-1" })],
				enrollments: [enrollmentRow({ id: "en-1", studentId: "st-1" })],
				lessons: [lessonRow({ id: "leg-1", date: null })],
			}),
		);
		await openSessionsTab();
		expect(screen.queryByTestId("class-weekly-template-open-btn")).toBeNull();
		cleanup();

		// All cancelled class
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({
						id: "cl-1",
						name: "Cancelled Class",
						schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
						startDate: TODAY,
						sessionsTotal: 1,
					}),
				],
				students: [studentRow({ id: "st-1" })],
				enrollments: [enrollmentRow({ id: "en-1", studentId: "st-1" })],
				lessons: [lessonRow({ id: "can-1", date: TODAY, status: "cancelled" })],
			}),
		);
		await openSessionsTab();
		expect(screen.queryByTestId("class-weekly-template-open-btn")).toBeNull();
	});

	it("anchors weekly select to the single session week when switching from session template composer to weekly template", async () => {
		const snap = mondayClass(["st-1", "st-2"]);
		startKernelServer(snap, (req) => {
			if (req.path.startsWith("/api/message-templates")) {
				return {
					status: 200,
					body: {
						items: [
							{
								id: "tpl-recap",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Tổng kết buổi học",
								description: "",
								body: "Chào {{student_name}}, học {{session_topic}}.",
								sortOrder: 0,
								isDefault: true,
								defaultSlug: "daily-lesson-recap",
								createdAt: "",
								updatedAt: "",
							},
							{
								id: "tpl-weekly",
								orgId: "org-1",
								category: "daily_lesson",
								title: "Gửi lịch học & bài giảng cả tuần",
								description: "",
								body: "Tuần {{week_range}} · {{week_schedule}}\n{{week_lessons}}",
								sortOrder: 3,
								isDefault: true,
								defaultSlug: "daily-lesson-weekly-prep",
								createdAt: "",
								updatedAt: "",
							},
						],
						counts: { all: 2, tuition: 0, feedback: 0, daily_lesson: 2 },
					},
				};
			}
			return { status: 200, body: {} };
		});

		renderWithKernel(<ClassDetail />);
		fireEvent.click(
			await screen.findByRole("tab", { name: "Buổi học & luyện tập" }),
		);

		// Open single session from NEXT_WEEK (2026-10-19)
		openSession("19/10");
		fireEvent.click(screen.getByTestId(`session-template-open-${NEXT_WEEK}`));
		const dialog = await screen.findByRole("dialog", {
			name: "Soạn tin từ mẫu",
		});
		await screen.findByTestId("composer-template-item-tpl-weekly");
		expect(dialog.textContent).toContain("Buổi học:");

		// Switch to weekly template -> hides single session banner and anchors to NEXT_WEEK
		fireEvent.click(
			within(dialog).getByTestId("composer-template-item-tpl-weekly"),
		);
		const weekSelect = (await within(dialog).findByTestId(
			"composer-week-select",
		)) as HTMLSelectElement;
		expect(weekSelect.value).toBe(NEXT_WEEK);
		expect(dialog.textContent).not.toContain("Buổi học:");
		const preview = within(dialog).getByTestId(
			"template-composer-preview",
		) as HTMLTextAreaElement;
		expect(preview.value).toContain("19–25/10");
		expect(preview.value).toContain(`/sessions/${NEXT_WEEK}`);

		// Switch back to single session template -> restores single session banner
		fireEvent.click(
			within(dialog).getByTestId("composer-template-item-tpl-recap"),
		);
		expect(dialog.textContent).toContain("Buổi học:");
		expect(within(dialog).queryByTestId("composer-week-select")).toBeNull();
	});
});
