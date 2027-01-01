// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	FEEDBACK_ERROR_CODES,
	type StudentFeedbackPendingItem,
	type StudentFeedbackPendingResponse,
} from "@teacher-os/api/feedback-contracts";
import {
	act,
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

import { PendingFeedbackCard } from "@/components/overview/pending-feedback-card";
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

const REOPEN_BUTTON = "pending-feedback-open-btn";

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

	/** Trang tổng quan thật: thẻ nhắc nằm cạnh popup host và dùng chung cache. */
	function renderOverview() {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const tree = (orgAligned: boolean) => (
			<QueryClientProvider client={qc}>
				<h1>Chào Minh Anh</h1>
				<PendingFeedbackCard orgId="org-1" isOrgAligned={orgAligned} />
				<StudentFeedbackPopupHost userId="user-1" />
			</QueryClientProvider>
		);
		const view = render(tree(true));
		return {
			...view,
			update: (orgAligned = true) => view.rerender(tree(orgAligned)),
		};
	}

	function answerRequiredQuestions(text = "Rất ổn") {
		fireEvent.click(screen.getByTestId("student-feedback-rating-q-rate-5"));
		fireEvent.click(screen.getByTestId("student-feedback-option-q-single-0"));
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: text },
		});
	}

	/** Server giả giữ trạng thái hoãn/đã nộp như API thật. */
	function setupStatefulFetch(
		ids: string[],
		extra?: Parameters<typeof setupDefaultFetch>[1],
	) {
		const state = { deferred: false, resolved: new Set<string>() };
		const spy = setupDefaultFetch(
			() => {
				const open = ids
					.filter((id) => !state.resolved.has(id))
					.map((id) =>
						makeItem({
							dispatchId: id,
							form: { ...makeItem().form, title: `Khảo sát ${id}` },
						}),
					);
				return {
					orgId: "org-1",
					orgName: "Cô Mỹ IELTS",
					sessionKey: "sess-1",
					items: state.deferred ? [] : open,
					deferredItems: state.deferred ? open : [],
				};
			},
			{
				dismiss: () => {
					state.deferred = true;
					return jsonResponse(200, {
						ok: true,
						dispatchId: ids[0],
						scope: "session",
						status: "pending",
					});
				},
				...extra,
			},
		);
		return { spy, state };
	}

	async function closePopup() {
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});
		fireEvent.click(screen.getByTestId("student-feedback-defer-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});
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

	it("không có nút Bỏ qua dù form cũ cho phép, Để sau vẫn hoạt động và snooze cả hàng đợi vào sessionStorage", async () => {
		const fetchSpy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({ dispatchId: "disp-1", allowSkip: true }),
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
		expect(screen.queryByText("Bỏ qua")).toBeNull();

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

	it("mô tả mở đầu cuộn cùng câu hỏi, tiêu đề và nút gửi luôn cố định", async () => {
		const longIntro = "Lời nhắn dài của trung tâm. ".repeat(70).trim();
		setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({ form: { ...makeItem().form, description: longIntro } }),
			],
		}));

		renderHost();
		const modal = await screen.findByTestId("student-feedback-modal");
		const scrollArea = screen.getByTestId("student-feedback-scroll-area");
		const intro = screen.getByText(longIntro);

		expect(scrollArea.contains(intro)).toBe(true);
		expect(scrollArea.tabIndex).toBe(0);
		expect(modal.getAttribute("aria-describedby")).toBe(intro.id);
		expect(scrollArea.contains(screen.getByText("Khảo sát sau buổi 3"))).toBe(
			false,
		);
		expect(
			scrollArea.contains(screen.getByTestId("student-feedback-submit-btn")),
		).toBe(false);
	});

	it("giữ nguyên dữ liệu khi 409 FORM_VERSION_CHANGED / lỗi mạng", async () => {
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
						form: {
							...makeItem().form,
							version: pendingVersion,
							title: `Khảo sát bản ${pendingVersion}`,
						},
					}),
					makeItem({
						dispatchId: "disp-2",
						allowSkip: true,
						form: {
							...makeItem().form,
							id: "form-2",
							title: "Form kế tiếp",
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
			expect(screen.getByText("Khảo sát bản 2")).toBeTruthy();
		});
		expect(
			(
				screen.getByTestId(
					"student-feedback-textarea-q-text",
				) as HTMLTextAreaElement
			).value,
		).toBe("Giữ nguyên câu trả lời");
	});

	it("xử lý êm 409 FEEDBACK_DISPATCH_ALREADY_RESOLVED khi nộp, refetch hàng đợi", async () => {
		let pendingCalls = 0;
		let disp1Resolved = false;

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
				items.push(
					makeItem({
						dispatchId: "disp-2",
						form: {
							...makeItem().form,
							id: "form-2",
							title: "Khảo sát kế tiếp hợp lệ",
						},
					}),
				);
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

		const deferBtn = screen.getByTestId("student-feedback-defer-btn");
		const closeBtn = screen.getByTestId("student-feedback-close-btn");

		fireEvent.keyDown(modal, { key: "Tab", shiftKey: true });
		expect(document.activeElement).toBe(deferBtn);

		fireEvent.keyDown(deferBtn, { key: "Tab", shiftKey: false });
		expect(document.activeElement).toBe(closeBtn);
	});

	it("thẻ nhắc còn nguyên sau khi đóng popup, mở lại được nhiều lần và giữ câu trả lời nhập dở", async () => {
		setupStatefulFetch(["disp-1"]);
		renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
		});
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Đang gõ dở" },
		});

		for (let round = 0; round < 2; round += 1) {
			await closePopup();
			const card = screen.getByTestId("pending-feedback-card");
			expect(card.textContent).toContain("1 khảo sát chưa hoàn thành");
			expect(card.textContent).toContain("Khảo sát disp-1");

			fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
			await waitFor(() => {
				expect(screen.getByTestId("student-feedback-modal")).toBeTruthy();
			});
			expect(
				(
					screen.getByTestId(
						"student-feedback-textarea-q-text",
					) as HTMLTextAreaElement
				).value,
			).toBe("Đang gõ dở");
		}
	});

	it("tải lại trang sau khi đã đóng: popup không tự bật, thẻ vẫn hiện và chỉ gọi API một lần", async () => {
		const { spy, state } = setupStatefulFetch(["disp-1", "disp-2"]);
		state.deferred = true;
		renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("pending-feedback-card").textContent).toContain(
				"2 khảo sát chưa hoàn thành",
			);
		});
		expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		expect(
			spy.mock.calls.filter(([u]) =>
				String(u).endsWith("/api/student/feedback/pending"),
			),
		).toHaveLength(1);

		fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
		await waitFor(() => {
			expect(
				screen.getByTestId("student-feedback-queue-badge").textContent,
			).toBe("Khảo sát 1/2");
		});
	});

	it("nộp lần lượt từ popup mở lại: số trên thẻ giảm dần, xong hết thì thẻ biến mất và focus về tiêu đề trang", async () => {
		const { state } = setupStatefulFetch(["disp-1", "disp-2"], {
			submit: () => {
				const next = state.resolved.has("disp-1") ? "disp-2" : "disp-1";
				state.resolved.add(next);
				return jsonResponse(201, {
					submitted: true,
					dispatchId: next,
					responseId: `resp-${next}`,
					submittedAt: "2026-12-18T02:00:00.000Z",
				});
			},
		});
		renderOverview();
		await closePopup();

		screen.getByTestId(REOPEN_BUTTON).focus();
		fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
		await waitFor(() => {
			expect(
				screen.getByText("Khảo sát disp-1", { selector: "h2" }),
			).toBeTruthy();
		});
		answerRequiredQuestions();
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-next-btn")).toBeTruthy();
			expect(screen.getByTestId("pending-feedback-card").textContent).toContain(
				"1 khảo sát chưa hoàn thành",
			);
		});

		fireEvent.click(screen.getByTestId("student-feedback-next-btn"));
		await waitFor(() => {
			expect(
				screen.getByText("Khảo sát disp-2", { selector: "h2" }),
			).toBeTruthy();
		});
		answerRequiredQuestions();
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("student-feedback-done-btn")).toBeTruthy();
			expect(screen.queryByTestId("pending-feedback-card")).toBeNull();
		});
		fireEvent.click(screen.getByTestId("student-feedback-done-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});
		expect(document.activeElement?.tagName).toBe("H1");
	});

	it("mở lại khi lệnh hoãn chưa xong vẫn đóng được", async () => {
		setupStatefulFetch(["disp-1"], {
			dismiss: () => new Promise<Response>(() => {}),
		});
		renderOverview();
		await closePopup();

		fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
		const closeBtn = (await waitFor(() =>
			screen.getByTestId("student-feedback-close-btn"),
		)) as HTMLButtonElement;
		expect(closeBtn.disabled).toBe(false);
		fireEvent.click(closeBtn);
		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});
		expect(screen.getByTestId("pending-feedback-card")).toBeTruthy();
	});

	it("lệnh hoãn lỗi máy chủ không làm mất thẻ; khảo sát đã bị xóa (404) thì thẻ tự gỡ", async () => {
		let status = 500;
		const { state } = setupStatefulFetch(["disp-1"], {
			dismiss: () => {
				if (status === 404) state.resolved.add("disp-1");
				return jsonResponse(status, { error: "x" });
			},
		});
		renderOverview();
		await closePopup();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(screen.getByTestId("pending-feedback-card")).toBeTruthy();

		status = 404;
		fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
		await closePopup();
		await waitFor(() => {
			expect(screen.queryByTestId("pending-feedback-card")).toBeNull();
		});
	});

	it("hàng đợi đổi thứ tự khi đang điền thì form đang mở không bị thay", async () => {
		const older = makeItem({
			dispatchId: "disp-old",
			form: { ...makeItem().form, title: "Khảo sát cũ" },
		});
		const newer = makeItem({
			dispatchId: "disp-new",
			form: { ...makeItem().form, title: "Khảo sát mới" },
		});
		let deferred = false;
		let finishDismiss: () => void = () => {};
		setupDefaultFetch(
			() => ({
				orgId: "org-1",
				orgName: "Cô Mỹ IELTS",
				sessionKey: "sess-1",
				items: deferred ? [] : [newer],
				deferredItems: deferred ? [older, newer] : [older],
			}),
			{
				dismiss: () =>
					new Promise<Response>((resolve) => {
						finishDismiss = () => {
							deferred = true;
							resolve(jsonResponse(200, { ok: true }));
						};
					}),
			},
		);
		renderOverview();
		await closePopup();
		fireEvent.click(screen.getByTestId(REOPEN_BUTTON));
		await screen.findByText("Khảo sát mới", { selector: "h2" });
		fireEvent.change(screen.getByTestId("student-feedback-textarea-q-text"), {
			target: { value: "Đang điền" },
		});

		finishDismiss();
		// Thẻ đổi sang khảo sát cũ nghĩa là hàng đợi mới đã về.
		await waitFor(() => {
			expect(screen.getByTestId("pending-feedback-card").textContent).toContain(
				"Khảo sát cũ",
			);
		});
		expect(screen.getByText("Khảo sát mới", { selector: "h2" })).toBeTruthy();
		expect(
			(
				screen.getByTestId(
					"student-feedback-textarea-q-text",
				) as HTMLTextAreaElement
			).value,
		).toBe("Đang điền");
	});

	it("chạm trần 10 khảo sát thì thẻ hiện 10+ thay vì số sai", async () => {
		const { state } = setupStatefulFetch(
			Array.from({ length: 10 }, (_, i) => `disp-${i}`),
		);
		state.deferred = true;
		renderOverview();
		expect(
			(await screen.findByTestId("pending-feedback-card")).textContent,
		).toContain("10+ khảo sát");
	});

	it("rời sang trang bị chặn khi popup đang mở lại thì popup không tự bật ở trang sau", async () => {
		const { state } = setupStatefulFetch(["disp-1"]);
		state.deferred = true;
		const view = renderOverview();
		fireEvent.click(await screen.findByTestId(REOPEN_BUTTON));
		await screen.findByTestId("student-feedback-modal");

		mockPathname.current = "/learn/quizzes/asg-1";
		view.update();
		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
		});
		mockPathname.current = "/schedule";
		view.update();
		await waitFor(() => {
			expect(screen.getByTestId("pending-feedback-card")).toBeTruthy();
		});
		expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
	});

	it("bỏ qua yêu cầu mở lại khi cổng kiểm tra đầu vào đang chặn, không để dành cho lúc khác", async () => {
		const { state } = setupStatefulFetch(["disp-1"]);
		state.deferred = true;
		renderOverview();
		const openBtn = await screen.findByTestId(REOPEN_BUTTON);

		act(() => setFeedbackPlacementBlocking(true));
		fireEvent.click(openBtn);
		act(() => setFeedbackPlacementBlocking(false));
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(screen.queryByTestId("student-feedback-modal")).toBeNull();

		fireEvent.click(openBtn);
		await screen.findByTestId("student-feedback-modal");
	});

	it("khảo sát đã bị xóa (404): báo êm và gỡ thẻ thay vì cảnh báo mãi", async () => {
		const { state } = setupStatefulFetch(["disp-1"], {
			submit: () => {
				state.resolved.add("disp-1");
				return jsonResponse(404, {
					error: "Không tìm thấy khảo sát.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_NOT_FOUND,
				});
			},
		});
		renderOverview();
		await screen.findByTestId("student-feedback-modal");
		answerRequiredQuestions();
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("student-feedback-modal")).toBeNull();
			expect(screen.queryByTestId("pending-feedback-card")).toBeNull();
		});
	});

	it("chặn gửi khi chưa trả lời câu nào dù mọi câu đều tuỳ chọn", async () => {
		const base = makeItem();
		const spy = setupDefaultFetch(() => ({
			orgId: "org-1",
			orgName: "Cô Mỹ IELTS",
			sessionKey: "sess-1",
			items: [
				makeItem({
					form: {
						...base.form,
						questions: base.form.questions.map((q) => ({
							...q,
							required: false,
						})),
					},
				}),
			],
		}));
		// Worker cũ không trả deferredItems: thẻ và popup vẫn chạy.
		renderOverview();
		await screen.findByTestId("student-feedback-modal");
		expect(screen.getByTestId("pending-feedback-card")).toBeTruthy();

		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		expect(
			screen.getByTestId("student-feedback-validation-summary").textContent,
		).toContain("ít nhất một câu");
		// Mô tả dài đẩy đầu vùng cuộn khỏi tầm nhìn, nên lý do phải nằm ở phần cố định.
		expect(
			screen
				.getByTestId("student-feedback-scroll-area")
				.contains(screen.getByTestId("student-feedback-validation-summary")),
		).toBe(false);
		expect(spy.mock.calls.some(([u]) => String(u).includes("/submit"))).toBe(
			false,
		);

		fireEvent.click(screen.getByTestId("student-feedback-rating-q-rate-5"));
		expect(
			screen.queryByTestId("student-feedback-validation-summary"),
		).toBeNull();
		fireEvent.click(screen.getByTestId("student-feedback-submit-btn"));
		await screen.findByTestId("student-feedback-thank-you");
	});

	it("ẩn thẻ khi đang chuyển sang trung tâm khác", async () => {
		const { state } = setupStatefulFetch(["disp-1"]);
		state.deferred = true;
		const view = renderOverview();
		await screen.findByTestId("pending-feedback-card");
		view.update(false);
		expect(screen.queryByTestId("pending-feedback-card")).toBeNull();
	});
});
