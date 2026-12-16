// @vitest-environment jsdom
import type { TeacherAutoSubmission } from "@teacher-os/api/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AutoSubmissionView } from "./auto-submission-view";

afterEach(cleanup);

function makeAutoSubmission(
	overrides: Partial<TeacherAutoSubmission> = {},
): TeacherAutoSubmission {
	return {
		kind: "auto",
		attemptId: "att-mc-1",
		classAssignmentId: "ca-1",
		classId: "cl-1",
		className: "IELTS Foundation 5.5 (Test)",
		title: "[Integration test] Grammar quick check 26/11",
		due: "2026-11-30",
		student: { id: "st-1", name: "Grok Test Student" },
		skill: "grammar",
		part: "tenses",
		startedAt: "2026-11-26T08:25:00.000Z",
		submittedAt: "2026-11-26T08:29:00.000Z",
		correctCount: 2,
		wrongCount: 1,
		skippedCount: 0,
		totalCount: 3,
		items: [
			{ verdict: "correct", key: "B", answer: "B" },
			{ verdict: "wrong", key: "C", answer: "A" },
			{ verdict: "correct", key: "C", answer: "C" },
		],
		detail: {
			skill: "grammar",
			type: "mcq",
			band: "5.5",
			intro: "Choose the correct answer.",
			prompt: "<p>Complete the sentences.</p>",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			note: "Xem lại thì quá khứ đơn.",
		},
		questions: [
			{
				stem: "She ___ coffee every morning.",
				opts: ["drink", "drinks", "drinking", "drank"],
				type: "mcq",
				pin: null,
				key: "B",
				alts: "",
				verdict: "correct",
				answer: "B",
			},
			{
				stem: "They ___ the project yesterday.",
				opts: ["finish", "finishes", "finished", "finishing"],
				type: "mcq",
				pin: null,
				key: "C",
				alts: "",
				verdict: "wrong",
				answer: "A",
				explanation: "Yesterday requires simple past.",
			},
			{
				stem: "We ___ here since 2020.",
				opts: ["live", "lived", "have lived", "living"],
				type: "mcq",
				pin: null,
				key: "C",
				alts: "",
				verdict: "correct",
				answer: "C",
			},
		],
		...overrides,
	};
}

describe("AutoSubmissionView (#978)", () => {
	it("renders score card, compact answer list, questions with 'Học viên trả lời', correct keys, and explanations", () => {
		render(<AutoSubmissionView submission={makeAutoSubmission()} />);

		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("2");
		expect(screen.getByText("trên tổng 3 câu")).toBeTruthy();
		expect(screen.getByTestId("attempt-compact-list")).toBeTruthy();
		expect(screen.getByText(/Học viên trả lời:/)).toBeTruthy();
		expect(screen.queryByText(/Bạn trả lời:/)).toBeNull();
		expect(screen.getByText("Học viên chọn")).toBeTruthy();
		expect(screen.queryByText("Bạn chọn")).toBeNull();
		expect(screen.getByText("Yesterday requires simple past.")).toBeTruthy();
		expect(screen.getByTestId("navigator-progress")).toBeTruthy();
	});

	it("renders Listening audio player pointing to /api/grading/:attemptId/audio with credentials and retry plus transcript", () => {
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-listen-1",
					skill: "listening",
					part: "s1",
					transcript: "Speaker: Welcome to the library.",
					detail: {
						skill: "listening",
						type: "cloze",
						band: "6.0",
						intro: "",
						prompt: "Listen and fill.",
						passage: "",
						cueTopic: "",
						cuePoints: "",
						audioName: "track1.mp3",
						hasAudio: true,
						imageUrl: "",
						optionBank: [],
						note: "",
					},
					questions: [
						{
							stem: "Place: [___]",
							opts: null,
							type: "cloze",
							pin: null,
							key: "library",
							alts: "",
							verdict: "correct",
							answer: "library",
						},
					],
					items: [{ verdict: "correct", key: "library", answer: "library" }],
					correctCount: 1,
					wrongCount: 0,
					skippedCount: 0,
					totalCount: 1,
				})}
			/>,
		);

		const audio = screen.getByTestId("quiz-audio-player") as HTMLAudioElement;
		expect(audio.getAttribute("src")).toContain(
			"/api/grading/att-listen-1/audio",
		);
		expect(audio.getAttribute("crossorigin")).toBe("use-credentials");
		expect(screen.getByText("Welcome to the library.")).toBeTruthy();

		fireEvent.error(audio);
		const retryBtn = screen.getByRole("button", { name: "Thử lại" });
		fireEvent.click(retryBtn);
		expect(
			screen.getByTestId("quiz-audio-player").getAttribute("src"),
		).toContain("/api/grading/att-listen-1/audio?retry=1");
	});

	it("falls back to static audioName label without mounting doomed audio element when hasAudio is absent/false", () => {
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-listen-no-file",
					skill: "listening",
					part: "s1",
					detail: {
						skill: "listening",
						type: "cloze",
						band: "6.0",
						intro: "",
						prompt: "Listen and fill.",
						passage: "",
						cueTopic: "",
						cuePoints: "",
						audioName: "track1.mp3",
						imageUrl: "",
						optionBank: [],
						note: "",
					},
					questions: [
						{
							stem: "Place: [___]",
							opts: null,
							type: "cloze",
							pin: null,
							key: "library",
							alts: "",
							verdict: "correct",
							answer: "library",
						},
					],
					items: [{ verdict: "correct", key: "library", answer: "library" }],
					correctCount: 1,
					wrongCount: 0,
					skippedCount: 0,
					totalCount: 1,
				})}
			/>,
		);

		expect(screen.queryByTestId("quiz-audio-player")).toBeNull();
		expect(screen.getByText(/track1\.mp3/)).toBeTruthy();
	});

	it("renders generating banner and pending indicator when explanationStatus is 'generating'", () => {
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({ explanationStatus: "generating" })}
			/>,
		);

		const banner = screen.getByTestId("quiz-explanation-generating");
		expect(banner.textContent?.trim()).toBe("Đang tải phần giải thích…");
		expect(banner.textContent).not.toMatch(/\bAI\b/i);
		const pendingItems = screen.getAllByTestId(
			"quiz-review-explanation-pending",
		);
		expect(pendingItems.length).toBe(2);
		for (const item of pendingItems) {
			expect(item.textContent?.trim()).toBe("Đang tải phần giải thích…");
			expect(item.textContent).not.toMatch(/\bAI\b/i);
		}
		expect(screen.getByText("Yesterday requires simple past.")).toBeTruthy();
		expect(screen.queryByText("Xem lại thì quá khứ đơn.")).toBeNull();
	});

	it("renders shadowing sentence breakdown and ShadowingSummaryPanel when snapshot questions are shadowing", () => {
		const passPayload = JSON.stringify({
			v: 1,
			s: "pass",
			b: 100,
			n: 1,
			l: { m: "speech", p: true, sc: 100, t: "Excuse me" },
		});
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-shadow-1",
					skill: "listening",
					part: "s1",
					detail: {
						skill: "listening",
						type: "shadowing",
						band: "",
						intro: "Nghe và nói đuổi.",
						prompt: "",
						passage: "",
						cueTopic: "",
						cuePoints: "",
						audioName: "",
						imageUrl: "",
						optionBank: [],
						note: "",
					},
					questions: [
						{
							stem: "Excuse me.",
							translation: "Xin lỗi.",
							opts: null,
							type: "shadowing",
							pin: null,
							key: "",
							alts: "",
							verdict: "skipped",
							answer: passPayload,
						},
						{
							stem: "Wait — please!",
							translation: "Chờ một chút!",
							opts: null,
							type: "shadowing",
							pin: null,
							key: "",
							alts: "",
							verdict: "skipped",
							answer: "",
						},
					],
					items: [
						{ verdict: "skipped", key: "", answer: passPayload },
						{ verdict: "skipped", key: "", answer: "" },
					],
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 2,
					totalCount: 2,
				})}
			/>,
		);

		expect(screen.getByTestId("shadowing-summary-panel")).toBeTruthy();
		expect(screen.getByTestId("shadowing-submission-list")).toBeTruthy();
		expect(screen.getAllByText("100%").length).toBeGreaterThanOrEqual(2);
		expect(screen.getByText("Xin lỗi.")).toBeTruthy();
		expect(screen.queryByText(/Bảng đáp án/i)).toBeNull();
	});

	it("Snapshot-first guard: historical mcq1 snapshot under detail.type='shadowing' renders QuizPaper + AttemptScoreCard instead of shadowing view", () => {
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-hist-mcq",
					skill: "listening",
					part: "s1",
					detail: {
						skill: "listening",
						type: "shadowing",
						band: "6.0",
						intro: "",
						prompt: "Choose A or B",
						passage: "",
						cueTopic: "",
						cuePoints: "",
						audioName: "",
						imageUrl: "",
						optionBank: [],
						note: "",
					},
					questions: [
						{
							stem: "Legacy MCQ Question",
							opts: ["Alpha", "Beta"],
							type: "mcq1",
							pin: null,
							key: "A",
							alts: "",
							verdict: "correct",
							answer: "A",
						},
					],
					items: [{ verdict: "correct", key: "A", answer: "A" }],
					correctCount: 1,
					wrongCount: 0,
					skippedCount: 0,
					totalCount: 1,
				})}
			/>,
		);

		expect(screen.queryByTestId("shadowing-summary-panel")).toBeNull();
		expect(screen.queryByTestId("shadowing-submission-list")).toBeNull();
		expect(screen.getByText("Legacy MCQ Question")).toBeTruthy();
	});

	it("renders passage evidence highlights + ref chips and jumps bidirectionally on click", () => {
		const origScroll = HTMLElement.prototype.scrollIntoView;
		HTMLElement.prototype.scrollIntoView = () => undefined;
		try {
			const { container, rerender } = render(
				<AutoSubmissionView
					submission={makeAutoSubmission({
						attemptId: "att-ev-1",
						skill: "reading",
						detail: {
							skill: "reading",
							type: "mcq",
							band: "6.5",
							intro: "",
							prompt: "",
							passage:
								"<p>Realistic sounds such as the click of a door may be modified in comedy.</p>",
							cueTopic: "",
							cuePoints: "",
							audioName: "",
							imageUrl: "",
							optionBank: [],
							note: "",
						},
						questions: [
							{
								stem: "Why are door clicks modified?",
								opts: ["To surprise friends", "To manipulate audience mood"],
								type: "mcq",
								pin: null,
								key: "B",
								alts: "",
								verdict: "correct",
								answer: "B",
								explanation:
									'Cụm "click of a door may be modified" chứng minh tác dụng.',
								explanationRefs: [
									{
										quote: "click of a door may be modified",
										source: "passage",
									},
								],
							},
						],
						items: [{ verdict: "correct", key: "B", answer: "B" }],
						correctCount: 1,
						wrongCount: 0,
						skippedCount: 0,
						totalCount: 1,
					})}
				/>,
			);

			const refBtn = screen.getByTestId(
				"quiz-review-evidence-ref",
			) as HTMLButtonElement;
			expect(refBtn.disabled).toBe(false);
			fireEvent.click(refBtn);

			const activeMark = container.querySelector(
				'mark.evidence-hl[data-active="true"]',
			);
			expect(activeMark?.textContent).toBe("click of a door may be modified");

			const detailsEl = screen.getByTestId(
				"quiz-review-explanation",
			) as HTMLDetailsElement;
			expect(detailsEl.open).toBe(false);
			const badge = screen.getByTestId("evidence-question-badge");
			fireEvent.click(badge);
			expect(detailsEl.open).toBe(true);

			// Chuyển attemptId khác → activeEvidence reset sạch sẽ
			rerender(
				<AutoSubmissionView
					submission={makeAutoSubmission({
						attemptId: "att-ev-2",
					})}
				/>,
			);
			expect(
				container.querySelector('mark.evidence-hl[data-active="true"]'),
			).toBeNull();
		} finally {
			HTMLElement.prototype.scrollIntoView = origScroll;
		}
	});

	it("renders IELTS estimated band for Reading IELTS and snapshot-first MCQ, and hides for communication/grammar", () => {
		const { rerender } = render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-rl-band",
					skill: "reading",
					part: "p1",
					correctCount: 11,
					wrongCount: 2,
					skippedCount: 0,
					totalCount: 13,
					detail: {
						...makeAutoSubmission().detail,
						skill: "reading",
					},
				})}
			/>,
		);
		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"7.5",
		);
		expect(screen.getByTestId("auto-submission-view").textContent).toContain(
			"Quy đổi 34/40",
		);

		rerender(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-rl-comm",
					classType: "communication",
					skill: "reading",
					correctCount: 11,
					wrongCount: 2,
					skippedCount: 0,
					totalCount: 13,
					detail: {
						...makeAutoSubmission().detail,
						skill: "reading",
					},
				})}
			/>,
		);
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();

		rerender(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-grammar",
					skill: "grammar",
					correctCount: 2,
					wrongCount: 1,
					skippedCount: 0,
					totalCount: 3,
				})}
			/>,
		);
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();

		rerender(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-hist-mcq-band",
					skill: "listening",
					part: "s1",
					correctCount: 1,
					wrongCount: 0,
					skippedCount: 0,
					totalCount: 1,
					detail: {
						...makeAutoSubmission().detail,
						skill: "listening",
						type: "shadowing",
					},
					questions: [
						{
							stem: "Legacy MCQ Question",
							opts: ["Alpha", "Beta"],
							type: "mcq1",
							pin: null,
							key: "A",
							alts: "",
							verdict: "correct",
							answer: "A",
						},
					],
				})}
			/>,
		);
		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"9.0",
		);
	});

	it("renders classify review with teacher perspective tab, clean AttemptCompactList, and hides IELTS band even for listening", () => {
		render(
			<AutoSubmissionView
				submission={makeAutoSubmission({
					attemptId: "att-classify-1",
					skill: "listening",
					part: "s1",
					classType: "ielts",
					correctCount: 1,
					wrongCount: 1,
					skippedCount: 0,
					totalCount: 2,
					detail: {
						skill: "listening",
						type: "classify",
						band: "6.0",
						intro: "<p>Listen and sort.</p>",
						prompt: "",
						passage: "",
						cueTopic: "",
						cuePoints: "",
						audioName: "",
						imageUrl: "",
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
						note: "",
					},
					questions: [
						{
							stem: "say",
							opts: null,
							type: "classify",
							pin: null,
							key: "A",
							alts: "",
							verdict: "correct",
							answer: "A",
						},
						{
							stem: "under",
							opts: null,
							type: "classify",
							pin: null,
							key: "B",
							alts: "",
							verdict: "wrong",
							answer: "A",
						},
					],
					items: [
						{ verdict: "correct", key: "/eɪ/", answer: "/eɪ/", stem: "say" },
						{ verdict: "wrong", key: "/ɒ/", answer: "/eɪ/", stem: "under" },
					],
				})}
			/>,
		);

		expect(screen.getByTestId("classify-board")).toBeTruthy();
		expect(
			screen.getByRole("tab", { name: "Bài làm của học viên" }),
		).toBeTruthy();
		expect(screen.queryByRole("tab", { name: "Bài làm của bạn" })).toBeNull();
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();
		const compactText =
			screen.getByTestId("attempt-compact-list").textContent ?? "";
		expect(compactText).toContain("say");
		expect(compactText).toContain("under");
		expect(compactText).toContain("/eɪ/");
		expect(compactText).toContain("/ɒ/");
		expect(compactText).not.toContain("\t");
	});
});
