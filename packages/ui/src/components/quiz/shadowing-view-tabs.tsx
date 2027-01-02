import { nextTabIndex } from "@teacher-os/ui/components/web-kit/card-tabs";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	BarChart3,
	BookOpen,
	type LucideIcon,
	MonitorPlay,
} from "lucide-react";
import { type KeyboardEvent, useRef } from "react";

export type ShadowingWorkspaceView = "watch" | "practice" | "summary";
/** `move`: mới đi qua bằng phím mũi tên, chưa chắc muốn mở. */
export type ShadowingTabSource = "pointer" | "press" | "move";

const TABS: readonly {
	view: ShadowingWorkspaceView;
	label: string;
	icon: LucideIcon;
}[] = [
	{ view: "watch", label: "Xem", icon: MonitorPlay },
	{ view: "practice", label: "Luyện từng câu", icon: BookOpen },
	{ view: "summary", label: "Tổng kết", icon: BarChart3 },
];

const MOVES = {
	ArrowRight: 1,
	ArrowLeft: -1,
	Home: "first",
	End: "last",
} as const;

export function ShadowingViewTabs({
	view,
	canWatch,
	onSelect,
}: {
	view: ShadowingWorkspaceView;
	canWatch: boolean;
	/** Cũng được gọi khi bấm lại tab đang mở. */
	onSelect: (view: ShadowingWorkspaceView, source: ShadowingTabSource) => void;
}) {
	const listRef = useRef<HTMLDivElement>(null);
	const tabs = canWatch ? TABS : TABS.filter((item) => item.view !== "watch");

	const handleKeyDown = (event: KeyboardEvent) => {
		const move = MOVES[event.key as keyof typeof MOVES];
		if (move === undefined) return;
		event.preventDefault();
		const index = nextTabIndex(
			tabs.length,
			tabs.findIndex((item) => item.view === view),
			move,
		);
		const next = tabs[index];
		if (!next) return;
		onSelect(next.view, "move");
		listRef.current
			?.querySelectorAll<HTMLButtonElement>("[role='tab']")
			[index]?.focus();
	};

	return (
		<div
			ref={listRef}
			role="tablist"
			aria-label="Chế độ xem bài shadowing"
			className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5"
		>
			{tabs.map(({ view: id, label, icon: Icon }) => {
				const selected = id === view;
				return (
					<button
						key={id}
						id={`shadowing-tab-${id}`}
						type="button"
						role="tab"
						aria-selected={selected}
						aria-controls={`shadowing-panel-${id}`}
						tabIndex={selected ? 0 : -1}
						onClick={(event) =>
							onSelect(id, event.detail > 0 ? "pointer" : "press")
						}
						onKeyDown={handleKeyDown}
						className={cn(
							"inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:px-3",
							selected
								? "bg-card text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						<Icon className="size-3.5" aria-hidden="true" />
						{label}
					</button>
				);
			})}
		</div>
	);
}
