// @vitest-environment jsdom
import type {
	StudentClassDetail,
	StudentClassLesson,
} from "@teacher-os/api/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		params?: Record<string, string>;
		"aria-label"?: string;
		children: React.ReactNode;
	}) => (
		<a
			href={Object.entries(props.params ?? {}).reduce(
				(href, [key, value]) => href.replace(`$${key}`, value),
				props.to,
			)}
			aria-label={props["aria-label"]}
		>
			{props.children}
		</a>
	),
}));

import { ClassAssignmentTable } from "@/components/class/class-assignment-table";
import {
	ClassDetailView,
	ClassNotFound,
} from "@/components/class/class-detail-view";
import { ClassInfoCard } from "@/components/class/class-info-card";
import {
	ClassLessonList,
	findNextLessonId,
	isLessonEnded,
	lessonDayLabel,
} from "@/components/class/class-lesson-list";
import * as repos from "@/lib/repos/student";

const TODAY = "2099-03-10";
// Cặp thời gian cố định cho test: 12:00 giờ VN ngày 10/03/2099.
const NOW = new Date("2099-03-10T12:00:00+07:00");

function lesson(
	overrides: Partial<StudentClassLesson> & { id: string },
): StudentClassLesson {
	return {
		date: null,
		day: 2,
		time: "18:30",
		dur: 90,
		status: "upcoming",
		topic: "",
		...overrides,
	};
}

const lessons: StudentClassLesson[] = [
	lesson({
		id: "l1",
		date: "2099-03-03",
		status: "completed",
		topic: "Reading Skimming",
	}),
	lesson({ id: "l2", date: "2099-03-05", status: "absent" }),
	lesson({ id: "l3", date: "2099-03-08", status: "upcoming" }),
	lesson({ id: "l4", date: "2099-03-12", status: "upcoming" }),
	lesson({ id: "l5", date: "2099-03-15", status: "cancelled" }),
];

describe("ClassLessonList", () => {
	it("picks the first dated upcoming lesson from today as the next lesson", () => {
		// l3 upcoming nhưng đã qua ngày → không phải buổi tới.
		expect(findNextLessonId(lessons, TODAY, NOW)).toBe("l4");
		expect(findNextLessonId(lessons, "2099-04-01", NOW)).toBeNull();
	});

	it("skips today's already-ended upcoming lesson when picking the next lesson", () => {
		const todayLessons = [
			// 08:00 + 90' kết thúc 09:30, đã qua ở 12:00 giờ VN.
			lesson({ id: "t-ended", date: "2099-03-10", time: "08:00", dur: 90 }),
			lesson({ id: "t-next", date: "2099-03-11" }),
		];
		expect(findNextLessonId(todayLessons, TODAY, NOW)).toBe("t-next");
		expect(findNextLessonId([todayLessons[0]], TODAY, NOW)).toBeNull();
	});

	it("keeps yesterday's late lesson as the next lesson until it ends", () => {
		const overnight = [
			lesson({ id: "late", date: "2099-03-09", time: "23:30", dur: 60 }),
			lesson({ id: "tonight", date: "2099-03-10" }),
		];
		const at = (time: string) => new Date(`2099-03-10T${time}+07:00`);
		expect(findNextLessonId(overnight, TODAY, at("00:29:59"))).toBe("late");
		expect(findNextLessonId(overnight, TODAY, at("00:30:00"))).toBe("tonight");
	});

	it("does not highlight a next lesson for legacy classes without dates", () => {
		const legacy = [lesson({ id: "a", day: 1 }), lesson({ id: "b", day: 4 })];
		expect(findNextLessonId(legacy, TODAY, NOW)).toBeNull();
		const html = renderToStaticMarkup(
			<ClassLessonList
				classId="c1"
				lessons={legacy}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expect(html).not.toContain("Buổi tới");
		expect(html).toContain("Thứ Hai");
		expect(html).toContain("Thứ Năm");
	});

	it("labels weekdays for legacy lessons with Sunday as 7 or 0", () => {
		expect(lessonDayLabel(lesson({ id: "x", day: 7 }))).toBe("Chủ Nhật");
		expect(lessonDayLabel(lesson({ id: "y", day: 0 }))).toBe("Chủ Nhật");
		expect(lessonDayLabel(lesson({ id: "z", day: 6 }))).toBe("Thứ Bảy");
		expect(
			lessonDayLabel(lesson({ id: "d", date: "2099-03-12", day: 4 })),
		).toBe("Thứ Năm, 12/03");
	});

	it("renders Vietnamese status labels, duration, topic and one highlighted next lesson", () => {
		const withFuture = [...lessons, lesson({ id: "l6", date: "2099-03-20" })];
		const html = renderToStaticMarkup(
			<ClassLessonList
				classId="c1"
				lessons={withFuture}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		for (const label of ["Đã học", "Vắng", "Sắp tới", "Đã huỷ"]) {
			expect(html).toContain(label);
		}
		// l3 upcoming đã qua ngày 10/03 → "Đã kết thúc", không còn "Sắp tới".
		expect(html).toContain("Đã kết thúc");
		expect(html).toContain("90 phút");
		expect(html).toContain("Reading Skimming");
		expect(html).toContain("Buổi 5");
		expect(html.match(/aria-current="true"/g)).toHaveLength(1);
		expect(html.match(/>Buổi tới</g)).toHaveLength(1);
		// Buổi tới nằm ở dòng thứ 4 (l4).
		const nextRow = html.split("<li").find((row) => row.includes("Buổi tới"));
		expect(nextRow).toContain("Buổi 4");
	});

	it("labels a past-upcoming lesson as ended and never as Buổi tới", () => {
		const html = renderToStaticMarkup(
			<ClassLessonList
				classId="c1"
				lessons={[
					lesson({ id: "c1", date: "2099-03-09", status: "completed" }),
					// 08:00 + 90' kết thúc 09:30, đã qua ở 12:00 giờ VN.
					lesson({ id: "ended", date: "2099-03-10", time: "08:00", dur: 90 }),
					lesson({ id: "future", date: "2099-03-11" }),
				]}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expect(html).toContain("Đã kết thúc");
		const endedRow = html
			.split("<li")
			.find((row) => row.includes("Đã kết thúc"));
		expect(endedRow).toContain("Buổi 2");
		expect(endedRow).not.toContain("Buổi tới");
		expect(endedRow).not.toContain("Sắp tới");
		// Buổi tương lai gần nhất vẫn được highlight "Buổi tới".
		expect(html.match(/>Buổi tới</g)).toHaveLength(1);
		const nextRow = html.split("<li").find((row) => row.includes("Buổi tới"));
		expect(nextRow).toContain("Buổi 3");
	});

	it("shows an empty state when the class has no lessons", () => {
		const html = renderToStaticMarkup(
			<ClassLessonList classId="c1" lessons={[]} todayISO={TODAY} now={NOW} />,
		);
		expect(html).toContain("Giáo viên chưa xếp lịch buổi học cho lớp này.");
	});
});

describe("isLessonEnded", () => {
	it("marks an upcoming lesson ended once its VN end time has passed", () => {
		// 08:00 + 90' = 09:30 < 12:00 → đã kết thúc.
		expect(
			isLessonEnded(
				lesson({ id: "e1", date: "2099-03-10", time: "08:00", dur: 90 }),
				NOW,
			),
		).toBe(true);
		// 18:30 + 90' = 20:00 chưa tới → chưa kết thúc.
		expect(
			isLessonEnded(
				lesson({ id: "e2", date: "2099-03-10", time: "18:30", dur: 90 }),
				NOW,
			),
		).toBe(false);
		// Ranh giới: kết thúc đúng bằng now → đã kết thúc.
		expect(
			isLessonEnded(
				lesson({ id: "e3", date: "2099-03-10", time: "10:30", dur: 90 }),
				NOW,
			),
		).toBe(true);
		// 23:30 + 90' kết thúc 01:00 hôm sau (giờ VN) → đã qua ở 12:00 ngày 10/03.
		expect(
			isLessonEnded(
				lesson({ id: "e4", date: "2099-03-09", time: "23:30", dur: 90 }),
				NOW,
			),
		).toBe(true);
		// Status khác upcoming không suy diễn "đã kết thúc".
		for (const status of ["completed", "absent", "cancelled"] as const) {
			expect(
				isLessonEnded(lesson({ id: "e5", date: "2099-03-01", status }), NOW),
			).toBe(false);
		}
		// Legacy không ngày và time lỗi định dạng → false (không đoán).
		expect(isLessonEnded(lesson({ id: "e6" }), NOW)).toBe(false);
		expect(
			isLessonEnded(lesson({ id: "e7", date: "2099-03-01", time: "7pm" }), NOW),
		).toBe(false);
	});
});

const detail: StudentClassDetail = {
	class: {
		id: "class-9",
		name: "IELTS Detail",
		type: "ielts",
		level: "Band 6.5",
		mode: "Online",
		schedule: "T3 & T6 · 19:00–20:30",
		sessionsDone: 3,
		sessionsTotal: 12,
		status: "active",
		enrollmentId: "enr-9",
		enrollmentStatus: "active",
		nextSession: null,
		teacher: { name: "Cô Lan", email: "lan@example.com", image: null },
		startDate: "2099-03-01",
	},
	lessons,
	assignments: [
		{
			id: "ca-9",
			title: "Reading Practice 1",
			source: "class_assignment",
			classId: "class-9",
			className: "IELTS Detail",
			due: "2099-03-20",
			submittedAt: null,
			scores: null,
		},
		{
			id: "sp-9",
			title: "Study Pack Day 1",
			source: "class_assignment",
			classId: "class-9",
			className: "IELTS Detail",
			due: "2099-03-15",
			submittedAt: null,
			scores: null,
			classStudyPackId: "csp-1",
			studyPackTitle: "IELTS Daily Pack",
			studyPackStatus: "active",
			studyPackDayIndex: 1,
			studyPackPosition: 0,
		},
	],
};

describe("ClassDetailView", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders the class header, todo banner, info card, rings and lessons by default", () => {
		const html = renderToStaticMarkup(
			<ClassDetailView detail={detail} todayISO={TODAY} now={NOW} />,
		);
		expect(html).toContain("<h1");
		expect(html).toContain("IELTS Detail");
		expect(html).toContain("Đang học");
		expect(html).not.toContain("Nhắn giáo viên");
		// Banner việc cần làm khi còn bài class_assignment chưa nộp.
		expect(html).toContain("Bạn còn 1 bài chưa làm trong IELTS Detail");
		expect(html).toContain('href="/learn/quizzes/ca-9"');
		// Thẻ thông tin lớp (dl) chỉ giữ 4 mục: Lịch, Hình thức, Giáo viên, Khai giảng.
		expect(html).toContain("Lịch");
		expect(html).toContain("T3 &amp; T6 · 19:00–20:30");
		expect(html).toContain("Hình thức");
		expect(html).toContain("Online");
		expect(html).toContain("Khai giảng");
		expect(html).toContain("Chủ Nhật, 01/03/2099");
		expect(html).not.toContain("Khoá");
		expect(html).not.toContain("Số buổi đã học");
		expect(html).not.toContain("Tiến độ khóa học");
		expect(html).toContain("Cô Lan");
		expect(html).not.toContain("lan@example.com");
		expect(html).not.toContain("mailto:");
		// Cả ClassInfoCard và Hành trình học đều không còn JourneySummitCard / Band 6.5 / 2/5 buổi.
		expect(html).not.toContain("Band 6.5");
		expect(html).not.toContain("2/5 buổi");
		// Tab mặc định = Hành trình học (Buổi học).
		expect(html).toContain("Buổi học");
		// ClassInfoCard không còn cụm footer dư (thời lượng tháng, giờ lặp, "Buổi tới: ...").
		expect(html).not.toContain("Buổi tới:");
		expect(html).not.toMatch(/\d+\s*tháng/);
		// Hành trình học vẫn giữ thẻ Buổi tiếp theo & badge Buổi tới cho l4 (12/03), không còn JourneySummitCard.
		expect(html).not.toContain("Đích đến của bạn");
		expect(html).not.toContain("chặng đã vượt");
		expect(html).not.toContain("Về đích dự kiến");
		expect(html).not.toContain('role="progressbar"');
		expect(html).toContain("Buổi tiếp theo");
		expect(html).toContain("Thứ Năm, 12/03");
		expect(html.match(/>Buổi tới</g)).toHaveLength(1);
		// Ring stats (nhãn "Buổi đã diễn ra" viết hoa phân biệt với JourneySummitCard).
		expect(html).toContain("Buổi đã diễn ra");
		expect(html).toContain("Chuyên cần");
		expect(html).toContain("Band trung bình");
		// Tabs: gồm 3 tab sau khi gộp Giáo trình vào Hành trình học.
		for (const label of ["Hành trình học", "Bài tập", "Tài liệu chung"]) {
			expect(html).toContain(label);
		}
		expect(html).not.toContain("class-tab-syllabus");
		expect(html).not.toContain("Bạn cùng lớp");
		expect(html).not.toContain("class-tab-classmates");
		expect(html).toContain('href="/"');
		// Icon mũi tên có aria-hidden để accessible name của link đúng "Trang chủ".
		expect(html).toContain("Trang chủ");
		// Tên lớp xuất hiện ở TodoBanner và h1 (2 lần), không lặp trên từng bài tập.
		expect(html.match(/IELTS Detail/g)).toHaveLength(2);
		// Bài tập nằm trong tab riêng — KHÔNG còn ở view mặc định.
		expect(html).not.toContain("Reading Practice 1");
	});

	it("hides the todo banner when all class assignments are submitted", () => {
		const allSubmitted: StudentClassDetail = {
			...detail,
			assignments: detail.assignments.map((a) => ({
				...a,
				submittedAt: "2099-03-09T10:00:00Z",
			})),
		};
		const html = renderToStaticMarkup(
			<ClassDetailView detail={allSubmitted} todayISO={TODAY} now={NOW} />,
		);
		expect(html).not.toContain("bài chưa làm trong");
		expect(html.match(/IELTS Detail/g)).toHaveLength(1);
	});

	it("shows assignments workspace after switching to the assignments tab", () => {
		const utils = render(
			<ClassDetailView detail={detail} todayISO={TODAY} now={NOW} />,
		);
		fireEvent.click(screen.getByRole("tab", { name: "Bài tập" }));
		expect(screen.getByTestId("assignments-todo-strip")).toBeTruthy();
		expect(screen.queryByText("Reading Practice 1")).toBeNull();
		const items = screen.getAllByRole("listitem");
		expect(items.length).toBeGreaterThanOrEqual(1);
		expect(
			screen.getByRole("heading", { name: /^Lịch sắp tới · Có thể làm trước/ }),
		).toBeTruthy();
		expect(items[0]?.textContent).toContain("Study Pack Day 1");
		expect(items[0]?.textContent).not.toContain("Có thể làm trước");
		expect(items[0]?.textContent).not.toContain("IELTS Daily Pack");
		expect(screen.queryByTestId("study-pack-status-badge")).toBeNull();
		expect(
			screen.getByRole("link", { name: "Làm bài: Study Pack Day 1" }),
		).toBeTruthy();
		utils.unmount();
	});

	it("shows syllabus module progress directly inside the merged Hành trình học tab", () => {
		const withSyllabus: StudentClassDetail = {
			...detail,
			syllabus: {
				name: "IELTS Reading Intensive",
				description: "",
				modules: [
					{ id: "m1", title: "Module 1: Skimming", description: "" },
					{ id: "m2", title: "Module 2: Scanning", description: "" },
				],
			},
			lessons: detail.lessons.map((l, idx) => ({
				...l,
				moduleId: idx === 0 ? "m1" : "m2",
				moduleTitle: idx === 0 ? "Module 1: Skimming" : "Module 2: Scanning",
			})),
		};
		const utils = render(
			<ClassDetailView detail={withSyllabus} todayISO={TODAY} now={NOW} />,
		);
		expect(screen.queryByTestId("journey-syllabus-header")).toBeNull();
		expect(screen.queryByText("Đích đến của bạn")).toBeNull();
		expect(screen.queryByText("IELTS Reading Intensive")).toBeNull();
		expect(screen.getByText("Module 1: Skimming")).toBeTruthy();
		expect(screen.getByText("1/1 buổi")).toBeTruthy();
		expect(screen.getByText("Module 2: Scanning")).toBeTruthy();
		expect(screen.getByText("0/4 buổi")).toBeTruthy();
		utils.unmount();
	});

	it("hides classmates and syllabus tabs, switches across the 3 remaining tabs, and never calls useClassmates", () => {
		const useClassmatesSpy = vi.spyOn(repos, "useClassmates");
		const utils = render(
			<ClassDetailView detail={detail} todayISO={TODAY} now={NOW} />,
		);

		const tabs = screen.getAllByRole("tab");
		expect(tabs.map((tab) => tab.textContent)).toEqual([
			"Hành trình học",
			"Bài tập",
			"Tài liệu chung",
		]);
		expect(screen.queryByRole("tab", { name: "Giáo trình" })).toBeNull();
		expect(screen.queryByTestId("class-tab-syllabus")).toBeNull();
		expect(screen.queryByRole("tab", { name: "Bạn cùng lớp" })).toBeNull();
		expect(screen.queryByTestId("class-tab-classmates")).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "Bài tập" }));
		expect(screen.getByRole("group", { name: "Lọc bài tập" })).toBeTruthy();

		fireEvent.click(screen.getByRole("tab", { name: "Hành trình học" }));
		expect(
			screen.getByRole("heading", { level: 2, name: "Buổi học" }),
		).toBeTruthy();

		expect(screen.queryByTestId("classmates-grid")).toBeNull();
		expect(useClassmatesSpy).not.toHaveBeenCalled();
		utils.unmount();
	});

	it("shows a placeholder when the class has no teacher", () => {
		const html = renderToStaticMarkup(
			<ClassDetailView
				detail={{ ...detail, class: { ...detail.class, teacher: null } }}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expect(html).toContain("Chưa có thông tin giáo viên.");
		expect(html).not.toContain("Nhắn giáo viên");
		expect(html).not.toContain("mailto:");
	});
});

describe("ClassInfoCard", () => {
	afterEach(() => {
		cleanup();
	});

	it("renders 4 class metadata items without Khoá, Số buổi đã học, or summary footer", () => {
		const html = renderToStaticMarkup(<ClassInfoCard detail={detail} />);
		expect(html).toContain("Lịch");
		expect(html).toContain("T3 &amp; T6 · 19:00–20:30");
		expect(html).toContain("Hình thức");
		expect(html).toContain("Online");
		expect(html).toContain("Giáo viên");
		expect(html).toContain("Cô Lan");
		expect(html).not.toContain("lan@example.com");
		expect(html).not.toContain("mailto:");
		expect(html).toContain("Khai giảng");
		expect(html).toContain("Chủ Nhật, 01/03/2099");
		expect(html).not.toContain("Khoá");
		expect(html).not.toContain("Band 6.5");
		expect(html).not.toContain("Số buổi đã học");
		expect(html).not.toMatch(/\d+\/\d+\s*buổi/);
		expect(html).not.toContain("Buổi tới:");
		expect(html).not.toMatch(/\d+\s*tháng/);
		expect(html.match(/19:00–20:30/g)).toHaveLength(1);
		expect(html).not.toContain("border-t");
	});

	it("formats structured JSON schedule once without duplicating the time range or redundant fields", () => {
		const jsonScheduleDetail: StudentClassDetail = {
			...detail,
			class: {
				...detail.class,
				schedule: '{"days":[1,4],"start":"19:00","end":"20:30"}',
			},
		};
		const html = renderToStaticMarkup(
			<ClassInfoCard detail={jsonScheduleDetail} />,
		);
		expect(html).toContain("T3 &amp; T6 · 19:00–20:30");
		expect(html.match(/19:00–20:30/g)).toHaveLength(1);
		expect(html).not.toContain("Khoá");
		expect(html).not.toContain("Band 6.5");
		expect(html).not.toContain("Số buổi đã học");
		expect(html).not.toMatch(/\d+\/\d+\s*buổi/);
		expect(html).not.toContain("Buổi tới:");
		expect(html).not.toMatch(/\d+\s*tháng/);
		expect(html).not.toContain("border-t");
	});

	it("renders gracefully when optional fields are empty, teacher is missing, and lessons are undated", () => {
		const sparseDetail: StudentClassDetail = {
			...detail,
			class: {
				...detail.class,
				level: "",
				schedule: "",
				mode: "",
				startDate: "",
				teacher: null,
			},
			lessons: [lesson({ id: "u1", date: null })],
		};
		const html = renderToStaticMarkup(<ClassInfoCard detail={sparseDetail} />);
		expect(html).toContain("Chưa có thông tin giáo viên.");
		expect(html).not.toContain("Khoá");
		expect(html).not.toContain("Số buổi đã học");
		expect(html).not.toContain("0/0 buổi");
		expect(html).not.toContain("Lịch");
		expect(html).not.toContain("Hình thức");
		expect(html).not.toContain("Khai giảng");
		expect(html).not.toContain("Buổi tới:");
		expect(html).not.toContain("border-t");
	});
});

describe("ClassNotFound", () => {
	it("explains the class is unavailable and links back home", () => {
		const html = renderToStaticMarkup(<ClassNotFound />);
		expect(html).toContain("Không tìm thấy lớp");
		expect(html).toContain('href="/"');
		expect(html).toContain("Về trang chủ");
	});
});

describe("ClassAssignmentTable", () => {
	it("renders empty state when class has no assignments and handles graded/submitted/overdue rows", () => {
		const emptyHtml = renderToStaticMarkup(
			<ClassAssignmentTable assignments={[]} todayISO={TODAY} />,
		);
		expect(emptyHtml).toContain("Chưa có bài tập nào");

		const tableHtml = renderToStaticMarkup(
			<ClassAssignmentTable
				todayISO={TODAY}
				assignments={[
					{
						id: "a-overdue",
						title: "Overdue Task",
						source: "class_assignment",
						classId: "class-9",
						className: "IELTS Detail",
						due: "2099-03-01",
						submittedAt: null,
						scores: null,
					},
					{
						id: "a-submitted",
						title: "Submitted Task",
						source: "class_assignment",
						classId: "class-9",
						className: "IELTS Detail",
						due: "2099-03-15",
						submittedAt: "2099-03-09T10:00:00Z",
						scores: null,
					},
					{
						id: "a-graded",
						title: "Graded Essay",
						source: "grading",
						classId: "class-9",
						className: "IELTS Detail",
						due: "2099-03-05",
						submittedAt: "2099-03-04T10:00:00Z",
						scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
					},
				]}
			/>,
		);
		expect(tableHtml).toContain("Quá hạn");
		expect(tableHtml).toContain("Đã nộp");
		expect(tableHtml).toContain("Điểm: 6.5");
		expect(tableHtml).toContain('aria-label="Làm bài: Overdue Task"');
		expect(tableHtml).toContain('aria-label="Xem lại kết quả: Submitted Task"');
		expect(tableHtml).not.toContain("Xem lại kết quả: Graded Essay");
	});

	it("evaluates dueAt against forwarded nowMs in ClassAssignmentTable (#572)", () => {
		const timedAssignments = [
			{
				id: "a-timed",
				title: "Timed Reading",
				source: "class_assignment" as const,
				classId: "class-9",
				className: "IELTS Detail",
				due: "2026-11-06",
				dueAt: new Date(Date.parse("2026-11-06T17:00:00+07:00")).toISOString(),
				submittedAt: null,
				scores: null,
			},
		];

		const beforeDeadlineHtml = renderToStaticMarkup(
			<ClassAssignmentTable
				assignments={timedAssignments}
				todayISO="2026-11-06"
				nowMs={Date.parse("2026-11-06T16:00:00+07:00")}
			/>,
		);
		expect(beforeDeadlineHtml).toContain("Sắp đến hạn");
		expect(beforeDeadlineHtml).not.toContain("Quá hạn");

		const afterDeadlineHtml = renderToStaticMarkup(
			<ClassAssignmentTable
				assignments={timedAssignments}
				todayISO="2026-11-06"
				nowMs={Date.parse("2026-11-06T18:00:00+07:00")}
			/>,
		);
		expect(afterDeadlineHtml).toContain("Quá hạn");
	});
});
