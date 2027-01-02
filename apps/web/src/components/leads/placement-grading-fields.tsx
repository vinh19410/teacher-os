import { formatBand, isBandStep } from "@teacher-os/api/lib/ielts-band";
import {
	PLACEMENT_CRITERION_COMMENT_MAX,
	type PlacementErrorCategory,
	type PlacementErrorSkill,
} from "@teacher-os/api/placement-test-contracts";
import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BandSlider } from "@/components/grading/band-slider";
import { inputCls, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import {
	type PlacementErrorCategoryStyle,
	placementErrorStyle,
} from "./placement-error-utils";

/** Huy hiệu band của khối kỹ năng: mực đặc khi đã có điểm, viền nhạt khi chưa chấm. */
export function PlacementBandBadge({
	done,
	testId,
	children,
}: {
	done: boolean;
	testId: string;
	children: ReactNode;
}) {
	return (
		<span
			data-testid={testId}
			className={cn(
				"inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-medium text-xs tabular-nums",
				done
					? "border-primary bg-primary text-primary-foreground"
					: "border-border bg-card text-muted-foreground",
			)}
		>
			{children}
		</span>
	);
}

type CriterionCommentProps = {
	id: string;
	testId: string;
	/** testid của nút "Thêm nhận xét" mở textarea khi đang thu gọn. */
	addTestId: string;
	value: string;
	onChange: (next: string) => void;
	maxLength: number;
};

/**
 * Một trường nhập band IELTS (0–9, bước 0.5) kết hợp `<BandSlider>` và ô nhập số
 * đồng bộ hai chiều. Cho phép trống (`null`), commit giá trị hợp lệ ngay khi gõ
 * và chuẩn hóa/hoàn nguyên giá trị không hợp lệ khi blur. Nhận xét tùy chọn
 * thu gọn sau nút "Thêm nhận xét"; textarea chỉ đóng sau khi blur còn rỗng và
 * cú click/phím đang dở kết thúc (không nhảy layout giữa mousedown–mouseup).
 */
function IeltsBandField({
	label,
	desc,
	value,
	onChange,
	sliderId,
	inputTestId,
	fieldTestId,
	criterionKey,
	criterionStyle,
	commentProps,
	highlight = false,
}: {
	label: string;
	desc?: string;
	value: number | null;
	onChange: (next: number | null) => void;
	sliderId: string;
	inputTestId: string;
	fieldTestId?: string;
	criterionKey?: string;
	criterionStyle?: PlacementErrorCategoryStyle;
	commentProps?: CriterionCommentProps;
	highlight?: boolean;
}) {
	const [draft, setDraft] = useState(() =>
		value === null ? "" : formatBand(value),
	);
	const focusedRef = useRef(false);

	useEffect(() => {
		if (!focusedRef.current) {
			setDraft(value === null ? "" : formatBand(value));
		}
	}, [value]);

	const hasComment = commentProps
		? commentProps.value.trim().length > 0
		: false;
	// Trạng thái mở tách khỏi nội dung: xoá chữ của nhận xét đã lưu không làm
	// textarea biến mất giữa lúc gõ.
	const [open, setOpen] = useState(() => hasComment);
	const [closePending, setClosePending] = useState(false);
	const openedByClickRef = useRef(false);
	const commentId = commentProps?.id;
	const commentOpen = Boolean(commentProps) && (hasComment || open);

	useEffect(() => {
		if (!closePending) return;
		const close = () => {
			setOpen(false);
			setClosePending(false);
		};
		window.addEventListener("pointerup", close, { once: true });
		window.addEventListener("keydown", close, { once: true });
		return () => {
			window.removeEventListener("pointerup", close);
			window.removeEventListener("keydown", close);
		};
	}, [closePending]);

	useEffect(() => {
		if (!commentOpen || !commentId || !openedByClickRef.current) return;
		openedByClickRef.current = false;
		document.getElementById(commentId)?.focus();
	}, [commentOpen, commentId]);

	return (
		<div
			data-criterion-key={criterionKey}
			data-testid={fieldTestId}
			className={cn(
				highlight
					? "flex flex-col gap-1.5 rounded-md border border-primary/30 bg-muted px-3 py-2.5"
					: "flex flex-col gap-1.5 rounded-md border border-border bg-muted/50 px-3 py-2",
				criterionStyle?.borderLeftCls,
			)}
		>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<label
					htmlFor={sliderId}
					className="inline-flex items-center gap-1.5 font-medium text-foreground text-xs"
				>
					{criterionStyle && (
						<span
							aria-hidden="true"
							className={cn(
								"inline-block size-2.5 shrink-0 rounded-full",
								criterionStyle.dotCls,
							)}
						/>
					)}
					<span>{label}</span>
				</label>
				{desc && <span className="text-muted-foreground text-xs">{desc}</span>}
			</div>
			<div className="flex items-center gap-3">
				<div className="min-w-0 flex-1">
					<BandSlider
						id={sliderId}
						value={value}
						hideValue
						className={criterionStyle?.sliderAccentCls}
						onChange={(band) => onChange(band)}
					/>
				</div>
				<input
					type="number"
					min={0}
					max={9}
					step={0.5}
					placeholder="—"
					aria-label={`${label} (điểm IELTS)`}
					data-testid={inputTestId}
					value={draft}
					onFocus={() => {
						focusedRef.current = true;
					}}
					onChange={(e) => {
						const raw = e.target.value;
						setDraft(raw);
						if (raw.trim() === "") {
							onChange(null);
							return;
						}
						const parsed = Number(raw);
						if (isBandStep(parsed)) {
							onChange(parsed);
						}
					}}
					onBlur={() => {
						focusedRef.current = false;
						const trimmed = draft.trim();
						if (trimmed === "") {
							setDraft("");
							if (value !== null) onChange(null);
							return;
						}
						const parsed = Number(trimmed);
						if (!Number.isFinite(parsed)) {
							setDraft(value === null ? "" : formatBand(value));
							return;
						}
						const snapped =
							Math.round(Math.min(9, Math.max(0, parsed)) * 2) / 2;
						setDraft(formatBand(snapped));
						if (snapped !== value) {
							onChange(snapped);
						}
					}}
					className={cn(
						inputCls,
						"w-20 shrink-0 text-right font-mono tabular-nums",
					)}
				/>
			</div>
			{commentProps && !commentOpen && (
				<button
					type="button"
					data-testid={commentProps.addTestId}
					aria-controls={commentProps.id}
					aria-expanded="false"
					onClick={() => {
						openedByClickRef.current = true;
						setOpen(true);
					}}
					className="inline-flex min-h-8 items-center gap-1 self-start rounded-md px-1.5 text-muted-foreground text-xs transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<Plus aria-hidden="true" className="size-3.5" />
					<span>Thêm nhận xét</span>
					<span className="sr-only"> cho {label}</span>
				</button>
			)}
			{commentOpen && commentProps && (
				<Textarea
					id={commentProps.id}
					data-testid={commentProps.testId}
					rows={2}
					maxLength={commentProps.maxLength}
					aria-label={`Nhận xét cho ${label}`}
					placeholder={`Nhận xét cho ${label} (tuỳ chọn)…`}
					value={commentProps.value}
					onChange={(e) => commentProps.onChange(e.target.value)}
					onFocus={() => setClosePending(false)}
					onBlur={() => {
						if (!commentProps.value.trim()) setClosePending(true);
					}}
					className="h-auto min-h-14 bg-background py-1.5 dark:bg-input-surface"
				/>
			)}
		</div>
	);
}

/** Khối nhập 4 tiêu chí IELTS (kèm nhận xét tùy chọn) + điểm tổng IELTS cho Writing hoặc Speaking. */
function IeltsSkillGradingSection({
	skill,
	criteria,
	rubric,
	criterionComments,
	overall,
	overallLabel,
	onCriterionChange,
	onCriterionCommentChange,
	onOverallChange,
}: {
	skill: PlacementErrorSkill;
	criteria: readonly {
		readonly key: PlacementErrorCategory;
		readonly label: string;
		readonly desc: string;
	}[];
	rubric: Record<string, number | null>;
	criterionComments: Record<string, string>;
	overall: number | null;
	overallLabel: string;
	onCriterionChange: (key: string, next: number | null) => void;
	onCriterionCommentChange: (key: string, next: string) => void;
	onOverallChange: (next: number | null) => void;
}) {
	const filled = criteria.filter((item) => rubric[item.key] != null).length;
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between text-xs">
				<span className="font-semibold text-foreground">Tiêu chí IELTS</span>
				<span
					data-testid={`placement-${skill}-rubric-filled`}
					className="text-muted-foreground tabular-nums"
				>
					{`Đã nhập ${filled}/${criteria.length}`}
				</span>
			</div>
			<div className="flex flex-col gap-1.5">
				{criteria.map((item) => {
					const style = placementErrorStyle(item.key, skill);
					const criterionId = `${skill}-${item.key}`;
					return (
						<IeltsBandField
							key={item.key}
							label={item.label}
							desc={item.desc}
							value={rubric[item.key] ?? null}
							sliderId={`${criterionId}-slider`}
							inputTestId={`${criterionId}-input`}
							fieldTestId={`${criterionId}-field`}
							criterionKey={item.key}
							criterionStyle={style}
							commentProps={{
								id: `${criterionId}-comment`,
								testId: `${criterionId}-comment`,
								addTestId: `${criterionId}-add-comment`,
								value: criterionComments[item.key] ?? "",
								onChange: (next) => onCriterionCommentChange(item.key, next),
								maxLength: PLACEMENT_CRITERION_COMMENT_MAX,
							}}
							onChange={(next) => onCriterionChange(item.key, next)}
						/>
					);
				})}
				<IeltsBandField
					label={overallLabel}
					desc="Tự động tính khi đủ 4 tiêu chí · có thể chỉnh tay"
					value={overall}
					sliderId={`${skill}-overall-slider`}
					inputTestId={`${skill}-overall-input`}
					highlight
					onChange={onOverallChange}
				/>
			</div>
		</div>
	);
}

export { IeltsSkillGradingSection };
