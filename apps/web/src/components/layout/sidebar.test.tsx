// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		to,
		children,
		...rest
	}: { to: string; children?: React.ReactNode } & Record<string, unknown>) => (
		<a href={to} {...rest}>
			{children}
		</a>
	),
}));

import {
	extractUserPlan,
	TEACHER_NAV,
	TeacherShellLink,
	teacherActiveKey,
	teacherNavForViewer,
} from "./sidebar";

describe("TEACHER_NAV — Điểm danh ngày (TOS-6 #439)", () => {
	it("có mục attendance ngay dưới Tổng quan trong nhóm Giảng dạy", () => {
		const teaching = TEACHER_NAV.find((group) => group.group === "Giảng dạy");
		expect(teaching).toBeTruthy();
		const items = teaching?.items ?? [];
		const dashboardIndex = items.findIndex((item) => item.key === "dashboard");
		const attendanceIndex = items.findIndex(
			(item) => item.key === "attendance",
		);
		expect(attendanceIndex).toBeGreaterThan(-1);
		expect(attendanceIndex).toBe(dashboardIndex + 1);
		expect(items[attendanceIndex]).toMatchObject({
			label: "Điểm danh ngày",
			href: "/attendance",
		});
	});
});

describe("TEACHER_NAV — Công nợ (TOS-15 #449)", () => {
	it("có mục debts (Công nợ) ngay dưới Doanh thu trong nhóm Kinh doanh", () => {
		const business = TEACHER_NAV.find((group) => group.group === "Kinh doanh");
		expect(business).toBeTruthy();
		const items = business?.items ?? [];
		const tuitionIndex = items.findIndex((item) => item.key === "tuition");
		const debtsIndex = items.findIndex((item) => item.key === "debts");
		expect(debtsIndex).toBeGreaterThan(-1);
		expect(debtsIndex).toBe(tuitionIndex + 1);
		expect(items[debtsIndex]).toMatchObject({
			label: "Công nợ",
			href: "/debts",
		});
	});
});

describe("teacherNavForViewer (TOS-17 #451)", () => {
	it("giữ nguyên Doanh thu và Công nợ khi canAccessFinance = true", () => {
		const business = teacherNavForViewer(true).find(
			(group) => group.group === "Kinh doanh",
		);
		const keys = business?.items.map((item) => item.key) ?? [];
		expect(keys).toContain("tuition");
		expect(keys).toContain("debts");
		expect(keys).toContain("profile");
		expect(keys).toContain("changelog");
		const teaching = teacherNavForViewer(true).find(
			(group) => group.group === "Giảng dạy",
		);
		expect(teaching?.items.map((item) => item.key)).toContain("leads");
		expect(teaching?.items.map((item) => item.key)).toContain("placement-test");
		expect(teaching?.items.map((item) => item.key)).toContain("courses");
		expect(teaching?.items.map((item) => item.key)).toContain("templates");
	});

	it("ẩn Doanh thu và Công nợ khỏi nhóm Kinh doanh khi canAccessFinance = false", () => {
		const business = teacherNavForViewer(false).find(
			(group) => group.group === "Kinh doanh",
		);
		const keys = business?.items.map((item) => item.key) ?? [];
		expect(keys).not.toContain("tuition");
		expect(keys).not.toContain("debts");
		expect(keys).toContain("profile");
		expect(keys).toContain("changelog");
		const teaching = teacherNavForViewer(false).find(
			(group) => group.group === "Giảng dạy",
		);
		expect(teaching?.items.map((item) => item.key)).not.toContain("leads");
		expect(teaching?.items.map((item) => item.key)).not.toContain(
			"placement-test",
		);
		expect(teaching?.items.map((item) => item.key)).not.toContain("courses");
		expect(teaching?.items.map((item) => item.key)).toContain("templates");
	});
});

describe("extractUserPlan", () => {
	it("returns null for non-object, null, or undefined user", () => {
		expect(extractUserPlan(null)).toBeNull();
		expect(extractUserPlan(undefined)).toBeNull();
		expect(extractUserPlan("not an object")).toBeNull();
		expect(extractUserPlan(123)).toBeNull();
	});

	it("returns null when user has no plan or tier property", () => {
		expect(
			extractUserPlan({
				id: "u1",
				name: "QA Dogfood",
				email: "qa@example.com",
			}),
		).toBeNull();
	});

	it("returns null when plan or tier is empty or whitespace", () => {
		expect(extractUserPlan({ plan: "" })).toBeNull();
		expect(extractUserPlan({ plan: "   " })).toBeNull();
		expect(extractUserPlan({ tier: "" })).toBeNull();
		expect(extractUserPlan({ tier: "   " })).toBeNull();
	});

	it("extracts plan when plan property is non-empty string", () => {
		expect(extractUserPlan({ plan: "PRO" })).toBe("PRO");
		expect(extractUserPlan({ plan: "BASIC" })).toBe("BASIC");
		expect(extractUserPlan({ plan: " VIP " })).toBe("VIP");
	});

	it("falls back to tier when plan is missing", () => {
		expect(extractUserPlan({ tier: "PRO" })).toBe("PRO");
		expect(extractUserPlan({ tier: "ENTERPRISE" })).toBe("ENTERPRISE");
	});

	it("prefers plan over tier if both exist", () => {
		expect(extractUserPlan({ plan: "PREMIUM", tier: "STANDARD" })).toBe(
			"PREMIUM",
		);
	});
});

describe("TEACHER_NAV v2", () => {
	const ITEM_BY_HREF: Record<string, { label: string }> = Object.fromEntries(
		TEACHER_NAV.flatMap((group) => group.items).map((item) => [
			item.href,
			{ label: item.label },
		]),
	);

	it("groups teaching, IELTS and business items with app labels kept", () => {
		expect(TEACHER_NAV.map((group) => group.group)).toEqual([
			"Giảng dạy",
			"IELTS",
			"Kinh doanh",
		]);
		// Accessible name e2e: /syllabus và /tuition giữ nhãn app đang có.
		expect(ITEM_BY_HREF["/syllabus"]?.label).toBe("Giáo trình");
		expect(ITEM_BY_HREF["/tuition"]?.label).toBe("Doanh thu");
		expect(ITEM_BY_HREF["/debts"]?.label).toBe("Công nợ");
		expect(ITEM_BY_HREF["/dashboard"]?.label).toBe("Tổng quan");
		expect(ITEM_BY_HREF["/classes"]?.label).toBe("Lớp học");
		expect(ITEM_BY_HREF["/students"]?.label).toBe("Học viên");
		expect(ITEM_BY_HREF["/courses"]?.label).toBe("Khóa học");
		expect(ITEM_BY_HREF["/schedule"]?.label).toBe("Lịch dạy");
		expect(ITEM_BY_HREF["/assignments"]?.label).toBe("Bài tập");
		expect(ITEM_BY_HREF["/grading"]?.label).toBe("Chấm bài");
		expect(ITEM_BY_HREF["/vocab"]?.label).toBe("Từ vựng");
		expect(ITEM_BY_HREF["/analytics"]?.label).toBe("Thống kê");
		expect(ITEM_BY_HREF["/materials"]?.label).toBe("Tài liệu");
		expect(ITEM_BY_HREF["/templates"]?.label).toBe("Mẫu tin nhắn");
		expect(ITEM_BY_HREF["/profile"]?.label).toBe("Hồ sơ");
		expect(ITEM_BY_HREF["/changelog"]?.label).toBe("Nhật ký cập nhật");
	});

	it("moves 'Từ vựng' into the IELTS group per design v2 (supersedes #363 DOM order)", () => {
		const groupByKey: Record<string, string> = Object.fromEntries(
			TEACHER_NAV.flatMap((group) =>
				group.items.map((item) => [item.key, group.group]),
			),
		);
		expect(groupByKey.vocab).toBe("IELTS");
		expect(groupByKey.classes).toBe("Giảng dạy");
		expect(groupByKey.assignments).toBe("IELTS");
		expect(groupByKey.grading).toBe("IELTS");
		expect(groupByKey.analytics).toBe("IELTS");
		const ielts = TEACHER_NAV.find((group) => group.group === "IELTS");
		expect(ielts?.items.at(-1)).toMatchObject({
			key: "analytics",
			label: "Thống kê",
			href: "/analytics",
		});
		const viewerIelts = teacherNavForViewer(false).find(
			(group) => group.group === "IELTS",
		);
		expect(viewerIelts?.items.map((item) => item.key)).toContain("analytics");
	});

	it("places 'Khóa học' immediately after 'Bài test đầu vào' in Giảng dạy", () => {
		const teaching = TEACHER_NAV.find((group) => group.group === "Giảng dạy");
		const items = teaching?.items ?? [];
		const placementIdx = items.findIndex(
			(item) => item.key === "placement-test",
		);
		const coursesIdx = items.findIndex((item) => item.key === "courses");
		expect(coursesIdx).toBe(placementIdx + 1);
		expect(items[coursesIdx]).toMatchObject({
			key: "courses",
			label: "Khóa học",
			href: "/courses",
		});
	});

	it("gates the reports item behind PARENT_REPORTS_ENABLED", () => {
		const reports = TEACHER_NAV.flatMap((group) => group.items).find(
			(item) => item.key === "reports",
		);
		expect(reports).toBeDefined();
		expect(reports?.enabled).toBe(false);
	});
});

describe("teacherActiveKey", () => {
	it("maps / and /dashboard to the overview item", () => {
		expect(teacherActiveKey("/")).toBe("dashboard");
		expect(teacherActiveKey("/dashboard")).toBe("dashboard");
		expect(teacherActiveKey("/attendance")).toBe("attendance");
	});

	it("matches child routes by prefix", () => {
		expect(teacherActiveKey("/classes/abc")).toBe("classes");
		expect(teacherActiveKey("/students/u-1")).toBe("students");
		expect(teacherActiveKey("/assignments/new")).toBe("assignments");
		expect(teacherActiveKey("/materials")).toBe("materials");
	});

	it("maps /grading and /grading/$attemptId to grading and returns empty for unauthenticated routes", () => {
		expect(teacherActiveKey("/grading")).toBe("grading");
		expect(teacherActiveKey("/grading/a-1")).toBe("grading");
		expect(teacherActiveKey("/debts")).toBe("debts");
		expect(teacherActiveKey("/placement-test")).toBe("placement-test");
		expect(teacherActiveKey("/courses")).toBe("courses");
		expect(teacherActiveKey("/templates")).toBe("templates");
		expect(teacherActiveKey("/analytics")).toBe("analytics");
		expect(teacherActiveKey("/login")).toBe("");
	});

	it("strips optional /teacher basepath prefix before matching active nav key", () => {
		expect(teacherActiveKey("/teacher")).toBe("dashboard");
		expect(teacherActiveKey("/teacher/")).toBe("dashboard");
		expect(teacherActiveKey("/teacher/dashboard")).toBe("dashboard");
		expect(teacherActiveKey("/teacher/classes/abc")).toBe("classes");
		expect(teacherActiveKey("/teacher/grading/a-1")).toBe("grading");
		expect(teacherActiveKey("/teacher/profile")).toBe("profile");
		expect(teacherActiveKey("/changelog")).toBe("changelog");
		expect(teacherActiveKey("/teacher/changelog")).toBe("changelog");
		expect(teacherActiveKey("/teacher/templates")).toBe("templates");
		expect(teacherActiveKey("/teacher/analytics")).toBe("analytics");
		expect(teacherActiveKey("/teacher/login")).toBe("");
		expect(teacherActiveKey("/teacher/login")).toBe("");
		expect(teacherActiveKey("/teachers")).toBe("");
	});
});

describe("TeacherShellLink", () => {
	it("renders an anchor through the router with the shell classes", () => {
		const html = renderToStaticMarkup(
			<TeacherShellLink
				href="/classes"
				className="h-8 rounded-md"
				aria-current="page"
				onClick={() => {}}
			>
				Lớp học
			</TeacherShellLink>,
		);
		expect(html).toContain('href="/classes"');
		expect(html).toContain('aria-current="page"');
		expect(html).toContain("h-8 rounded-md");
		expect(html).toContain("Lớp học");
	});
});
