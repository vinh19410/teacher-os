// @vitest-environment jsdom
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	ASSIGNMENT_TEST_ERROR_CODES,
	CLASS_ASSIGNMENT_ERROR_CODES,
	CLASS_ERROR_CODES,
	PRIVATE_PROMPTS_CODE,
	RECORDING_ERROR_CODES,
	UNREADABLE_TEST_PARTS_CODE,
} from "@teacher-os/api/contracts";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dataFixture = {
	dispatch: vi.fn(),
	refresh: vi.fn(),
};
vi.mock("@/lib/data-store", () => ({
	useData: () => dataFixture,
}));

import type { KernelAction } from "@/lib/data-actions";
import { HttpError } from "@/lib/kernel-load-state";
import {
	type KernelFormSubmitState,
	useKernelFormSubmit,
} from "./use-kernel-form-submit";

const ACTION: KernelAction = { type: "check-in", lessonId: "lesson-1" };

const GENERIC_MESSAGE =
	"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.";
const CONTENT_LOCKED_MESSAGE =
	"Đề đã có học viên làm bài nên không sửa được nội dung. Bạn vẫn có thể đổi tiêu đề, band, nguồn và trạng thái. Muốn đổi nội dung, hãy tạo đề mới.";
const WRITING_LOCKED_MESSAGE =
	"Đề đã được giao hoặc đang dùng trong bộ đề nên không sửa được phần Writing. Hãy trả phần này về như cũ để lưu các thay đổi khác.";
const TEST_PARTS_LOCKED_MESSAGE =
	"Bộ đề đã có học viên làm bài nên không thể thay đổi hoặc gỡ part. Bạn vẫn có thể đổi tên, thời gian và trạng thái bộ đề. Muốn thay đổi đề, hãy tạo bộ đề mới.";

const latest: { current: KernelFormSubmitState | null } = { current: null };

function Harness() {
	const state = useKernelFormSubmit();
	latest.current = state;
	return <p data-testid="error">{state.error ?? ""}</p>;
}

function renderHarness() {
	render(<Harness />);
	return {
		async run() {
			await act(async () => {
				await latest.current?.run(ACTION);
			});
		},
	};
}

describe("useKernelFormSubmit — 409 lock messages (#630)", () => {
	beforeEach(() => {
		dataFixture.dispatch.mockReset();
		dataFixture.refresh.mockReset();
	});

	afterEach(() => {
		cleanup();
	});

	it("names the private prompts behind a refusal and reloads their state", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "refused", {
				code: PRIVATE_PROMPTS_CODE,
				privatePrompts: {
					error: "Hãy chia sẻ các đề đó trước.",
					code: PRIVATE_PROMPTS_CODE,
					privatePrompts: [
						{ id: "p-1", title: "Đề A" },
						{ id: "p-2", title: "Đề B" },
					],
				},
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(
			"Hãy chia sẻ các đề đó trước. Đề cần chia sẻ: “Đề A”, “Đề B”.",
		);
		expect(dataFixture.refresh).toHaveBeenCalledTimes(1);
	});

	it("shows the dedicated content-lock message for PROMPT_CONTENT_LOCKED and keeps failureError.code", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "locked", {
				code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(
			CONTENT_LOCKED_MESSAGE,
		);
		expect(latest.current?.error).toBe(CONTENT_LOCKED_MESSAGE);
		expect(latest.current?.failureError?.code).toBe("PROMPT_CONTENT_LOCKED");
	});

	it.each([
		["REPLACEMENT_INVALID", /không còn dùng được/, 1],
		["REPLACEMENT_LOCKED", /đã có bài làm của học viên/, 1],
		["REPLACEMENT_CONFLICT", /cùng ngày của một Self Study Plan/, 0],
		["REPLACEMENT_IN_PROGRESS", /xem lại số bản làm dở/, 0],
	] as const)(
		"explains %s when replacing a draft fails",
		async (key, message, refreshes) => {
			dataFixture.dispatch.mockResolvedValue({
				kind: "definite-failure",
				status: 409,
				error: new HttpError(409, "conflict", {
					code: ASSIGNMENT_PROMPT_ERROR_CODES[key],
				}),
			});
			const { run } = renderHarness();
			await run();
			expect(screen.getByTestId("error").textContent).toMatch(message);
			expect(dataFixture.refresh).toHaveBeenCalledTimes(refreshes);
		},
	);

	it("shows which part of the set the teacher cannot read", async () => {
		const reason =
			"Chưa giao được vì có phần đang dùng đề riêng của giáo viên khác: Phần 2 của bộ đề “Bộ A”.";
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 403,
			reason,
			error: new HttpError(403, "assign failed: 403", {
				code: UNREADABLE_TEST_PARTS_CODE,
				reason,
			}),
		});
		const { run } = renderHarness();
		await run();
		expect(screen.getByTestId("error").textContent).toBe(reason);
	});

	it("shows the dedicated writing-lock message for WRITING_SECTION_LOCKED", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "locked", {
				code: ASSIGNMENT_PROMPT_ERROR_CODES.WRITING_SECTION_LOCKED,
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(
			WRITING_LOCKED_MESSAGE,
		);
		expect(latest.current?.failureError?.code).toBe("WRITING_SECTION_LOCKED");
	});

	it("maps DELETE_REFERENCED (409) to Self Study Plan copy and refreshes kernel snapshot", async () => {
		dataFixture.refresh.mockResolvedValue(true);
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "referenced", {
				code: ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED,
			}),
		});
		const { run } = renderHarness();

		await run();

		const expectedMessage =
			"Bản nháp đang được dùng trong lớp học, bộ đề thi hoặc Self Study Plan nên không thể xóa. Dữ liệu đã được tải lại.";
		expect(screen.getByTestId("error").textContent).toBe(expectedMessage);
		expect(latest.current?.error).toBe(expectedMessage);
		expect(latest.current?.failureError?.code).toBe("PROMPT_DELETE_REFERENCED");
		expect(dataFixture.refresh).toHaveBeenCalledTimes(1);
	});

	it("shows the dedicated test-parts-lock message for TEST_PARTS_LOCKED (#633)", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "locked", {
				code: ASSIGNMENT_TEST_ERROR_CODES.PARTS_LOCKED,
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(
			TEST_PARTS_LOCKED_MESSAGE,
		);
		expect(latest.current?.error).toBe(TEST_PARTS_LOCKED_MESSAGE);
		expect(latest.current?.failureError?.code).toBe("TEST_PARTS_LOCKED");
	});

	it("keeps the generic message for a non-Http definite failure", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 400,
			error: new Error("boom"),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(GENERIC_MESSAGE);
		expect(latest.current?.failureError).toBeUndefined();
	});

	it("keeps the generic message for an HttpError without a lock code (500)", async () => {
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 500,
			error: new HttpError(500, "server exploded"),
		});
		const { run } = renderHarness();

		await run();

		expect(screen.getByTestId("error").textContent).toBe(GENERIC_MESSAGE);
		expect(latest.current?.failureError?.code).toBeUndefined();
	});

	it("clears the error on a refreshed result", async () => {
		dataFixture.dispatch
			.mockResolvedValueOnce({
				kind: "definite-failure",
				status: 409,
				error: new HttpError(409, "locked", {
					code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
				}),
			})
			.mockResolvedValueOnce({ kind: "refreshed" });
		const { run } = renderHarness();

		await run();
		expect(latest.current?.error).toBe(CONTENT_LOCKED_MESSAGE);

		await run();
		expect(latest.current?.error).toBeUndefined();
		expect(latest.current?.failureError).toBeUndefined();
		expect(screen.getByTestId("error").textContent).toBe("");
	});

	it("maps CLASS_PAUSED (409) to Vietnamese copy and refreshes kernel snapshot (#694)", async () => {
		dataFixture.refresh.mockResolvedValue(true);
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "paused", {
				code: CLASS_ERROR_CODES.CLASS_PAUSED,
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(latest.current?.failureError?.code).toBe(
			CLASS_ERROR_CODES.CLASS_PAUSED,
		);
		expect(latest.current?.error).toContain("tạm dừng");
		expect(dataFixture.refresh).toHaveBeenCalledTimes(1);
	});

	it("maps RECORDING_LOCKED (409) to Vietnamese copy and refreshes kernel snapshot", async () => {
		dataFixture.refresh.mockResolvedValue(true);
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "recording locked", {
				code: RECORDING_ERROR_CODES.LOCKED,
			}),
		});
		const { run } = renderHarness();

		await run();

		expect(latest.current?.failureError?.code).toBe(
			RECORDING_ERROR_CODES.LOCKED,
		);
		expect(latest.current?.error).toContain("video recording");
		expect(dataFixture.refresh).toHaveBeenCalledTimes(1);
	});

	it("maps PROMPT_OPTION_BANK_INVALID (400) to Vietnamese copy and refreshes kernel snapshot", async () => {
		dataFixture.refresh.mockResolvedValue(true);
		dataFixture.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 400,
			error: new HttpError(400, "prompt option bank incomplete", {
				code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
			}),
		});
		const { run } = renderHarness();

		await run();

		const expectedMessage =
			"Đề đang thiếu hoặc không đủ ngân hàng lựa chọn — hãy mở chỉnh sửa đề trước khi giao.";
		expect(screen.getByTestId("error").textContent).toBe(expectedMessage);
		expect(latest.current?.error).toBe(expectedMessage);
		expect(latest.current?.failureError?.code).toBe(
			CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
		);
		expect(dataFixture.refresh).toHaveBeenCalledTimes(1);
	});
});
