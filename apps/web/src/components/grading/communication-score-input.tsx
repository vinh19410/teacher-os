import {
	COMMUNICATION_RUBRIC_MILESTONES,
	getCommunicationCriterionDescriptor,
} from "@teacher-os/api/lib/communication-rubric";
import type { GradableSkill } from "@teacher-os/api/lib/ielts-band";
import { useEffect, useState } from "react";
import { inputCls } from "@/components/ui/field";
import { cn } from "@/lib/cn";

/**
 * Ô nhập điểm 0–100 cho lớp Giao tiếp: thanh kéo bước 5 (tự chuyển bước 1 nếu
 * đang giữ số lẻ như 83), ô nhập số nguyên trực tiếp, dãy nút chọn nhanh mốc
 * Rubric (0/20/40/60/80/100) và mô tả Rubric FOU&FT sống ngay bên dưới.
 */
export function CommunicationScoreInput({
	id,
	skill,
	criterionKey,
	criterionLabel,
	value,
	onChange,
	disabled,
	className,
	...aria
}: {
	id?: string;
	skill: GradableSkill;
	criterionKey: string;
	criterionLabel?: string;
	value: number | null;
	onChange(value: number): void;
	disabled?: boolean;
	className?: string;
	"aria-describedby"?: string;
	"aria-invalid"?: boolean;
}) {
	const unset = value === null;
	const [draftText, setDraftText] = useState(() =>
		value === null ? "" : String(value),
	);

	useEffect(() => {
		setDraftText(value === null ? "" : String(value));
	}, [value]);

	const descriptor = getCommunicationCriterionDescriptor(
		skill,
		criterionKey,
		value,
	);
	const rangeStep = value !== null && value % 5 !== 0 ? 1 : 5;

	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center gap-3">
				<div className="min-w-0 flex-1">
					<input
						id={id}
						type="range"
						min={0}
						max={100}
						step={rangeStep}
						value={value ?? 50}
						aria-valuetext={unset ? "Chưa chấm" : `${value}/100`}
						data-unset={unset || undefined}
						disabled={disabled}
						onChange={(event) => {
							if (!disabled) {
								onChange(Math.round(Number(event.currentTarget.value)));
							}
						}}
						onPointerUp={(event) => {
							if (value === null && !disabled) {
								onChange(Math.round(Number(event.currentTarget.value)));
							}
						}}
						className={cn(
							"h-8 w-full cursor-pointer rounded-full transition-opacity duration-150 ease-[cubic-bezier(0.28,0,0.22,1)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
							unset && "opacity-40",
							disabled && "cursor-not-allowed opacity-50",
							className,
						)}
						{...aria}
					/>
					<div
						aria-hidden
						className="flex justify-between px-[7px] font-mono text-muted-foreground text-xs tabular-nums"
					>
						{COMMUNICATION_RUBRIC_MILESTONES.map((tick) => (
							<span key={tick}>{tick}</span>
						))}
					</div>
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<input
						id={id ? `${id}-number` : undefined}
						type="number"
						min={0}
						max={100}
						step={1}
						inputMode="numeric"
						aria-label={
							criterionLabel
								? `Nhập điểm ${criterionLabel} (0–100)`
								: "Nhập điểm (0–100)"
						}
						placeholder="—"
						value={draftText}
						disabled={disabled}
						onChange={(event) => {
							if (disabled) return;
							const raw = event.currentTarget.value;
							setDraftText(raw);
							const trimmed = raw.trim();
							if (trimmed === "" || !/^\d+$/.test(trimmed)) return;
							const parsed = Number(trimmed);
							if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 100) {
								onChange(parsed);
							}
						}}
						onBlur={() => {
							const trimmed = draftText.trim();
							if (trimmed !== "" && /^\d+$/.test(trimmed)) {
								const clamped = Math.min(100, Math.max(0, Number(trimmed)));
								setDraftText(String(clamped));
								if (clamped !== value && !disabled) {
									onChange(clamped);
								}
								return;
							}
							setDraftText(value === null ? "" : String(value));
						}}
						className={cn(
							inputCls,
							"h-9 w-16 px-2 text-right font-medium tabular-nums",
						)}
					/>
					<span className="font-mono text-muted-foreground text-xs">/100</span>
				</div>
			</div>

			<fieldset
				aria-label={
					criterionLabel
						? `Chọn nhanh mốc điểm Rubric cho ${criterionLabel}`
						: "Chọn nhanh mốc điểm Rubric"
				}
				className="m-0 flex flex-wrap gap-1.5 border-0 p-0"
			>
				{COMMUNICATION_RUBRIC_MILESTONES.map((milestone) => {
					const active = value === milestone;
					return (
						<button
							key={milestone}
							type="button"
							disabled={disabled}
							aria-pressed={active}
							data-testid={
								id ? `${id}-preset-${milestone}` : `preset-${milestone}`
							}
							onClick={() => {
								if (!disabled) onChange(milestone);
							}}
							className={cn(
								"inline-flex min-h-8 min-w-10 cursor-pointer items-center justify-center rounded-md border px-2.5 font-mono text-xs tabular-nums outline-none transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50",
								active
									? "border-primary bg-primary font-semibold text-primary-foreground"
									: "border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface dark:hover:bg-input-surface-hover",
							)}
						>
							{milestone}
						</button>
					);
				})}
			</fieldset>

			<div
				data-testid={id ? `${id}-rubric-desc` : undefined}
				className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed"
			>
				{descriptor ? (
					<p className="text-foreground">
						<span className="font-semibold">{descriptor.scoreLabel}:</span>{" "}
						<span className="text-muted-foreground">
							{descriptor.description}
						</span>
					</p>
				) : (
					<p className="text-muted-foreground">
						Chọn hoặc nhập điểm 0–100 để xem mô tả Rubric FOU&amp;FT.
					</p>
				)}
			</div>
		</div>
	);
}
