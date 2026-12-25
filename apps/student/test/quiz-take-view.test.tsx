// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { StudentQuizDetail } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const patchAnswerMock = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
	Promise.resolve(),
);
const patchEssayMock = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
	Promise.resolve(),
);
const deleteQuizMediaMock = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
	Promise.resolve(),
);
const submitMock = vi.fn<
	(...args: unknown[]) => Promise<{
		correctCount: number;
		totalCount: number;
		wrongCount: number;
		skippedCount: number;
	}>
>(() =>
	Promise.resolve({
		correctCount: 1,
		totalCount: 2,
		wrongCount: 0,
		skippedCount: 1,
	}),
);

let mockDetail: StudentQuizDetail;
let mockQuizIsError = false;
let mockQuizError: unknown = null;
let mockStartIsPending = false;

const navigateMock = vi.fn();
const toastErrorMock = vi.fn();
const startMutateMock = vi.fn();
const isHttpErrorMock = vi.fn<(error: unknown) => boolean>(() => false);
const isStudentOrgMismatchErrorMock = vi.fn<(error: unknown) => boolean>(
	() => false,
);

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigateMock,
	useBlocker: () => ({ status: "unblocked", proceed: vi.fn(), reset: vi.fn() }),
	Link: ({
		children,
		to,
		params,
		search,
	}: {
		children: React.ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string | undefined>;
	}) => {
		const path = params
			? Object.entries(params).reduce(
					(acc, [key, value]) => acc.replace(`$${key}`, value),
					to,
				)
			: to;
		const qs = search
			? new URLSearchParams(
					Object.entries(search).filter(
						(entry): entry is [string, string] =>
							typeof entry[1] === "string" && entry[1].length > 0,
					),
				).toString()
			: "";
		const href = qs ? `${path}?${qs}` : path;
		return <a href={href}>{children}</a>;
	},
}));

vi.mock("sonner", () => ({
	toast: {
		error: (...args: unknown[]) => toastErrorMock(...args),
		success: vi.fn(),
	},
}));

vi.mock("@/lib/query-client", () => ({
	isHttpError: (error: unknown) => isHttpErrorMock(error),
	isStudentOrgMismatchError: (error: unknown) =>
		isStudentOrgMismatchErrorMock(error),
	isTeacherOnStudentPortalError: () => false,
	reauth: vi.fn(),
}));

const useQuizAudioStreamMock = vi.fn(
	(_source: unknown, _options?: unknown) => ({
		audioSrc: null as string | null,
		audioLoading: false,
		audioError: false,
		onAudioError: vi.fn(),
		retry: vi.fn(),
	}),
);

vi.mock("@/lib/repos/quiz", () => ({
	quizTakeSourceId: (
		s:
			| { kind: "assignment"; id: string }
			| { kind: "practice"; testId: string },
	) => (s.kind === "assignment" ? s.id : s.testId),
	quizDetailQueryKey: (s: unknown) => ["quiz-detail", s],
	useStudentQuizDetail: () => ({
		data: mockDetail,
		isPending: false,
		isError: mockQuizIsError,
		error: mockQuizError,
	}),
	useStartQuizAttempt: () => ({
		mutate: (...args: unknown[]) => startMutateMock(...args),
		isPending: mockStartIsPending,
	}),
	useQuizAudioStream: (source: unknown, options?: unknown) =>
		useQuizAudioStreamMock(source, options),
	useQuizAudioObjectUrl: () => ({
		audioSrc: null,
		audioLoading: false,
		audioError: false,
	}),
	useAssignmentAudioObjectUrl: () => ({
		audioSrc: null,
		audioLoading: false,
		audioError: false,
	}),
	patchQuizAnswer: (...args: unknown[]) => patchAnswerMock(...args),
	patchQuizEssay: (...args: unknown[]) => patchEssayMock(...args),
	submitQuizAttempt: (...args: unknown[]) => submitMock(...args),
	deleteQuizMedia: (...args: unknown[]) => deleteQuizMediaMock(...args),
	deleteQuizMediaItem: (...args: unknown[]) => deleteQuizMediaMock(...args),
	uploadQuizMedia: vi.fn(),
	uploadQuizMediaItem: vi.fn(),
	setQuizDetailMedia: vi.fn(),
	appendQuizDetailMediaItem: vi.fn(),
	removeQuizDetailMediaItem: vi.fn(),
	quizDetailQueryOptions: (s: unknown) => ({
		queryKey: ["quiz-detail", s],
	}),
}));

import { AttemptReviewError } from "@/components/quiz/attempt-review-error";
import {
	QuizDialog,
	QuizStartDialog,
} from "@/components/quiz/quiz-lifecycle-dialogs";
import { QuizRuntimeHeader } from "@/components/quiz/quiz-runtime-header";
import {
	attemptSummaryHref,
	QuizTakeError,
	QuizTakeView,
	resolveSubmitDialogCopy,
	resolveSubmitDisabledReason,
} from "@/components/quiz/quiz-take-view";
import {
	resetServerClockForTests,
	syncServerClock,
} from "@/lib/attempt-format";
import {
	quizAttemptMirrorKey,
	useQuizAttemptStore,
} from "@/lib/quiz-attempt-store";

describe("QuizTakeView — hybrid MCQ + Writing dual-store runtime (#574)", () => {
	beforeEach(() => {
		localStorage.clear();
		patchAnswerMock.mockClear();
		patchEssayMock.mockClear();
		submitMock.mockClear();
		useQuizAudioStreamMock.mockClear();
		navigateMock.mockClear();
		toastErrorMock.mockClear();
		startMutateMock.mockReset();
		isHttpErrorMock.mockReset().mockReturnValue(false);
		isStudentOrgMismatchErrorMock.mockReset().mockReturnValue(false);
		mockQuizIsError = false;
		mockQuizError = null;
		mockStartIsPending = false;
		Object.defineProperty(window, "location", {
			configurable: true,
			value: { assign: vi.fn(), href: "http://localhost:8003" },
		});
		mockDetail = {
			assignmentId: "ca-hyb-1",
			title: "Grammar + Writing Homework",
			due: "2026-11-15",
			skill: "grammar",
			part: "tenses",
			type: "mcq",
			band: "6.5",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{
					stem: "She ___ coffee every morning.",
					opts: ["drink", "drinks", "drinking", "drank"],
					type: "mcq",
					pin: null,
				},
				{
					stem: "They ___ home early.",
					opts: ["go", "goes", "went", "gone"],
					type: "mcq",
					pin: null,
				},
			],
			writing: {
				part: "task2",
				type: "discuss",
				prompt: "<p>Discuss remote work advantages.</p>",
			},
			attempt: {
				id: "att-hyb-1",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
	});

	afterEach(() => {
		cleanup();
	});

	it("routes MCQ answers to patchQuizAnswer and essay edits to patchQuizEssay without key-0 collision, warns on combined incomplete state, and drains both stores on submit", async () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		// Renders both MCQ question 1 and Phần 2 · Writing
		expect(screen.getByText(/She ___ coffee every morning\./)).toBeDefined();
		expect(screen.getByTestId("hybrid-writing-section")).toBeDefined();

		// Select answer B on question 1 (q = 0)
		const q1RadioGroup = screen.getByRole("radiogroup", { name: "Câu 1" });
		const radios = q1RadioGroup.querySelectorAll('input[type="radio"]');
		fireEvent.click(radios[1] as HTMLElement);

		// Type short essay (< 250 words) in textarea
		const textarea = screen.getByRole("textbox");
		fireEvent.change(textarea, {
			target: { value: "Remote work saves commuting time." },
		});

		// Question 1 radio B stays checked (no key-0 collision!)
		expect((radios[1] as HTMLInputElement).checked).toBe(true);

		// Click Nộp bài -> combined guard dialog opens (1 unanswered MCQ + short essay)
		const submitBtn = screen.getByRole("button", { name: /Nộp bài/i });
		fireEvent.click(submitBtn);

		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain(
			"Còn câu chưa trả lời và bài viết chưa hoàn chỉnh",
		);

		// Confirm submit -> drains BOTH answerStore and essayStore before calling submitQuizAttempt
		const confirmBtn = within(dialog).getByRole("button", { name: "Nộp bài" });
		fireEvent.click(confirmBtn);

		await waitFor(() => {
			expect(submitMock).toHaveBeenCalledWith("att-hyb-1");
		});
		// Real timers: either 600ms debounce ({ keepalive: false }) or drain() (undefined) may win.
		expect(patchAnswerMock).toHaveBeenCalledTimes(1);
		expect(patchAnswerMock.mock.calls[0]?.slice(0, 3)).toEqual([
			"att-hyb-1",
			0,
			"B",
		]);
		expect(patchEssayMock).toHaveBeenCalledTimes(1);
		expect(patchEssayMock.mock.calls[0]?.slice(0, 2)).toEqual([
			"att-hyb-1",
			"Remote work saves commuting time.",
		]);
		expect(localStorage.getItem("quiz-attempt:att-hyb-1:essay")).toBeNull();
		expect(localStorage.getItem("quiz-attempt:att-hyb-1")).toBeNull();
	});

	it.each(["autosave", "submit"])(
		"reloads the assignment when the attempt was removed during %s, then shows the removed screen on 404",
		async (stage) => {
			isHttpErrorMock.mockReturnValue(true);
			const missing = Object.assign(new Error("gone"), { status: 404 });
			if (stage === "autosave") patchAnswerMock.mockRejectedValueOnce(missing);
			else submitMock.mockRejectedValueOnce(missing);
			const qc = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
			const view = (
				<QueryClientProvider client={qc}>
					<QuizTakeView
						source={{ kind: "assignment", id: "ca-hyb-1" }}
						serverAnswers={{}}
						serverEssay=""
					/>
				</QueryClientProvider>
			);
			const { rerender } = render(view);
			const radios = screen
				.getByRole("radiogroup", { name: "Câu 1" })
				.querySelectorAll('input[type="radio"]');
			fireEvent.click(radios[1] as HTMLElement);
			if (stage === "submit") {
				fireEvent.click(screen.getByRole("button", { name: /Nộp bài/i }));
				const dialog = await screen.findByRole("alertdialog");
				fireEvent.click(
					within(dialog).getByRole("button", { name: "Nộp bài" }),
				);
			}
			await waitFor(() =>
				expect(toastErrorMock).toHaveBeenCalledWith(
					"Giáo viên vừa thay đổi bài tập này",
					expect.anything(),
				),
			);
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["quiz-detail", { kind: "assignment", id: "ca-hyb-1" }],
			});

			// Bài bị gỡ hẳn: lần tải lại trả 404 dù cache còn bản làm cũ.
			mockQuizIsError = true;
			mockQuizError = { status: 500 };
			rerender(<div />);
			rerender(view);
			expect(screen.queryByText("Không tìm thấy bài tập")).toBeNull();
			mockQuizError = missing;
			rerender(<div />);
			rerender(view);
			expect(screen.getByText("Không tìm thấy bài tập")).toBeTruthy();
		},
	);

	it("takes answers from the new attempt when another tab already started the replacement", async () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const view = () => (
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{ "0": "B" }}
					serverEssay=""
				/>
			</QueryClientProvider>
		);
		const checked = () =>
			Array.from(
				screen
					.getByRole("radiogroup", { name: "Câu 1" })
					.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
				(radio) => radio.checked,
			);
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-old",
				status: "in_progress",
				answers: { "0": "B" },
				essay: "",
				media: null,
			},
		};
		const { rerender } = render(view());
		fireEvent.click(await screen.findByRole("button", { name: /tiếp tục/i }));
		await waitFor(() => expect(checked()).toEqual([false, true, false, false]));

		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-new",
				status: "in_progress",
				answers: { "0": "C" },
				essay: "",
				media: null,
			},
		};
		rerender(view());
		await waitFor(() => expect(checked()).toEqual([false, false, true, false]));
	});

	it("renders due date in header for assignment with due date and dueAt (#587)", () => {
		mockDetail = {
			...mockDetail,
			due: "2026-11-15",
			dueAt: "2026-11-15T10:00:00.000Z", // 17:00 VN
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		const dueElem = screen.getByTestId("quiz-runtime-due");
		expect(dueElem.textContent).toBe("Hạn: 17:00 15/11");
	});

	it("hides due date in header for practice or untimed assignment (#587)", () => {
		mockDetail = {
			...mockDetail,
			due: "",
			dueAt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("quiz-runtime-due")).toBeNull();
	});

	it("keeps hook order stable when transitioning from attempt=null to started attempt (#702)", () => {
		mockDetail = {
			...mockDetail,
			hasAudio: true,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByText("Bắt đầu làm bài")).toBeTruthy();

		mockDetail = {
			...mockDetail,
			hasAudio: true,
			attempt: {
				id: "att-hyb-started",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("navigator-progress")).toBeTruthy();
	});

	it("streams practice audio through useQuizAudioStream with auth recovery callback when practice listening test hasAudio", () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "listening",
			part: "s4",
			type: "notes",
			hasAudio: true,
			audioName: "talking-about-the-history-of-bikes.mp3",
			writing: undefined,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-listen-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(useQuizAudioStreamMock).toHaveBeenCalledWith(
			{
				kind: "practice",
				testId: "test-listen-1",
			},
			expect.objectContaining({
				onAuthError: expect.any(Function),
			}),
		);
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-listen-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(invalidateSpy).not.toHaveBeenCalled();
	});

	it("hides band on start gate for practice auto-graded quiz without hybrid writing", () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "listening",
			part: "s4",
			type: "notes",
			band: "7.0",
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-listen-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByText("2 câu hỏi", { exact: true })).toBeTruthy();
		expect(container.textContent).not.toContain("Band");
	});

	it("hides band on start gate for hybrid assignment", () => {
		mockDetail = {
			...mockDetail,
			band: "6.5",
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(
			screen.getByText("2 câu hỏi + Bài viết", { exact: true }),
		).toBeTruthy();
		expect(container.textContent).not.toContain("Band");
	});

	it("hides band on start gate for writing assignment", () => {
		mockDetail = {
			...mockDetail,
			skill: "writing",
			part: "task2",
			type: "discuss",
			band: "7.0",
			questions: [],
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-w-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(
			screen.getByText("Bài viết · tối thiểu 250 từ", { exact: true }),
		).toBeTruthy();
		expect(container.textContent).not.toContain("Band");
	});

	it.each([
		["part2", "cue", "Part 2"],
		["speaking_other", "other", "Khác"],
	])(
		"start gate for speaking %s hides band and shows the part label",
		(part, type, label) => {
			mockDetail = {
				...mockDetail,
				skill: "speaking",
				part,
				type,
				band: "7.5",
				questions: [],
				writing: undefined,
				attempt: null,
			};
			const qc = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const { container } = render(
				<QueryClientProvider client={qc}>
					<QuizTakeView
						source={{ kind: "assignment", id: "ca-s-1" }}
						serverAnswers={{}}
						serverEssay=""
					/>
				</QueryClientProvider>,
			);
			expect(
				screen.getByText(
					`Bài nói · ${label} · nộp tối đa 10 file âm thanh (≤ 50 MB/file) hoặc video (≤ 200 MB/file)`,
					{ exact: true },
				),
			).toBeTruthy();
			expect(container.textContent).not.toContain("Band");
		},
	);

	it("keeps quiz summary redirect and error home links under /student subpath", () => {
		expect(attemptSummaryHref("att-1")).toBe(
			"/student/learn/quizzes/attempt/att-1",
		);
		expect(attemptSummaryHref("att/with space")).toBe(
			"/student/learn/quizzes/attempt/att%2Fwith%20space",
		);

		const takeError = render(<QuizTakeError error={new Error("boom")} />);
		expect(
			takeError.container
				.querySelector('a[href="/student"]')
				?.textContent?.trim(),
		).toBe("Về trang chủ");
		cleanup();

		const reviewError = render(
			<AttemptReviewError error={new Error("boom")} />,
		);
		expect(
			reviewError.container
				.querySelector('a[href="/student"]')
				?.textContent?.trim(),
		).toBe("Về trang chủ");
	});

	it("renders inline PracticeIntroScreen without alertdialog for practice attempt=null, blocks audio until start, and exits back to /practice/$skill (#883)", () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			title: "The Falkirk Wheel",
			due: "",
			dueAt: null,
			timeLimitSeconds: 1200,
			partsCount: 1,
			collection: "IELTS Trainer 2",
			testGroup: "TEST 1",
			description: "<p>Đọc kỹ đề.</p>",
			skill: "reading",
			part: "p1",
			hasAudio: true,
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("practice-intro-screen")).toBeTruthy();
		expect(screen.queryByRole("alertdialog")).toBeNull();
		expect(useQuizAudioStreamMock).toHaveBeenCalledWith(
			null,
			expect.any(Object),
		);
		expect(container.querySelector('a[href="/practice/reading"]')).toBeTruthy();

		fireEvent.click(screen.getByTestId("practice-start-btn"));
		expect(startMutateMock).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByRole("button", { name: "Quay lại danh sách" }));
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/practice/$skill",
			params: { skill: "reading" },
		});
	});

	it("preserves QuizStartDialog modal and '/' exit link for class assignments with attempt=null (#883)", () => {
		mockDetail = {
			...mockDetail,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-hyb-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		expect(screen.queryByTestId("practice-intro-screen")).toBeNull();
		expect(
			screen.getByRole("alertdialog", { name: "Bắt đầu làm bài" }),
		).toBeTruthy();
		expect(container.querySelector('a[href="/"]')).toBeTruthy();
	});

	it("hydrates multi-tab answers into the live autosave store once on attempt null -> in_progress without popping QuizResumeDialog (#883)", async () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "reading",
			part: "p1",
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("practice-intro-screen")).toBeTruthy();

		// Tab khác đã start và trả lời câu 1 ("B") trước khi tab này bấm Start.
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-multitab-1",
				status: "in_progress",
				answers: { "0": "B" },
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-1" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		expect(screen.queryByRole("alertdialog")).toBeNull();
		expect(screen.getByTestId("navigator-progress").textContent).toBe(
			"Đã trả lời 1/2 câu",
		);
		const q1Radios = screen
			.getByRole("radiogroup", { name: "Câu 1" })
			.querySelectorAll('input[type="radio"]');
		expect((q1Radios[1] as HTMLInputElement).checked).toBe(true);

		// Chọn đáp án câu 2 phải đi qua live store và gửi PATCH (chứng minh storeActive=true).
		const q2Radios = screen
			.getByRole("radiogroup", { name: "Câu 2" })
			.querySelectorAll('input[type="radio"]');
		fireEvent.click(q2Radios[0] as HTMLElement);
		expect(screen.getByTestId("navigator-progress").textContent).toBe(
			"Đã trả lời 2/2 câu",
		);

		await waitFor(
			() => {
				expect(patchAnswerMock).toHaveBeenCalledWith(
					"att-multitab-1",
					1,
					"A",
					expect.anything(),
				);
			},
			{ timeout: 1500 },
		);
	});

	it("does not dispose live store or open QuizResumeDialog when GET /quiz refetches mid-session after starting from intro (#883)", async () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "reading",
			part: "p1",
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-2" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		// Bắt đầu bài mới với answers rỗng.
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-refetch-1",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-2" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		// Học viên chọn đáp án câu 1.
		const q1Radios = screen
			.getByRole("radiogroup", { name: "Câu 1" })
			.querySelectorAll('input[type="radio"]');
		fireEvent.click(q1Radios[0] as HTMLElement);
		expect(screen.getByTestId("navigator-progress").textContent).toBe(
			"Đã trả lời 1/2 câu",
		);

		// Mô phỏng refetch nền trả về attempt.answers đã có câu 1.
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-refetch-1",
				status: "in_progress",
				answers: { "0": "A" },
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-2" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		// Không bật QuizResumeDialog, không hủy store, chọn tiếp câu 2 vẫn hoạt động.
		expect(screen.queryByRole("alertdialog")).toBeNull();
		const q2Radios = screen
			.getByRole("radiogroup", { name: "Câu 2" })
			.querySelectorAll('input[type="radio"]');
		fireEvent.click(q2Radios[1] as HTMLElement);
		expect(screen.getByTestId("navigator-progress").textContent).toBe(
			"Đã trả lời 2/2 câu",
		);
		await waitFor(
			() => {
				expect(patchAnswerMock).toHaveBeenCalledWith(
					"att-refetch-1",
					1,
					"B",
					expect.anything(),
				);
			},
			{ timeout: 1500 },
		);
	});

	it("renders QuizTakeError instead of stale PracticeIntroScreen when attempt=null and quizQuery.isError, and handles 403 org-mismatch / 404 on Start (#883)", () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "reading",
			part: "p1",
			writing: undefined,
			attempt: null,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

		// 1) Start trả 403 STUDENT_ORG_MISMATCH → hiện toast đổi tổ chức thay vì lỗi mạng.
		startMutateMock.mockImplementationOnce(
			(_vars: unknown, opts?: { onError?: (err: unknown) => void }) => {
				isStudentOrgMismatchErrorMock.mockReturnValueOnce(true);
				opts?.onError?.({ status: 403, code: "STUDENT_ORG_MISMATCH" });
			},
		);
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-err" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByTestId("practice-start-btn"));
		expect(toastErrorMock).toHaveBeenCalledWith(
			expect.stringContaining("Tổ chức học tập vừa thay đổi"),
		);

		// 2) Start trả 404 → báo đề không còn khả dụng + invalidate query.
		toastErrorMock.mockClear();
		startMutateMock.mockImplementationOnce(
			(_vars: unknown, opts?: { onError?: (err: unknown) => void }) => {
				isHttpErrorMock.mockReturnValue(true);
				opts?.onError?.({ status: 404 });
			},
		);
		fireEvent.click(screen.getByTestId("practice-start-btn"));
		expect(toastErrorMock).toHaveBeenCalledWith(
			"Đề luyện tập này hiện không còn khả dụng.",
		);
		expect(invalidateSpy).toHaveBeenCalled();

		// 3) Refetch sau lỗi rơi vào isError với cache detail cũ (attempt=null) → hiện QuizTakeError.
		mockQuizIsError = true;
		mockQuizError = { status: 404 };
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-err" }}
					serverAnswers={{}}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("practice-intro-screen")).toBeNull();
		expect(screen.getByText("Không tìm thấy bài tập")).toBeTruthy();
	});

	it("resets gateLifecycleRef on in_progress -> null -> retake so old serverAnswers do not leak into a new practice attempt (#883)", async () => {
		// Bắt đầu từ attempt cũ att-1 đã có đáp án {"0": "A"} trong route loader.
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			skill: "reading",
			part: "p1",
			writing: undefined,
			attempt: {
				id: "att-old-1",
				status: "in_progress",
				answers: { "0": "A" },
				essay: "",
				media: null,
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-retake" }}
					serverAnswers={{ "0": "A" }}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(
			screen.getByRole("alertdialog", { name: "Tiếp tục bài làm" }),
		).toBeTruthy();

		// Tab khác nộp att-old-1 -> GET /quiz trả attempt: null -> hiện màn giới thiệu.
		mockDetail = {
			...mockDetail,
			attempt: null,
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-retake" }}
					serverAnswers={{ "0": "A" }}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("practice-intro-screen")).toBeTruthy();

		// Học viên bấm Bắt đầu lượt mới att-new-2 với answers rỗng {}.
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-new-2",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-read-retake" }}
					serverAnswers={{ "0": "A" }}
					serverEssay=""
				/>
			</QueryClientProvider>,
		);

		// Lượt mới phải trống 0/2 (KHÔNG rò đáp án "A" của att-old-1 và KHÔNG bật QuizResumeDialog).
		expect(screen.queryByRole("alertdialog")).toBeNull();
		expect(screen.getByTestId("navigator-progress").textContent).toBe(
			"Đã trả lời 0/2 câu",
		);
		const q1Radios = screen
			.getByRole("radiogroup", { name: "Câu 1" })
			.querySelectorAll('input[type="radio"]');
		expect((q1Radios[0] as HTMLInputElement).checked).toBe(false);

		// Chọn lại "A" trên att-new-2 phải gửi PATCH thật tới att-new-2 (không bị coi là trùng baseline cũ).
		fireEvent.click(q1Radios[0] as HTMLElement);
		await waitFor(
			() => {
				expect(patchAnswerMock).toHaveBeenCalledWith(
					"att-new-2",
					0,
					"A",
					expect.anything(),
				);
			},
			{ timeout: 1500 },
		);
	});
});

describe("QuizTakeView — practice countdown timer & split-pane height safety", () => {
	const BASE_NOW = Date.parse("2026-11-24T10:03:00.000Z");
	const STARTED_AT = "2026-11-24T10:00:00.000Z";

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(BASE_NOW);
		resetServerClockForTests();
		localStorage.clear();
		mockQuizIsError = false;
		mockQuizError = null;
		mockStartIsPending = false;
		isHttpErrorMock.mockReset();
		isHttpErrorMock.mockReturnValue(false);
		isStudentOrgMismatchErrorMock.mockReset();
		isStudentOrgMismatchErrorMock.mockReturnValue(false);
		patchAnswerMock.mockClear();
		patchEssayMock.mockClear();
		submitMock.mockClear();
		navigateMock.mockClear();
		toastErrorMock.mockClear();
		startMutateMock.mockClear();
		isHttpErrorMock.mockReset().mockReturnValue(false);
		isStudentOrgMismatchErrorMock.mockReset().mockReturnValue(false);
		useQuizAudioStreamMock.mockClear();
		mockQuizIsError = false;
		mockQuizError = null;
		mockStartIsPending = false;
		mockDetail = {
			assignmentId: "",
			title: "Reading Practice Timed",
			due: "",
			dueAt: null,
			timeLimitSeconds: 1200,
			skill: "reading",
			part: "p1",
			type: "tfng",
			band: "7.0",
			intro: "",
			prompt: "",
			passage: "<p>Paragraph one.</p><p>Paragraph two.</p>",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{
					stem: "Question 1",
					opts: null,
					type: "tfng",
					pin: null,
				},
			],
			attempt: {
				id: "att-prac-1",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
				startedAt: STARTED_AT,
			},
		};
	});

	afterEach(() => {
		cleanup();
		resetServerClockForTests();
		vi.useRealTimers();
	});

	function renderPractice(serverAnswers: Record<string, string> = {}) {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		return render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-timed-1" }}
					serverAnswers={serverAnswers}
				/>
			</QueryClientProvider>,
		);
	}

	it("renders live MM:SS countdown badge, ticks every second, and compensates client clock skew", () => {
		renderPractice();
		const badge = screen.getByTestId("quiz-timer-badge");
		expect(badge.textContent).toBe("17:00");
		expect(badge.getAttribute("data-state")).toBe("running");
		expect(badge.getAttribute("aria-live")).toBeNull();

		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(badge.textContent).toBe("16:59");

		cleanup();

		// Client clock skewed +5m ahead of server → syncServerClock compensates back to 17:00
		const skewedNow = BASE_NOW + 300_000;
		vi.setSystemTime(skewedNow);
		syncServerClock(new Date(BASE_NOW).toISOString(), skewedNow);
		renderPractice();
		expect(screen.getByTestId("quiz-timer-badge").textContent).toBe("17:00");
	});

	it("switches to warn phase at threshold and transitions to soft expiry without auto-submit or lingering intervals", () => {
		// 10m limit, 8m elapsed -> 02:00 (warn)
		mockDetail = {
			...mockDetail,
			timeLimitSeconds: 600,
		};
		vi.setSystemTime(Date.parse(STARTED_AT) + 480_000);
		renderPractice();
		const warnBadge = screen.getByTestId("quiz-timer-badge");
		expect(warnBadge.textContent).toBe("02:00");
		expect(warnBadge.getAttribute("data-state")).toBe("warn");
		expect(screen.queryByTestId("quiz-time-expired-banner")).toBeNull();

		cleanup();

		// Reload on an already-expired attempt (10m05s elapsed) → immediate banner, 00:00, no interval, submit still enabled
		vi.setSystemTime(Date.parse(STARTED_AT) + 605_000);
		renderPractice();
		const expiredBadge = screen.getByTestId("quiz-timer-badge");
		expect(expiredBadge.textContent).toBe("00:00");
		expect(expiredBadge.getAttribute("data-state")).toBe("expired");
		expect(screen.getByTestId("quiz-time-expired-banner")).toBeTruthy();
		expect(vi.getTimerCount()).toBe(0);
		expect(submitMock).not.toHaveBeenCalled();
		const submitBtn = screen.getByRole("button", {
			name: "Nộp bài",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(false);

		cleanup();

		// Live tick crossing 00:01 → 00:00 clears running interval (1 → 0) and shows banner on the same instance
		vi.setSystemTime(Date.parse(STARTED_AT) + 599_000);
		renderPractice();
		const liveBadge = screen.getByTestId("quiz-timer-badge");
		expect(liveBadge.textContent).toBe("00:01");
		expect(liveBadge.getAttribute("data-state")).toBe("warn");
		expect(screen.queryByTestId("quiz-time-expired-banner")).toBeNull();
		expect(vi.getTimerCount()).toBe(1);

		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(liveBadge.textContent).toBe("00:00");
		expect(liveBadge.getAttribute("data-state")).toBe("expired");
		expect(screen.getByTestId("quiz-time-expired-banner")).toBeTruthy();
		expect(vi.getTimerCount()).toBe(0);
		expect(submitMock).not.toHaveBeenCalled();
	});

	it("keeps ticking from original startedAt while QuizResumeDialog is open on reload", () => {
		renderPractice({ "0": "TRUE" });
		expect(
			screen.getByText(
				"Bạn có bài làm chưa hoàn thành. Bạn có muốn tiếp tục không?",
			),
		).toBeTruthy();
		const badge = screen.getByTestId("quiz-timer-badge");
		expect(badge.textContent).toBe("17:00");

		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(badge.textContent).toBe("16:58");
	});

	it("hides timer badge on untimed practice and assignments, and displays static duration on start gate", () => {
		// Untimed practice
		mockDetail = { ...mockDetail, timeLimitSeconds: null };
		renderPractice();
		expect(screen.queryByTestId("quiz-timer-badge")).toBeNull();
		cleanup();

		// Assignment (timeLimitSeconds omitted)
		mockDetail = {
			...mockDetail,
			assignmentId: "ca-1",
			timeLimitSeconds: undefined,
		};
		const assignmentQc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={assignmentQc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-1" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("quiz-timer-badge")).toBeNull();
		cleanup();

		// Timed practice intro screen (attempt === null) → transition to in_progress mounts countdown timer
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			timeLimitSeconds: 1200,
			attempt: null,
		};
		const transitionQc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={transitionQc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-timed-1" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("quiz-timer-badge")).toBeNull();
		expect(screen.getByTestId("practice-intro-screen")).toBeTruthy();
		expect(screen.getByText("1 câu hỏi", { exact: true })).toBeTruthy();
		expect(screen.getByText("20 phút", { exact: true })).toBeTruthy();

		// Start resolves with server startedAt = BASE_NOW → timer mounts at 20:00 and ticks to 19:59
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-started-from-intro",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
				startedAt: new Date(BASE_NOW).toISOString(),
			},
		};
		rerender(
			<QueryClientProvider client={transitionQc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-timed-1" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("practice-intro-screen")).toBeNull();
		const startedBadge = screen.getByTestId("quiz-timer-badge");
		expect(startedBadge.textContent).toBe("20:00");
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(startedBadge.textContent).toBe("19:59");
	});

	it("locks Reading split-pane wrapper to lg:h-svh with min-h-0 flex-1 child around fillParent layout", () => {
		const { container } = renderPractice();
		const root = container.firstElementChild;
		expect(root?.className).toContain("lg:h-svh");
		expect(root?.className).toContain("lg:overflow-hidden");
		const splitWrapper = screen.getByTestId("reading-passage-pane")
			.parentElement?.parentElement;
		expect(splitWrapper?.className).toContain("min-h-0");
		expect(splitWrapper?.className).toContain("flex-1");
	});
});

describe("QuizTakeView — submitDisabledReason & QuizResumeDialog explanation", () => {
	const originalResizeObserver = globalThis.ResizeObserver;

	beforeAll(() => {
		globalThis.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		} as typeof ResizeObserver;
	});

	afterAll(() => {
		globalThis.ResizeObserver = originalResizeObserver;
	});

	beforeEach(() => {
		localStorage.clear();
		mockQuizIsError = false;
		mockQuizError = null;
		mockStartIsPending = false;
		isHttpErrorMock.mockReset();
		isHttpErrorMock.mockReturnValue(false);
		isStudentOrgMismatchErrorMock.mockReset();
		isStudentOrgMismatchErrorMock.mockReturnValue(false);
		patchAnswerMock.mockClear();
		patchEssayMock.mockClear();
		submitMock.mockClear();
		mockDetail = {
			assignmentId: "",
			title: "Reading Practice Resume",
			due: "",
			dueAt: null,
			timeLimitSeconds: 1200,
			skill: "reading",
			part: "p1",
			type: "tfng",
			band: "7.0",
			intro: "",
			prompt: "",
			passage: "<p>Paragraph one.</p>",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{
					stem: "Question 1",
					opts: null,
					type: "tfng",
					pin: null,
				},
			],
			attempt: {
				id: "att-resume-1",
				status: "in_progress",
				answers: { "0": "TRUE" },
				essay: "",
				media: null,
				startedAt: "2026-11-24T10:00:00.000Z",
			},
		};
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("prioritizes every submit-disabled reason deterministically", () => {
		const base = {
			attemptStatus: "in_progress",
			needsResumeDialog: false,
			isSubmitting: false,
			haltedReason: null as
				| "auth"
				| "submitted"
				| "org_mismatch"
				| "finalized"
				| null,
			isSpeaking: false,
			hasMedia: false,
			mediaUploading: false,
			hasPrimaryStore: true,
			hasHybridWriting: false,
			hasEssayStore: false,
		};

		expect(resolveSubmitDisabledReason(base)).toBeNull();
		expect(
			resolveSubmitDisabledReason({ ...base, attemptStatus: "submitted" }),
		).toBe("Bài làm không còn ở trạng thái đang làm.");
		expect(
			resolveSubmitDisabledReason({
				...base,
				needsResumeDialog: true,
				hasPrimaryStore: false,
			}),
		).toBe('Hãy chọn "Tiếp tục" trong hộp thoại để mở khóa nút nộp bài.');
		expect(resolveSubmitDisabledReason({ ...base, isSubmitting: true })).toBe(
			"Đang nộp bài…",
		);
		expect(resolveSubmitDisabledReason({ ...base, haltedReason: "auth" })).toBe(
			"Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại.",
		);
		expect(
			resolveSubmitDisabledReason({ ...base, haltedReason: "org_mismatch" }),
		).toBe("Tổ chức học tập vừa thay đổi — vui lòng tải lại trang.");
		expect(
			resolveSubmitDisabledReason({ ...base, haltedReason: "submitted" }),
		).toBe("Bài làm không còn ở trạng thái đang làm.");
		expect(
			resolveSubmitDisabledReason({
				...base,
				isSpeaking: true,
				hasMedia: false,
				mediaUploading: true,
			}),
		).toBe("Đang tải file bài nói lên — vui lòng chờ hoàn tất.");
		expect(
			resolveSubmitDisabledReason({
				...base,
				isSpeaking: true,
				hasMedia: false,
				mediaUploading: true,
				mediaExtracting: true,
			}),
		).toBe("Đang tách âm thanh từ video — vui lòng chờ hoàn tất.");
		expect(
			resolveSubmitDisabledReason({
				...base,
				isSpeaking: true,
				hasMedia: false,
				mediaUploading: false,
			}),
		).toBe("Bạn cần tải file bài nói lên trước khi nộp bài.");
		expect(
			resolveSubmitDisabledReason({ ...base, hasPrimaryStore: false }),
		).toBe("Đang khôi phục dữ liệu bài làm…");
		expect(
			resolveSubmitDisabledReason({
				...base,
				hasHybridWriting: true,
				hasEssayStore: false,
			}),
		).toBe("Đang khôi phục dữ liệu bài làm…");
	});

	it("explains locked submit inside QuizResumeDialog, traps Shift+Tab, and unlocks the same submit button on resume", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-resume-1" }}
					serverAnswers={{ "0": "TRUE" }}
				/>
			</QueryClientProvider>,
		);

		const dialog = screen.getByRole("alertdialog", {
			name: "Tiếp tục bài làm",
		});
		expect(
			within(dialog).getByText(
				"Bạn có bài làm chưa hoàn thành. Bạn có muốn tiếp tục không?",
			),
		).toBeTruthy();
		expect(within(dialog).getByTestId("quiz-dialog-helper").textContent).toBe(
			'Hãy chọn "Tiếp tục" để khôi phục bài làm và mở khóa nút "Nộp bài".',
		);

		// Focus starts on dialog card; Shift+Tab wraps inside modal to the last enabled button.
		expect(document.activeElement).toBe(dialog);
		fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
		const resumeBtn = within(dialog).getByRole("button", { name: "Tiếp tục" });
		expect(document.activeElement).toBe(resumeBtn);

		const submitBtn = screen.getByRole("button", {
			name: "Nộp bài",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);
		const describedById = submitBtn.getAttribute("aria-describedby");
		expect(describedById).toBeTruthy();
		expect(document.getElementById(describedById ?? "")?.textContent).toBe(
			'Hãy chọn "Tiếp tục" trong hộp thoại để mở khóa nút nộp bài.',
		);

		fireEvent.click(resumeBtn);

		expect(
			screen.queryByRole("alertdialog", { name: "Tiếp tục bài làm" }),
		).toBeNull();
		// Same DOM button node stays mounted across disabled -> enabled transition.
		expect(submitBtn.isConnected).toBe(true);
		expect(submitBtn.disabled).toBe(false);
		expect(submitBtn.getAttribute("aria-describedby")).toBeNull();
	});

	it("reveals hover tooltip and aria-describedby on non-modal disabled submit button (Speaking without media)", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		mockDetail = {
			...mockDetail,
			assignmentId: "ca-speak-1",
			skill: "speaking",
			part: "part2",
			type: "cue",
			passage: "",
			questions: [],
			attempt: {
				id: "att-speak-1",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-speak-1" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		const submitBtn = screen.getByRole("button", {
			name: "Nộp bài",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);
		const describedById = submitBtn.getAttribute("aria-describedby");
		expect(describedById).toBeTruthy();
		expect(document.getElementById(describedById ?? "")?.textContent).toBe(
			"Bạn cần tải file bài nói lên trước khi nộp bài.",
		);

		// Tooltip portal must not exist before hover (guards against sr-only phantom pass).
		expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

		fireEvent.mouseEnter(screen.getByTestId("submit-disabled-trigger"));

		await waitFor(() => {
			expect(
				document.querySelector('[data-slot="tooltip-content"]')?.textContent,
			).toBe("Bạn cần tải file bài nói lên trước khi nộp bài.");
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("does not render the instruction guide box on active Speaking take screens (part1 and part2)", () => {
		const partCases = [
			{
				part: "part1",
				type: "interview",
				prompt: "<p>1. Where is your hometown?</p>",
				cueTopic: "",
				cuePoints: "",
				expectedText: "Where is your hometown?",
			},
			{
				part: "part2",
				type: "cue",
				prompt: "",
				cueTopic: "a place you like to visit",
				cuePoints: "where it is\nwhat you do there",
				expectedText: "Describe a place you like to visit.",
			},
		] as const;

		for (const partCase of partCases) {
			mockDetail = {
				...mockDetail,
				assignmentId: `ca-speak-${partCase.part}`,
				title: `Speaking ${partCase.part}`,
				skill: "speaking",
				part: partCase.part,
				type: partCase.type,
				passage: "",
				prompt: partCase.prompt,
				cueTopic: partCase.cueTopic,
				cuePoints: partCase.cuePoints,
				questions: [],
				writing: undefined,
				attempt: {
					id: `att-speak-guide-${partCase.part}`,
					status: "in_progress",
					answers: {},
					essay: "",
					media: null,
				},
			};
			const qc = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const { container } = render(
				<QueryClientProvider client={qc}>
					<QuizTakeView
						source={{ kind: "assignment", id: `ca-speak-${partCase.part}` }}
						serverAnswers={{}}
					/>
				</QueryClientProvider>,
			);

			expect(
				screen.queryByRole("region", { name: "Hướng dẫn làm bài" }),
			).toBeNull();
			expect(container.textContent).not.toContain("Hướng dẫn làm bài");
			expect(container.textContent).not.toContain("Lưu ý khi quay video");
			expect(container.textContent).not.toContain("20–30 giây");
			expect(container.textContent).not.toContain("1 phút chuẩn bị");
			expect(container.textContent).toContain(partCase.expectedText);
			expect(
				screen.getByRole("heading", { name: "Bài nói của bạn" }),
			).toBeTruthy();
			expect(screen.getByText("Tải file bài nói lên để nộp bài.")).toBeTruthy();
			expect(screen.getByTestId("navigator-progress").textContent).toBe(
				"Chưa tải file bài nói",
			);
			cleanup();
		}
	});

	it("closes tooltip cleanly and prevents stale reopening across disabled -> enabled -> disabled transitions", async () => {
		const reasonA = "Lý do khóa ban đầu.";
		const reasonB = "Lý do khóa mới.";
		const { rerender } = render(
			<QuizRuntimeHeader
				title="Speaking Test"
				saveState={null}
				onSubmitClick={() => undefined}
				submitDisabled
				submitDisabledReason={reasonA}
			/>,
		);

		fireEvent.mouseEnter(screen.getByTestId("submit-disabled-trigger"));
		await waitFor(() => {
			expect(
				document.querySelector('[data-slot="tooltip-content"]')?.textContent,
			).toBe(reasonA);
		});

		// Transition to enabled while hovered (without mouseLeave): tooltip must close and stay closed.
		rerender(
			<QuizRuntimeHeader
				title="Speaking Test"
				saveState="saved"
				onSubmitClick={() => undefined}
				submitDisabled={false}
				submitDisabledReason={null}
			/>,
		);
		await waitFor(() => {
			const popup = document.querySelector('[data-slot="tooltip-content"]');
			expect(popup === null || popup.className.includes("hidden")).toBe(true);
		});

		const enabledButton = screen.getByRole("button", { name: "Nộp bài" });
		fireEvent.mouseLeave(enabledButton.parentElement as HTMLElement);
		fireEvent.mouseEnter(enabledButton.parentElement as HTMLElement);
		expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

		// Transition back to disabled with a new reason: must NOT auto-open without a fresh hover.
		rerender(
			<QuizRuntimeHeader
				title="Speaking Test"
				saveState={null}
				onSubmitClick={() => undefined}
				submitDisabled
				submitDisabledReason={reasonB}
			/>,
		);
		expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

		fireEvent.mouseLeave(screen.getByTestId("submit-disabled-trigger"));
		fireEvent.mouseEnter(screen.getByTestId("submit-disabled-trigger"));
		await waitFor(() => {
			expect(
				document.querySelector('[data-slot="tooltip-content"]')?.textContent,
			).toBe(reasonB);
		});
	});

	it("skips disabled confirm button in QuizDialog focus trap for Shift+Tab and Tab", () => {
		render(
			<QuizStartDialog
				open
				starting
				onStart={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		const dialog = screen.getByRole("alertdialog", {
			name: "Bắt đầu làm bài",
		});
		const cancelBtn = within(dialog).getByRole("button", { name: "Quay lại" });
		const startBtn = within(dialog).getByRole("button", {
			name: "Bắt đầu",
		}) as HTMLButtonElement;
		expect(startBtn.disabled).toBe(true);
		expect(document.activeElement).toBe(dialog);

		fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
		expect(document.activeElement).toBe(cancelBtn);

		fireEvent.keyDown(dialog, { key: "Tab", shiftKey: false });
		expect(document.activeElement).toBe(cancelBtn);
	});

	it("halts primary store and disables submit with auth reason when Speaking media delete returns 401", async () => {
		isHttpErrorMock.mockImplementation(
			(err: unknown) =>
				typeof err === "object" && err !== null && "status" in err,
		);
		deleteQuizMediaMock.mockReset();
		deleteQuizMediaMock.mockRejectedValueOnce({ status: 401 });
		mockDetail = {
			...mockDetail,
			assignmentId: "ca-speak-auth",
			skill: "speaking",
			part: "part2",
			type: "cue",
			passage: "",
			questions: [],
			attempt: {
				id: "att-speak-auth",
				status: "in_progress",
				answers: {},
				essay: "",
				media: {
					name: "speaking.mp3",
					type: "audio/mpeg",
					size: 2048,
					uploadedAt: "2026-11-24T10:00:00.000Z",
				},
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-speak-auth" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		const submitBtn = screen.getByRole("button", {
			name: "Nộp bài",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(false);

		// Open Speaking delete confirm dialog and confirm deletion → 401 triggers onAuthError.
		fireEvent.click(screen.getByRole("button", { name: "Xoá" }));
		const confirmDialog = screen.getByRole("alertdialog", {
			name: "Xoá file bài nói?",
		});
		fireEvent.click(within(confirmDialog).getByRole("button", { name: "Xoá" }));

		await waitFor(() => {
			expect(screen.getByTestId("auth-error-banner")).toBeTruthy();
		});
		expect(submitBtn.disabled).toBe(true);
		const describedById = submitBtn.getAttribute("aria-describedby");
		expect(describedById).toBeTruthy();
		expect(document.getElementById(describedById ?? "")?.textContent).toBe(
			"Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại.",
		);
	});

	it("preserves full 44-word Writing draft when clicking Tiếp tục with a stale 'In my ' mirror in localStorage (#1065)", async () => {
		const FULL_44_WORD_DRAFT =
			"In my opinion, governments should invest heavily in public transportation because reliable buses and trains reduce traffic congestion, lower carbon emissions in crowded cities, and help commuters save money every single day while encouraging healthier urban lifestyles for all citizens across the country today.";
		mockDetail = {
			...mockDetail,
			assignmentId: "ca-w-1065",
			title: "[Integration test 2] Writing Task 2 mini 26/11",
			skill: "writing",
			part: "task2",
			type: "discuss",
			passage: "",
			questions: [],
			writing: undefined,
			attempt: {
				id: "att-writing-1065",
				status: "in_progress",
				answers: {},
				essay: FULL_44_WORD_DRAFT,
				media: null,
			},
		};
		localStorage.setItem(
			quizAttemptMirrorKey("att-writing-1065"),
			JSON.stringify({ t: 100, answers: { "0": "In my " } }),
		);

		vi.useFakeTimers();
		try {
			const qc = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			render(
				<QueryClientProvider client={qc}>
					<QuizTakeView
						source={{ kind: "assignment", id: "ca-w-1065" }}
						serverAnswers={{ "0": FULL_44_WORD_DRAFT }}
					/>
				</QueryClientProvider>,
			);

			const dialog = screen.getByRole("alertdialog", {
				name: "Tiếp tục bài làm",
			});
			const textarea = screen.getByLabelText(
				"Bài viết của bạn",
			) as HTMLTextAreaElement;
			expect(textarea.value).toBe(FULL_44_WORD_DRAFT);

			fireEvent.click(within(dialog).getByRole("button", { name: "Tiếp tục" }));

			expect(
				screen.queryByRole("alertdialog", { name: "Tiếp tục bài làm" }),
			).toBeNull();
			expect(textarea.value).toBe(FULL_44_WORD_DRAFT);
			expect(screen.getByTestId("essay-word-count").textContent).toBe("44");
			expect(
				localStorage.getItem(quizAttemptMirrorKey("att-writing-1065")),
			).toBeNull();

			await act(async () => {
				await vi.advanceTimersByTimeAsync(1500);
			});
			expect(patchEssayMock).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it("flushes pending answer to the old attemptId's sender when attemptId transitions to null or a new id", () => {
		const calls: Array<{ id: string; q: number; value: string }> = [];
		const activeStoreRef: {
			current: ReturnType<typeof useQuizAttemptStore>;
		} = { current: null };

		function HookHarness({ attemptId }: { attemptId: string | null }) {
			activeStoreRef.current = useQuizAttemptStore({
				attemptId,
				serverAnswers: {},
				send: async (q, value) => {
					calls.push({ id: attemptId ?? "", q, value });
				},
			});
			return null;
		}

		const { rerender } = render(<HookHarness attemptId="att-old" />);
		expect(activeStoreRef.current).not.toBeNull();
		activeStoreRef.current?.setAnswer(0, "unsent-draft");

		rerender(<HookHarness attemptId={null} />);
		expect(calls).toEqual([{ id: "att-old", q: 0, value: "unsent-draft" }]);
	});
});

describe("QuizTakeView — submit confirmation dialog (#981)", () => {
	const originalResizeObserver = globalThis.ResizeObserver;

	beforeAll(() => {
		globalThis.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		} as typeof ResizeObserver;
	});

	afterAll(() => {
		globalThis.ResizeObserver = originalResizeObserver;
	});

	beforeEach(() => {
		localStorage.clear();
		patchAnswerMock.mockClear();
		patchEssayMock.mockClear();
		submitMock.mockReset().mockResolvedValue({
			correctCount: 2,
			totalCount: 2,
			wrongCount: 0,
			skippedCount: 0,
		});
		useQuizAudioStreamMock.mockClear();
		navigateMock.mockClear();
		toastErrorMock.mockClear();
		startMutateMock.mockReset();
		isHttpErrorMock.mockReset().mockReturnValue(false);
		isStudentOrgMismatchErrorMock.mockReset().mockReturnValue(false);
		mockQuizIsError = false;
		mockQuizError = null;
		mockStartIsPending = false;
		Object.defineProperty(window, "location", {
			configurable: true,
			value: { assign: vi.fn(), href: "http://localhost:8003" },
		});
		mockDetail = {
			assignmentId: "ca-981-1",
			title: "Grammar quick check 26/11",
			due: "2026-11-30",
			skill: "grammar",
			part: "tenses",
			type: "mcq",
			band: "6.5",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{
					stem: "She ___ coffee every morning.",
					opts: ["drink", "drinks", "drinking", "drank"],
					type: "mcq",
					pin: null,
				},
				{
					stem: "They ___ home early.",
					opts: ["go", "goes", "went", "gone"],
					type: "mcq",
					pin: null,
				},
			],
			attempt: {
				id: "att-981-1",
				status: "in_progress",
				answers: { "0": "B", "1": "A" },
				essay: "",
				media: null,
			},
		};
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it("resolves all 8 submit dialog copy branches cleanly", () => {
		const base = {
			unansweredCount: 0,
			totalQuestions: 5,
			isWriting: false,
			isSpeaking: false,
			hasHybridWriting: false,
			essayGuardOpen: false,
			essayEmpty: false,
			wordCount: 0,
			minWords: null as number | null,
		};

		// 4 warning branches (tone: danger)
		expect(
			resolveSubmitDialogCopy({
				...base,
				unansweredCount: 2,
				hasHybridWriting: true,
				essayGuardOpen: true,
				essayEmpty: true,
				minWords: 250,
			}),
		).toEqual({
			title: "Còn câu chưa trả lời và bài viết chưa hoàn chỉnh",
			description:
				"Bạn còn 2 câu trắc nghiệm chưa trả lời và phần Writing đang để trống. Bạn có muốn nộp bài ngay không?",
			tone: "danger",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				unansweredCount: 1,
				hasHybridWriting: true,
				essayGuardOpen: true,
				essayEmpty: false,
				wordCount: 40,
				minWords: 250,
			}),
		).toEqual({
			title: "Còn câu chưa trả lời và bài viết chưa hoàn chỉnh",
			description:
				"Bạn còn 1 câu trắc nghiệm chưa trả lời và bài viết có 40/250 từ. Bạn có muốn nộp bài ngay không?",
			tone: "danger",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isWriting: true,
				essayGuardOpen: true,
				essayEmpty: true,
				minWords: 150,
			}),
		).toEqual({
			title: "Bạn chưa viết bài",
			description:
				"Bài viết đang trống. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết.",
			tone: "danger",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isWriting: true,
				essayGuardOpen: true,
				essayEmpty: false,
				wordCount: 80,
				minWords: 150,
			}),
		).toEqual({
			title: "Bài viết chưa đủ số từ",
			description:
				"Bài viết có 80/150 từ. Bài thi IELTS thiếu từ sẽ bị trừ điểm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết.",
			tone: "danger",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				unansweredCount: 3,
			}),
		).toEqual({
			title: "Bạn còn câu hỏi chưa làm",
			description:
				"Bạn còn 3 câu hỏi chưa làm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể thay đổi đáp án.",
			tone: "danger",
		});

		// 4 complete confirmation branches (tone: default)
		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isSpeaking: true,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"File bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isSpeaking: true,
				mediaCount: 3,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"3 file bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isSpeaking: true,
				mediaCount: 2,
				failedUploadCount: 1,
			}),
		).toEqual({
			title: "Một số file chưa được tải lên",
			description:
				"Hiện có 2 file bài nói đã tải lên thành công và 1 file bị lỗi sẽ không được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài ngay không?",
			tone: "danger",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isWriting: true,
				wordCount: 260,
				minWords: 250,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Bài viết của bạn có 260 từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				isWriting: true,
				wordCount: 95,
				minWords: null,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Bài viết của bạn có 95 từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				hasHybridWriting: true,
				wordCount: 255,
				minWords: 250,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Bạn đã hoàn thành 5 câu hỏi và bài viết (255 từ). Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
				hasHybridWriting: true,
				wordCount: 160,
				minWords: 150,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Bài viết của bạn có 160 từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(resolveSubmitDialogCopy({ ...base })).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Bạn đã trả lời tất cả 5 câu hỏi. Sau khi nộp, bạn không thể thay đổi đáp án. Bạn có muốn nộp bài không?",
			tone: "default",
		});

		expect(
			resolveSubmitDialogCopy({
				...base,
				totalQuestions: 0,
			}),
		).toEqual({
			title: "Xác nhận nộp bài",
			description:
				"Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?",
			tone: "default",
		});
	});

	it("opens confirmation on complete objective quiz, cancels via Quay lại or Escape restoring focus without submitting, and submits on confirm", async () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-981-1" }}
					serverAnswers={{ "0": "B", "1": "A" }}
				/>
			</QueryClientProvider>,
		);

		const resumeDialog = screen.getByRole("alertdialog", {
			name: "Tiếp tục bài làm",
		});
		fireEvent.click(
			within(resumeDialog).getByRole("button", { name: "Tiếp tục" }),
		);

		const headerSubmitBtn = screen.getByRole("button", { name: "Nộp bài" });
		headerSubmitBtn.focus();
		fireEvent.click(headerSubmitBtn);

		const confirmDialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		expect(confirmDialog.textContent).toContain(
			"Bạn đã trả lời tất cả 2 câu hỏi.",
		);
		expect(submitMock).not.toHaveBeenCalled();

		// Cancel via "Quay lại" -> closes and restores focus to header Nộp bài button
		fireEvent.click(
			within(confirmDialog).getByRole("button", { name: "Quay lại" }),
		);
		expect(
			screen.queryByRole("alertdialog", { name: "Xác nhận nộp bài" }),
		).toBeNull();
		expect(document.activeElement).toBe(headerSubmitBtn);
		expect(submitMock).not.toHaveBeenCalled();

		// Reopen then cancel via Escape -> closes and restores focus to header Nộp bài button
		fireEvent.click(headerSubmitBtn);
		await screen.findByRole("alertdialog", { name: "Xác nhận nộp bài" });
		fireEvent.keyDown(document, { key: "Escape" });
		expect(
			screen.queryByRole("alertdialog", { name: "Xác nhận nộp bài" }),
		).toBeNull();
		expect(document.activeElement).toBe(headerSubmitBtn);
		expect(submitMock).not.toHaveBeenCalled();

		// Reopen and confirm submit
		fireEvent.click(headerSubmitBtn);
		const dialogAgain = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		fireEvent.click(
			within(dialogAgain).getByRole("button", { name: "Nộp bài" }),
		);
		await waitFor(() => {
			expect(submitMock).toHaveBeenCalledTimes(1);
			expect(submitMock).toHaveBeenCalledWith("att-981-1");
		});
	});

	it("opens confirmation for complete Writing (>=250 words) and complete Speaking before submitting", async () => {
		const longEssay = Array.from({ length: 255 }, (_, i) => `word${i}`).join(
			" ",
		);
		mockDetail = {
			...mockDetail,
			assignmentId: "ca-981-w",
			skill: "writing",
			part: "task2",
			type: "discuss",
			questions: [],
			attempt: {
				id: "att-981-w",
				status: "in_progress",
				answers: {},
				essay: longEssay,
				media: null,
			},
		};
		const qc1 = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc1}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-981-w" }}
					serverAnswers={{ "0": longEssay }}
				/>
			</QueryClientProvider>,
		);
		fireEvent.click(
			within(
				screen.getByRole("alertdialog", { name: "Tiếp tục bài làm" }),
			).getByRole("button", { name: "Tiếp tục" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const writingDialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		expect(writingDialog.textContent).toContain("Bài viết của bạn có 255 từ.");
		expect(
			within(writingDialog).getByRole("button", { name: "Nộp bài" }).className,
		).not.toContain("bg-destructive");
		expect(submitMock).not.toHaveBeenCalled();
		cleanup();

		mockDetail = {
			...mockDetail,
			assignmentId: "ca-981-s",
			skill: "speaking",
			part: "part2",
			type: "cue",
			questions: [],
			attempt: {
				id: "att-981-s",
				status: "in_progress",
				answers: {},
				essay: "",
				media: {
					name: "very-long-speaking-filename-without-spaces-0123456789.mp3",
					type: "audio/mpeg",
					size: 2048,
					uploadedAt: "2026-11-30T01:00:00.000Z",
				},
			},
		};
		const qc2 = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc2}>
				<QuizTakeView
					source={{ kind: "assignment", id: "ca-981-s" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const speakingDialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		expect(speakingDialog.textContent).toContain(
			"File bài nói đã tải lên sẽ được gửi đi.",
		);
		expect(speakingDialog.textContent).not.toContain(
			"very-long-speaking-filename",
		);
		expect(submitMock).not.toHaveBeenCalled();
	});

	it("blocks double-submit on rapid confirm clicks and allows retry after error", async () => {
		let rejectSubmit!: (err: unknown) => void;
		submitMock.mockImplementationOnce(
			() =>
				new Promise((_, reject) => {
					rejectSubmit = reject;
				}),
		);
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			attempt: {
				id: "att-981-dbl",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-981-dbl" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		// Answer both questions so it's complete
		const q1 = screen
			.getByRole("radiogroup", { name: "Câu 1" })
			.querySelectorAll('input[type="radio"]');
		const q2 = screen
			.getByRole("radiogroup", { name: "Câu 2" })
			.querySelectorAll('input[type="radio"]');
		fireEvent.click(q1[0] as HTMLElement);
		fireEvent.click(q2[0] as HTMLElement);

		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const dialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		const confirmBtn = within(dialog).getByRole("button", { name: "Nộp bài" });
		fireEvent.click(confirmBtn);
		fireEvent.click(confirmBtn);

		await waitFor(() => {
			expect(submitMock).toHaveBeenCalledTimes(1);
		});

		await act(async () => {
			rejectSubmit(new Error("network down"));
		});

		await waitFor(() => {
			expect(toastErrorMock).toHaveBeenCalledWith(
				"Không nộp được bài",
				expect.anything(),
			);
		});

		// Retry after failure works
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const retryDialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		fireEvent.click(
			within(retryDialog).getByRole("button", { name: "Nộp bài" }),
		);
		await waitFor(() => {
			expect(submitMock).toHaveBeenCalledTimes(2);
		});
	});

	it("keeps confirm dialog open without stealing focus on soft timer expiry, closes on retake/attempt change, and auto-closes when submit becomes disabled", async () => {
		vi.useFakeTimers();
		const STARTED_AT = "2026-11-30T00:00:00.000Z";
		vi.setSystemTime(Date.parse(STARTED_AT) + 599_000);
		mockDetail = {
			...mockDetail,
			assignmentId: "",
			timeLimitSeconds: 600,
			attempt: {
				id: "att-981-timer",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
				startedAt: STARTED_AT,
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-981-state" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const dialog = screen.getByRole("alertdialog", {
			name: "Bạn còn câu hỏi chưa làm",
		});
		const cancelBtn = within(dialog).getByRole("button", { name: "Quay lại" });
		cancelBtn.focus();
		expect(document.activeElement).toBe(cancelBtn);

		// Timer expires 00:01 -> 00:00 while dialog is open: stays open, keeps focus on cancelBtn
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(screen.getByTestId("quiz-time-expired-banner")).toBeTruthy();
		expect(
			screen.getByRole("alertdialog", { name: "Bạn còn câu hỏi chưa làm" }),
		).toBeTruthy();
		expect(document.activeElement).toBe(cancelBtn);

		// Attempt transitions in_progress -> null -> new attempt: dialog must NOT leak to att-new
		mockDetail = { ...mockDetail, attempt: null };
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-981-state" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByRole("alertdialog")).toBeNull();

		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-981-new",
				status: "in_progress",
				answers: {},
				essay: "",
				media: null,
				startedAt: new Date(Date.now()).toISOString(),
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-981-state" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByRole("alertdialog")).toBeNull();

		// Open dialog on new attempt, then attempt flips to submitted -> auto-closes
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		expect(
			screen.getByRole("alertdialog", { name: "Bạn còn câu hỏi chưa làm" }),
		).toBeTruthy();
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-981-new",
				status: "submitted",
				answers: {},
				essay: "",
				media: null,
			},
		};
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "practice", testId: "test-981-state" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);
		expect(screen.queryByRole("alertdialog")).toBeNull();
	});

	it("handles Escape from document.body, preserves focus across parent rerender, and ignores backdrop clicks in QuizDialog", () => {
		const onCancel = vi.fn();
		const { rerender } = render(
			<QuizDialog
				open
				title="Xác nhận nộp bài"
				description="Nội dung"
				confirmLabel="Nộp bài"
				cancelLabel="Quay lại"
				onConfirm={() => undefined}
				onCancel={onCancel}
			/>,
		);
		const dialog = screen.getByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		const cancelBtn = within(dialog).getByRole("button", { name: "Quay lại" });
		cancelBtn.focus();
		expect(document.activeElement).toBe(cancelBtn);

		// Parent rerender with new text while open does not steal focus back to card
		rerender(
			<QuizDialog
				open
				title="Xác nhận nộp bài"
				description="Nội dung cập nhật"
				confirmLabel="Nộp bài"
				cancelLabel="Quay lại"
				onConfirm={() => undefined}
				onCancel={onCancel}
			/>,
		);
		expect(document.activeElement).toBe(cancelBtn);

		// Backdrop click does NOT call onCancel
		fireEvent.click(dialog.parentElement as HTMLElement);
		expect(onCancel).not.toHaveBeenCalled();

		// Even if focus falls back to document.body, Escape still triggers onCancel
		cancelBtn.blur();
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it("LMS-FB-29: Start Gate thoát thẳng về /classes/$classId?tab=assignments (fallback '/' khi không có classId) và chặn returnTo ngoại lai", () => {
		const qc = new QueryClient();
		// 1) Assignment có classId, không có returnTo -> thoát về /classes/cls-42?tab=assignments không hỏi Exit Guard
		mockDetail = {
			assignmentId: "a-class-exit",
			classId: "cls-42",
			title: "Homework Class 42",
			due: "2026-12-20",
			dueAt: null,
			skill: "reading",
			part: "p1",
			type: "mcq",
			band: "6.0",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [{ stem: "Q1", opts: ["A", "B"], type: "mcq", pin: null }],
			attempt: null,
		};
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-class-exit" }}
					serverAnswers={{}}
					returnTo="https://evil.com"
				/>
			</QueryClientProvider>,
		);

		const headerLink = screen.getByRole("link", {
			name: "Danh sách bài tập",
		});
		expect(headerLink.getAttribute("href")).toBe(
			"/classes/cls-42?tab=assignments",
		);
		// Start Gate: bấm Quay lại trên Start Dialog thoát thẳng tới tab Assignments của lớp
		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/classes/$classId",
			params: { classId: "cls-42" },
			search: { tab: "assignments" },
		});

		// 2) Assignment không có classId + returnTo //evil.com -> fallback "/"
		navigateMock.mockClear();
		mockDetail = { ...mockDetail, classId: null };
		rerender(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-class-exit" }}
					serverAnswers={{}}
					returnTo="//evil.com"
				/>
			</QueryClientProvider>,
		);
		expect(
			screen.getByRole("link", { name: "Thoát" }).getAttribute("href"),
		).toBe("/");
	});

	it("LMS-FB-29: Exit Guard Modal chỉ hiện khi đang in_progress có nội dung làm dở; chọn Tiếp tục làm ở lại, chọn Thoát quay về lớp", async () => {
		const qc = new QueryClient();
		mockDetail = {
			assignmentId: "a-guard-exit",
			classId: "cls-88",
			title: "Homework Class 88",
			due: "2026-12-20",
			dueAt: null,
			skill: "reading",
			part: "p1",
			type: "mcq",
			band: "6.0",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{ stem: "Q1", opts: ["Alpha", "Beta"], type: "mcq", pin: null },
			],
			attempt: {
				id: "att-guard-88",
				status: "in_progress",
				startedAt: "2026-12-01T00:00:00.000Z",
				answers: {},
				media: null,
			},
		};
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-guard-exit" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		// Chưa làm câu nào & đã saved → Link thoát thẳng, không có Exit Guard button
		expect(screen.queryByTestId("quiz-exit-button")).toBeNull();
		expect(
			screen
				.getByRole("link", { name: "Danh sách bài tập" })
				.getAttribute("href"),
		).toBe("/classes/cls-88?tab=assignments");

		// Học viên chọn đáp án câu 1 → chuyển sang nút có Exit Guard
		fireEvent.click(screen.getByRole("radio", { name: /Alpha/ }));
		const exitBtn = await screen.findByTestId("quiz-exit-button");
		fireEvent.click(exitBtn);

		const dialog = screen.getByRole("alertdialog", {
			name: "Rời khỏi bài làm?",
		});
		expect(dialog).toBeTruthy();

		// Bấm "Tiếp tục làm" → đóng dialog, không điều hướng
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Tiếp tục làm" }),
		);
		expect(
			screen.queryByRole("alertdialog", { name: "Rời khỏi bài làm?" }),
		).toBeNull();
		expect(navigateMock).not.toHaveBeenCalled();

		// Mở lại và bấm nút thoát thứ hai → flush & điều hướng về /classes/cls-88?tab=assignments
		fireEvent.click(screen.getByTestId("quiz-exit-button"));
		const dialog2 = screen.getByRole("alertdialog", {
			name: "Rời khỏi bài làm?",
		});
		const confirmExitBtn = within(dialog2).getByRole("button", {
			name: /^(Lưu & Thoát|Thoát)$/,
		});
		fireEvent.click(confirmExitBtn);
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/classes/$classId",
			params: { classId: "cls-88" },
			search: { tab: "assignments" },
		});
	});

	it("LMS-FB-29: giữ ?returnTo= hợp lệ khi nộp bài sang trang Summary và bỏ qua returnTo ngoại lai", async () => {
		const assignSpy = window.location.assign as ReturnType<typeof vi.fn>;
		assignSpy.mockClear();

		const qc = new QueryClient();
		mockDetail = {
			assignmentId: "a-submit-ret",
			classId: "cls-99",
			title: "Submit ReturnTo Quiz",
			due: "2026-12-20",
			dueAt: null,
			skill: "reading",
			part: "p1",
			type: "mcq",
			band: "6.0",
			intro: "",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [
				{ stem: "Q1", opts: ["Alpha", "Beta"], type: "mcq", pin: null },
			],
			attempt: {
				id: "att-ret-1",
				status: "in_progress",
				startedAt: "2026-12-01T00:00:00.000Z",
				answers: {},
				media: null,
			},
		};

		const { unmount } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-submit-ret" }}
					serverAnswers={{}}
					returnTo="/classes/cls-99?tab=assignments"
				/>
			</QueryClientProvider>,
		);

		// Chọn 1 đáp án rồi bấm Nộp bài trong header → xác nhận trong modal nộp bài
		fireEvent.click(screen.getByRole("radio", { name: /Alpha/ }));
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const submitDialog = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		fireEvent.click(
			within(submitDialog).getByRole("button", { name: "Nộp bài" }),
		);

		await waitFor(() => {
			expect(assignSpy).toHaveBeenCalledWith(
				"/student/learn/quizzes/attempt/att-ret-1?returnTo=%2Fclasses%2Fcls-99%3Ftab%3Dassignments",
			);
		});

		// Trường hợp returnTo ngoại lai → không gắn query returnTo
		unmount();
		assignSpy.mockClear();
		mockDetail = {
			...mockDetail,
			attempt: {
				id: "att-ret-2",
				status: "in_progress",
				startedAt: "2026-12-01T00:00:00.000Z",
				answers: {},
				media: null,
			},
		};
		render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-submit-ret" }}
					serverAnswers={{}}
					returnTo="https://evil.com/phish"
				/>
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByRole("radio", { name: /Alpha/ }));
		fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
		const submitDialog2 = await screen.findByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		fireEvent.click(
			within(submitDialog2).getByRole("button", { name: "Nộp bài" }),
		);
		await waitFor(() => {
			expect(assignSpy).toHaveBeenCalledWith(
				"/student/learn/quizzes/attempt/att-ret-2",
			);
		});
	});

	it("renders classify board with widened 960px main container and deterministic shuffleSeed", () => {
		mockDetail = {
			...mockDetail,
			assignmentId: "a-cls-1",
			skill: "listening",
			part: "s1",
			type: "classify",
			band: "6.5",
			intro: "<p>Sort words by vowel sound</p>",
			prompt: "",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			hasAudio: false,
			imageUrl: "",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			questions: [
				{ stem: "say", opts: null, type: "classify", pin: null },
				{ stem: "top", opts: null, type: "classify", pin: null },
			],
			attempt: {
				id: "att-cls-1",
				status: "in_progress",
				startedAt: "2026-12-01T00:00:00.000Z",
				answers: {},
				media: null,
			},
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<QuizTakeView
					source={{ kind: "assignment", id: "a-cls-1" }}
					serverAnswers={{}}
				/>
			</QueryClientProvider>,
		);

		const main = container.querySelector("main");
		expect(main?.className).toContain("max-w-[960px]");
		expect(screen.getByTestId("classify-board")).toBeTruthy();
		expect(screen.getByTestId("classify-col-header-A").textContent).toBe(
			"/eɪ/",
		);
		expect(screen.getByTestId("classify-col-example-A").textContent).toContain(
			"place",
		);
		expect(screen.getByTestId("classify-col-example-A").textContent).toContain(
			"Ví dụ",
		);
		expect(screen.getByTestId("classify-col-header-B").textContent).toBe("/ɒ/");
		expect(container.textContent).not.toContain("\t");
	});
});
