import { readShadowingTiming } from "@teacher-os/api/lib/shadowing";
import type { ShadowingSegment } from "@teacher-os/ui/components/quiz/use-shadowing-segment";
import {
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

const POLL_MS = 100;
/** Tua tới sớm hơn mốc chừng này thì vẫn tính là câu vừa chọn. */
const SEEK_SLACK_MS = 500;

/** `before`: chưa tới câu đầu. `gap`: đang có thể nói một câu không có mốc. */
export type ShadowingWatchLine = "before" | "spoken" | "gap";

interface TimedSentence {
	index: number;
	startMs: number;
	endMs: number;
	/** Câu kế tiếp không có mốc, nên hết câu này thì không biết đang nói gì. */
	nextUnknown: boolean;
}

/**
 * Chế độ xem liền mạch: câu hiện tại đi theo vị trí video. Chỉ đổi câu khi video
 * thật sự đang phát, nên mở tab hay tạm dừng không làm mất câu đang luyện.
 */
export function useShadowingWatch({
	active,
	sentences,
	currentIdxRef,
	onIndexChange,
	segment,
}: {
	active: boolean;
	sentences: ReadonlyArray<{ startMs?: number; endMs?: number }>;
	/** Đọc qua ref: câu có thể vừa đổi mà trang chưa vẽ lại. */
	currentIdxRef: RefObject<number>;
	onIndexChange: (index: number) => void;
	segment: ShadowingSegment;
}) {
	const { watchFrom, currentMs, stop, showVideo, playing } = segment;
	const [line, setLine] = useState<ShadowingWatchLine>("spoken");
	/** Video đã chạy từ lần chọn câu gần nhất: bấm phát là phát tiếp, không tua lại. */
	const startedRef = useRef(false);
	const chosenRef = useRef<TimedSentence | null>(null);

	const timed = useMemo<TimedSentence[]>(
		() =>
			sentences.flatMap((item, index) => {
				const timing = readShadowingTiming(item);
				if (!timing) return [];
				const next = sentences[index + 1];
				return [
					{
						index,
						...timing,
						nextUnknown: next !== undefined && !readShadowingTiming(next),
					},
				];
			}),
		[sentences],
	);

	const sync = () => {
		const ms = currentMs();
		const first = timed[0];
		if (ms === null || !first) return;
		const chosen = chosenRef.current;
		if (chosen && ms >= chosen.startMs) chosenRef.current = null;
		let current: TimedSentence | null = null;
		for (const item of timed) {
			if (
				item.startMs <= ms &&
				(current === null || item.startMs >= current.startMs)
			) {
				current = item;
			}
		}
		if (chosen && ms < chosen.startMs && ms >= chosen.startMs - SEEK_SLACK_MS) {
			current = chosen;
		}
		setLine(
			current === null
				? "before"
				: current.nextUnknown && ms >= current.endMs
					? "gap"
					: "spoken",
		);
		// Chưa tới câu đầu có mốc: người học có thể đang đứng ở câu không mốc trước nó.
		const index =
			current?.index ?? Math.min(currentIdxRef.current, first.index);
		if (index !== currentIdxRef.current) onIndexChange(index);
	};
	const syncRef = useRef(sync);
	syncRef.current = sync;

	const following = active && segment.status.phase === "playing";
	useEffect(() => {
		if (!following) return;
		startedRef.current = true;
		const tick = () => syncRef.current();
		tick();
		const timer = setInterval(tick, POLL_MS);
		return () => clearInterval(timer);
	}, [following]);

	// Trình phát mới bắt đầu từ giây 0, không phải chỗ đang xem dở.
	useEffect(() => {
		if (!showVideo) startedRef.current = false;
	}, [showVideo]);

	/** Chưa nghe tới câu đầu thì xem từ giây 0, để không mất đoạn mở đầu. */
	const startsAtZero = (target: TimedSentence | undefined) =>
		target === undefined ||
		(target === timed[0] && (currentMs() ?? 0) < target.startMs);
	const playSentence = (target: TimedSentence | undefined) => {
		startedRef.current = false;
		if (target === undefined || startsAtZero(target)) {
			chosenRef.current = null;
			watchFrom(0);
			return;
		}
		chosenRef.current = target;
		watchFrom(target.startMs);
	};
	/** Câu đang chọn, hoặc câu có mốc gần nhất phía trước nó. */
	const startingPoint = () =>
		timed.findLast((item) => item.index <= currentIdxRef.current);

	const select = (index: number) => {
		const target = timed.find((item) => item.index === index);
		if (!target) return;
		setLine("spoken");
		onIndexChange(index);
		startedRef.current = false;
		chosenRef.current = target;
		watchFrom(target.startMs);
	};

	return {
		line,
		/** Gọi khi chuyển sang chế độ xem; `play` phát ngay từ câu đang luyện. */
		enter: (play: boolean) => {
			const target = startingPoint();
			startedRef.current = false;
			setLine(startsAtZero(target) ? "before" : "spoken");
			if (play) playSentence(target);
		},
		toggle: () => {
			if (playing) stop();
			else if (startedRef.current) watchFrom(null);
			else playSentence(startingPoint());
		},
		select,
		/** Phát lại câu đang xem từ đầu câu; câu không có mốc thì từ câu có mốc trước nó. */
		replay: () => playSentence(startingPoint()),
		canSelect: useCallback(
			(index: number) => timed.some((item) => item.index === index),
			[timed],
		),
		step: (delta: 1 | -1) => {
			const target =
				delta === 1
					? timed.find((item) =>
							line === "before"
								? item.index >= currentIdxRef.current
								: item.index > currentIdxRef.current,
						)
					: line === "before"
						? undefined
						: timed.findLast((item) => item.index < currentIdxRef.current);
			if (target) select(target.index);
		},
	};
}
