import type { StudentQuizQuestion } from "@teacher-os/api/contracts";
import { buildQuizParts } from "@teacher-os/api/lib/quiz-parts";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	QuizExitGuardDialog,
	QuizResumeDialog,
	QuizStartDialog,
	QuizSubmitGuardDialog,
} from "@/components/quiz/quiz-lifecycle-dialogs";
import { QuizRuntimeHeader } from "@/components/quiz/quiz-runtime-header";
import {
	resolveQuizExitTarget,
	sanitizeReturnTo,
} from "@/lib/quiz-exit-target";

// QuizRuntimeHeader dùng TanStack Link (exit về lớp/overview/practice) —
// stub thành <a> có nội suy $param + query search để renderToStaticMarkup chạy không cần router context.
vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string | undefined>;
		className?: string;
		children: React.ReactNode;
	}) => {
		const path = props.params
			? Object.entries(props.params).reduce(
					(acc, [key, value]) => acc.replace(`$${key}`, value),
					props.to,
				)
			: props.to;
		const qs = props.search
			? new URLSearchParams(
					Object.entries(props.search).filter(
						(entry): entry is [string, string] =>
							typeof entry[1] === "string" && entry[1].length > 0,
					),
				).toString()
			: "";
		const href = qs ? `${path}?${qs}` : path;
		return (
			<a href={href} className={props.className}>
				{props.children}
			</a>
		);
	},
}));

const fiveQuestions: StudentQuizQuestion[] = Array.from(
	{ length: 5 },
	(_, index) => ({ stem: `Câu ${index + 1}`, opts: null, pin: null }),
);

describe("QuizNavigator — trạng thái nút câu", () => {
	it("đã làm = accent fill; chưa = surface + border; status line đếm đúng", () => {
		const html = renderToStaticMarkup(
			<QuizNavigator
				parts={buildQuizParts(fiveQuestions, "tfng")}
				answers={{ 0: "TRUE", 2: "glue" }}
				current={null}
				onSelect={() => undefined}
			/>,
		);
		// Progress status semantics.
		expect(html).toContain('role="status"');
		expect(html).toContain("Đã trả lời 2/5 câu");

		// Answered: accent fill (bg-primary + text-primary-foreground).
		expect(html).toContain('data-answered="true"');
		expect(html).toContain('data-answered="false"');
		expect(html).toContain("bg-primary text-primary-foreground");
		// Unanswered: nền trang + viền hairline (v2).
		expect(html).toContain("border-border bg-background");
		// Số câu + aria label trạng thái.
		expect(html).toContain('aria-label="Câu 1 — đã trả lời"');
		expect(html).toContain('aria-label="Câu 2 — chưa trả lời"');
		expect((html.match(/<button/g) ?? []).length).toBe(5);
	});

	it("đề nhiều cụm → không có tab nhóm, đủ nút số câu theo thứ tự", () => {
		const mixed: StudentQuizQuestion[] = [
			{ stem: "A", opts: null, pin: null, type: "tfng" },
			{ stem: "B", opts: null, pin: null, type: "tfng" },
			{ stem: "C ____", opts: null, pin: null, type: "note" },
			{ stem: "D ____", opts: null, pin: null, type: "note" },
			{ stem: "E ____", opts: null, pin: null, type: "note" },
		];
		const parts = buildQuizParts(mixed, "note");
		expect(parts.length).toBeGreaterThan(1);
		const html = renderToStaticMarkup(
			<QuizNavigator
				parts={parts}
				answers={{}}
				current={null}
				onSelect={() => undefined}
			/>,
		);
		expect(html).not.toContain("tablist");
		expect(html).not.toContain('role="tab"');
		expect(html).not.toContain("Questions 1–2");
		const order = [...html.matchAll(/data-question="(\d+)"/g)].map((match) =>
			Number(match[1]),
		);
		expect(order).toEqual([0, 1, 2, 3, 4]);
	});

	it("thanh trải full chiều ngang — không còn max-w-[720px]; dưới lg giới hạn chiều cao có cuộn", () => {
		const html = renderToStaticMarkup(
			<QuizNavigator
				parts={buildQuizParts(fiveQuestions, "tfng")}
				answers={{}}
				current={null}
				onSelect={() => undefined}
			/>,
		);
		expect(html).not.toContain("max-w-[720px]");
		expect(html).toContain("max-h-[30svh]");
		expect(html).toContain("overflow-y-auto");
	});

	it("highlight câu hiện tại qua aria-current + outline", () => {
		const html = renderToStaticMarkup(
			<QuizNavigator
				parts={buildQuizParts(fiveQuestions, "tfng")}
				answers={{}}
				current={3}
				onSelect={() => undefined}
			/>,
		);
		expect(html).toContain('aria-current="true"');
		expect(html).toContain("outline-primary");
	});
});

describe("scrollToQuestion — scroll-to target", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("cuộn + focus đúng anchor id của câu", () => {
		const scrollIntoView = vi.fn();
		const focus = vi.fn();
		const anchors: Record<string, unknown> = {
			"quiz-q-3": { scrollIntoView, focus },
		};
		vi.stubGlobal("document", {
			getElementById: (id: string) => anchors[id] ?? null,
		});

		scrollToQuestion(2);

		expect(scrollIntoView).toHaveBeenCalledWith({
			behavior: "smooth",
			block: "start",
		});
		expect(focus).toHaveBeenCalledWith({ preventScroll: true });
	});

	it("câu không tồn tại → no-op an toàn", () => {
		vi.stubGlobal("document", {
			getElementById: () => null,
		});
		expect(() => scrollToQuestion(99)).not.toThrow();
	});
});

describe("QuizRuntimeHeader — save-state element (RT#7)", () => {
	const header = (saveState: "saving" | "saved" | "error" | null) =>
		renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Test 5"
				saveState={saveState}
				onSubmitClick={() => undefined}
				submitDisabled={false}
			/>,
		);

	it("role=status + data-testid + nhãn 3 trạng thái terminal", () => {
		expect(header("saving")).toContain('role="status"');
		expect(header("saving")).toContain('data-testid="save-state"');
		expect(header("saving")).toContain('data-state="saving"');
		expect(header("saving")).toContain("Đang lưu…");
		expect(header("saved")).toContain("Đã lưu");
		expect(header("error")).toContain("Lỗi lưu");
	});

	it("saveState=null (start gate) → không render save-state", () => {
		expect(header(null)).not.toContain('data-testid="save-state"');
	});

	it("nút Nộp bài disable theo prop; onSubmitClick=null giấu nút", () => {
		const enabled = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="T"
				saveState="saved"
				onSubmitClick={() => undefined}
			/>,
		);
		expect(enabled).toContain("Nộp bài");
		expect(enabled).not.toContain('disabled=""');

		const disabled = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="T"
				saveState="saving"
				onSubmitClick={() => undefined}
				submitDisabled
			/>,
		);
		expect(disabled).toContain("disabled");

		const noSubmit = renderToStaticMarkup(
			<QuizRuntimeHeader title="T" saveState={null} onSubmitClick={null} />,
		);
		expect(noSubmit).not.toContain("Nộp bài");
		expect(noSubmit).toContain('href="/"');
	});

	it("nút Nộp bài dùng màu chữ tương phản cao text-primary-foreground và không dùng text-bg (#586)", () => {
		const html = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="T"
				saveState="saved"
				onSubmitClick={() => undefined}
			/>,
		);
		expect(html).not.toContain("text-bg");
		expect(html).toContain("text-primary-foreground");
	});

	it("hiển thị hạn nộp khi có dueText và giấu khi dueText rỗng/null (#587)", () => {
		const withDue = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Test 5"
				dueText="Hạn: 17:00 15/11"
				saveState="saved"
				onSubmitClick={() => undefined}
			/>,
		);
		expect(withDue).toContain('data-testid="quiz-runtime-due"');
		expect(withDue).toContain("Hạn: 17:00 15/11");
		expect(withDue).toContain("font-mono text-[11px] text-muted-foreground");

		const withoutDue = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Test 5"
				dueText=""
				saveState="saved"
				onSubmitClick={() => undefined}
			/>,
		);
		expect(withoutDue).not.toContain('data-testid="quiz-runtime-due"');

		const nullDue = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Practice Test"
				dueText={null}
				saveState={null}
				onSubmitClick={null}
			/>,
		);
		expect(nullDue).not.toContain('data-testid="quiz-runtime-due"');
	});

	it("bảo vệ layout trên mobile khi tiêu đề bài thi dài: tiêu đề truncate, hạn nộp whitespace-nowrap shrink-0 (#587)", () => {
		const longTitle =
			"IELTS Academic Reading Test 2026 - Comprehensive Diagnostic Practice Assignment for Advanced Students";
		const html = renderToStaticMarkup(
			<QuizRuntimeHeader
				title={longTitle}
				dueText="Hạn: 17:00 15/11"
				saveState="saved"
				onSubmitClick={() => undefined}
			/>,
		);
		expect(html).toContain("truncate");
		expect(html).toContain("min-w-0");
		expect(html).toContain("whitespace-nowrap");
		expect(html).toContain("shrink-0");
		expect(html).toContain("Thoát");
		expect(html).toContain("Nộp bài");
	});

	it("hỗ trợ exitTarget cho đề luyện tập (/practice/$skill và /practice) trong khi giữ mặc định href='/' (#883)", () => {
		const defaultHtml = renderToStaticMarkup(
			<QuizRuntimeHeader title="A" saveState={null} onSubmitClick={null} />,
		);
		expect(defaultHtml).toContain('href="/"');

		const practiceSkillHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading"
				saveState={null}
				onSubmitClick={null}
				exitTarget={{ to: "/practice/$skill", params: { skill: "reading" } }}
			/>,
		);
		expect(practiceSkillHtml).toContain('href="/practice/reading"');

		const practiceFallbackHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Practice"
				saveState={null}
				onSubmitClick={null}
				exitTarget={{ to: "/practice" }}
			/>,
		);
		expect(practiceFallbackHtml).toContain('href="/practice"');

		const classExitHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Unit 1 Homework"
				saveState={null}
				onSubmitClick={null}
				exitTarget={{
					to: "/classes/$classId",
					params: { classId: "cls-1" },
					search: { tab: "assignments" },
				}}
			/>,
		);
		expect(classExitHtml).toContain('href="/classes/cls-1?tab=assignments"');
		expect(classExitHtml).toContain("Danh sách bài tập");

		const returnToHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Unit 1 Homework"
				saveState={null}
				onSubmitClick={null}
				exitTarget={{
					to: "returnTo",
					href: "/classes/cls-2?tab=assignments",
				}}
			/>,
		);
		expect(returnToHtml).toContain('href="/classes/cls-2?tab=assignments"');
		expect(returnToHtml).toContain("Danh sách bài tập");
	});

	it("renders responsive icon-only exit button below sm across all 6 exitTarget branches (#1449)", () => {
		const cases: Array<{
			name: string;
			exitTarget?: Parameters<typeof QuizRuntimeHeader>[0]["exitTarget"];
			onExitClick?: () => void;
			expectedLabel: string;
			expectedTag: "button" | "a";
		}> = [
			{
				name: "onExitClick",
				exitTarget: {
					to: "/classes/$classId",
					params: { classId: "cls-1" },
					search: { tab: "assignments" },
				},
				onExitClick: () => undefined,
				expectedLabel: "Danh sách bài tập",
				expectedTag: "button",
			},
			{
				name: "/practice/$skill",
				exitTarget: { to: "/practice/$skill", params: { skill: "reading" } },
				expectedLabel: "Thoát",
				expectedTag: "a",
			},
			{
				name: "/practice",
				exitTarget: { to: "/practice" },
				expectedLabel: "Thoát",
				expectedTag: "a",
			},
			{
				name: "/classes/$classId",
				exitTarget: {
					to: "/classes/$classId",
					params: { classId: "cls-1" },
					search: { tab: "assignments" },
				},
				expectedLabel: "Danh sách bài tập",
				expectedTag: "a",
			},
			{
				name: "returnTo test",
				exitTarget: { to: "returnTo", href: "/learn/tests/t-1" },
				expectedLabel: "Về bộ đề",
				expectedTag: "a",
			},
			{
				name: "returnTo class",
				exitTarget: {
					to: "returnTo",
					href: "/classes/cls-2?tab=assignments",
				},
				expectedLabel: "Danh sách bài tập",
				expectedTag: "a",
			},
			{
				name: "fallback /",
				expectedLabel: "Thoát",
				expectedTag: "a",
			},
		];

		for (const item of cases) {
			const html = renderToStaticMarkup(
				<QuizRuntimeHeader
					title="Nghe điền từ: Trái cây lạ"
					saveState="saved"
					onSubmitClick={() => undefined}
					exitTarget={item.exitTarget}
					onExitClick={item.onExitClick}
				/>,
			);
			const match = html.match(
				new RegExp(
					`<${item.expectedTag}\\b[^>]*class="([^"]*group/back[^"]*)"[^>]*>([\\s\\S]*?)</${item.expectedTag}>`,
				),
			);
			expect(match, item.name).not.toBeNull();
			const className = match?.[1] ?? "";
			const innerHtml = match?.[2] ?? "";
			expect(className, item.name).toContain("relative");
			expect(className, item.name).toContain("min-h-10");
			expect(className, item.name).toContain("min-w-10");
			expect(className, item.name).toContain("px-0");
			expect(className, item.name).toContain("sm:min-h-9");
			expect(className, item.name).toContain("sm:min-w-0");
			expect(className, item.name).toContain("sm:px-3");
			expect(/(?:^|\s)px-3(?:\s|$)/.test(className), item.name).toBe(false);
			expect(innerHtml, item.name).toContain(
				`<span class="sr-only sm:not-sr-only sm:whitespace-nowrap">${item.expectedLabel}</span>`,
			);
		}
	});

	it("resolveQuizExitTarget & sanitizeReturnTo: ưu tiên returnTo hợp lệ -> tab Assignments của lớp -> fallback '/' và chặn open redirect (LMS-FB-29)", () => {
		// Bài của lớp không có returnTo → về /classes/$classId?tab=assignments
		expect(
			resolveQuizExitTarget({
				sourceKind: "assignment",
				classId: "cls-123",
			}),
		).toEqual({
			to: "/classes/$classId",
			params: { classId: "cls-123" },
			search: { tab: "assignments" },
		});

		// Bài không có classId → fallback "/"
		expect(
			resolveQuizExitTarget({
				sourceKind: "assignment",
				classId: null,
			}),
		).toEqual({ to: "/" });

		// returnTo nội bộ hợp lệ được ưu tiên cao nhất
		expect(
			resolveQuizExitTarget({
				sourceKind: "assignment",
				classId: "cls-123",
				returnTo: "/classes/cls-999?tab=assignments",
			}),
		).toEqual({
			to: "returnTo",
			href: "/classes/cls-999?tab=assignments",
		});

		// Chuẩn hoá prefix /student/
		expect(sanitizeReturnTo("/student/classes/cls-1?tab=assignments")).toBe(
			"/classes/cls-1?tab=assignments",
		);

		// Chặn tuyệt đối open redirect
		for (const evil of [
			"https://evil.com",
			"http://evil.com/phish",
			"//evil.com",
			"//evil.com/classes/1",
			"/\\evil.com",
			"javascript:alert(1)",
			"/student//evil.com",
		]) {
			expect(sanitizeReturnTo(evil)).toBeNull();
			expect(
				resolveQuizExitTarget({
					sourceKind: "assignment",
					classId: "cls-safe",
					returnTo: evil,
				}),
			).toEqual({
				to: "/classes/$classId",
				params: { classId: "cls-safe" },
				search: { tab: "assignments" },
			});
		}
	});

	it("QuizExitGuardDialog: hiển thị nút primary Tiếp tục làm và secondary Lưu & Thoát / Thoát (LMS-FB-29)", () => {
		const unsavedHtml = renderToStaticMarkup(
			<QuizExitGuardDialog
				open
				hasUnsavedChanges
				onContinue={() => undefined}
				onExit={() => undefined}
			/>,
		);
		expect(unsavedHtml).toContain("Rời khỏi bài làm?");
		expect(unsavedHtml).toContain("Tiếp tục làm");
		expect(unsavedHtml).toContain("Lưu &amp; Thoát");

		const savedHtml = renderToStaticMarkup(
			<QuizExitGuardDialog
				open
				hasUnsavedChanges={false}
				onContinue={() => undefined}
				onExit={() => undefined}
			/>,
		);
		expect(savedHtml).toContain("Tiếp tục làm");
		expect(savedHtml).toContain("Thoát");
		expect(savedHtml).not.toContain("Lưu &amp; Thoát");
	});

	it("giữ h-14 shrink-0 và render children (đồng hồ đếm ngược) trước nút Nộp bài", () => {
		const html = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Practice"
				saveState="saving"
				onSubmitClick={() => undefined}
			>
				<span data-testid="slot-timer">240:00</span>
			</QuizRuntimeHeader>,
		);
		expect(html).toContain("h-14");
		expect(html).toContain("shrink-0");
		expect(html).toContain('data-testid="slot-timer"');
		expect(html.indexOf('data-testid="save-state"')).toBeLessThan(
			html.indexOf('data-testid="slot-timer"'),
		);
		expect(html.indexOf('data-testid="slot-timer"')).toBeLessThan(
			html.indexOf("Nộp bài"),
		);
	});

	it("gắn aria-describedby tới sr-only reason khi nút Nộp bài bị khóa có lý do và không tạo nested button", () => {
		const reason =
			'Hãy chọn "Tiếp tục" trong hộp thoại để mở khóa nút nộp bài.';
		const disabledHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Practice"
				saveState={null}
				onSubmitClick={() => undefined}
				submitDisabled
				submitDisabledReason={reason}
			/>,
		);
		expect(disabledHtml).not.toContain("text-bg");
		expect((disabledHtml.match(/<button\b/g) ?? []).length).toBe(1);
		expect(disabledHtml).toContain('data-testid="submit-disabled-trigger"');
		expect(disabledHtml).toContain("cursor-not-allowed");
		const describedByMatch = disabledHtml.match(/aria-describedby="([^"]+)"/);
		expect(describedByMatch?.[1]).toBeTruthy();
		const reasonId = describedByMatch?.[1] ?? "";
		expect(disabledHtml).toContain(`id="${reasonId}"`);
		expect(disabledHtml).toContain(
			"Hãy chọn &quot;Tiếp tục&quot; trong hộp thoại để mở khóa nút nộp bài.",
		);

		const enabledHtml = renderToStaticMarkup(
			<QuizRuntimeHeader
				title="Reading Practice"
				saveState="saved"
				onSubmitClick={() => undefined}
				submitDisabled={false}
				submitDisabledReason={reason}
			/>,
		);
		expect((enabledHtml.match(/<button\b/g) ?? []).length).toBe(1);
		expect(enabledHtml).not.toContain("aria-describedby=");
		expect(enabledHtml).not.toContain("cursor-not-allowed");
		expect(enabledHtml).not.toContain('data-testid="submit-disabled-trigger"');
	});
});

describe("QuizLifecycleDialogs — copy vòng đời (Selfomy parity)", () => {
	it("start confirm", () => {
		const html = renderToStaticMarkup(
			<QuizStartDialog
				open
				starting={false}
				onStart={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(html).toContain("Bạn có muốn bắt đầu làm bài ngay bây giờ không?");
		expect(html).toContain("Bắt đầu");
		expect(html).toContain("Quay lại");
		expect(html).toContain('role="alertdialog"');
		expect(html).toContain('aria-modal="true"');
	});

	it("resume khi còn bài chưa hoàn thành", () => {
		const html = renderToStaticMarkup(
			<QuizResumeDialog
				open
				onResume={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(html).toContain(
			"Bạn có bài làm chưa hoàn thành. Bạn có muốn tiếp tục không?",
		);
		expect(html).toContain("Tiếp tục");
		expect(html).toContain('data-testid="quiz-dialog-helper"');
		expect(html).toContain(
			"Hãy chọn &quot;Tiếp tục&quot; để khôi phục bài làm và mở khóa nút &quot;Nộp bài&quot;.",
		);
		expect(html).toContain("z-[60]");
		const describedByMatch = html.match(/aria-describedby="([^"]+)"/);
		expect((describedByMatch?.[1] ?? "").trim().split(/\s+/)).toHaveLength(2);
	});

	it("submit guard đếm câu chưa làm", () => {
		const html = renderToStaticMarkup(
			<QuizSubmitGuardDialog
				open
				unansweredCount={3}
				onConfirm={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(html).toContain("Bạn còn 3 câu hỏi chưa làm");
		expect(html).toContain("Nộp bài");
		expect(html).toContain("bg-destructive");
	});

	it("submit confirm tone='default' dùng nút chính, hỗ trợ confirmDisabled và styling DESIGN.md v2", () => {
		const html = renderToStaticMarkup(
			<QuizSubmitGuardDialog
				open
				unansweredCount={0}
				title="Xác nhận nộp bài"
				description="Bạn đã trả lời tất cả 2 câu hỏi."
				tone="default"
				confirmDisabled
				onConfirm={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(html).toContain("Xác nhận nộp bài");
		expect(html).toContain("Bạn đã trả lời tất cả 2 câu hỏi.");
		expect(html).not.toContain("bg-destructive");
		expect(html).toContain("bg-primary");
		expect(html).toContain("disabled");
		expect(html).toContain("bg-black/50");
		expect(html).toContain("bg-card");
		expect(html).toContain("z-[60]");
		expect(html).not.toContain("bg-primary/40");
		expect(html).not.toContain("outline-hot");
		expect((html.match(/type="button"/g) ?? []).length).toBe(2);
	});

	it("đóng → không render gì", () => {
		const html = renderToStaticMarkup(
			<QuizStartDialog
				open={false}
				starting={false}
				onStart={() => undefined}
				onCancel={() => undefined}
			/>,
		);
		expect(html).toBe("");
	});
});
