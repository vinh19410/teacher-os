// @vitest-environment jsdom
import type { QuizAttemptGrade } from "@teacher-os/api/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptGradeCard } from "@/components/quiz/attempt-grade-card";

afterEach(() => {
	cleanup();
});

const IELTS_WRITING_GRADE: QuizAttemptGrade = {
	scores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6 },
	band: 6.5,
	feedback: "Cấu trúc bài viết rõ ràng.",
	gradedAt: "2026-11-20T10:00:00.000Z",
};

const COMM_SPEAKING_GRADE: QuizAttemptGrade = {
	scale: "communication_100",
	scores: { fluency: 80, lexical: 85, grammar: 80, pronunciation: 90 },
	band: 84,
	feedback: "Phát âm tự nhiên, phản xạ tốt.",
	gradedAt: "2026-11-20T10:00:00.000Z",
};

const COMM_WRITING_GRADE: QuizAttemptGrade = {
	scale: "communication_100",
	scores: { task: 85, coherence: 80, lexical: 75, grammar: 80 },
	band: 80,
	feedback: "Đáp ứng đủ ý.",
	gradedAt: "2026-11-20T10:00:00.000Z",
};

describe("AttemptGradeCard", () => {
	it("giữ nguyên Band tổng và tiêu chí IELTS khi không có scale communication_100", () => {
		render(
			<AttemptGradeCard
				grade={IELTS_WRITING_GRADE}
				skill="writing"
				part="task2"
				scrollable
			/>,
		);

		expect(screen.getByText("Band tổng")).toBeTruthy();
		expect(screen.getByTestId("grade-band").textContent).toBe("6.5");
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.getByText("Coherence & Cohesion")).toBeTruthy();
		expect(screen.getByText("6.0")).toBeTruthy();
		expect(screen.queryByText(/Giao tiếp · Thang điểm 100/)).toBeNull();
	});

	it("hiển thị Điểm tổng XX/100, badge Giao tiếp và tiêu chí Speaking thang 100", () => {
		render(
			<AttemptGradeCard
				grade={COMM_SPEAKING_GRADE}
				skill="speaking"
				part="part2"
			/>,
		);

		expect(screen.getByText("Giao tiếp · Thang điểm 100")).toBeTruthy();
		expect(screen.getByText("Điểm tổng")).toBeTruthy();
		expect(screen.getByTestId("grade-band").textContent).toBe("84/100");
		expect(screen.getByText("Fluency")).toBeTruthy();
		expect(screen.getByText("Pronunciation")).toBeTruthy();
		expect(screen.getAllByText("80/100").length).toBe(2);
		expect(screen.getByText("85/100")).toBeTruthy();
		expect(screen.getByText("90/100")).toBeTruthy();
		expect(screen.queryByText("Band tổng")).toBeNull();
		expect(screen.queryByText("Fluency & Coherence")).toBeNull();
	});

	it("hiển thị Writing thang 100 ở chế độ scrollable với nhãn Task Response", () => {
		render(
			<AttemptGradeCard
				grade={COMM_WRITING_GRADE}
				skill="writing"
				part="task1"
				scrollable
			/>,
		);

		expect(screen.getByText("Giao tiếp · Thang điểm 100")).toBeTruthy();
		expect(screen.getByText("Điểm tổng")).toBeTruthy();
		expect(screen.getByTestId("grade-band").textContent).toBe("80/100");
		// FOU&FT Writing luôn dùng Task Response (không đổi sang Task Achievement theo part)
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.queryByText("Task Achievement")).toBeNull();
	});

	it("hiển thị đủ 4 tổ hợp nhận xét (a/b/c/d) trên cả bản thường và scrollable", () => {
		const feedbackAudio = {
			type: "audio/mp4",
			size: 20_480,
			durationSec: 70,
			uploadedAt: "2026-12-16T09:00:00.000Z",
		};

		// (c) Cả ghi âm và text (scrollable=true): audio đặt TRÊN, nhãn Nhận xét văn bản + text đặt DƯỚI
		const { rerender } = render(
			<AttemptGradeCard
				grade={{ ...IELTS_WRITING_GRADE, feedbackAudio }}
				skill="writing"
				part="task2"
				attemptId="att-1"
				scrollable
			/>,
		);
		const player = screen.getByTestId("student-audio-feedback-player");
		const textLabel = screen.getByTestId("student-text-feedback-label");
		const textBody = screen.getByTestId("grade-feedback");
		expect(textLabel.textContent).toBe("Nhận xét văn bản");
		expect(
			Boolean(
				player.compareDocumentPosition(textLabel) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
		expect(
			Boolean(
				textLabel.compareDocumentPosition(textBody) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);

		// (b) Chỉ ghi âm (scrollable=false): không hiện grade-feedback hay nhãn Nhận xét văn bản
		rerender(
			<AttemptGradeCard
				grade={{ ...IELTS_WRITING_GRADE, feedback: "   ", feedbackAudio }}
				skill="speaking"
				part="part2"
				attemptId="att-1"
			/>,
		);
		expect(screen.getByText("Nhận xét")).toBeTruthy();
		expect(screen.getByTestId("student-audio-feedback-player")).toBeTruthy();
		expect(screen.queryByTestId("student-text-feedback-label")).toBeNull();
		expect(screen.queryByTestId("grade-feedback")).toBeNull();

		// (a) Chỉ text: không hiện player và không gắn nhãn thừa
		rerender(
			<AttemptGradeCard
				grade={IELTS_WRITING_GRADE}
				skill="writing"
				part="task2"
				attemptId="att-1"
			/>,
		);
		expect(screen.queryByTestId("student-audio-feedback-player")).toBeNull();
		expect(screen.queryByTestId("student-text-feedback-label")).toBeNull();
		expect(screen.getByTestId("grade-feedback")).toBeTruthy();

		// (d) Không có cả 2: ẩn hoàn toàn vùng Nhận xét
		rerender(
			<AttemptGradeCard
				grade={{ ...IELTS_WRITING_GRADE, feedback: "" }}
				skill="writing"
				part="task2"
				attemptId="att-1"
			/>,
		);
		expect(screen.queryByText("Nhận xét")).toBeNull();
		expect(screen.queryByTestId("student-audio-feedback-player")).toBeNull();
		expect(screen.queryByTestId("grade-feedback")).toBeNull();
	});
});
