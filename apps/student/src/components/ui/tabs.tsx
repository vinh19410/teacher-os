import {
	createTabsSignature,
	useScrollActiveTab,
} from "@teacher-os/ui/hooks/use-scroll-active-tab";
import { cn } from "@/lib/cn";

export interface TabsProps {
	tabs: readonly { id: string; label: string }[];
	active: string;
	onChange: (id: string) => void;
	ariaLabel?: string;
	testIdPrefix?: string;
	disabled?: boolean;
	className?: string;
}

/**
 * Tabs segmented v2 (design `Tabs`): track `bg-muted`, item active nổi
 * `bg-background shadow-sm`. Giữ `role="tablist"` / `role="tab"` + `aria-selected`.
 */
export function Tabs({
	tabs,
	active,
	onChange,
	ariaLabel,
	testIdPrefix,
	disabled,
	className,
}: TabsProps) {
	const { tablistRef, activeTabRef } = useScrollActiveTab(
		active,
		createTabsSignature(tabs),
	);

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
			{tabs.map((t) => (
				<button
					type="button"
					role="tab"
					key={t.id}
					ref={t.id === active ? activeTabRef : undefined}
					aria-selected={t.id === active}
					disabled={disabled}
					data-testid={testIdPrefix ? `${testIdPrefix}-${t.id}` : undefined}
					onClick={() => onChange(t.id)}
					className={cn(
						"inline-flex h-full shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-transparent px-3 font-medium text-sm outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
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
