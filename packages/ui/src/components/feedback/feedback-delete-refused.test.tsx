// @vitest-environment jsdom

/**
 * Trong lúc một lần gộp chưa đối chiếu xong, máy chủ từ chối xóa quy tắc, biểu mẫu và
 * câu hỏi khảo sát. Màn hình phải nói đúng lý do đó, giữ nguyên mục chưa bị xóa và
 * những gì đang soạn.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ORG_MERGE_DELETE_REFUSED_ERROR } from "@teacher-os/api/contracts";
import type {
	AdminFeedbackFormDetail,
	AdminFeedbackRuleView,
} from "@teacher-os/api/feedback-contracts";
import { FeedbackDetailPage } from "@teacher-os/ui/components/feedback/feedback-detail-page";
import { FeedbackListPage } from "@teacher-os/ui/components/feedback/feedback-list-page";
import { FeedbackRulesPanel } from "@teacher-os/ui/components/feedback/feedback-rules-panel";
import { FeedbackTestClient } from "@teacher-os/ui/components/feedback/feedback-test-client";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	useParams: () => ({ formId: "form-1" }),
	useSearch: () => ({ tab: "builder" }),
	useBlocker: () => ({ status: "idle" }),
	useNavigate: () => vi.fn(),
	Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const REASON = ORG_MERGE_DELETE_REFUSED_ERROR.error;
const DAY = "2026-12-20T03:00:00.000Z";
const form: AdminFeedbackFormDetail = {
	id: "form-1",
	orgId: null,
	orgName: null,
	title: "Khảo sát buổi 3",
	description: "",
	status: "draft",
	allowSkip: true,
	version: 1,
	questionCount: 1,
	activeRuleCount: 1,
	pendingDispatchCount: 0,
	submittedCount: 0,
	dismissedCount: 0,
	cancelledCount: 0,
	totalDispatches: 0,
	responseCount: 0,
	responseRate: 0,
	createdByEmail: "",
	updatedByEmail: "",
	createdAt: DAY,
	updatedAt: DAY,
	questions: ["Bạn thấy buổi học thế nào?", "Bạn cần thêm gì?"].map(
		(label, position) => ({
			id: `q-${position}`,
			position,
			type: "textarea",
			label,
			description: "",
			required: true,
			placeholder: "",
			maxLength: 500,
		}),
	),
};
const rule: AdminFeedbackRuleView = {
	id: "rule-1",
	formId: "form-1",
	triggerType: "session_milestone",
	milestoneSessionNumber: 3,
	scope: "class",
	orgId: "org-1",
	orgName: "Trung tâm Một",
	classId: "class-1",
	className: "Lớp Sáng",
	classType: null,
	uniquenessKey: "",
	enabled: true,
	effectiveFrom: DAY,
	triggeredCount: 0,
	createdByEmail: "",
	createdAt: DAY,
	updatedAt: DAY,
};

let refused: string[];
beforeEach(() => {
	refused = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (!init?.method) {
			return Response.json(
				url.endsWith("/forms/form-1")
					? { form, rules: [rule] }
					: { items: [form], total: 1 },
			);
		}
		refused.push(`${init.method} ${url}`);
		return Response.json(ORG_MERGE_DELETE_REFUSED_ERROR, { status: 409 });
	});
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const open = (page: ReactNode) =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<FeedbackTestClient>{page}</FeedbackTestClient>
		</QueryClientProvider>,
	);

it("says why a rule could not be deleted or switched, and keeps it", async () => {
	open(<FeedbackRulesPanel form={form} rules={[rule]} orgs={[]} />);
	fireEvent.click(screen.getByTestId("feedback-rule-delete-rule-1"));
	fireEvent.click(screen.getByRole("button", { name: "Xóa quy tắc" }));
	await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REASON));
	fireEvent.click(screen.getByTestId("feedback-rule-toggle-rule-1"));
	await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
	expect(toast.error).toHaveBeenLastCalledWith(REASON);
	expect(refused).toEqual([
		"DELETE /api/admin/feedback/rules/rule-1",
		"PATCH /api/admin/feedback/rules/rule-1",
	]);
	expect(toast.success).not.toHaveBeenCalled();
	expect(screen.getByTestId("feedback-rule-card-rule-1")).toBeTruthy();
	expect(
		screen
			.getByTestId("feedback-rule-toggle-rule-1")
			.getAttribute("aria-checked"),
	).toBe("true");
});

it("says why a draft could not be deleted, and keeps it in the list", async () => {
	open(<FeedbackListPage />);
	const [more] = await screen.findAllByTestId("feedback-form-more-form-1");
	fireEvent.click(more as HTMLElement);
	fireEvent.click(await screen.findByRole("menuitem", { name: "Xóa nháp" }));
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(within(dialog).getByRole("button", { name: "Xóa bản nháp" }));
	expect((await within(dialog).findByRole("alert")).textContent).toBe(REASON);
	expect(refused).toEqual(["DELETE /api/admin/feedback/forms/form-1"]);
	expect(toast.success).not.toHaveBeenCalled();
	fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));
	expect(screen.getAllByText(form.title).length).toBeGreaterThan(0);
});

it("says why a question could not be removed, and keeps what was typed", async () => {
	open(<FeedbackDetailPage />);
	const title = await screen.findByTestId<HTMLInputElement>(
		"feedback-title-input",
	);
	fireEvent.change(title, { target: { value: "Tên đang sửa dở" } });
	fireEvent.click(screen.getByTestId("feedback-question-delete-1"));
	fireEvent.click(screen.getByRole("button", { name: "Xóa câu" }));
	expect(screen.queryByTestId("feedback-question-prompt-1")).toBeNull();
	fireEvent.click(screen.getByTestId("feedback-save-btn"));
	await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REASON));
	expect(refused).toEqual(["PUT /api/admin/feedback/forms/form-1"]);
	expect(toast.success).not.toHaveBeenCalled();
	expect(title.value).toBe("Tên đang sửa dở");
	expect(screen.queryByTestId("feedback-question-prompt-1")).toBeNull();
	expect(
		screen.getByTestId<HTMLButtonElement>("feedback-save-btn").disabled,
	).toBe(false);
});
