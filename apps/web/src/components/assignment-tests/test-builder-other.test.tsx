// @vitest-environment jsdom

import type {
	KernelAssignmentPromptRow,
	KernelAssignmentTestRow,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveAssignmentTestDraft } from "@/lib/assignment-test-draft-store";
import { useData } from "@/lib/data-store";
import {
	type KernelServer,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/lib/reauth", () => ({ reauth: vi.fn() }));

import { TestBuilderShell } from "./test-builder-shell";

afterEach(() => {
	cleanup();
	localStorage.clear();
	sessionStorage.clear();
	navigate.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const prompt = (
	id: string,
	title: string,
	skill: string,
	part: string,
	type: string,
	count: number,
	extra: Partial<KernelAssignmentPromptRow> = {},
) =>
	({
		id,
		skill,
		part,
		type,
		task: part,
		genre: type,
		title,
		band: "7.0",
		source: "",
		prompt: "Đề bài",
		passage: "",
		questions: Array.from({ length: count }, (_, index) => ({
			stem: `Câu ${index + 1}`,
			answer: "went",
			opts: null,
			alts: "",
		})),
		status: "ready",
		createdAt: "2026-09-27T00:00:00Z",
		...extra,
	}) as KernelAssignmentPromptRow;

const BANK = [
	prompt("pr-g", "Thì quá khứ", "grammar", "g1", "gap", 5),
	prompt("pr-s", "Quê hương", "speaking", "part1", "hometown", 0),
	prompt("pr-r", "Đường sắt", "reading", "p2", "tfng", 3),
];

const otherTest = (
	parts: [part: string, promptId: string][],
): KernelAssignmentTestRow => ({
	id: "at-new",
	title: "Bộ tự do",
	description: null,
	skill: "other",
	timeLimitSeconds: null,
	collection: null,
	testGroup: null,
	status: "draft",
	parts: parts.map(([part, promptId], position) => ({
		testId: "at-new",
		promptId,
		part,
		position,
		qStartOverride: null,
	})),
});

type SentPart = { part: string; promptId: string };
const sentParts = (server: KernelServer) =>
	server.writes
		.filter(({ path }) => path.endsWith("/parts"))
		.map(({ body }) =>
			(body as SentPart[]).map(({ part, promptId }) => [part, promptId]),
		);

const start = (
	tests: KernelAssignmentTestRow[] = [],
	partsStatus: () => number = () => 200,
	bank = BANK,
) =>
	startKernelServer(
		snapshotFixture({ assignmentPrompts: bank, assignmentTests: tests }),
		({ method, path, body }, server) => {
			if (method === "POST" && path === "/api/assignments/tests") {
				server.snapshot.assignmentTests = [
					{ ...otherTest([]), ...(body as KernelAssignmentTestRow) },
				];
				return { status: 201, body: { id: "at-new" } };
			}
			if (path === "/api/assignments/tests/at-new/parts") {
				const status = partsStatus();
				const [test] = server.snapshot.assignmentTests ?? [];
				if (test && status === 200) {
					test.parts = otherTest(
						(body as SentPart[]).map(({ part, promptId }) => [part, promptId]),
					).parts;
				}
				return { status, body: { id: "at-new" } };
			}
			return undefined;
		},
	);

/** Trang soạn mới, rồi trang sửa mở ra từ dữ liệu đang có trong bộ nhớ. */
function Pages() {
	const { data } = useData();
	const [editing, setEditing] = useState<string | null>(null);
	navigate.mockImplementation(({ params }) => {
		if (params) setEditing(params.id);
	});
	const test = data.assignmentTests.find((row) => row.id === editing);
	return test ? (
		<TestBuilderShell key={test.id} mode="edit" test={test} />
	) : (
		<TestBuilderShell mode="create" />
	);
}

function EditPage() {
	const { data } = useData();
	const [test] = data.assignmentTests;
	return test ? <TestBuilderShell mode="edit" test={test} /> : null;
}

const button = (name: string | RegExp, index = 0) =>
	screen.getAllByRole("button", { name })[index] as HTMLButtonElement;
const count = (name: string | RegExp) =>
	screen.queryAllByRole("button", { name }).length;

async function openOther() {
	renderWithKernel(<Pages />);
	fireEvent.change(await screen.findByLabelText("Preset"), {
		target: { value: "Other" },
	});
}

async function pick(title: string, slot = 0) {
	fireEvent.click(button("Chọn từ ngân hàng", slot));
	fireEvent.click(
		await within(await screen.findByRole("dialog")).findByText(title),
	);
}

describe("preset Other: thêm và bớt part", () => {
	it("bắt đầu với một part trống, chỉ chọn từ ngân hàng, không giới hạn giờ", async () => {
		start();
		await openOther();
		expect(count("Chọn từ ngân hàng")).toBe(1);
		expect(count("Soạn mới")).toBe(0);
		expect(count("Bỏ Part 1")).toBe(0);
		expect(
			(screen.getByLabelText(/^Time limit/) as HTMLInputElement).value,
		).toBe("");
	});

	it("thêm tới 10 part rồi khóa, mỗi lần thêm đưa focus vào part mới", async () => {
		start();
		await openOther();
		for (let index = 1; index < 10; index += 1) {
			fireEvent.click(button("Thêm part"));
			await waitFor(() =>
				expect(document.activeElement).toBe(button("Chọn từ ngân hàng", index)),
			);
		}
		expect(button("Thêm part").disabled).toBe(true);
		expect(screen.getByText(/Tối đa 10 part/)).toBeTruthy();
	}, 20_000);

	it("✕ gỡ đề trước, lần nữa mới bỏ part; nhãn đánh lại theo thứ tự", async () => {
		start();
		await openOther();
		fireEvent.click(button("Thêm part"));
		fireEvent.click(button("Thêm part"));
		await pick("Quê hương", 1);
		fireEvent.click(button("Gỡ đề khỏi Part 2"));
		expect(count("Chọn từ ngân hàng")).toBe(3);
		fireEvent.click(button("Bỏ Part 2"));
		expect(count("Chọn từ ngân hàng")).toBe(2);
		expect(count("Bỏ Part 2")).toBe(1);
		await waitFor(() =>
			expect(document.activeElement).toBe(button("Chọn từ ngân hàng", 0)),
		);
	});

	it("chọn lại preset theo kỹ năng thì trở về part cố định và thời gian mặc định", async () => {
		start();
		await openOther();
		fireEvent.change(screen.getByLabelText("Preset"), {
			target: { value: "Academic IELTS Listening" },
		});
		expect(screen.getByText("Parts (4 slot)")).toBeTruthy();
		expect(count("Thêm part")).toBe(0);
		expect(
			(screen.getByLabelText(/^Time limit/) as HTMLInputElement).value,
		).toBe("60:00");
	});
});

describe("preset Other: hộp chọn đề", () => {
	it("mọi kỹ năng, lọc theo kỹ năng, tìm không dấu, khóa đề đã dùng", async () => {
		start();
		await openOther();
		fireEvent.click(button("Chọn từ ngân hàng"));
		let dialog = within(await screen.findByRole("dialog"));
		for (const { title } of BANK) expect(dialog.getByText(title)).toBeTruthy();
		fireEvent.click(dialog.getByRole("button", { name: "Speaking" }));
		expect(dialog.queryByText("Thì quá khứ")).toBeNull();
		expect(dialog.getByText("Quê hương")).toBeTruthy();
		fireEvent.click(dialog.getByRole("button", { name: "Tất cả" }));
		fireEvent.change(dialog.getByRole("searchbox"), {
			target: { value: "duong sat" },
		});
		expect(dialog.queryByText("Quê hương")).toBeNull();
		fireEvent.click(dialog.getByText("Đường sắt"));

		fireEvent.click(button("Thêm part"));
		fireEvent.click(button("Chọn từ ngân hàng"));
		dialog = within(await screen.findByRole("dialog"));
		const used = dialog.getByText("Đường sắt").closest("button");
		expect(used?.disabled).toBe(true);
		expect(used?.textContent).toContain("Đã dùng ở Part 1");
	});

	it("chỉ hiện 50 đề đầu và nói còn bao nhiêu", async () => {
		start(
			[],
			undefined,
			Array.from({ length: 53 }, (_, index) =>
				prompt(`pr-${index}`, `Đề số ${index}`, "grammar", "g1", "gap", 1),
			),
		);
		await openOther();
		fireEvent.click(button("Chọn từ ngân hàng"));
		const dialog = within(await screen.findByRole("dialog"));
		expect(dialog.getAllByText(/^Đề số/)).toHaveLength(50);
		expect(dialog.getByText(/Còn 3 đề khác/)).toBeTruthy();
	});

	it("ngân hàng trống thì không nhắc Soạn mới", async () => {
		start([], undefined, []);
		await openOther();
		fireEvent.click(button("Chọn từ ngân hàng"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("Chưa có đề");
		expect(dialog.textContent).not.toContain("Soạn mới");
	});
});

describe("preset Other: lưu và tải lại", () => {
	it("tạo bộ trộn kỹ năng, gửi đúng thứ tự trên màn hình", async () => {
		const server = start();
		await openOther();
		fireEvent.change(screen.getByLabelText(/Tiêu đề/), {
			target: { value: "Giữa khóa" },
		});
		await pick("Thì quá khứ");
		fireEvent.click(button("Thêm part"));
		await pick("Đường sắt");
		expect(screen.getByText("2/2 parts · 8 questions")).toBeTruthy();
		// Học viên thấy mỗi phần đánh số từ 1.
		expect(screen.getByText(/Đường sắt · Câu 1–3/)).toBeTruthy();
		expect(screen.getByText(/^Reading · .+ · 3 câu$/)).toBeTruthy();
		fireEvent.click(button("Tạo bộ đề"));
		await screen.findByRole("button", { name: "Lưu thông tin" });
		expect(sentParts(server)).toEqual([
			[
				["o1", "pr-g"],
				["o2", "pr-r"],
			],
		]);
		expect(localStorage.length).toBe(0);
	});

	it("mở bộ có mã phần rời rạc: giữ thứ tự đã lưu, phần mới lấy mã còn trống", async () => {
		const server = start([
			otherTest([
				["o3", "pr-s"],
				["o1", "pr-g"],
			]),
		]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Bộ tự do");
		expect(screen.getAllByRole("button", { name: /^Gỡ đề khỏi/ }).length).toBe(
			2,
		);
		const cardOf = (name: string) =>
			button(name).closest(".border")?.parentElement?.textContent;
		expect(cardOf("Gỡ đề khỏi Part 1")).toContain("Part 1Quê hương");
		expect(cardOf("Gỡ đề khỏi Part 2")).toContain("Part 2Thì quá khứ");
		fireEvent.click(button("Thêm part"));
		await pick("Đường sắt");
		await waitFor(() =>
			expect(sentParts(server)).toEqual([
				[
					["o3", "pr-s"],
					["o1", "pr-g"],
					["o2", "pr-r"],
				],
			]),
		);
	});

	it("bộ chưa có phần nào vẫn hiện một phần trống", async () => {
		start([otherTest([])]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Bộ tự do");
		expect(count("Chọn từ ngân hàng")).toBe(1);
	});

	it("đồng bộ từ máy chủ không làm mất phần trống vừa thêm", async () => {
		const server = start([otherTest([["o1", "pr-g"]])]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Bộ tự do");
		fireEvent.click(button("Thêm part"));
		fireEvent.click(button("Thêm part"));
		vi.spyOn(console, "warn").mockImplementation(() => {});
		server.snapshotReply = () => ({ status: 503, body: {} });
		await pick("Đường sắt", 1);
		await screen.findByRole("button", { name: /ải lại$/ });
		// Một tab khác vừa gắn thêm phần.
		server.snapshot.assignmentTests = [
			otherTest([
				["o1", "pr-g"],
				["o3", "pr-r"],
				["o5", "pr-s"],
			]),
		];
		server.snapshotReply = undefined;
		fireEvent.click(button(/ải lại$/));
		await waitFor(() => expect(count(/^Gỡ đề khỏi/)).toBe(3));
		expect(count("Chọn từ ngân hàng")).toBe(1);
	}, 20_000);

	it("gắn phần thất bại thì ở lại, giữ lựa chọn, và lần lưu sau không tạo bộ thứ hai", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		let status = 400;
		const server = start([], () => status);
		await openOther();
		fireEvent.change(screen.getByLabelText(/Tiêu đề/), {
			target: { value: "Giữa khóa" },
		});
		await pick("Thì quá khứ");
		fireEvent.click(button("Tạo bộ đề"));
		await screen.findByText(/Đã tạo bộ đề nhưng chưa gắn được/);
		expect(navigate).not.toHaveBeenCalled();
		expect(count("Gỡ đề khỏi Part 1")).toBe(1);
		expect(
			(screen.getByLabelText(/^Preset/) as HTMLSelectElement).disabled,
		).toBe(true);
		status = 200;
		fireEvent.click(button("Gắn lại các part"));
		await screen.findByRole("button", { name: "Lưu thông tin" });
		expect(
			server.writes.filter(({ method }) => method === "POST"),
		).toHaveLength(1);
		expect(sentParts(server)).toHaveLength(2);
	}, 20_000);

	it.each(["tải lại dữ liệu", "tải lại trang"])(
		"tạo bộ mà mất phản hồi, %s: nhận ra bộ đã tạo, không tạo thêm",
		async (way) => {
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const server = startKernelServer(
				snapshotFixture({ assignmentPrompts: BANK, assignmentTests: [] }),
				({ method, path, body }, current) => {
					if (method === "POST" && path === "/api/assignments/tests") {
						current.snapshot.assignmentTests = [
							{ ...otherTest([]), ...(body as KernelAssignmentTestRow) },
						];
						return { status: 503, body: {} };
					}
					return path.startsWith("/api/assignments/tests/at-new")
						? { status: 200, body: { id: "at-new" } }
						: undefined;
				},
			);
			await openOther();
			fireEvent.change(screen.getByLabelText(/Tiêu đề/), {
				target: { value: "Giữa khóa" },
			});
			await pick("Thì quá khứ");
			server.snapshotReply = () => ({ status: 503, body: {} });
			fireEvent.click(button("Tạo bộ đề"));
			await screen.findByRole("button", { name: /Tải lại & kiểm tra/ });
			server.snapshotReply = undefined;
			if (way === "tải lại dữ liệu") {
				fireEvent.click(button(/Tải lại & kiểm tra/));
			} else {
				await waitFor(
					() =>
						expect(JSON.stringify({ ...localStorage })).toContain(
							"unconfirmedTitle",
						),
					{ timeout: 3000 },
				);
				cleanup();
				renderWithKernel(<Pages />);
			}
			fireEvent.click(
				await screen.findByRole("button", { name: "Gắn lại các part" }),
			);
			await waitFor(() =>
				expect(sentParts(server)).toEqual([[["o1", "pr-g"]]]),
			);
			expect(
				server.writes.filter(({ method }) => method === "POST"),
			).toHaveLength(1);
		},
		20_000,
	);
});

describe("giao bộ đề từ trang sửa", () => {
	it("khóa nút giao khi còn thay đổi chưa lưu; xóa trống một ô rồi lưu thì mở lại", async () => {
		const server = startKernelServer(
			snapshotFixture({
				assignmentPrompts: BANK,
				assignmentTests: [
					{ ...otherTest([["o1", "pr-g"]]), collection: "Đề cũ" },
				],
			}),
			({ method, body }, current) => {
				const [test] = current.snapshot.assignmentTests ?? [];
				if (method !== "PATCH" || !test) return undefined;
				const { collection } = body as { collection?: string };
				if (collection !== undefined) test.collection = collection || null;
				return { status: 200, body: { id: test.id } };
			},
		);
		const onAssign = vi.fn();
		function Page() {
			const [test] = useData().data.assignmentTests;
			return test ? (
				<TestBuilderShell mode="edit" test={test} onAssign={onAssign} />
			) : null;
		}
		renderWithKernel(<Page />);
		const give = () => button("Giao cho lớp");
		await screen.findByRole("button", { name: "Giao cho lớp" });
		expect(give().disabled).toBe(false);
		fireEvent.change(screen.getByDisplayValue("Đề cũ"), {
			target: { value: "" },
		});
		expect(give().disabled).toBe(true);
		expect(
			screen.getByText("Lưu thay đổi trước khi giao cho lớp."),
		).toBeTruthy();
		fireEvent.click(button("Lưu thông tin"));
		await waitFor(() => expect(give().disabled).toBe(false));
		expect(server.writes[0]?.body).toMatchObject({ collection: "" });
		fireEvent.click(give());
		expect(onAssign).toHaveBeenCalledTimes(1);
	});
});

describe("preset Other: bản nháp tự lưu và xem trước", () => {
	it("xem trước mở ngay trong trang, đóng lại vẫn còn nguyên các part", async () => {
		start();
		await openOther();
		await pick("Thì quá khứ");
		fireEvent.click(button("Thêm part"));
		fireEvent.click(button("Thêm part"));
		await pick("Quê hương", 1);
		fireEvent.click(button("Xem trước"));
		const preview = screen.getByRole("dialog", {
			name: "Xem trước phía học viên: Thì quá khứ",
		});
		expect(navigate).not.toHaveBeenCalled();
		const part = (name: RegExp) =>
			within(preview).getByRole<HTMLButtonElement>("button", { name });
		expect(part(/^Part 2/).disabled).toBe(true);
		fireEvent.click(part(/^Part 3/));
		screen.getByRole("dialog", { name: "Xem trước phía học viên: Quê hương" });
		fireEvent.click(part(/^Quay lại soạn/));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(count("Gỡ đề khỏi Part 1")).toBe(1);
		expect(count("Gỡ đề khỏi Part 3")).toBe(1);
	});

	it("chưa có part nào thì báo và không mở xem trước", async () => {
		start();
		await openOther();
		const error = vi.spyOn(toast, "error");
		fireEvent.click(button("Xem trước"));
		expect(error).toHaveBeenCalledWith(expect.stringContaining("Chưa có part"));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("xem trước đề đang sửa dở mà không mất chỗ sửa", async () => {
		start([otherTest([["o1", "pr-g"]])]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Thì quá khứ");
		fireEvent.click(button("Chỉnh sửa"));
		const field = screen.getByDisplayValue<HTMLInputElement>("Thì quá khứ");
		fireEvent.change(field, { target: { value: "Thì quá khứ đơn" } });
		fireEvent.click(button("Xem trước"));
		const preview = screen.getByRole("dialog", {
			name: "Xem trước phía học viên: Thì quá khứ đơn",
		});
		fireEvent.click(
			within(preview).getByRole("button", { name: "Quay lại soạn" }),
		);
		expect(screen.getByDisplayValue("Thì quá khứ đơn")).toBeTruthy();
	});

	it("sửa tên bài shadowing rồi xem trước: bản dịch từng câu vẫn còn", async () => {
		const shadowing = prompt(
			"pr-sh",
			"Ở ga",
			"listening",
			"s1",
			"shadowing",
			1,
		);
		shadowing.questions = [
			{
				stem: "Where is the station?",
				translation: "Nhà ga ở đâu?",
				answer: "",
				opts: null,
				alts: "",
				type: "shadowing",
			},
		];
		start([otherTest([["o1", "pr-sh"]])], undefined, [shadowing]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Ở ga");
		fireEvent.click(button("Chỉnh sửa"));
		fireEvent.change(screen.getByDisplayValue("Ở ga"), {
			target: { value: "Ở ga tàu" },
		});
		fireEvent.click(button("Xem trước"));
		const preview = screen.getByRole("dialog", {
			name: "Xem trước phía học viên: Ở ga tàu",
		});
		fireEvent.click(
			within(preview).getByRole("button", { name: /Nghĩa tiếng Việt/ }),
		);
		expect(preview.textContent).toContain("Nhà ga ở đâu?");
	});

	it("sửa câu hỏi rồi xem trước: hiện câu mới và phần Writing kèm theo", async () => {
		const mixed = prompt(
			"pr-mix",
			"Ngữ pháp và viết",
			"grammar",
			"g1",
			"mcq",
			1,
			{
				writing: {
					part: "task2",
					type: "discuss",
					prompt: "Write about trains.",
				},
			},
		);
		mixed.questions = [
			{
				stem: "She ___ tea.",
				answer: "A",
				opts: ["drinks", "drink"],
				alts: "",
			},
		];
		start([otherTest([["o1", "pr-mix"]])], undefined, [mixed]);
		renderWithKernel(<EditPage />);
		await screen.findByText("Ngữ pháp và viết");
		fireEvent.click(button("Chỉnh sửa"));
		fireEvent.change(screen.getByDisplayValue("She ___ tea."), {
			target: { value: "He ___ coffee." },
		});
		fireEvent.click(button("Xem trước"));
		const preview = screen.getByRole("dialog", {
			name: "Xem trước phía học viên: Ngữ pháp và viết",
		});
		expect(preview.textContent).toContain("coffee.");
		expect(preview.textContent).not.toContain("tea.");
		expect(preview.textContent).toContain("Write about trains.");
	});

	it("phần soạn mới chưa lưu vẫn xem trước được và còn nguyên khi đóng", async () => {
		start();
		renderWithKernel(<Pages />);
		fireEvent.change(await screen.findByLabelText("Preset"), {
			target: { value: "Academic IELTS Writing" },
		});
		fireEvent.click(button("Soạn mới", 1));
		const field = () =>
			document.getElementById("assignment-field-title") as HTMLInputElement;
		fireEvent.change(field(), { target: { value: "Đề đang soạn" } });
		fireEvent.click(button("Xem trước"));
		const preview = screen.getByRole("dialog", {
			name: "Xem trước phía học viên: Đề đang soạn",
		});
		expect(
			within(preview)
				.getByRole("button", { name: "Task 2" })
				.getAttribute("aria-current"),
		).toBe("true");
		fireEvent.click(
			within(preview).getByRole("button", { name: "Quay lại soạn" }),
		);
		expect(field().value).toBe("Đề đang soạn");
	});

	it("tải lại trang ngay sau khi chọn đề thì vẫn phục hồi được", async () => {
		start();
		await openOther();
		await pick("Thì quá khứ");
		fireEvent.click(button("Thêm part"));
		fireEvent.click(button("Thêm part"));
		await pick("Quê hương", 1);
		await waitFor(
			() => expect(JSON.stringify(localStorage)).toContain("pr-s"),
			{ timeout: 3000 },
		);
		cleanup();
		renderWithKernel(<Pages />);
		await screen.findByText(/Đã phục hồi bản nháp/);
		expect(count("Gỡ đề khỏi Part 1")).toBe(1);
		expect(count("Gỡ đề khỏi Part 3")).toBe(1);
		expect(count("Chọn từ ngân hàng")).toBe(1);
		fireEvent.click(button("Hủy"));
		expect(screen.getByText("Parts (3 slot)")).toBeTruthy();
	});

	it("không khôi phục đề đã bị xóa khỏi ngân hàng", async () => {
		start();
		saveAssignmentTestDraft({
			schemaVersion: 2,
			savedAt: Date.now(),
			test: {
				title: "Cũ",
				description: "",
				skill: "other",
				timeLimitSeconds: null,
				collection: "",
				testGroup: "",
			},
			slotDrafts: {},
			otherSlots: ["o2", "o1"],
			assigned: { o2: "pr-mất", o1: "pr-g" },
		});
		renderWithKernel(<Pages />);
		await screen.findByText(/Đã phục hồi bản nháp/);
		expect(count("Chọn từ ngân hàng")).toBe(1);
		expect(count("Gỡ đề khỏi Part 2")).toBe(1);
	});
});

it("preset Other: soát đáp án theo từng part vì part nào cũng đánh số từ 1", async () => {
	const server = start([
		otherTest([
			["o1", "pr-g"],
			["o2", "pr-s"],
			["o3", "pr-r"],
		]),
	]);
	vi.spyOn(window, "confirm").mockReturnValue(true);
	renderWithKernel(<EditPage />);
	await screen.findByText("Bộ tự do");
	fireEvent.click(button("Soát đáp án"));
	const keys = screen.getAllByLabelText("Nội dung key dán vào");
	// Part Speaking không có câu hỏi nên không có ô soát.
	expect(keys).toHaveLength(2);
	fireEvent.change(keys[1] as HTMLElement, { target: { value: "1. FALSE" } });
	fireEvent.click(button(/^Áp dụng 1/));
	await waitFor(() =>
		expect(
			server.writes.filter(({ path }) => path.includes("/prompts/")),
		).toHaveLength(1),
	);
	expect(server.writes.at(-1)?.path).toContain("pr-r");
});
