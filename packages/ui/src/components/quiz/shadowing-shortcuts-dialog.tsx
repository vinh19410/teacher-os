import { Button } from "@teacher-os/ui/components/button";
import {
	assignShortcut,
	DEFAULT_SHADOWING_KEYS,
	normalizeShortcutKey,
	SHADOWING_ACTION_LABELS,
	SHADOWING_ACTIONS,
	type ShadowingAction,
	type ShadowingKeys,
	shortcutLabel,
} from "@teacher-os/ui/lib/shadowing-settings";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const MODIFIER_KEYS = new Set([
	"Shift",
	"Control",
	"Alt",
	"AltGraph",
	"Meta",
	"CapsLock",
	"Fn",
]);

export function ShortcutKey({ value }: { value: string }) {
	return (
		<kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
			{shortcutLabel(value)}
		</kbd>
	);
}

/** Bảng liệt kê và đổi phím tắt. Chỉ gắn vào trang khi đang mở. */
export function ShadowingShortcutsDialog({
	keys,
	onChange,
	onClose,
	container,
}: {
	keys: ShadowingKeys;
	onChange: (keys: ShadowingKeys) => void;
	onClose: () => void;
	/** Modal đang chứa bài («Làm thử»), để không thoát khỏi vùng focus của nó. */
	container: HTMLElement | null;
}) {
	const [waiting, setWaiting] = useState<ShadowingAction | null>(null);
	const [message, setMessage] = useState("");
	const dialogRef = useRef<HTMLDivElement>(null);
	const closeRef = useRef<HTMLButtonElement>(null);
	/** Phím vừa nhận: lúc nhả ra không được bấm lại nút «Đổi». */
	const capturedKeyRef = useRef<string | null>(null);

	const capture = (action: ShadowingAction, rawKey: string) => {
		const key = normalizeShortcutKey(rawKey);
		if (key === null) {
			setMessage(
				"Phím này không dùng được. Hãy chọn chữ, số, Space, ← hoặc →.",
			);
			return;
		}
		const result = assignShortcut(keys, action, key);
		if ("takenBy" in result) {
			setMessage(
				`Phím ${shortcutLabel(key)} đang dùng cho «${SHADOWING_ACTION_LABELS[result.takenBy]}». Hãy chọn phím khác.`,
			);
			return;
		}
		onChange(result.keys);
		setWaiting(null);
		setMessage(
			`Đã đổi «${SHADOWING_ACTION_LABELS[action]}» sang phím ${shortcutLabel(key)}.`,
		);
	};

	const handleKeyDown = (event: KeyboardEvent) => {
		const consume = () => {
			event.preventDefault();
			event.stopPropagation();
		};
		if (event.key === "Escape") {
			consume();
			if (waiting) {
				setWaiting(null);
				setMessage("");
			} else {
				onClose();
			}
			return;
		}
		if (event.key === "Tab") {
			setWaiting(null);
			const buttons = Array.from(
				dialogRef.current?.querySelectorAll<HTMLElement>("button") ?? [],
			);
			const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
			const inside = dialogRef.current?.contains(document.activeElement);
			event.stopPropagation();
			if (inside && document.activeElement !== edge) return;
			event.preventDefault();
			(event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
			return;
		}
		if (
			!waiting ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			MODIFIER_KEYS.has(event.key)
		) {
			return;
		}
		consume();
		// Còn giữ phím Enter vừa bấm vào nút «Đổi».
		if (event.repeat) return;
		capturedKeyRef.current = event.key;
		capture(waiting, event.key);
	};
	const handleKeyDownRef = useRef(handleKeyDown);
	handleKeyDownRef.current = handleKeyDown;

	useEffect(() => {
		closeRef.current?.focus();
		const onKeyDown = (event: KeyboardEvent) => handleKeyDownRef.current(event);
		const onKeyUp = (event: KeyboardEvent) => {
			if (capturedKeyRef.current !== event.key) return;
			capturedKeyRef.current = null;
			event.preventDefault();
			event.stopPropagation();
		};
		// Nghe trước mọi nơi khác, để Esc không đóng luôn modal đang chứa bài.
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("keyup", onKeyUp, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("keyup", onKeyUp, true);
		};
	}, []);

	return createPortal(
		<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
			<div
				ref={dialogRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby="shadowing-shortcuts-title"
				className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground shadow-lg"
			>
				<div className="space-y-1">
					<h2
						id="shadowing-shortcuts-title"
						className="font-semibold text-base text-foreground"
					>
						Phím tắt
					</h2>
					<p className="text-muted-foreground text-xs leading-relaxed">
						Phím tắt nghỉ khi bạn đang gõ chữ hoặc đang đứng trên một nút. Bấm
						Esc để quay về bài.
					</p>
				</div>
				<ul className="divide-y divide-border">
					{SHADOWING_ACTIONS.map((action) => {
						const label = SHADOWING_ACTION_LABELS[action];
						return (
							<li key={action} className="flex items-center gap-3 py-2">
								<span className="min-w-0 flex-1 text-foreground text-sm">
									{label}
								</span>
								{waiting === action ? (
									<span className="text-muted-foreground text-xs">
										Nhấn phím mới…
									</span>
								) : (
									<ShortcutKey value={keys[action]} />
								)}
								<Button
									type="button"
									variant="outline"
									size="sm"
									aria-label={`Đổi phím «${label}»`}
									onClick={() => {
										setWaiting(action);
										setMessage(
											`Nhấn phím mới cho «${label}». Esc để giữ phím cũ.`,
										);
									}}
								>
									Đổi
								</Button>
							</li>
						);
					})}
				</ul>
				<p role="status" className="min-h-8 text-foreground text-xs">
					{message}
				</p>
				<div className="flex flex-wrap justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => {
							setWaiting(null);
							onChange(DEFAULT_SHADOWING_KEYS);
							setMessage("Đã khôi phục phím mặc định.");
						}}
					>
						<RotateCcw aria-hidden="true" />
						Khôi phục mặc định
					</Button>
					<Button ref={closeRef} type="button" size="sm" onClick={onClose}>
						Đóng
					</Button>
				</div>
			</div>
		</div>,
		container ?? document.body,
	);
}
