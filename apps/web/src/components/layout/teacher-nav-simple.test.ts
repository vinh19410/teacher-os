import { describe, expect, it } from "vitest";
import { TEACHER_NAV } from "./sidebar";
import {
	simpleTeacherActiveKey,
	simpleTeacherCrumbs,
	simpleTeacherNav,
	TEACHER_ACCOUNT_ITEMS,
} from "./teacher-nav-simple";

const FINANCE_KEYS = ["tuition", "debts", "leads", "placement-test", "courses"];

const managedKeys = (viewer?: Parameters<typeof simpleTeacherNav>[0]) =>
	simpleTeacherNav(viewer)[1]?.items.map((item) => item.key);

describe("simpleTeacherNav", () => {
	it("lists the five main items in order", () => {
		const [primary] = simpleTeacherNav();
		expect(primary?.collapsible).toBeUndefined();
		expect(primary?.items.map((item) => [item.label, item.href])).toEqual([
			["Hôm nay", "/dashboard"],
			["Lịch dạy", "/schedule"],
			["Lớp học", "/classes"],
			["Học viên", "/students"],
			["Bài tập & chấm bài", "/assignments"],
		]);
	});

	it("places every full-menu item exactly once across the menu and account items", () => {
		const keys = [
			...simpleTeacherNav({ role: "teacher", canAccessFinance: true }).flatMap(
				(group) => group.items.map((item) => item.key),
			),
			...TEACHER_ACCOUNT_ITEMS.map((item) => item.key),
		];
		const classic = TEACHER_NAV.flatMap((group) =>
			group.items.map((item) => item.key),
		);
		expect([...keys].sort()).toEqual([...classic, "create-class"].sort());
	});

	it("keeps finance items hidden without finance access", () => {
		const allowed = managedKeys({ role: "teacher", canAccessFinance: true });
		const denied = managedKeys({ role: "ta", canAccessFinance: false });
		expect(allowed).toEqual(expect.arrayContaining(FINANCE_KEYS));
		expect(denied?.filter((key) => FINANCE_KEYS.includes(key))).toEqual([]);
		expect(denied).toContain("create-class");
	});

	it("gives a class teacher the teaching content instead of the management group", () => {
		const groups = simpleTeacherNav({
			role: "class_teacher",
			canAccessFinance: false,
		});
		expect(groups.map((group) => group.group)).toEqual([
			"Giảng dạy",
			"Học liệu",
		]);
		expect(groups[1]?.items.map((item) => item.href)).toEqual([
			"/syllabus",
			"/materials",
			"/vocab",
		]);
	});
});

describe("simpleTeacherActiveKey", () => {
	it("maps the separate work pages to their main item and leaves the rest", () => {
		expect(simpleTeacherActiveKey("/grading/a-1")).toBe("assignments");
		expect(simpleTeacherActiveKey("/teacher/analytics")).toBe("assignments");
		expect(simpleTeacherActiveKey("/attendance")).toBe("dashboard");
		expect(simpleTeacherActiveKey("/dashboard")).toBe("dashboard");
		expect(simpleTeacherActiveKey("/tuition")).toBe("tuition");
		expect(simpleTeacherActiveKey("/login")).toBe("");
	});
});

describe("simpleTeacherCrumbs", () => {
	it("keeps the detail crumb under the renamed main item", () => {
		expect(
			simpleTeacherCrumbs("/assignments/new", ["Bài tập", "Tạo bài tập"]),
		).toEqual(["Bài tập & chấm bài", "Tạo bài tập"]);
		expect(simpleTeacherCrumbs("/dashboard", ["Tổng quan"])).toEqual([
			"Hôm nay",
		]);
	});

	it("falls back to the menu label when a management route has no crumb", () => {
		expect(simpleTeacherCrumbs("/materials", [])).toEqual(["Tài liệu"]);
		expect(
			simpleTeacherCrumbs("/vocab/groups/g-1", ["Từ vựng", "Nhóm bộ từ"]),
		).toEqual(["Từ vựng", "Nhóm bộ từ"]);
		expect(simpleTeacherCrumbs("/unknown", [])).toEqual([]);
	});
});
