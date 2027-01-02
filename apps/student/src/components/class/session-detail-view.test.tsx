// @vitest-environment jsdom

import type { StudentSessionDetailResponse } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearActiveStudentOrgId,
	setActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { SessionDetailView, SessionNotFound } from "./session-detail-view";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
	}) => {
		const href = Object.entries(params ?? {}).reduce(
			(acc, [k, v]) => acc.replace(`$${k}`, v),
			to,
		);
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

vi.mock("@/components/class/student-material-preview", () => ({
	StudentInlineMaterialPreview: ({
		material,
	}: {
		material: { title: string };
	}) => (
		<div data-testid="student-inline-preview" data-title={material.title} />
	),
}));

afterEach(cleanup);

const TODAY = "2026-11-20";
const NOW = new Date("2026-11-20T05:00:00Z");

function makeSessionDetail(
	overrides: Partial<StudentSessionDetailResponse> = {},
): StudentSessionDetailResponse {
	return {
		class: {
			id: "cls-1",
			name: "IELTS Writing K12",
			type: "ielts",
			level: "IELTS 6.5",
			mode: "Online",
			status: "active",
			teacher: { name: "Cô Lan", email: "lan@test.local", image: null },
		},
		session: {
			id: "l-1",
			date: "2026-11-16",
			day: 1,
			time: "19:00",
			dur: 90,
			status: "completed",
			topic: "Mở bài Task 2",
			sessionNumber: 1,
			totalTeachingSessions: 6,
			hasZoom: false,
			recordingUrl: "https://zoom.us/rec/share/demo",
			recordingPassword: null,
			recordingStatus: "ready",
		},
		curriculum: {
			syllabusName: "IELTS Writing Intensive",
			moduleId: "mod-1",
			moduleTitle: "Module 1: Foundation",
			title: "Bài 1: Cấu trúc mở bài",
			objectives: "Viết câu luận điểm mạch lạc trong 5 phút.",
			kind: "lesson",
		},
		lectures: [
			{
				id: "mat-lec-1",
				title: "Bài giảng mở bài (tr. 1–12)",
				description: "Phần đọc bắt buộc",
				kind: "file",
				url: null,
				mimeType: "application/pdf",
				sizeBytes: 120_000,
				originalName: "buoi-1-tr-1-12.pdf",
				position: 0,
				category: "lecture",
				sourceTitle: "Cambridge Writing 18.pdf",
				sourcePageStart: 1,
				sourcePageEnd: 12,
			},
		],
		homeworkMaterials: [
			{
				id: "mat-hw-1",
				title: "Phiếu bài tập về nhà buổi 1",
				description: "Hoàn thành trước thứ 5",
				kind: "file",
				url: null,
				mimeType: "application/pdf",
				sizeBytes: 45_000,
				originalName: "hw-1.pdf",
				position: 1,
				category: "homework",
				sourceTitle: null,
				sourcePageStart: null,
				sourcePageEnd: null,
			},
		],
		assignments: [
			{
				id: "ca-1",
				title: "Writing Task 2 — Education",
				source: "class_assignment",
				classId: "cls-1",
				className: "IELTS Writing K12",
				due: "2026-11-28",
				sessionDate: "2026-11-16",
				submittedAt: null,
				scores: null,
			},
		],
		prevSessionDate: "2026-11-12",
		nextSessionDate: "2026-11-23",
		...overrides,
	};
}

describe("SessionDetailView", () => {
	it("renders session header without curriculum objectives, sliced lecture with page range, extended materials, assigned exercises as 3 independent sections, and prev/next navigation", () => {
		render(
			<SessionDetailView
				detail={makeSessionDetail()}
				todayISO={TODAY}
				now={NOW}
			/>,
		);

		expect(
			screen
				.getByRole("link", { name: "Quay lại IELTS Writing K12" })
				.getAttribute("href"),
		).toBe("/classes/cls-1");
		expect(
			screen.getByRole("heading", { level: 1, name: "Mở bài Task 2" }),
		).toBeTruthy();
		expect(screen.getByText("Buổi 1/6")).toBeTruthy();
		expect(screen.getByText("Module 1: Foundation")).toBeTruthy();
		expect(screen.queryByText("Mục tiêu buổi học")).toBeNull();
		expect(
			screen.queryByText("Viết câu luận điểm mạch lạc trong 5 phút."),
		).toBeNull();

		const lecturesSection = screen.getByTestId("session-lectures-section");
		const extendedSection = screen.getByTestId(
			"session-extended-materials-section",
		);
		const assignmentsSection = screen.getByTestId(
			"session-assignments-section",
		);

		// Xác minh thứ tự DOM: Bài giảng -> Tài liệu mở rộng -> Bài tập được giao
		expect(
			Boolean(
				lecturesSection.compareDocumentPosition(extendedSection) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
		expect(
			Boolean(
				extendedSection.compareDocumentPosition(assignmentsSection) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);

		expect(
			within(lecturesSection).getByRole("heading", {
				level: 2,
				name: "Bài giảng",
			}),
		).toBeTruthy();
		expect(
			within(lecturesSection)
				.getByText("1", { selector: '[aria-hidden="true"]' })
				.getAttribute("aria-hidden"),
		).toBe("true");
		expect(
			within(lecturesSection).getByText("Bài giảng mở bài (tr. 1–12)", {
				selector: "p",
			}),
		).toBeTruthy();
		expect(within(lecturesSection).getByText("Trang 1–12")).toBeTruthy();
		expect(
			within(lecturesSection).getByText("Từ sách: Cambridge Writing 18.pdf"),
		).toBeTruthy();
		expect(
			within(lecturesSection).getByTestId("student-inline-preview"),
		).toBeTruthy();

		// Section 2: Tài liệu mở rộng (không chứa bài tập tương tác)
		expect(
			within(extendedSection).getByRole("heading", {
				level: 2,
				name: "Tài liệu mở rộng",
			}),
		).toBeTruthy();
		expect(
			within(extendedSection)
				.getByText("1", { selector: '[aria-hidden="true"]' })
				.getAttribute("aria-hidden"),
		).toBe("true");
		expect(
			within(extendedSection).getByText("Phiếu bài tập về nhà buổi 1", {
				selector: "p",
			}),
		).toBeTruthy();
		expect(
			within(extendedSection).queryByText("Writing Task 2 — Education"),
		).toBeNull();

		// Section 3: Bài tập được giao (không chứa tài liệu mở rộng)
		expect(
			within(assignmentsSection).getByRole("heading", {
				level: 2,
				name: "Bài tập được giao",
			}),
		).toBeTruthy();
		expect(
			within(assignmentsSection)
				.getByText("1", { selector: '[aria-hidden="true"]' })
				.getAttribute("aria-hidden"),
		).toBe("true");
		expect(
			within(assignmentsSection).getByText("Writing Task 2 — Education"),
		).toBeTruthy();
		expect(
			within(assignmentsSection)
				.getByRole("link", { name: "Làm bài: Writing Task 2 — Education" })
				.getAttribute("href"),
		).toBe("/learn/quizzes/ca-1");
		expect(
			within(assignmentsSection).queryByText("Phiếu bài tập về nhà buổi 1"),
		).toBeNull();

		const nav = screen.getByRole("navigation", { name: "Chuyển buổi học" });
		const navLinks = within(nav).getAllByRole("link");
		expect(navLinks[0]?.getAttribute("href")).toBe(
			"/classes/cls-1/sessions/2026-11-12",
		);
		expect(navLinks[1]?.getAttribute("href")).toBe(
			"/classes/cls-1/sessions/2026-11-23",
		);
	});

	it("renders empty states for lectures, extended materials, and assigned exercises and neutral paused banner", () => {
		const paused = makeSessionDetail({
			class: {
				id: "cls-1",
				name: "IELTS Writing K12",
				type: "ielts",
				level: "IELTS 6.5",
				mode: "Online",
				status: "paused",
				teacher: null,
			},
			lectures: [],
			homeworkMaterials: [],
			assignments: [],
			prevSessionDate: null,
			nextSessionDate: null,
		});
		render(<SessionDetailView detail={paused} todayISO={TODAY} now={NOW} />);

		expect(screen.getByTestId("session-paused-banner").textContent).toContain(
			"Lớp đang tạm dừng",
		);
		expect(screen.getByTestId("session-paused-banner").textContent).toContain(
			"tài liệu mở rộng",
		);
		expect(screen.getByTestId("session-lectures-empty").textContent).toContain(
			"Chưa có bài giảng nào",
		);
		expect(
			screen.getByTestId("session-extended-materials-empty").textContent,
		).toContain("Chưa có tài liệu mở rộng nào");
		expect(
			screen.getByTestId("session-assignments-empty").textContent,
		).toContain("Chưa có bài tập nào được giao");
		expect(screen.queryByText("Chưa có bài tập nào")).toBeNull();
		expect(
			screen.queryByRole("navigation", { name: "Chuyển buổi học" }),
		).toBeNull();
	});

	it("before a test starts, says the paper appears at the start without saying whether one exists", () => {
		const base = makeSessionDetail({ assignments: [] });
		if (!base.curriculum) throw new Error("fixture needs a curriculum");
		const exam = {
			...base,
			session: {
				...base.session,
				status: "upcoming" as const,
				date: "2030-11-30",
				time: "19:00",
			},
			curriculum: {
				...base.curriculum,
				kind: "midterm" as const,
			},
		};
		const view = (now: string) => (
			<SessionDetailView
				detail={exam}
				todayISO="2030-11-30"
				now={new Date(now)}
			/>
		);
		const { rerender } = render(view("2030-11-30T11:59:00.000Z"));
		const empty = () =>
			screen.getByTestId("session-assignments-empty").textContent;
		expect(empty()).toBe("Bài thi sẽ hiện ở đây khi tới giờ bắt đầu buổi.");
		rerender(view("2030-11-30T12:00:00.000Z"));
		expect(empty()).toContain("Chưa có bài tập nào được giao");
	});

	it("renders independent empty states when only extended materials or only assigned exercises are present", () => {
		const { rerender } = render(
			<SessionDetailView
				detail={makeSessionDetail({ assignments: [] })}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expect(
			within(
				screen.getByTestId("session-extended-materials-section"),
			).getByText("Phiếu bài tập về nhà buổi 1", { selector: "p" }),
		).toBeTruthy();
		expect(screen.getByTestId("session-assignments-empty")).toBeTruthy();

		rerender(
			<SessionDetailView
				detail={makeSessionDetail({ homeworkMaterials: [] })}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expect(screen.getByTestId("session-extended-materials-empty")).toBeTruthy();
		expect(
			within(screen.getByTestId("session-assignments-section")).getByText(
				"Writing Task 2 — Education",
			),
		).toBeTruthy();
	});

	it("renders SessionNotFound with back link to class", () => {
		render(<SessionNotFound classId="cls-9" />);
		expect(
			screen.getByRole("heading", {
				level: 1,
				name: "Không tìm thấy buổi học",
			}),
		).toBeTruthy();
		expect(
			screen
				.getByRole("link", { name: "Quay lại lớp học" })
				.getAttribute("href"),
		).toBe("/classes/cls-9");
	});

	it("opens in-app RecordingPlayerModal with expiry label for R2 video without download link or password", () => {
		setActiveStudentOrgId("org-demo");
		try {
			const r2Detail = makeSessionDetail({
				session: {
					...makeSessionDetail().session,
					recordingUrl: null,
					recordingPassword: null,
					recordingStatus: "ready",
					recordingSource: "r2",
					hasRecordingVideo: true,
					recordingExpiresAt: "2027-02-14T12:00:00.000Z",
				},
			});
			render(
				<SessionDetailView detail={r2Detail} todayISO={TODAY} now={NOW} />,
			);

			expect(screen.getByText("Lưu đến 14/02/2027")).toBeTruthy();
			const watchBtn = screen.getByRole("button", { name: "Xem recording" });
			expect(screen.queryByRole("link", { name: "Xem recording" })).toBeNull();

			fireEvent.click(watchBtn);
			const dialog = screen.getByRole("dialog");
			const video = dialog.querySelector("video");
			expect(video?.getAttribute("src")).toContain(
				"/api/student/classes/cls-1/sessions/2026-11-16/recording/video",
			);
			expect(video?.getAttribute("src")).toContain("org=org-demo");
			expect(video?.getAttribute("controlslist")).toBe("nodownload");
			expect(dialog.querySelector("a[download]")).toBeNull();
		} finally {
			clearActiveStudentOrgId();
		}
	});

	it("shows expired 90-day badge when R2 recording has expired", () => {
		const expiredDetail = makeSessionDetail({
			session: {
				...makeSessionDetail().session,
				recordingUrl: null,
				recordingPassword: null,
				recordingStatus: "expired",
				recordingSource: undefined,
				hasRecordingVideo: false,
				recordingExpiresAt: "2026-10-01T12:00:00.000Z",
			},
		});
		render(
			<SessionDetailView detail={expiredDetail} todayISO={TODAY} now={NOW} />,
		);

		expect(screen.getByText("Recording đã hết hạn (90 ngày)")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Xem recording" })).toBeNull();
		expect(screen.queryByRole("link", { name: "Xem recording" })).toBeNull();
	});
});

describe("SessionDetailView of a locked session", () => {
	const locked = (overrides: Partial<StudentSessionDetailResponse> = {}) => {
		const base = makeSessionDetail();
		return makeSessionDetail({
			session: {
				...base.session,
				recordingUrl: null,
				recordingStatus: undefined,
				locked: true,
			},
			lectures: [],
			homeworkMaterials: [],
			assignments: [],
			...overrides,
		});
	};
	const renderView = (detail: StudentSessionDetailResponse) =>
		render(<SessionDetailView detail={detail} todayISO={TODAY} now={NOW} />);

	it("keeps the title and date, and explains the lock instead of empty sections", () => {
		renderView(locked());
		expect(
			screen.getByRole("heading", { level: 1, name: "Mở bài Task 2" }),
		).toBeTruthy();
		expect(screen.getByTestId("milestone-locked-notice")).toBeTruthy();
		for (const id of [
			"session-lectures-section",
			"session-extended-materials-section",
			"session-assignments-section",
		]) {
			expect(screen.queryByTestId(id)).toBeNull();
		}
	});

	it("still lists work that was already handed in", () => {
		const [submitted] = makeSessionDetail().assignments;
		if (!submitted) throw new Error("expected an assignment in the fixture");
		renderView(locked({ assignments: [submitted] }));
		expect(screen.getByTestId("session-assignments-section")).toBeTruthy();
	});
});
