import { useQuery, useQueryClient } from "@tanstack/react-query";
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
	isEnglishDeckLang,
	isVieneuAudioKey,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import {
	resolveVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
} from "@teacher-os/api/lib/vocab-media";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import { stopAllAppAudio } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { SparklesIcon, Volume2Icon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import { reauth } from "@/lib/reauth";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";
import {
	vocabDeckWordsQueryKey,
	vocabDeckWordsQueryOptions,
} from "@/lib/repos/vocab-deck-words";
import {
	IMPORT_CSV_LABEL,
	VocabCsvImportDialog,
} from "./vocab-csv-import-dialog";
import { VocabWordRow } from "./vocab-word-row";

export const AUTO_AUDIO_POLL_DELAYS_MS = [2_500, 6_000, 12_000] as const;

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
	if (
		code === VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED ||
		(status === 503 && code !== MAINTENANCE_CODE)
	) {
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

export function generateAudioErrorMessage(
	status: number,
	code?: string,
): string {
	if (
		code === VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED ||
		(status === 503 && code !== MAINTENANCE_CODE)
	) {
		return "Tính năng tạo audio AI chưa được cấu hình trên máy chủ.";
	}
	if (code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED) {
		return "Tài khoản VieNeu đã hết hạn mức token tạo audio AI. Vui lòng nạp thêm hoặc tải file tay.";
	}
	if (code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED || status === 429) {
		return "Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây.";
	}
	if (code === VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT || status === 422) {
		return "Từ vựng này không có nội dung đọc hợp lệ để tạo audio AI.";
	}
	if (code === VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT || status === 504) {
		return "Quá thời gian chờ tạo audio AI, vui lòng thử lại.";
	}
	if (code === VOCAB_ERROR_CODES.WORD_NOT_FOUND || status === 404) {
		return "Không tìm thấy từ vựng. Vui lòng tải lại danh sách.";
	}
	if (code === VOCAB_ERROR_CODES.AUDIO_GEN_FAILED || status === 502) {
		return "Không tạo được audio phát âm AI. Bạn có thể thử lại hoặc tải file tay.";
	}
	return "Không tạo được audio phát âm AI.";
}

interface BulkImageProgress {
	active: boolean;
	current: number;
	total: number;
	succeeded: number;
	failed: number;
	currentWord: string;
}

interface BulkAudioProgress {
	active: boolean;
	current: number;
	total: number;
	succeeded: number;
	skipped: number;
	failed: number;
	currentWord: string;
}

/**
 * Editor soạn từ vựng của một deck (#359, #1149, #1171, VieNeu Michael audio).
 * Words load per-deck qua GET /api/kernel/vocab/decks/:deckId/words (KHÔNG qua
 * snapshot — tránh phình payload org-wide). Upload audio/image đi thẳng
 * PUT/DELETE /api/kernel/vocab/words/:wordId/(audio|image).
 */
export function VocabDeckEditorDialog({
	deckId,
	deckTitle,
	deckLang,
	autoAudioPollDelaysMs = AUTO_AUDIO_POLL_DELAYS_MS,
	onClose,
}: {
	deckId: string;
	deckTitle?: string;
	deckLang?: string | null;
	autoAudioPollDelaysMs?: readonly number[];
	onClose: () => void;
}) {
	const { data, dispatch } = useData();
	const queryClient = useQueryClient();
	const currentDeck = data.vocabDecks.find((deck) => deck.id === deckId);
	const resolvedDeckTitle = deckTitle ?? currentDeck?.title ?? "Bộ từ vựng";
	const isEnglishDeck = isEnglishDeckLang(deckLang ?? currentDeck?.lang);

	const wordsQuery = useQuery(vocabDeckWordsQueryOptions(deckId));
	const serverWords = wordsQuery.data ?? [];
	const [draftRows, setDraftRows] = useState<VocabTeacherWord[]>([]);
	const words = useMemo(
		() => [...serverWords, ...draftRows],
		[serverWords, draftRows],
	);
	const loading = wordsQuery.isPending;
	const loadError = wordsQuery.isError && !wordsQuery.data;
	const [savingId, setSavingId] = useState<string | null>(null);
	const [uploadingWordId, setUploadingWordId] = useState<string | null>(null);
	const [generatingWordId, setGeneratingWordId] = useState<string | null>(null);
	const [generatingAudioWordId, setGeneratingAudioWordId] = useState<
		string | null
	>(null);
	const [bulkProgress, setBulkProgress] = useState<BulkImageProgress | null>(
		null,
	);
	const [bulkAudioProgress, setBulkAudioProgress] =
		useState<BulkAudioProgress | null>(null);
	const [csvImportOpen, setCsvImportOpen] = useState(false);
	const draftCounterRef = useRef(0);
	const mountedRef = useRef(true);
	const bulkCancelRef = useRef(false);
	const bulkAbortRef = useRef<AbortController | null>(null);
	const bulkAudioCancelRef = useRef(false);
	const bulkAudioAbortRef = useRef<AbortController | null>(null);
	const audioPollAbortRef = useRef<AbortController | null>(null);
	const audioPollTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

	const cancelAudioBackgroundPoll = useCallback(() => {
		for (const timer of audioPollTimersRef.current) {
			clearTimeout(timer);
		}
		audioPollTimersRef.current = [];
		audioPollAbortRef.current?.abort();
		audioPollAbortRef.current = null;
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			bulkCancelRef.current = true;
			bulkAbortRef.current?.abort();
			bulkAudioCancelRef.current = true;
			bulkAudioAbortRef.current?.abort();
			cancelAudioBackgroundPoll();
		};
	}, [cancelAudioBackgroundPoll]);

	useEffect(() => {
		setDraftRows([]);
		cancelAudioBackgroundPoll();
	}, [deckId, cancelAudioBackgroundPoll]);

	const refreshServerWords = useCallback(async (): Promise<
		VocabTeacherWord[] | null
	> => {
		const res = await wordsQuery.refetch();
		return res.isError ? null : (res.data ?? null);
	}, [wordsQuery]);

	const scheduleAudioBackgroundPoll = useCallback(
		(opts?: { watchChangedKeys?: ReadonlyMap<string, string> }) => {
			if (!isEnglishDeck || autoAudioPollDelaysMs.length === 0) return;
			cancelAudioBackgroundPoll();
			const controller = new AbortController();
			audioPollAbortRef.current = controller;
			const watchChangedKeys = opts?.watchChangedKeys;
			const capturedDeckId = deckId;

			for (const delayMs of autoAudioPollDelaysMs) {
				const timer = setTimeout(() => {
					if (
						controller.signal.aborted ||
						!mountedRef.current ||
						audioPollAbortRef.current !== controller
					) {
						return;
					}
					void (async () => {
						try {
							const res = await fetch(
								`${getApiBaseUrl()}/api/kernel/vocab/decks/${encodeURIComponent(capturedDeckId)}/words`,
								{
									credentials: "include",
									cache: "no-store",
									signal: controller.signal,
								},
							);
							if (!res.ok) return;
							const body = (await res.json()) as {
								words?: VocabTeacherWord[];
							};
							if (
								!Array.isArray(body.words) ||
								controller.signal.aborted ||
								!mountedRef.current ||
								audioPollAbortRef.current !== controller
							) {
								return;
							}
							const serverAudioById = new Map<
								string,
								{ audioKey: string | null; audioUrl: string | null }
							>();
							let allHaveAudio = true;
							for (const sw of body.words) {
								const nextAudioKey = sw.audioKey ?? null;
								const nextAudioUrl = sw.audioUrl ?? null;
								serverAudioById.set(sw.id, {
									audioKey: nextAudioKey,
									audioUrl: nextAudioUrl,
								});
								if (!nextAudioKey && !nextAudioUrl) {
									allHaveAudio = false;
								}
							}
							let allWatchedUpdated = true;
							if (watchChangedKeys) {
								for (const [id, oldKey] of watchChangedKeys) {
									const latest = serverAudioById.get(id);
									if (!latest || latest.audioKey === oldKey) {
										allWatchedUpdated = false;
										break;
									}
								}
							}
							// Chỉ merge audioKey/audioUrl vào cache serverWords; bảo toàn tuyệt đối draftRows và input đang gõ dở.
							queryClient.setQueryData<VocabTeacherWord[]>(
								vocabDeckWordsQueryKey(capturedDeckId),
								(prev) => {
									if (!prev) return prev;
									let changed = false;
									const next = prev.map((w) => {
										const serverAudio = serverAudioById.get(w.id);
										if (!serverAudio) return w;
										if (!serverAudio.audioKey && !serverAudio.audioUrl) {
											return w;
										}
										if (
											(w.audioKey ?? null) === serverAudio.audioKey &&
											(w.audioUrl ?? null) === serverAudio.audioUrl
										) {
											return w;
										}
										changed = true;
										return {
											...w,
											audioKey: serverAudio.audioKey,
											audioUrl: serverAudio.audioUrl,
										};
									});
									return changed ? next : prev;
								},
							);
							if (allHaveAudio && allWatchedUpdated) {
								cancelAudioBackgroundPoll();
							}
						} catch {
							// Polling nền im lặng: tuyệt đối không bắn toast lỗi.
						}
					})();
				}, delayMs);
				audioPollTimersRef.current.push(timer);
			}
		},
		[
			autoAudioPollDelaysMs,
			cancelAudioBackgroundPoll,
			deckId,
			isEnglishDeck,
			queryClient,
		],
	);

	const anyBulkActive = Boolean(
		bulkProgress?.active || bulkAudioProgress?.active,
	);
	const anyBusy = Boolean(
		savingId ||
			uploadingWordId ||
			generatingWordId ||
			generatingAudioWordId ||
			anyBulkActive,
	);

	const handleAddRow = () => {
		draftCounterRef.current += 1;
		const draftId = `draft-${draftCounterRef.current}`;
		setDraftRows((prev) => [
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
				sortOrder: serverWords.length + prev.length,
			},
		]);
	};

	const handleSaveRow = async (row: VocabTeacherWord) => {
		if (anyBusy) return;
		const word = row.word.trim();
		if (word.length === 0) {
			toast.error("Từ vựng không được để trống.");
			return;
		}
		cancelAudioBackgroundPoll();
		const previousWord = serverWords.find((w) => w.id === row.id);
		const isDraft = row.id.startsWith("draft-");
		const capturedDeckId = deckId;
		setSavingId(row.id);
		try {
			const cleanIpa = row.ipa?.trim() ?? "";
			const cleanPos = row.pos?.trim() ?? "";
			const cleanExample = row.example?.trim() ?? "";
			const action = {
				type: "upsert-vocab-word" as const,
				payload: {
					deckId: capturedDeckId,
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
			const refreshed = await refreshServerWords();
			if (isDraft) {
				setDraftRows((prev) => prev.filter((d) => d.id !== row.id));
				if (refreshed === null) {
					if (result.id) {
						const savedId = result.id;
						queryClient.setQueryData<VocabTeacherWord[]>(
							vocabDeckWordsQueryKey(capturedDeckId),
							(prev) => {
								const list = prev ?? [];
								if (list.some((w) => w.id === savedId)) return list;
								return [
									...list,
									{
										...row,
										id: savedId,
										word,
										ipa: cleanIpa.length > 0 ? cleanIpa : null,
										pos: cleanPos.length > 0 ? cleanPos : null,
										example: cleanExample.length > 0 ? cleanExample : null,
									},
								];
							},
						);
					}
					void queryClient.invalidateQueries({
						queryKey: vocabDeckWordsQueryKey(capturedDeckId),
						refetchType: "none",
					});
					toast.warning(
						"Đã lưu từ vựng nhưng chưa tải lại được danh sách mới nhất.",
					);
				}
			}
			if (isEnglishDeck) {
				if (isDraft) {
					scheduleAudioBackgroundPoll();
				} else if (
					previousWord &&
					previousWord.word.trim() !== word &&
					isVieneuAudioKey(previousWord.audioKey) &&
					previousWord.audioKey
				) {
					scheduleAudioBackgroundPoll({
						watchChangedKeys: new Map([[row.id, previousWord.audioKey]]),
					});
				} else if (
					previousWord &&
					!previousWord.audioKey &&
					!previousWord.audioUrl
				) {
					scheduleAudioBackgroundPoll();
				}
			}
		} finally {
			setSavingId(null);
		}
	};

	const handleRemoveRow = async (wordId: string) => {
		if (anyBusy) return;
		if (wordId.startsWith("draft-")) {
			setDraftRows((prev) => prev.filter((w) => w.id !== wordId));
			return;
		}
		cancelAudioBackgroundPoll();
		setSavingId(wordId);
		try {
			const result = await dispatch({ type: "remove-vocab-word", wordId });
			if (result.kind !== "refreshed") return; // lỗi đã báo bởi command bus
			await refreshServerWords();
		} finally {
			setSavingId(null);
		}
	};

	const handleUploadAudio = async (
		wordId: string,
		file: File,
	): Promise<"ok" | "error"> => {
		if (anyBusy) return "error";
		const prepared = prepareVocabAudioUpload(file);
		if (!prepared.ok) {
			toast.error(prepared.message);
			return "error";
		}
		cancelAudioBackgroundPoll();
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
				if (res.status === 401) {
					reauth();
					return "error";
				}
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
			await refreshServerWords();
			return "ok";
		} catch {
			toast.error("Không upload được file âm thanh phát âm.");
			return "error";
		} finally {
			setUploadingWordId(null);
		}
	};

	const handleDeleteAudio = async (wordId: string): Promise<"ok" | "error"> => {
		if (anyBusy) return "error";
		cancelAudioBackgroundPoll();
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
				if (res.status === 401) {
					reauth();
					return "error";
				}
				toast.error("Không xoá được file âm thanh.");
				return "error";
			}
			await refreshServerWords();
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
		if (anyBusy) return "error";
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
				if (res.status === 401) {
					reauth();
					return "error";
				}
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
			await refreshServerWords();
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
		if (anyBusy) return "error";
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
				if (res.status === 401) {
					reauth();
					return "error";
				}
				toast.error("Không xoá được ảnh minh họa.");
				return "error";
			}
			await refreshServerWords();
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
			const capturedDeckId = deckId;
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
			if (res.status === 401) {
				reauth();
				return { ok: false, status: 401 };
			}
			const payload = (await res.json().catch(() => ({}))) as {
				imageKey?: string;
				code?: string;
			};
			if (!res.ok || !payload.imageKey) {
				return { ok: false, status: res.status, code: payload.code };
			}
			const nextImageKey = payload.imageKey;
			if (mountedRef.current) {
				// Cập nhật tại chỗ vào cache serverWords để bảo toàn các dòng draftRows hoặc chỉnh sửa chưa lưu.
				queryClient.setQueryData<VocabTeacherWord[]>(
					vocabDeckWordsQueryKey(capturedDeckId),
					(prev) =>
						prev
							? prev.map((w) =>
									w.id === wordId
										? { ...w, imageKey: nextImageKey, imageUrl: null }
										: w,
								)
							: prev,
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
		if (anyBusy) return "error";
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

	const requestGenerateWordAudio = async (
		wordId: string,
		opts: { force: boolean; signal?: AbortSignal },
	): Promise<
		| { ok: true; audioKey: string }
		| {
				ok: false;
				status: number;
				code?: string;
				aborted?: boolean;
				existingAudioKey?: string | null;
				existingAudioUrl?: string | null;
		  }
	> => {
		try {
			const capturedDeckId = deckId;
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(wordId)}/audio/generate`,
				{
					method: "POST",
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ force: opts.force }),
					signal: opts.signal,
				},
			);
			if (res.status === 401) {
				reauth();
				return { ok: false, status: 401 };
			}
			const payload = (await res.json().catch(() => ({}))) as {
				audioKey?: string | null;
				audioUrl?: string | null;
				code?: string;
			};
			if (opts.signal?.aborted) {
				return { ok: false, status: 0, aborted: true };
			}
			if (!res.ok || !payload.audioKey) {
				const existingAudioKey =
					typeof payload.audioKey === "string" &&
					payload.audioKey.trim().length > 0
						? payload.audioKey
						: null;
				const existingAudioUrl =
					typeof payload.audioUrl === "string" &&
					payload.audioUrl.trim().length > 0
						? payload.audioUrl
						: null;
				if (
					res.status === 409 &&
					payload.code === VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS &&
					(existingAudioKey || existingAudioUrl) &&
					mountedRef.current
				) {
					// R1: vá cache serverWords tại chỗ để giảm đúng bộ đếm N từ thiếu, giữ nguyên draftRows.
					queryClient.setQueryData<VocabTeacherWord[]>(
						vocabDeckWordsQueryKey(capturedDeckId),
						(prev) =>
							prev
								? prev.map((w) =>
										w.id === wordId
											? {
													...w,
													audioKey: existingAudioKey,
													audioUrl: existingAudioUrl,
												}
											: w,
									)
								: prev,
					);
				}
				return {
					ok: false,
					status: res.status,
					code: payload.code,
					existingAudioKey,
					existingAudioUrl,
				};
			}
			const nextAudioKey = payload.audioKey;
			if (mountedRef.current) {
				queryClient.setQueryData<VocabTeacherWord[]>(
					vocabDeckWordsQueryKey(capturedDeckId),
					(prev) =>
						prev
							? prev.map((w) =>
									w.id === wordId
										? { ...w, audioKey: nextAudioKey, audioUrl: null }
										: w,
								)
							: prev,
				);
			}
			return { ok: true, audioKey: nextAudioKey };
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

	const handleGenerateAudio = async (
		wordId: string,
		opts: { force: boolean },
	): Promise<"ok" | "error"> => {
		if (anyBusy || !isEnglishDeck) return "error";
		cancelAudioBackgroundPoll();
		setGeneratingAudioWordId(wordId);
		try {
			const result = await requestGenerateWordAudio(wordId, {
				force: opts.force,
			});
			if (!result.ok) {
				if (
					result.status === 409 &&
					result.code === VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS
				) {
					if (result.existingAudioKey || result.existingAudioUrl) {
						toast.info("Từ này đã có sẵn audio — đã cập nhật.");
					} else {
						toast.info(
							'Từ này đã có sẵn audio. Bấm "Tạo lại audio" nếu muốn ghi đè.',
						);
					}
					return "error";
				}
				toast.error(generateAudioErrorMessage(result.status, result.code));
				return "error";
			}
			toast.success("Đã tạo audio phát âm giọng Michael.");
			return "ok";
		} finally {
			if (mountedRef.current) {
				setGeneratingAudioWordId(null);
			}
		}
	};

	const savedWordsMissingImage = serverWords.filter(
		(w) => !w.imageKey && !w.imageUrl,
	);
	const savedWordsMissingAudio = serverWords.filter(
		(w) => !w.audioKey && !w.audioUrl,
	);

	const handleStopBulkGenerate = () => {
		bulkCancelRef.current = true;
		bulkAbortRef.current?.abort();
	};

	const handleStopBulkAudioGenerate = () => {
		bulkAudioCancelRef.current = true;
		bulkAudioAbortRef.current?.abort();
	};

	const handleGenerateMissingImages = async () => {
		if (anyBusy) return;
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

	const handleGenerateMissingAudio = async () => {
		if (anyBusy || !isEnglishDeck) return;
		const targets = savedWordsMissingAudio;
		if (targets.length === 0) return;

		cancelAudioBackgroundPoll();
		bulkAudioCancelRef.current = false;
		const controller = new AbortController();
		bulkAudioAbortRef.current = controller;

		let succeeded = 0;
		let skipped = 0;
		let failed = 0;
		let consecutiveRateLimits = 0;
		let abortedEarlyMessage: string | null = null;

		try {
			for (let idx = 0; idx < targets.length; idx += 1) {
				if (bulkAudioCancelRef.current || !mountedRef.current) break;
				const target = targets[idx];
				if (!target) continue;

				setGeneratingAudioWordId(target.id);
				setBulkAudioProgress({
					active: true,
					current: idx + 1,
					total: targets.length,
					succeeded,
					skipped,
					failed,
					currentWord: target.word,
				});

				const res = await requestGenerateWordAudio(target.id, {
					force: false,
					signal: controller.signal,
				});

				if (res.ok) {
					succeeded += 1;
					consecutiveRateLimits = 0;
				} else if (res.aborted || bulkAudioCancelRef.current) {
					break;
				} else if (
					res.status === 409 &&
					res.code === VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS
				) {
					skipped += 1;
					consecutiveRateLimits = 0;
				} else if (
					res.status === 503 ||
					res.code === VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED
				) {
					abortedEarlyMessage = generateAudioErrorMessage(res.status, res.code);
					break;
				} else if (res.code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED) {
					failed += 1;
					abortedEarlyMessage = generateAudioErrorMessage(res.status, res.code);
					break;
				} else if (
					res.status === 429 ||
					res.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED
				) {
					failed += 1;
					consecutiveRateLimits += 1;
					if (consecutiveRateLimits >= 2) {
						abortedEarlyMessage = generateAudioErrorMessage(
							res.status,
							res.code,
						);
						break;
					}
				} else {
					failed += 1;
					consecutiveRateLimits = 0;
				}
			}
		} finally {
			bulkAudioAbortRef.current = null;
			if (mountedRef.current) {
				setGeneratingAudioWordId(null);
				setBulkAudioProgress(null);
			}
		}

		if (!mountedRef.current) return;
		const total = targets.length;
		const processed = succeeded + skipped + failed;
		if (abortedEarlyMessage) {
			const suffix =
				processed > 0
					? ` (đã xong ${succeeded} thành công, ${skipped} bỏ qua, ${failed} thất bại).`
					: "";
			toast.error(`${abortedEarlyMessage}${suffix}`);
		} else if (bulkAudioCancelRef.current) {
			toast.info(
				`Đã dừng tạo audio (${succeeded} thành công, ${skipped} bỏ qua, ${failed} thất bại / ${total} từ).`,
			);
		} else if (succeeded === total && skipped === 0 && failed === 0) {
			toast.success(`Đã tạo xong ${succeeded}/${total} audio giọng Michael.`);
		} else if (skipped === total && succeeded === 0 && failed === 0) {
			toast.info(`Tất cả ${skipped} từ đã có sẵn audio — không cần tạo thêm.`);
		} else if (failed > 0) {
			toast.warning(
				`Hoàn tất tạo audio: ${succeeded} thành công, ${skipped} bỏ qua, ${failed} thất bại (trên ${total} từ).`,
			);
		} else {
			toast.success(
				`Hoàn tất tạo audio: ${succeeded} thành công, ${skipped} bỏ qua, ${failed} thất bại (trên ${total} từ).`,
			);
		}
	};

	const handleCloseDialog = () => {
		if (bulkProgress?.active) {
			handleStopBulkGenerate();
		}
		if (bulkAudioProgress?.active) {
			handleStopBulkAudioGenerate();
		}
		cancelAudioBackgroundPoll();
		stopAllAppAudio();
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
						Thêm, sửa hoặc xoá từng từ/cụm từ, từ đồng nghĩa, âm thanh (upload
						hoặc tạo AI giọng Michael) và ảnh minh họa (PNG/JPG/WEBP ≤ 5 MB).
					</p>
					<div className="flex flex-wrap items-center gap-2">
						{isEnglishDeck &&
						savedWordsMissingAudio.length > 0 &&
						!bulkAudioProgress?.active ? (
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-editor-generate-all-audio-btn"
								disabled={anyBusy}
								onClick={() => void handleGenerateMissingAudio()}
							>
								<Volume2Icon className="size-3.5" aria-hidden="true" />
								Tạo audio ({savedWordsMissingAudio.length} từ thiếu)
							</Button>
						) : null}
						{savedWordsMissingImage.length > 0 && !bulkProgress?.active ? (
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-editor-generate-all-images-btn"
								disabled={anyBusy}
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
							disabled={anyBulkActive}
							onClick={() => setCsvImportOpen(true)}
						>
							{IMPORT_CSV_LABEL}
						</Button>
					</div>
				</div>

				{bulkAudioProgress?.active ? (
					<div
						role="status"
						aria-live="polite"
						data-testid="vocab-bulk-audio-progress"
						className="mt-3 space-y-2 rounded-md border border-border bg-muted/50 p-3"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<p className="text-foreground text-xs tabular-nums">
								Đang tạo audio giọng Michael ({bulkAudioProgress.current}/
								{bulkAudioProgress.total}):{" "}
								<span className="font-medium">
									{bulkAudioProgress.currentWord}
								</span>
							</p>
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-bulk-audio-stop-btn"
								onClick={handleStopBulkAudioGenerate}
							>
								Dừng
							</Button>
						</div>
						{bulkAudioProgress.succeeded +
							bulkAudioProgress.skipped +
							bulkAudioProgress.failed >
						0 ? (
							<p className="text-muted-foreground text-xs tabular-nums">
								Thành công {bulkAudioProgress.succeeded} · Bỏ qua{" "}
								{bulkAudioProgress.skipped} · Lỗi {bulkAudioProgress.failed}
							</p>
						) : null}
						<div
							role="progressbar"
							aria-valuenow={bulkAudioProgress.current}
							aria-valuemin={0}
							aria-valuemax={bulkAudioProgress.total}
							aria-label="Tiến độ tạo audio hàng loạt"
							className="h-2 w-full overflow-hidden rounded-full bg-muted"
						>
							<div
								className="h-full bg-primary transition-all"
								style={{
									width: `${Math.round(
										(bulkAudioProgress.current /
											Math.max(1, bulkAudioProgress.total)) *
											100,
									)}%`,
								}}
							/>
						</div>
					</div>
				) : null}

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
							onClick={() => void refreshServerWords()}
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
								generatingAudio={generatingAudioWordId === row.id}
								isEnglishDeck={isEnglishDeck}
								bulkGenerating={
									anyBulkActive ||
									(generatingWordId !== null && generatingWordId !== row.id) ||
									(generatingAudioWordId !== null &&
										generatingAudioWordId !== row.id)
								}
								onSave={handleSaveRow}
								onRemove={handleRemoveRow}
								onUploadAudio={handleUploadAudio}
								onDeleteAudio={handleDeleteAudio}
								onUploadImage={handleUploadImage}
								onDeleteImage={handleDeleteImage}
								onGenerateImage={handleGenerateImage}
								onGenerateAudio={handleGenerateAudio}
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
				onImported={async () => {
					const loaded = await refreshServerWords();
					if (
						isEnglishDeck &&
						loaded?.some((w) => !w.audioKey && !w.audioUrl)
					) {
						scheduleAudioBackgroundPoll();
					}
				}}
				onClose={() => setCsvImportOpen(false)}
			/>
		</>
	);
}
