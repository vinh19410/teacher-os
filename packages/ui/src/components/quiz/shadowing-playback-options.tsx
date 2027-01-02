import { Button } from "@teacher-os/ui/components/button";
import { shadowingToggleClassName } from "@teacher-os/ui/components/quiz/shadowing-ipa-toggle";
import {
	SHADOWING_LOOPS,
	SHADOWING_SPEEDS,
	type ShadowingSettings,
} from "@teacher-os/ui/lib/shadowing-settings";
import { cn } from "@teacher-os/ui/lib/utils";
import { Keyboard } from "lucide-react";
import { useRef } from "react";

export interface ShadowingPlaybackOptionsProps {
	settings: ShadowingSettings;
	onChange: (patch: Partial<ShadowingSettings>) => void;
	/** `false` khi bài chỉ còn giọng máy: câu nào cũng dừng ở cuối. */
	canRunOn: boolean;
	onOpenShortcuts: () => void;
	/** Gọi sau khi chọn tốc độ bằng chuột, để trả bàn phím cho phím tắt. */
	onPointerDone: () => void;
}

/** Tốc độ, số lượt lặp, tự động dừng và nút mở bảng phím tắt. */
export function ShadowingPlaybackOptions({
	settings,
	onChange,
	canRunOn,
	onOpenShortcuts,
	onPointerDone,
}: ShadowingPlaybackOptionsProps) {
	const byPointerRef = useRef(false);
	const forgetPointer = () => {
		byPointerRef.current = false;
	};
	return (
		<>
			<select
				aria-label="Tốc độ đọc mẫu"
				value={settings.rate}
				onPointerDown={() => {
					byPointerRef.current = true;
				}}
				onKeyDown={forgetPointer}
				onBlur={forgetPointer}
				onChange={(event) => {
					onChange({ rate: Number(event.target.value) });
					if (byPointerRef.current) onPointerDone();
				}}
				className="h-8 rounded-md border border-input bg-background px-2 font-mono text-base text-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-xs dark:bg-input-surface"
			>
				{SHADOWING_SPEEDS.map((speed) => (
					<option key={speed} value={speed}>
						{speed}×
					</option>
				))}
			</select>

			<fieldset
				aria-label="Số lượt lặp"
				className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5"
			>
				<span className="px-1.5 text-muted-foreground text-xs">Lặp</span>
				{SHADOWING_LOOPS.map((count) => (
					<button
						key={count}
						type="button"
						aria-pressed={settings.loops === count}
						onClick={() => onChange({ loops: count })}
						className={cn(
							"rounded-md px-2 py-1 font-mono text-xs transition-colors",
							settings.loops === count
								? "bg-card font-semibold text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{count}×
					</button>
				))}
			</fieldset>

			{canRunOn ? (
				<Button
					type="button"
					variant="outline"
					size="sm"
					aria-pressed={settings.autoStop}
					title="Tắt để nghe liền mạch từ câu này đến hết bài"
					onClick={() => onChange({ autoStop: !settings.autoStop })}
					className={shadowingToggleClassName(settings.autoStop)}
				>
					Tự động dừng
				</Button>
			) : null}

			<Button
				type="button"
				variant="outline"
				size="sm"
				aria-haspopup="dialog"
				onClick={onOpenShortcuts}
			>
				<Keyboard aria-hidden="true" />
				Phím tắt
			</Button>
		</>
	);
}
