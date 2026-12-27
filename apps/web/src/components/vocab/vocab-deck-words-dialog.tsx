import { useQuery } from "@tanstack/react-query";
import type { VocabTeacherWord } from "@teacher-os/api/contracts";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";

async function fetchDeckWords(
	deckId: string,
	signal: AbortSignal,
): Promise<VocabTeacherWord[]> {
	const res = await fetch(
		`${getApiBaseUrl()}/api/kernel/vocab/decks/${encodeURIComponent(deckId)}/words`,
		{ credentials: "include", signal },
	);
	if (!res.ok) {
		throw new HttpError(res.status, `Failed to load words: ${res.status}`);
	}
	return ((await res.json()) as { words: VocabTeacherWord[] }).words;
}

/** Xem từ của một bộ, dành cho người không được sửa bộ đó. */
export function VocabDeckWordsDialog({
	deckId,
	deckTitle,
	description,
	onClose,
}: {
	deckId: string;
	deckTitle: string;
	/** Vì sao người xem chỉ đọc được bộ từ này. */
	description: string;
	onClose: () => void;
}) {
	const wordsQuery = useQuery({
		queryKey: ["vocab-deck-words", deckId],
		queryFn: ({ signal }) => fetchDeckWords(deckId, signal),
		staleTime: 0,
	});
	return (
		<Modal
			open
			onClose={onClose}
			title={deckTitle}
			description={description}
			scrollableBody
			footer={
				<Button type="button" variant="secondary" onClick={onClose}>
					Đóng
				</Button>
			}
		>
			{wordsQuery.isPending ? (
				<p role="status" className="text-muted-foreground text-sm">
					Đang tải từ vựng…
				</p>
			) : wordsQuery.isError ? (
				<div role="alert" className="text-sm">
					<p>Không tải được từ vựng của bộ này.</p>
					<Button
						variant="link"
						size="sm"
						className="px-0"
						onClick={() => void wordsQuery.refetch()}
					>
						Thử lại
					</Button>
				</div>
			) : wordsQuery.data.length === 0 ? (
				<p className="text-muted-foreground text-sm">Bộ này chưa có từ nào.</p>
			) : (
				<ul aria-label="Từ trong bộ" className="divide-y divide-border">
					{wordsQuery.data.map((word) => (
						<li key={word.id} className="py-2 text-sm">
							<p className="font-medium">
								{word.word}
								{word.ipa ? (
									<span className="ml-2 font-normal text-muted-foreground">
										{word.ipa}
									</span>
								) : null}
							</p>
							<p className="text-muted-foreground">{word.translation}</p>
						</li>
					))}
				</ul>
			)}
		</Modal>
	);
}
