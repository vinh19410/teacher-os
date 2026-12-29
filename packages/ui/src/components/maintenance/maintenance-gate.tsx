import {
	formatMaintenanceTime,
	type MaintenanceStatus,
} from "@teacher-os/api/maintenance-contracts";
import { BrandMark } from "@teacher-os/ui/components/brand-mark";
import { Button } from "@teacher-os/ui/components/button";
import { stopAllAppAudio } from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	type MaintenanceWatch,
	maintenanceWatch,
} from "@teacher-os/ui/lib/maintenance-watch";
import {
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

const CLOCK_TICK_MS = 15_000;
const BLOCKED_EVENTS = [
	"keydown",
	"pointerdown",
	"mousedown",
	"touchstart",
	"focusin",
] as const;

/**
 * Phủ trang bảo trì lên cả app. App bên dưới không bị gỡ, nên nội dung đang nhập
 * vẫn còn khi mở lại. Đặt cạnh router (không nằm trong) để hiện được cả khi trang
 * đang tải hoặc đang lỗi.
 */
export function MaintenanceGate({
	onReopen,
	reload = () => window.location.reload(),
	watch = maintenanceWatch,
}: {
	/** Hết bảo trì mà trang vẫn đang dùng dở: tải lại những phần đã lỗi. */
	onReopen: () => void;
	reload?: () => void;
	watch?: MaintenanceWatch;
}) {
	const { enabled, startsAt, endsAt, sinceStart } = useSyncExternalStore(
		watch.subscribe,
		watch.getSnapshot,
		watch.getSnapshot,
	);
	const coveredRef = useRef<{ sinceStart: boolean } | null>(null);
	const blockingRef = useRef(false);

	// Phím và cú chạm trên trang bảo trì không được tới app bên dưới: ở đó Escape hay
	// "bấm ra ngoài" sẽ đóng form và làm mất nội dung đang nhập. `click` vẫn đi tiếp để
	// nút trên trang bảo trì hoạt động. Đăng ký ngay từ đầu, vì form mở sau cũng có thể
	// nghe phím trên `window` và nơi đăng ký trước được gọi trước.
	useLayoutEffect(() => {
		const keepFromApp = (event: Event) => {
			if (!blockingRef.current) return;
			event.stopImmediatePropagation();
			if (event instanceof KeyboardEvent && event.key === "Escape") {
				event.preventDefault();
			}
		};
		for (const type of BLOCKED_EVENTS) {
			window.addEventListener(type, keepFromApp, true);
		}
		return () => {
			for (const type of BLOCKED_EVENTS) {
				window.removeEventListener(type, keepFromApp, true);
			}
		};
	}, []);

	useEffect(() => {
		if (enabled) {
			coveredRef.current = { sinceStart };
			return;
		}
		const covered = coveredRef.current;
		coveredRef.current = null;
		if (!covered) return;
		if (covered.sinceStart) reload();
		else onReopen();
	}, [enabled, sinceStart, onReopen, reload]);

	if (!enabled) return null;
	return (
		<MaintenanceCover
			startsAt={startsAt}
			endsAt={endsAt}
			hasWorkBelow={!sinceStart}
			onCheck={watch.check}
			blockingRef={blockingRef}
		/>
	);
}

function MaintenanceCover({
	startsAt,
	endsAt,
	hasWorkBelow,
	onCheck,
	blockingRef,
}: Pick<MaintenanceStatus, "startsAt" | "endsAt"> & {
	hasWorkBelow: boolean;
	onCheck: () => Promise<void>;
	blockingRef: RefObject<boolean>;
}) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const [now, setNow] = useState(() => Date.now());
	const [checking, setChecking] = useState(false);

	// `showModal` đưa trang này lên trên mọi hộp thoại đang mở và khóa phần dưới.
	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		const show = () => {
			if (dialog.open) return;
			if (typeof dialog.showModal === "function") dialog.showModal();
			else dialog.setAttribute("open", "");
		};
		blockingRef.current = true;
		show();
		// Chạy sau khi mọi nơi nghe `watch` đã xử lý, nên phần thi nói đã tự dừng đúng cách.
		stopAllAppAudio();
		// Trình duyệt vẫn có thể tự đóng, ví dụ bằng nút quay lại trên Android.
		dialog.addEventListener("close", show);
		return () => {
			dialog.removeEventListener("close", show);
			blockingRef.current = false;
			// Đóng trước khi gỡ để trình duyệt trả con trỏ về ô đang nhập.
			if (typeof dialog.close === "function") dialog.close();
		};
	}, [blockingRef]);

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
		return () => clearInterval(timer);
	}, []);

	const overdue = endsAt !== null && now >= Date.parse(endsAt);

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby="maintenance-title"
			aria-describedby="maintenance-description"
			data-testid="maintenance-page"
			className="pointer-events-auto fixed inset-0 z-50 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto border-0 bg-background p-0 text-foreground"
		>
			<div className="flex min-h-full flex-col">
				<header className="flex h-16 shrink-0 items-center gap-2 border-b px-6 font-medium lg:px-12">
					<BrandMark />
					Cô Mỹ Dạy Tiếng Anh
				</header>
				<div className="flex flex-1 items-center justify-center p-6">
					<div className="w-full max-w-md text-center">
						<h1
							id="maintenance-title"
							className="text-balance font-semibold text-2xl tracking-tight md:text-3xl"
						>
							Hệ thống đang bảo trì
						</h1>
						<p
							id="maintenance-description"
							className="mt-3 text-pretty text-muted-foreground"
						>
							{overdue
								? "Việc bảo trì đang kéo dài hơn dự kiến. Trang sẽ tự mở lại khi xong."
								: "Bạn tạm thời chưa dùng được hệ thống. Trang sẽ tự mở lại khi xong."}
						</p>
						{startsAt && endsAt && (
							<dl className="mt-8 divide-y rounded-xl border bg-card text-left text-card-foreground shadow-sm">
								<TimeRow label="Bắt đầu" iso={startsAt} />
								<TimeRow label="Dự kiến xong" iso={endsAt} />
							</dl>
						)}
						{startsAt && endsAt && (
							<p className="mt-2 text-muted-foreground text-xs">
								Theo giờ Việt Nam
							</p>
						)}
						{hasWorkBelow && (
							<p className="mt-6 text-pretty text-sm">
								Nếu đang nhập dở, bạn đừng đóng hay tải lại trang này. Nội dung
								vẫn còn khi hệ thống mở lại. Nếu vừa bấm lưu, hãy xem lại vì có
								thể chưa lưu được.
							</p>
						)}
						<Button
							variant="outline"
							className="mt-6"
							disabled={checking}
							onClick={() => {
								setChecking(true);
								void onCheck().finally(() => setChecking(false));
							}}
						>
							{checking ? "Đang kiểm tra…" : "Kiểm tra lại"}
						</Button>
					</div>
				</div>
			</div>
		</dialog>
	);
}

function TimeRow({ label, iso }: { label: string; iso: string }) {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
			<dt className="text-muted-foreground text-sm">{label}</dt>
			<dd className="font-medium tabular-nums">
				<time dateTime={iso}>{formatMaintenanceTime(iso)}</time>
			</dd>
		</div>
	);
}
