import {
	createTabsSignature,
	useScrollActiveTab,
} from "@teacher-os/ui/hooks/use-scroll-active-tab";
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

export interface TabItem {
	id: string;
	label: string;
	testId?: string;
	panelId?: string;
}

export interface TabsProps {
	tabs: TabItem[];
	active: string;
	onChange: (id: string) => void;
	ariaLabel?: string;
	idPrefix?: string;
	className?: string;
}

/** Tabs segmented v2 (design `Tabs`): track bg-muted, item active nổi
 * bg-background + shadow-sm. Giữ role tablist/tab + aria-selected. */
export function Tabs({
	tabs,
	active,
	onChange,
	ariaLabel,
	idPrefix,
	className,
}: TabsProps) {
	const { tablistRef, activeTabRef } = useScrollActiveTab(
		active,
		createTabsSignature(tabs),
	);

	function handleKeyDown(
		event: KeyboardEvent<HTMLButtonElement>,
		index: number,
	) {
		if (tabs.length === 0 || event.altKey || event.ctrlKey || event.metaKey) {
			return;
		}
		let nextIndex = -1;
		if (event.key === "ArrowRight") {
			nextIndex = (index + 1) % tabs.length;
		} else if (event.key === "ArrowLeft") {
			nextIndex = (index - 1 + tabs.length) % tabs.length;
		} else if (event.key === "Home") {
			nextIndex = 0;
		} else if (event.key === "End") {
			nextIndex = tabs.length - 1;
		}
		if (nextIndex < 0) return;
		const nextTab = tabs[nextIndex];
		if (!nextTab) return;
		event.preventDefault();
		onChange(nextTab.id);
		tablistRef.current
			?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
			[nextIndex]?.focus();
	}

	return (
		<div
			ref={tablistRef}
			role="tablist"
			aria-label={ariaLabel}
			className={cn(
				"no-scrollbar mb-6 inline-flex h-9 max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground",
				className,
			)}
		>
			{tabs.map((t, index) => (
				<button
					type="button"
					role="tab"
					key={t.id}
					id={idPrefix ? `${idPrefix}-tab-${t.id}` : undefined}
					ref={t.id === active ? activeTabRef : undefined}
					aria-selected={t.id === active}
					aria-controls={
						t.panelId ?? (idPrefix ? `${idPrefix}-panel-${t.id}` : undefined)
					}
					data-testid={t.testId}
					onClick={() => onChange(t.id)}
					onKeyDown={(event) => handleKeyDown(event, index)}
					className={cn(
						"inline-flex h-full items-center justify-center whitespace-nowrap rounded-md border border-transparent px-3 font-medium text-sm outline-none transition-[color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50",
						t.id === active
							? "bg-background text-foreground shadow-sm dark:border-input dark:bg-input-surface"
							: "hover:text-foreground",
					)}
				>
					{t.label}
				</button>
			))}
		</div>
	);
}
