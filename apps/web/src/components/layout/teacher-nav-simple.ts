import type { KernelViewer } from "@teacher-os/api/contracts";
import type {
	NavGroup,
	NavItem,
} from "@teacher-os/ui/components/app-shell/nav-group";
import {
	BookOpen,
	BriefcaseBusiness,
	CalendarDays,
	ClipboardList,
	Plus,
	School,
	Sun,
	Users,
} from "lucide-react";
import { TEACHER_NAV, teacherActiveKey, teacherNavForViewer } from "./sidebar";

/** Năm mục giáo viên dùng hằng ngày — key trùng TEACHER_NAV. */
const PRIMARY_ITEMS: NavItem[] = [
	{ key: "dashboard", label: "Hôm nay", icon: Sun, href: "/dashboard" },
	{
		key: "schedule",
		label: "Lịch dạy",
		icon: CalendarDays,
		href: "/schedule",
	},
	{ key: "classes", label: "Lớp học", icon: School, href: "/classes" },
	{ key: "students", label: "Học viên", icon: Users, href: "/students" },
	{
		key: "assignments",
		label: "Bài tập & chấm bài",
		icon: ClipboardList,
		href: "/assignments",
	},
];

const CREATE_CLASS_ITEM: NavItem = {
	key: "create-class",
	label: "Lập lớp mới",
	icon: Plus,
	href: "/classes?action=create",
};

const PRIMARY_KEYS: Record<string, true> = Object.fromEntries(
	PRIMARY_ITEMS.map((item) => [item.key, true] as const),
);

/** Mục thuộc menu tài khoản ở chân sidebar thay vì nằm trong nav. */
const ACCOUNT_KEYS: Record<string, true> = { profile: true, changelog: true };

/** Kho nội dung giáo viên đứng lớp mở trực tiếp; các kho khác nằm trong Bài tập. */
const CONTENT_KEYS: Record<string, true> = {
	syllabus: true,
	materials: true,
	vocab: true,
};

const CLASSIC_ITEMS = TEACHER_NAV.flatMap((group) => group.items);

export const TEACHER_ACCOUNT_ITEMS: NavItem[] = CLASSIC_ITEMS.filter(
	(item) => ACCOUNT_KEYS[item.key],
);

/**
 * Nav gọn: năm mục chính cộng nhóm "Quản lý" đóng sẵn. Nhóm lấy phần còn lại
 * của nav đầy đủ, nên mục mới thêm vào TEACHER_NAV và mục bị ẩn theo quyền tài
 * chính tự đúng ở đây. `class_teacher` không quản lý trung tâm: thay nhóm đó là
 * nhóm "Học liệu" gồm các kho nội dung họ đọc, nhân bản và sửa phần của mình.
 */
export function simpleTeacherNav(viewer?: KernelViewer): NavGroup[] {
	const primary: NavGroup = { group: "Giảng dạy", items: PRIMARY_ITEMS };
	if (viewer?.role === "class_teacher") {
		return [
			primary,
			{
				group: "Học liệu",
				icon: BookOpen,
				collapsible: true,
				items: CLASSIC_ITEMS.filter((item) => CONTENT_KEYS[item.key]),
			},
		];
	}
	const rest = teacherNavForViewer(viewer?.canAccessFinance ?? true)
		.flatMap((group) => group.items)
		.filter((item) => !PRIMARY_KEYS[item.key] && !ACCOUNT_KEYS[item.key]);
	return [
		primary,
		{
			group: "Quản lý",
			icon: BriefcaseBusiness,
			collapsible: true,
			items: [CREATE_CLASS_ITEM, ...rest],
		},
	];
}

/** Nguồn nav của ⌘K: như sidebar, cộng các mục đã chuyển vào menu tài khoản. */
export function simpleTeacherSearchNav(viewer?: KernelViewer): NavGroup[] {
	return [
		...simpleTeacherNav(viewer),
		{ group: "Tài khoản", items: TEACHER_ACCOUNT_ITEMS },
	];
}

/** Trang con của một trong năm mục chính dù có route và mục nav riêng. */
const PRIMARY_KEY_BY_CLASSIC_KEY: Record<string, string> = {
	attendance: "dashboard",
	grading: "assignments",
	analytics: "assignments",
};

export function simpleTeacherActiveKey(pathname: string): string {
	const key = teacherActiveKey(pathname);
	return PRIMARY_KEY_BY_CLASSIC_KEY[key] ?? key;
}

/**
 * Breadcrumb "mục › chi tiết" của chế độ gọn. Crumb đầu luôn trùng nhãn mục
 * đang sáng trên menu; `routeCrumbs` là crumb của giao diện đầy đủ.
 */
export function simpleTeacherCrumbs(
	pathname: string,
	routeCrumbs: string[],
): string[] {
	const classicKey = teacherActiveKey(pathname);
	const activeKey = simpleTeacherActiveKey(pathname);
	const classicLabel = CLASSIC_ITEMS.find(
		(item) => item.key === classicKey,
	)?.label;
	const section = PRIMARY_ITEMS.find((item) => item.key === activeKey)?.label;
	if (!section) {
		if (routeCrumbs.length > 0) return routeCrumbs;
		return classicLabel ? [classicLabel] : [];
	}
	if (classicKey === activeKey) return [section, ...routeCrumbs.slice(1)];
	return classicLabel ? [section, classicLabel] : [section];
}
