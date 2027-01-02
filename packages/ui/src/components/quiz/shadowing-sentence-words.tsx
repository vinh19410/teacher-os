import { normalizeDictionaryWord } from "@teacher-os/api/contracts";
import type { ShadowingWordToken } from "@teacher-os/api/lib/shadowing";
import type { ShadowingWordVerdict } from "@teacher-os/api/lib/shadowing-phonetic";
import {
	SHADOWING_VERDICT_CLASS,
	ShadowingVerdictHint,
} from "@teacher-os/ui/components/quiz/shadowing-verdicts";
import type { EnglishIpaLookup } from "@teacher-os/ui/lib/english-ipa";
import { cn } from "@teacher-os/ui/lib/utils";
import { useId } from "react";

/** Từ tra được trong từ điển, đã bỏ dấu câu bám theo; `null` cho `9-to-5`, `1900s`, `—`. */
function dictionaryWord(raw: string): string | null {
	return normalizeDictionaryWord(
		raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""),
	);
}

/** Phiên âm của cả câu cho danh sách câu; từ không có dữ liệu hiện «…». */
export function sentenceIpa(
	tokens: readonly ShadowingWordToken[],
	lookup: EnglishIpaLookup,
): string {
	return tokens
		.filter((token) => !token.isPunctuationOnly)
		.map((token) => lookup(token.raw)?.join("/") ?? "…")
		.join(" ");
}

export interface ShadowingWordLookup {
	word: string;
	/** Chữ trong câu, còn cả dấu câu: `'em` và `em` đọc khác nhau. */
	raw: string;
	button: HTMLButtonElement;
	/** Mở bằng Enter hoặc Space, không phải bằng chuột. */
	byKeyboard: boolean;
}

export interface ShadowingSentenceWordsProps {
	tokens: readonly ShadowingWordToken[];
	/** Từ đang được giọng máy đọc. */
	activeIndex: number | null;
	/** Trạng thái theo vị trí từ; `null` khi câu chưa được chấm. */
	verdicts: ReadonlyMap<number, ShadowingWordVerdict> | null;
	showIpa: boolean;
	lookupIpa: EnglishIpaLookup | null;
	/** Bỏ trống thì từ là chữ thường, không bấm được. */
	onLookup?: (lookup: ShadowingWordLookup) => void;
	/** Đang ghi âm: nút vẫn giữ focus nhưng không mở từ điển. */
	lookupPaused?: boolean;
}

/** Câu đang luyện: mỗi từ đi liền với phiên âm của nó, nên xuống dòng theo cặp. */
export function ShadowingSentenceWords({
	tokens,
	activeIndex,
	verdicts,
	showIpa,
	lookupIpa,
	onLookup,
	lookupPaused = false,
}: ShadowingSentenceWordsProps) {
	const hintId = useId();
	return (
		<>
			<p
				lang="en"
				className="font-medium text-foreground text-xl leading-relaxed tracking-tight sm:text-2xl"
			>
				{tokens.map((token, position) => {
					const isWord = !token.isPunctuationOnly;
					const verdict = verdicts?.get(token.index);
					const word = onLookup && isWord ? dictionaryWord(token.raw) : null;
					const content = (
						<>
							<span
								className={cn(
									"rounded px-1 py-0.5 transition-colors",
									!isWord && "text-muted-foreground",
									verdict && SHADOWING_VERDICT_CLASS[verdict],
									activeIndex === token.index &&
										"bg-primary/10 text-foreground ring-2 ring-primary/50",
								)}
							>
								{token.raw}
							</span>
							<ShadowingVerdictHint verdict={verdict} />
							{showIpa ? (
								<span
									aria-hidden="true"
									data-slot="word-ipa"
									className="min-h-5 select-none px-1 font-normal text-muted-foreground text-xs leading-5 tracking-normal sm:text-sm"
								>
									{isWord ? lookupIpa?.(token.raw)?.join("/") : null}
								</span>
							) : null}
						</>
					);
					const layout = "inline-flex min-w-6 flex-col items-center align-top";
					return (
						<span key={`${token.index}-${token.raw}`}>
							{position > 0 ? " " : ""}
							{word && onLookup ? (
								<button
									type="button"
									aria-haspopup="dialog"
									aria-describedby={hintId}
									aria-disabled={lookupPaused || undefined}
									onClick={(event) => {
										if (lookupPaused) return;
										onLookup({
											word,
											raw: token.raw,
											button: event.currentTarget,
											byKeyboard: event.detail === 0,
										});
									}}
									className={cn(
										layout,
										"cursor-pointer rounded-md hover:bg-muted focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none aria-disabled:cursor-default aria-disabled:hover:bg-transparent",
									)}
								>
									{content}
								</button>
							) : (
								<span className={layout}>{content}</span>
							)}
						</span>
					);
				})}
			</p>
			{onLookup ? (
				<span id={hintId} className="sr-only">
					Tra từ điển
				</span>
			) : null}
		</>
	);
}
