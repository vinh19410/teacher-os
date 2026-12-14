import type { VocabParaphrasePair } from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/button";
import { Badge } from "@/components/ui/badge";
import { formatVocabExample } from "./vocab-example";
import { VocabParaphrasePairsList } from "./vocab-paraphrase-pairs-list";
import { VocabWordAudioControl } from "./vocab-pronunciation-buttons";
import { VocabSynonymsList } from "./vocab-synonyms-list";
import { VocabWordImage } from "./vocab-word-image";

function formatPos(pos?: string | null): string | null {
	const trimmed = pos?.trim();
	if (!trimmed) return null;
	return trimmed.startsWith("(") && trimmed.endsWith(")")
		? trimmed
		: `(${trimmed})`;
}

export function PromptSelfCheck({
	wordId,
	word,
	ipa,
	translation,
	entryType,
	pos,
	example,
	lang,
	hasAudio = false,
	hasImage = false,
	synonyms,
	paraphrasePairs,
	isRevealed,
	disabled,
	onReveal,
	onRemembered,
	onForgot,
}: {
	wordId?: string;
	word: string;
	ipa: string | null;
	translation: string;
	entryType?: "word" | "chunk";
	pos?: string | null;
	example?: string | null;
	lang?: string;
	hasAudio?: boolean;
	hasImage?: boolean;
	synonyms?: readonly string[];
	paraphrasePairs?: readonly VocabParaphrasePair[];
	isRevealed: boolean;
	disabled: boolean;
	onReveal: () => void;
	onRemembered: () => void;
	onForgot: () => void;
}) {
	const formattedPos = formatPos(pos);
	const displayExample = formatVocabExample(example);

	return (
		<div data-testid="vocab-prompt-selfCheck" className="space-y-6">
			<div className="rounded-md rounded-xl border bg-card p-6 text-center shadow-sm">
				<p className="font-mono text-[11px] text-primary uppercase tracking-[0.2em]">
					Tự kiểm tra trí nhớ
				</p>
				<p
					data-testid="vocab-prompt-question"
					className="mt-3 font-extrabold text-3xl text-foreground tracking-[-0.03em]"
				>
					{word}
				</p>
				{entryType === "word" || entryType === "chunk" || formattedPos ? (
					<div className="mt-2 flex flex-wrap items-center justify-center gap-2">
						{entryType === "chunk" ? (
							<Badge
								variant="secondary"
								data-testid="vocab-selfcheck-entry-type"
							>
								Chunk
							</Badge>
						) : entryType === "word" ? (
							<Badge variant="outline" data-testid="vocab-selfcheck-entry-type">
								Word
							</Badge>
						) : null}
						{formattedPos ? (
							<span
								data-testid="vocab-selfcheck-pos"
								className="font-mono text-muted-foreground text-xs"
							>
								{formattedPos}
							</span>
						) : null}
					</div>
				) : null}
				{ipa ? (
					<p className="mt-1 font-mono text-muted-foreground text-sm">{ipa}</p>
				) : null}
				{wordId ? (
					<div className="mt-4 flex justify-center">
						<VocabWordAudioControl
							wordId={wordId}
							word={word}
							lang={lang}
							hasAudio={hasAudio}
							testIdPrefix="vocab-selfcheck-audio"
							disabled={disabled}
						/>
					</div>
				) : null}

				{isRevealed ? (
					<div className="mt-6 space-y-3 border-border border-t pt-4">
						{wordId && hasImage ? (
							<div className="flex justify-center">
								<VocabWordImage
									wordId={wordId}
									alt={word}
									hasImage={hasImage}
									size="feedback"
									testId="vocab-selfcheck-image"
								/>
							</div>
						) : null}
						<div>
							<p className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.15em]">
								Nghĩa
							</p>
							<p
								data-testid="vocab-selfcheck-translation"
								className="mt-1 font-semibold text-foreground text-lg"
							>
								{translation}
							</p>
						</div>
						{displayExample ? (
							<p
								data-testid="vocab-selfcheck-example"
								className="text-muted-foreground text-sm italic"
							>
								{displayExample}
							</p>
						) : null}
						<VocabSynonymsList
							synonyms={synonyms}
							align="center"
							testId="vocab-selfcheck-synonyms"
						/>
						<VocabParaphrasePairsList
							paraphrasePairs={paraphrasePairs}
							align="center"
							testId="vocab-selfcheck-paraphrase-pairs"
						/>
					</div>
				) : null}
			</div>

			{!isRevealed ? (
				<div className="flex justify-center">
					<Button
						type="button"
						data-testid="vocab-reveal-btn"
						disabled={disabled}
						onClick={onReveal}
					>
						Lật thẻ xem nghĩa
					</Button>
				</div>
			) : (
				<div className="flex flex-wrap justify-center gap-3">
					<Button
						type="button"
						variant="outline"
						data-testid="vocab-self-forgot"
						disabled={disabled}
						onClick={onForgot}
					>
						Mình quên
					</Button>
					<Button
						type="button"
						data-testid="vocab-self-remembered"
						disabled={disabled}
						onClick={onRemembered}
					>
						Mình nhớ
					</Button>
				</div>
			)}
		</div>
	);
}
