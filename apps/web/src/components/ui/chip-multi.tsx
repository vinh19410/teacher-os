import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export interface ChipMultiOption<T extends string | number> {
	value: T;
	label: string;
}

export interface ChipMultiProps<T extends string | number>
	extends Omit<HTMLAttributes<HTMLFieldSetElement>, "onChange"> {
	options: ChipMultiOption<T>[];
	value: T[];
	onChange: (next: T[]) => void;
	className?: string;
	/** View-only: khóa toàn bộ chip, giữ giá trị hiển thị (aria-pressed nguyên vẹn). */
	disabled?: boolean;
	/** Ignored HTML prop injected by Field cloneElement; not valid on a fieldset. */
	required?: boolean;
}

/**
 * Multi-select chips. Unlike ChipFilter (label = value), each option carries
 * a wire value distinct from its display label, so payloads never send the
 * Vietnamese display string where an enum id is expected.
 */
export function ChipMulti<T extends string | number>({
	options,
	value,
	onChange,
	className,
	disabled,
	id,
	required: _required,
	"aria-required": _ariaRequired,
	"aria-invalid": ariaInvalid,
	"aria-labelledby": ariaLabelledBy,
	...rest
}: ChipMultiProps<T>) {
	function toggle(option: ChipMultiOption<T>) {
		onChange(
			value.includes(option.value)
				? value.filter((v) => v !== option.value)
				: [...value, option.value],
		);
	}

	return (
		<fieldset
			{...rest}
			id={id}
			aria-labelledby={ariaLabelledBy ?? (id ? `${id}-label` : undefined)}
			data-invalid={ariaInvalid ? "true" : undefined}
			className={cn("m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0", className)}
		>
			{options.map((option) => {
				const selected = value.includes(option.value);
				return (
					<button
						type="button"
						key={String(option.value)}
						aria-pressed={selected}
						disabled={disabled}
						onClick={() => toggle(option)}
						className={cn(
							"inline-flex items-center rounded-md border px-3 py-1.5 font-medium text-xs outline-none transition-[color,background-color,border-color,box-shadow]",
							"focus-visible:ring-[3px] focus-visible:ring-ring/50",
							"disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60",
							selected
								? "border-primary bg-primary text-primary-foreground"
								: "border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground dark:bg-input-surface dark:hover:bg-input-surface-hover",
						)}
					>
						{option.label}
					</button>
				);
			})}
		</fieldset>
	);
}
