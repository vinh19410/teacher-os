import { Link } from "@tanstack/react-router";
import type { StudentClassDetail } from "@teacher-os/api/contracts";
import {
	isSafeMaterialUrl,
	type StudentClassMaterialView,
} from "@teacher-os/api/material-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Button, buttonVariants } from "@teacher-os/ui/components/button";
import { isPreviewableDocumentMime } from "@teacher-os/ui/components/document-preview/inline-document-preview";
import {
	AlertCircle,
	Download,
	ExternalLink,
	FileText,
	FileX2,
	Film,
	Globe,
	Image as ImageIcon,
	Link2,
	Loader2,
	Music,
	Pin,
	School,
	ShieldAlert,
} from "lucide-react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	extractSafeHostname,
	formatMaterialTypeLabel,
} from "@/components/class/class-detail-helpers";
import { formatFileSize } from "@/components/class/lesson-materials";
import { formatStudentMaterialError } from "@/components/class/student-material-preview";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import {
	classMaterialFileUrl,
	fetchClassMaterialBlobUrl,
	getActiveStudentOrgId,
} from "@/lib/repos/student";
import {
	ACTIVE_STUDENT_USER_KEY,
	subscribeActiveStudentOrg,
} from "@/lib/student-org-storage";

const BlobDocumentView = lazy(() =>
	import("@teacher-os/ui/components/document-preview/blob-document-view").then(
		(m) => ({
			default: m.BlobDocumentView,
		}),
	),
);

const CLASS_STATUS_LABEL: Record<string, string> = {
	completed: "Đã kết thúc",
	archived: "Đã lưu trữ",
	paused: "Tạm dừng",
};

type BlobPreviewStatus = "idle" | "loading" | "ready" | "error";

export interface ClassMaterialBlobPreviewState {
	status: BlobPreviewStatus;
	blobUrl: string | null;
	errorMessage: string | null;
	retry: () => void;
}

function isSameOrgHydrationTransition(
	prevOrg: string | null,
	activeOrgId: string | null,
	expectedOrgId?: string,
): boolean {
	return (
		prevOrg === null &&
		activeOrgId !== null &&
		Boolean(expectedOrgId) &&
		activeOrgId === expectedOrgId
	);
}

/**
 * Tự động tải blob xem trước PDF/ảnh cho trang tập trung (không áp ngưỡng
 * click-gate 10 MiB của thumbnail danh sách). Bảo toàn self-heal 403
 * `STUDENT_ORG_MISMATCH` (`org-stale -> null`) và hydration (`null -> org-real`)
 * trong pha `loading`, cũng như đúng transition hydration cùng tổ chức
 * (`null -> expectedOrgId`) trong pha `ready`; hủy & `URL.revokeObjectURL`
 * ngay khi unmount, đổi `classId`/`materialId`, mọi thay đổi `activeOrgId`
 * khác, hoặc cross-tab logout.
 */
export function useClassMaterialBlobPreview({
	classId,
	materialId,
	enabled,
	activeOrgId,
	expectedOrgId,
}: {
	classId: string;
	materialId: string;
	enabled: boolean;
	activeOrgId: string | null;
	expectedOrgId?: string;
}): ClassMaterialBlobPreviewState {
	const [status, setStatus] = useState<BlobPreviewStatus>(
		enabled ? "loading" : "idle",
	);
	const [blobUrl, setBlobUrl] = useState<string | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const controllerRef = useRef<AbortController | null>(null);
	const blobUrlRef = useRef<string | null>(null);
	const epochRef = useRef(0);
	const mountedRef = useRef(true);
	const statusRef = useRef<BlobPreviewStatus>(enabled ? "loading" : "idle");
	const prevOrgRef = useRef<string | null>(activeOrgId);

	const updateStatus = useCallback((next: BlobPreviewStatus) => {
		statusRef.current = next;
		setStatus(next);
	}, []);

	const revokeCurrentBlob = useCallback(() => {
		if (blobUrlRef.current) {
			URL.revokeObjectURL(blobUrlRef.current);
			blobUrlRef.current = null;
		}
	}, []);

	const abortAndRevoke = useCallback(() => {
		epochRef.current += 1;
		controllerRef.current?.abort();
		controllerRef.current = null;
		revokeCurrentBlob();
	}, [revokeCurrentBlob]);

	const resetToIdle = useCallback(() => {
		abortAndRevoke();
		setBlobUrl(null);
		setErrorMessage(null);
		updateStatus("idle");
	}, [abortAndRevoke, updateStatus]);

	const startFetch = useCallback(() => {
		abortAndRevoke();
		const epoch = epochRef.current;
		const controller = new AbortController();
		controllerRef.current = controller;
		setBlobUrl(null);
		setErrorMessage(null);
		updateStatus("loading");

		void fetchClassMaterialBlobUrl(classId, materialId, controller.signal)
			.then((nextUrl) => {
				if (
					controller.signal.aborted ||
					!mountedRef.current ||
					epoch !== epochRef.current
				) {
					URL.revokeObjectURL(nextUrl);
					return;
				}
				revokeCurrentBlob();
				blobUrlRef.current = nextUrl;
				setBlobUrl(nextUrl);
				updateStatus("ready");
			})
			.catch((err: unknown) => {
				if (
					controller.signal.aborted ||
					!mountedRef.current ||
					epoch !== epochRef.current ||
					(err instanceof DOMException && err.name === "AbortError")
				) {
					return;
				}
				setErrorMessage(formatStudentMaterialError(err));
				updateStatus("error");
			})
			.finally(() => {
				if (controllerRef.current === controller) {
					controllerRef.current = null;
				}
			});
	}, [abortAndRevoke, classId, materialId, revokeCurrentBlob, updateStatus]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			abortAndRevoke();
		};
	}, [abortAndRevoke]);

	useEffect(() => {
		if (!enabled) {
			resetToIdle();
			return;
		}
		startFetch();
		return () => {
			abortAndRevoke();
		};
	}, [enabled, startFetch, resetToIdle, abortAndRevoke]);

	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.addEventListener !== "function"
		) {
			return;
		}
		const onStorage = (event: StorageEvent) => {
			if (event.key === null || event.key === ACTIVE_STUDENT_USER_KEY) {
				resetToIdle();
			}
		};
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener("storage", onStorage);
		};
	}, [resetToIdle]);

	useEffect(() => {
		const prevOrg = prevOrgRef.current;
		if (prevOrg === activeOrgId) return;
		prevOrgRef.current = activeOrgId;

		const isSameOrgHydration = isSameOrgHydrationTransition(
			prevOrg,
			activeOrgId,
			expectedOrgId,
		);

		// Khi đã sẵn sàng hiển thị: chỉ bỏ qua đúng transition hydration cùng
		// tổ chức (`null -> expectedOrgId`); mọi thay đổi org khác (`org-a -> null`,
		// `org-a -> org-b`, `null -> otherOrgId`, hoặc thiếu `expectedOrgId`) phải
		// fail-closed abort + revoke blob ngay lập tức.
		if (statusRef.current === "ready") {
			if (isSameOrgHydration) return;
			resetToIdle();
			return;
		}

		// Khi đang loading: chỉ hủy khi chuyển giữa 2 org khác null; giữ nguyên
		// `org-stale -> null` (self-heal 403 STUDENT_ORG_MISMATCH) và
		// `null -> org-real` (hydrate useStudentTeam).
		if (
			statusRef.current === "loading" &&
			prevOrg !== null &&
			activeOrgId !== null &&
			prevOrg !== activeOrgId
		) {
			resetToIdle();
		}
	}, [activeOrgId, expectedOrgId, resetToIdle]);

	const retry = useCallback(() => {
		if (!enabled) return;
		startFetch();
	}, [enabled, startFetch]);

	return { status, blobUrl, errorMessage, retry };
}

function isVideoMaterial(m: StudentClassMaterialView): boolean {
	return m.mimeType?.trim().toLowerCase().startsWith("video/") ?? false;
}

function isImageMaterial(m: StudentClassMaterialView): boolean {
	return m.mimeType?.trim().toLowerCase().startsWith("image/") ?? false;
}

function MaterialHeaderIcon({
	material,
}: {
	material: StudentClassMaterialView;
}) {
	const cls = "size-5";
	if (material.kind === "link") {
		return <Link2 aria-hidden="true" className={cls} />;
	}
	if (material.kind === "media") {
		return isVideoMaterial(material) ? (
			<Film aria-hidden="true" className={cls} />
		) : (
			<Music aria-hidden="true" className={cls} />
		);
	}
	if (isImageMaterial(material)) {
		return <ImageIcon aria-hidden="true" className={cls} />;
	}
	return <FileText aria-hidden="true" className={cls} />;
}

export function StudentSharedMaterialLoading() {
	return (
		<div
			data-testid="student-shared-material-loading"
			role="status"
			className="flex min-h-[40svh] flex-col items-center justify-center gap-3 rounded-xl border bg-card p-6 shadow-sm"
		>
			<Loader2
				aria-hidden="true"
				className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none"
			/>
			<p className="text-muted-foreground text-sm">Đang tải tài liệu…</p>
		</div>
	);
}

export function StudentSharedMaterialNotFound({
	classId,
}: {
	classId: string;
}) {
	return (
		<div
			data-testid="student-shared-material-not-found"
			className="flex flex-col items-center justify-center rounded-xl border bg-card px-6 py-14 text-center shadow-sm"
		>
			<span
				aria-hidden="true"
				className="grid size-14 place-items-center rounded-full bg-muted text-muted-foreground"
			>
				<FileX2 className="size-7" />
			</span>
			<h1 className="mt-4 font-semibold text-foreground text-xl tracking-tight">
				Không tìm thấy tài liệu
			</h1>
			<p className="mt-2 max-w-[46ch] text-muted-foreground text-sm">
				Tài liệu này có thể đã bị giáo viên gỡ khỏi mục Tài liệu chung hoặc
				đường dẫn không còn hiệu lực.
			</p>
			<div className="mt-6 flex flex-wrap items-center justify-center gap-2">
				<Link
					to="/classes/$classId"
					params={{ classId }}
					search={{ tab: "materials" }}
					data-testid="student-shared-material-view-all-link"
					className={cn(
						buttonVariants({ variant: "default" }),
						"min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-10",
					)}
				>
					Xem tất cả tài liệu chung
				</Link>
			</div>
		</div>
	);
}

export function StudentSharedMaterialError({
	classId,
	isFetching,
	onRetry,
}: {
	classId: string;
	isFetching: boolean;
	onRetry: () => void;
}) {
	return (
		<div
			data-testid="student-shared-material-error"
			role="alert"
			className="flex flex-col items-center justify-center rounded-xl border bg-card px-6 py-14 text-center shadow-sm"
		>
			<span
				aria-hidden="true"
				className="grid size-14 place-items-center rounded-full bg-destructive-soft text-destructive"
			>
				<AlertCircle className="size-7" />
			</span>
			<h1 className="mt-4 font-semibold text-foreground text-xl tracking-tight">
				Không tải được tài liệu
			</h1>
			<p className="mt-2 max-w-[46ch] text-muted-foreground text-sm">
				Đã xảy ra lỗi kết nối khi mở tài liệu này. Vui lòng kiểm tra mạng và thử
				lại.
			</p>
			<div className="mt-6 flex flex-wrap items-center justify-center gap-2">
				<Button
					type="button"
					variant="default"
					data-testid="student-shared-material-retry-button"
					disabled={isFetching}
					aria-busy={isFetching || undefined}
					className="min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-10"
					onClick={onRetry}
				>
					Thử lại
				</Button>
				<Link
					to="/classes/$classId"
					params={{ classId }}
					search={{ tab: "materials" }}
					data-testid="student-shared-material-back-link"
					className={backButtonVariants({ className: "min-w-0 max-w-full" })}
				>
					<BackButtonIcon />
					<span className="truncate">Về tài liệu chung của lớp</span>
				</Link>
			</div>
		</div>
	);
}

export function StudentSharedMaterialView({
	cls,
	material,
	expectedOrgId,
}: {
	cls: Pick<StudentClassDetail["class"], "id" | "name" | "status">;
	material: StudentClassMaterialView;
	expectedOrgId?: string;
}) {
	const activeOrgId = useSyncExternalStore(
		subscribeActiveStudentOrg,
		getActiveStudentOrgId,
		getActiveStudentOrgId,
	);
	const [sessionEpoch, setSessionEpoch] = useState(0);
	const [orgInvalidationEpoch, setOrgInvalidationEpoch] = useState(0);
	const prevMediaOrgRef = useRef<string | null>(activeOrgId);

	useEffect(() => {
		const prevOrg = prevMediaOrgRef.current;
		if (prevOrg === activeOrgId) return;
		prevMediaOrgRef.current = activeOrgId;

		const isSameOrgHydration = isSameOrgHydrationTransition(
			prevOrg,
			activeOrgId,
			expectedOrgId,
		);
		if (isSameOrgHydration) return;

		setOrgInvalidationEpoch((n) => n + 1);
	}, [activeOrgId, expectedOrgId]);

	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.addEventListener !== "function"
		) {
			return;
		}
		const onStorage = (event: StorageEvent) => {
			if (event.key === null || event.key === ACTIVE_STUDENT_USER_KEY) {
				setSessionEpoch((n) => n + 1);
			}
		};
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener("storage", onStorage);
		};
	}, []);

	const previewMime = isPreviewableDocumentMime(
		material.kind,
		material.mimeType,
	);
	const isDocumentPreview = material.kind === "file" && previewMime !== null;
	const isOfficeFile = material.kind === "file" && previewMime === null;
	const isMedia = material.kind === "media";
	const isLink = material.kind === "link";
	const safeExternalUrl =
		isLink && material.url && isSafeMaterialUrl(material.url)
			? material.url
			: null;
	const safeHost = isLink ? extractSafeHostname(material.url) : null;

	const blobPreview = useClassMaterialBlobPreview({
		classId: cls.id,
		materialId: material.id,
		enabled: isDocumentPreview,
		activeOrgId,
		expectedOrgId,
	});

	const fileUrl = classMaterialFileUrl(cls.id, material.id, false);
	const downloadUrl = classMaterialFileUrl(cls.id, material.id, true);
	const typeLabel = formatMaterialTypeLabel(material);
	const sizeLabel =
		material.kind !== "link" ? formatFileSize(material.sizeBytes) : "";
	const metaDetail = isLink ? safeHost : sizeLabel;
	const mediaKey = `${cls.id}:${material.id}:${orgInvalidationEpoch}:${sessionEpoch}`;
	const trimmedDescription = material.description.trim();

	const previewLoadingFallback = (
		<div
			data-testid="student-shared-material-preview-loading"
			role="status"
			className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/30 p-6 text-center"
		>
			<Loader2
				aria-hidden="true"
				className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none"
			/>
			<p className="text-muted-foreground text-sm">
				Đang tải nội dung tài liệu…
			</p>
		</div>
	);

	return (
		<div
			data-testid="student-shared-material-view"
			className="min-w-0 space-y-6"
		>
			<div className="min-w-0">
				<Link
					to="/classes/$classId"
					params={{ classId: cls.id }}
					search={{ tab: "materials" }}
					data-testid="student-shared-material-back-link"
					className={backButtonVariants({ className: "min-w-0 max-w-full" })}
				>
					<BackButtonIcon />
					<span className="truncate">Về tài liệu chung của lớp</span>
				</Link>
			</div>

			{cls.status === "paused" && (
				<div
					data-testid="student-shared-material-paused-banner"
					className="rounded-xl border bg-muted/50 px-5 py-3.5 text-foreground text-sm"
				>
					Lớp đang tạm dừng — bạn vẫn có thể xem và tải xuống tài liệu chung của
					lớp.
				</div>
			)}

			<header className="min-w-0 rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6">
				<div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
					<span
						data-testid="student-shared-material-class-context"
						className="inline-flex min-w-0 max-w-full items-center gap-1.5"
					>
						<School aria-hidden="true" className="size-3.5 shrink-0" />
						<span className="min-w-0 truncate font-medium text-foreground">
							{cls.name}
						</span>
						<span aria-hidden="true">·</span>
						<span className="shrink-0">Tài liệu chung</span>
					</span>
					{material.pinned && (
						<Badge
							variant="default"
							data-testid="student-shared-material-pinned-badge"
						>
							<Pin aria-hidden="true" className="size-3" />
							Đã ghim
						</Badge>
					)}
					{cls.status !== "active" && (
						<Badge
							variant="outline"
							data-testid="student-shared-material-class-status"
						>
							<span
								aria-hidden="true"
								className="size-1.5 rounded-full bg-muted-foreground"
							/>
							{CLASS_STATUS_LABEL[cls.status] ?? cls.status}
						</Badge>
					)}
				</div>

				<div className="mt-3 flex flex-wrap items-start gap-4">
					<span
						aria-hidden="true"
						className={cn(
							"grid size-11 shrink-0 place-items-center rounded-lg",
							material.pinned
								? "bg-primary text-primary-foreground"
								: "bg-muted text-foreground",
						)}
					>
						<MaterialHeaderIcon material={material} />
					</span>

					<div className="min-w-0 flex-1 basis-[200px]">
						<h1
							data-testid="student-shared-material-title"
							className="break-words font-semibold text-foreground text-xl tracking-tight sm:text-2xl"
						>
							{material.title}
						</h1>
						<p
							data-testid="student-shared-material-meta"
							className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs tabular-nums sm:text-sm"
						>
							{typeLabel}
							{metaDetail ? ` · ${metaDetail}` : ""}
						</p>
						{trimmedDescription.length > 0 && (
							<p
								data-testid="student-shared-material-description"
								className="mt-2 whitespace-pre-line break-words text-muted-foreground text-sm leading-relaxed"
							>
								{material.description}
							</p>
						)}
					</div>

					{(isDocumentPreview || isMedia) && (
						<div className="flex basis-full flex-wrap items-center gap-2 sm:w-auto sm:basis-auto sm:justify-end">
							{isMedia && (
								<a
									href={fileUrl}
									target="_blank"
									rel="noopener noreferrer"
									data-testid="student-shared-material-open-tab-link"
									className={cn(
										buttonVariants({ variant: "outline", size: "sm" }),
										"min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 max-sm:flex-1 sm:min-h-9",
									)}
								>
									<ExternalLink aria-hidden="true" className="size-3.5" />
									Mở tab mới
									<span className="sr-only"> (tab mới)</span>
								</a>
							)}
							<a
								href={downloadUrl}
								data-testid="student-shared-material-download-link"
								className={cn(
									buttonVariants({ variant: "outline", size: "sm" }),
									"min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 max-sm:flex-1 sm:min-h-9",
								)}
							>
								<Download aria-hidden="true" className="size-3.5" />
								Tải xuống
							</a>
						</div>
					)}
				</div>
			</header>

			{isDocumentPreview && previewMime && (
				<section
					data-testid="student-shared-material-document-viewer"
					className="rounded-xl border bg-card p-4 shadow-sm sm:p-5"
				>
					{blobPreview.status === "loading" ? (
						previewLoadingFallback
					) : blobPreview.status === "ready" && blobPreview.blobUrl ? (
						<Suspense fallback={previewLoadingFallback}>
							<BlobDocumentView
								blobUrl={blobPreview.blobUrl}
								mimeType={previewMime}
								label={`Nội dung ${material.title}`}
								viewportClassName="max-h-[75dvh] min-h-[320px]"
							/>
						</Suspense>
					) : blobPreview.status === "error" ? (
						<div
							data-testid="student-shared-material-preview-error"
							role="alert"
							className="flex flex-col items-center justify-center rounded-lg border border-destructive/40 bg-destructive-soft px-6 py-10 text-center"
						>
							<AlertCircle
								aria-hidden="true"
								className="size-7 text-destructive"
							/>
							<p className="mt-3 font-medium text-foreground text-sm">
								{blobPreview.errorMessage ?? "Không tải được bản xem trước."}
							</p>
							<p className="mt-1 text-muted-foreground text-xs">
								Bạn vẫn có thể thử tải lại hoặc tải tệp về máy để mở.
							</p>
							<div className="mt-5 flex flex-wrap items-center justify-center gap-2">
								<Button
									type="button"
									variant="default"
									data-testid="student-shared-material-preview-retry"
									className="min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-9"
									onClick={blobPreview.retry}
								>
									Thử lại
								</Button>
								<a
									href={downloadUrl}
									data-testid="student-shared-material-preview-error-download-link"
									className={cn(
										buttonVariants({ variant: "outline" }),
										"min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-9",
									)}
								>
									<Download aria-hidden="true" className="size-4" />
									Tải xuống
								</a>
							</div>
						</div>
					) : (
						<div className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/30 p-6 text-center">
							<p className="text-muted-foreground text-sm">
								Bản xem trước đã tạm dừng sau khi thay đổi phiên hoặc tổ chức.
							</p>
							<Button
								type="button"
								variant="outline"
								data-testid="student-shared-material-preview-retry"
								className="min-h-11 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-9"
								onClick={blobPreview.retry}
							>
								Thử lại
							</Button>
						</div>
					)}
				</section>
			)}

			{isMedia && (
				<section
					data-testid="student-shared-material-media-viewer"
					className="rounded-xl border bg-card p-4 shadow-sm sm:p-6"
				>
					{isVideoMaterial(material) ? (
						// biome-ignore lint/a11y/useMediaCaption: tài liệu giáo viên tải lên, không có track phụ đề
						<video
							key={mediaKey}
							controls
							preload="metadata"
							playsInline
							src={fileUrl}
							aria-label={material.title}
							data-testid="student-shared-material-video-player"
							className="max-h-[70dvh] w-full rounded-lg border bg-muted"
						/>
					) : (
						<div className="rounded-lg border bg-muted/40 p-5 sm:p-6">
							<div className="flex min-w-0 items-center gap-3">
								<span
									aria-hidden="true"
									className="grid size-12 shrink-0 place-items-center rounded-lg border bg-background text-foreground shadow-xs"
								>
									<Music className="size-5" />
								</span>
								<div className="min-w-0">
									<p className="font-medium text-foreground text-sm tabular-nums">
										{typeLabel}
										{sizeLabel ? ` · ${sizeLabel}` : ""}
									</p>
									{material.originalName && (
										<p className="mt-0.5 break-words text-muted-foreground text-xs">
											{material.originalName}
										</p>
									)}
								</div>
							</div>
							{/* biome-ignore lint/a11y/useMediaCaption: tài liệu giáo viên tải lên, không có track phụ đề */}
							<audio
								key={mediaKey}
								controls
								preload="metadata"
								src={fileUrl}
								aria-label={material.title}
								data-testid="student-shared-material-audio-player"
								className="mt-4 w-full"
							/>
						</div>
					)}
					<p className="mt-3 text-muted-foreground text-xs">
						Nếu trình phát không tự nạp được trên thiết bị này, hãy bấm “Mở tab
						mới” hoặc “Tải xuống” ở phía trên.
					</p>
				</section>
			)}

			{isOfficeFile && (
				<section
					data-testid="student-shared-material-office-card"
					className="flex flex-col items-center rounded-xl border bg-card px-6 py-10 text-center shadow-sm sm:py-12"
				>
					<span
						aria-hidden="true"
						className="grid size-14 place-items-center rounded-xl border bg-muted text-foreground"
					>
						<FileText className="size-7" />
					</span>
					<p
						data-testid="student-shared-material-filename"
						className="mt-4 max-w-[52ch] break-words font-medium text-foreground text-sm sm:text-base"
					>
						{material.originalName?.trim() || material.title}
					</p>
					<div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-muted-foreground text-sm tabular-nums">
						<Badge variant="secondary">{typeLabel}</Badge>
						{sizeLabel && (
							<>
								<span aria-hidden="true">·</span>
								<span>{sizeLabel}</span>
							</>
						)}
					</div>
					<p className="mt-3 max-w-[46ch] text-muted-foreground text-sm">
						Định dạng này không xem trực tiếp trên trình duyệt. Hãy tải về máy
						để mở bằng ứng dụng phù hợp.
					</p>
					<div className="mt-6 w-full sm:w-auto">
						<a
							href={downloadUrl}
							data-testid="student-shared-material-download-link"
							className={cn(
								buttonVariants({ variant: "default" }),
								"min-h-11 w-full px-5 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-10 sm:w-auto",
							)}
						>
							<Download aria-hidden="true" />
							Tải xuống tài liệu
						</a>
					</div>
				</section>
			)}

			{isLink &&
				(safeExternalUrl ? (
					<section
						data-testid="student-shared-material-link-card"
						className="flex flex-col items-center rounded-xl border bg-card px-6 py-10 text-center shadow-sm sm:py-12"
					>
						<span
							aria-hidden="true"
							className="grid size-14 place-items-center rounded-xl border bg-muted text-foreground"
						>
							<Link2 className="size-7" />
						</span>
						<p className="mt-4 font-medium text-muted-foreground text-xs">
							Liên kết bên ngoài
						</p>
						{safeHost && (
							<span
								data-testid="student-shared-material-link-host"
								className="mt-2 inline-flex max-w-full items-center gap-2 break-all rounded-md border bg-muted/50 px-3 py-1.5 font-mono text-foreground text-sm"
							>
								<Globe
									aria-hidden="true"
									className="size-4 shrink-0 text-muted-foreground"
								/>
								{safeHost}
							</span>
						)}
						<p className="mt-3 max-w-[46ch] text-muted-foreground text-sm">
							Liên kết sẽ mở ở tab mới ngoài Teacher OS.
						</p>
						<div className="mt-6 w-full sm:w-auto">
							<a
								href={safeExternalUrl}
								target="_blank"
								rel="noopener noreferrer"
								data-testid="student-shared-material-external-link"
								className={cn(
									buttonVariants({ variant: "default" }),
									"min-h-11 w-full px-5 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-10 sm:w-auto",
								)}
							>
								<ExternalLink aria-hidden="true" />
								Mở liên kết
								<span className="sr-only"> (tab mới): {material.title}</span>
							</a>
						</div>
					</section>
				) : (
					<div
						data-testid="student-shared-material-unsafe-link"
						role="alert"
						className="flex flex-col items-center rounded-xl border border-warn/60 bg-warn-soft px-6 py-10 text-center text-foreground shadow-sm"
					>
						<span
							aria-hidden="true"
							className="grid size-14 place-items-center rounded-xl border border-warn/50 bg-background/80 text-warn"
						>
							<ShieldAlert className="size-7" />
						</span>
						<p className="mt-4 font-semibold text-base text-foreground">
							Liên kết không hợp lệ hoặc không an toàn
						</p>
						<p className="mt-2 max-w-[46ch] text-muted-foreground text-sm">
							Đường dẫn này không thể mở trực tiếp vì lý do bảo mật. Vui lòng
							báo giáo viên kiểm tra lại tài liệu.
						</p>
						<div className="mt-5 max-w-full">
							<Link
								to="/classes/$classId"
								params={{ classId: cls.id }}
								search={{ tab: "materials" }}
								data-testid="student-shared-material-unsafe-back-link"
								className={backButtonVariants({
									className: "min-w-0 max-w-full",
								})}
							>
								<BackButtonIcon />
								<span className="truncate">Về tài liệu chung của lớp</span>
							</Link>
						</div>
					</div>
				))}
		</div>
	);
}
