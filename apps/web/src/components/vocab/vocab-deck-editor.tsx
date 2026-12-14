import {
	QUIZ_MEDIA_MAX_BYTES,
	VOCAB_ERROR_CODES,
	type VocabTeacherWord,
} from "@teacher-os/api/contracts";
import {
	resolveLibraryAudioMimeType,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	resolveVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
} from "@teacher-os/api/lib/vocab-media";
import { SparklesIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";
import { VocabCsvImportDialog } from "./vocab-csv-import-dialog";
import { VocabWordRow } from "./vocab-word-row";

export function prepareVocabAudioUpload(
	file: File,
):
	| { ok: true; contentType: string; encodedFileName: string }
	| { ok: false; message: string } {
	if (sanitizeMediaFileName(file.name) === null) {
		return {
			ok: false,
			message: "Tên file âm thanh không hợp lệ (tối đa 200 ký tự).",
		};
	}
	const contentType = resolveLibraryAudioMimeType(file.name, file.type);
	if (!contentType) {
		return {
			ok: false,
			message:
				"Định dạng âm thanh không hỗ trợ (chỉ nhận MP3, M4A, WAV, AAC, OGG, WEBM).",
		};
	}
	if (file.size <= 0) {
		return { ok: false, message: "File âm thanh rỗng." };
	}
	if (file.size > QUIZ_MEDIA_MAX_BYTES) {
		return {
			ok: false,
			message: "Dung lượng file âm thanh vượt quá 50 MB.",
		};
	}
	return {
		ok: true,
		contentType,
		encodedFileName: encodeURIComponent(file.name),
	};
}

export function prepareVocabImageUpload(
	file: File,
):
	| { ok: true; contentType: string; encodedFileName: string }
	| { ok: false; message: string } {
	if (sanitizeMediaFileName(file.name) === null) {
		return {
			ok: false,
			message: "Tên file ảnh không hợp lệ (tối đa 200 ký tự).",
		};
	}
	const contentType = resolveVocabImageMimeType(file.name, file.type);
	if (!contentType) {
		return {
			ok: false,
			message: "Định dạng ảnh không hỗ trợ (chỉ nhận PNG, JPG, JPEG, WEBP).",
		};
	}
	if (file.size <= 0) {
		return { ok: false, message: "File ảnh rỗng." };
	}
	if (file.size > VOCAB_IMAGE_MAX_BYTES) {
		return {
			ok: false,
			message: "Dung lượng file ảnh vượt quá 5 MB.",
		};
	}
	return {
		ok: true,
		contentType,
		encodedFileName: encodeURIComponent(file.name),
	};
}

function generateImageErrorMessage(status: number, code?: string): string {
	if (code === VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED || status === 503) {
		return "Tính năng tạo ảnh AI chưa được cấu hình trên máy chủ.";
	}
	if (code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED || status === 429) {
		return "Dịch vụ tạo ảnh AI đang bận, vui lòng thử lại sau ít giây.";
	}
	if (code === VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED || status === 422) {
		return "Nội dung từ vựng bị bộ lọc an toàn từ chối tạo ảnh.";
	}
	if (code === VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT || status === 504) {
		return "Quá thời gian chờ tạo ảnh AI, vui lòng thử lại.";
	}
	return "Không tạo được ảnh minh họa AI.";
}

interface BulkImageProgress {
	active: boolean;
	current: number;
	total: number;
	succeeded: number;
	failed: number;
	currentWord: string;
}

/**
 * Editor soạn từ vựng của một deck (#359, #1149, #1171). Words load per-deck qua
 * GET /api/kernel/vocab/decks/:deckId/words (KHÔNG qua snapshot —
 * tránh phình payload org-wide). Upload audio/image đi thẳng PUT/DELETE
 * /api/kernel/vocab/words/:wordId/(audio|image).
 */
export function VocabDeckEditorDialog({
	deckId,
	deckTitle,
	onClose,
}: {
	deckId: string;
	deckTitle?: string;
	onClose: () => void;
}) {
	const { data, dispatch } = useData();
	const resolvedDeckTitle =
		deckTitle ??
		data.vocabDecks.find((deck) => deck.id === deckId)?.title ??
		"Bộ từ vựng";
	const [words, setWords] = useState<VocabTeacherWord[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [savingId, setSavingId] = useState<string | null>(null);
	const [uploadingWordId, setUploadingWordId] = useState<string | null>(null);
	const [generatingWordId, setGeneratingWordId] = useState<string | null>(null);
	const [bulkProgress, setBulkProgress] = useState<BulkImageProgress | null>(
		null,
	);
	const [csvImportOpen, setCsvImportOpen] = useState(false);
	const draftCounterRef = useRef(0);
	const mountedRef = useRef(true);
	const bulkCancelRef = useRef(false);
	const bulkAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			bulkCancelRef.current = true;
			bulkAbortRef.current?.abort();
		};
	}, []);

	const loadWords = useCallback(async () => {
		setLoading(true);
		setLoadError(false);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/decks/${deckId}/words`,
				{
					credentials: "include",
				},
			);
			if (!res.ok) throw new Error(`Failed: ${res.status}`);
			const body = (await res.json()) as { words: VocabTeacherWord[] };
			setWords(body.words);
		} catch {
			setLoadError(true);
		} finally {
			setLoading(false);
		}
	}, [deckId]);

	useEffect(() => {
		void loadWords();
	}, [loadWords]);

	const handleAddRow = () => {
		draftCounterRef.current += 1;
		const draftId = `draft-${draftCounterRef.current}`;
		setWords((prev) => [
			...prev,
			{
				id: draftId,
				deckId,
				word: "",
				entryType: "word",
				ipa: null,
				pos: null,
				translation: "",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				paraphrasePairs: [],
				sortOrder: prev.length,
			},
		]);
	};

	const handleSaveRow = async (row: VocabTeacherWord) => {
		if (savingId || generatingWordId || bulkProgress?.active) return;
		const word = row.word.trim();
		if (word.length === 0) {
			toast.error("Từ vựng không được để trống.");
			return;
		}
		setSavingId(row.id);
		try {
			const isDraft = row.id.startsWith("draft-");
			const cleanIpa = row.ipa?.trim() ?? "";
			const cleanPos = row.pos?.trim() ?? "";
			const cleanExample = row.example?.trim() ?? "";
			const action = {
				type: "upsert-vocab-word" as const,
				payload: {
					deckId,
					...(isDraft ? {} : { id: row.id }),
					word,
					entryType: row.entryType ?? "word",
					ipa: cleanIpa.length > 0 ? cleanIpa : null,
					pos: cleanPos.length > 0 ? cleanPos : null,
					translation: row.translation,
					example: cleanExample.length > 0 ? cleanExample : null,
					synonyms: row.synonyms ?? [],
					paraphrasePairs: row.paraphrasePairs ?? [],
					sortOrder: row.sortOrder,
				},
			};
			const result = await dispatch(action);
			if (result.kind !== "refreshed") return; // lỗi đã báo bởi command bus
			await loadWords();
		} finally {
			setSavingId(null);
		}
	};

	const handleRemoveRow = async (wordId: string) => {
		if (savingId || generatingWordId || bulkProgress?.active) return;
		if (wordId.startsWith("draft-")) {
			setWords((prev) => prev.filter((w) => w.id !== wordId));
			return;
		}
		setSavingId(wordId);
		try {
			const result = await dispatch({ type: "remove-vocab-word", wordId });
			if (result.kind !== "refreshed") return; // lỗi đã báo bởi command bus
			await loadWords();
		} finally {
			setSavingId(null);
		}
	};

	const handleUploadAudio = async (
		wordId: string,
		file: File,
	): Promise<"ok" | "error"> => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return "error";
		}
		const prepared = prepareVocabAudioUpload(file);
		if (!prepared.ok) {
			toast.error(prepared.message);
			return "error";
		}
		setUploadingWordId(wordId);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/audio`,
				{
					method: "PUT",
					credentials: "include",
					headers: {
						"Content-Type": prepared.contentType,
						"X-File-Name": prepared.encodedFileName,
					},
					body: file,
				},
			);
			if (!res.ok) {
				if (res.status === 415) {
					toast.error(
						"Định dạng âm thanh không hợp lệ hoặc nội dung file không khớp đuôi file.",
					);
				} else if (res.status === 413) {
					toast.error("Dung lượng file âm thanh vượt quá 50 MB.");
				} else {
					toast.error("Không upload được file âm thanh phát âm.");
				}
				return "error";
			}
			await loadWords();
			return "ok";
		} catch {
			toast.error("Không upload được file âm thanh phát âm.");
			return "error";
		} finally {
			setUploadingWordId(null);
		}
	};

	const handleDeleteAudio = async (wordId: string): Promise<"ok" | "error"> => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return "error";
		}
		setUploadingWordId(wordId);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/audio`,
				{
					method: "DELETE",
					credentials: "include",
				},
			);
			if (!res.ok) {
				toast.error("Không xoá được file âm thanh.");
				return "error";
			}
			await loadWords();
			toast.success("Đã xoá âm thanh.");
			return "ok";
		} catch {
			toast.error("Không xoá được file âm thanh.");
			return "error";
		} finally {
			setUploadingWordId(null);
		}
	};

	const handleUploadImage = async (
		wordId: string,
		file: File,
	): Promise<"ok" | "error"> => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return "error";
		}
		const prepared = prepareVocabImageUpload(file);
		if (!prepared.ok) {
			toast.error(prepared.message);
			return "error";
		}
		setUploadingWordId(wordId);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/image`,
				{
					method: "PUT",
					credentials: "include",
					headers: {
						"Content-Type": prepared.contentType,
						"X-File-Name": prepared.encodedFileName,
					},
					body: file,
				},
			);
			if (!res.ok) {
				if (res.status === 415) {
					toast.error(
						"Định dạng ảnh không hợp lệ hoặc nội dung file không khớp đuôi file.",
					);
				} else if (res.status === 413) {
					toast.error("Dung lượng file ảnh vượt quá 5 MB.");
				} else {
					toast.error("Không upload được ảnh minh họa.");
				}
				return "error";
			}
			await loadWords();
			toast.success("Đã lưu ảnh minh họa.");
			return "ok";
		} catch {
			toast.error("Không upload được ảnh minh họa.");
			return "error";
		} finally {
			setUploadingWordId(null);
		}
	};

	const handleDeleteImage = async (wordId: string): Promise<"ok" | "error"> => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return "error";
		}
		setUploadingWordId(wordId);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/image`,
				{
					method: "DELETE",
					credentials: "include",
				},
			);
			if (!res.ok) {
				toast.error("Không xoá được ảnh minh họa.");
				return "error";
			}
			await loadWords();
			toast.success("Đã xoá ảnh minh họa.");
			return "ok";
		} catch {
			toast.error("Không xoá được ảnh minh họa.");
			return "error";
		} finally {
			setUploadingWordId(null);
		}
	};

	const requestGenerateWordImage = async (
		wordId: string,
		opts: { force: boolean; signal?: AbortSignal },
	): Promise<
		| { ok: true; imageKey: string }
		| { ok: false; status: number; code?: string; aborted?: boolean }
	> => {
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/image/generate`,
				{
					method: "POST",
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ force: opts.force }),
					signal: opts.signal,
				},
			);
			const payload = (await res.json().catch(() => ({}))) as {
				imageKey?: string;
				code?: string;
			};
			if (!res.ok || !payload.imageKey) {
				return { ok: false, status: res.status, code: payload.code };
			}
			const nextImageKey = payload.imageKey;
			if (mountedRef.current) {
				// Cập nhật tại chỗ để bảo toàn các dòng draft-* hoặc chỉnh sửa chưa lưu.
				setWords((prev) =>
					prev.map((w) =>
						w.id === wordId
							? { ...w, imageKey: nextImageKey, imageUrl: null }
							: w,
					),
				);
			}
			return { ok: true, imageKey: nextImageKey };
		} catch (error) {
			if (
				opts.signal?.aborted ||
				(error instanceof DOMException && error.name === "AbortError")
			) {
				return { ok: false, status: 0, aborted: true };
			}
			return { ok: false, status: 0 };
		}
	};

	const handleGenerateImage = async (
		wordId: string,
		opts: { force: boolean },
	): Promise<"ok" | "error"> => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return "error";
		}
		setGeneratingWordId(wordId);
		try {
			const result = await requestGenerateWordImage(wordId, {
				force: opts.force,
			});
			if (!result.ok) {
				toast.error(generateImageErrorMessage(result.status, result.code));
				return "error";
			}
			toast.success("Đã tạo ảnh minh họa AI.");
			return "ok";
		} finally {
			if (mountedRef.current) {
				setGeneratingWordId(null);
			}
		}
	};

	const savedWordsMissingImage = words.filter(
		(w) => !w.id.startsWith("draft-") && !w.imageKey && !w.imageUrl,
	);

	const handleStopBulkGenerate = () => {
		bulkCancelRef.current = true;
		bulkAbortRef.current?.abort();
	};

	const handleGenerateMissingImages = async () => {
		if (
			savingId ||
			uploadingWordId ||
			generatingWordId ||
			bulkProgress?.active
		) {
			return;
		}
		const targets = savedWordsMissingImage;
		if (targets.length === 0) return;

		bulkCancelRef.current = false;
		const controller = new AbortController();
		bulkAbortRef.current = controller;

		let succeeded = 0;
		let failed = 0;
		let consecutiveRateLimits = 0;
		let abortedEarlyMessage: string | null = null;

		try {
			for (let idx = 0; idx < targets.length; idx += 1) {
				if (bulkCancelRef.current || !mountedRef.current) break;
				const target = targets[idx];
				if (!target) continue;

				setGeneratingWordId(target.id);
				setBulkProgress({
					active: true,
					current: idx + 1,
					total: targets.length,
					succeeded,
					failed,
					currentWord: target.word,
				});

				const res = await requestGenerateWordImage(target.id, {
					force: false,
					signal: controller.signal,
				});

				if (res.ok) {
					succeeded += 1;
					consecutiveRateLimits = 0;
				} else if (res.aborted || bulkCancelRef.current) {
					break;
				} else if (
					res.status === 409 &&
					res.code === VOCAB_ERROR_CODES.IMAGE_ALREADY_EXISTS
				) {
					// Từ đã có ảnh trong lúc chờ -> bỏ qua êm.
					consecutiveRateLimits = 0;
				} else if (
					res.status === 503 ||
					res.code === VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED
				) {
					abortedEarlyMessage = generateImageErrorMessage(res.status, res.code);
					break;
				} else {
					failed += 1;
					if (
						res.status === 429 ||
						res.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED
					) {
						consecutiveRateLimits += 1;
						if (consecutiveRateLimits >= 2) {
							abortedEarlyMessage = generateImageErrorMessage(
								res.status,
								res.code,
							);
							break;
						}
					} else {
						consecutiveRateLimits = 0;
					}
				}
			}
		} finally {
			bulkAbortRef.current = null;
			if (mountedRef.current) {
				setGeneratingWordId(null);
				setBulkProgress(null);
			}
		}

		if (!mountedRef.current) return;
		if (abortedEarlyMessage) {
			toast.error(abortedEarlyMessage);
		} else if (bulkCancelRef.current) {
			toast.info(
				`Đã dừng tạo ảnh AI (hoàn thành ${succeeded}/${targets.length} từ).`,
			);
		} else if (failed > 0) {
			toast.warning(
				`Đã tạo ${succeeded}/${targets.length} ảnh AI (${failed} từ lỗi).`,
			);
		} else {
			toast.success(
				`Đã tạo xong ${succeeded}/${targets.length} ảnh minh họa AI.`,
			);
		}
	};

	const handleCloseDialog = () => {
		if (bulkProgress?.active) {
			handleStopBulkGenerate();
		}
		onClose();
	};

	return (
		<>
			<Modal
				open
				onClose={handleCloseDialog}
				size="xl"
				scrollableBody
				title="Soạn từ vựng"
				description={resolvedDeckTitle}
				footer={
					<Button type="button" onClick={handleCloseDialog}>
						Hoàn tất
					</Button>
				}
			>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<p className="text-muted-foreground text-sm">
						Thêm, sửa hoặc xoá từng từ/cụm từ, từ đồng nghĩa, file âm thanh
						(MP3/M4A/WAV) và ảnh minh họa (PNG/JPG/WEBP ≤ 5 MB).
					</p>
					<div className="flex flex-wrap items-center gap-2">
						{savedWordsMissingImage.length > 0 && !bulkProgress?.active ? (
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-editor-generate-all-images-btn"
								disabled={Boolean(
									savingId || uploadingWordId || generatingWordId,
								)}
								onClick={() => void handleGenerateMissingImages()}
							>
								<SparklesIcon className="size-3.5" aria-hidden="true" />
								Tạo ảnh AI ({savedWordsMissingImage.length} từ thiếu)
							</Button>
						) : null}
						<Button
							type="button"
							size="sm"
							variant="secondary"
							data-testid="vocab-editor-import-csv-btn"
							disabled={Boolean(bulkProgress?.active)}
							onClick={() => setCsvImportOpen(true)}
						>
							Import CSV
						</Button>
					</div>
				</div>

				{bulkProgress?.active ? (
					<div
						role="status"
						aria-live="polite"
						data-testid="vocab-bulk-image-progress"
						className="mt-3 space-y-2 rounded-md border border-border bg-muted/50 p-3"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<p className="text-foreground text-xs tabular-nums">
								Đang tạo ảnh AI ({bulkProgress.current}/{bulkProgress.total}):{" "}
								<span className="font-medium">{bulkProgress.currentWord}</span>
							</p>
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-bulk-image-stop-btn"
								onClick={handleStopBulkGenerate}
							>
								Dừng
							</Button>
						</div>
						<div className="h-2 w-full overflow-hidden rounded-full bg-muted">
							<div
								className="h-full bg-primary transition-all"
								style={{
									width: `${Math.round(
										(bulkProgress.current / Math.max(1, bulkProgress.total)) *
											100,
									)}%`,
								}}
							/>
						</div>
					</div>
				) : null}

				{loading ? (
					<p className="py-6 text-center text-muted-foreground text-sm">
						Đang tải danh sách từ...
					</p>
				) : loadError ? (
					<div className="space-y-3 py-6 text-center">
						<p className="text-muted-foreground text-sm">
							Không tải được danh sách từ vựng.
						</p>
						<Button
							size="sm"
							variant="secondary"
							onClick={() => void loadWords()}
						>
							Thử lại
						</Button>
					</div>
				) : (
					<div className="space-y-2">
						{words.map((row) => (
							<VocabWordRow
								key={row.id}
								row={row}
								saving={savingId === row.id || uploadingWordId === row.id}
								generatingImage={generatingWordId === row.id}
								bulkGenerating={
									Boolean(bulkProgress?.active) ||
									(generatingWordId !== null && generatingWordId !== row.id)
								}
								onSave={handleSaveRow}
								onRemove={handleRemoveRow}
								onUploadAudio={handleUploadAudio}
								onDeleteAudio={handleDeleteAudio}
								onUploadImage={handleUploadImage}
								onDeleteImage={handleDeleteImage}
								onGenerateImage={handleGenerateImage}
							/>
						))}
						<Button
							size="sm"
							variant="secondary"
							data-testid="vocab-add-word-btn"
							onClick={handleAddRow}
							className="mt-3 w-full"
						>
							+ Thêm từ
						</Button>
					</div>
				)}
			</Modal>
			<VocabCsvImportDialog
				open={csvImportOpen}
				mode="append-words"
				deckId={deckId}
				deckTitle={resolvedDeckTitle}
				onImported={loadWords}
				onClose={() => setCsvImportOpen(false)}
			/>
		</>
	);
}
