// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	QuizAttemptDetail,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import {
	commitShadowingAttempt,
	serializeShadowingProgress,
} from "@teacher-os/api/lib/shadowing";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const patchAnswerMock = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
	Promise.resolve(),
);
const submitMock = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
	Promise.resolve(),
);

let mockQuizDetail: StudentQuizDetail;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => () => ({}),
	useNavigate: () => vi.fn(),
	useBlocker: () => ({ status: "unblocked", proceed: vi.fn(), reset: vi.fn() }),
	Outlet: () => null,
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

vi.mock("sonner", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/query-client", () => ({
	isHttpError: () => false,
	isStudentOrgMismatchError: () => false,
	isTeacherOnStudentPortalError: () => false,
	reauth: vi.fn(),
	studentQueryClient: new QueryClient(),
}));

vi.mock("@/lib/repos/quiz", () => ({
	quizTakeSourceId: (s: { kind: string; id?: string; testId?: string }) =>
		s.kind === "assignment" ? (s.id ?? "") : (s.testId ?? ""),
	quizDetailQueryKey: (s: unknown) => ["quiz-detail", s],
	quizDetailQueryOptions: vi.fn(),
	attemptDetailQueryOptions: vi.fn(),
	useStudentQuizDetail: () => ({
		data: mockQuizDetail,
		isPending: false,
		isError: false,
		error: null,
	}),
	useStartQuizAttempt: () => ({ mutate: vi.fn(), isPending: false }),
	useQuizAudioStream: () => ({
		audioSrc: null,
		audioLoading: false,
		audioError: false,
		onAudioError: vi.fn(),
		retry: vi.fn(),
	}),
	patchQuizAnswer: (...args: unknown[]) => patchAnswerMock(...args),
	patchQuizEssay: vi.fn(() => Promise.resolve()),
	submitQuizAttempt: (...args: unknown[]) => submitMock(...args),
}));

import {
	QuizTakeView,
	resolveSubmitDialogCopy,
} from "@/components/quiz/quiz-take-view";
import { AttemptDetailScreen } from "@/routes/_auth/learn/quizzes/attempt/$attemptId.detail";

function makeShadowingDetail(
	answers: Record<string, string> = {},
): StudentQuizDetail {
	return {
		assignmentId: "asg-shadow-1",
		title: "Buổi 2 — Do You Speak English?",
		skill: "listening",
		part: "s1",
		type: "shadowing",
		level: "IELTS First Step",
		intro: "Nghe và nói đuổi.",
		passage: "",
		cueTopic: "",
		cuePoints: "",
		prompt: "",
		optionBank: [],
		groups: [],
		transcript: "",
		audioName: "",
		imageUrl: "",
		note: "",
		hasAudio: false,
		due: null,
		dueAt: null,
		timeLimitSeconds: null,
		questions: [
			{
				stem: "Excuse me. Do you speak English?",
				translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
				options: [],
				type: "shadowing",
			},
			{
				stem: "Yes, a little.",
				translation: "Có, một chút.",
				options: [],
				type: "shadowing",
			},
		],
		attempt: {
			id: "att-shadow-1",
			status: "in_progress",
			startedAt: "2026-11-30T08:00:00.000Z",
			answers,
		},
	} as unknown as StudentQuizDetail;
}

function wrap(ui: React.ReactElement) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>{ui}</QueryClientProvider>,
	);
}

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.clearAllMocks();
});

beforeEach(() => {
	mockQuizDetail = makeShadowingDetail();
});

describe("Student Shadowing Integration", () => {
	it("renders ShadowingLessonWorkspace in QuizTakeView, persists JSON v1 progress, resets to empty strings, and ignores cleared answers on reload", async () => {
		mockQuizDetail = makeShadowingDetail({ "0": "" });
		wrap(
			<QuizTakeView
				source={{ kind: "assignment", id: "asg-shadow-1" }}
				serverAnswers={{ "0": "" }}
			/>,
		);

		// Reset answers (`{ "0": "" }`) must NOT open Resume dialog
		expect(screen.queryByText(/Tiếp tục bài làm/i)).toBeNull();
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 01/02",
		);

		// Submit warning uses shadowing copy & accurate unansweredCount (2)
		fireEvent.click(screen.getByRole("button", { name: /Nộp bài/i }));
		expect(screen.getByText(/2 câu chưa luyện shadowing/i)).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: /Quay lại/i }));

		// Score typed input on sentence 1 -> calls patchQuizAnswer with JSON v1
		fireEvent.click(
			screen.getByRole("button", { name: /Gõ câu để kiểm tra/i }),
		);
		fireEvent.change(screen.getByLabelText(/Gõ lại câu bạn vừa nói/i), {
			target: { value: "Excuse me do you speak English" },
		});
		fireEvent.click(screen.getByRole("button", { name: /Chấm thử/i }));

		await waitFor(
			() => {
				expect(patchAnswerMock).toHaveBeenCalled();
			},
			{ timeout: 3000 },
		);
		const lastCall = patchAnswerMock.mock.calls.at(-1);
		expect(lastCall?.[0]).toBe("att-shadow-1");
		expect(lastCall?.[1]).toBe(0);
		expect(String(lastCall?.[2])).toContain('"v":1');
		expect(String(lastCall?.[2])).toContain('"s":"pass"');

		// Reset progress with confirmation writes "" to server
		patchAnswerMock.mockClear();
		fireEvent.click(screen.getByRole("button", { name: /Xóa tiến độ/i }));
		const dialog = screen.getByRole("alertdialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Xóa tiến độ/i }),
		);

		await waitFor(
			() => {
				expect(
					patchAnswerMock.mock.calls.some(
						(call) =>
							call[0] === "att-shadow-1" && call[1] === 0 && call[2] === "",
					),
				).toBe(true);
			},
			{ timeout: 3000 },
		);
	}, 15_000);

	it("blocks ShadowingLessonWorkspace keyboard shortcuts while Resume dialog is open", () => {
		const validSerialized = serializeShadowingProgress(
			commitShadowingAttempt(null, {
				mode: "typed",
				text: "Excuse me do you speak English",
				score: 100,
			}),
		);
		const speakSpy = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				cancel: vi.fn(),
				speak: speakSpy,
				getVoices: () => [],
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			},
		});
		globalThis.SpeechSynthesisUtterance = class {
			text: string;
			constructor(t: string) {
				this.text = t;
			}
		} as unknown as typeof SpeechSynthesisUtterance;

		mockQuizDetail = makeShadowingDetail({ "0": validSerialized });
		wrap(
			<QuizTakeView
				source={{ kind: "assignment", id: "asg-shadow-1" }}
				serverAnswers={{ "0": validSerialized }}
			/>,
		);

		expect(screen.getByText(/Tiếp tục bài làm/i)).toBeTruthy();
		fireEvent.keyDown(document, { key: "ArrowRight" });
		fireEvent.keyDown(document, { key: " " });
		expect(speakSpy).not.toHaveBeenCalled();
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 01/02",
		);
	});

	it("Snapshot-first guard in AttemptDetailScreen: historical mcq1 snapshot renders QuizPaper even when live prompt.type is shadowing", () => {
		mockQuizDetail = makeShadowingDetail();
		const historicalAttempt: QuizAttemptDetail = {
			id: "att-hist-mcq",
			assignmentId: "asg-shadow-1",
			title: "Legacy MCQ Assignment",
			status: "submitted",
			note: "",
			startedAt: "2026-10-01T08:00:00.000Z",
			submittedAt: "2026-10-01T08:10:00.000Z",
			correctCount: 1,
			wrongCount: 0,
			skippedCount: 0,
			totalCount: 1,
			questions: [
				{
					stem: "Pick A",
					options: ["A", "B"],
					type: "mcq1",
					answer: "A",
					key: "A",
					alts: "",
					verdict: "correct",
				},
			],
		} as unknown as QuizAttemptDetail;

		wrap(<AttemptDetailScreen attempt={historicalAttempt} />);
		expect(screen.queryByTestId("shadowing-sentence-pos")).toBeNull();
		expect(screen.getByText("Pick A")).toBeTruthy();
	});

	it("AttemptDetailScreen renders ShadowingLessonWorkspace in review mode when snapshot questions are shadowing", () => {
		const validSerialized = serializeShadowingProgress(
			commitShadowingAttempt(null, {
				mode: "speech",
				text: "Excuse me do you speak english",
				score: 100,
			}),
		);
		mockQuizDetail = makeShadowingDetail();
		const shadowingAttempt: QuizAttemptDetail = {
			id: "att-shadow-done",
			assignmentId: "asg-shadow-1",
			title: "Buổi 2 — Do You Speak English?",
			status: "submitted",
			startedAt: "2026-11-30T08:00:00.000Z",
			submittedAt: "2026-11-30T08:10:00.000Z",
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 2,
			totalCount: 2,
			questions: [
				{
					stem: "Excuse me. Do you speak English?",
					translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
					options: [],
					type: "shadowing",
					answer: validSerialized,
					key: "",
					verdict: "skipped",
				},
				{
					stem: "Yes, a little.",
					translation: "Có, một chút.",
					options: [],
					type: "shadowing",
					answer: "",
					key: "",
					verdict: "skipped",
				},
			],
		} as unknown as QuizAttemptDetail;

		wrap(<AttemptDetailScreen attempt={shadowingAttempt} />);
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 01/02",
		);
		expect(screen.getByTestId("shadowing-score").textContent).toBe("100%");
		// Local rehearsal only -> never calls PATCH
		expect(patchAnswerMock).not.toHaveBeenCalled();
	});

	it("resolveSubmitDialogCopy handles complete shadowing confirmation", () => {
		expect(
			resolveSubmitDialogCopy({
				unansweredCount: 0,
				totalQuestions: 10,
				isWriting: false,
				isSpeaking: false,
				isShadowing: true,
				hasHybridWriting: false,
				essayGuardOpen: false,
				essayEmpty: false,
				wordCount: 0,
				minWords: null,
			}),
		).toMatchObject({
			tone: "default",
			title: "Xác nhận nộp bài",
		});
	});
});
