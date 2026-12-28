// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	CLASS_SCOPE_FORBIDDEN_CODE,
	PRIVATE_PROMPTS_CODE,
	type StudyPackDetailView,
	type StudyPackSummaryView,
	WRITE_LOCKED_ERROR,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTENT_FORBIDDEN_MESSAGE } from "@/lib/content-ownership";
import { WRITE_LOCKED_MESSAGE } from "@/lib/write-lock";
import { StudyPackEditorModal } from "./study-pack-editor-modal";

const mockUpdateStudyPack = vi.fn();
const mockCreateStudyPack = vi.fn();
const mockFetchStudyPackDetail = vi.fn();

vi.mock("@/lib/repos/study-pack", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/study-pack")>();
	return {
		...actual,
		updateStudyPack: (...args: unknown[]) => mockUpdateStudyPack(...args),
		createStudyPack: (...args: unknown[]) => mockCreateStudyPack(...args),
		fetchStudyPackDetail: (...args: unknown[]) =>
			mockFetchStudyPackDetail(...args),
		studyPackDetailQueryOptions: (packId: string) => ({
			queryKey: actual.studyPackDetailQueryKey(packId),
			queryFn: () => mockFetchStudyPackDetail(packId),
			staleTime: actual.STUDY_PACK_STALE_TIME_MS,
		}),
	};
});

function createEditorTestClient() {
	return new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
}

function renderModal(ui: ReactNode, client = createEditorTestClient()) {
	return {
		client,
		...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
	};
}

const mockStore = vi.hoisted(() => ({
	data: {
		assignmentPrompts: [
			{
				id: "prompt-1",
				title: "Reading: Urban Trees",
				skill: "reading",
				status: "ready",
				writing: null,
			},
		],
	},
}));

vi.mock("@/lib/data-store", () => ({
	useData: () => mockStore,
}));

const editingPack: StudyPackDetailView = {
	id: "pack-1",
	orgId: "org-1",
	scope: "org",
	sourcePackId: null,
	title: "Bộ đề gốc",
	description: "Mô tả gốc",
	level: "B2",
	status: "ready",
	dayCount: 1,
	itemCount: 1,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
	items: [
		{
			id: "item-1",
			dayIndex: 2,
			position: 0,
			sourceKind: "org_prompt",
			sourceId: "prompt-1",
			title: "Reading: Urban Trees",
			skill: "reading",
			part: "p1",
			type: "mcq",
			level: "B2",
			status: "ready",
			note: "",
		},
	],
};

beforeEach(() => {
	mockUpdateStudyPack.mockReset();
	mockCreateStudyPack.mockReset();
	mockFetchStudyPackDetail.mockReset();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("StudyPackEditorModal (#720)", () => {
	it("allows clearing day input and entering multi-digit day without losing focus, and preserves unsaved edits across prop rerenders", async () => {
		mockUpdateStudyPack.mockResolvedValue({
			pack: { ...editingPack, title: "Bộ đề đã sửa" },
		});
		const onSaved = vi.fn();

		const editorClient = createEditorTestClient();
		const { rerender } = renderModal(
			<StudyPackEditorModal
				open={true}
				onClose={vi.fn()}
				editingPack={editingPack}
				onSaved={onSaved}
			/>,
			editorClient,
		);

		const titleInput = screen.getByLabelText(
			/Tiêu đề Self Study Plan/,
		) as HTMLInputElement;
		fireEvent.change(titleInput, { target: { value: "Bộ đề chưa lưu" } });

		// Rerender with a new object identity for the same pack ID: unsaved title must survive
		rerender(
			<QueryClientProvider client={editorClient}>
				<StudyPackEditorModal
					open={true}
					onClose={vi.fn()}
					editingPack={{ ...editingPack }}
					onSaved={onSaved}
				/>
			</QueryClientProvider>,
		);
		expect(
			(screen.getByLabelText(/Tiêu đề Self Study Plan/) as HTMLInputElement)
				.value,
		).toBe("Bộ đề chưa lưu");

		const dayInput = screen.getByLabelText(
			"Ngày học cho Reading: Urban Trees",
		) as HTMLInputElement;
		dayInput.focus();
		expect(document.activeElement).toBe(dayInput);

		// Clearing to empty string must NOT jump focus or show premature day error
		fireEvent.change(dayInput, { target: { value: "" } });
		expect(dayInput.value).toBe("");
		expect(document.activeElement).toBe(dayInput);

		fireEvent.change(dayInput, { target: { value: "12" } });
		expect(dayInput.value).toBe("12");
		expect(document.activeElement).toBe(dayInput);

		fireEvent.blur(dayInput);
		fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

		await waitFor(() => {
			expect(mockUpdateStudyPack).toHaveBeenCalledWith("pack-1", {
				title: "Bộ đề chưa lưu",
				description: "Mô tả gốc",
				level: "B2",
				status: "ready",
				items: [
					{
						dayIndex: 12,
						sourceKind: "org_prompt",
						sourceId: "prompt-1",
						note: "",
					},
				],
			});
		});
	});

	it("reuses warm study-pack-detail cache without calling fetchStudyPackDetail when editing from summary", async () => {
		const client = createEditorTestClient();
		await client.fetchQuery({
			queryKey: ["study-pack-detail", "pack-1"],
			queryFn: async () => ({ pack: editingPack }),
			staleTime: 60_000,
		});

		const summaryPack: StudyPackSummaryView = {
			id: editingPack.id,
			orgId: editingPack.orgId,
			scope: editingPack.scope,
			sourcePackId: editingPack.sourcePackId,
			title: editingPack.title,
			description: editingPack.description,
			level: editingPack.level,
			status: editingPack.status,
			dayCount: editingPack.dayCount,
			itemCount: editingPack.itemCount,
			createdAt: editingPack.createdAt,
			updatedAt: editingPack.updatedAt,
		};

		renderModal(
			<StudyPackEditorModal
				open={true}
				onClose={vi.fn()}
				editingPack={summaryPack}
				onSaved={vi.fn()}
			/>,
			client,
		);

		expect(
			(screen.getByLabelText(/Tiêu đề Self Study Plan/) as HTMLInputElement)
				.value,
		).toBe("Bộ đề gốc");
		expect(
			(
				screen.getByLabelText(
					"Ngày học cho Reading: Urban Trees",
				) as HTMLInputElement
			).value,
		).toBe("2");
		expect(mockFetchStudyPackDetail).not.toHaveBeenCalled();
	});

	it("names the private prompts the center must share before saving the plan", async () => {
		// Đi qua lớp gọi API thật để kiểm tra cả bước đọc thân lỗi.
		const { updateStudyPack } = await vi.importActual<
			typeof import("@/lib/repos/study-pack")
		>("@/lib/repos/study-pack");
		mockUpdateStudyPack.mockImplementation(updateStudyPack);
		vi.stubGlobal("fetch", async () =>
			Response.json(
				{
					error: "Hãy chia sẻ các đề đó trước.",
					code: PRIVATE_PROMPTS_CODE,
					privatePrompts: [{ id: "prompt-1", title: "Reading: Urban Trees" }],
				},
				{ status: 409 },
			),
		);
		const onClose = vi.fn();
		renderModal(
			<StudyPackEditorModal
				open={true}
				onClose={onClose}
				editingPack={editingPack}
				onSaved={vi.fn()}
			/>,
		);
		fireEvent.submit(
			screen
				.getByLabelText(/^Tiêu đề Self Study Plan/)
				.closest("form") as HTMLFormElement,
		);
		expect(
			await screen.findByText(
				"Hãy chia sẻ các đề đó trước. Đề cần chia sẻ: “Reading: Urban Trees”.",
			),
		).toBeTruthy();
		expect(onClose).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	const refuseSave = async (status: number, body: object) => {
		const { updateStudyPack } = await vi.importActual<
			typeof import("@/lib/repos/study-pack")
		>("@/lib/repos/study-pack");
		mockUpdateStudyPack.mockImplementation(updateStudyPack);
		vi.stubGlobal("fetch", async () => Response.json(body, { status }));
		renderModal(
			<StudyPackEditorModal
				open={true}
				onClose={vi.fn()}
				editingPack={editingPack}
				onSaved={vi.fn()}
			/>,
		);
		const title = screen.getByLabelText<HTMLInputElement>(
			/^Tiêu đề Self Study Plan/,
		);
		fireEvent.change(title, { target: { value: "Tên tôi vừa gõ" } });
		fireEvent.submit(title.closest("form") as HTMLFormElement);
		return title;
	};
	const forbidden = { error: "forbidden", code: CLASS_SCOPE_FORBIDDEN_CODE };

	it("says that the plan was put into the common bank while it was being edited", async () => {
		mockFetchStudyPackDetail.mockResolvedValue({
			pack: {
				...editingPack,
				ownership: {
					classId: null,
					isMine: true,
					ownerName: "Giáo viên A",
					shared: true,
					canEdit: false,
				},
			},
		});
		const title = await refuseSave(403, forbidden);
		expect(
			await screen.findByText(/vừa được đưa vào kho chung.*nhân bản/),
		).toBeTruthy();
		expect(title.value).toBe("Tên tôi vừa gõ");
	});

	it("says that the right to edit is gone when the plan is not in the common bank", async () => {
		mockFetchStudyPackDetail.mockRejectedValue(new Error("offline"));
		await refuseSave(403, forbidden);
		expect(await screen.findByText(CONTENT_FORBIDDEN_MESSAGE)).toBeTruthy();
	});

	it("says that the account is locked instead of blaming the data", async () => {
		await refuseSave(423, WRITE_LOCKED_ERROR);
		expect(await screen.findByText(WRITE_LOCKED_MESSAGE)).toBeTruthy();
		expect(mockFetchStudyPackDetail).not.toHaveBeenCalled();
	});
});
