import {
	DUE_PRESET_OPTIONS,
	type DuePresetId,
} from "@/lib/assignment-due-presets";
import { cn } from "@/lib/cn";

export function DuePresetChips({
	active,
	sessionAvailable,
	disabled,
	onSelect,
}: {
	active: DuePresetId | null;
	sessionAvailable: boolean;
	disabled?: boolean;
	onSelect: (preset: DuePresetId) => void;
}) {
	return (
		<fieldset
			aria-label="Chọn nhanh hạn nộp"
			className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
		>
			{DUE_PRESET_OPTIONS.map((option) => {
				const unavailable = option.id === "session" && !sessionAvailable;
				const pressed = active === option.id;
				return (
					<button
						key={option.id}
						type="button"
						aria-pressed={pressed}
						disabled={disabled || unavailable}
						title={
							unavailable
								? "Chọn lớp có lịch học để lấy giờ cuối buổi."
								: undefined
						}
						onClick={() => onSelect(option.id)}
						className={cn(
							"inline-flex min-h-8 items-center rounded-md border px-3 py-1 font-medium text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
							"disabled:cursor-not-allowed disabled:opacity-50",
							pressed
								? "border-primary bg-primary text-primary-foreground"
								: "border-input bg-background text-foreground hover:bg-accent",
						)}
					>
						{option.label}
					</button>
				);
			})}
		</fieldset>
	);
}
