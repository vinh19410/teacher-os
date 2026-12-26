// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	QuizAttemptDetail,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

afterEach(() => {
	cleanup();
});

describe("AttemptDetailScreen — classify snapshot & student perspective", () => {
	it("prefers attempt optionBank snapshot, widens non-split main to 960px, and uses student perspective", () => {
		mockQuizDetail = {
			assignmentId: "asg-cls-1",
			title: "Vowel sounds",
			skill: "listening",
			part: "s1",
			type: "classify",
			level: "6.5",
			intro: "<p>Listen and sort.</p>",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			prompt: "",
			// Cố tình để optionBank live rỗng để xác nhận ưu tiên snapshot từ attempt
			optionBank: [],
			note: "<p>Ghi chú giáo viên</p>",
			audioName: "",
			hasAudio: false,
			imageUrl: "",
			questions: [
				{ stem: "say", opts: null, type: "classify", pin: null },
				{ stem: "top", opts: null, type: "classify", pin: null },
			],
		} as unknown as StudentQuizDetail;

		const attempt = {
			id: "att-cls-review-1",
			assignmentId: "asg-cls-1",
			title: "Vowel sounds",
			status: "submitted",
			type: "classify",
			note: "<p>Ghi chú giáo viên</p>",
			startedAt: "2026-12-09T10:00:00.000Z",
			submittedAt: "2026-12-09T10:15:00.000Z",
			correctCount: 1,
			wrongCount: 0,
			skippedCount: 1,
			totalCount: 2,
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			questions: [
				{
					stem: "say",
					opts: null,
					type: "classify",
					pin: null,
					answer: "A",
					key: "A",
					alts: "",
					verdict: "correct",
					explanation: "<p>Âm /eɪ/ như trong place.</p>",
				},
				{
					stem: "top",
					opts: null,
					type: "classify",
					pin: null,
					answer: null,
					key: "B",
					alts: "",
					verdict: "skipped",
				},
			],
		} as unknown as QuizAttemptDetail;

		const qc = new QueryClient();
		const { container } = render(
			<QueryClientProvider client={qc}>
				<AttemptDetailScreen attempt={attempt} />
			</QueryClientProvider>,
		);

		const main = container.querySelector("main");
		expect(main?.className).toContain("max-w-[960px]");
		expect(screen.getByTestId("classify-board")).toBeTruthy();
		expect(screen.getByRole("tab", { name: "Bài làm của bạn" })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "Đáp án chuẩn" })).toBeTruthy();
		expect(screen.getByTestId("classify-col-header-A").textContent).toContain(
			"/eɪ/",
		);
		expect(screen.getByTestId("classify-review-summary")).toBeTruthy();
		expect(screen.getByTestId("classify-review-skipped")).toBeTruthy();
		expect(screen.getByTestId("classify-review-explanations")).toBeTruthy();
		expect(container.textContent).not.toContain("\t");

		fireEvent.click(screen.getByRole("tab", { name: "Đáp án chuẩn" }));
		expect(screen.getByTestId("classify-col-B").textContent).toContain("top");
	});
});
