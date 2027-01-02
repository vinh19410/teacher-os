import type { ShadowingWordToken } from "@teacher-os/api/lib/shadowing";
import { Button } from "@teacher-os/ui/components/button";
import { ShadowingIpaToggle } from "@teacher-os/ui/components/quiz/shadowing-ipa-toggle";
import { ShadowingSentenceWords } from "@teacher-os/ui/components/quiz/shadowing-sentence-words";
import { ShortcutKey } from "@teacher-os/ui/components/quiz/shadowing-shortcuts-dialog";
import type { EnglishIpaLookup } from "@teacher-os/ui/lib/english-ipa";
import type { ShadowingKeys } from "@teacher-os/ui/lib/shadowing-settings";
import { Pause, Play } from "lucide-react";
import type { ReactNode } from "react";

export interface ShadowingWatchPanelProps {
	playing: boolean;
	canPlay: boolean;
	onToggle: () => void;
	/** Phím tắt người học đang dùng, để ghi đúng nhãn. */
	keys: ShadowingKeys;
	/** Gỡ hẳn phụ đề, chỉ còn nút phát. */
	transcriptHidden: boolean;
	position: string;
	/** Trống khi chưa có ai nói. */
	tokens: readonly ShadowingWordToken[] | null;
	translation: string;
	showIpa: boolean;
	onShowIpaChange: (next: boolean) => void;
	lookupIpa: EnglishIpaLookup | null;
	ipaNote: ReactNode;
}

/**
 * Nút phát và câu đang nói, nằm ngay dưới video. Không có `aria-live`: trình đọc
 * màn hình sẽ nói đè lên tiếng của video.
 */
export function ShadowingWatchPanel({
	playing,
	canPlay,
	onToggle,
	keys,
	transcriptHidden,
	position,
	tokens,
	translation,
	showIpa,
	onShowIpaChange,
	lookupIpa,
	ipaNote,
}: ShadowingWatchPanelProps) {
	return (
		<section
			aria-label="Điều khiển và phụ đề"
			className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:px-5"
		>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={!canPlay}
					onClick={onToggle}
				>
					{playing ? (
						<Pause className="size-3.5" aria-hidden="true" />
					) : (
						<Play className="size-3.5" aria-hidden="true" />
					)}
					{playing ? "Tạm dừng" : "Phát video"}
				</Button>
				<span className="font-mono font-semibold text-muted-foreground text-xs uppercase tabular-nums tracking-wider">
					{position}
				</span>
				<p
					aria-hidden="true"
					className="hidden items-center gap-3 text-muted-foreground text-xs md:flex"
				>
					<span>
						<ShortcutKey value={keys.play} /> phát/dừng
					</span>
					<span>
						<ShortcutKey value={keys.previous} />{" "}
						<ShortcutKey value={keys.next} /> chuyển câu
					</span>
				</p>
				{transcriptHidden ? null : (
					<div className="ml-auto">
						<ShadowingIpaToggle
							label="IPA của phụ đề"
							pressed={showIpa}
							onChange={onShowIpaChange}
						/>
					</div>
				)}
			</div>
			{transcriptHidden ? null : (
				// Chừa sẵn chỗ cho câu dài, để danh sách bên dưới không nhảy theo từng câu.
				<div
					data-testid="shadowing-watch-caption"
					className="min-h-28 space-y-2"
				>
					{tokens ? (
						<>
							<ShadowingSentenceWords
								tokens={tokens}
								activeIndex={null}
								verdicts={null}
								showIpa={showIpa}
								lookupIpa={lookupIpa}
							/>
							{translation ? (
								<p lang="vi" className="px-1 text-muted-foreground text-sm">
									{translation}
								</p>
							) : null}
						</>
					) : (
						<p className="px-1 text-muted-foreground text-sm">
							Chưa có lời thoại ở đoạn này.
						</p>
					)}
					{ipaNote}
				</div>
			)}
		</section>
	);
}
