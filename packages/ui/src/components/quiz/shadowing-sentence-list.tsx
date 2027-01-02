import type { ShadowingSentenceProgress } from "@teacher-os/api/lib/shadowing";
import {
	ShadowingIpaToggle,
	ShadowingTranslationToggle,
} from "@teacher-os/ui/components/quiz/shadowing-ipa-toggle";
import { useSentenceListScroll } from "@teacher-os/ui/components/quiz/use-sentence-list-scroll";
import { cn } from "@teacher-os/ui/lib/utils";
import { useRef } from "react";

export interface ShadowingSentenceListProps {
	sentences: ReadonlyArray<{ stem: string; translation?: string | null }>;
	progressByIndex: Readonly<
		Record<number, ShadowingSentenceProgress | undefined>
	>;
	practicedCount: number;
	/** `-1` khi không có câu nào đang được nói. */
	activeIndex: number;
	onSelect: (index: number, byPointer: boolean) => void;
	/** Câu không chọn được thì bị khóa; bỏ trống là chọn được hết. */
	canSelect?: (index: number) => boolean;
	translationShown: boolean;
	onTranslationShownChange: (next: boolean, byPointer: boolean) => void;
	ipaShown: boolean;
	onIpaShownChange: (next: boolean, byPointer: boolean) => void;
	/** Phiên âm từng câu; `null` khi đang tắt hoặc chưa tải xong. */
	ipaLines: readonly string[] | null;
	className?: string;
}

function progressBadge(progress?: ShadowingSentenceProgress): string | null {
	if (!progress) return null;
	if (progress.best !== null) return `${progress.best}%`;
	if (progress.status === "pass") return "Đạt";
	return progress.status === "retry" ? "Luyện" : null;
}

/** Danh sách câu của bài shadowing và nút bật/tắt phiên âm, bản dịch. */
export function ShadowingSentenceList({
	sentences,
	progressByIndex,
	practicedCount,
	activeIndex,
	onSelect,
	canSelect,
	translationShown,
	onTranslationShownChange,
	ipaShown,
	onIpaShownChange,
	ipaLines,
	className,
}: ShadowingSentenceListProps) {
	const listRef = useRef<HTMLOListElement>(null);
	const { beforeToggle } = useSentenceListScroll(
		listRef,
		activeIndex,
		`${translationShown} ${ipaLines !== null}`,
	);
	const hasTranslation = sentences.some((item) => item.translation?.trim());

	return (
		<aside
			aria-label="Danh sách câu shadowing"
			className={cn(
				"rounded-xl border border-border bg-card p-4 shadow-xs lg:sticky lg:top-20",
				className,
			)}
		>
			<div className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-2">
				<div className="flex items-baseline gap-2">
					<h2 className="font-semibold text-foreground text-sm">
						Danh sách câu
					</h2>
					<span className="font-mono text-muted-foreground text-xs tabular-nums">
						{practicedCount}/{sentences.length}
					</span>
				</div>
				<div className="flex items-center gap-2">
					<ShadowingIpaToggle
						label="IPA của danh sách câu"
						pressed={ipaShown}
						onChange={(next, byPointer, button) => {
							beforeToggle(button);
							onIpaShownChange(next, byPointer);
						}}
					/>
					{hasTranslation ? (
						<ShadowingTranslationToggle
							pressed={translationShown}
							onChange={(next, byPointer, button) => {
								beforeToggle(button);
								onTranslationShownChange(next, byPointer);
							}}
						/>
					) : null}
				</div>
			</div>
			<ol
				ref={listRef}
				className="max-h-[clamp(16rem,55dvh,36rem)] space-y-1.5 overflow-y-auto pr-1 [overflow-anchor:none]"
			>
				{sentences.map((item, idx) => {
					const progress = progressByIndex[idx];
					const active = idx === activeIndex;
					const badge = progressBadge(progress);
					const translation = translationShown ? item.translation?.trim() : "";

					return (
						<li key={`${idx}-${item.stem.slice(0, 20)}`}>
							<button
								type="button"
								disabled={canSelect ? !canSelect(idx) : undefined}
								onClick={(event) => onSelect(idx, event.detail > 0)}
								aria-current={active ? "step" : undefined}
								className={cn(
									"flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60",
									active
										? "border-primary bg-primary/5 font-medium text-foreground"
										: "border-transparent text-foreground/90 hover:border-border hover:bg-muted/50",
								)}
							>
								<span
									className={cn(
										"inline-flex size-5 shrink-0 items-center justify-center rounded font-mono text-[11px] tabular-nums",
										progress?.status === "pass"
											? "bg-verdict-correct-soft text-verdict-correct"
											: progress?.status === "retry"
												? "bg-warn-soft text-foreground"
												: "bg-muted text-muted-foreground",
									)}
								>
									{String(idx + 1).padStart(2, "0")}
								</span>
								<span className="min-w-0 flex-1 break-words">
									<span lang="en" className="block">
										{item.stem}
									</span>
									{ipaLines ? (
										<span
											aria-hidden="true"
											data-slot="sentence-ipa"
											className="mt-0.5 block font-normal text-muted-foreground text-xs leading-relaxed"
										>
											{ipaLines[idx]}
										</span>
									) : null}
									{translation ? (
										<span
											lang="vi"
											className="mt-0.5 block font-normal text-muted-foreground text-xs leading-relaxed"
										>
											{translation}
										</span>
									) : null}
								</span>
								{badge ? (
									<span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums leading-5">
										{badge}
									</span>
								) : null}
							</button>
						</li>
					);
				})}
			</ol>
		</aside>
	);
}
