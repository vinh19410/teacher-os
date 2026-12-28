// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	FEEDBACK_ERROR_CODES,
	type StudentFeedbackPendingItem,
	type StudentFeedbackPendingResponse,
} from "@teacher-os/api/feedback-contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockPathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("@tanstack/react-router", () => ({
	useRouterState: ({
		select,
	}: {
		select: (s: { location: { pathname: string } }) => unknown;
	}) => select({ location: { pathname: mockPathname.current } }),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
	},
}));

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		clearSessionCache: vi.fn(),
		signOut: vi.fn().mockResolvedValue({ error: null }),
	},
}));

import {
	resetFeedbackModalGateForTests,
	setFeedbackPlacementBlocking,
} from "@/lib/feedback-modal-gate";
import {
	buildFeedbackSnoozeKey,
	getSnoozedFeedbackDispatchIds,
} from "@/lib/feedback-snooze-storage";
import {
	resetStudentSessionUserForTests,
	syncStudentSessionUser,
} from "@/lib/query-client";
import {
	isFeedbackSuppressedPath,
	StudentFeedbackPopupHost,
} from "./student-feedback-popup-host";

function makeItem(
	overrides: Partial<StudentFeedbackPendingItem> & {
		allowSkip?: boolean;
		formVersion?: number;
	} = {},
): StudentFeedbackPendingItem {
	const { allowSkip = true, formVersion = 1, ...rest } = overrides;
	return {
		dispatchId: "disp-1",
		source: "auto",
		orgId: "org-1",
		orgName: "Cô Mỹ IELTS",
		classId: "cls-1",
		className: "IELTS Foundation K12",
		triggerContext: {
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			className: "IELTS Foundation K12",
			orgName: "Cô Mỹ IELTS",
		},
		createdAt: "2026-12-18T01:00:00.000Z",
		form: {
			id: "form-1",
			version: formVersion,
			title: "Khảo sát sau buổi 3",
			description: "Chia sẻ nhanh cảm nhận của bạn nhé.",
			allowSkip,
			questions: [
				{
					id: "q-rate",
					position: 0,
					type: "rating",
					label: "Mức độ hài lòng?",
					description: "",
					required: true,
					minLabel: "Rất chưa hài lòng",
					maxLabel: "Rất hài lòng",
					ratingMin: 1,
					ratingMax: 5,
				},
				{
					id: "q-single",
					position: 1,
					type: "single_choice",
					label: "Tốc độ giảng bài?",
					description: "",
					required: true,
					options: [
						{ id: "opt-1", label: "Vừa phải" },
						{ id: "opt-2", label: "Hơi nhanh" },
					],
				},
				{
					id: "q-multi",
					position: 2,
					type: "multiple_choice",
					label: "Điểm thích nhất?",
					description: "",
					required: false,
					options: [
						{ id: "m-1", label: "Chữa bài kỹ" },
						{ id: "m-2", label: "Tài liệu hay" },
					],
				},
				{
					id: "q-text",
					position: 3,
					type: "textarea",
					label: "Góp ý thêm",
					description: "",
					required: true,
					placeholder: "Nhập góp ý…",
					maxLength: 500,
				},
			],
		},
		...rest,
	};
}

function jsonResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body),
	} as Response;
}

describe("StudentFeedbackPopupHost & StudentFeedbackModal", () => {
	beforeEach(() => {
		mockPathname.current = "/";
		window.sessionStorage.clear();
		window.localStorage.clear();
		resetFeedbackModalGateForTests();
		setFeedbackPlacementBlocking(false);
		resetStudentSessionUserForTests();
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	function renderHost() {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		return render(
			<QueryClientProvider client={qc}>
				<StudentFeedbackPopupHost userId="user-1" />
			</QueryClientProvider>,
		);
	}

	function setupDefaultFetch(
		pendingHandler: () => StudentFeedbackPendingResponse | Promise<Response>,
		extra?: {
			submit?: (body: unknown) => Response | Promise<Response>;
			dismiss?: (body: unknown) => Response | Promise<Response>;
		},
	) {
		return vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url, init) => {
				const u = String(url);
				if (u.endsWith("/api/student/me")) {
					return jsonResponse(200, {
						user: { id: "user-1", email: "sv@example.com", name: "Minh Anh" },
						student: {
							id: "stu-1",
							orgId: "org-1",
							name: "Minh Anh",
							email: "sv@example.com",
							onboardingCompletedAt: "2026-12-01T00:00:00.000Z",
						},
					});
				}
				if (u.endsWith("/api/student/orgs")) {
					return jsonResponse(200, [
						{ id: "org-1", name: "Cô Mỹ IELTS", isCurrent: true },
					]);
				}
				if (u.endsWith("/api/student/feedback/pending")) {
					const out = await pendingHandler();
					return out instanceof Response ? out : jsonResponse(200, out);
				}
				if (u.includes("/submit") && init?.method === "POST") {
					if (extra?.submit) {
						return extra.submit(JSON.parse(String(init.body)));
					}
					return jsonResponse(201, {
						submitted: true,
						dispatchId: "disp-1",
						responseId: "resp-1",
						submittedAt: "2026-12-18T02:00:00.000Z",
					});
				}
				if (u.includes("/dismiss") && init?.method === "POST") {
					if (extra?.dismiss) {
						return extra.dismiss(JSON.parse(String(init.body)));
					}
					const body = JSON.parse(String(init.body)) as {
						scope: "session" | "permanent";
					};
					return jsonResponse(200, {
						ok: true,
						dispatchId: "disp-1",
						scope: body.scope,
						status: body.scope === "session" ? "pending" : "dismissed",
					});
				}
				return jsonResponse(200, {});
			});
	}

	it("chặn popup ở các route cấm và cho phép ở các route học tập an toàn", () => {
		expect(isFeedbackSuppressedPath("/onboarding")).toBe(true);
		expect(isFeedbackSuppressedPath("/student/onboarding")).toBe(true);
		expect(isFeedbackSuppressedPath("/placement-test")).toBe(true);
		expect(isFeedbackSuppressedPath("/learn/quizzes/asg-1")).toBe(true);
		expect(
			isFeedbackSuppressedPath("/practice/vocabulary/deck-1/session"),
		).toBe(true);
		expect(
			isFeedbackSuppressedPath("/student/practice/vocabulary/deck-1/session"),
		).toBe(true);

		expect(isFeedbackSuppressedPath("/")).toBe(false);
		expect(isFeedbackSuppressedPath("/classes/cls-1")).toBe(false);
		expect(isFeedbackSuppressedPath("/schedule")).toBe(false);
		expect(isFeedbackSuppressedPath("/practice/vocabulary")).toBe(false);
	});

	it("AC-23: không fetch và không mở popup khi PlacementPromptModal đang chặn, mở ngay sau khi gate hạ", async () => {
		setFeedbackPlacementBlocking(true);
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [makeItem()],
		}));

		renderHost();
		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(([u]) =>
					String(u).endsWith("/api/student/me"),
				),
			).toBe(true);
		});

		expect(
			fetchSpy.mock.calls.some(([u]) =>
				String(u).endsWith("/api/student/feedback/pending"),
			),
		).toBe(false);
		expect(screen.queryByTestId("student-feedback-modal")).toBeNull();

		setFeedbackPlacementBlocking(false);
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});
		expect(
			screen.getByTestId("student-feedback-context").textContent,
		).toContain("Sau buổi học thứ 3");
	});

	it("allowSkip=false ẩn nút Bỏ qua nhưng Để sau / ✕ / Escape vẫn hoạt động, snooze cả hàng đợi vào sessionStorage", async () => {
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({ dispatchId: "disp-1", allowSkip: false }),
				makeItem({ dispatchId: "disp-2", allowSkip: true }),
			],
		}));

		renderHost();

		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});
		expect(screen.getByTestId("student-feedback-queue-badge").textContent).toBe(
			"Khảo sát 1/2",
		);
		expect(screen.queryByTestId("student-feedback-skip-btn")).toBeNull();

		fireEvent.click(screen.getByTestId("student-feedback-defer-btn"));

		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});

		const dismissCall = fetchSpy.mock.calls.find(([u]) =>
			String(u).includes("/dismiss"),
		);
		expect(JSON.parse(String(dismissCall?.[1]?.body))).toEqual({
			scope: "session",
		});
		expect(getSnoozedFeedbackDispatchIds("user-1", "org-1", "sess-1")).toEqual([
			"disp-1",
			"disp-2",
		]);

		// Đăng xuất / đổi tài khoản xóa sạch sessionStorage snooze
		syncStudentSessionUser(null);
		expect(
			window.sessionStorage.getItem(
				buildFeedbackSnoozeKey("user-1", "org-1", "sess-1"),
			),
		).toBeNull();
	});

	it("validate inline tiếng Việt, điều hướng bàn phím 1-5 sao, gửi thành công -> cảm ơn -> khảo sát tiếp theo", async () => {
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({ dispatchId: "disp-1" }),
				makeItem({
					dispatchId: "disp-2",
					form: {
						...makeItem().form,
						id: "form-2",
						title: "Khảo sát số 2",
					},
				}),
			],
		}));

		renderHost();

		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});

		// Bấm Gửi khi thiếu câu bắt buộc -> báo lỗi inline tiếng Việt
		expect(
			screen.getByText("Câu trả lời được gửi kèm tên của bạn."),
		).toBeTruthy();
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		expect(
			screen.getByTestId("student-feedback-validation-summary").textContent,
		).toContain("3 câu hỏi bắt buộc");
		expect(
			screen.getByTestId("student-feedback-question-error-q-rate").textContent,
		).toContain("1 đến 5 sao");

		// Bàn phím rating: bấm 1 sao -> ArrowRight -> End -> key '4'
		const star1 = screen.getByTestId("student-feedback-rating-q-rate-1");
		fireEvent.click(star1);
		fireEvent.keyDown(star1, { key: "ArrowRight" });
		fireEvent.keyDown(star1, { key: "4" });
		expect(
			screen
				.getByTestId("student-feedback-rating-q-rate-4")
				.getAttribute("aria-checked"),
		).toBe("true");
		// Lỗi rating biến mất ngay
		expect(
			screen.queryByTestId("student-feedback-question-error-q-rate"),
		).toBeNull();

		// Chọn single_choice & nhập textarea
		fireEvent.click(screen.getByTestId("student-feedback-option-q-single-0"));
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Rất hài lòng" },
		});

		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-thank-you")).toBeTruthy();
		});
		expect(
			screen.getByTestId("student-feedback-modal").getAttribute("data-state"),
		).toBe("thank_you");
		expect(
			fetchSpy.mock.calls.some(([u]) => String(u).includes("/submit")),
		).toBe(true);

		fireEvent.click(screen.getByTestId("student-feedback-next-btn"));
		await waitFor(() => {
			expect(screen.getByText("Khảo sát số 2")).toBeTruthy();
		});
	});

	it("allowSkip=true xác nhận Bỏ qua khi đã nhập dở, và giữ nguyên dữ liệu khi 409 FORM_VERSION_CHANGED / lỗi mạng", async () => {
		let pendingVersion = 1;
		let submitAttempt = 0;

		setupDefaultFetch(
			() => ({
				orgId: "org-1",
				orgName: "Cô Mỹ IELTS",
				sessionKey: "sess-1",
				items: [
					makeItem({
						dispatchId: "disp-1",
						allowSkip: true,
						formVersion: pendingVersion,
					}),
					makeItem({
						dispatchId: "disp-2",
						allowSkip: true,
						form: {
							...makeItem().form,
							id: "form-2",
							title: "Form kế tiếp sau bỏ qua",
						},
					}),
				],
			}),
			{
				submit: () => {
					submitAttempt += 1;
					if (submitAttempt === 1) {
						return jsonResponse(500, { error: "Network failed" });
					}
					pendingVersion = 2;
					return jsonResponse(409, {
						error: "Form changed",
						code: FEEDBACK_ERROR_CODES.FORM_VERSION_CHANGED,
					});
				},
			},
		);

		renderHost();
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("student-feedback-rating-q-rate-5"));
		fireEvent.click(screen.getByTestId("student-feedback-option-q-single-0"));
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Giữ nguyên câu trả lời" },
		});

		// Lần 1: lỗi 500 -> hiện banner lỗi và giữ nguyên giá trị textarea
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-submit-error")).toBeTruthy();
		});
		expect(
			(
				screen.getByTestId(
					"student-feedback-textarea-q-text",
				) as HTMLTextAreaElement
			).value,
		).toBe("Giữ nguyên câu trả lời");

		// Lần 2: 409 FORM_VERSION_CHANGED -> refetch v2 và giữ nguyên câu trả lời trùng questionId
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await waitFor(() => {
			expect(
				screen.getByText(/Biểu mẫu vừa được cập nhật nội dung mới/i),
			).toBeTruthy();
		});
		expect(
			(
				screen.getByTestId(
					"student-feedback-textarea-q-text",
				) as HTMLTextAreaElement
			).value,
		).toBe("Giữ nguyên câu trả lời");

		// Bấm Bỏ qua khi đang có dữ liệu -> hiện xác nhận inline -> xác nhận -> chuyển form kế tiếp
		fireEvent.click(screen.getByTestId("student-feedback-skip-btn"));
		expect(screen.getByTestId("student-feedback-skip-confirm")).toBeTruthy();

		const confirmSkipBtn = screen
			.getByTestId("student-feedback-skip-confirm")
			.querySelectorAll("button")[1];
		fireEvent.click(confirmSkipBtn as HTMLButtonElement);

		await waitFor(() => {
			expect(screen.getByText("Form kế tiếp sau bỏ qua")).toBeTruthy();
		});
	});

	it("xử lý êm 409 FEEDBACK_DISPATCH_ALREADY_RESOLVED khi nộp và bỏ qua, refetch hàng đợi", async () => {
		let pendingCalls = 0;
		let disp1Resolved = false;
		let disp2Resolved = false;

		setupDefaultFetch(
			() => {
				pendingCalls += 1;
				const items: StudentFeedbackPendingItem[] = [];
				if (!disp1Resolved) {
					items.push(
						makeItem({
							dispatchId: "disp-1",
							allowSkip: true,
							form: {
								...makeItem().form,
								title: "Khảo sát đã bị thu hồi",
							},
						}),
					);
				}
				if (!disp2Resolved) {
					items.push(
						makeItem({
							dispatchId: "disp-2",
							allowSkip: true,
							form: {
								...makeItem().form,
								id: "form-2",
								title: "Khảo sát kế tiếp hợp lệ",
							},
						}),
					);
				}
				return {
					orgId: "org-1",
					orgName: "Cô Mỹ IELTS",
					sessionKey: "sess-1",
					items,
				};
			},
			{
				submit: () => {
					disp1Resolved = true;
					return jsonResponse(409, {
						error: "Already resolved",
						code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
					});
				},
				dismiss: () => {
					disp2Resolved = true;
					return jsonResponse(409, {
						error: "Already resolved",
						code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
					});
				},
			},
		);

		renderHost();
		await waitFor(() => {
			expect(screen.getByText("Khảo sát đã bị thu hồi")).toBeTruthy();
		});
		const initialPendingCalls = pendingCalls;

		// Điền đủ câu bắt buộc của disp-1 và gửi -> 409 DISPATCH_ALREADY_RESOLVED -> thông báo êm, refetch và sang disp-2
		fireEvent.click(screen.getByTestId("student-feedback-rating-q-rate-5"));
		fireEvent.click(screen.getByTestId("student-feedback-option-q-single-0"));
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Góp ý thử 409" },
		});
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));

		await waitFor(() => {
			expect(toast.info).toHaveBeenCalledWith(
				"Khảo sát này đã được xử lý hoặc đóng trước đó.",
			);
			expect(screen.getByText("Khảo sát kế tiếp hợp lệ")).toBeTruthy();
			expect(pendingCalls).toBeGreaterThan(initialPendingCalls);
		});

		const callsBeforeSkip = pendingCalls;
		// Bấm Bỏ qua (chưa nhập gì nên gọi dismiss ngay) -> 409 DISPATCH_ALREADY_RESOLVED -> refetch và đóng popup êm
		fireEvent.click(screen.getByTestId("student-feedback-skip-btn"));
		await waitFor(() => {
			expect(pendingCalls).toBeGreaterThan(callsBeforeSkip);
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});
	});

	it("FE P1-1: bấm Để sau trên màn thank_you chỉ snooze và dismiss dispatch pending còn lại, không dismiss dispatch đã nộp", async () => {
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({ dispatchId: "disp-1" }),
				makeItem({
					dispatchId: "disp-2",
					form: {
						...makeItem().form,
						id: "form-2",
						title: "Khảo sát số 2",
					},
				}),
			],
		}));

		renderHost();
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("student-feedback-rating-q-rate-5"));
		fireEvent.click(screen.getByTestId("student-feedback-option-q-single-0"));
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Phản hồi hoàn tất disp-1" },
		});
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-thank-you")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("student-feedback-defer-btn"));

		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});

		const dismissCalls = fetchSpy.mock.calls.filter(([u]) =>
			String(u).includes("/dismiss"),
		);
		expect(dismissCalls).toHaveLength(1);
		expect(String(dismissCalls[0]?.[0])).toContain("/disp-2/dismiss");
		expect(String(dismissCalls[0]?.[0])).not.toContain("/disp-1/dismiss");
		expect(JSON.parse(String(dismissCalls[0]?.[1]?.body))).toEqual({
			scope: "session",
		});
		expect(getSnoozedFeedbackDispatchIds("user-1", "org-1", "sess-1")).toEqual([
			"disp-2",
		]);
	});

	it("FE P1-2: gate ở trạng thái unknown tự chặn an toàn trên '/' cho tới khi StudentOverviewPage xác nhận clear, nhưng không chặn ở route khác", async () => {
		resetFeedbackModalGateForTests();
		mockPathname.current = "/";
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [makeItem()],
		}));

		renderHost();
		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(([u]) =>
					String(u).endsWith("/api/student/me"),
				),
			).toBe(true);
		});

		expect(
			fetchSpy.mock.calls.some(([u]) =>
				String(u).endsWith("/api/student/feedback/pending"),
			),
		).toBe(false);
		expect(screen.queryByTestId("student-feedback-modal")).toBeNull();

		setFeedbackPlacementBlocking(false);
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});

		cleanup();
		resetFeedbackModalGateForTests();
		mockPathname.current = "/classes/cls-1";

		renderHost();
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});
	});

	it("FE P1-6: giữ focus trap khi bấm Shift+Tab ngay lúc mở modal và có focus-ring trên radio/checkbox sr-only", async () => {
		setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [makeItem({ allowSkip: true })],
		}));

		renderHost();
		const modal = await waitFor(() =>
			screen.getByTestId("student-feedback-modal"),
		);

		expect(document.activeElement).toBe(modal);

		const singleOptLabel = screen.getByTestId(
			"student-feedback-option-q-single-0",
		);
		const multiOptLabel = screen.getByTestId(
			"student-feedback-option-q-multi-0",
		);
		expect(singleOptLabel.className).toContain(
			"has-[:focus-visible]:shadow-[var(--focus-ring)]",
		);
		expect(multiOptLabel.className).toContain(
			"has-[:focus-visible]:shadow-[var(--focus-ring)]",
		);

		const skipBtn = screen.getByTestId("student-feedback-skip-btn");
		const closeBtn = screen.getByTestId("student-feedback-close-btn");

		fireEvent.keyDown(modal, { key: "Tab", shiftKey: true });
		expect(document.activeElement).toBe(skipBtn);

		fireEvent.keyDown(skipBtn, { key: "Tab", shiftKey: false });
		expect(document.activeElement).toBe(closeBtn);
	});
});
