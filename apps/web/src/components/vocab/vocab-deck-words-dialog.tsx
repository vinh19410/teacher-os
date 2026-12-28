import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { vocabDeckWordsQueryOptions } from "@/lib/repos/vocab-deck-words";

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
	const wordsQuery = useQuery(vocabDeckWordsQueryOptions(deckId));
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
