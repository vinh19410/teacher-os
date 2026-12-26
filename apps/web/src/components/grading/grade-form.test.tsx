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

describe("GradeForm — Nhận xét ghi âm song song văn bản", () => {
	const AUDIO_META = {
		type: "audio/webm",
		size: 16_384,
		durationSec: 42,
		uploadedAt: "2026-12-16T10:00:00.000Z",
	};

	function installMockMic() {
		const track = {
			stop: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};
		class MockRecorder {
			static isTypeSupported = () => true;
			state: "inactive" | "recording" = "inactive";
			mimeType = "audio/webm";
			ondataavailable: ((e: BlobEvent) => void) | null = null;
			onstop: (() => void) | null = null;
			start() {
				this.state = "recording";
			}
			stop() {
				this.state = "inactive";
				this.ondataavailable?.({
					data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])], {
						type: "audio/webm",
					}),
				} as BlobEvent);
				this.onstop?.();
			}
		}
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(async () => ({
					getTracks: () => [track],
				})),
			},
		});
		Object.defineProperty(window, "MediaRecorder", {
			configurable: true,
			value: MockRecorder,
		});
		vi.spyOn(URL, "createObjectURL").mockReturnValue(
			"blob:https://teacher.local/form-rec-1",
		);
		vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		return { track };
	}

	test("hiển thị đủ 4 tổ hợp (a/b/c/d) và chỉ báo audio-feedback-both-hint khi có cả 2", () => {
		const audioBase = {
			audio: null,
			onUpload: vi.fn(async () => {}),
			onDelete: vi.fn(async () => {}),
			onFetchAudioUrl: vi.fn(async () => "blob:x"),
		};

		// (d) Không có cả 2
		const { rerender } = render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				audioFeedback={audioBase}
			/>,
		);
		expect(screen.getByLabelText("Nhận xét cho học viên")).toBeTruthy();
		expect(screen.getByTestId("audio-feedback-recorder")).toBeTruthy();
		expect(screen.queryByTestId("audio-feedback-both-hint")).toBeNull();

		// (b) Chỉ ghi âm -> bật Lưu nháp & cập nhật draft-status-banner
		rerender(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				onSaveDraft={vi.fn()}
				audioFeedback={{ ...audioBase, audio: AUDIO_META, syncState: "draft" }}
			/>,
		);
		expect(screen.queryByTestId("audio-feedback-both-hint")).toBeNull();
		expect(
			(screen.getByTestId("save-draft") as HTMLButtonElement).disabled,
		).toBe(false);
		expect(screen.getByTestId("draft-status-banner").textContent).toBe(
			"Bản nháp đã lưu (gồm nhận xét ghi âm) — tạm chưa gửi điểm cho học viên.",
		);

		// (c) Cả ghi âm và text -> hiện chỉ báo cả 2
		fireEvent.change(screen.getByLabelText("Nhận xét cho học viên"), {
			target: { value: "Bố cục rõ ràng." },
		});
		expect(
			screen.getByTestId("audio-feedback-both-hint").textContent,
		).toContain("Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm.");

		// (a) Chỉ text (audio đã gỡ) -> ẩn audio-feedback-both-hint
		rerender(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				onSaveDraft={vi.fn()}
				audioFeedback={{ ...audioBase, audio: null }}
			/>,
		);
		expect(screen.queryByTestId("audio-feedback-both-hint")).toBeNull();
	});

	test("guardrail khoá Lưu nháp + Gửi điểm và chặn submit khi đang ghi âm hoặc uploading", async () => {
		vi.useFakeTimers();
		installMockMic();
		const deferredUpload = Promise.withResolvers<void>();
		const onUpload = vi.fn(() => deferredUpload.promise);
		const onSave = vi.fn();

		render(
			<GradeForm
				skill="speaking"
				part="part2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={onSave}
				onSaveDraft={vi.fn()}
				audioFeedback={{
					audio: null,
					onUpload,
					onDelete: vi.fn(async () => {}),
					onFetchAudioUrl: vi.fn(async () => "blob:x"),
				}}
			/>,
		);

		choose({
			fluency: "6.5",
			lexical: "6.5",
			grammar: "6.5",
			pronunciation: "6.5",
		});
		await act(async () => {
			fireEvent.click(screen.getByTestId("audio-feedback-record-btn"));
			await Promise.resolve();
		});

		const saveDraftBtn = screen.getByTestId("save-draft") as HTMLButtonElement;
		const publishBtn = screen.getByTestId("publish-grade") as HTMLButtonElement;
		expect(saveDraftBtn.disabled).toBe(true);
		expect(publishBtn.disabled).toBe(true);
		expect(screen.getByTestId("audio-feedback-action-guard")).toBeTruthy();

		// Submit form qua Enter khi đang ghi phải bị chặn và focus Dừng & lưu
		fireEvent.submit(screen.getByTestId("grade-form"));
		expect(onSave).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(
			screen.getByTestId("audio-feedback-stop-btn"),
		);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
			fireEvent.click(screen.getByTestId("audio-feedback-stop-btn"));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(saveDraftBtn.disabled).toBe(true);
		expect(publishBtn.disabled).toBe(true);
		expect(
			screen.getByTestId("audio-feedback-action-guard").textContent,
		).toContain("Đang tải bản ghi âm lên máy chủ");

		await act(async () => {
			deferredUpload.resolve();
			await Promise.resolve();
		});
		expect(publishBtn.disabled).toBe(false);
		vi.useRealTimers();
	});

	test("AiCommentSuggester và appendFeedbackRef chỉ cập nhật text, không làm mất audio nháp", async () => {
		const appendRef = {
			current: null as
				| ((snippet: string) => { inserted: boolean; truncated: boolean })
				| null,
		};
		const onSuggestComment = vi.fn(async () => ({
			comment: "Gợi ý AI cho bài nói.",
			tone: "concise" as const,
			language: "vi" as const,
			model: "fake-v1",
			truncated: false,
		}));

		render(
			<GradeForm
				skill="speaking"
				part="part2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				appendFeedbackRef={appendRef}
				onSuggestComment={onSuggestComment}
				audioFeedback={{
					audio: AUDIO_META,
					syncState: "draft",
					onUpload: vi.fn(async () => {}),
					onDelete: vi.fn(async () => {}),
					onFetchAudioUrl: vi.fn(async () => "blob:x"),
				}}
			/>,
		);

		act(() => {
			appendRef.current?.("Chú ý âm cuối /s/.");
		});
		expect(
			(screen.getByLabelText("Nhận xét cho học viên") as HTMLTextAreaElement)
				.value,
		).toBe("Chú ý âm cuối /s/.");
		expect(screen.getByTestId("audio-feedback-both-hint")).toBeTruthy();

		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await act(async () => {
			await Promise.resolve();
		});
		fireEvent.click(screen.getByTestId("ai-comment-append-btn"));
		expect(
			(screen.getByLabelText("Nhận xét cho học viên") as HTMLTextAreaElement)
				.value,
		).toContain("Gợi ý AI cho bài nói.");
		expect(
			screen.getByTestId("audio-feedback-recorder").getAttribute("data-state"),
		).toBe("ready");
	});

	test("TA (canPublish=false) ghi nháp khi chưa publish nhưng bị read-only sau khi publish", () => {
		const audioBase = {
			audio: AUDIO_META,
			onUpload: vi.fn(async () => {}),
			onDelete: vi.fn(async () => {}),
			onFetchAudioUrl: vi.fn(async () => "blob:x"),
		};
		const { rerender } = render(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				canPublish={false}
				isPublished={false}
				audioFeedback={{ ...audioBase, syncState: "draft" }}
			/>,
		);
		expect(screen.getByTestId("audio-feedback-re-record-btn")).toBeTruthy();
		expect(screen.getByTestId("audio-feedback-delete-btn")).toBeTruthy();

		rerender(
			<GradeForm
				skill="writing"
				part="task2"
				initial={null}
				saving={false}
				error={null}
				savedAt={null}
				onSave={vi.fn()}
				canPublish={false}
				isPublished={true}
				audioFeedback={{ ...audioBase, syncState: "published" }}
			/>,
		);
		expect(screen.queryByTestId("audio-feedback-re-record-btn")).toBeNull();
		expect(screen.queryByTestId("audio-feedback-delete-btn")).toBeNull();
		expect(screen.getByText("Bài đã chốt điểm — chế độ chỉ xem.")).toBeTruthy();
	});
});
