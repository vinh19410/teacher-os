import type { ReactNode } from "react";
import {
	SIMPLE_CLASS_TABS,
	type SimpleClassView,
	simpleTabOf,
} from "@/components/class-detail/simple/simple-class-view";
import { ViewSwitch } from "@/components/class-detail/view-switch";
import { Tabs } from "@/components/ui/tabs";

/** Khung 4 tab của trang lớp giao diện gọn. Nội dung từng khung nhìn do trang
 * lớp truyền vào, cùng component với giao diện đầy đủ. */
export function SimpleClassTabs({
	view,
	onViewChange,
	assignmentCount,
	panels,
}: {
	view: SimpleClassView;
	onViewChange: (view: SimpleClassView) => void;
	assignmentCount: number;
	panels: Record<SimpleClassView, () => ReactNode>;
}) {
	const activeTab = simpleTabOf(view);
	const tab =
		SIMPLE_CLASS_TABS.find((item) => item.id === activeTab) ??
		SIMPLE_CLASS_TABS[0];

	return (
		<>
			<Tabs
				tabs={SIMPLE_CLASS_TABS.map(({ id, label }) => ({ id, label }))}
				active={activeTab}
				ariaLabel="Nội dung lớp"
				onChange={(id) => {
					const next = SIMPLE_CLASS_TABS.find((item) => item.id === id);
					if (next) onViewChange(next.views[0].id);
				}}
			/>
			<div className="space-y-4">
				{tab && tab.views.length > 1 && (
					<ViewSwitch
						label={`Nội dung trong ${tab.label}`}
						options={tab.views.map((option) => ({
							...option,
							count: option.id === "assignments" ? assignmentCount : undefined,
						}))}
						active={view}
						onChange={onViewChange}
					/>
				)}
				{panels[view]()}
			</div>
		</>
	);
}
