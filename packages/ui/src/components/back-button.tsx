import { cn } from "@teacher-os/ui/lib/utils";
import { ArrowLeft } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type BackButtonSize = "default" | "compact";

const BASE_CLASSES =
	"group/back inline-flex w-fit max-w-full shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md border border-input bg-background font-medium text-foreground text-sm shadow-xs outline-none transition-[color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-standard)] hover:bg-accent hover:text-accent-foreground active:bg-accent/80 focus-visible:shadow-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50 dark:bg-input-surface dark:hover:bg-input-surface-hover";

const SIZE_CLASSES: Record<BackButtonSize, string> = {
	default: "min-h-11 px-4 py-2 gap-2 sm:min-h-10",
	compact: "min-h-10 px-3 py-1.5 gap-1.5 sm:min-h-9",
};

export interface BackButtonProps
	extends ButtonHTMLAttributes<HTMLButtonElement> {
	size?: BackButtonSize;
	children: ReactNode;
	ref?: Ref<HTMLButtonElement>;
}

/** Class utility for shared back-navigation links and buttons. */
export function backButtonVariants({
	size = "default",
	className,
}: {
	size?: BackButtonSize;
	className?: string;
} = {}): string {
	return cn(BASE_CLASSES, SIZE_CLASSES[size], className);
}

/** Decorative left arrow icon paired with BackButton or backButtonVariants links. */
export function BackButtonIcon({ className }: { className?: string }) {
	return (
		<ArrowLeft
			aria-hidden="true"
			className={cn(
				"size-4 shrink-0 transition-transform duration-150 ease-[var(--ease-standard)] group-hover/back:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/back:translate-x-0",
				className,
			)}
		/>
	);
}

/** Outlined back button with 44px mobile touch target and clean accessible name. */
export function BackButton({
	size = "default",
	className,
	type = "button",
	ref,
	children,
	...props
}: BackButtonProps) {
	return (
		<button
			type={type}
			ref={ref}
			className={backButtonVariants({ size, className })}
			{...props}
		>
			<BackButtonIcon />
			{children}
		</button>
	);
}
