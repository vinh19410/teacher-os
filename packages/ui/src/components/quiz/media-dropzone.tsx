import {
	type QuizMediaRejectReason,
	type ValidateQuizMediaOptions,
	validateQuizMediaFiles,
} from "@teacher-os/api/lib/quiz-media";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { cn } from "@teacher-os/ui/lib/utils";
import { UploadIcon } from "lucide-react";
import {
	type ChangeEvent,
	type DragEvent,
	type KeyboardEvent,
	type ReactNode,
	useId,
	useRef,
	useState,
} from "react";

/** Kết quả chọn file đã validate — dùng chung dropzone và input "Thay file". */
export function handlePickedFiles(
	files: ArrayLike<File>,
	maxBytes: number,
	onFile: (file: File, type: string) => void,
	onReject: (reason: QuizMediaRejectReason, file?: File) => void,
	options?: ValidateQuizMediaOptions,
): void {
	const result = validateQuizMediaFiles(files, maxBytes, options);
	if (result.ok) {
		onFile(result.file, result.type);
	} else {
		onReject(result.reason, "file" in result ? result.file : undefined);
	}
}

export interface MediaDropzoneProps {
	accept: string;
	maxBytes: number;
	videoMaxBytes?: number;
	disabled?: boolean;
	/** Bật chọn/kéo-thả nhiều file trong 1 lượt (mặc định `false` để giữ nguyên hành vi 1 file cho `VocabWordRow`). */
	multiple?: boolean;
	/** Callback khi `multiple = true`; nhận toàn bộ danh sách file thô để caller đưa vào queue & validate theo slot. */
	onFiles?: (files: File[]) => void;
	onFile?: (file: File, type: string) => void;
	onReject?: (reason: QuizMediaRejectReason, file?: File) => void;
	variant?: "default" | "compact";
	actionLabel?: string;
	draggingLabel?: string;
	ariaLabel?: string;
	promptLabel?: ReactNode;
	hint?: ReactNode;
}

/**
 * Vùng kéo-thả hoặc bấm chọn file audio/video (#305) — thuần trình bày,
 * không biết upload. Mặc định chỉ nhận 1 file (`validateQuizMediaFiles`);
 * khi bật `multiple`, chuyển toàn bộ danh sách file thô qua `onFiles`.
 * Bàn phím: Enter/Space mở hộp chọn file.
 */
export function MediaDropzone({
	accept,
	maxBytes,
	videoMaxBytes,
	disabled = false,
	multiple = false,
	onFiles,
	onFile,
	onReject,
	variant = "default",
	actionLabel = "Chọn file",
	draggingLabel = "Thả để tải lên",
	ariaLabel = "Kéo thả file vào đây hoặc chọn file",
	promptLabel,
	hint,
}: MediaDropzoneProps) {
	const inputRef = useRef<HTMLInputElement>(null);
	const hintId = useId();
	// Đếm enter/leave: rê qua phần tử con bắn dragleave của cha — đếm để
	// trạng thái "Thả để tải lên" không nhấp nháy.
	const dragDepth = useRef(0);
	const [dragging, setDragging] = useState(false);

	const openPicker = () => {
		if (!disabled) inputRef.current?.click();
	};

	const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		if (disabled) return;
		dragDepth.current += 1;
		setDragging(true);
	};
	const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
	};
	const handleDragLeave = () => {
		dragDepth.current = Math.max(0, dragDepth.current - 1);
		if (dragDepth.current === 0) setDragging(false);
	};
	const pickOptions: ValidateQuizMediaOptions | undefined =
		videoMaxBytes !== undefined ? { videoMaxBytes } : undefined;
	const emitSingle = (files: ArrayLike<File>) => {
		handlePickedFiles(
			files,
			maxBytes,
			(file, type) => onFile?.(file, type),
			(reason, file) => onReject?.(reason, file),
			pickOptions,
		);
	};
	const handleDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		dragDepth.current = 0;
		setDragging(false);
		if (disabled) return;
		const files = event.dataTransfer.files;
		if (multiple) {
			if (files.length === 0) {
				onReject?.("none");
				return;
			}
			onFiles?.(Array.from(files));
			return;
		}
		emitSingle(files);
	};
	const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
		const files = event.target.files;
		if (files && files.length > 0) {
			if (multiple) {
				onFiles?.(Array.from(files));
			} else {
				emitSingle(files);
			}
		}
		// Reset để chọn lại đúng file đó vẫn bắn change.
		event.target.value = "";
	};
	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			openPicker();
		}
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: vùng thả file chứa nhãn và nút giả; <button> không nhận drop + nội dung khối.
		<div
			role="button"
			data-slot="media-dropzone"
			data-variant={variant}
			tabIndex={disabled ? -1 : 0}
			aria-disabled={disabled || undefined}
			aria-label={ariaLabel}
			aria-describedby={hint ? hintId : undefined}
			data-dragging={dragging || undefined}
			onClick={openPicker}
			onKeyDown={handleKeyDown}
			onDragEnter={handleDragEnter}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			className={cn(
				"flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border-2 border-border border-dashed bg-muted text-center transition-colors focus-visible:outline-2 focus-visible:outline-primary",
				variant === "compact" ? "px-4 py-4 sm:px-5 sm:py-5" : "px-6 py-10",
				dragging
					? "border-primary border-solid bg-primary/5"
					: "hover:border-primary/60",
				disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
			)}
		>
			<UploadIcon aria-hidden className="size-6 text-muted-foreground" />
			<div className="text-foreground text-sm">
				{dragging ? (
					draggingLabel
				) : promptLabel !== undefined ? (
					promptLabel
				) : (
					<>
						Kéo thả file vào đây hoặc{" "}
						<span
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"ml-1 align-middle",
							)}
						>
							{actionLabel}
						</span>
					</>
				)}
			</div>
			{hint && (
				<p id={hintId} className="text-muted-foreground text-xs">
					{hint}
				</p>
			)}
			<input
				ref={inputRef}
				type="file"
				accept={accept}
				multiple={multiple}
				hidden
				tabIndex={-1}
				// input.click() bubble lên div cha (onClick → openPicker) — chặn
				// để không mở hộp chọn file lần hai.
				onClick={(event) => event.stopPropagation()}
				onChange={handleChange}
				data-testid="media-dropzone-input"
			/>
		</div>
	);
}
