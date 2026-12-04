import {
	QUIZ_MEDIA_MAX_BYTES,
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

/**
 * Editor soạn từ vựng của một deck (#359, #1149). Words load per-deck qua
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
	const [csvImportOpen, setCsvImportOpen] = useState(false);
	const draftCounterRef = useRef(0);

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
				sortOrder: prev.length,
			},
		]);
	};

	const handleSaveRow = async (row: VocabTeacherWord) => {
		if (savingId) return;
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
		if (savingId) return;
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
		if (savingId || uploadingWordId) return "error";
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
		if (savingId || uploadingWordId) return "error";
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
		if (savingId || uploadingWordId) return "error";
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
		if (savingId || uploadingWordId) return "error";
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

	return (
		<>
			<Modal
				open
				onClose={onClose}
				size="xl"
				scrollableBody
				title="Soạn từ vựng"
				description={resolvedDeckTitle}
				footer={
					<Button type="button" onClick={onClose}>
						Hoàn tất
					</Button>
				}
			>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<p className="text-muted-foreground text-sm">
						Thêm, sửa hoặc xoá từng từ/cụm từ, từ đồng nghĩa, file âm thanh
						(MP3/M4A/WAV) và ảnh minh họa (PNG/JPG/WEBP ≤ 5 MB).
					</p>
					<Button
						type="button"
						size="sm"
						variant="secondary"
						data-testid="vocab-editor-import-csv-btn"
						onClick={() => setCsvImportOpen(true)}
					>
						Import CSV
					</Button>
				</div>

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
								onSave={handleSaveRow}
								onRemove={handleRemoveRow}
								onUploadAudio={handleUploadAudio}
								onDeleteAudio={handleDeleteAudio}
								onUploadImage={handleUploadImage}
								onDeleteImage={handleDeleteImage}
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
