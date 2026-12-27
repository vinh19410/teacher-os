// @vitest-environment jsdom

import type {
	ContentOwnership,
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { useData } from "@/lib/data-store";
import {
	classRow,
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

const prompt = (part: string, title: string) =>
	({
		id: `prompt-${part}`,
		skill: "reading",
		part,
		type: "tfng",
		task: part,
		genre: "tfng",
		title,
		band: "7.0",
		source: "",
		prompt: "",
		passage: "Text",
		questions: [{ stem: "Q1", answer: "TRUE", opts: null, alts: "" }],
		status: "ready",
		createdAt: "2026-09-27T00:00:00Z",
	}) as KernelAssignmentPromptRow;

const ownedBy = (ownership: Partial<ContentOwnership>): ContentOwnership => ({
	ownerName: "Cô Hai",
	isMine: false,
	classId: "cl-1",
	shared: false,
	canEdit: true,
	...ownership,
});

/** Trang soạn mới, rồi trang sửa mở ra từ dữ liệu đang có trong bộ nhớ. */
function Pages() {
	const { data } = useData();
	const [editing, setEditing] = useState<string | null>(null);
	navigate.mockImplementation(({ params }) => setEditing(params.id));
	const test = data.assignmentTests.find((row) => row.id === editing);
	return test ? (
		<TestBuilderShell key={test.id} mode="edit" test={test} />
	) : (
		<TestBuilderShell mode="create" />
	);
}

type Part = { part: string; promptId: string };
const sentParts = (server: KernelServer) =>
	server.writes
		.filter(({ path }) => path.endsWith("/parts"))
		.map(({ body }) => (body as Part[]).map(({ promptId }) => promptId));

/** Máy chủ thật sự lưu bộ đề và part; `afterParts` làm hỏng lượt tải lại. */
const start = (afterParts: (server: KernelServer) => number) =>
	startKernelServer(
		snapshotFixture({
			assignmentPrompts: [
				prompt("p1", "Bài đọc một"),
				prompt("p2", "Bài đọc hai"),
				prompt("p3", "Bài đọc ba"),
			],
		}),
		({ method, path, body }, server) => {
			if (method === "POST" && path === "/api/assignments/tests") {
				server.snapshot.assignmentTests = [
					{
						...(body as KernelAssignmentTestRow),
						id: "at-new",
						status: "draft",
						parts: [],
					},
				];
				return { status: 201, body: { id: "at-new" } };
			}
			if (path === "/api/assignments/tests/at-new/parts") {
				const [test] = server.snapshot.assignmentTests ?? [];
				if (!test) return { status: 404 };
				test.parts = (body as Part[]).map((item, position) => ({
					...item,
					testId: "at-new",
					position,
					qStartOverride: null,
				}));
				return { status: afterParts(server), body: { id: "at-new" } };
			}
			return undefined;
		},
	);

const slotButton = (name: string, index = 0) =>
	screen.getAllByRole("button", { name })[index] as HTMLButtonElement;

async function pick(title: string, slot: number) {
	fireEvent.click(slotButton("Chọn từ ngân hàng", slot));
	fireEvent.click(
		await within(await screen.findByRole("dialog")).findByText(title),
	);
}

async function createWithTwoParts() {
	renderWithKernel(<Pages />);
	fireEvent.change(await screen.findByLabelText(/Tiêu đề/), {
		target: { value: "Bộ đề mới" },
	});
	await pick("Bài đọc một", 0);
	await pick("Bài đọc hai", 0);
	fireEvent.click(screen.getByRole("button", { name: "Tạo bộ đề" }));
	await screen.findByRole("button", { name: "Lưu thông tin" });
}

describe("trang sửa mở ra khi chưa tải lại được bộ đề vừa tạo", () => {
	it.each([
		["đã lưu nhưng không tải lại được", 200],
		["mất câu trả lời", 502],
	])(
		"%s: không lưu được gì cho tới khi có đủ part",
		async (_, status) => {
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const server = start((srv) => {
				srv.snapshotReply = () => ({ status: 503, body: {} });
				return status;
			});
			await createWithTwoParts();

			for (const button of screen.getAllByRole("button", {
				name: "Chọn từ ngân hàng",
			})) {
				expect((button as HTMLButtonElement).disabled).toBe(true);
			}
			expect(slotButton("Lưu thông tin").disabled).toBe(true);

			// Tải lại hỏng lần nữa thì vẫn khóa và vẫn thử lại được.
			fireEvent.click(slotButton("Tải lại"));
			await screen.findByText(/Không tải lại được dữ liệu/);
			expect(slotButton("Lưu thông tin").disabled).toBe(true);

			server.snapshotReply = undefined;
			fireEvent.click(slotButton("Thử tải lại"));
			await waitFor(() =>
				expect(slotButton("Lưu thông tin").disabled).toBe(false),
			);
			expect(screen.getByText("2/3 parts · 2 questions")).toBeTruthy();
			expect(sentParts(server)).toHaveLength(1);

			await pick("Bài đọc ba", 0);
			await waitFor(() =>
				expect(sentParts(server).at(-1)).toEqual([
					"prompt-p1",
					"prompt-p2",
					"prompt-p3",
				]),
			);
		},
		20_000,
	);

	it("tải lại được thì sửa ngay, không hỏi gì", async () => {
		start(() => 200);
		await createWithTwoParts();
		await waitFor(() =>
			expect(slotButton("Lưu thông tin").disabled).toBe(false),
		);
		expect(screen.getByText("2/3 parts · 2 questions")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Tải lại" })).toBeNull();
	}, 20_000);

	it("nơi khác tải lại được thì trang tự lấy đủ part rồi mới mở khóa", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const server = start((srv) => {
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return 200;
		});
		function Elsewhere() {
			const { refresh } = useData();
			return (
				<button type="button" onClick={() => void refresh()}>
					nơi khác
				</button>
			);
		}
		renderWithKernel(
			<>
				<Pages />
				<Elsewhere />
			</>,
		);
		fireEvent.change(await screen.findByLabelText(/Tiêu đề/), {
			target: { value: "Bộ đề mới" },
		});
		await pick("Bài đọc một", 0);
		await pick("Bài đọc hai", 0);
		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ đề" }));
		await screen.findByRole("button", { name: "Lưu thông tin" });
		expect(slotButton("Lưu thông tin").disabled).toBe(true);
		server.snapshotReply = undefined;
		fireEvent.click(slotButton("nơi khác"));
		await screen.findByText("2/3 parts · 2 questions");
		await waitFor(() =>
			expect(slotButton("Lưu thông tin").disabled).toBe(false),
		);
	}, 20_000);
});

describe("sửa đề ngay trong lúc soạn bộ đề mới", () => {
	const LOCKED = /Đề riêng của giáo viên khác/;
	const open = async (role: string, ownership?: ContentOwnership) => {
		startKernelServer(
			snapshotFixture({
				viewer: { role, canAccessFinance: false },
				classes: [classRow()],
				assignmentPrompts: [{ ...prompt("p1", "Bài đọc một"), ownership }],
			}),
		);
		renderWithKernel(<Pages />);
		await screen.findByLabelText(/Tiêu đề/);
		await pick("Bài đọc một", 0);
		await screen.findAllByRole("button", { name: "Gỡ khỏi test" });
	};

	it("khóa đề riêng của người khác, nói vì sao, và không ghi đáp án vào đó", async () => {
		await open("class_teacher", ownedBy({}));
		const edit = slotButton("Chỉnh sửa");
		expect(edit.disabled).toBe(true);
		const reason = document.getElementById(
			edit.getAttribute("aria-describedby") ?? "",
		);
		expect(reason?.textContent).toMatch(LOCKED);

		fireEvent.click(slotButton("Soát đáp án"));
		fireEvent.change(screen.getByLabelText("Nội dung key dán vào"), {
			target: { value: "1. FALSE" },
		});
		expect(screen.getByText(/Chỉ đối chiếu/).textContent).toContain(
			"Passage 1",
		);
		expect(screen.queryByRole("button", { name: /^Áp dụng/ })).toBeNull();
	});

	it.each([
		["đề của chính mình", "class_teacher", ownedBy({ isMine: true })],
		["đề ở ngoài trung tâm", "teacher", undefined],
		["đề đã vào kho chung", "teacher", ownedBy({ shared: true })],
	])("%s vẫn sửa được như cũ", async (_, role, ownership) => {
		await open(role, ownership);
		const edit = slotButton("Chỉnh sửa");
		expect(edit.disabled).toBe(false);
		expect(edit.hasAttribute("aria-describedby")).toBe(false);
		expect(screen.queryByText(LOCKED)).toBeNull();
	});

	it("đề kho chung của giáo viên đứng lớp vẫn không có nút sửa", async () => {
		await open("class_teacher");
		expect(screen.queryByRole("button", { name: "Chỉnh sửa" })).toBeNull();
		expect(screen.queryByText(LOCKED)).toBeNull();
	});
});
