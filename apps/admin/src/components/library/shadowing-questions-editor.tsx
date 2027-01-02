import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import {
	parseYoutubeId,
	readShadowingTiming,
} from "@teacher-os/api/lib/shadowing";
import { QUESTION_MAX_COUNT } from "@teacher-os/ui/components/assignments/editor/answer-key-grid";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input } from "@teacher-os/ui/components/web-kit/field";
import type { YoutubeEmbedController } from "@teacher-os/ui/lib/youtube-embed";
import { ArrowDown, ArrowUp, Play, Plus, Timer, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { ShadowingVideoPreview } from "./shadowing-video-preview";

const SHADOWING_MAX_LENGTH = 500;

function normalizeShadowingItem(
	item: Partial<AssignmentQuestion>,
): AssignmentQuestion {
	const translation =
		typeof item.translation === "string" && item.translation.trim().length > 0
			? item.translation
			: undefined;
	return {
		stem: item.stem ?? "",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		pin: null,
		...(translation !== undefined ? { translation } : {}),
		...(item.startMs !== undefined ? { startMs: item.startMs } : {}),
		...(item.endMs !== undefined ? { endMs: item.endMs } : {}),
	};
}

const UNKNOWN_LINK_MESSAGE =
	"Không nhận ra link YouTube. Dán link dạng youtube.com/watch?v=… hoặc youtu.be/….";

function timingProblem(item: AssignmentQuestion): string | undefined {
	if (item.startMs === undefined && item.endMs === undefined) return undefined;
	if (Number.isNaN(item.startMs) || Number.isNaN(item.endMs)) {
		return "Mốc phải là số giây, ví dụ 12.35.";
	}
	if (item.startMs === undefined) return "Câu này còn thiếu mốc bắt đầu.";
	if (item.endMs === undefined) return "Câu này còn thiếu mốc kết thúc.";
	return readShadowingTiming(item)
		? undefined
		: "Mốc kết thúc phải sau mốc bắt đầu.";
}

/** Lỗi link hoặc mốc phải sửa trước khi lưu; `null` khi không có. */
export function findShadowingMediaProblem(
	youtubeLink: string,
	questions: readonly AssignmentQuestion[],
): string | null {
	if (youtubeLink.trim() !== "" && !parseYoutubeId(youtubeLink)) {
		return UNKNOWN_LINK_MESSAGE;
	}
	for (const [index, item] of questions.entries()) {
		const problem = timingProblem(item);
		if (problem) return `Câu ${index + 1}: ${problem}`;
	}
	return null;
}

/**
 * Giây do admin gõ, nhận cả dấu phẩy. Ô trống là không có mốc; chữ không phải số
 * giây là `NaN` để việc lưu bị chặn thay vì lặng lẽ bỏ mốc.
 */
function parseSeconds(text: string): number | undefined {
	const normalized = text.trim().replace(",", ".");
	if (normalized === "") return undefined;
	if (!/^\d+(\.\d*)?$/.test(normalized)) return Number.NaN;
	return Math.round(Number(normalized) * 1000);
}

function SecondsField({
	id,
	label,
	valueMs,
	onChange,
	onCapture,
	captureDisabled = false,
}: {
	id: string;
	label: string;
	valueMs: number | undefined;
	onChange: (valueMs: number | undefined) => void;
	/** Có khi video đang mở để lấy mốc. */
	onCapture?: () => void;
	captureDisabled?: boolean;
}) {
	const shown =
		valueMs === undefined || Number.isNaN(valueMs)
			? ""
			: String(valueMs / 1000);
	// Giữ chữ đang gõ («2.») cho tới khi mốc đổi từ nơi khác.
	const [text, setText] = useState(shown);
	const value = Object.is(parseSeconds(text), valueMs) ? text : shown;
	const invalid = Number.isNaN(valueMs);
	return (
		<div className="flex min-w-52 flex-1 flex-wrap items-end gap-2">
			<div className="min-w-28 flex-1">
				<Field
					label={label}
					htmlFor={id}
					error={invalid ? "Nhập số giây, ví dụ 12.35." : undefined}
				>
					<Input
						id={id}
						inputMode="decimal"
						autoComplete="off"
						className="font-mono tabular-nums"
						value={value}
						placeholder="giây"
						onChange={(event) => {
							setText(event.target.value);
							onChange(parseSeconds(event.target.value));
						}}
					/>
				</Field>
			</div>
			{onCapture ? (
				<Button
					type="button"
					size="sm"
					variant="secondary"
					aria-label={`Lấy mốc hiện tại làm ${label.toLowerCase()}`}
					disabled={captureDisabled}
					onClick={onCapture}
				>
					<Timer aria-hidden="true" className="size-4" />
					Lấy mốc hiện tại
				</Button>
			) : null}
		</div>
	);
}

/** Tạo một câu shadowing trống chuẩn schema để khởi tạo hoặc chuyển dạng đề. */
export function emptyShadowingItem(): AssignmentQuestion {
	return normalizeShadowingItem({ stem: "" });
}

/** Chuẩn hoá toàn bộ danh sách câu hỏi về định dạng shadowing hợp lệ. */
export function normalizeShadowingQuestions(
	items: readonly AssignmentQuestion[],
): AssignmentQuestion[] {
	if (items.length === 0) return [emptyShadowingItem()];
	return items.map((item) => normalizeShadowingItem(item));
}

export function ShadowingQuestionsEditor({
	questions,
	onChange,
	showErrors = false,
	status = "draft",
	youtubeLink = "",
	onYoutubeLinkChange,
}: {
	questions: AssignmentQuestion[];
	onChange: (next: AssignmentQuestion[]) => void;
	showErrors?: boolean;
	status?: "draft" | "ready";
	youtubeLink?: string;
	onYoutubeLinkChange?: (next: string) => void;
}) {
	const linkId = useId();
	const playerRef = useRef<YoutubeEmbedController | null>(null);
	const [videoFailed, setVideoFailed] = useState(false);
	const [videoAttempt, setVideoAttempt] = useState(0);
	const videoId = parseYoutubeId(youtubeLink);
	const atMax = questions.length >= QUESTION_MAX_COUNT;
	const canRemove = questions.length > 1;

	function updateRow(
		index: number,
		patch: {
			stem?: string;
			translation?: string;
			startMs?: number | undefined;
			endMs?: number | undefined;
		},
	) {
		onChange(
			questions.map((item, idx) =>
				idx === index
					? normalizeShadowingItem({ ...item, ...patch })
					: normalizeShadowingItem(item),
			),
		);
	}

	function moveRow(index: number, delta: -1 | 1) {
		const target = index + delta;
		if (target < 0 || target >= questions.length) return;
		const next = questions.map((item) => normalizeShadowingItem(item));
		const current = next[index];
		const swapped = next[target];
		if (!current || !swapped) return;
		next[index] = swapped;
		next[target] = current;
		onChange(next);
	}

	function addRow() {
		if (atMax) return;
		onChange([
			...questions.map((item) => normalizeShadowingItem(item)),
			emptyShadowingItem(),
		]);
	}

	function removeRow(index: number) {
		if (!canRemove) return;
		onChange(
			questions
				.filter((_, idx) => idx !== index)
				.map((item) => normalizeShadowingItem(item)),
		);
	}

	function captureMark(index: number, mark: "startMs" | "endMs") {
		const now = playerRef.current?.currentMs() ?? null;
		if (now === null) return;
		updateRow(index, { [mark]: Math.max(0, Math.round(now)) });
	}

	const hasAnyStem = questions.some((q) => q.stem.trim().length > 0);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h3 className="font-medium text-sm">Danh sách câu Shadowing</h3>
					<p className="text-muted-foreground text-xs">
						Mỗi câu gồm lời thoại tiếng Anh để học viên đọc theo và bản dịch
						tiếng Việt tuỳ chọn ({questions.length}/{QUESTION_MAX_COUNT} câu).
					</p>
				</div>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					onClick={addRow}
					disabled={atMax}
				>
					<Plus aria-hidden="true" className="mr-1.5 size-4" />
					Thêm câu shadowing
				</Button>
			</div>

			{onYoutubeLinkChange ? (
				<Field
					label="Link video YouTube (tuỳ chọn)"
					htmlFor={linkId}
					help="Câu nào có đủ mốc bắt đầu và kết thúc thì học viên nghe giọng gốc của câu đó; câu không có mốc vẫn dùng giọng máy."
					error={
						youtubeLink.trim() !== "" && !videoId
							? UNKNOWN_LINK_MESSAGE
							: undefined
					}
				>
					<Input
						id={linkId}
						inputMode="url"
						autoComplete="off"
						value={youtubeLink}
						placeholder="https://www.youtube.com/watch?v=…"
						onChange={(event) => onYoutubeLinkChange(event.target.value)}
					/>
				</Field>
			) : null}
			{/* Ngang hàng với danh sách câu để video còn dính lại khi cuộn xuống. */}
			{onYoutubeLinkChange && videoId ? (
				<ShadowingVideoPreview
					key={`${videoId}-${videoAttempt}`}
					videoId={videoId}
					controllerRef={playerRef}
					onFailedChange={setVideoFailed}
					onRetry={() => setVideoAttempt((attempt) => attempt + 1)}
				/>
			) : null}

			{showErrors && !hasAnyStem && (
				<p role="alert" className="text-destructive text-xs">
					Cần ít nhất 1 câu shadowing có nội dung lời thoại.
				</p>
			)}

			<div className="flex flex-col gap-3">
				{questions.map((item, index) => {
					const num = index + 1;
					const stemError = showErrors
						? status === "ready" && item.stem.trim().length === 0
							? "Câu shadowing chưa có lời thoại."
							: item.stem.length > SHADOWING_MAX_LENGTH
								? `Lời thoại tối đa ${SHADOWING_MAX_LENGTH} ký tự.`
								: undefined
						: undefined;
					const timing = readShadowingTiming(item);
					const translationVal = item.translation ?? "";
					const translationError =
						showErrors && translationVal.length > SHADOWING_MAX_LENGTH
							? `Bản dịch tối đa ${SHADOWING_MAX_LENGTH} ký tự.`
							: undefined;

					return (
						<div
							key={index}
							className="flex flex-col gap-2.5 rounded-lg border bg-muted/30 p-3"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="font-mono font-semibold text-sm">
									Câu {num}
								</span>
								<div className="flex items-center gap-1">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Di chuyển câu ${num} lên`}
										disabled={index === 0}
										onClick={() => moveRow(index, -1)}
									>
										<ArrowUp aria-hidden="true" className="size-4" />
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Di chuyển câu ${num} xuống`}
										disabled={index === questions.length - 1}
										onClick={() => moveRow(index, 1)}
									>
										<ArrowDown aria-hidden="true" className="size-4" />
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Xoá câu ${num}`}
										disabled={!canRemove}
										onClick={() => removeRow(index)}
										className="text-destructive hover:text-destructive"
									>
										<Trash2 aria-hidden="true" className="size-4" />
									</Button>
								</div>
							</div>

							<Field
								label={`Lời thoại câu ${num}`}
								required={status === "ready"}
								htmlFor={`shadowing-stem-${index}`}
								error={stemError}
							>
								<Input
									id={`shadowing-stem-${index}`}
									value={item.stem}
									maxLength={SHADOWING_MAX_LENGTH}
									placeholder="Ví dụ: Good morning, how can I help you today?"
									onChange={(event) =>
										updateRow(index, { stem: event.target.value })
									}
								/>
							</Field>

							<Field
								label={`Dịch nghĩa tiếng Việt câu ${num} (tuỳ chọn)`}
								htmlFor={`shadowing-translation-${index}`}
								error={translationError}
							>
								<Input
									id={`shadowing-translation-${index}`}
									value={translationVal}
									maxLength={SHADOWING_MAX_LENGTH}
									placeholder="Ví dụ: Chào buổi sáng, hôm nay tôi có thể giúp gì cho bạn?"
									onChange={(event) =>
										updateRow(index, { translation: event.target.value })
									}
								/>
							</Field>

							{onYoutubeLinkChange ? (
								<div className="flex flex-col gap-2">
									<div className="flex flex-wrap items-end gap-3">
										<SecondsField
											id={`shadowing-start-${index}`}
											label={`Mốc bắt đầu câu ${num}`}
											valueMs={item.startMs}
											onChange={(startMs) => updateRow(index, { startMs })}
											onCapture={
												videoId
													? () => captureMark(index, "startMs")
													: undefined
											}
											captureDisabled={videoFailed}
										/>
										<SecondsField
											id={`shadowing-end-${index}`}
											label={`Mốc kết thúc câu ${num}`}
											valueMs={item.endMs}
											onChange={(endMs) => updateRow(index, { endMs })}
											onCapture={
												videoId ? () => captureMark(index, "endMs") : undefined
											}
											captureDisabled={videoFailed}
										/>
										{videoId ? (
											<Button
												type="button"
												size="sm"
												variant="secondary"
												aria-label={`Nghe thử đoạn câu ${num}`}
												disabled={!timing || videoFailed}
												onClick={() =>
													timing && playerRef.current?.playSegment(timing)
												}
											>
												<Play aria-hidden="true" className="size-4" />
												Nghe thử đoạn
											</Button>
										) : null}
									</div>
									{showErrors && timingProblem(item) ? (
										<p role="alert" className="text-destructive text-xs">
											{timingProblem(item)}
										</p>
									) : null}
								</div>
							) : null}
						</div>
					);
				})}
			</div>
		</div>
	);
}
