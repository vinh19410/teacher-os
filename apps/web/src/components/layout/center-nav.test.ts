import { describe, expect, it } from "vitest";
import { isValidAppRoute } from "@/routes-matcher";
import {
	CENTER_NAV,
	CENTER_SEARCH_NAV,
	centerActiveKey,
	centerCrumbs,
} from "./center-nav";
import { splitNavHref, TEACHER_NAV } from "./sidebar";
import { TEACHER_ACCOUNT_ITEMS } from "./teacher-nav-simple";

const keysOf = (nav: typeof CENTER_NAV) =>
	nav.flatMap((group) => group.items.map((item) => item.key));

describe("CENTER_NAV", () => {
	it("groups the menu by the work of someone who runs a center", () => {
		expect(
			CENTER_NAV.map((group) => [
				group.group,
				...group.items.map((item) => item.label),
			]),
		).toEqual([
			[
				"Trung tâm",
				"Tổng quan",
				"Lớp học",
				"Giáo viên",
				"Học viên",
				"Khảo sát học viên",
			],
			["Tuyển sinh", "Đăng ký mới", "Bài test đầu vào", "Khóa học"],
			["Học phí", "Doanh thu", "Công nợ"],
			["Học liệu", "Giáo trình", "Tài liệu", "Từ vựng", "Bài tập & chấm bài"],
			["Tin nhắn", "Mẫu tin nhắn", "Nhật ký gửi tin"],
		]);
	});

	it("leads only to pages that exist", () => {
		for (const { href } of CENTER_SEARCH_NAV.flatMap((group) => group.items)) {
			expect(isValidAppRoute(splitNavHref(href).to), href).toBe(true);
		}
	});
});

describe("CENTER_SEARCH_NAV", () => {
	it("finds every page of the teacher menu exactly once", () => {
		const teacherKeys = TEACHER_NAV.flatMap((group) =>
			group.items.filter((item) => item.enabled !== false),
		).map((item) => item.key);
		expect(keysOf(CENTER_SEARCH_NAV).sort()).toEqual(
			[...teacherKeys, "create-class", "people", "feedback"].sort(),
		);
	});
});

describe("centerActiveKey", () => {
	it("always lights up an item of the menu, except on account pages", () => {
		const menuKeys = keysOf(CENTER_NAV);
		const accountKeys = TEACHER_ACCOUNT_ITEMS.map((item) => item.key);
		for (const item of TEACHER_NAV.flatMap((group) => group.items)) {
			if (item.enabled === false || accountKeys.includes(item.key)) continue;
			expect(menuKeys).toContain(centerActiveKey(`/admin${item.href}`));
		}
		expect(centerActiveKey("/admin/schedule")).toBe("classes");
		expect(centerActiveKey("/admin/grading/a-1")).toBe("assignments");
	});
});

describe("centerCrumbs", () => {
	it.each([
		["/dashboard", ["Tổng quan"], ["Tổng quan"]],
		["/debts", ["Công nợ"], ["Học phí", "Công nợ"]],
		["/people/u-1", [], ["Giáo viên"]],
		[
			"/feedback/new",
			["Khảo sát học viên", "Tạo biểu mẫu"],
			["Khảo sát học viên", "Tạo biểu mẫu"],
		],
		["/materials", [], ["Học liệu", "Tài liệu"]],
		[
			"/assignments/new",
			["Bài tập", "Tạo bài tập"],
			["Học liệu", "Bài tập & chấm bài", "Tạo bài tập"],
		],
		[
			"/grading/a-1",
			["Chấm bài"],
			["Học liệu", "Bài tập & chấm bài", "Chấm bài"],
		],
		["/schedule", ["Lịch dạy"], ["Lớp học", "Lịch dạy"]],
		["/profile", ["Hồ sơ"], ["Hồ sơ"]],
	])("names %s the way the menu does", (pathname, routeCrumbs, expected) => {
		expect(centerCrumbs(pathname, routeCrumbs)).toEqual(expected);
	});
});
