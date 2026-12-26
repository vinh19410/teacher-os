import {
	ASSIGNMENT_WORD_BANK_ITEM_MAX,
	ASSIGNMENT_WORD_BANK_MAX,
	splitWordBankInput,
	tokenizeSpeakingChunk,
} from "@teacher-os/api/lib/speaking-word-bank";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Input } from "@teacher-os/ui/components/web-kit/field";
import { X } from "lucide-react";
import {
	type ClipboardEvent,
	type KeyboardEvent,
	useId,
	useState,
} from "react";

const MULTI_CHUNK_PASTE_RE = /[\r\n·•|;]/u;

export interface SpeakingWordBankEditorProps {
	value: string[];
	onChange: (next: string[]) => void;
	disabled?: boolean;
	error?: string;
	id?: string;
}

/**
 * Authoring editor for Speaking Word Bank chunks: supports Enter-to-add,
 * multi-chunk paste splitting (·, •, |, ;, newlines), per-chip deletion,
 * and strict item/count bounds aligned with API contracts.
 */
export function SpeakingWordBankEditor({
	value,
	onChange,
	disabled = false,
	error,
	id,
}: SpeakingWordBankEditorProps) {
	const [draft, setDraft] = useState("");
	const baseId = useId();
	const inputId = id ?? `${baseId}-input`;
	const helpId = `${baseId}-help`;
	const errorId = `${baseId}-error`;
	const atLimit = value.length >= ASSIGNMENT_WORD_BANK_MAX;

	function appendChunks(rawItems: string[]) {
		if (disabled || atLimit || rawItems.length === 0) return;
		const remaining = ASSIGNMENT_WORD_BANK_MAX - value.length;
		const nextItems: string[] = [];
		for (const item of rawItems) {
			if (nextItems.length >= remaining) break;
			const trimmed = item
				.trim()
				.slice(0, ASSIGNMENT_WORD_BANK_ITEM_MAX)
				.trim();
			if (trimmed.length > 0) {
				nextItems.push(trimmed);
			}
		}
		if (nextItems.length > 0) {
			onChange([...value, ...nextItems]);
		}
	}

	function handleAddSingle() {
		const trimmed = draft.trim();
		if (!trimmed || disabled || atLimit) return;
		const items = MULTI_CHUNK_PASTE_RE.test(trimmed)
			? splitWordBankInput(trimmed)
			: [trimmed];
		appendChunks(items);
		setDraft("");
	}

	function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
		event.preventDefault();
		handleAddSingle();
	}

	function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
		if (disabled || atLimit) return;
		const pasted = event.clipboardData?.getData("text") ?? "";
		if (!MULTI_CHUNK_PASTE_RE.test(pasted)) return;
		event.preventDefault();
		const parsed = splitWordBankInput(pasted);
		const prefix = draft.trim() ? [draft.trim()] : [];
		appendChunks([...prefix, ...parsed]);
		setDraft("");
	}

	function handleRemove(index: number) {
		if (disabled) return;
		onChange(value.filter((_, idx) => idx !== index));
	}

	const describedBy = error ? `${helpId} ${errorId}` : helpId;

	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<label
					htmlFor={inputId}
					className="font-medium text-foreground text-sm"
				>
					Word Bank — Chunks gợi ý{" "}
					<span className="font-normal text-muted-foreground">(tùy chọn)</span>
				</label>
				<span
					aria-hidden="true"
					className="text-muted-foreground text-xs tabular-nums dark:text-foreground/80"
				>
					{value.length}/{ASSIGNMENT_WORD_BANK_MAX} cụm
				</span>
			</div>

			<div className="flex gap-2">
				<Input
					id={inputId}
					type="text"
					value={draft}
					disabled={disabled || atLimit}
					placeholder={
						atLimit
							? `Đã đạt tối đa ${ASSIGNMENT_WORD_BANK_MAX} cụm`
							: "Ví dụ: come from + city/country (nhấn Enter hoặc dán danh sách)"
					}
					aria-describedby={describedBy}
					aria-invalid={Boolean(error)}
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={handleKeyDown}
					onPaste={handlePaste}
				/>
				<Button
					type="button"
					variant="outline"
					disabled={disabled || atLimit || !draft.trim()}
					onClick={handleAddSingle}
				>
					Thêm
				</Button>
			</div>

			<p id={helpId} className="text-muted-foreground text-xs">
				Học viên thấy các cụm này dạng thẻ nổi bật ở phần đầu bài. Có thể dán cả
				dòng ngăn cách bởi <span className="font-mono">·</span>,{" "}
				<span className="font-mono">|</span>,{" "}
				<span className="font-mono">;</span> hoặc xuống dòng (tối đa{" "}
				{ASSIGNMENT_WORD_BANK_MAX} cụm).
			</p>

			{value.length > 0 && (
				<ul
					data-testid="speaking-word-bank-editor-list"
					className="flex flex-wrap gap-2 rounded-lg border border-reading-highlight-border bg-warn-soft p-3"
				>
					{value.map((chunk, index) => (
						<li
							key={`${index}-${chunk}`}
							className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-reading-highlight-border bg-reading-highlight py-1 pr-1.5 pl-2.5 text-foreground text-sm leading-snug"
						>
							<span className="min-w-0 break-words">
								{tokenizeSpeakingChunk(chunk).map((token, tokenIdx) =>
									token.kind === "placeholder" ? (
										<span
											key={`${tokenIdx}-${token.text}`}
											className="font-normal text-muted-foreground italic dark:text-foreground/80"
										>
											{token.text}
										</span>
									) : (
										<span
											key={`${tokenIdx}-${token.text}`}
											className="font-semibold text-foreground"
										>
											{token.text}
										</span>
									),
								)}
							</span>
							<button
								type="button"
								disabled={disabled}
								aria-label={`Xóa chunk ${chunk}`}
								onClick={() => handleRemove(index)}
								className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 dark:text-foreground/80"
							>
								<X className="size-3.5" aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
			)}

			{error && (
				<p
					id={errorId}
					role="alert"
					className="font-medium text-danger text-xs"
				>
					{error}
				</p>
			)}
		</div>
	);
}
