import type {
	NavGroup,
	NavItem,
} from "@teacher-os/ui/components/app-shell/nav-group";
import { MessageSquareText, Plus, UserCheck } from "lucide-react";
import { TEACHER_NAV, teacherActiveKey } from "./sidebar";
import { TEACHER_ACCOUNT_ITEMS } from "./teacher-nav-simple";

const TEACHER_ITEMS: Record<string, NavItem> = Object.fromEntries(
	TEACHER_NAV.flatMap((group) => group.items).map((item) => [item.key, item]),
);

/** Mục của nav giáo viên; `key` và icon giữ chung, chỉ đổi phần truyền vào. */
function pick(
	key: string,
	change: Partial<Pick<NavItem, "label" | "href">> = {},
): NavItem {
	const item = TEACHER_ITEMS[key];
	if (!item) throw new Error(`Unknown nav item "${key}"`);
	return { ...item, ...change };
}

const HOME_GROUP = "Trung tâm";

/**
 * Menu khu chủ trung tâm, xếp theo việc của người điều hành: người và lớp, tuyển
 * sinh, học phí, học liệu, tin nhắn, khảo sát. Mọi nhóm luôn mở để không phải đi tìm. Bản
 * build này chỉ dựng cho chủ trung tâm nên không lọc theo quyền.
 */
export const CENTER_NAV: NavGroup[] = [
	{
		group: HOME_GROUP,
		items: [
			pick("dashboard"),
			pick("classes"),
			{ key: "people", label: "Giáo viên", icon: UserCheck, href: "/people" },
			pick("students"),
		],
	},
	{
		group: "Tuyển sinh",
		items: [pick("leads"), pick("placement-test"), pick("courses")],
	},
	{ group: "Học phí", items: [pick("tuition"), pick("debts")] },
	{
		group: "Học liệu",
		items: [
			pick("syllabus"),
			pick("materials"),
			pick("vocab"),
			// `/assignments` trần tự chọn khung nhìn; từ Học liệu thì mở kho đề.
			pick("assignments", {
				label: "Đề & bài tập",
				href: "/assignments?view=bank",
			}),
		],
	},
	{
		group: "Tin nhắn",
		items: [
			pick("templates"),
			pick("notifications", { label: "Nhật ký gửi tin" }),
		],
	},
	{
		group: "Phản hồi",
		items: [
			{
				key: "feedback",
				label: "Khảo sát học viên",
				icon: MessageSquareText,
				href: "/feedback",
			},
		],
	},
];

/** Trang không nằm trên menu, mở từ Tổng quan hoặc ⌘K, và mục được làm sáng. */
const PARENT_KEYS: Record<string, string> = {
	attendance: "dashboard",
	schedule: "classes",
	grading: "assignments",
	analytics: "assignments",
};

/** Nguồn nav của ⌘K: menu, các trang không nằm trên menu, rồi mục tài khoản. */
export const CENTER_SEARCH_NAV: NavGroup[] = [
	...CENTER_NAV,
	{
		group: "Việc dạy học",
		items: [
			{
				key: "create-class",
				label: "Lập lớp mới",
				icon: Plus,
				href: "/classes?action=create",
			},
			...Object.keys(PARENT_KEYS).map((key) => pick(key)),
		],
	},
	{ group: "Tài khoản", items: TEACHER_ACCOUNT_ITEMS },
];

export function centerActiveKey(pathname: string): string {
	const key = teacherActiveKey(pathname);
	return PARENT_KEYS[key] ?? key;
}

/**
 * Breadcrumb "nhóm › mục › chi tiết". Hai crumb đầu trùng nhãn trên menu;
 * `routeCrumbs` là crumb của giao diện giáo viên đầy đủ.
 */
export function centerCrumbs(
	pathname: string,
	routeCrumbs: string[],
): string[] {
	const pageKey = teacherActiveKey(pathname);
	const activeKey = centerActiveKey(pathname);
	const section = CENTER_NAV.find((group) =>
		group.items.some((item) => item.key === activeKey),
	);
	const item = section?.items.find(({ key }) => key === activeKey);
	if (!section || !item) return routeCrumbs;
	const detail =
		pageKey === activeKey
			? routeCrumbs.slice(1)
			: [TEACHER_ITEMS[pageKey]?.label ?? pageKey];
	return [
		...(section.group === HOME_GROUP ? [] : [section.group]),
		item.label,
		...detail,
	];
}
