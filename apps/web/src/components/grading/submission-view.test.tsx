// @vitest-environment jsdom
import type { TeacherSubmission } from "@teacher-os/api/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SubmissionView } from "./submission-view";

afterEach(() => {
	cleanup();
});

// Player dùng URL.createObjectURL (không có ở node) — mock kèm nút có thể focus để kiểm key 4-tuple & focus preservation.
vi.mock("./submission-media-player", () => ({
	SubmissionMediaPlayer: ({
		media,
	}: {
		media: { name: string; type: string; size: number; uploadedAt: string };
	}) => (
		<div
			data-testid="media-player"
			data-key={`${media.uploadedAt}:${media.type}:${media.size}:${media.name}`}
		>
			<button type="button" data-testid="media-player-play-btn">
				{media.type.startsWith("video/") ? "Xem bài nói" : "Nghe bài nói"}
			</button>
		</div>
	),
}));

function buildSubmission(
	overrides: Partial<TeacherSubmission> & { skill: "writing" | "speaking" },
): TeacherSubmission {
	return {
		attemptId: "att-1",
		classAssignmentId: "ca-1",
		classId: "class-1",
		className: "IELTS Foundation",
		title: "Quiz",
		due: "2026-10-10",
		student: { id: "s-1", name: "Minh Tran" },
		part: "task2",
		prompt: {
			prompt: "",
			imageUrl: "",
			cueTopic: "",
			cuePoints: "",
			note: "",
		},
		startedAt: "2026-10-01T01:00:00.000Z",
		submittedAt: "2026-10-02T01:00:00.000Z",
		essay: null,
		media: null,
		grade: null,
		...overrides,
	};
}

describe("SubmissionView (#319)", () => {
	test("Writing: hiện số từ + mục tiêu tối thiểu và nội dung essay", () => {
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay: "one two three\nfour",
				})}
			/>,
		);
		expect(markup).toContain("4 từ · tối thiểu 250");
		expect(markup).toContain("one two three");
		expect(markup).toContain("four");
	});

	test("Essay chứa HTML không được render thẻ (escape qua JSX text node)", () => {
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay: "<script>alert(1)</script>",
				})}
			/>,
		);
		expect(markup).toContain("&lt;script&gt;");
		expect(markup).not.toContain("<script>");
	});

	test("Essay trắng: hiện thông báo nộp bài trống", () => {
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task1",
					essay: "   ",
				})}
			/>,
		);
		expect(markup).toContain("Học viên đã nộp bài trống.");
	});

	test("Writing có annotations: essay render qua mark đánh số", () => {
		const essay = "Living in a city has many benefits.";
		const start = essay.indexOf("benefits");
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay,
					annotations: [
						{ id: "a-1", start, end: start + "benefits".length, note: "hay" },
					],
				})}
			/>,
		);
		expect(markup).toContain("<mark");
		expect(markup).toContain('data-n="1"');
		expect(markup).toContain("benefits");
	});

	test("Writing với annotation props: bật công cụ highlight + danh sách ghi chú", () => {
		const essay = "Living in a city has many benefits.";
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay,
					annotations: [],
				})}
				annotation={{
					pending: false,
					onCreate: () => Promise.resolve(),
					onUpdate: () => Promise.resolve(),
					onDelete: () => Promise.resolve(),
				}}
			/>,
		);
		expect(markup).toContain("Ghi chú trên bài viết (0)");
		expect(markup).toContain(
			"Bôi đen từ hoặc cụm từ trong bài để highlight và ghi chú.",
		);
	});

	test("Speaking: cue card + media player được mount", () => {
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part2",
					prompt: {
						prompt: "",
						imageUrl: "",
						cueTopic: "a place you like",
						cuePoints: "where\nwhy",
						note: "",
					},
					media: {
						name: "bai-noi.mp3",
						type: "audio/mpeg",
						size: 1024,
						uploadedAt: "2026-10-02T01:00:00.000Z",
					},
				})}
			/>,
		);
		expect(markup).toContain("Describe a place you like");
		expect(markup).toContain("<li>where</li>");
		expect(markup).toContain("<li>why</li>");
		expect(markup).toContain('data-testid="media-player"');
	});

	test("Speaking nộp khi chưa có file: hiện thông báo thay player", () => {
		const markup = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part2",
					prompt: {
						prompt: "",
						imageUrl: "",
						cueTopic: "a place you like",
						cuePoints: "where",
						note: "",
					},
				})}
			/>,
		);
		expect(markup).toContain("Bài này được nộp khi chưa có file bài nói.");
	});

	test("Hybrid assignment (#574): renders read-only objective MCQ score when objective is present", () => {
		const withObjective = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay: "Hybrid essay content",
					objective: { correctCount: 8, totalCount: 10 },
				})}
			/>,
		);
		expect(withObjective).toContain('data-testid="hybrid-objective-score"');
		expect(withObjective).toContain("8/10");

		const pureWriting = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task2",
					essay: "Pure essay content",
				})}
			/>,
		);
		expect(pureWriting).not.toContain('data-testid="hybrid-objective-score"');
	});

	test("renders SpeakingWordBankCard on Speaking submissions from structured wordBank or legacy intro without duplicating teacher notes", () => {
		const structuredHtml = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part1",
					essay: null,
					media: {
						name: "answer.mp3",
						type: "audio/mpeg",
						size: 1024,
						uploadedAt: "2026-10-02T01:00:00.000Z",
					},
					prompt: {
						prompt: "<p>Talk about your hometown.</p>",
						imageUrl: "",
						cueTopic: "",
						cuePoints: "",
						note: "<p>Teacher's note: Focus on pronunciation.</p>",
						wordBank: ["born and raised in …", "bustling streets"],
					},
				})}
			/>,
		);
		expect(structuredHtml).toContain('data-testid="speaking-word-bank"');
		expect(structuredHtml).toContain("2 cụm");
		expect(structuredHtml).toContain("bustling streets");

		const legacyIntroHtml = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part1",
					essay: null,
					media: null,
					prompt: {
						intro: "<p>Chunks gợi ý: scenic views · local cuisine</p>",
						prompt: "<p>Describe your hometown.</p>",
						imageUrl: "",
						cueTopic: "",
						cuePoints: "",
						note: "",
					},
				})}
			/>,
		);
		expect(legacyIntroHtml).toContain('data-testid="speaking-word-bank"');
		expect(legacyIntroHtml).toContain("local cuisine");

		const plainHtml = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part1",
					essay: null,
					media: null,
					prompt: {
						prompt: "<p>Describe your hobby.</p>",
						imageUrl: "",
						cueTopic: "",
						cuePoints: "",
						note: "<p>Check linking words.</p>",
					},
				})}
			/>,
		);
		expect(plainHtml).not.toContain('data-testid="speaking-word-bank"');
		expect(plainHtml).not.toContain("Check linking words.");
	});

	test("Collapsible Prompt Card: thu gọn/mở rộng, hiển thị đủ promptParts[] và mở Lightbox ảnh Task 1 (LMS-FB-17)", () => {
		render(
			<SubmissionView
				submission={buildSubmission({
					skill: "writing",
					part: "task1",
					essay: "The chart shows growth.",
					prompt: {
						prompt: "<p>Summarise the chart.</p>",
						imageUrl: "https://cdn.example.com/task1-chart.png",
						cueTopic: "",
						cuePoints: "",
						note: "",
					},
					promptParts: [
						{
							part: "task1",
							title: "Task 1 — Bar Chart",
							prompt: "<p>Summarise the chart.</p>",
							imageUrl: "https://cdn.example.com/task1-chart.png",
							cueTopic: "",
							cuePoints: "",
							note: "",
						},
						{
							part: "task2",
							title: "Task 2 — Opinion Essay",
							prompt: "<p>Do you agree or disagree?</p>",
							imageUrl: "",
							cueTopic: "",
							cuePoints: "",
							note: "",
						},
					],
				})}
			/>,
		);

		// Mở mặc định và hiện đủ 2 phần đề
		const toggleBtn = screen.getByTestId("submission-prompt-toggle");
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByText("Task 1 — Bar Chart")).toBeTruthy();
		expect(screen.getByText("Task 2 — Opinion Essay")).toBeTruthy();
		expect(screen.getByText("Summarise the chart.")).toBeTruthy();
		expect(screen.getByText("Do you agree or disagree?")).toBeTruthy();

		// Click ảnh Task 1 mở Lightbox phóng to
		const imgTrigger = screen.getByTestId("submission-prompt-image-trigger");
		fireEvent.click(imgTrigger);
		const lightbox = screen.getByTestId("submission-image-lightbox");
		const lightboxImg = lightbox.querySelector("img");
		expect(lightboxImg?.getAttribute("src")).toBe(
			"https://cdn.example.com/task1-chart.png",
		);

		// Đóng Lightbox
		fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
		expect(screen.queryByTestId("submission-image-lightbox")).toBeNull();

		// Thu gọn và mở lại prompt card
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByTestId("submission-prompt-body")).toBeNull();
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByTestId("submission-prompt-body")).toBeTruthy();
	});

	test("Speaking player dùng sticky cho Audio trên desktop (lg:sticky) và KHÔNG sticky cho Video", () => {
		const audioHtml = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part2",
					media: {
						name: "voice.mp3",
						type: "audio/mpeg",
						size: 2048,
						uploadedAt: "2026-12-14T10:00:00.000Z",
					},
				})}
			/>,
		);
		expect(audioHtml).toContain("lg:sticky");

		const videoHtml = renderToStaticMarkup(
			<SubmissionView
				submission={buildSubmission({
					skill: "speaking",
					part: "part2",
					media: {
						name: "clip.mp4",
						type: "video/mp4",
						size: 4096,
						uploadedAt: "2026-12-14T10:00:00.000Z",
					},
				})}
			/>,
		);
		expect(videoHtml).not.toContain("lg:sticky");
	});

	test("tách audio server tự động (cùng uploadedAt, đổi type/size/name): cập nhật sticky, hiện note & live announcement, không cướp focus khỏi GradeForm và giữ focus khi đang trong media", () => {
		const noopAsync = vi.fn(async () => {});
		const videoMedia = {
			name: "clip.mp4",
			type: "video/mp4",
			size: 4096,
			uploadedAt: "2026-12-14T10:00:00.000Z",
		};
		const audioMedia = {
			name: "clip.m4a",
			type: "audio/mp4",
			size: 512,
			uploadedAt: "2026-12-14T10:00:00.000Z",
		};
		const transcriptProps = {
			attemptId: "att-1",
			analysis: {
				status: "processing" as const,
				transcript: "",
				wordCount: 0,
				grammarIssues: [],
				ideaSuggestions: [],
				errorCode: null,
				transcribeModel: null,
				analysisModel: null,
				startedAt: "2026-12-14T10:00:00.000Z",
				completedAt: null,
				updatedAt: "2026-12-14T10:00:00.000Z",
			},
			readOnly: false,
			onTriggerAnalysis: noopAsync,
			onSaveChanges: noopAsync,
		};

		// Case A: GV đang gõ nhận xét ở GradeForm (#grade-feedback) -> remount sang audio không được cướp focus
		const { rerender } = render(
			<div>
				<SubmissionView
					submission={buildSubmission({
						skill: "speaking",
						part: "part2",
						media: videoMedia,
					})}
					speakingTranscript={transcriptProps}
				/>
				<textarea id="grade-feedback" />
			</div>,
		);
		const feedbackEl = document.getElementById(
			"grade-feedback",
		) as HTMLTextAreaElement;
		feedbackEl.focus();
		expect(document.activeElement).toBe(feedbackEl);
		expect(
			screen
				.getByTestId("submission-media-container")
				.getAttribute("data-media-kind"),
		).toBe("video");

		rerender(
			<div>
				<SubmissionView
					submission={buildSubmission({
						skill: "speaking",
						part: "part2",
						media: audioMedia,
					})}
					speakingTranscript={{
						...transcriptProps,
						analysis: {
							...transcriptProps.analysis,
							status: "ready",
							transcript:
								"I enjoy talking about photography with my friends every weekend.",
							wordCount: 10,
						},
					}}
				/>
				<textarea id="grade-feedback" />
			</div>,
		);

		expect(document.activeElement).toBe(feedbackEl);
		const container = screen.getByTestId("submission-media-container");
		expect(container.getAttribute("data-media-kind")).toBe("audio");
		expect(container.className).toContain("lg:sticky");
		expect(screen.getByTestId("submission-media-meta").textContent).toContain(
			"clip.m4a",
		);
		expect(screen.getByTestId("submission-media-converted-note")).toBeTruthy();
		expect(
			screen.getByTestId("speaking-transcript-live-status").textContent,
		).toContain("Đã tự động tách riêng phần âm thanh từ video");

		cleanup();

		// Case B: GV đang focus trong media container -> sau khi player key đổi vẫn giữ focus trong media
		const renderedB = render(
			<SubmissionView
				submission={buildSubmission({
					attemptId: "att-2",
					skill: "speaking",
					part: "part2",
					media: videoMedia,
				})}
			/>,
		);
		const playBtnBefore = screen.getByTestId("media-player-play-btn");
		playBtnBefore.focus();
		expect(document.activeElement).toBe(playBtnBefore);

		renderedB.rerender(
			<SubmissionView
				submission={buildSubmission({
					attemptId: "att-2",
					skill: "speaking",
					part: "part2",
					media: audioMedia,
				})}
			/>,
		);
		const playBtnAfter = screen.getByTestId("media-player-play-btn");
		expect(playBtnAfter).not.toBe(playBtnBefore);
		expect(document.activeElement).toBe(playBtnAfter);
	});
});
