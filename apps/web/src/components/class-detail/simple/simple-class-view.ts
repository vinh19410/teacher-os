import type { ClassTabParam } from "@/components/class-detail/class-detail-tabs";

export type SimpleClassTab = "sessions" | "homework" | "students" | "library";

/** Khung nhìn con đang mở trong một tab của trang lớp giao diện gọn. */
export type SimpleClassView =
	| "sessions"
	| "curriculum"
	| "assignments"
	| "study-pack"
	| "stats"
	| "students"
	| "materials"
	| "vocab";

export const SIMPLE_CLASS_TABS: readonly {
	id: SimpleClassTab;
	label: string;
	/** Khung nhìn đầu tiên là khung mở ra khi bấm vào tab. */
	views: readonly [
		{ id: SimpleClassView; label: string },
		...{ id: SimpleClassView; label: string }[],
	];
}[] = [
	{
		id: "sessions",
		label: "Buổi học",
		views: [
			{ id: "sessions", label: "Theo buổi" },
			{ id: "curriculum", label: "Giáo trình" },
		],
	},
	{
		id: "homework",
		label: "Bài tập",
		views: [
			{ id: "assignments", label: "Tất cả bài giao" },
			{ id: "study-pack", label: "Self Study Plan" },
			{ id: "stats", label: "Thống kê dạng bài" },
		],
	},
	{
		id: "students",
		label: "Học viên",
		views: [{ id: "students", label: "Học viên" }],
	},
	{
		id: "library",
		label: "Học liệu",
		views: [
			{ id: "materials", label: "Tài liệu chung" },
			{ id: "vocab", label: "Từ vựng" },
		],
	},
];

const VIEW_BY_TAB_PARAM: Record<ClassTabParam, SimpleClassView> = {
	sessions: "sessions",
	"sessions-practice": "sessions",
	curriculum: "curriculum",
	assignments: "assignments",
	"study-pack": "study-pack",
	stats: "stats",
	roster: "students",
	notes: "students",
	materials: "materials",
	vocab: "vocab",
};

/** Mọi giá trị `?tab=` đang lưu hành mở đúng nội dung của nó; URL giữ nguyên. */
export function simpleViewOf(tab: ClassTabParam | undefined): SimpleClassView {
	return tab ? VIEW_BY_TAB_PARAM[tab] : "sessions";
}

/**
 * Giá trị `?tab=` ghi ra khi chọn một khung nhìn. Dùng lại các giá trị sẵn có
 * để link vẫn đúng khi giáo viên quay về giao diện đầy đủ.
 */
export function tabParamOf(view: SimpleClassView): ClassTabParam | undefined {
	if (view === "sessions") return undefined;
	return view === "students" ? "roster" : view;
}

export function simpleTabOf(view: SimpleClassView): SimpleClassTab {
	return (
		SIMPLE_CLASS_TABS.find((tab) => tab.views.some((v) => v.id === view))?.id ??
		"sessions"
	);
}
