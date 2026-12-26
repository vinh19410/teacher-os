import { cn } from "@/lib/cn";

/** Công tắc phân đoạn chọn khung nhìn con bên trong một tab của trang lớp. */
export function ViewSwitch<T extends string>({
	label,
	options,
	active,
	onChange,
}: {
	label: string;
	options: readonly { id: T; label: string; count?: number }[];
	active: T;
	onChange: (id: T) => void;
}) {
	return (
		<fieldset
			aria-label={label}
			className="inline-flex max-w-full flex-wrap rounded-md bg-muted p-1"
		>
			{options.map((option) => (
				<button
					key={option.id}
					type="button"
					aria-pressed={active === option.id}
					onClick={() => onChange(option.id)}
					className={cn(
						"rounded-sm px-3 py-1.5 font-medium text-sm transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
						active === option.id
							? "bg-background text-foreground shadow-sm"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{option.label}
					{option.count !== undefined && option.count > 0 && (
						<span aria-hidden="true" className="ml-1 tabular-nums">
							({option.count})
						</span>
					)}
				</button>
			))}
		</fieldset>
	);
}
