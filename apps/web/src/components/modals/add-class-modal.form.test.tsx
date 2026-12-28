// @vitest-environment jsdom

import { formatViDateDisplay } from "@teacher-os/api/vietnam-date";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	formatDateInputValue,
	getTomorrowDateInputValue,
} from "@/lib/date-input";
import { itFollowsTheKernelFormContract } from "@/test/kernel-form-contract";
import {
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	storedClassRow,
	syllabusRow,
} from "@/test/kernel-harness";
import { AddClassModal } from "./add-class-modal";

const lesson = (id: string) => ({
	id,
	title: id,
	objectives: "",
	materials: "",
	kind: "lesson" as const,
	status: "upcoming" as const,
});

const withTemplate = () =>
	snapshotFixture({
		syllabi: [
			syllabusRow({
				id: "sy-t",
				name: "Speaking Booster",
				skills: ["Speaking", "Listening"],
				modules: [
					{
						id: "m-1",
						title: "M1",
						description: "",
						lessons: [lesson("a"), lesson("b"), lesson("c")],
					},
				],
			}),
		],
	});

function fillMinimum(dialog: HTMLElement) {
	fireEvent.change(within(dialog).getByLabelText(/Tên lớp/), {
		target: { value: "  Writing tối  " },
	});
	fireEvent.click(within(dialog).getByRole("button", { name: "Writing" }));
	fireEvent.click(within(dialog).getByRole("button", { name: "T2" }));
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("AddClassModal", () => {
	itFollowsTheKernelFormContract({
		snapshot: withTemplate,
		render: (onClose) => <AddClassModal open onClose={onClose} />,
		fill: fillMinimum,
		submit: "Tạo lớp",
		expectedWrite: {
			path: "/api/classes",
			body: {
				name: "Writing tối",
				skills: ["Writing"],
				templateId: "",
				schedule: { days: [0], start: "19:00", end: "20:30" },
				startDate: getTomorrowDateInputValue(),
			},
		},
	});

	async function open() {
		const server = startKernelServer(withTemplate());
		renderWithKernel(<AddClassModal open onClose={() => {}} />);
		const dialog = await screen.findByRole("dialog");
		return { server, dialog };
	}

	it("flags every required field on an empty submit (#965)", async () => {
		const { server, dialog } = await open();
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		const alerts = within(dialog).getAllByRole("alert");
		const text = alerts.map((node) => node.textContent ?? "").join("\n");
		expect(text).toContain("Vui lòng nhập tên lớp.");
		expect(text).toContain("Chọn ít nhất một kỹ năng.");
		expect(text).toContain("Chọn ít nhất một ngày học.");
		expect(server.writes).toEqual([]);

		// ChipMulti renders valid WAI-ARIA group without invalid div attributes.
		const groups = within(dialog).getAllByRole("group");
		for (const group of groups) {
			expect(group.hasAttribute("required")).toBe(false);
			expect(group.hasAttribute("aria-required")).toBe(false);
			expect(group.hasAttribute("aria-invalid")).toBe(false);
		}
	});

	it("ignores hidden total validation when switching back to manual class (#965)", async () => {
		const server = startKernelServer(
			snapshotFixture({
				syllabi: [
					syllabusRow({
						id: "sy-empty",
						name: "Empty Template",
						skills: [],
						modules: [],
					}),
				],
			}),
		);
		renderWithKernel(<AddClassModal open onClose={() => {}} />);
		const dialog = await screen.findByRole("dialog");
		fillMinimum(dialog);
		fireEvent.change(within(dialog).getByLabelText("Mẫu giáo trình"), {
			target: { value: "sy-empty" },
		});
		fireEvent.change(within(dialog).getByLabelText("Tổng số buổi"), {
			target: { value: "0" },
		});
		fireEvent.change(within(dialog).getByLabelText("Mẫu giáo trình"), {
			target: { value: "" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0].body).toMatchObject({
			schedulingMode: "manual",
			sessionsTotal: 12,
		});
	});

	it("clears field errors when closed and reopened (#965)", async () => {
		startKernelServer(withTemplate());
		renderWithKernel(<Reopenable />);
		fireEvent.click(await screen.findByRole("button", { name: "open" }));
		let dialog = screen.getByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		expect(within(dialog).getAllByRole("alert").length).toBeGreaterThan(0);

		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));
		expect(screen.queryByRole("dialog")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "open" }));
		dialog = screen.getByRole("dialog");
		expect(within(dialog).queryAllByRole("alert")).toEqual([]);
	});

	it("starts tomorrow by default and never offers a past start date", async () => {
		const { dialog } = await open();
		const date = within(dialog).getByLabelText(
			"Ngày bắt đầu",
		) as HTMLInputElement;
		expect(date.type).toBe("text");
		expect(date.value).toBe(formatViDateDisplay(getTomorrowDateInputValue()));
		expect(date.placeholder).toBe("dd/mm/yyyy");
	});

	it("refuses a start date of today before writing", async () => {
		const { server, dialog } = await open();
		fillMinimum(dialog);
		fireEvent.change(within(dialog).getByLabelText("Ngày bắt đầu"), {
			target: { value: formatViDateDisplay(formatDateInputValue(new Date())) },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		expect((await within(dialog).findByRole("alert")).textContent).toBe(
			"Vui lòng chọn ngày bắt đầu sau hôm nay.",
		);
		expect(server.writes).toEqual([]);
	});

	it("takes skills and session count from the chosen template and locks them", async () => {
		const { server, dialog } = await open();
		fireEvent.change(within(dialog).getByLabelText(/Tên lớp/), {
			target: { value: "Speaking sáng" },
		});
		fireEvent.change(within(dialog).getByLabelText("Mẫu giáo trình"), {
			target: { value: "sy-t" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "T2" }));

		const total = within(dialog).getByLabelText(
			"Tổng số buổi",
		) as HTMLInputElement;
		expect(total.value).toBe("3");
		expect(total.disabled).toBe(true);
		const speaking = within(dialog).getByRole("button", { name: "Speaking" });
		expect(speaking.getAttribute("aria-pressed")).toBe("true");
		expect((speaking as HTMLButtonElement).disabled).toBe(true);

		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0].body).toMatchObject({
			templateId: "sy-t",
			skills: ["Speaking", "Listening"],
			sessionsTotal: 3,
		});
	});

	it("opens blank again after a class was created", async () => {
		startKernelServer(withTemplate());
		renderWithKernel(<Reopenable />);
		fireEvent.click(await screen.findByRole("button", { name: "open" }));
		let dialog = screen.getByRole("dialog");
		fillMinimum(dialog);
		fireEvent.change(within(dialog).getByLabelText("Mẫu giáo trình"), {
			target: { value: "sy-t" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(screen.getByRole("button", { name: "open" }));
		dialog = screen.getByRole("dialog");
		expect(
			(within(dialog).getByLabelText(/Tên lớp/) as HTMLInputElement).value,
		).toBe("");
		expect(
			(within(dialog).getByLabelText("Mẫu giáo trình") as HTMLSelectElement)
				.value,
		).toBe("");
	});

	it("rejects invalid date/time text and clears stale invalid flags on close/reopen or start-time change", async () => {
		const server = startKernelServer(withTemplate());
		renderWithKernel(<Reopenable />);
		fireEvent.click(await screen.findByRole("button", { name: "open" }));
		let dialog = screen.getByRole("dialog");
		fillMinimum(dialog);

		// Invalid endTime is rejected
		fireEvent.change(within(dialog).getByLabelText("Giờ kết thúc"), {
			target: { value: "99:99" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		expect((await within(dialog).findByRole("alert")).textContent).toBe(
			"Nhập giờ bắt đầu và giờ kết thúc theo định dạng 24 giờ (HH:mm).",
		);

		// Changing startTime while endTime was not validly touched resets endTime & clears endTimeInvalid
		fireEvent.change(within(dialog).getByLabelText("Giờ bắt đầu"), {
			target: { value: "18:00" },
		});
		expect(
			(within(dialog).getByLabelText("Giờ kết thúc") as HTMLInputElement).value,
		).toBe("19:30");

		// Invalid startDate, then close & reopen: stale invalid flag must clear
		fireEvent.change(within(dialog).getByLabelText("Ngày bắt đầu"), {
			target: { value: "31/02/2026" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		expect((await within(dialog).findByRole("alert")).textContent).toBe(
			"Vui lòng chọn ngày bắt đầu sau hôm nay.",
		);
		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(screen.getByRole("button", { name: "open" }));
		dialog = screen.getByRole("dialog");
		expect(
			(within(dialog).getByLabelText("Ngày bắt đầu") as HTMLInputElement).value,
		).toBe(formatViDateDisplay(getTomorrowDateInputValue()));
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));
		await waitFor(() => expect(server.writes).toHaveLength(1));
	});

	describe("when the answer to the write is lost", () => {
		/** Gửi lớp, máy chủ để lại `classes` rồi rớt câu trả lời; bấm tải lại. */
		async function reload(
			classes: (
				stored: ReturnType<typeof storedClassRow>,
			) => ReturnType<typeof storedClassRow>[],
		) {
			startKernelServer(withTemplate(), (req, server) => {
				if (req.path !== "/api/classes") return undefined;
				server.snapshot = {
					...server.snapshot,
					classes: classes(storedClassRow("c-1", req.body)),
				};
				return { status: 502, body: {} };
			});
			renderWithKernel(<Reopenable />);
			fireEvent.click(await screen.findByRole("button", { name: "open" }));
			fillMinimum(screen.getByRole("dialog"));
			fireEvent.change(screen.getByLabelText("Mẫu giáo trình"), {
				target: { value: "sy-t" },
			});
			fireEvent.click(screen.getByRole("button", { name: "Tạo lớp" }));
			fireEvent.click(await screen.findByRole("button", { name: /Tải lại/ }));
		}
		const closed = () =>
			waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		it("closes without a question when the class is there or nothing is", async () => {
			await reload((stored) => [stored]);
			await closed();
			cleanup();
			await reload(() => []);
			await closed();
			cleanup();
			// Lớp trùng tên của tab khác không che mất lớp vừa tạo.
			await reload((stored) => [
				{ ...stored, id: "other", type: "communication" },
				stored,
			]);
			await closed();
		});

		it.each([
			["another type", { type: "communication" as const }],
			["another schedule", { schedule: "T3 19:00" }],
			["another start date", { startDate: "2020-01-01" }],
			["another length", { sessionsTotal: 40 }],
		])("shows a class with %s and waits for the answer", async (_why, diff) => {
			await reload((stored) => [{ ...stored, ...diff }]);
			fireEvent.click(
				await screen.findByRole("button", { name: /Đúng là lớp này/ }),
			);
			await closed();
		});
	});

	it("hides Trình độ for communication classes, preserves level across toggle back to IELTS, and submits empty level for communication", async () => {
		const { server, dialog } = await open();
		const levelSelect = within(dialog).getByLabelText(
			"Trình độ",
		) as HTMLSelectElement;
		fireEvent.change(levelSelect, { target: { value: "Band 6.5" } });
		expect(levelSelect.value).toBe("Band 6.5");

		fireEvent.click(within(dialog).getByRole("button", { name: "Giao tiếp" }));
		expect(within(dialog).queryByLabelText("Trình độ")).toBeNull();
		expect(within(dialog).getByLabelText("Hình thức")).toBeTruthy();

		// Toggling back to IELTS preserves the selected level.
		fireEvent.click(within(dialog).getByRole("button", { name: "IELTS" }));
		expect(
			(within(dialog).getByLabelText("Trình độ") as HTMLSelectElement).value,
		).toBe("Band 6.5");

		// Switch to communication and submit -> level must be "".
		fireEvent.click(within(dialog).getByRole("button", { name: "Giao tiếp" }));
		fireEvent.change(within(dialog).getByLabelText(/Tên lớp/), {
			target: { value: "Giao tiếp tối" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "T2" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo lớp" }));

		await waitFor(() => expect(server.writes).toHaveLength(1));
		expect(server.writes[0].body).toMatchObject({
			name: "Giao tiếp tối",
			type: "communication",
			level: "",
			skills: [],
		});
	});
});

/** The modal stays mounted like on /classes; only `open` toggles. */
function Reopenable() {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				open
			</button>
			<AddClassModal open={open} onClose={() => setOpen(false)} />
		</>
	);
}
