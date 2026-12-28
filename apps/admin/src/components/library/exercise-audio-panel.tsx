import {
	type AdminLibraryExerciseAudioResponse,
	isAllowedStudyPackAudioUrl,
	STUDY_PACK_AUDIO_HOSTS,
} from "@teacher-os/api/contracts";
import {
	formatMediaSize,
	resolveLibraryAudioMimeType,
} from "@teacher-os/api/lib/quiz-media";
import {
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_AUDIO_MIME,
} from "@teacher-os/api/library-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input } from "@teacher-os/ui/components/web-kit/field";
import { Upload, X } from "lucide-react";
import { type ChangeEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { isHttpError, reauth } from "@/lib/query-client";
import {
	adminLibraryExerciseAudioUrl,
	deleteAdminLibraryExerciseAudio,
	uploadAdminLibraryExerciseAudio,
} from "@/lib/repos/library";
import { audioRejectMessage } from "./audio-uploader";
import { libraryErrorMessage } from "./library-error";

const AUDIO_ACCEPT = [
	...Object.keys(LIBRARY_AUDIO_MIME),
	".mp3",
	".m4a",
	".wav",
	".aac",
	".ogg",
	".webm",
].join(",");

function isValidExerciseAudioFile(file: File): boolean {
	return (
		resolveLibraryAudioMimeType(file.name, file.type) !== null &&
		file.size > 0 &&
		file.size <= LIBRARY_AUDIO_MAX_BYTES
	);
}

function sourceBadgeMeta(audioSource: "none" | "r2" | "external"): {
	label: string;
	className: string;
} {
	if (audioSource === "r2") {
		return {
			label: "R2 (Đã tải lên)",
			className: "border-primary/30 bg-primary/10 text-primary",
		};
	}
	if (audioSource === "external") {
		return {
			label: "Link ngoài",
			className: "border-border bg-secondary text-secondary-foreground",
		};
	}
	return {
		label: "Chưa có audio",
		className: "border-border bg-muted text-muted-foreground",
	};
}

export function ExerciseAudioPanel({
	mode,
	exerciseId,
	status,
	hasAudio,
	audioName,
	audioSource,
	cacheBust,
	audioUrl,
	onAudioUrlChange,
	pendingAudioFile = null,
	onPendingFileChange,
	onExerciseAudioUpdated,
	showErrors = false,
}: {
	mode: "create" | "edit";
	exerciseId?: string;
	status: "draft" | "ready";
	hasAudio: boolean;
	audioName: string;
	audioSource: "none" | "r2" | "external";
	cacheBust?: number | string;
	audioUrl: string;
	onAudioUrlChange: (url: string) => void;
	pendingAudioFile?: File | null;
	onPendingFileChange?: (file: File | null) => void;
	onExerciseAudioUpdated?: (res: AdminLibraryExerciseAudioResponse) => void;
	showErrors?: boolean;
}) {
	const uid = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const abortRef = useRef<AbortController | null>(null);

	const [uploadingPct, setUploadingPct] = useState<number | null>(null);
	const [uploadingName, setUploadingName] = useState("");
	const [deleting, setDeleting] = useState(false);
	const [inlineError, setInlineError] = useState<string | null>(null);

	const busy = uploadingPct !== null || deleting;
	const badge = sourceBadgeMeta(audioSource);

	const trimmedUrl = audioUrl.trim();
	const urlInvalid =
		trimmedUrl.length > 0 && !isAllowedStudyPackAudioUrl(trimmedUrl);
	const urlRequiredError =
		showErrors &&
		status === "ready" &&
		audioSource !== "r2" &&
		trimmedUrl.length === 0 &&
		!(mode === "create" && pendingAudioFile)
			? "Bài Listening ở trạng thái Sẵn sàng cần file audio R2 hoặc link MP3 hợp lệ."
			: undefined;
	const urlFormatError =
		urlInvalid && (showErrors || trimmedUrl.length > 0)
			? `Link ngoài phải dùng https và thuộc tên miền (${STUDY_PACK_AUDIO_HOSTS.join(", ")}), kết thúc bằng .mp3.`
			: undefined;

	function openPicker() {
		inputRef.current?.click();
	}

	async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file) return;

		if (!isValidExerciseAudioFile(file)) {
			setInlineError(audioRejectMessage(file));
			return;
		}
		setInlineError(null);

		if (mode === "create") {
			onPendingFileChange?.(file);
			onAudioUrlChange("");
			return;
		}

		if (!exerciseId) return;
		const controller = new AbortController();
		abortRef.current = controller;
		setUploadingName(file.name);
		setUploadingPct(0);

		try {
			const res = await uploadAdminLibraryExerciseAudio(exerciseId, file, {
				onProgress: (pct) => setUploadingPct(pct),
				signal: controller.signal,
			});
			// Bắt buộc xoá audioUrl local sau khi tải lên R2 thành công để
			// lần Lưu sau không vô tình gửi link cũ ghi đè file R2 mới.
			onAudioUrlChange("");
			onExerciseAudioUpdated?.(res);
			const suffix =
				res.propagatedCount > 0
					? ` · đã đồng bộ ${res.propagatedCount} bài đã giao`
					: "";
			toast.success(`Đã tải file audio lên R2${suffix}.`);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			if (error instanceof DOMException && error.name === "AbortError") {
				setInlineError("Đã hủy tải audio lên.");
			} else {
				const msg =
					isHttpError(error) && !error.code && error.serverMessage
						? error.serverMessage
						: libraryErrorMessage(error);
				setInlineError(msg);
				toast.error(msg);
			}
		} finally {
			abortRef.current = null;
			setUploadingPct(null);
			setUploadingName("");
		}
	}

	async function handleDeleteAudio() {
		if (mode !== "edit" || !exerciseId || status === "ready" || busy) return;
		setInlineError(null);
		setDeleting(true);
		try {
			const res = await deleteAdminLibraryExerciseAudio(exerciseId);
			onAudioUrlChange("");
			onExerciseAudioUpdated?.(res);
			toast.success("Đã xoá file audio khỏi bài tập.");
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg =
				isHttpError(error) && !error.code && error.serverMessage
					? error.serverMessage
					: libraryErrorMessage(error);
			setInlineError(msg);
			toast.error(msg);
		} finally {
			setDeleting(false);
		}
	}

	const readyLockReason =
		"Bài đang ở trạng thái Sẵn sàng — chuyển sang Bản nháp trước khi xoá audio, hoặc tải file mới thay thế.";

	return (
		<div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-medium text-sm">Audio bài Listening</span>
					{mode === "edit" && (
						<span
							className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium text-xs ${badge.className}`}
						>
							{badge.label}
						</span>
					)}
					{mode === "edit" && audioName && (
						<span className="max-w-xs truncate text-muted-foreground text-xs">
							{audioName}
						</span>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="secondary"
						disabled={busy}
						onClick={openPicker}
					>
						<Upload aria-hidden="true" className="mr-1.5 size-4" />
						{mode === "edit"
							? audioSource === "r2"
								? "Thay file audio (R2)"
								: "Tải file audio lên R2"
							: pendingAudioFile
								? "Đổi file audio"
								: "Chọn file audio từ máy"}
					</Button>

					{mode === "edit" && hasAudio && (
						<Button
							type="button"
							size="sm"
							variant="destructive"
							disabled={busy || status === "ready"}
							title={status === "ready" ? readyLockReason : undefined}
							onClick={handleDeleteAudio}
						>
							Xoá audio
						</Button>
					)}
				</div>
			</div>

			<input
				ref={inputRef}
				type="file"
				accept={AUDIO_ACCEPT}
				hidden
				tabIndex={-1}
				aria-label="Chọn file audio"
				data-testid={`${uid}-exercise-audio-input`}
				onChange={handleFileSelect}
			/>

			{uploadingPct !== null && (
				<div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
					<div className="flex items-center justify-between gap-2 text-xs">
						<span className="truncate font-medium">
							Đang tải «{uploadingName}»… {uploadingPct}%
						</span>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => abortRef.current?.abort()}
						>
							<X aria-hidden="true" className="mr-1 size-3.5" />
							Huỷ
						</Button>
					</div>
					<div
						role="progressbar"
						aria-valuenow={uploadingPct}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-label="Tiến trình tải audio bài tập"
						className="h-2 w-full overflow-hidden rounded-full bg-muted"
					>
						<div
							className="h-full bg-primary transition-[width]"
							style={{ width: `${uploadingPct}%` }}
						/>
					</div>
				</div>
			)}

			{mode === "edit" && hasAudio && exerciseId && (
				<div className="flex flex-col gap-1.5">
					{/* biome-ignore lint/a11y/useMediaCaption: audio bài nghe tự luyện không có track phụ đề VTT kèm theo */}
					<audio
						controls
						preload="none"
						src={adminLibraryExerciseAudioUrl(exerciseId, cacheBust)}
						className="w-full"
					/>
					{status === "ready" && (
						<p className="text-muted-foreground text-xs">{readyLockReason}</p>
					)}
				</div>
			)}

			{mode === "create" && pendingAudioFile && (
				<div className="flex items-center justify-between gap-2 rounded-md border bg-primary/5 px-3 py-2 text-sm">
					<div className="min-w-0">
						<p className="truncate font-medium">
							File đã chọn: {pendingAudioFile.name}
						</p>
						<p className="text-muted-foreground text-xs">
							{formatMediaSize(pendingAudioFile.size)} · sẽ tự động tải lên R2
							khi lưu bài tập.
						</p>
					</div>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={() => onPendingFileChange?.(null)}
					>
						Bỏ chọn file
					</Button>
				</div>
			)}

			{inlineError && (
				<p role="alert" className="text-destructive text-xs">
					{inlineError}
				</p>
			)}

			<Field
				label="Hoặc link audio ngoài (HTTPS MP3 allowlist)"
				htmlFor={`${uid}-audio-url`}
				help="Tối đa 50 MB nếu tải file R2 (MP3, M4A, WAV, AAC, OGG, WEBM). Khi tải file R2 lên, link ngoài tự được xoá."
				error={urlFormatError ?? urlRequiredError}
			>
				<Input
					id={`${uid}-audio-url`}
					value={audioUrl}
					maxLength={500}
					placeholder="https://listenaminute.com/..."
					disabled={busy}
					onChange={(event) => {
						const nextUrl = event.target.value;
						if (
							mode === "create" &&
							nextUrl.trim().length > 0 &&
							pendingAudioFile
						) {
							onPendingFileChange?.(null);
						}
						setInlineError(null);
						onAudioUrlChange(nextUrl);
					}}
				/>
			</Field>

			{mode === "edit" && audioSource === "r2" && trimmedUrl.length > 0 && (
				<p
					role="status"
					className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-800 text-xs dark:text-amber-300"
				>
					Lưu ý: Lưu bài tập với link ngoài sẽ thay thế và xoá file audio hiện
					tại trên R2.
				</p>
			)}
		</div>
	);
}
