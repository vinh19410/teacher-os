import {
	type QuizMediaItemUploadResponse,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_MEDIA_MAX_FILES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
} from "@teacher-os/api/contracts";
import {
	isVideoMediaType,
	validateQuizMediaBatch,
} from "@teacher-os/api/lib/quiz-media";
import {
	type ExtractedFromMeta,
	formatDuplicateBatchNotice,
	formatOverflowBatchNotice,
	MAX_FILES_REACHED_NOTICE,
	rejectMessage,
	uploadFailure,
} from "@/components/quiz/speaking-upload-state";
import type { ClientVideoAudioExtractResult } from "@/lib/speaking-video-audio-extractor";

/**
 * Hàng đợi upload 2 tầng thuần TypeScript cho bài nói Speaking (1..10 file):
 * - Tầng 1 (`SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1`): tách audio từ video tuần tự FIFO,
 *   nhả ngay reference `File` video gốc sau khi tách xong để tránh OOM mobile, đồng thời
 *   chạy gối đầu (prefetch) video kế tiếp trong khi file đứng trước đang upload.
 * - Tầng 2 (`SPEAKING_UPLOAD_CONCURRENCY = 1`): Strict FIFO theo thứ tự chọn để bảo toàn
 *   tuyệt đối thứ tự `File 1..N`; lỗi hoặc hủy ở item đầu lập tức bỏ qua để chạy tiếp item sau.
 */
export const SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1;
export const SPEAKING_UPLOAD_CONCURRENCY = 1;

export type SpeakingQueueItemStatus =
	| "queued"
	| "extracting"
	| "uploading"
	| "processing"
	| "error";

export interface SpeakingBatchNotice {
	tone: "destructive" | "warn";
	message: string;
}

export interface SpeakingUploadQueueItem {
	id: string;
	/** Giữ reference `File` video gốc chỉ tới khi tách xong hoặc lỗi không thể retry. */
	sourceFile: File | null;
	sourceName: string;
	sourceSize: number;
	sourceType: string;
	displayName: string;
	displaySize: number;
	displayType: string;
	fingerprint: string;
	isVideo: boolean;
	status: SpeakingQueueItemStatus;
	/** File audio sẵn sàng upload (audio gốc hoặc audio đã tách từ video). */
	preparedFile: File | null;
	preparedType: string | null;
	extractedFrom: ExtractedFromMeta | null;
	extractProgress: number | null;
	uploadProgress: number;
	errorMessage: string | null;
	retryable: boolean;
	fromValidation: boolean;
}

export interface SpeakingUploadQueueSnapshot {
	items: readonly SpeakingUploadQueueItem[];
	inFlightCount: number;
	extractingCount: number;
	errorCount: number;
	retryableErrorCount: number;
	busy: boolean;
	batchTotal: number;
	batchCompleted: number;
	batchPercent: number;
}

export interface EnqueueSpeakingFilesResult {
	acceptedCount: number;
	invalidCount: number;
	overflowCount: number;
	duplicateCount: number;
	limitReachedBeforePick: boolean;
	notice: SpeakingBatchNotice | null;
	enqueuedIds: string[];
}

export interface SpeakingUploadQueueDependencies {
	maxFiles?: number;
	maxAudioBytes?: number;
	maxVideoBytes?: number;
	getSavedCount: () => number;
	getSessionUploadedFingerprints?: () => ReadonlySet<string>;
	extractAudio: (
		file: File,
		mime: string,
		opts?: { signal?: AbortSignal },
	) => Promise<ClientVideoAudioExtractResult>;
	uploadFile: (
		file: File,
		type: string,
		opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
	) => Promise<QuizMediaItemUploadResponse>;
	onChange?: (snapshot: SpeakingUploadQueueSnapshot) => void;
	onItemUploaded?: (
		response: QuizMediaItemUploadResponse,
		meta: {
			preparedFile: File;
			extractedFrom: ExtractedFromMeta | null;
			fingerprint: string;
		},
	) => void;
	onItemCancelled?: (
		item: SpeakingUploadQueueItem,
		phase: "queued" | "extract" | "upload",
	) => void;
	onNotice?: (notice: SpeakingBatchNotice) => void;
	onRefetch?: () => void;
	onAuthError?: () => void;
	onAlreadySubmitted?: () => void;
	onBatchFinished?: (summary: {
		succeeded: number;
		total: number;
		errorCount: number;
	}) => void;
}

interface InternalQueueItem extends SpeakingUploadQueueItem {
	controller: AbortController | null;
}

/** Dấu vân tay phát hiện file trùng trong cùng hàng đợi hoặc phiên tải lên. */
export function speakingFileFingerprint(
	file: Pick<File, "name" | "size" | "lastModified">,
): string {
	return `${file.name}\0${file.size}\0${file.lastModified}`;
}

function nextQueueId(): string {
	if (
		typeof crypto !== "undefined" &&
		typeof crypto.randomUUID === "function"
	) {
		return crypto.randomUUID();
	}
	return `sq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function isInFlightStatus(status: SpeakingQueueItemStatus): boolean {
	return status !== "error";
}

function clonePublicItem(item: InternalQueueItem): SpeakingUploadQueueItem {
	return {
		id: item.id,
		sourceFile: item.sourceFile,
		sourceName: item.sourceName,
		sourceSize: item.sourceSize,
		sourceType: item.sourceType,
		displayName: item.displayName,
		displaySize: item.displaySize,
		displayType: item.displayType,
		fingerprint: item.fingerprint,
		isVideo: item.isVideo,
		status: item.status,
		preparedFile: item.preparedFile,
		preparedType: item.preparedType,
		extractedFrom: item.extractedFrom ? { ...item.extractedFrom } : null,
		extractProgress: item.extractProgress,
		uploadProgress: item.uploadProgress,
		errorMessage: item.errorMessage,
		retryable: item.retryable,
		fromValidation: item.fromValidation,
	};
}

export class SpeakingUploadQueueManager {
	private readonly deps: SpeakingUploadQueueDependencies;
	private readonly maxFiles: number;
	private readonly maxAudioBytes: number;
	private readonly maxVideoBytes: number;

	private items: InternalQueueItem[] = [];
	private activeExtractId: string | null = null;
	private activeUploadId: string | null = null;
	private haltedReason: "auth" | "submitted" | null = null;
	private authOrSubmitNotified = false;
	private batchTotal = 0;
	private batchCompleted = 0;
	private wasBusy = false;

	constructor(deps: SpeakingUploadQueueDependencies) {
		this.deps = deps;
		this.maxFiles = deps.maxFiles ?? SPEAKING_MEDIA_MAX_FILES;
		this.maxAudioBytes = deps.maxAudioBytes ?? SPEAKING_AUDIO_MAX_BYTES;
		this.maxVideoBytes = deps.maxVideoBytes ?? SPEAKING_VIDEO_INPUT_MAX_BYTES;
	}

	getSnapshot(): SpeakingUploadQueueSnapshot {
		let inFlightCount = 0;
		let extractingCount = 0;
		let errorCount = 0;
		let retryableErrorCount = 0;
		for (const item of this.items) {
			if (item.status === "error") {
				errorCount += 1;
				if (item.retryable) retryableErrorCount += 1;
			} else {
				inFlightCount += 1;
				if (item.status === "extracting") extractingCount += 1;
			}
		}
		const batchTotal = this.batchTotal;
		const batchCompleted = Math.min(this.batchCompleted, batchTotal);
		const batchPercent =
			batchTotal > 0 ? Math.round((batchCompleted / batchTotal) * 100) : 0;

		return {
			items: this.items.map(clonePublicItem),
			inFlightCount,
			extractingCount,
			errorCount,
			retryableErrorCount,
			busy: inFlightCount > 0,
			batchTotal,
			batchCompleted,
			batchPercent,
		};
	}

	getRemainingSlots(): number {
		const savedCount = Math.max(0, this.deps.getSavedCount());
		const inFlightCount = this.items.reduce(
			(count, item) => count + (isInFlightStatus(item.status) ? 1 : 0),
			0,
		);
		return Math.max(0, this.maxFiles - (savedCount + inFlightCount));
	}

	enqueueFiles(pickedFiles: readonly File[]): EnqueueSpeakingFilesResult {
		if (this.haltedReason !== null) {
			return {
				acceptedCount: 0,
				invalidCount: 0,
				overflowCount: 0,
				duplicateCount: 0,
				limitReachedBeforePick: false,
				notice: null,
				enqueuedIds: [],
			};
		}

		if (pickedFiles.length === 0) {
			const notice: SpeakingBatchNotice = {
				tone: "destructive",
				message: rejectMessage("none"),
			};
			this.deps.onNotice?.(notice);
			return {
				acceptedCount: 0,
				invalidCount: 0,
				overflowCount: 0,
				duplicateCount: 0,
				limitReachedBeforePick: false,
				notice,
				enqueuedIds: [],
			};
		}

		const savedCount = Math.max(0, this.deps.getSavedCount());
		const activeInFlightCount = this.items.reduce(
			(count, item) => count + (isInFlightStatus(item.status) ? 1 : 0),
			0,
		);
		const occupiedBefore = savedCount + activeInFlightCount;
		const remainingSlots = Math.max(0, this.maxFiles - occupiedBefore);

		if (remainingSlots === 0) {
			const notice: SpeakingBatchNotice = {
				tone: "destructive",
				message: MAX_FILES_REACHED_NOTICE,
			};
			this.deps.onNotice?.(notice);
			return {
				acceptedCount: 0,
				invalidCount: 0,
				overflowCount: 0,
				duplicateCount: 0,
				limitReachedBeforePick: true,
				notice,
				enqueuedIds: [],
			};
		}

		const seenFingerprints = new Set<string>(
			this.deps.getSessionUploadedFingerprints?.() ?? [],
		);
		for (const item of this.items) {
			if (isInFlightStatus(item.status)) {
				seenFingerprints.add(item.fingerprint);
			}
		}

		const dedupedFiles: File[] = [];
		const duplicateFiles: File[] = [];
		for (const file of pickedFiles) {
			const fp = speakingFileFingerprint(file);
			if (seenFingerprints.has(fp)) {
				duplicateFiles.push(file);
				continue;
			}
			seenFingerprints.add(fp);
			dedupedFiles.push(file);
		}

		const validation = validateQuizMediaBatch(
			dedupedFiles,
			this.maxAudioBytes,
			{
				videoMaxBytes: this.maxVideoBytes,
				maxFiles: this.maxFiles,
				existingCount: occupiedBefore,
			},
		);

		const invalidItems = validation.rejected.filter(
			(entry) => entry.reason !== "limit",
		);
		const overflowItems = validation.rejected.filter(
			(entry) => entry.reason === "limit",
		);

		const singleFileOnlyRejected =
			pickedFiles.length === 1 &&
			validation.accepted.length === 0 &&
			invalidItems.length === 1 &&
			duplicateFiles.length === 0;

		if (singleFileOnlyRejected) {
			const onlyInvalid = invalidItems[0];
			const notice: SpeakingBatchNotice | null = onlyInvalid
				? {
						tone: "destructive",
						message: rejectMessage(onlyInvalid.reason, onlyInvalid.file, {
							videoMaxBytes: this.maxVideoBytes,
						}),
					}
				: null;
			if (notice) {
				this.deps.onNotice?.(notice);
			}
			return {
				acceptedCount: 0,
				invalidCount: 1,
				overflowCount: 0,
				duplicateCount: 0,
				limitReachedBeforePick: false,
				notice,
				enqueuedIds: [],
			};
		}

		const newErrorRows: InternalQueueItem[] = invalidItems.map((entry) => ({
			id: nextQueueId(),
			sourceFile: null,
			sourceName: entry.file.name,
			sourceSize: entry.file.size,
			sourceType: entry.file.type,
			displayName: entry.file.name,
			displaySize: entry.file.size,
			displayType: entry.file.type,
			fingerprint: speakingFileFingerprint(entry.file),
			isVideo: isVideoMediaType(entry.file.type),
			status: "error",
			preparedFile: null,
			preparedType: null,
			extractedFrom: null,
			extractProgress: null,
			uploadProgress: 0,
			errorMessage: rejectMessage(entry.reason, entry.file, {
				videoMaxBytes: this.maxVideoBytes,
			}),
			retryable: false,
			fromValidation: true,
			controller: null,
		}));

		const newAcceptedRows: InternalQueueItem[] = validation.accepted.map(
			(entry) => {
				const isVideo = isVideoMediaType(entry.type);
				return {
					id: nextQueueId(),
					sourceFile: isVideo ? entry.file : null,
					sourceName: entry.file.name,
					sourceSize: entry.file.size,
					sourceType: entry.type,
					displayName: entry.file.name,
					displaySize: entry.file.size,
					displayType: entry.type,
					fingerprint: speakingFileFingerprint(entry.file),
					isVideo,
					status: "queued",
					preparedFile: isVideo ? null : entry.file,
					preparedType: isVideo ? null : entry.type,
					extractedFrom: null,
					extractProgress: null,
					uploadProgress: 0,
					errorMessage: null,
					retryable: true,
					fromValidation: false,
					controller: null,
				};
			},
		);

		const enqueuedIds = newAcceptedRows.map((item) => item.id);

		if (newAcceptedRows.length > 0) {
			if (!this.wasBusy && activeInFlightCount === 0) {
				this.batchTotal = newAcceptedRows.length;
				this.batchCompleted = 0;
			} else {
				this.batchTotal += newAcceptedRows.length;
			}
			this.wasBusy = true;
		}

		this.items = [...this.items, ...newAcceptedRows, ...newErrorRows];

		const warnParts: string[] = [];
		if (overflowItems.length > 0) {
			warnParts.push(
				formatOverflowBatchNotice({
					occupiedBefore,
					remainingSlots,
					acceptedCount: validation.accepted.length,
					overflowFiles: overflowItems.map((entry) => entry.file),
				}),
			);
		}
		if (duplicateFiles.length > 0) {
			warnParts.push(formatDuplicateBatchNotice(duplicateFiles.length));
		}
		const notice: SpeakingBatchNotice | null =
			warnParts.length > 0
				? { tone: "warn", message: warnParts.join(" ") }
				: null;

		if (notice) {
			this.deps.onNotice?.(notice);
		}

		this.emitChange();
		this.pump();

		return {
			acceptedCount: newAcceptedRows.length,
			invalidCount: invalidItems.length,
			overflowCount: overflowItems.length,
			duplicateCount: duplicateFiles.length,
			limitReachedBeforePick: false,
			notice,
			enqueuedIds,
		};
	}

	cancelItem(id: string): void {
		const item = this.items.find((entry) => entry.id === id);
		if (!item) return;

		if (item.status === "processing") {
			return;
		}

		if (item.status === "queued") {
			this.items = this.items.filter((entry) => entry.id !== id);
			this.batchTotal = Math.max(this.batchCompleted, this.batchTotal - 1);
			this.deps.onItemCancelled?.(clonePublicItem(item), "queued");
			this.emitChange();
			this.pump();
			return;
		}

		if (item.status === "extracting" || item.status === "uploading") {
			item.controller?.abort();
		}
	}

	retryItem(id: string): boolean {
		if (this.haltedReason !== null) return false;
		const item = this.items.find((entry) => entry.id === id);
		if (!item || item.status !== "error" || !item.retryable) return false;
		if (this.getRemainingSlots() <= 0) return false;

		if (!this.wasBusy) {
			this.batchTotal = 1;
			this.batchCompleted = 0;
			this.wasBusy = true;
		} else {
			this.batchTotal += 1;
		}

		item.status = "queued";
		item.errorMessage = null;
		item.uploadProgress = 0;
		item.extractProgress = null;
		item.controller = null;

		// Đưa item vừa thử lại về cuối hàng đợi để không làm rối thứ tự các file đang chạy;
		// server sẽ cấp position = MAX + 1 nhất quán với ADR-001.
		this.items = [...this.items.filter((entry) => entry.id !== id), item];
		this.emitChange();
		this.pump();
		return true;
	}

	retryAll(): number {
		if (this.haltedReason !== null) return 0;
		let remaining = this.getRemainingSlots();
		if (remaining <= 0) return 0;

		const retryIds = this.items
			.filter((entry) => entry.status === "error" && entry.retryable)
			.slice(0, remaining)
			.map((entry) => entry.id);

		let started = 0;
		for (const id of retryIds) {
			if (remaining <= 0) break;
			if (this.retryItem(id)) {
				started += 1;
				remaining -= 1;
			}
		}
		return started;
	}

	dismissError(id: string): void {
		const target = this.items.find(
			(entry) => entry.id === id && entry.status === "error",
		);
		if (!target) return;
		target.sourceFile = null;
		target.preparedFile = null;
		this.items = this.items.filter((entry) => entry.id !== id);
		this.emitChange();
	}

	dismissAllErrors(): void {
		const hadErrors = this.items.some((entry) => entry.status === "error");
		if (!hadErrors) return;
		for (const entry of this.items) {
			if (entry.status === "error") {
				entry.sourceFile = null;
				entry.preparedFile = null;
			}
		}
		this.items = this.items.filter((entry) => entry.status !== "error");
		this.emitChange();
	}

	abortAll(): void {
		for (const item of this.items) {
			if (item.controller) {
				item.controller.abort();
				item.controller = null;
			}
			item.sourceFile = null;
			item.preparedFile = null;
		}
		this.items = [];
		this.activeExtractId = null;
		this.activeUploadId = null;
		this.wasBusy = false;
		this.batchTotal = 0;
		this.batchCompleted = 0;
		this.emitChange();
	}

	private emitChange(): void {
		this.deps.onChange?.(this.getSnapshot());
	}

	private halt(reason: "auth" | "submitted"): void {
		if (this.haltedReason !== null) return;
		this.haltedReason = reason;
		for (const item of this.items) {
			if (item.controller) {
				item.controller.abort();
				item.controller = null;
			}
			item.sourceFile = null;
			item.preparedFile = null;
		}
		this.items = [];
		this.activeExtractId = null;
		this.activeUploadId = null;
		this.wasBusy = false;
		this.emitChange();

		if (!this.authOrSubmitNotified) {
			this.authOrSubmitNotified = true;
			if (reason === "auth") {
				this.deps.onAuthError?.();
			} else {
				this.deps.onAlreadySubmitted?.();
			}
		}
	}

	private pump(): void {
		if (this.haltedReason !== null) return;

		this.pumpVideoExtract();
		this.pumpNetworkUpload();

		const snapshot = this.getSnapshot();
		if (this.wasBusy && !snapshot.busy) {
			const succeeded = this.batchCompleted;
			const total = this.batchTotal;
			const errorCount = snapshot.errorCount;
			this.wasBusy = false;
			this.batchTotal = 0;
			this.batchCompleted = 0;
			this.emitChange();
			this.deps.onBatchFinished?.({ succeeded, total, errorCount });
		}
	}

	private pumpVideoExtract(): void {
		if (this.activeExtractId !== null) return;
		const nextVideo = this.items.find(
			(item) =>
				item.status === "queued" &&
				item.isVideo &&
				item.preparedFile === null &&
				item.sourceFile !== null,
		);
		if (!nextVideo || !nextVideo.sourceFile) return;

		const videoFile = nextVideo.sourceFile;
		const videoMime = nextVideo.sourceType;
		const controller = new AbortController();

		this.activeExtractId = nextVideo.id;
		nextVideo.status = "extracting";
		nextVideo.extractProgress = null;
		nextVideo.controller = controller;
		this.emitChange();

		void this.deps
			.extractAudio(videoFile, videoMime, { signal: controller.signal })
			.then((result) => {
				if (this.activeExtractId === nextVideo.id) {
					this.activeExtractId = null;
				}
				nextVideo.controller = null;

				if (
					this.haltedReason !== null ||
					!this.items.some((entry) => entry.id === nextVideo.id)
				) {
					return;
				}

				if (
					controller.signal.aborted ||
					(!result.ok && result.code === "aborted")
				) {
					nextVideo.sourceFile = null;
					this.items = this.items.filter((entry) => entry.id !== nextVideo.id);
					this.batchTotal = Math.max(this.batchCompleted, this.batchTotal - 1);
					this.deps.onItemCancelled?.(clonePublicItem(nextVideo), "extract");
					this.emitChange();
					this.pump();
					return;
				}

				if (!result.ok) {
					nextVideo.status = "error";
					nextVideo.retryable = result.retryable;
					nextVideo.errorMessage = result.message;
					if (!result.retryable) {
						nextVideo.sourceFile = null;
					}
					this.emitChange();
					this.pump();
					return;
				}

				nextVideo.preparedFile = result.file;
				nextVideo.preparedType = result.type;
				nextVideo.extractedFrom = {
					name: nextVideo.sourceName,
					size: nextVideo.sourceSize,
				};
				nextVideo.displayName = result.file.name;
				nextVideo.displaySize = result.file.size;
				nextVideo.displayType = result.type;
				// Nhả ngay reference File video gốc để giải phóng bộ nhớ trình duyệt.
				nextVideo.sourceFile = null;
				nextVideo.status = "queued";
				this.emitChange();
				this.pump();
			})
			.catch(() => {
				if (this.activeExtractId === nextVideo.id) {
					this.activeExtractId = null;
				}
				nextVideo.controller = null;

				if (
					this.haltedReason !== null ||
					!this.items.some((entry) => entry.id === nextVideo.id)
				) {
					return;
				}

				if (controller.signal.aborted) {
					nextVideo.sourceFile = null;
					this.items = this.items.filter((entry) => entry.id !== nextVideo.id);
					this.batchTotal = Math.max(this.batchCompleted, this.batchTotal - 1);
					this.deps.onItemCancelled?.(clonePublicItem(nextVideo), "extract");
					this.emitChange();
					this.pump();
					return;
				}

				nextVideo.status = "error";
				nextVideo.retryable = true;
				nextVideo.errorMessage =
					"Quá trình tách âm thanh bị gián đoạn. Hãy bấm Thử lại hoặc chọn file ghi âm trực tiếp.";
				this.emitChange();
				this.pump();
			});
	}

	private pumpNetworkUpload(): void {
		if (this.activeUploadId !== null) return;
		// Strict FIFO: chỉ upload phần tử non-error đứng ĐẦU hàng đợi.
		// Nếu phần tử đầu là video đang tách, đợi phần tử đó tách xong để giữ thứ tự 1..N;
		// nếu phần tử đầu lỗi hoặc bị hủy, nó đã không còn là non-error nên item kế tiếp chạy ngay.
		const head = this.items.find((item) => isInFlightStatus(item.status));
		if (!head) return;
		if (
			head.status !== "queued" ||
			head.preparedFile === null ||
			head.preparedType === null
		) {
			return;
		}

		const uploadFile = head.preparedFile;
		const uploadType = head.preparedType;
		const controller = new AbortController();

		this.activeUploadId = head.id;
		head.status = "uploading";
		head.uploadProgress = 0;
		head.controller = controller;
		this.emitChange();

		void this.deps
			.uploadFile(uploadFile, uploadType, {
				signal: controller.signal,
				onProgress: (fraction) => {
					if (
						controller.signal.aborted ||
						this.haltedReason !== null ||
						this.activeUploadId !== head.id
					) {
						return;
					}
					const clamped = Math.max(0, Math.min(1, fraction));
					head.uploadProgress = clamped;
					if (clamped >= 1) {
						head.status = "processing";
					}
					this.emitChange();
				},
			})
			.then((response) => {
				if (this.activeUploadId === head.id) {
					this.activeUploadId = null;
				}
				head.controller = null;

				if (this.haltedReason !== null) return;

				this.items = this.items.filter((entry) => entry.id !== head.id);
				this.batchCompleted += 1;
				this.deps.onItemUploaded?.(response, {
					preparedFile: uploadFile,
					extractedFrom: head.extractedFrom,
					fingerprint: head.fingerprint,
				});
				this.emitChange();
				this.pump();
			})
			.catch((error: unknown) => {
				if (this.activeUploadId === head.id) {
					this.activeUploadId = null;
				}
				head.controller = null;

				if (this.haltedReason !== null) return;

				const failure = uploadFailure(error);
				switch (failure.action) {
					case "cancelled":
						head.sourceFile = null;
						head.preparedFile = null;
						this.items = this.items.filter((entry) => entry.id !== head.id);
						this.batchTotal = Math.max(
							this.batchCompleted,
							this.batchTotal - 1,
						);
						this.deps.onItemCancelled?.(clonePublicItem(head), "upload");
						this.deps.onRefetch?.();
						this.emitChange();
						this.pump();
						return;

					case "reauth":
						this.halt("auth");
						return;

					case "submitted":
						this.halt("submitted");
						return;

					case "limit": {
						head.status = "error";
						head.retryable = false;
						head.errorMessage = failure.message;
						head.sourceFile = null;
						head.preparedFile = null;
						// Hủy các file đang chờ hoặc đang tách gối đầu phía sau khi server báo đã đạt trần 10 file.
						const droppedIds = new Set<string>();
						for (const item of this.items) {
							if (item.id === head.id) continue;
							if (item.status === "extracting") {
								item.controller?.abort();
								item.controller = null;
								droppedIds.add(item.id);
							} else if (item.status === "queued") {
								item.sourceFile = null;
								item.preparedFile = null;
								droppedIds.add(item.id);
							}
						}
						if (droppedIds.size > 0) {
							this.items = this.items.filter(
								(entry) => !droppedIds.has(entry.id),
							);
							this.activeExtractId = null;
						}
						this.batchTotal = this.batchCompleted;
						this.wasBusy = false;
						this.deps.onNotice?.({
							tone: "destructive",
							message: failure.message,
						});
						this.deps.onRefetch?.();
						this.emitChange();
						this.pump();
						return;
					}

					case "notice":
						head.sourceFile = null;
						head.preparedFile = null;
						this.items = this.items.filter((entry) => entry.id !== head.id);
						this.deps.onNotice?.({
							tone: "warn",
							message: failure.message,
						});
						this.deps.onRefetch?.();
						this.emitChange();
						this.pump();
						return;

					case "show":
						head.status = "error";
						head.retryable = failure.retryable;
						head.errorMessage = failure.message;
						if (!failure.retryable) {
							head.sourceFile = null;
							head.preparedFile = null;
						}
						if (failure.refetch) {
							this.deps.onRefetch?.();
						}
						this.emitChange();
						this.pump();
				}
			});
	}
}
