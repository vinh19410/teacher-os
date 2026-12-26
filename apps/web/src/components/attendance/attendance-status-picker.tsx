import {
	type AttendanceStatus,
	EXCUSED_SHIFT_QUOTA,
} from "@teacher-os/api/contracts";
import { type KeyboardEvent, useRef } from "react";
import { cn } from "@/lib/cn";

export interface AttendanceStatusOption {
	value: AttendanceStatus;
	label: string;
	activeClassName: string;
	description?: string;
}

export const ATTENDANCE_STATUS_OPTIONS: readonly AttendanceStatusOption[] = [
	{
		value: "present",
		label: "Có mặt",
		activeClassName:
			"border-success/40 bg-success/10 text-success dark:border-success/50",
	},
	{
		value: "late",
		label: "Đi muộn",
		activeClassName: "border-warn/40 bg-warn/10 text-warn dark:border-warn/50",
	},
	{
		value: "excused_shift",
		label: "Vắng dời buổi",
		description:
			"Vắng có phép và tự động thêm 1 buổi bù cuối khóa (tối đa 3 lần/khóa)",
		activeClassName:
			"border-primary/40 bg-primary/10 text-primary dark:border-primary/50",
	},
	{
		value: "unexcused",
		label: "Vắng không bù",
		description: "Trừ 1 buổi học trong gói, không tạo buổi bù",
		activeClassName:
			"border-destructive/40 bg-destructive/10 text-destructive dark:border-destructive/50",
	},
	{
		value: "excused",
		label: "Bảo lưu buổi",
		description:
			"Nghỉ có phép không trừ buổi, không tạo buổi bù và không tính hạn mức 3 lần",
		activeClassName:
			"border-transparent bg-secondary text-secondary-foreground",
	},
];

export interface AttendanceStatusPickerProps {
	value: AttendanceStatus | null;
	onChange: (value: AttendanceStatus) => void;
	ariaLabel: string;
	disabled?: boolean;
	excusedShiftUsed?: number;
	excusedShiftLimit?: number;
	firstRadioRef?: (el: HTMLButtonElement | null) => void;
}

export function AttendanceStatusPicker({
	value,
	onChange,
	ariaLabel,
	disabled = false,
	excusedShiftUsed,
	excusedShiftLimit = EXCUSED_SHIFT_QUOTA,
	firstRadioRef,
}: AttendanceStatusPickerProps) {
	const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

	const isOptionDisabled = (opt: AttendanceStatusOption): boolean => {
		if (disabled) return true;
		if (
			opt.value === "excused_shift" &&
			excusedShiftUsed !== undefined &&
			excusedShiftUsed >= excusedShiftLimit &&
			value !== "excused_shift"
		) {
			return true;
		}
		return false;
	};

	const handleKeyDown = (
		event: KeyboardEvent<HTMLButtonElement>,
		index: number,
	) => {
		if (disabled) return;
		const total = ATTENDANCE_STATUS_OPTIONS.length;
		let step = 0;

		if (event.key === "ArrowRight" || event.key === "ArrowDown") {
			step = 1;
		} else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
			step = -1;
		}
		if (step === 0) return;

		event.preventDefault();
		for (let offset = 1; offset <= total; offset += 1) {
			const candidateIndex = (index + step * offset + total * 2) % total;
			const candidate = ATTENDANCE_STATUS_OPTIONS[candidateIndex];
			if (candidate && !isOptionDisabled(candidate)) {
				onChange(candidate.value);
				buttonRefs.current[candidateIndex]?.focus();
				return;
			}
		}
	};

	const firstEnabledIndex = ATTENDANCE_STATUS_OPTIONS.findIndex(
		(opt) => !isOptionDisabled(opt),
	);

	return (
		// biome-ignore lint/a11y/useSemanticElements: custom pill radio group follows WAI-ARIA radiogroup + roving tabindex pattern
		<div
			role="radiogroup"
			aria-label={ariaLabel}
			className="flex flex-wrap items-center gap-1.5"
		>
			{ATTENDANCE_STATUS_OPTIONS.map((opt, index) => {
				const selected = value === opt.value;
				const optDisabled = isOptionDisabled(opt);
				const quotaExhausted =
					opt.value === "excused_shift" &&
					excusedShiftUsed !== undefined &&
					excusedShiftUsed >= excusedShiftLimit &&
					value !== "excused_shift";
				const isTabStop =
					!optDisabled &&
					(selected ||
						(value === null && index === Math.max(0, firstEnabledIndex)));
				const titleText = quotaExhausted
					? `Đã dùng hết hạn mức ${excusedShiftLimit}/${excusedShiftLimit} buổi vắng dời buổi`
					: opt.description;
				return (
					// biome-ignore lint/a11y/useSemanticElements: custom pill radio button follows WAI-ARIA radio + roving tabindex pattern
					<button
						key={opt.value}
						ref={(el) => {
							buttonRefs.current[index] = el;
							if (index === 0 && firstRadioRef) {
								firstRadioRef(el);
							}
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						disabled={optDisabled}
						title={titleText}
						tabIndex={optDisabled ? -1 : isTabStop ? 0 : -1}
						onClick={() => onChange(opt.value)}
						onKeyDown={(e) => handleKeyDown(e, index)}
						className={cn(
							"inline-flex min-h-11 items-center justify-center rounded-md border px-2.5 py-1.5 font-medium text-xs outline-none transition-colors lg:min-h-8",
							"focus-visible:ring-[3px] focus-visible:ring-ring/50",
							"disabled:pointer-events-none disabled:opacity-50",
							selected
								? opt.activeClassName
								: "border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground",
						)}
					>
						<span>{opt.label}</span>
						{opt.value === "excused_shift" &&
							excusedShiftUsed !== undefined && (
								<span
									aria-hidden="true"
									className="ml-1 text-[11px] tabular-nums opacity-80"
								>
									({excusedShiftUsed}/{excusedShiftLimit})
								</span>
							)}
					</button>
				);
			})}
		</div>
	);
}
