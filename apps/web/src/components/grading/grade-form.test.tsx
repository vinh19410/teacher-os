// @vitest-environment jsdom
import {
	AI_GRADING_CONFLICT_CODE,
	type QuizAttemptGrade,
	type QuizGradeInput,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { writeGradingBackup } from "@/hooks/use-grading-auto-save";
import { HttpError } from "@/lib/kernel-load-state";

vi.mock("@tanstack/react-router", () => ({
	useBlocker: vi.fn(),
}));

import { GradeForm } from "./grade-form";

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
});

function sliderFor(criterion: string): HTMLInputElement {
	return document.getElementById(`grade-${criterion}`) as HTMLInputElement;
}

function choose(scores: Record<string, string>) {
	for (const [key, value] of Object.entries(scores)) {
		fireEvent.change(sliderFor(key), { target: { value } });
	}
}

describe("GradeForm (#319)", () => {
	test("Writing task1 hiện Task Achievement, task2 hiện Task Response", () => {
		render(
			<GradeForm
				skill="writing"
				part="task1"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByText("Task Achievement")).toBeTruthy();
		expect(screen.getByText("Coherence & Cohesion")).toBeTruthy();
		cleanup();

		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByText("Task Response")).toBeTruthy();
	});

	test("Speaking hiện Pronunciation và không có nhãn Writing", () => {
		render(
			<GradeForm
				skill="speaking"
				part="part2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByText("Pronunciation")).toBeTruthy();
		expect(screen.queryByText("Task Response")).toBeNull();
		expect(screen.queryByText("Task Achievement")).toBeNull();
	});

	test("Mỗi tiêu chí là range 0–9 bước 0.5 (#331)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		for (const key of ["task", "coherence", "lexical", "grammar"]) {
			const slider = sliderFor(key);
			expect(slider.tagName).toBe("INPUT");
			expect(slider.type).toBe("range");
			expect(slider.min).toBe("0");
			expect(slider.max).toBe("9");
			expect(slider.step).toBe("0.5");
		}
	});

	test("Chưa chấm: thanh mờ, aria-valuetext Chưa chấm, Lưu disable", () => {
		const onOverallChange = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onOverallChange={onOverallChange}
			/>,
		);
		for (const key of ["task", "coherence", "lexical", "grammar"]) {
			const slider = sliderFor(key);
			expect(slider.getAttribute("aria-valuetext")).toBe("Chưa chấm");
			expect(slider.getAttribute("data-unset")).toBe("true");
		}
		expect(onOverallChange).toHaveBeenCalledWith("—");
		expect(
			(screen.getByRole("button", { name: "Gửi điểm" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	test("Bấm vị trí placeholder khi chưa chọn vẫn ghi 4.5 (#331)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		fireEvent.pointerUp(sliderFor("task"));
		expect(sliderFor("task").getAttribute("aria-valuetext")).toBe("4.5");
		expect(sliderFor("task").getAttribute("data-unset")).toBeNull();
	});

	test("Đổi slider cập nhật aria-valuetext theo formatBand (#331)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		fireEvent.change(sliderFor("task"), { target: { value: "6" } });
		expect(sliderFor("task").getAttribute("aria-valuetext")).toBe("6.0");
		expect(sliderFor("task").getAttribute("data-unset")).toBeNull();
	});

	test("Ban đầu nút Lưu disable và band tổng là —", () => {
		const onOverallChange = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onOverallChange={onOverallChange}
			/>,
		);
		const save = screen.getByRole("button", { name: "Gửi điểm" });
		expect((save as HTMLButtonElement).disabled).toBe(true);
		expect(onOverallChange).toHaveBeenCalledWith("—");
	});

	test("Đủ 4 tiêu chí: band 6.5 live và nút enable", () => {
		const onOverallChange = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onOverallChange={onOverallChange}
			/>,
		);
		choose({ task: "6", coherence: "6.5", lexical: "6", grammar: "6.5" });
		expect(onOverallChange).toHaveBeenLastCalledWith("6.5");
		const save = screen.getByRole("button", { name: "Gửi điểm" });
		expect((save as HTMLButtonElement).disabled).toBe(false);
	});

	test("Submit gọi onSave đúng payload", () => {
		const onSave = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
			/>,
		);
		choose({ task: "6", coherence: "6.5", lexical: "6", grammar: "6.5" });
		fireEvent.click(screen.getByRole("button", { name: "Gửi điểm" }));
		expect(onSave).toHaveBeenCalledTimes(1);
		expect(onSave).toHaveBeenCalledWith({
			scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6.5 },
			feedback: "",
		} satisfies QuizGradeInput);
	});

	test("Đã chấm: form điền sẵn điểm, nhận xét và band", () => {
		const initial: QuizAttemptGrade = {
			scores: { fluency: 7, lexical: 7, grammar: 7, pronunciation: 8 },
			band: 7.5,
			feedback: "Tốt",
			gradedAt: "2026-10-05T00:00:00.000Z",
		};
		const onOverallChange = vi.fn();
		render(
			<GradeForm
				skill="speaking"
				part="part2"
				initial={initial}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onOverallChange={onOverallChange}
			/>,
		);
		expect(sliderFor("fluency").value).toBe("7");
		expect(sliderFor("pronunciation").value).toBe("8");
		expect(onOverallChange).toHaveBeenCalledWith("7.5");
		expect(
			(document.getElementById("grade-feedback") as HTMLTextAreaElement).value,
		).toBe("Tốt");
		const save = screen.getByRole("button", { name: "Gửi điểm" });
		expect((save as HTMLButtonElement).disabled).toBe(false);
	});

	test("Lỗi lưu hiện role alert", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error="Không lưu được điểm. Thử lại."
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByRole("alert").textContent).toBe(
			"Không lưu được điểm. Thử lại.",
		);
		expect(
			(document.getElementById("grade-feedback") as HTMLTextAreaElement)
				.disabled,
		).toBe(false);
		expect(sliderFor("task").disabled).toBe(false);
	});

	test("saving=true đổi nhãn nút và giữ disable", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByRole("button", { name: "Đang gửi điểm…" })).toBeTruthy();
	});

	test("TOS-33: TA (canPublish=false) khóa nút Gửi điểm kèm tooltip nhưng vẫn Lưu nháp dang dở được", () => {
		const onSave = vi.fn();
		const onSaveDraft = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={{
					scores: { task: 6 },
					band: 0,
					feedback: "Nháp",
					gradedAt: "",
				}}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
				canPublish={false}
				onSaveDraft={onSaveDraft}
			/>,
		);
		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		const draftBtn = screen.getByTestId("save-draft") as HTMLButtonElement;
		expect(publishBtn.disabled).toBe(true);
		expect(publishBtn.getAttribute("title")).toBe(
			"Chỉ Giáo viên đứng lớp được chốt trả bài",
		);
		expect(draftBtn.disabled).toBe(false);
		fireEvent.click(draftBtn);
		expect(onSaveDraft).toHaveBeenCalledWith({
			scores: { task: 6 },
			feedback: "Nháp",
		});
		fireEvent.click(publishBtn);
		expect(onSave).not.toHaveBeenCalled();
	});

	test("saving=true khóa inputs (feedback textarea, sliders) và bật aria-busy trên form (#615)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={{
					scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6 },
					band: 6.5,
					feedback: "Ban đầu",
					gradedAt: "",
				}}
				saving={true}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		const feedback = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		expect(feedback.disabled).toBe(true);
		for (const key of ["task", "coherence", "lexical", "grammar"]) {
			expect(sliderFor(key).disabled).toBe(true);
		}
		const form = screen.getByTestId("grade-form");
		expect(form.getAttribute("aria-busy")).toBe("true");
	});

	test("savingDraft=true khóa inputs và disable nút Gửi điểm (#615)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={{
					scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6 },
					band: 6.5,
					feedback: "Ban đầu",
					gradedAt: "",
				}}
				saving={false}
				savingDraft={true}
				canPublish={true}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onSaveDraft={() => {}}
			/>,
		);
		const feedback = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		expect(feedback.disabled).toBe(true);
		for (const key of ["task", "coherence", "lexical", "grammar"]) {
			expect(sliderFor(key).disabled).toBe(true);
		}
		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		expect(publishBtn.disabled).toBe(true);
		const form = screen.getByTestId("grade-form");
		expect(form.getAttribute("aria-busy")).toBe("true");
	});

	test("khi saving=true, onChange trên slider và textarea không làm đổi state (#615)", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={{
					scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6 },
					band: 6.5,
					feedback: "Ban đầu",
					gradedAt: "",
				}}
				saving={true}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		const feedback = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		fireEvent.change(feedback, { target: { value: "Gõ lén lúc đang lưu" } });
		expect(feedback.value).toBe("Ban đầu");

		const slider = sliderFor("task");
		fireEvent.change(slider, { target: { value: "8" } });
		expect(slider.value).toBe("6");
	});

	test("chấm dang dở (1-3 tiêu chí hoặc chỉ nhận xét) bật nút Lưu nháp nhưng khóa nút Gửi điểm; form trống hoàn toàn khóa Lưu nháp", () => {
		const onSaveDraft = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onSaveDraft={onSaveDraft}
			/>,
		);
		const draftBtn = screen.getByTestId("save-draft") as HTMLButtonElement;
		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		expect(draftBtn.disabled).toBe(true);
		expect(publishBtn.disabled).toBe(true);
		expect(screen.getByTestId("publish-incomplete-hint")).toBeTruthy();

		fireEvent.change(sliderFor("task"), { target: { value: "6.5" } });
		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Đang chấm phần mở bài." },
		});
		expect(draftBtn.disabled).toBe(false);
		expect(publishBtn.disabled).toBe(true);

		fireEvent.click(draftBtn);
		expect(onSaveDraft).toHaveBeenCalledWith({
			scores: { task: 6.5 },
			feedback: "Đang chấm phần mở bài.",
		});
	});

	test("hasExistingDraft hiển thị draft-status-banner và aiProcessing khoá Lưu nháp; isPublished ẩn Lưu nháp và đổi nhãn Cập nhật điểm", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt="2026-12-07T08:00:00.000Z"
				savedKind="draft"
				hasExistingDraft={true}
				aiProcessing={true}
				onSave={() => {}}
				onSaveDraft={() => {}}
			/>,
		);
		expect(screen.getByTestId("draft-status-banner")).toBeTruthy();
		expect(screen.getByTestId("grade-saved").textContent).toContain(
			"Đã lưu nháp",
		);
		expect(
			(screen.getByTestId("save-draft") as HTMLButtonElement).disabled,
		).toBe(true);
		cleanup();

		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={{
					scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					band: 7,
					feedback: "Đã gửi.",
					gradedAt: "2026-12-07T08:00:00.000Z",
				}}
				saving={false}
				isPublished={true}
				error={null}
				savedAt={null}
				onSave={() => {}}
				onSaveDraft={() => {}}
			/>,
		);
		expect(screen.queryByTestId("save-draft")).toBeNull();
		expect(screen.queryByTestId("draft-status-banner")).toBeNull();
		expect(screen.getByRole("button", { name: "Cập nhật điểm" })).toBeTruthy();
	});

	test("gradingScale='communication_100' hiển thị thang 100, nút Xem bảng Rubric, tính điểm trung bình nguyên và gửi payload 0–100", () => {
		const onOverallChange = vi.fn();
		const onSave = vi.fn();
		render(
			<GradeForm
				skill="speaking"
				part="part1"
				gradingScale="communication_100"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
				onOverallChange={onOverallChange}
			/>,
		);

		expect(screen.getByTestId("grade-form-method-badge").textContent).toBe(
			"Giao tiếp · Thang điểm 100",
		);
		expect(screen.getByText("Fluency")).toBeTruthy();
		expect(onOverallChange).toHaveBeenCalledWith("—");

		fireEvent.click(screen.getByTestId("open-communication-rubric"));
		expect(screen.getByTestId("communication-rubric-table")).toBeTruthy();
		fireEvent.click(screen.getByTestId("close-rubric-modal"));
		expect(screen.queryByTestId("communication-rubric-table")).toBeNull();

		fireEvent.click(screen.getByTestId("grade-fluency-preset-80"));
		fireEvent.click(screen.getByTestId("grade-lexical-preset-80"));
		fireEvent.click(screen.getByTestId("grade-grammar-preset-60"));
		fireEvent.click(screen.getByTestId("grade-pronunciation-preset-100"));

		expect(onOverallChange).toHaveBeenLastCalledWith("80/100");
		fireEvent.click(screen.getByTestId("publish-grade"));
		expect(onSave).toHaveBeenCalledWith({
			scores: {
				fluency: 80,
				lexical: 80,
				grammar: 60,
				pronunciation: 100,
			},
			feedback: "",
		});
	});

	test("legacyScaleGrade hiện cảnh báo khi bài cũ từng chấm lệch thang", () => {
		render(
			<GradeForm
				skill="writing"
				part="task2"
				gradingScale="communication_100"
				initial={null}
				legacyScaleGrade={{
					scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
					band: 6.5,
					feedback: "Nhận xét cũ",
					gradedAt: "2026-10-01T00:00:00.000Z",
					scale: "ielts",
				}}
				saving={false}
				error={null}
				savedAt={null}
				onSave={() => {}}
			/>,
		);
		expect(screen.getByTestId("legacy-scale-warning").textContent).toContain(
			"Band 6.5",
		);
	});

	test("auto-save debounces draft save, preserves TA permission, handles 409 E-011 conflict, and flushes before publish (#1181)", async () => {
		vi.useFakeTimers();
		const saveDraft = vi.fn(
			async (_input: QuizGradeInput, version: number) => ({
				version: version + 1,
				savedAt: "2026-12-11T07:00:00.000Z",
			}),
		);
		const onSave = vi.fn();

		// TA role (canPublish=false) still auto-saves draft while publish stays disabled
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				canPublish={false}
				onSave={onSave}
				autoSave={{
					storageKey: "attempt:ta-1",
					serverVersion: 1,
					saveDraft,
				}}
			/>,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa có thay đổi",
		);
		expect(
			(screen.getByTestId("publish-grade") as HTMLButtonElement).disabled,
		).toBe(true);

		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "TA góp ý mở bài" },
		});
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa lưu...",
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(saveDraft).toHaveBeenCalledWith(
			{ scores: {}, feedback: "TA góp ý mở bài" },
			1,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toMatch(
			/Đã lưu lúc \d{2}:\d{2}/,
		);
		cleanup();

		// 409 E-011 conflict triggers onConflict and shows conflict badge with [Tải lại]
		const onConflict = vi.fn();
		const onReload = vi.fn();
		const conflictSave = vi.fn(async () => {
			throw new HttpError(409, "conflict", {
				reason: AI_GRADING_CONFLICT_CODE,
			});
		});
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
				autoSave={{
					storageKey: "attempt:conflict-form",
					serverVersion: 2,
					saveDraft: conflictSave,
					onConflict,
					onReload,
				}}
			/>,
		);
		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Bản xung đột" },
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(onConflict).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Xung đột phiên bản",
		);
		fireEvent.click(screen.getByTestId("autosave-reload-btn"));
		expect(onReload).toHaveBeenCalledTimes(1);
		cleanup();

		// Recovery banner restores localStorage backup on user click
		writeGradingBackup(
			"attempt:recover-form",
			{ scores: { task: 7 }, feedback: "Bản khôi phục" },
			1,
			Date.now(),
		);
		const recoverSave = vi.fn(async () => ({
			version: 2,
			savedAt: "2026-12-11T07:05:00.000Z",
		}));
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
				autoSave={{
					storageKey: "attempt:recover-form",
					serverVersion: 1,
					saveDraft: recoverSave,
				}}
			/>,
		);
		expect(screen.getByTestId("grading-draft-recovery-banner")).toBeTruthy();
		fireEvent.click(screen.getByTestId("restore-local-draft-btn"));
		expect(
			(screen.getByLabelText("Nhận xét cho học viên") as HTMLTextAreaElement)
				.value,
		).toBe("Bản khôi phục");
		expect(sliderFor("task").getAttribute("aria-valuetext")).toBe("7.0");
		cleanup();

		// DEFECT-3: prepareForPublish flushes in-flight draft, locks submit against double-click, and passes updated version to onSave
		const inflightDraft = Promise.withResolvers<{
			version: number;
			savedAt: string;
		}>();
		const slowDraftSave = vi.fn(() => inflightDraft.promise);
		const onPublish = vi.fn();
		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onPublish}
				autoSave={{
					storageKey: "attempt:publish-flush",
					serverVersion: 1,
					saveDraft: slowDraftSave,
				}}
			/>,
		);
		choose({ task: "6.5", coherence: "6.5", lexical: "6", grammar: "6" });
		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Đang lưu trước khi gửi" },
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(slowDraftSave).toHaveBeenCalledTimes(1);

		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		// Rapid double-click while draft is still in-flight
		fireEvent.click(publishBtn);
		fireEvent.click(publishBtn);
		expect(publishBtn.disabled).toBe(true);
		expect(onPublish).not.toHaveBeenCalled();

		await act(async () => {
			inflightDraft.resolve({
				version: 2,
				savedAt: "2026-12-11T07:10:00.000Z",
			});
			await Promise.resolve();
		});
		expect(onPublish).toHaveBeenCalledTimes(1);
		expect(onPublish).toHaveBeenCalledWith(
			{
				scores: { task: 6.5, coherence: 6.5, lexical: 6, grammar: 6 },
				feedback: "Đang lưu trước khi gửi",
			},
			2,
		);
		vi.useRealTimers();
	});
});

describe("GradeForm — AI Comment Suggester (#1180)", () => {
	test("Áp dụng & Chèn thêm nhận xét AI kích hoạt đúng auto-save với snapshot điểm hiện tại", async () => {
		vi.useFakeTimers();
		const saveDraft = vi.fn(
			async (_input: QuizGradeInput, version: number) => ({
				version: version + 1,
				savedAt: "2026-12-11T09:30:00.000Z",
			}),
		);
		const onSuggestComment = vi.fn(async () => ({
			comment: "Bài viết có bố cục mạch lạc, cần bổ sung ví dụ cụ thể hơn.",
			tone: "concise" as const,
			language: "vi" as const,
			model: "fake-v1",
			truncated: false,
		}));

		render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				onSuggestComment={onSuggestComment}
				suggestResetKey="att-ai-1"
				autoSave={{
					storageKey: "attempt:att-ai-1",
					serverVersion: 1,
					saveDraft,
				}}
			/>,
		);

		choose({ task: "6.5", coherence: "6.5" });
		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await act(async () => {
			await Promise.resolve();
		});
		expect(onSuggestComment).toHaveBeenCalledWith(
			expect.objectContaining({
				tone: "concise",
				language: "vi",
				scores: { task: 6.5, coherence: 6.5, lexical: null, grammar: null },
			}),
		);
		expect(screen.getByTestId("ai-comment-preview-card")).toBeTruthy();

		// Áp dụng khi ô đang trống -> điền textarea & kích hoạt auto-save sau debounce
		fireEvent.click(screen.getByTestId("ai-comment-apply-btn"));
		expect(
			(screen.getByLabelText("Nhận xét cho học viên") as HTMLTextAreaElement)
				.value,
		).toBe("Bài viết có bố cục mạch lạc, cần bổ sung ví dụ cụ thể hơn.");

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(saveDraft).toHaveBeenCalledWith(
			{
				scores: { task: 6.5, coherence: 6.5 },
				feedback: "Bài viết có bố cục mạch lạc, cần bổ sung ví dụ cụ thể hơn.",
			},
			1,
		);
		vi.useRealTimers();
	});

	test("tôn trọng trạng thái published/quyền: ẩn khi isPublished=true hoặc canSuggestComment=false, mở cho TA (canPublish=false, canSuggestComment=true)", () => {
		const onSuggestComment = vi.fn();
		const { rerender } = render(
			<GradeForm
				skill="speaking"
				part="part2"
				gradingScale="communication_100"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				canPublish={false}
				canSuggestComment={true}
				onSuggestComment={onSuggestComment}
			/>,
		);
		// TA vẫn thấy nút gợi ý nhận xét AI dù nút Gửi điểm bị khóa
		expect(screen.getByTestId("ai-comment-suggest-btn")).toBeTruthy();
		expect(
			(screen.getByTestId("publish-grade") as HTMLButtonElement).disabled,
		).toBe(true);

		// Đã publish -> ẩn nút gợi ý AI
		rerender(
			<GradeForm
				skill="speaking"
				part="part2"
				gradingScale="communication_100"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				isPublished={true}
				onSuggestComment={onSuggestComment}
			/>,
		);
		expect(screen.queryByTestId("ai-comment-suggest-btn")).toBeNull();

		// Không có quyền -> ẩn nút gợi ý AI
		rerender(
			<GradeForm
				skill="speaking"
				part="part2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				canSuggestComment={false}
				onSuggestComment={onSuggestComment}
			/>,
		);
		expect(screen.queryByTestId("ai-comment-suggest-btn")).toBeNull();
	});
});
