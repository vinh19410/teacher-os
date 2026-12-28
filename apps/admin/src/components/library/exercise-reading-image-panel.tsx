import { useQueryClient } from "@tanstack/react-query";
import {
	EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH,
	isAssignmentImageUrl,
	isPublicLibraryImagePath,
	isReadingExerciseIllustrationEligible,
	isStudyPackImagePath,
	type LibraryExerciseView,
} from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import {
	Field,
	Input,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import { resolveAssignmentImageSrc } from "@teacher-os/ui/lib/study-pack-images";
import {
	ImageOff,
	ImageUp,
	Loader2,
	RefreshCw,
	Sparkles,
	Trash2,
} from "lucide-react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { isHttpError, reauth } from "@/lib/query-client";
import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	type AdminLibraryExerciseImageResult,
	adminLibraryExerciseDetailQueryKey,
	generateAdminLibraryExerciseImage,
	patchAdminLibraryExerciseImage,
	uploadAdminLibraryExerciseImage,
} from "@/lib/repos/library";
import { libraryErrorMessage } from "./library-error";

type ImageOpKind = "generate" | "upload" | "save" | "clear" | null;

function imageSourceBadge(url: string): { label: string; className: string } {
	const trimmed = url.trim();
	if (!trimmed) {
		return {
			label: "Chưa có ảnh",
			className: "border-border bg-muted text-muted-foreground",
		};
	}
	if (isPublicLibraryImagePath(trimmed)) {
		return {
			label: "Ảnh R2 / AI",
			className: "border-primary/30 bg-primary/10 text-primary",
		};
	}
	if (isStudyPackImagePath(trimmed)) {
		return {
			label: "Ảnh đóng gói sẵn",
			className: "border-border bg-secondary text-secondary-foreground",
		};
	}
	return {
		label: "Link ngoài",
		className: "border-border bg-muted text-foreground",
	};
}

export function ExerciseReadingImagePanel({
	exercise,
	onExerciseUpdated,
}: {
	exercise: LibraryExerciseView;
	onExerciseUpdated?: (updated: LibraryExerciseView) => void;
}) {
	const uid = useId();
	const queryClient = useQueryClient();
	const fileInputRef = useRef<HTMLInputElement>(null);

	const [manualUrl, setManualUrl] = useState(exercise.imageUrl);
	const [customPrompt, setCustomPrompt] = useState("");
	const [activeOp, setActiveOp] = useState<ImageOpKind>(null);
	const [opError, setOpError] = useState<string | null>(null);
	const [failedPreviewSrc, setFailedPreviewSrc] = useState<string | null>(null);

	useEffect(() => {
		setManualUrl(exercise.imageUrl);
		setFailedPreviewSrc(null);
		setOpError(null);
	}, [exercise.imageUrl]);

	if (!isReadingExerciseIllustrationEligible(exercise)) {
		return null;
	}

	const rawUrl = exercise.imageUrl.trim();
	const previewSrc = resolveAssignmentImageSrc(rawUrl);
	const previewBroken =
		rawUrl.length > 0 && (!previewSrc || failedPreviewSrc === previewSrc);
	const badge = imageSourceBadge(rawUrl);

	const trimmedManualUrl = manualUrl.trim();
	const manualUrlValid =
		trimmedManualUrl === "" || isAssignmentImageUrl(trimmedManualUrl);
	const manualUrlChanged = trimmedManualUrl !== rawUrl;
	const busy = activeOp !== null;

	function applySuccess(
		res: AdminLibraryExerciseImageResult,
		successLabel: string,
		clearPrompt: boolean,
	) {
		queryClient.setQueryData<{ exercises: LibraryExerciseView[] }>(
			ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			(prev) =>
				prev
					? {
							...prev,
							exercises: prev.exercises.map((item) =>
								item.id === res.exercise.id ? res.exercise : item,
							),
						}
					: prev,
		);
		queryClient.setQueryData<{ exercise: LibraryExerciseView }>(
			adminLibraryExerciseDetailQueryKey(res.exercise.id),
			{ exercise: res.exercise },
		);
		void queryClient.invalidateQueries({
			queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			refetchType: "none",
		});
		setManualUrl(res.exercise.imageUrl);
		setFailedPreviewSrc(null);
		setOpError(null);
		if (clearPrompt) setCustomPrompt("");
		onExerciseUpdated?.(res.exercise);
		const syncSuffix =
			res.propagatedCount > 0
				? ` · đã đồng bộ ${res.propagatedCount} bài đã giao`
				: "";
		toast.success(`${successLabel}${syncSuffix}.`);
	}

	async function handleGenerateAi() {
		if (busy) return;
		const hasExisting = rawUrl.length > 0;
		const trimmedPrompt = customPrompt.trim();
		setOpError(null);
		setActiveOp("generate");
		try {
			const res = await generateAdminLibraryExerciseImage(exercise.id, {
				...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
				force: hasExisting,
			});
			applySuccess(
				res,
				hasExisting ? "Đã tạo lại ảnh minh hoạ AI" : "Đã tạo ảnh minh hoạ AI",
				true,
			);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			setOpError(msg);
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleUploadFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file || busy) return;
		setOpError(null);
		setActiveOp("upload");
		try {
			const res = await uploadAdminLibraryExerciseImage(exercise.id, file);
			applySuccess(res, "Đã tải ảnh minh hoạ lên", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			setOpError(msg);
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleSaveUrl() {
		if (busy || !manualUrlValid || !manualUrlChanged) return;
		setOpError(null);
		setActiveOp("save");
		try {
			const res = await patchAdminLibraryExerciseImage(
				exercise.id,
				trimmedManualUrl,
			);
			applySuccess(res, "Đã cập nhật ảnh minh hoạ", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			setOpError(msg);
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleClear() {
		if (busy || !rawUrl) return;
		setOpError(null);
		setActiveOp("clear");
		try {
			const res = await patchAdminLibraryExerciseImage(exercise.id, "");
			applySuccess(res, "Đã xoá ảnh minh hoạ", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			setOpError(msg);
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	return (
		<div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-medium text-sm">
						Ảnh minh hoạ bài Reading (16:9)
					</span>
					<span
						className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium text-xs ${badge.className}`}
					>
						{badge.label}
					</span>
				</div>
				<p className="text-muted-foreground text-xs">
					Đồng bộ tự động sang các lớp chưa tuỳ biến ảnh riêng.
				</p>
			</div>

			<div className="grid gap-3 md:grid-cols-[14rem_1fr]">
				<div className="overflow-hidden rounded-md border bg-muted/40">
					{previewSrc && !previewBroken ? (
						<img
							src={previewSrc}
							alt={`Minh hoạ ${exercise.title}`}
							className="aspect-video w-full object-cover"
							onError={() => setFailedPreviewSrc(previewSrc)}
						/>
					) : (
						<div className="flex aspect-video w-full flex-col items-center justify-center gap-1 text-muted-foreground text-xs">
							<ImageOff aria-hidden="true" className="size-5" />
							<span>{rawUrl ? "Không tải được ảnh" : "Chưa có ảnh"}</span>
						</div>
					)}
				</div>

				<div className="flex flex-col gap-2.5">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							size="sm"
							disabled={busy}
							onClick={handleGenerateAi}
						>
							{activeOp === "generate" ? (
								<Loader2
									aria-hidden="true"
									className="mr-1.5 size-4 animate-spin"
								/>
							) : rawUrl ? (
								<RefreshCw aria-hidden="true" className="mr-1.5 size-4" />
							) : (
								<Sparkles aria-hidden="true" className="mr-1.5 size-4" />
							)}
							{rawUrl ? "Tạo lại ảnh AI" : "Tạo ảnh AI"}
						</Button>

						<Button
							type="button"
							size="sm"
							variant="secondary"
							disabled={busy}
							onClick={() => fileInputRef.current?.click()}
						>
							{activeOp === "upload" ? (
								<Loader2
									aria-hidden="true"
									className="mr-1.5 size-4 animate-spin"
								/>
							) : (
								<ImageUp aria-hidden="true" className="mr-1.5 size-4" />
							)}
							Tải ảnh lên
						</Button>

						{rawUrl && (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								disabled={busy}
								onClick={handleClear}
								className="text-destructive hover:text-destructive"
							>
								<Trash2 aria-hidden="true" className="mr-1 size-4" />
								Xoá ảnh
							</Button>
						)}

						<input
							ref={fileInputRef}
							type="file"
							accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
							hidden
							tabIndex={-1}
							aria-label="Tải ảnh minh hoạ Reading lên"
							onChange={handleUploadFile}
						/>
					</div>

					<Field
						label="Gợi ý mô tả cho AI (tuỳ chọn)"
						htmlFor={`${uid}-ai-prompt`}
					>
						<Textarea
							id={`${uid}-ai-prompt`}
							rows={2}
							value={customPrompt}
							maxLength={EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH}
							disabled={busy}
							placeholder="Ví dụ: Phong cảnh nghiên cứu hải dương học, màu sáng tối giản..."
							onChange={(event) => setCustomPrompt(event.target.value)}
						/>
					</Field>

					<Field
						label="Hoặc dán link ảnh thủ công"
						htmlFor={`${uid}-image-url`}
						error={
							!manualUrlValid
								? "Chỉ nhận https://..., /public/library-images/... hoặc /study-packs/..."
								: undefined
						}
					>
						<div className="flex flex-wrap gap-2">
							<Input
								id={`${uid}-image-url`}
								value={manualUrl}
								maxLength={500}
								disabled={busy}
								placeholder="https://..."
								onChange={(event) => setManualUrl(event.target.value)}
								className="min-w-0 flex-1"
							/>
							<Button
								type="button"
								size="sm"
								variant="secondary"
								disabled={busy || !manualUrlValid || !manualUrlChanged}
								onClick={handleSaveUrl}
							>
								Lưu ảnh
							</Button>
						</div>
					</Field>

					{opError && (
						<p role="alert" className="text-destructive text-xs">
							{opError}
						</p>
					)}
				</div>
			</div>
		</div>
	);
}
