interface ActivePlaybackEntry {
	id: number;
	stop: () => void;
	element: HTMLMediaElement | null;
}

const activeEntries = new Map<number, ActivePlaybackEntry>();
let nextEntryId = 0;
let installedPlayHandler: ((event: Event) => void) | null = null;

function isQuizAudioPlayerElement(element: HTMLMediaElement | null): boolean {
	return (
		element !== null &&
		typeof element.getAttribute === "function" &&
		element.getAttribute("data-testid") === "quiz-audio-player"
	);
}

function isAudioElementTarget(
	target: EventTarget | null,
): target is HTMLAudioElement {
	if (!target || typeof target !== "object") return false;
	if (
		typeof HTMLAudioElement !== "undefined" &&
		target instanceof HTMLAudioElement
	) {
		return true;
	}
	return (
		"tagName" in target && (target as { tagName?: unknown }).tagName === "AUDIO"
	);
}

function cancelWindowSpeechSynthesis(): void {
	if (typeof window === "undefined") return;
	try {
		window.speechSynthesis?.cancel?.();
	} catch {
		// Bỏ qua lỗi từ WebView/headless SpeechSynthesis
	}
}

function stopEntriesAndMedia(opts: {
	exceptElement?: HTMLMediaElement | null;
	skipPauseQuizAudio?: boolean;
	stopMatchingElementEntries: boolean;
}): void {
	const exceptElement = opts.exceptElement ?? null;
	const entriesToStop: ActivePlaybackEntry[] = [];

	for (const entry of activeEntries.values()) {
		if (
			!opts.stopMatchingElementEntries &&
			exceptElement !== null &&
			entry.element === exceptElement
		) {
			continue;
		}
		if (opts.skipPauseQuizAudio && isQuizAudioPlayerElement(entry.element)) {
			continue;
		}
		entriesToStop.push(entry);
	}

	// Xoá khỏi registry trước khi gọi callback stop() để tránh re-entrancy.
	for (const entry of entriesToStop) {
		activeEntries.delete(entry.id);
	}
	for (const entry of entriesToStop) {
		try {
			entry.stop();
		} catch {
			// Không để lỗi dọn dẹp của một nguồn audio làm gián đoạn nguồn mới
		}
	}

	cancelWindowSpeechSynthesis();

	if (typeof document === "undefined") return;
	const audioElements = document.querySelectorAll<HTMLAudioElement>("audio");
	for (const el of audioElements) {
		if (exceptElement !== null && el === exceptElement) continue;
		if (opts.skipPauseQuizAudio && isQuizAudioPlayerElement(el)) continue;
		if (!el.paused) {
			try {
				el.pause();
			} catch {
				// Bỏ qua lỗi pause trên môi trường không hỗ trợ media
			}
		}
	}
}

/**
 * Dừng toàn bộ nguồn audio đang phát trong ứng dụng (handle đăng ký, TTS và các thẻ `<audio>`),
 * trừ `exceptElement` (nếu có).
 */
export function stopAllAppAudio(opts?: {
	exceptElement?: HTMLMediaElement | null;
	skipPauseQuizAudio?: boolean;
}): void {
	stopEntriesAndMedia({
		exceptElement: opts?.exceptElement ?? null,
		skipPauseQuizAudio: opts?.skipPauseQuizAudio,
		stopMatchingElementEntries: false,
	});
}

/**
 * Đăng ký quyền phát độc quyền cho một tác vụ phát audio/TTS vừa bấm.
 * Ngay lập tức dừng mọi nguồn phát khác (kể cả các request tải audio đang chờ),
 * sau đó trả về hàm `release()` idempotent để caller tự giải phóng khi kết thúc/unmount.
 */
export function claimAudioPlayback(opts: {
	stop: () => void;
	element?: HTMLMediaElement | null;
	skipPauseQuizAudio?: boolean;
}): () => void {
	const element = opts.element ?? null;
	stopEntriesAndMedia({
		exceptElement: element,
		skipPauseQuizAudio: opts.skipPauseQuizAudio,
		stopMatchingElementEntries: true,
	});

	const id = ++nextEntryId;
	activeEntries.set(id, {
		id,
		stop: opts.stop,
		element,
	});

	let released = false;
	return () => {
		if (released) return;
		released = true;
		activeEntries.delete(id);
	};
}

/**
 * Gắn listener capture-phase trên `document` cho sự kiện `play` của mọi thẻ `<audio>`.
 * Đảm bảo kể cả các player dùng native controls không qua `claimAudioPlayback`
 * cũng tự động dừng mọi audio/TTS khác khi bắt đầu phát.
 */
export function installGlobalAudioExclusivity(): () => void {
	if (typeof document === "undefined") {
		return () => undefined;
	}
	if (!installedPlayHandler) {
		installedPlayHandler = (event: Event) => {
			if (!isAudioElementTarget(event.target)) return;
			stopAllAppAudio({ exceptElement: event.target });
		};
		document.addEventListener("play", installedPlayHandler, true);
	}

	const boundHandler = installedPlayHandler;
	let removed = false;
	return () => {
		if (removed) return;
		removed = true;
		if (installedPlayHandler === boundHandler) {
			document.removeEventListener("play", boundHandler, true);
			installedPlayHandler = null;
		}
	};
}
