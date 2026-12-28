// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AdminFeedbackFormDetail,
	AdminFeedbackResponseListItem,
	AdminFeedbackSummaryResponse,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { FeedbackResultsPanel } from "./feedback-results-panel";
import { FeedbackTestClient } from "./feedback-test-client";

const FORM: AdminFeedbackFormDetail = {
	id: "form-1",
	orgId: null,
	orgName: null,
	title: "Khảo sát cuối khóa",
	description: "",
	status: "active",
	allowSkip: true,
	version: 2,
	questionCount: 3,
	activeRuleCount: 1,
	pendingDispatchCount: 2,
	submittedCount: 10,
	dismissedCount: 1,
	cancelledCount: 0,
	totalDispatches: 13,
	responseCount: 10,
	responseRate: 76.9,
	createdByEmail: "admin@test.local",
	updatedByEmail: "admin@test.local",
	createdAt: "2026-12-18T00:00:00.000Z",
	updatedAt: "2026-12-18T00:00:00.000Z",
	questions: [
		{
			id: "q-rate",
			position: 0,
			type: "rating",
			label: "Mức độ hài lòng",
			description: "",
			required: true,
			minLabel: "Thấp",
			maxLabel: "Cao",
			ratingMin: 1,
			ratingMax: 5,
		},
		{
			id: "q-choice",
			position: 1,
			type: "single_choice",
			label: "Điểm thích nhất",
			description: "",
			required: true,
			options: [{ id: "opt-1", label: "Giáo viên nhiệt tình" }],
		},
		{
			id: "q-text",
			position: 2,
			type: "textarea",
			label: "Góp ý thêm",
			description: "",
			required: false,
			placeholder: "",
			maxLength: 1000,
		},
	],
};

const LONG_TEXT = `${"Ý kiến rất chi tiết của học viên về bài giảng và tài liệu luyện thi IELTS. ".repeat(5)}<script>alert(1)</script>`;

const SUMMARY: AdminFeedbackSummaryResponse = {
	formId: "form-1",
	formTitle: "Khảo sát cuối khóa",
	totalDispatches: 13,
	pendingCount: 2,
	submittedCount: 10,
	dismissedCount: 1,
	cancelledCount: 0,
	responseRate: 76.9,
	questions: [
		{
			questionId: "q-rate",
			type: "rating",
			label: "Mức độ hài lòng",
			position: 0,
			isArchivedQuestion: false,
			answeredCount: 10,
			averageRating: 4.6,
			distribution: [
				{ rating: 1, count: 0, percentage: 0 },
				{ rating: 2, count: 0, percentage: 0 },
				{ rating: 3, count: 1, percentage: 10 },
				{ rating: 4, count: 2, percentage: 20 },
				{ rating: 5, count: 7, percentage: 70 },
			],
		},
		{
			questionId: "q-choice",
			type: "single_choice",
			label: "Điểm thích nhất",
			position: 1,
			isArchivedQuestion: false,
			answeredCount: 10,
			options: [
				{
					id: "opt-1",
					label: "Giáo viên nhiệt tình",
					count: 8,
					percentage: 80,
					isArchivedOption: false,
				},
				{
					id: "opt-old",
					label: "Lựa chọn cũ đã xóa",
					count: 2,
					percentage: 20,
					isArchivedOption: true,
				},
			],
		},
		{
			questionId: "q-old",
			type: "textarea",
			label: "Câu hỏi cũ từ phiên bản 1",
			position: 2,
			isArchivedQuestion: true,
			answeredCount: 1,
			entries: [
				{
					responseId: "resp-1",
					studentId: "stu-1",
					studentName: "Nguyễn Minh Anh",
					studentEmail: "minhanh@example.com",
					orgId: "org-1",
					orgName: "Cô Mỹ IELTS",
					classId: "cls-1",
					className: "IELTS 6.5 K14",
					source: "auto",
					text: LONG_TEXT,
					submittedAt: "2026-12-18T02:30:00.000Z",
				},
			],
		},
	],
};

const RESPONSE_ITEM: AdminFeedbackResponseListItem = {
	id: "resp-1",
	dispatchId: "disp-1",
	orgId: "org-1",
	orgName: "Cô Mỹ IELTS",
	formId: "form-1",
	formVersion: 2,
	studentId: "stu-1",
	studentName: "Nguyễn Minh Anh",
	studentEmail: "minhanh@example.com",
	classId: "cls-1",
	className: "IELTS 6.5 K14",
	source: "auto",
	submittedAt: "2026-12-18T02:30:00.000Z",
	formSnapshot: {
		id: "form-1",
		version: 2,
		title: "Khảo sát cuối khóa",
		description: "",
		allowSkip: true,
		questions: FORM.questions,
	},
	answers: [
		{ questionId: "q-rate", type: "rating", rating: 5 },
		{ questionId: "q-choice", type: "single_choice", optionId: "opt-1" },
		{ questionId: "q-text", type: "textarea", text: LONG_TEXT },
	],
};

function jsonResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body),
	} as Response;
}

async function waitUntil(fn: () => void) {
	const deadline = Date.now() + 2000;
	let lastErr: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((r) => setTimeout(r, 15));
		});
		try {
			fn();
			return;
		} catch (err) {
			lastErr = err;
		}
	}
	throw lastErr;
}

describe("FeedbackResultsPanel", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
			const u = String(url);
			if (u.includes("/targets/classes")) {
				return jsonResponse(200, {
					items: [],
					total: 0,
					page: 1,
					pageSize: 100,
				});
			}
			if (u.includes("/summary")) {
				return jsonResponse(200, SUMMARY);
			}
			if (u.includes("/responses")) {
				return jsonResponse(200, {
					items: [RESPONSE_ITEM],
					total: 1,
					page: 1,
					pageSize: 20,
				});
			}
			return jsonResponse(200, {});
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
	});

	function renderPanel(orgs: AdminFeedbackTargetOrgItem[]) {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<FeedbackTestClient>
						<FeedbackResultsPanel
							form={FORM}
							orgs={orgs}
							filters={{ source: "all" }}
							onUpdateFilters={vi.fn()}
						/>
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		});
	}

	it("hiển thị 4 KPI, nhãn câu hỏi/lựa chọn cũ, Xem đầy đủ, mở chi tiết nguyên văn an toàn XSS", async () => {
		renderPanel([
			{
				id: "org-1",
				name: "Cô Mỹ IELTS",
				activeClassCount: 2,
				activeStudentCount: 18,
			},
			{
				id: "org-2",
				name: "English Hub",
				activeClassCount: 1,
				activeStudentCount: 10,
			},
		]);

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="feedback-kpi-sent"]')
					?.textContent,
			).toContain("13");
			expect(
				container.querySelector('[data-testid="feedback-kpi-responded"]')
					?.textContent,
			).toContain("10");
			expect(
				container.querySelector('[data-testid="feedback-kpi-rate"]')
					?.textContent,
			).toContain("76,9%");
			expect(
				container.querySelector('[data-testid="feedback-kpi-pending"]')
					?.textContent,
			).toContain("2");
		});

		expect(
			container.querySelector('[data-testid="feedback-results-org-filter"]'),
		).not.toBeNull();

		const choiceCard = container.querySelector(
			'[data-testid="feedback-analytics-question-q-choice"]',
		);
		expect(choiceCard?.textContent).toContain("(Lựa chọn cũ)");

		const archivedCard = container.querySelector(
			'[data-testid="feedback-analytics-question-q-old"]',
		);
		expect(archivedCard?.textContent).toContain("(Câu hỏi cũ)");

		const expandTextBtn = Array.from(
			archivedCard?.querySelectorAll("button") ?? [],
		).find((b) => b.textContent?.includes("Xem đầy đủ"));
		expect(expandTextBtn).toBeDefined();
		act(() => {
			expandTextBtn?.click();
		});
		expect(archivedCard?.textContent).toContain("Thu gọn");

		// Mở phản hồi chi tiết inline & đảm bảo <script> hiển thị plain-text (không thực thi)
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-response-toggle-resp-1"]',
				) as HTMLButtonElement
			).click();
		});

		const detail = container.querySelector(
			'[data-testid="feedback-response-detail-resp-1"]',
		);
		expect(detail).not.toBeNull();
		expect(detail?.querySelector("script")).toBeNull();
		expect(detail?.textContent).toContain("<script>alert(1)</script>");
		expect(detail?.textContent).toContain(LONG_TEXT);
	});

	it("ẩn bộ lọc tổ chức khi hệ thống chỉ có <= 1 tổ chức", async () => {
		renderPanel([
			{
				id: "org-1",
				name: "Cô Mỹ IELTS",
				activeClassCount: 2,
				activeStudentCount: 18,
			},
		]);

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="feedback-kpi-sent"]')
					?.textContent,
			).toContain("13");
		});
		expect(
			container.querySelector('[data-testid="feedback-results-org-filter"]'),
		).toBeNull();
	});
});
