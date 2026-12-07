// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { PublishGradeConfirmModal } from "./publish-grade-confirm-modal";

afterEach(() => {
	cleanup();
});

const PAYLOAD = {
	scores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
	feedback: "Luận điểm rõ ràng.\nCần thêm ví dụ cụ thể.",
};

describe("PublishGradeConfirmModal", () => {
	test("hiển thị tên học viên, Band tổng, 4 tiêu chí, nhận xét và số chú thích khi mở", () => {
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={false}
				studentName="Bảo Ngọc"
				title="Writing Task 2 — Technology"
				skill="writing"
				part="task2"
				payload={PAYLOAD}
				annotationCount={3}
				submitting={false}
				error={null}
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		expect(screen.getByRole("dialog")).toBeTruthy();
		expect(screen.getByText("Xác nhận gửi điểm cho học viên")).toBeTruthy();
		expect(screen.getByTestId("confirm-publish-band").textContent).toBe("6.5");
		expect(screen.getByText("Bảo Ngọc")).toBeTruthy();
		expect(screen.getByText("Writing Task 2 — Technology")).toBeTruthy();
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.getByText("Coherence & Cohesion")).toBeTruthy();
		expect(screen.getByText(/Luận điểm rõ ràng\./)).toBeTruthy();
		expect(screen.getByText("Kèm 3 chú thích trên bài viết.")).toBeTruthy();
	});

	test("khi nhận xét trống hiện placeholder rõ ràng", () => {
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={false}
				studentName="Bảo Ngọc"
				title="Speaking Part 2"
				skill="speaking"
				part="part2"
				payload={{
					scores: {
						fluency: 7,
						lexical: 7,
						grammar: 7,
						pronunciation: 7,
					},
					feedback: "   ",
				}}
				submitting={false}
				error={null}
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		expect(
			screen.getByText("Chưa có nhận xét tổng cho học viên."),
		).toBeTruthy();
		expect(screen.getByText("Pronunciation")).toBeTruthy();
	});

	test("bấm Hủy / Escape gọi onCancel; bấm Xác nhận gửi điểm gọi onConfirm", () => {
		const onCancel = vi.fn();
		const onConfirm = vi.fn();
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={false}
				studentName="Bảo Ngọc"
				title="Writing Task 2"
				skill="writing"
				part="task2"
				payload={PAYLOAD}
				submitting={false}
				error={null}
				onCancel={onCancel}
				onConfirm={onConfirm}
			/>,
		);

		fireEvent.click(screen.getByTestId("cancel-publish-grade"));
		expect(onCancel).toHaveBeenCalledTimes(1);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(onCancel).toHaveBeenCalledTimes(2);

		fireEvent.click(screen.getByTestId("confirm-publish-grade"));
		expect(onConfirm).toHaveBeenCalledTimes(1);
	});

	test("submitting=true khoá hai nút và chặn Escape / nút đóng", () => {
		const onCancel = vi.fn();
		const onConfirm = vi.fn();
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={true}
				studentName="Bảo Ngọc"
				title="Writing Task 2"
				skill="writing"
				part="task2"
				payload={PAYLOAD}
				submitting={true}
				error={null}
				onCancel={onCancel}
				onConfirm={onConfirm}
			/>,
		);

		expect(screen.getByText("Xác nhận cập nhật kết quả chấm")).toBeTruthy();
		const cancelBtn = screen.getByTestId(
			"cancel-publish-grade",
		) as HTMLButtonElement;
		const confirmBtn = screen.getByTestId(
			"confirm-publish-grade",
		) as HTMLButtonElement;
		expect(cancelBtn.disabled).toBe(true);
		expect(confirmBtn.disabled).toBe(true);
		expect(confirmBtn.textContent).toBe("Đang cập nhật…");

		fireEvent.keyDown(document, { key: "Escape" });
		fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
		fireEvent.click(confirmBtn);
		expect(onCancel).not.toHaveBeenCalled();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	test("hiển thị lỗi role=alert ngay trong hộp thoại khi gửi thất bại", () => {
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={false}
				studentName="Bảo Ngọc"
				title="Writing Task 2"
				skill="writing"
				part="task2"
				payload={PAYLOAD}
				submitting={false}
				error="Chỉ Giáo viên đứng lớp được chốt trả bài."
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		expect(screen.getByRole("alert").textContent).toBe(
			"Chỉ Giáo viên đứng lớp được chốt trả bài.",
		);
	});

	test("gradingScale='communication_100' hiển thị Điểm tổng XX/100 và badge Giao tiếp", () => {
		render(
			<PublishGradeConfirmModal
				open={true}
				isUpdate={false}
				studentName="Minh Anh"
				title="Speaking Unit 1"
				skill="speaking"
				part="part1"
				gradingScale="communication_100"
				payload={{
					scores: {
						fluency: 80,
						lexical: 85,
						grammar: 75,
						pronunciation: 80,
					},
					feedback: "Phát âm rõ ràng.",
				}}
				submitting={false}
				error={null}
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		expect(screen.getByText("Giao tiếp · Thang 100")).toBeTruthy();
		expect(screen.getByText("Điểm tổng")).toBeTruthy();
		expect(screen.getByTestId("confirm-publish-band").textContent).toBe(
			"80/100",
		);
		expect(screen.getByText("Fluency")).toBeTruthy();
		expect(screen.getByText("85/100")).toBeTruthy();
	});
});
