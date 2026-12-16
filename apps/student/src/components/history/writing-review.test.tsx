// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { QuizAttemptSummary } from "@teacher-os/api/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WritingReview } from "@/components/history/writing-review";
import * as quizRepos from "@/lib/repos/quiz";

const SUMMARY: QuizAttemptSummary = {
	id: "attempt-1",
	assignmentId: "",
	title: "Writing Mock 1",
	status: "submitted",
	correctCount: 0,
	wrongCount: 0,
	skippedCount: 0,
	totalCount: 0,
	startedAt: "2026-10-01T09:00:00.000Z",
	submittedAt: "2026-10-01T10:00:00.000Z",
	items: [],
	essay: "Governments should invest more in infrastructure.",
	skill: "writing",
	media: null,
	grade: {
		scores: { task: 6.0, coherence: 6.5, lexical: 6.0, grammar: 5.5 },
		band: 6.0,
		feedback: "A clear position with relevant support. Work on accuracy.",
		gradedAt: "2026-10-02T02:00:00.000Z",
	},
	part: "task2",
	annotations: [
		{ id: "a-1", start: 21, end: 26, note: "Collocation: “invest in”." },
	],
};

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderReview() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<WritingReview attemptId="attempt-1" />
		</QueryClientProvider>,
	);
}

describe("WritingReview (phase 11 #378)", () => {
	it("render band tổng + tiêu chí IELTS theo part + essay highlight", () => {
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: false,
			data: SUMMARY,
		} as never);
		const { container } = renderReview();
		expect(screen.getByTestId("writing-review")).toBeTruthy();
		expect(screen.getByText("Band tổng")).toBeTruthy();
		// Band tổng 6.0 trùng điểm lexical 6.0 → getAllByText.
		expect(screen.getAllByText("6.0").length).toBeGreaterThan(0);
		// task2 → "Task Response"; các tiêu chí khác nhãn đầy đủ.
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.getByText("Coherence & Cohesion")).toBeTruthy();
		expect(screen.getByText("Grammatical Range & Accuracy")).toBeTruthy();
		// Essay tách theo phần tử đoạn/mark — kiểm tra qua textContent.
		expect(container.textContent).toContain("invest");
		expect(container.textContent).toContain("Collocation");
		// Nhận xét của giáo viên hiển thị dưới dạng trích dẫn.
		expect(container.textContent).toContain("Work on accuracy.");
	});

	it("render điểm tổng XX/100 + tiêu chí Giao tiếp khi grade.scale='communication_100'", () => {
		const commSummary: QuizAttemptSummary = {
			...SUMMARY,
			part: "task1",
			grade: {
				scale: "communication_100",
				scores: { task: 80, coherence: 85, lexical: 80, grammar: 90 },
				band: 84,
				feedback: "Diễn đạt mạch lạc theo rubric FOU&FT.",
				gradedAt: "2026-10-02T02:00:00.000Z",
			},
		};
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: false,
			data: commSummary,
		} as never);
		const { container } = renderReview();
		expect(screen.getByText("Giao tiếp · Thang điểm 100")).toBeTruthy();
		expect(screen.getByText("Điểm tổng")).toBeTruthy();
		expect(screen.getByText("84/100")).toBeTruthy();
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.getAllByText("80/100").length).toBe(2);
		expect(screen.getByText("85/100")).toBeTruthy();
		expect(screen.getByText("90/100")).toBeTruthy();
		expect(screen.queryByText("Band tổng")).toBeNull();
		expect(container.textContent).toContain("Diễn đạt mạch lạc");
	});

	it("loading → Loader (spinner); lỗi → thông báo thử lại", () => {
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: true,
			isError: false,
		} as never);
		const { container } = renderReview();
		expect(container.querySelector(".animate-spin")).not.toBeNull();
		cleanup();

		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: true,
		} as never);
		renderReview();
		expect(
			screen.getByText(
				"Không tải được nhận xét của giáo viên. Vui lòng thử lại.",
			),
		).toBeTruthy();
	});

	it("hiển thị đúng tổ hợp (b) chỉ ghi âm (không dấu ngoặc kép rỗng), (c) cả 2 và (d) trống", () => {
		const feedbackAudio = {
			type: "audio/webm",
			size: 18_432,
			durationSec: 55,
			uploadedAt: "2026-12-16T08:00:00.000Z",
		};

		// (b) Chỉ ghi âm -> tuyệt đối không hiện “”
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: false,
			data: {
				...SUMMARY,
				grade: {
					scores: SUMMARY.grade?.scores ?? {},
					band: 6.0,
					feedback: "   ",
					gradedAt: "2026-10-02T02:00:00.000Z",
					feedbackAudio,
				},
			},
		} as never);
		const audioOnly = renderReview();
		expect(screen.getByTestId("student-audio-feedback-player")).toBeTruthy();
		expect(screen.queryByTestId("grade-feedback")).toBeNull();
		expect(audioOnly.container.textContent).not.toContain("“”");
		cleanup();

		// (c) Cả ghi âm và text -> hiển thị cả player lẫn nhãn + trích dẫn text
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: false,
			data: {
				...SUMMARY,
				grade: {
					scores: SUMMARY.grade?.scores ?? {},
					band: 6.0,
					feedback: SUMMARY.grade?.feedback ?? "",
					gradedAt: "2026-10-02T02:00:00.000Z",
					feedbackAudio,
				},
			},
		} as never);
		const both = renderReview();
		const player = screen.getByTestId("student-audio-feedback-player");
		const label = screen.getByTestId("student-text-feedback-label");
		expect(label.textContent).toBe("Nhận xét văn bản");
		expect(
			Boolean(
				player.compareDocumentPosition(label) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
		expect(both.container.textContent).toContain("Work on accuracy.");
		cleanup();

		// (d) Không có cả 2
		vi.spyOn(quizRepos, "useAttemptSummary").mockReturnValue({
			isLoading: false,
			isError: false,
			data: {
				...SUMMARY,
				grade: {
					scores: SUMMARY.grade?.scores ?? {},
					band: 6.0,
					feedback: "",
					gradedAt: "2026-10-02T02:00:00.000Z",
				},
			},
		} as never);
		renderReview();
		expect(screen.queryByTestId("student-audio-feedback-player")).toBeNull();
		expect(screen.queryByTestId("grade-feedback")).toBeNull();
	});
});
