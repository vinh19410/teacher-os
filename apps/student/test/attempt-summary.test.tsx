import type {
	QuizAttemptGrade,
	QuizAttemptSummary,
} from "@teacher-os/api/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Route summary compose TanStack Link (CTA sang detail) vào `action` của
// ScoreCard — stub thành <a> thuần để renderToStaticMarkup chạy không cần
// router context; test compose action đúng như route $attemptId.tsx.
// #304: mock đủ surface route module cần ở import-time để test import thẳng
// AttemptSummaryBody (extract khỏi AttemptSummaryPage — red-team I).
vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		params?: Record<string, string>;
		className?: string;
		children: React.ReactNode;
	}) => (
		<a
			href={props.to.replaceAll("$attemptId", props.params?.attemptId ?? "")}
			className={props.className}
		>
			{props.children}
		</a>
	),
	createFileRoute: () => () => ({}),
	Outlet: () => null,
	redirect: () => undefined,
	useChildMatches: () => [],
	useRouterState: ({
		select,
	}: {
		select?: (s: { location: { pathname: string } }) => unknown;
	}) =>
		select
			? select({ location: { pathname: "/" } })
			: { location: { pathname: "/" } },
}));

import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { AttemptCompactList } from "@teacher-os/ui/components/quiz/attempt-compact-list";
import { AttemptScoreCard } from "@teacher-os/ui/components/quiz/attempt-score-card";
import { AttemptGradeCard } from "@/components/quiz/attempt-grade-card";
import {
	computeQuizTimerState,
	formatAttemptDuration,
	formatQuizClock,
	formatVietnamSubmittedAt,
	getServerClockSkewMs,
	resetServerClockForTests,
	syncServerClock,
} from "@/lib/attempt-format";
import { cn } from "@/lib/cn";
import {
	AttemptSummaryBody,
	isSplitWritingResult,
} from "@/routes/_auth/learn/quizzes/attempt/$attemptId";

const summary: QuizAttemptSummary = {
	id: "att-1",
	assignmentId: "asg-1",
	title: "Reading - Test 5 - Trainer 2",
	status: "submitted",
	correctCount: 1,
	wrongCount: 1,
	skippedCount: 2,
	totalCount: 4,
	startedAt: "2026-09-30T10:00:00.000Z",
	submittedAt: "2026-09-30T10:22:32.000Z",
	items: [
		{ verdict: "correct", key: "Paris", answer: "Paris" },
		{ verdict: "wrong", key: "glue", answer: "tape" },
		{ verdict: "skipped", key: "B", answer: null },
		{ verdict: "correct", key: "TRUE", answer: "True" },
	],
};

describe("formatAttemptDuration — submittedAt − startedAt", () => {
	it("duration đầy đủ → 'X phút Y giây' (không đếm giờ riêng)", () => {
		expect(
			formatAttemptDuration(
				"2026-09-30T10:00:00.000Z",
				"2026-09-30T10:22:32.000Z",
			),
		).toBe("22 phút 32 giây");
	});

	it("dưới 1 phút → chỉ giây; tròn phút → chỉ phút", () => {
		expect(
			formatAttemptDuration(
				"2026-09-30T10:00:00.000Z",
				"2026-09-30T10:00:45.000Z",
			),
		).toBe("45 giây");
		expect(
			formatAttemptDuration(
				"2026-09-30T10:00:00.000Z",
				"2026-09-30T10:03:00.000Z",
			),
		).toBe("3 phút");
	});

	it("ISO hỏng hoặc submitted trước started → rỗng (không âm)", () => {
		expect(
			formatAttemptDuration("không-phải-iso", "2026-09-30T10:00:00.000Z"),
		).toBe("");
		expect(
			formatAttemptDuration(
				"2026-09-30T10:00:00.000Z",
				"2026-09-30T09:59:00.000Z",
			),
		).toBe("");
	});
});

describe("formatVietnamSubmittedAt — giờ Việt Nam cố định", () => {
	it("ISO UTC → dd/MM/yyyy HH:mm theo Asia/Ho_Chi_Minh (+07)", () => {
		expect(formatVietnamSubmittedAt("2026-09-30T11:05:00.000Z")).toBe(
			"30/09/2026 18:05",
		);
	});

	it("ISO hỏng → rỗng", () => {
		expect(formatVietnamSubmittedAt("abc")).toBe("");
	});
});

describe("quiz countdown timer & server clock skew helpers", () => {
	it("formatQuizClock formats seconds as MM:SS and clamps invalid/negative inputs to 00:00", () => {
		expect(formatQuizClock(1200)).toBe("20:00");
		expect(formatQuizClock(600)).toBe("10:00");
		expect(formatQuizClock(3600)).toBe("60:00");
		expect(formatQuizClock(14400)).toBe("240:00");
		expect(formatQuizClock(59)).toBe("00:59");
		expect(formatQuizClock(0)).toBe("00:00");
		expect(formatQuizClock(-10)).toBe("00:00");
		expect(formatQuizClock(Number.NaN)).toBe("00:00");
	});

	it("syncServerClock records positive/negative skew, ignores invalid values, and resets cleanly", () => {
		resetServerClockForTests();
		expect(getServerClockSkewMs()).toBe(0);

		const serverIso = "2026-11-24T10:00:00.000Z";
		const serverMs = Date.parse(serverIso);
		syncServerClock(serverIso, serverMs + 120_000);
		expect(getServerClockSkewMs()).toBe(120_000);

		// Invalid inputs preserve prior recorded skew
		syncServerClock(null, serverMs);
		syncServerClock(undefined, serverMs);
		syncServerClock("invalid", serverMs);
		expect(getServerClockSkewMs()).toBe(120_000);

		// Negative skew (client behind server) overwrites previous skew
		syncServerClock(serverIso, serverMs - 90_000);
		expect(getServerClockSkewMs()).toBe(-90_000);

		resetServerClockForTests();
		expect(getServerClockSkewMs()).toBe(0);
	});

	it("computeQuizTimerState handles missing limits, thresholds, clock skew, negative jitter, and expiry", () => {
		const t0Iso = "2026-11-24T10:00:00.000Z";
		const t0 = Date.parse(t0Iso);

		// Untimed or invalid inputs → null
		expect(
			computeQuizTimerState({
				timeLimitSeconds: null,
				startedAt: t0Iso,
				nowMs: t0,
				clockSkewMs: 0,
			}),
		).toBeNull();
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 0,
				startedAt: t0Iso,
				nowMs: t0,
				clockSkewMs: 0,
			}),
		).toBeNull();
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 1200,
				startedAt: "invalid",
				nowMs: t0,
				clockSkewMs: 0,
			}),
		).toBeNull();

		// 20m limit: warn threshold = min(300, floor(1200 * 0.2)) = 240s
		const running20 = computeQuizTimerState({
			timeLimitSeconds: 1200,
			startedAt: t0Iso,
			nowMs: t0 + 959_000,
			clockSkewMs: 0,
		});
		expect(running20).toEqual({
			remainingSeconds: 241,
			formatted: "04:01",
			phase: "running",
		});
		const warn20 = computeQuizTimerState({
			timeLimitSeconds: 1200,
			startedAt: t0Iso,
			nowMs: t0 + 960_000,
			clockSkewMs: 0,
		});
		expect(warn20).toEqual({
			remainingSeconds: 240,
			formatted: "04:00",
			phase: "warn",
		});

		// 10m limit: warn threshold = 120s; 60m limit: warn threshold capped at 300s
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 600,
				startedAt: t0Iso,
				nowMs: t0 + 480_000,
				clockSkewMs: 0,
			})?.phase,
		).toBe("warn");
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 3600,
				startedAt: t0Iso,
				nowMs: t0 + 3299_000,
				clockSkewMs: 0,
			})?.phase,
		).toBe("running");
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 3600,
				startedAt: t0Iso,
				nowMs: t0 + 3300_000,
				clockSkewMs: 0,
			})?.phase,
		).toBe("warn");

		// Clock skew (+5m and -5m) produces identical remaining time
		const actualElapsed = 180_000;
		const skewAhead = computeQuizTimerState({
			timeLimitSeconds: 1200,
			startedAt: t0Iso,
			nowMs: t0 + actualElapsed + 300_000,
			clockSkewMs: 300_000,
		});
		const skewBehind = computeQuizTimerState({
			timeLimitSeconds: 1200,
			startedAt: t0Iso,
			nowMs: t0 + actualElapsed - 300_000,
			clockSkewMs: -300_000,
		});
		expect(skewAhead).toEqual({
			remainingSeconds: 1020,
			formatted: "17:00",
			phase: "running",
		});
		expect(skewBehind).toEqual(skewAhead);

		// Sub-second negative jitter clamps elapsed to 0 (never exceeds limit)
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 1200,
				startedAt: t0Iso,
				nowMs: t0 - 500,
				clockSkewMs: 0,
			}),
		).toEqual({
			remainingSeconds: 1200,
			formatted: "20:00",
			phase: "running",
		});

		// Expired
		expect(
			computeQuizTimerState({
				timeLimitSeconds: 600,
				startedAt: t0Iso,
				nowMs: t0 + 605_000,
				clockSkewMs: 0,
			}),
		).toEqual({
			remainingSeconds: 0,
			formatted: "00:00",
			phase: "expired",
		});
	});
});

describe("AttemptScoreCard — điểm RAW + counters + CTA", () => {
	const html = renderToStaticMarkup(
		<AttemptScoreCard
			correctCount={summary.correctCount}
			wrongCount={summary.wrongCount}
			skippedCount={summary.skippedCount}
			totalCount={summary.totalCount}
			action={
				// Compose y hệt route summary: variant default + mt-5 — pin để
				// regression đổi variant/mất spacing bị test bắt (red-team #8).
				<Link
					to="/learn/quizzes/attempt/$attemptId/detail"
					params={{ attemptId: summary.id }}
					className={cn(buttonVariants(), "mt-5")}
				>
					Xem chi tiết bài làm
				</Link>
			}
		/>,
	);

	it("Điểm = correctCount lớn (raw count, không percent)", () => {
		expect(html).toContain('data-testid="attempt-correct-count"');
		expect(html).toMatch(/data-testid="attempt-correct-count"[^>]*>1</);
		expect(html).not.toContain("%");
	});

	it("counters Câu đúng / Câu sai / Câu bỏ qua khớp payload", () => {
		expect(html).toContain("Câu đúng");
		expect(html).toContain("Câu sai");
		expect(html).toContain("Câu bỏ qua");
		expect(html).toMatch(/data-testid="attempt-correct"[^>]*>1</);
		expect(html).toMatch(/data-testid="attempt-wrong"[^>]*>1</);
		expect(html).toMatch(/data-testid="attempt-skipped"[^>]*>2</);
	});

	it("CTA 'Xem chi tiết bài làm' trỏ thẳng route detail của attempt", () => {
		expect(html).toContain("Xem chi tiết bài làm");
		expect(html).toContain('href="/learn/quizzes/attempt/att-1/detail"');
		// Variant default (không phải secondary) + spacing mt-5 giữ nguyên.
		const cta = html.match(
			/<a[^>]*href="\/learn\/quizzes\/attempt\/att-1\/detail"[^>]*>/,
		);
		expect(cta?.[0]).toContain("mt-5");
		expect(cta?.[0]).not.toContain("secondary");
	});
});

describe("AttemptCompactList — n → đáp án học viên → Đáp án đúng", () => {
	const html = renderToStaticMarkup(
		<AttemptCompactList items={summary.items} />,
	);

	it("mỗi câu một dòng, đánh số từ 1, đúng thứ tự payload", () => {
		expect(html).toContain('data-testid="attempt-compact-list"');
		expect(html).toContain(">1<");
		expect(html).toContain("Đáp án: Paris");
		expect(html).toContain("Đáp án: glue");
		expect(html).toContain("Đáp án: B");
		expect(html).toContain("Đáp án: TRUE");
		// Đáp án học viên render nguyên giá trị nhập.
		expect(html).toContain(">tape</span>");
		expect(html).toContain(">True</span>");
	});

	it("câu bỏ qua → '—' thay cho đáp án học viên", () => {
		const rows = html.split("<li").length - 1;
		expect(rows).toBe(4);
		expect(html).toMatch(/data-verdict="skipped"[\s\S]*?>—</);
	});

	it("verdict gắn trên dòng để tô màu (success/danger/muted)", () => {
		expect((html.match(/data-verdict="correct"/g) ?? []).length).toBe(2);
		expect(html).toContain('data-verdict="wrong"');
		expect(html).toContain('data-verdict="skipped"');
	});

	it("icon verdict trước đáp án; sai gạch ngang; key xanh khi có chấm (#351)", () => {
		// Mỗi dòng có một icon svg verdict.
		expect((html.match(/<svg/g) ?? []).length).toBe(summary.items.length);
		// Đáp án sai gạch ngang theo verdict-wrong.
		expect(html).toContain("line-through");
		expect(html).toContain("text-verdict-wrong");
		// Key xanh khi câu được chấm (đúng/sai).
		expect(html).toContain("text-verdict-correct");
	});

	it("hiển thị trọn vẹn tập đáp án 'C, D, F' và đáp án text dài với break-words, không shrink-0/truncate cắt chữ", () => {
		const longSetKey = "solar panel, wind turbine, hydro power";
		const setHtml = renderToStaticMarkup(
			<AttemptCompactList
				items={[
					{ verdict: "wrong", key: "C, D, F", answer: "A" },
					{ verdict: "correct", key: "C, D, F", answer: "C" },
					{ verdict: "correct", key: longSetKey, answer: "wind turbine" },
				]}
			/>,
		);
		expect(setHtml).toContain("Đáp án: C, D, F");
		expect(setHtml).toContain(`Đáp án: ${longSetKey}`);
		const keySpans = setHtml.match(
			/<span[^>]*text-verdict-correct[^>]*>Đáp án:[^<]*<\/span>/g,
		);
		expect(keySpans).toHaveLength(3);
		for (const span of keySpans ?? []) {
			expect(span).toContain("break-words");
			expect(span).toContain("min-w-0");
			expect(span).not.toContain("shrink-0");
			expect(span).not.toContain("truncate");
		}
	});
});

describe("AttemptSummaryBody — câu hỏi trong Bảng đáp án", () => {
	const items: QuizAttemptSummary["items"] = [
		{ verdict: "wrong", key: "vi", answer: "i", stem: "Paragraph B ____" },
		{ verdict: "skipped", key: "ii", answer: null, stem: "Paragraph C ____" },
	];

	it("đề thường: câu hỏi nằm trên đáp án, câu bỏ qua hiện '—'", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={{ ...summary, items }} attemptId="att-1" />,
		);
		expect(html.match(/data-testid="attempt-item-question"/g)).toHaveLength(2);
		expect(html).toContain("Paragraph B ____");
		expect(html).toMatch(/data-verdict="skipped"[\s\S]*?>—</);
		expect(html).not.toContain("Chưa xếp");
	});

	it("đề phân loại từ giữ bố cục một hàng và chữ 'Chưa xếp'", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...summary, type: "classify", items }}
				attemptId="att-1"
			/>,
		);
		expect(html).not.toContain('data-testid="attempt-item-question"');
		expect(html).toContain("Chưa xếp");
	});
});

describe("AttemptSummaryBody — CTA nhãn 'Xem chi tiết bài làm' (#579)", () => {
	it("CTA chính trên AttemptScoreCard mang nhãn 'Xem chi tiết bài làm'", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={summary} attemptId={summary.id} />,
		);
		expect(html).toContain("Xem chi tiết bài làm");
		expect(html).not.toContain("Xem giải thích chi tiết");
	});
});

describe("AttemptSummaryBody — nhánh Writing (#304)", () => {
	const writingSummary: QuizAttemptSummary = {
		...summary,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 0,
		items: [],
		essay: "The graph shows a clear upward trend.",
	};

	it("Writing: hiện bài đã nộp + số từ, KHÔNG score card / bảng đáp án / CTA chi tiết", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={writingSummary}
				attemptId={writingSummary.id}
			/>,
		);
		expect(html).toContain("Bài viết của bạn");
		expect(html).toContain("The graph shows a clear upward trend.");
		expect(html).toContain("7 từ");
		expect(html).toContain("Giáo viên sẽ chấm bài viết của bạn.");
		expect(html).not.toContain("Xem chi tiết bài làm");
		expect(html).not.toContain("Bảng đáp án");
		expect(html).not.toContain("attempt-correct-count");
	});

	it("Writing nộp trống: dòng 'Bạn đã nộp bài trống.' + 0 từ", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...writingSummary, essay: "" }}
				attemptId={writingSummary.id}
			/>,
		);
		expect(html).toContain("Bạn đã nộp bài trống.");
		expect(html).toContain("0 từ");
	});

	it("Summary Reading (essay null hoặc payload cũ không có field) vẫn hiện score card", () => {
		for (const essay of [null, undefined]) {
			const html = renderToStaticMarkup(
				<AttemptSummaryBody
					summary={{ ...summary, essay }}
					attemptId={summary.id}
				/>,
			);
			expect(html).toContain("attempt-correct-count");
			expect(html).toContain("Xem chi tiết bài làm");
			expect(html).toContain("Bảng đáp án");
			expect(html).not.toContain("Bài viết của bạn");
		}
	});

	// TOS-30 #478: nhãn chờ chấm CHỈ dành cho Writing/Speaking (chấm tay);
	// Reading tự chấm không bao giờ chờ ai.
	it("Reading nộp xong không dính nhãn chờ giáo viên chấm", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...summary, essay: null }}
				attemptId={summary.id}
			/>,
		);
		expect(html).not.toContain("Đã nộp — Đang chờ giáo viên chấm");
	});

	it("Writing nộp xong chưa chấm hiện nhãn chờ giáo viên chấm", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...writingSummary, skill: "writing" }}
				attemptId={writingSummary.id}
			/>,
		);
		expect(html).toContain("Đã nộp — Đang chờ giáo viên chấm");
	});
});

describe("AttemptSummaryBody — Speaking hiện bài nói thay score card (#305)", () => {
	const speaking: QuizAttemptSummary = {
		...summary,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 0,
		items: [],
		essay: null,
		skill: "speaking",
		media: {
			name: "answer-v2.mp3",
			type: "audio/mpeg",
			size: 820 * 1024,
			uploadedAt: "2026-09-30T10:20:00.000Z",
		},
	};

	it("có file: tên file, dung lượng, nút nghe lại, không có score card", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={speaking} attemptId="att-1" />,
		);
		expect(html).toContain("Bài nói của bạn");
		expect(html).toContain("answer-v2.mp3");
		expect(html).toContain("820 KB");
		expect(html).toContain("Nghe lại bài nói");
		expect(html).toContain("Giáo viên sẽ chấm bài nói của bạn.");
		expect(html).not.toContain("Xem chi tiết bài làm");
		expect(html).not.toContain("Bảng đáp án");
	});

	it("bài Speaking cũ nộp khi chưa có file", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...speaking, media: null }}
				attemptId="att-1"
			/>,
		);
		expect(html).toContain("Bài này được nộp khi chưa có file bài nói.");
		expect(html).not.toContain("Nghe lại bài nói");
	});

	it("Reading có skill/media vẫn hiện score card", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{ ...summary, skill: "reading", media: null }}
				attemptId="att-1"
			/>,
		);
		expect(html).toContain("Xem chi tiết bài làm");
		expect(html).not.toContain("Bài nói của bạn");
	});

	it("server cũ không gửi skill/media: vẫn hiện score card, không throw", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={summary} attemptId="att-1" />,
		);
		expect(html).toContain("Xem chi tiết bài làm");
	});

	it("nhiều file Speaking (2..10): hiện meta tổng dung lượng, nhãn File 1..N, nút Nghe/Tải về và không rò 25 MB / transcript (BR-001)", () => {
		const multiSpeaking: QuizAttemptSummary = {
			...speaking,
			media: {
				name: "part1.mp3",
				type: "audio/mpeg",
				size: 30 * 1024 * 1024,
				uploadedAt: "2026-09-30T10:20:00.000Z",
			},
			mediaItems: [
				{
					id: "qam-1",
					position: 0,
					name: "part1.mp3",
					type: "audio/mpeg",
					size: 30 * 1024 * 1024,
					uploadedAt: "2026-09-30T10:20:00.000Z",
				},
				{
					id: "qam-2",
					position: 1,
					name: "part2.mp4",
					type: "video/mp4",
					size: 12 * 1024 * 1024,
					uploadedAt: "2026-09-30T10:21:00.000Z",
				},
			],
		};
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={multiSpeaking} attemptId="att-multi-1" />,
		);
		expect(html).toContain('data-testid="attempt-speaking-summary-meta"');
		expect(html).toContain("2 file · Tổng 42 MB");
		expect(html).toContain('data-testid="attempt-speaking-media-list"');
		expect(html).toContain("File 1");
		expect(html).toContain("File 2");
		expect(html).toContain("part1.mp3");
		expect(html).toContain("part2.mp4");
		expect(html).toContain("Nghe lại bài nói");
		expect(html).toContain("Xem lại bài nói");
		expect(html).toContain('data-testid="attempt-speaking-download-btn"');
		expect(html).toContain("Tải về");
		// BR-001: student view never mentions 25 MB / STT transcript limits.
		expect(html).not.toContain("25 MB");
		expect(html.toLowerCase()).not.toContain("transcript");
		expect(html).not.toContain("Xem chi tiết bài làm");
	});
});

describe("AttemptSummaryBody — Kết quả chấm của giáo viên (#319)", () => {
	const writingGrade: QuizAttemptGrade = {
		scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6.5 },
		band: 6.5,
		feedback: "Tốt.\nCần ví dụ.",
		gradedAt: "2026-10-05T03:00:00.000Z",
	};
	const writingGraded: QuizAttemptSummary = {
		...summary,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 0,
		items: [],
		essay: "The graph shows a clear upward trend.",
		grade: writingGrade,
		part: "task1",
	};

	it("Writing đã chấm: band + tiêu chí TA + nhận xét, thay dòng chờ chấm", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={writingGraded}
				attemptId={writingGraded.id}
			/>,
		);
		expect(html).toContain("Kết quả chấm của giáo viên");
		expect(html).toContain("6.5");
		expect(html).toContain("Task Achievement");
		expect(html).toContain("Coherence &amp; Cohesion");
		expect(html).toContain("Tốt.");
		expect(html).toContain("Cần ví dụ.");
		expect(html).not.toContain("Giáo viên sẽ chấm bài viết của bạn.");
	});

	it("Writing chưa chấm (không có key grade): giữ dòng chờ chấm", () => {
		const ungraded = { ...writingGraded } as QuizAttemptSummary;
		delete ungraded.grade;
		delete ungraded.part;
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={ungraded} attemptId={ungraded.id} />,
		);
		expect(html).toContain("Giáo viên sẽ chấm bài viết của bạn.");
		expect(html).not.toContain("Kết quả chấm của giáo viên");
	});

	it("Speaking đã chấm: band 7.0 + Pronunciation; nhận xét rỗng thì ẩn", () => {
		const speakingGraded: QuizAttemptSummary = {
			...summary,
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 0,
			totalCount: 0,
			items: [],
			essay: null,
			skill: "speaking",
			media: {
				name: "answer-v2.mp3",
				type: "audio/mpeg",
				size: 820 * 1024,
				uploadedAt: "2026-09-30T10:20:00.000Z",
			},
			grade: {
				scores: { fluency: 7, lexical: 7, grammar: 7, pronunciation: 7 },
				band: 7,
				feedback: "",
				gradedAt: "2026-10-05T03:00:00.000Z",
			},
			part: "part2",
		};
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={speakingGraded}
				attemptId={speakingGraded.id}
			/>,
		);
		expect(html).toContain("7.0");
		expect(html).toContain("Pronunciation");
		expect(html).not.toContain('data-testid="grade-feedback"');
		expect(html).not.toContain("Giáo viên sẽ chấm bài nói của bạn.");
	});

	it("Nhận xét chứa HTML render dạng text (escape qua JSX text node)", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...writingGraded,
					grade: {
						...writingGrade,
						feedback: "<b>x</b>",
					},
				}}
				attemptId={writingGraded.id}
			/>,
		);
		expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
	});
});

describe("AttemptSummaryBody — Highlight + ghi chú giáo viên (#332)", () => {
	const essay = "The graph shows a clear upward trend.";
	const start = essay.indexOf("clear");
	const annotated: QuizAttemptSummary = {
		...summary,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 0,
		items: [],
		essay,
		grade: {
			scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			band: 6,
			feedback: "",
			gradedAt: "2026-10-07T03:00:00.000Z",
		},
		part: "task1",
		annotations: [
			{
				id: "ann-2",
				start: essay.indexOf("upward"),
				end: essay.indexOf("upward") + 6,
				note: "Dùng rising.",
			},
			{ id: "ann-1", start, end: start + 5, note: "Đúng từ." },
		],
	};

	it("Đã chấm + 2 annotation: 2 mark đánh số + ghi chú inline ngay sau mark, không còn danh sách (#336)", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={annotated} attemptId={annotated.id} />,
		);
		expect((html.match(/<mark /g) ?? []).length).toBe(2);
		expect(html).toContain('data-n="1"');
		expect(html).toContain('data-n="2"');
		// Số khớp thứ tự xuất hiện: "clear" n=1, "upward" n=2.
		expect(html.indexOf('data-n="1"')).toBeLessThan(html.indexOf('data-n="2"'));
		// Ghi chú inline (#336): 2 span note ngay sau mark tương ứng.
		expect((html.match(/essay-inline-note/g) ?? []).length).toBe(2);
		const clearMark = html.indexOf(">clear</mark>");
		expect(html.indexOf("Đúng từ.")).toBeGreaterThan(clearMark);
		expect(html.indexOf("Đúng từ.")).toBeLessThan(html.indexOf("upward"));
		expect(html).toContain("Dùng rising.");
		// Danh sách riêng đã bỏ khỏi màn học viên.
		expect(html).not.toContain("essay-annotation-list");
		// Đoạn essay phân mảnh đúng — nối lại đủ essay gốc.
		expect(html).toContain("The graph shows a ");
		expect(html).toContain(">clear</mark>");
		expect(html).toContain(" trend.");
	});

	it("Đã chấm: chia 2 khung — grade card nằm sau essay-frame (#336)", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={annotated} attemptId={annotated.id} />,
		);
		expect(html).toContain('data-testid="writing-result-split"');
		expect(html.indexOf("essay-frame")).toBeGreaterThan(-1);
		expect(html.indexOf("essay-frame")).toBeLessThan(
			html.indexOf('data-testid="attempt-grade"'),
		);
		// Card nhận sticky + chống tràn cột; max-h/overflow nằm trong scrollable.
		expect(html).toContain("app:sticky");
		expect(html).toContain("min-w-0");
		// Heading + "Chấm lúc" nằm NGOÀI card (attempt-grade-body) — biên trên
		// card thẳng hàng card bài viết, đối xứng cột trái (heading → meta → card).
		expect(html).toContain('data-testid="attempt-grade-body"');
		expect(html.indexOf("Kết quả chấm của giáo viên")).toBeLessThan(
			html.indexOf('data-testid="attempt-grade-body"'),
		);
		expect(html.indexOf("Chấm lúc")).toBeLessThan(
			html.indexOf('data-testid="attempt-grade-body"'),
		);
	});

	it("Đã chấm nhưng không có key annotations: không mark, không ghi chú, vẫn chia khung + grade card", () => {
		const noAnnotations = { ...annotated } as QuizAttemptSummary;
		delete noAnnotations.annotations;
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={noAnnotations}
				attemptId={noAnnotations.id}
			/>,
		);
		expect(html).not.toContain("<mark");
		expect(html).not.toContain("essay-inline-note");
		expect(html).toContain('data-testid="writing-result-split"');
		expect(html).toContain("Kết quả chấm của giáo viên");
	});

	it("Chưa chấm: không mark, không ghi chú inline, không chia khung", () => {
		const ungraded = { ...annotated } as QuizAttemptSummary;
		delete ungraded.grade;
		delete ungraded.part;
		delete ungraded.annotations;
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={ungraded} attemptId={ungraded.id} />,
		);
		expect(html).not.toContain("<mark");
		expect(html).not.toContain("essay-inline-note");
		expect(html).not.toContain("writing-result-split");
		expect(html).toContain("Giáo viên sẽ chấm bài viết của bạn.");
	});

	it("Ghi chú rỗng không sinh span inline (#336)", () => {
		const emptyNote = {
			...annotated,
			annotations: [{ id: "ann-1", start, end: start + 5, note: "" }],
		};
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={emptyNote} attemptId={emptyNote.id} />,
		);
		expect((html.match(/<mark /g) ?? []).length).toBe(1);
		expect(html).not.toContain("essay-inline-note");
	});

	it("Ghi chú chứa HTML render dạng text (escape qua JSX)", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...annotated,
					annotations: [
						{ id: "ann-1", start, end: start + 5, note: "<b>x</b>" },
					],
				}}
				attemptId={annotated.id}
			/>,
		);
		expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
	});
});

describe("isSplitWritingResult (#336)", () => {
	const graded: QuizAttemptSummary = {
		...summary,
		correctCount: 0,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 0,
		items: [],
		essay: "The graph shows a clear upward trend.",
		skill: "writing",
		part: "task1",
		grade: {
			scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			band: 6,
			feedback: "",
			gradedAt: "2026-10-07T03:00:00.000Z",
		},
	};

	it("Writing đã chấm → true (kể cả essay rỗng '')", () => {
		expect(isSplitWritingResult(graded)).toBe(true);
		expect(isSplitWritingResult({ ...graded, essay: "" })).toBe(true);
	});

	it("Writing chưa chấm → false", () => {
		const ungraded = { ...graded } as QuizAttemptSummary;
		delete ungraded.grade;
		expect(isSplitWritingResult(ungraded)).toBe(false);
	});

	it("Speaking đã chấm → false", () => {
		const speaking: QuizAttemptSummary = {
			...summary,
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 0,
			totalCount: 0,
			items: [],
			essay: null,
			skill: "speaking",
			part: "part2",
			grade: {
				scores: { fluency: 7, lexical: 7, grammar: 7, pronunciation: 7 },
				band: 7,
				feedback: "",
				gradedAt: "2026-10-07T03:00:00.000Z",
			},
		};
		expect(isSplitWritingResult(speaking)).toBe(false);
	});

	it("Reading (essay null/undefined) → false", () => {
		expect(isSplitWritingResult({ ...graded, essay: null })).toBe(false);
		const noEssay = { ...graded } as QuizAttemptSummary;
		delete noEssay.essay;
		expect(isSplitWritingResult(noEssay)).toBe(false);
	});
});

describe("AttemptGradeCard — scrollable + className (#336)", () => {
	const grade: QuizAttemptGrade = {
		scores: { task: 6, coherence: 6.5, lexical: 6, grammar: 6.5 },
		band: 6.5,
		feedback: "Tốt.\nCần ví dụ.",
		gradedAt: "2026-10-07T03:00:00.000Z",
	};

	it("scrollable: section có max-h + overflow-y-auto + overscroll-contain + focus ring + tabIndex, feedback break-words", () => {
		const html = renderToStaticMarkup(
			<AttemptGradeCard
				grade={grade}
				skill="writing"
				part="task1"
				scrollable
			/>,
		);
		expect(html).toContain("overflow-y-auto");
		expect(html).toContain("max-h-");
		expect(html).toContain("overscroll-contain");
		expect(html).toContain("focus-visible:outline-none");
		expect(html).toContain('tabindex="0"');
		expect(html).toContain("break-words");
		// Heading ngoài card: "Kết quả chấm của giáo viên" và "Chấm lúc" nằm
		// trước attempt-grade-body (tabindex gắn trên body, không trên section).
		expect(html.indexOf("Kết quả chấm của giáo viên")).toBeLessThan(
			html.indexOf('data-testid="attempt-grade-body"'),
		);
		expect(html.indexOf("Chấm lúc")).toBeLessThan(
			html.indexOf('data-testid="attempt-grade-body"'),
		);
	});

	it("không scrollable (nhánh Speaking): không tabindex, không overflow, giữ class gốc", () => {
		const html = renderToStaticMarkup(
			<AttemptGradeCard grade={grade} skill="speaking" part="part2" />,
		);
		expect(html).not.toContain("tabindex");
		expect(html).not.toContain("overflow-y-auto");
		expect(html).not.toContain("attempt-grade-body");
		expect(html).toContain("mt-6");
		// "Chấm lúc" giữ vị trí cũ: cuối card, text-xs.
		expect(html.indexOf("Chấm lúc")).toBeGreaterThan(
			html.indexOf('data-testid="grade-feedback"'),
		);
	});

	it("dưới 921px (matchMedia matches=false): không tabindex — không dead tab stop", () => {
		// File chạy node env (không có window) — dựng window tạm cho hook đọc
		// matchMedia, xoá ngay sau test.
		const g = globalThis as unknown as { window?: unknown };
		g.window = {
			matchMedia: vi.fn(() => ({
				matches: false,
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			})),
		};
		try {
			const html = renderToStaticMarkup(
				<AttemptGradeCard
					grade={grade}
					skill="writing"
					part="task1"
					scrollable
				/>,
			);
			expect(html).not.toContain('tabindex="0"');
		} finally {
			delete g.window;
		}
	});

	it("className gộp thêm không mất class gốc (sticky + min-w-0)", () => {
		const html = renderToStaticMarkup(
			<AttemptGradeCard
				grade={grade}
				skill="writing"
				part="task1"
				className="app:sticky app:top-20 min-w-0"
			/>,
		);
		expect(html).toContain("mt-6");
		expect(html).toContain("app:sticky");
		expect(html).toContain("min-w-0");
	});
});

describe("AttemptSummaryBody — hybrid MCQ + Writing result (#574)", () => {
	const hybridBase: QuizAttemptSummary = {
		id: "att-hybrid",
		assignmentId: "ca-hybrid",
		title: "Grammar + Writing Homework",
		status: "submitted",
		skill: "grammar",
		correctCount: 2,
		wrongCount: 1,
		skippedCount: 0,
		totalCount: 3,
		startedAt: "2026-11-04T08:00:00.000Z",
		submittedAt: "2026-11-04T08:15:00.000Z",
		items: [
			{ verdict: "correct", key: "A", answer: "A" },
			{ verdict: "correct", key: "B", answer: "B" },
			{ verdict: "wrong", key: "C", answer: "D" },
		],
		essay: "Technology changes modern classrooms significantly.",
	};

	it("renders BOTH MCQ score card/compact list AND essay frame + awaiting-grade before teacher grades", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={hybridBase} attemptId="att-hybrid" />,
		);
		expect(html).toContain('data-testid="awaiting-grade"');
		expect(html).toContain("Bảng đáp án");
		expect(html).toContain("Xem chi tiết bài làm");
		expect(html).toContain('data-testid="essay-frame"');
		expect(html).toContain(
			"Technology changes modern classrooms significantly.",
		);
		expect(html).toContain("Giáo viên sẽ chấm bài viết của bạn.");
	});

	it("renders BOTH MCQ score card AND 2-column writing grade + highlights once teacher grades", () => {
		const graded: QuizAttemptSummary = {
			...hybridBase,
			part: "task2",
			grade: {
				scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
				band: 6.5,
				feedback: "Clear argument structure.",
				gradedAt: "2026-11-04T09:00:00.000Z",
			},
			annotations: [
				{ id: "ann-1", start: 0, end: 10, note: "Strong topic word" },
			],
		};
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={graded} attemptId="att-hybrid" />,
		);
		expect(html).not.toContain('data-testid="awaiting-grade"');
		expect(html).toContain("Bảng đáp án");
		expect(html).toContain('data-testid="writing-result-split"');
		expect(html).toContain("Task Response");
		expect(html).toContain("Clear argument structure.");
		expect(html).toContain("Strong topic word");
	});
});

describe("AttemptSummaryBody — Shadowing summary panel", () => {
	it("renders ShadowingSummaryPanel instead of MCQ score card when summary.type === 'shadowing'", () => {
		const shadowingSummary: QuizAttemptSummary = {
			id: "att-shadow-1",
			assignmentId: "asg-shadow-1",
			title: "Buổi 2 — Do You Speak English?",
			type: "shadowing",
			status: "submitted",
			correctCount: 0,
			wrongCount: 0,
			skippedCount: 2,
			totalCount: 2,
			startedAt: "2026-11-30T08:00:00.000Z",
			submittedAt: "2026-11-30T08:05:00.000Z",
			items: [
				{
					verdict: "skipped",
					key: "",
					answer: JSON.stringify({
						v: 1,
						s: "pass",
						b: 90,
						n: 1,
						l: { m: "speech", p: true, sc: 90, t: "Excuse me" },
					}),
				},
				{
					verdict: "skipped",
					key: "",
					answer: JSON.stringify({
						v: 1,
						s: "retry",
						b: 50,
						n: 2,
						l: { m: "typed", p: false, sc: 50, t: "Do you" },
					}),
				},
			],
		};

		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={shadowingSummary}
				attemptId="att-shadow-1"
			/>,
		);
		expect(html).toContain('data-testid="shadowing-summary-panel"');
		expect(html).toContain("70%");
		expect(html).toContain("1/2");
		expect(html).toContain("Câu 02");
		expect(html).toContain("Xem chi tiết");
		expect(html).not.toContain("Bảng đáp án");
	});
});

describe("AttemptSummaryBody — IELTS objective Band", () => {
	const baseSummary: QuizAttemptSummary = {
		id: "att-band-1",
		assignmentId: "asg-band-1",
		title: "Reading Passage 1",
		status: "submitted",
		skill: "reading",
		correctCount: 11,
		wrongCount: 2,
		skippedCount: 0,
		totalCount: 13,
		startedAt: "2026-12-10T08:00:00.000Z",
		submittedAt: "2026-12-10T08:15:00.000Z",
		items: [],
	};

	it("renders Band ước tính and Quy đổi 34/40 for Reading 11/13 without %", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody summary={baseSummary} attemptId="att-band-1" />,
		);
		expect(html).toContain('data-testid="attempt-estimated-band"');
		expect(html).toContain(">7.5<");
		expect(html).toContain("Band ước tính");
		expect(html).toContain("Quy đổi 34/40");
		expect(html).not.toContain("%");
	});

	it("renders Band IELTS without Quy đổi for Listening 34/40", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					skill: "listening",
					correctCount: 34,
					wrongCount: 6,
					totalCount: 40,
				}}
				attemptId="att-band-40"
			/>,
		);
		expect(html).toContain('data-testid="attempt-estimated-band"');
		expect(html).toContain("Band IELTS");
		expect(html).toContain(">7.5<");
		expect(html).not.toContain("Quy đổi");
	});

	it("renders short-quiz caveat note for Reading 5/6", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					correctCount: 5,
					wrongCount: 1,
					totalCount: 6,
				}}
				attemptId="att-band-short"
			/>,
		);
		expect(html).toContain('data-testid="attempt-estimated-band"');
		expect(html).toContain('data-testid="attempt-band-short-note"');
	});

	it("renders < 4.0 and Quy đổi 6/40 for Reading 2/13", () => {
		const html = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					correctCount: 2,
					wrongCount: 11,
					totalCount: 13,
				}}
				attemptId="att-band-low"
			/>,
		);
		expect(html).toContain('data-testid="attempt-estimated-band"');
		expect(html).toContain("&lt; 4.0");
		expect(html).toContain("Quy đổi 6/40");
	});

	it("omits Band for 0/13, communication class, grammar, and hybrid Reading+Writing", () => {
		const zeroHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					correctCount: 0,
					wrongCount: 13,
				}}
				attemptId="att-band-zero"
			/>,
		);
		expect(zeroHtml).not.toContain('data-testid="attempt-estimated-band"');

		const commHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					classType: "communication",
				}}
				attemptId="att-band-comm"
			/>,
		);
		expect(commHtml).not.toContain('data-testid="attempt-estimated-band"');

		const grammarHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					skill: "grammar",
				}}
				attemptId="att-band-grammar"
			/>,
		);
		expect(grammarHtml).not.toContain('data-testid="attempt-estimated-band"');

		const hybridEssayHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					essay: "Some essay response...",
				}}
				attemptId="att-band-hybrid-1"
			/>,
		);
		expect(hybridEssayHtml).not.toContain(
			'data-testid="attempt-estimated-band"',
		);

		const hybridEmptyEssayHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					essay: "",
				}}
				attemptId="att-band-hybrid-2"
			/>,
		);
		expect(hybridEmptyEssayHtml).not.toContain(
			'data-testid="attempt-estimated-band"',
		);

		const classifyHtml = renderToStaticMarkup(
			<AttemptSummaryBody
				summary={{
					...baseSummary,
					skill: "listening",
					type: "classify",
					correctCount: 7,
					wrongCount: 2,
					skippedCount: 1,
					totalCount: 10,
					items: [
						{
							stem: "say",
							answer: "/eɪ/",
							key: "/eɪ/",
							verdict: "correct",
						},
						{
							stem: "up",
							answer: null,
							key: "/ʌ/",
							verdict: "skipped",
						},
					],
				}}
				attemptId="att-band-classify"
			/>,
		);
		expect(classifyHtml).not.toContain('data-testid="attempt-estimated-band"');
		expect(classifyHtml).toContain("say");
		expect(classifyHtml).toContain("/eɪ/");
		expect(classifyHtml).toContain("Chưa xếp");
		expect(classifyHtml).not.toContain("\t");
	});
});
