// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	QuizAttemptDetail,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let mockQuizDetail: StudentQuizDetail;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => () => ({}),
	redirect: () => undefined,
	Link: ({
		children,
		to,
		params,
		className,
	}: {
		children: React.ReactNode;
		to: string;
		params?: Record<string, string>;
		className?: string;
	}) => {
		const href = params
			? Object.entries(params).reduce(
					(acc, [key, value]) => acc.replace(`$${key}`, value),
					to,
				)
			: to;
		return (
			<a href={href} className={className}>
				{children}
			</a>
		);
	},
}));

vi.mock("@/lib/query-client", () => ({
	isHttpError: () => false,
	studentQueryClient: new QueryClient(),
}));

vi.mock("@/lib/repos/quiz", () => ({
	quizDetailQueryOptions: vi.fn(),
	attemptDetailQueryOptions: vi.fn(),
	useAttemptDetail: vi.fn(),
	useStudentQuizDetail: () => ({
		data: mockQuizDetail,
		isPending: false,
		isError: false,
		error: null,
	}),
	useQuizAudioStream: () => ({
		audioSrc: null,
		audioLoading: false,
		audioError: false,
		onAudioError: vi.fn(),
		retry: vi.fn(),
	}),
}));

import { AttemptDetailScreen } from "@/routes/_auth/learn/quizzes/attempt/$attemptId.detail";

function makeQuizDetail(
	overrides: Partial<StudentQuizDetail> = {},
): StudentQuizDetail {
	return {
		assignmentId: "asg-exp-1",
		title: "Reading Comprehension",
		skill: "reading",
		part: "p1",
		type: "mcq",
		level: "IELTS 6.0",
		intro: "",
		passage: "<p>Sample reading passage text.</p>",
		cueTopic: "",
		cuePoints: "",
		prompt: "",
		optionBank: [],
		note: "",
		audioName: "",
		hasAudio: false,
		imageUrl: "",
		questions: [],
		...overrides,
	} as unknown as StudentQuizDetail;
}

function makeAttemptDetail(): QuizAttemptDetail {
	return {
		id: "att-exp-1",
		assignmentId: "asg-exp-1",
		title: "Reading Comprehension",
		status: "submitted",
		note: "",
		startedAt: "2026-12-09T10:00:00.000Z",
		submittedAt: "2026-12-09T10:15:00.000Z",
		correctCount: 1,
		wrongCount: 1,
		skippedCount: 0,
		totalCount: 2,
		explanationStatus: "generating",
		questions: [
			{
				stem: "Question 1 with manual explanation.",
				opts: ["Opt A", "Opt B"],
				type: "mcq",
				pin: null,
				answer: "A",
				key: "A",
				alts: "",
				verdict: "correct",
				explanation: "<p>Giải thích thủ công từ giáo viên.</p>",
			},
			{
				stem: "Question 2 awaiting generated explanation.",
				opts: ["Opt C", "Opt D"],
				type: "mcq",
				pin: null,
				answer: "C",
				key: "D",
				alts: "",
				verdict: "wrong",
			},
		],
	} as unknown as QuizAttemptDetail;
}

function renderDetail(attempt: QuizAttemptDetail) {
	const qc = new QueryClient();
	return render(
		<QueryClientProvider client={qc}>
			<AttemptDetailScreen attempt={attempt} />
		</QueryClientProvider>,
	);
}

afterEach(() => {
	cleanup();
});

describe("AttemptDetailScreen — trạng thái đang tải phần giải thích", () => {
	it("hiển thị banner và pending câu hỏi không nhắc AI ở layout Reading split-pane", () => {
		mockQuizDetail = makeQuizDetail({
			skill: "reading",
			passage: "<p>Sample reading passage text.</p>",
		});
		renderDetail(makeAttemptDetail());

		expect(screen.getByTestId("reading-passage-pane")).toBeTruthy();
		const banner = screen.getByTestId("quiz-explanation-generating");
		expect(banner.getAttribute("role")).toBe("status");
		expect(banner.textContent?.trim()).toBe("Đang tải phần giải thích…");
		expect(banner.textContent).not.toMatch(/\bAI\b/i);

		const pending = screen.getAllByTestId("quiz-review-explanation-pending");
		expect(pending).toHaveLength(1);
		expect(pending[0]?.textContent?.trim()).toBe("Đang tải phần giải thích…");
		expect(pending[0]?.textContent).not.toMatch(/\bAI\b/i);

		expect(screen.getByTestId("quiz-review-explanation")).toBeTruthy();
	});

	it("hiển thị banner và pending câu hỏi không nhắc AI ở layout non-split-pane (Grammar)", () => {
		mockQuizDetail = makeQuizDetail({
			skill: "grammar",
			passage: "",
		});
		renderDetail(makeAttemptDetail());

		expect(screen.queryByTestId("reading-passage-pane")).toBeNull();
		const banner = screen.getByTestId("quiz-explanation-generating");
		expect(banner.getAttribute("role")).toBe("status");
		expect(banner.textContent?.trim()).toBe("Đang tải phần giải thích…");
		expect(banner.textContent).not.toMatch(/\bAI\b/i);

		const pending = screen.getAllByTestId("quiz-review-explanation-pending");
		expect(pending).toHaveLength(1);
		expect(pending[0]?.textContent?.trim()).toBe("Đang tải phần giải thích…");
		expect(pending[0]?.textContent).not.toMatch(/\bAI\b/i);
	});
});
