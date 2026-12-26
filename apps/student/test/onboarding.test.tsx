// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	STUDENT_ERROR_CODES,
	type StudentOnboardingPayload,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: vi.fn(),
	},
}));

import {
	CurrentLevelStep,
	EXAM_SCALE_LABELS,
	ExamInterestStep,
	getCurrentLevelLabel,
	LearningGoalsStep,
	OnboardingSummary,
	StudyHoursStep,
	TargetScoreStep,
} from "@/components/onboarding/onboarding-steps";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { HttpError } from "@/lib/query-client";
import { resolveOnboardingErrorMessage } from "@/lib/repos/student";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});
describe("OnboardingStep Components", () => {
	it("ExamInterestStep: renders questions and choices without skip button", () => {
		const html = renderToStaticMarkup(
			<ExamInterestStep value={null} onSelect={vi.fn()} />,
		);
		expect(html).toContain("Bạn muốn học tiếng Anh theo hướng nào?");
		expect(html).toContain("IELTS");
		expect(html).toContain("Giao Tiếp");
		expect(html).not.toContain("TOEIC");
		expect(html).not.toContain("Bỏ qua");
	});
	it("CurrentLevelStep: renders IELTS or CEFR communication level options appropriately", () => {
		const ieltsHtml = renderToStaticMarkup(
			<CurrentLevelStep
				examInterest="ielts"
				value="intermediate"
				onSelect={vi.fn()}
				entryScore="7.0 IELTS"
				onEntryScoreChange={vi.fn()}
			/>,
		);
		expect(ieltsHtml).toContain("Trình độ hiện tại của bạn?");
		expect(ieltsHtml).toContain("4.5 – 5.5");
		expect(ieltsHtml).toContain("Mới bắt đầu");
		expect(ieltsHtml).toContain("Điểm đầu vào (tùy chọn)");
		expect(ieltsHtml).toContain("7.0 IELTS");

		const communicationHtml = renderToStaticMarkup(
			<CurrentLevelStep
				examInterest="communication"
				value={null}
				onSelect={vi.fn()}
				entryScore=""
				onEntryScoreChange={vi.fn()}
			/>,
		);
		expect(communicationHtml).toContain("A1 – A2");
		expect(communicationHtml).toContain("C1 trở lên");
		expect(communicationHtml).not.toContain("4.5 – 5.5");
	});

	it("TargetScoreStep: renders IELTS bands or CEFR levels appropriately", () => {
		// Giao Tiếp (CEFR)
		const communicationHtml = renderToStaticMarkup(
			<TargetScoreStep
				examInterest="communication"
				value={null}
				onSelect={vi.fn()}
			/>,
		);
		for (const level of ["A2", "B1", "B2", "C1", "C2"]) {
			expect(communicationHtml).toContain(level);
		}
		expect(communicationHtml).not.toContain("8.0+");
		expect(communicationHtml).not.toContain("Band");

		// IELTS
		const ieltsHtml = renderToStaticMarkup(
			<TargetScoreStep examInterest="ielts" value="6.5" onSelect={vi.fn()} />,
		);
		expect(ieltsHtml).toContain("Band 6.5");
	});

	it("LearningGoalsStep: renders goals and textarea with maxLength 200", () => {
		const html = renderToStaticMarkup(
			<LearningGoalsStep
				value={["career"]}
				onToggle={vi.fn()}
				note=""
				onNoteChange={vi.fn()}
			/>,
		);
		expect(html).toContain("Thăng tiến công việc");
		expect(html).toContain('maxLength="200"');
	});

	it("StudyHoursStep: renders study duration options", () => {
		const html = renderToStaticMarkup(
			<StudyHoursStep value={null} onSelect={vi.fn()} />,
		);
		expect(html).toContain("Dưới 1 giờ");
		expect(html).toContain("Hơn 3 giờ");
	});

	it("legacy TOEIC answers keep their TOEIC labels on read", () => {
		expect(getCurrentLevelLabel("intermediate", "toeic")).toBe("350 – 550");
		expect(EXAM_SCALE_LABELS.toeic).toBe("Điểm TOEIC");
		expect(getCurrentLevelLabel("intermediate", "communication")).toBe("B1");
		expect(getCurrentLevelLabel("intermediate", null)).toBe("4.5 – 5.5");
	});

	it("OnboardingSummary: renders Giao Tiếp with CEFR labels", () => {
		const html = renderToStaticMarkup(
			<OnboardingSummary
				answers={{
					examInterest: "communication",
					currentLevel: "upper-intermediate",
					targetScore: "C1",
					learningGoals: ["communication"],
					dailyStudyHours: "1-2",
				}}
			/>,
		);
		expect(html).toContain("Giao Tiếp");
		expect(html).toContain("B2");
		expect(html).toContain("C1");
		expect(html).not.toContain("Band");
	});

	it("OnboardingSummary: renders complete selection summary", () => {
		const answers: StudentOnboardingPayload = {
			examInterest: "ielts",
			currentLevel: "intermediate",
			targetScore: "6.5",
			learningGoals: ["study-abroad", "communication"],
			learningGoalsNote: "Cần nộp trước tháng 12",
			dailyStudyHours: "1-2",
		};
		const html = renderToStaticMarkup(<OnboardingSummary answers={answers} />);
		expect(html).toContain("IELTS");
		expect(html).toContain("Band 6.5");
		expect(html).toContain("Trình độ hiện tại");
		expect(html).toContain("4.5 – 5.5");
		expect(html).toContain("Du học");
		expect(html).toContain("Giao tiếp tự tin");
		expect(html).toContain("Cần nộp trước tháng 12");
		expect(html).toContain("1–2 giờ");
	});

	it("OnboardingWizard: renders initial step 1/5 without Hoàn thành button", () => {
		const queryClient = new QueryClient();
		const html = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);
		expect(html).toContain("Bạn muốn học tiếng Anh theo hướng nào?");
		expect(html).toContain("Bước 1/5");
		expect(html).not.toContain("Hoàn thành");
	});

	it("OnboardingWizard: transitions Tiếp tục from disabled muted contrast to enabled primary-foreground contrast and renders readable Hoàn thành CTA", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);

		const assertDisabledContinue = (btn: HTMLButtonElement) => {
			expect(btn.disabled).toBe(true);
			expect(btn.classList.contains("bg-muted")).toBe(true);
			expect(btn.classList.contains("text-muted-foreground")).toBe(true);
			expect(btn.classList.contains("opacity-50")).toBe(false);
			expect(btn.classList.contains("text-bg")).toBe(false);
		};

		const assertEnabledPrimaryCta = (btn: HTMLButtonElement) => {
			expect(btn.disabled).toBe(false);
			expect(btn.classList.contains("bg-primary")).toBe(true);
			expect(btn.classList.contains("text-primary-foreground")).toBe(true);
			expect(btn.classList.contains("hover:bg-primary/90")).toBe(true);
			expect(btn.classList.contains("text-bg")).toBe(false);
			expect(btn.classList.contains("hover:bg-primary")).toBe(false);
		};

		// Step 1/5: disabled -> select IELTS -> enabled -> advance
		const continueStep1 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		assertDisabledContinue(continueStep1);
		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		assertEnabledPrimaryCta(continueStep1);
		fireEvent.click(continueStep1);

		// Step 2/5: disabled -> select 4.5 – 5.5 -> enabled -> advance
		const continueStep2 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		assertDisabledContinue(continueStep2);
		fireEvent.click(screen.getByRole("button", { name: /4.5 – 5.5/ }));
		assertEnabledPrimaryCta(continueStep2);
		fireEvent.click(continueStep2);

		// Step 3/5: disabled -> select Band 6.5 -> enabled -> advance
		const continueStep3 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		assertDisabledContinue(continueStep3);
		fireEvent.click(screen.getByRole("button", { name: "Band 6.5" }));
		assertEnabledPrimaryCta(continueStep3);
		fireEvent.click(continueStep3);

		// Step 4/5: disabled -> select Du học -> enabled -> advance
		const continueStep4 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		assertDisabledContinue(continueStep4);
		fireEvent.click(screen.getByRole("button", { name: "Du học" }));
		assertEnabledPrimaryCta(continueStep4);
		fireEvent.click(continueStep4);

		// Step 5/5: disabled -> select 1–2 giờ -> enabled -> advance
		const continueStep5 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		assertDisabledContinue(continueStep5);
		fireEvent.click(screen.getByRole("button", { name: "1–2 giờ" }));
		assertEnabledPrimaryCta(continueStep5);
		fireEvent.click(continueStep5);

		// Step 6 (confirmation): Hoàn thành button uses primary-foreground contrast
		const finishBtn = screen.getByRole<HTMLButtonElement>("button", {
			name: "Hoàn thành",
		});
		assertEnabledPrimaryCta(finishBtn);
	});
	it("OnboardingWizard: resets currentLevel and targetScore when examInterest changes", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);

		// Step 0: Select IELTS -> advance to Step 1
		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		// Step 1: Select 4.5 – 5.5 -> advance to Step 2
		fireEvent.click(screen.getByRole("button", { name: /4.5 – 5.5/ }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		// Step 2: Select Band 6.5
		fireEvent.click(screen.getByRole("button", { name: "Band 6.5" }));

		// Go back to Step 1, then Step 0
		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));

		// Change to Giao Tiếp
		fireEvent.click(screen.getByRole("button", { name: /Giao Tiếp/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		// On Step 1 (Giao Tiếp), currentLevel should be reset (no button selected, continue disabled)
		const continueBtn = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		expect(continueBtn.disabled).toBe(true);
	});

	it("Onboarding steps: selected cards and band chips expose aria-pressed and high-contrast selection classes without border-transparent", () => {
		const { unmount: unmountExam } = render(
			<ExamInterestStep value="ielts" onSelect={vi.fn()} />,
		);
		const ieltsBtn = screen.getByRole("button", { name: /IELTS/ });
		const communicationBtn = screen.getByRole("button", { name: /Giao Tiếp/ });
		expect(ieltsBtn.getAttribute("aria-pressed")).toBe("true");
		expect(ieltsBtn.classList.contains("border-primary")).toBe(true);
		expect(ieltsBtn.classList.contains("bg-muted")).toBe(true);
		expect(ieltsBtn.classList.contains("text-foreground")).toBe(true);
		expect(ieltsBtn.classList.contains("ring-1")).toBe(true);
		expect(ieltsBtn.classList.contains("ring-primary")).toBe(true);
		expect(ieltsBtn.classList.contains("focus-visible:ring-0")).toBe(true);
		expect(ieltsBtn.classList.contains("border-transparent")).toBe(false);
		expect(ieltsBtn.classList.contains("text-primary")).toBe(false);

		expect(communicationBtn.getAttribute("aria-pressed")).toBe("false");
		expect(communicationBtn.classList.contains("border-input")).toBe(true);
		expect(communicationBtn.classList.contains("bg-transparent")).toBe(true);
		expect(communicationBtn.classList.contains("hover:bg-accent")).toBe(true);
		const communicationBadge = communicationBtn.lastElementChild;
		expect(communicationBadge?.getAttribute("aria-hidden")).toBe("true");
		expect(communicationBadge?.classList.contains("border-input")).toBe(true);
		expect(communicationBadge?.classList.contains("border-border")).toBe(false);
		unmountExam();

		const { unmount: unmountBand } = render(
			<TargetScoreStep examInterest="ielts" value="6.5" onSelect={vi.fn()} />,
		);
		const band65 = screen.getByRole("button", { name: "Band 6.5" });
		const band60 = screen.getByRole("button", { name: "Band 6.0" });
		expect(band65.getAttribute("aria-pressed")).toBe("true");
		expect(band65.classList.contains("border-primary")).toBe(true);
		expect(band65.classList.contains("bg-primary")).toBe(true);
		expect(band65.classList.contains("text-primary-foreground")).toBe(true);
		expect(band65.classList.contains("border-transparent")).toBe(false);
		expect(band65.classList.contains("bg-muted")).toBe(false);

		expect(band60.getAttribute("aria-pressed")).toBe("false");
		expect(band60.classList.contains("border-input")).toBe(true);
		expect(band60.classList.contains("bg-transparent")).toBe(true);
		expect(band60.classList.contains("hover:bg-accent")).toBe(true);
		unmountBand();

		const { unmount: unmountGoals } = render(
			<LearningGoalsStep
				value={["study-abroad"]}
				onToggle={vi.fn()}
				note=""
				onNoteChange={vi.fn()}
			/>,
		);
		const studyAbroadBtn = screen.getByRole("button", { name: "Du học" });
		const careerBtn = screen.getByRole("button", {
			name: "Thăng tiến công việc",
		});
		expect(studyAbroadBtn.getAttribute("aria-pressed")).toBe("true");
		expect(studyAbroadBtn.classList.contains("border-primary")).toBe(true);
		expect(studyAbroadBtn.classList.contains("bg-muted")).toBe(true);
		expect(studyAbroadBtn.classList.contains("text-foreground")).toBe(true);
		expect(studyAbroadBtn.classList.contains("ring-1")).toBe(true);
		expect(studyAbroadBtn.classList.contains("ring-primary")).toBe(true);
		expect(studyAbroadBtn.classList.contains("focus-visible:ring-0")).toBe(
			true,
		);
		expect(studyAbroadBtn.classList.contains("border-transparent")).toBe(false);
		expect(studyAbroadBtn.classList.contains("text-primary")).toBe(false);

		expect(careerBtn.getAttribute("aria-pressed")).toBe("false");
		expect(careerBtn.classList.contains("border-input")).toBe(true);
		expect(careerBtn.classList.contains("bg-transparent")).toBe(true);
		expect(careerBtn.classList.contains("hover:bg-accent")).toBe(true);
		const careerBadge = careerBtn.lastElementChild;
		expect(careerBadge?.getAttribute("aria-hidden")).toBe("true");
		expect(careerBadge?.classList.contains("border-input")).toBe(true);
		expect(careerBadge?.classList.contains("border-border")).toBe(false);
		unmountGoals();

		const { unmount: unmountHours } = render(
			<StudyHoursStep value="1-2" onSelect={vi.fn()} />,
		);
		const hourSelected = screen.getByRole("button", { name: "1–2 giờ" });
		const hourUnselected = screen.getByRole("button", { name: "Dưới 1 giờ" });
		expect(hourSelected.getAttribute("aria-pressed")).toBe("true");
		expect(hourSelected.classList.contains("border-primary")).toBe(true);
		expect(hourSelected.classList.contains("bg-muted")).toBe(true);
		expect(hourSelected.classList.contains("ring-1")).toBe(true);
		expect(hourSelected.classList.contains("ring-primary")).toBe(true);
		expect(hourSelected.classList.contains("border-transparent")).toBe(false);
		expect(hourUnselected.getAttribute("aria-pressed")).toBe("false");
		expect(hourUnselected.classList.contains("border-input")).toBe(true);
		expect(hourUnselected.classList.contains("bg-transparent")).toBe(true);
		unmountHours();
	});

	it("OnboardingWizard (#898): blocks beginner + entryScore 7 at Step 1 and disables lower targets at Step 2 with AA classes", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);

		// Step 0: IELTS
		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		// Step 1: Mới bắt đầu + entryScore "7" -> blocked
		fireEvent.click(screen.getByRole("button", { name: /Mới bắt đầu/ }));
		const entryInput = screen.getByLabelText("Điểm đầu vào (tùy chọn)");
		fireEvent.change(entryInput, { target: { value: "7" } });

		const alert = screen.getByRole("alert");
		expect(alert.textContent).toContain("7.0");
		expect(alert.textContent).toContain("7.0 trở lên");
		expect(entryInput.getAttribute("aria-invalid")).toBe("true");
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Tiếp tục" })
				.disabled,
		).toBe(true);

		// Fix Step 1 by choosing "7.0 trở lên"
		fireEvent.click(screen.getByRole("button", { name: /7.0 trở lên/ }));
		expect(screen.queryByRole("alert")).toBeNull();
		const continueStep1 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Tiếp tục",
		});
		expect(continueStep1.disabled).toBe(false);
		fireEvent.click(continueStep1);

		// Step 2: Band 5.0..6.5 disabled without aria-pressed and without opacity-50
		expect(
			screen.getByText(
				"Với điểm đầu vào 7.0, mục tiêu cần từ Band 7.0 trở lên.",
			),
		).toBeTruthy();
		for (const label of ["Band 5.0", "Band 5.5", "Band 6.0", "Band 6.5"]) {
			const btn = screen.getByRole<HTMLButtonElement>("button", {
				name: label,
			});
			expect(btn.disabled).toBe(true);
			expect(btn.getAttribute("aria-pressed")).toBeNull();
			expect(btn.classList.contains("opacity-50")).toBe(false);
			expect(btn.classList.contains("bg-muted")).toBe(true);
			expect(btn.classList.contains("text-muted-foreground")).toBe(true);
		}
		const band70 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Band 7.0",
		});
		expect(band70.disabled).toBe(false);
		expect(band70.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(band70);
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Tiếp tục" })
				.disabled,
		).toBe(false);
	});

	it("OnboardingWizard: keeps stale target flagged with alert when user navigates back and raises level", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: /4.5 – 5.5/ }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: "Band 5.5" }));
		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));

		// Raise level to 7.0 trở lên + entryScore 7
		fireEvent.click(screen.getByRole("button", { name: /7.0 trở lên/ }));
		fireEvent.change(screen.getByLabelText("Điểm đầu vào (tùy chọn)"), {
			target: { value: "7" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		const staleBand55 = screen.getByRole<HTMLButtonElement>("button", {
			name: "Band 5.5",
		});
		expect(staleBand55.disabled).toBe(true);
		expect(staleBand55.classList.contains("border-destructive")).toBe(true);
		expect(staleBand55.classList.contains("bg-destructive-soft")).toBe(true);
		expect(screen.getByRole("alert").textContent).toContain("Band 5.5");
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Tiếp tục" })
				.disabled,
		).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "Band 7.0" }));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Tiếp tục" })
				.disabled,
		).toBe(false);
	});

	it("OnboardingWizard: sends explicit empty entryScore when student clears initialEntryScore", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					user: { name: "Học viên", email: "hv@test.local" },
					student: {
						id: "s-1",
						name: "Học viên",
						email: "hv@test.local",
						orgId: "org-1",
						examInterest: "ielts",
						currentLevel: "beginner",
						targetScore: "5.0",
						entryScore: null,
						learningGoals: ["study-abroad"],
						learningGoalsNote: null,
						dailyStudyHours: "1-2",
						onboardingCompletedAt: "2026-11-30T00:00:00.000Z",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		const onCompleted = vi.fn();
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard
					onCompleted={onCompleted}
					initialEntryScore="7.0"
					orgId="org-1"
				/>
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: /Mới bắt đầu/ }));
		fireEvent.change(screen.getByLabelText("Điểm đầu vào (tùy chọn)"), {
			target: { value: "" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: "Band 5.0" }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: "Du học" }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: "1–2 giờ" }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: "Hoàn thành" }));
		await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));

		const requestInit = fetchSpy.mock.calls[0]?.[1];
		const sentBody = JSON.parse(String(requestInit?.body ?? "{}")) as Record<
			string,
			unknown
		>;
		expect(sentBody.entryScore).toBe("");
	});

	it("OnboardingWizard: enforces Communication CEFR consistency and valid boundary cases", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { unmount } = render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);

		// Communication: Mới bắt đầu + B2 -> blocked; switch to B2 -> A2/B1 disabled
		fireEvent.click(screen.getByRole("button", { name: /Giao Tiếp/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: /Mới bắt đầu/ }));
		fireEvent.change(screen.getByLabelText("Điểm đầu vào (tùy chọn)"), {
			target: { value: "B2" },
		});
		expect(screen.getByRole("alert").textContent).toContain("B2");
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Tiếp tục" })
				.disabled,
		).toBe(true);

		fireEvent.click(
			screen.getByRole("button", { name: /Trò chuyện trôi chảy, tự nhiên/i }),
		);
		expect(screen.queryByRole("alert")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "A2" }).disabled,
		).toBe(true);
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "B1" }).disabled,
		).toBe(true);
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "B2" }).disabled,
		).toBe(false);
		unmount();

		// Boundary valid cases on IELTS: unsure + 7.0, 8.5 -> 8.0+, cross-scale B2
		render(
			<QueryClientProvider client={queryClient}>
				<OnboardingWizard onCompleted={vi.fn()} />
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: /IELTS/i }));
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));

		fireEvent.click(screen.getByRole("button", { name: /Chưa rõ/ }));
		fireEvent.change(screen.getByLabelText("Điểm đầu vào (tùy chọn)"), {
			target: { value: "8.5" },
		});
		expect(screen.queryByRole("alert")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Band 7.5" })
				.disabled,
		).toBe(true);
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Band 8.0+" })
				.disabled,
		).toBe(false);

		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
		fireEvent.click(screen.getByRole("button", { name: /4.5 – 5.5/ }));
		fireEvent.change(screen.getByLabelText("Điểm đầu vào (tùy chọn)"), {
			target: { value: "B2" },
		});
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("resolveOnboardingErrorMessage maps contradiction, org mismatch, and generic errors safely", () => {
		expect(
			resolveOnboardingErrorMessage(
				new HttpError(400, "Mâu thuẫn câu trả lời", {
					code: STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				}),
			),
		).toBe("Mâu thuẫn câu trả lời");
		expect(
			resolveOnboardingErrorMessage(
				new HttpError(400, "invalid body", { code: "invalid body" }),
			),
		).toBe("Không thể lưu thông tin. Vui lòng thử lại.");
		expect(
			resolveOnboardingErrorMessage(
				new HttpError(500, "Internal Server Error"),
			),
		).toBe("Không thể lưu thông tin. Vui lòng thử lại.");
		expect(
			resolveOnboardingErrorMessage(
				new HttpError(403, "Org mismatch", {
					code: STUDENT_ERROR_CODES.ORG_MISMATCH,
				}),
			),
		).toBe(
			"Tổ chức học tập vừa thay đổi, vui lòng kiểm tra lại trước khi lưu.",
		);
	});
});
