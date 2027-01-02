import {
	buildPassageModel,
	normalizeReadingAnnotations,
	READING_HIGHLIGHT_COLORS,
	type ReadingAnnotation,
	type ReadingHighlightColor,
} from "@teacher-os/ui/lib/reading-annotations";
import { cn } from "@teacher-os/ui/lib/utils";
import { Eraser, Highlighter, Trash2 } from "lucide-react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
} from "react";

export type ReadingAnnotationMode = "edit" | "readonly";

export interface ReadingAnnotationConfig {
	mode: ReadingAnnotationMode;
	items: readonly ReadingAnnotation[];
	onChange?: (next: ReadingAnnotation[]) => void;
}

export type StudyPenTool = "highlight" | "eraser";

export type StudyDictionaryPolicy = "enabled" | "locked_exam" | "hidden";

export interface StudyAnnotationContextValue {
	mode: ReadingAnnotationMode;
	penEnabled: boolean;
	setPenEnabled: (enabled: boolean) => void;
	togglePen: () => void;
	penColor: ReadingHighlightColor;
	setPenColor: (color: ReadingHighlightColor) => void;
	penTool: StudyPenTool;
	setPenTool: (tool: StudyPenTool) => void;
	getSurfaceItems: (
		surfaceId: string,
		text: string,
	) => readonly ReadingAnnotation[];
	setSurfaceItems: (
		surfaceId: string,
		text: string,
		next: ReadingAnnotation[],
	) => void;
	clearAll: () => void;
	totalCount: number;
	dictionaryPolicy: StudyDictionaryPolicy;
	onLookupWord?: (word: string, anchorRect: DOMRect) => void;
}

const StudyAnnotationContext =
	createContext<StudyAnnotationContextValue | null>(null);

export function useStudyAnnotationContext(): StudyAnnotationContextValue | null {
	return useContext(StudyAnnotationContext);
}

export interface StudyAnnotationProviderProps {
	mode: ReadingAnnotationMode;
	/** Optional controlled getter keyed by `(surfaceId, text)`. */
	getSurfaceItems?: (
		surfaceId: string,
		text: string,
	) => readonly ReadingAnnotation[];
	/** Optional controlled setter keyed by `(surfaceId, text, next)`. */
	setSurfaceItems?: (
		surfaceId: string,
		text: string,
		next: ReadingAnnotation[],
	) => void;
	/** Optional controlled clear-all across every surface. */
	onClearAll?: () => void;
	/** Optional controlled total highlight count across surfaces. */
	totalCount?: number;
	/** Optional initial items for uncontrolled mode (keyed by surfaceId). */
	initialSurfaces?: Record<string, readonly ReadingAnnotation[]>;
	defaultPenEnabled?: boolean;
	defaultPenColor?: ReadingHighlightColor;
	dictionaryPolicy?: StudyDictionaryPolicy;
	onLookupWord?: (word: string, anchorRect: DOMRect) => void;
	children: ReactNode;
}

/**
 * Provider quản lý trạng thái highlight/ghi chú dùng chung cho mọi vùng text
 * trong một bài tập/đề (bài đọc, câu hỏi, hướng dẫn, transcript) cùng chế độ
 * Highlighter Pen Mode (LMS-FB-26).
 */
export function StudyAnnotationProvider({
	mode,
	getSurfaceItems: controlledGet,
	setSurfaceItems: controlledSet,
	onClearAll: controlledClearAll,
	totalCount: controlledTotalCount,
	initialSurfaces,
	defaultPenEnabled = false,
	defaultPenColor = "yellow",
	dictionaryPolicy = "hidden",
	onLookupWord,
	children,
}: StudyAnnotationProviderProps) {
	const isControlled = controlledGet !== undefined;
	const [uncontrolledMap, setUncontrolledMap] = useState<
		Record<string, ReadingAnnotation[]>
	>(() => {
		if (!initialSurfaces) return {};
		const next: Record<string, ReadingAnnotation[]> = {};
		for (const [k, list] of Object.entries(initialSurfaces)) {
			next[k] = [...list];
		}
		return next;
	});
	const uncontrolledRef = useRef(uncontrolledMap);
	uncontrolledRef.current = uncontrolledMap;

	const [penEnabled, setPenEnabledState] = useState(
		mode === "edit" ? defaultPenEnabled : false,
	);
	const [penColor, setPenColor] =
		useState<ReadingHighlightColor>(defaultPenColor);
	const [penTool, setPenTool] = useState<StudyPenTool>("highlight");

	const effectivePenEnabled = mode === "edit" && penEnabled;

	const setPenEnabled = useCallback(
		(enabled: boolean) => {
			if (mode !== "edit") {
				setPenEnabledState(false);
				return;
			}
			setPenEnabledState(enabled);
		},
		[mode],
	);

	const togglePen = useCallback(() => {
		if (mode !== "edit") return;
		setPenEnabledState((prev) => !prev);
	}, [mode]);

	const getSurfaceItems = useCallback(
		(surfaceId: string, text: string): readonly ReadingAnnotation[] => {
			if (isControlled && controlledGet) {
				return controlledGet(surfaceId, text);
			}
			return uncontrolledMap[surfaceId] ?? [];
		},
		[isControlled, controlledGet, uncontrolledMap],
	);

	const setSurfaceItems = useCallback(
		(surfaceId: string, text: string, next: ReadingAnnotation[]) => {
			if (mode !== "edit") return;
			if (isControlled) {
				controlledSet?.(surfaceId, text, next);
				return;
			}
			const model = buildPassageModel(text);
			const normalized = normalizeReadingAnnotations(
				next,
				model.canonicalText.length,
			);
			setUncontrolledMap((prev) => {
				if (normalized.length === 0) {
					if (!(surfaceId in prev)) return prev;
					const copy = { ...prev };
					delete copy[surfaceId];
					return copy;
				}
				return { ...prev, [surfaceId]: normalized };
			});
		},
		[mode, isControlled, controlledSet],
	);

	const clearAll = useCallback(() => {
		if (mode !== "edit") return;
		if (isControlled) {
			controlledClearAll?.();
			return;
		}
		setUncontrolledMap({});
	}, [mode, isControlled, controlledClearAll]);

	const totalCount = useMemo(() => {
		if (controlledTotalCount !== undefined) return controlledTotalCount;
		let sum = 0;
		for (const items of Object.values(uncontrolledMap)) {
			sum += items.length;
		}
		return sum;
	}, [controlledTotalCount, uncontrolledMap]);

	const value = useMemo<StudyAnnotationContextValue>(
		() => ({
			mode,
			penEnabled: effectivePenEnabled,
			setPenEnabled,
			togglePen,
			penColor,
			setPenColor,
			penTool,
			setPenTool,
			getSurfaceItems,
			setSurfaceItems,
			clearAll,
			totalCount,
			dictionaryPolicy,
			onLookupWord,
		}),
		[
			mode,
			effectivePenEnabled,
			setPenEnabled,
			togglePen,
			penColor,
			penTool,
			getSurfaceItems,
			setSurfaceItems,
			clearAll,
			totalCount,
			dictionaryPolicy,
			onLookupWord,
		],
	);

	return (
		<StudyAnnotationContext.Provider value={value}>
			{children}
		</StudyAnnotationContext.Provider>
	);
}

const COLOR_SWATCH_META: Record<
	ReadingHighlightColor,
	{ label: string; dotClass: string }
> = {
	yellow: {
		label: "Màu vàng",
		dotClass: "bg-amber-300 border-amber-500/70",
	},
	green: {
		label: "Màu xanh lá",
		dotClass: "bg-emerald-300 border-emerald-500/70",
	},
	pink: {
		label: "Màu hồng",
		dotClass: "bg-pink-300 border-pink-500/70",
	},
	blue: {
		label: "Màu xanh dương",
		dotClass: "bg-sky-300 border-sky-500/70",
	},
};

export interface StudyAnnotationToolbarProps {
	className?: string;
	rightSlot?: ReactNode;
}

/**
 * Sticky toolbar cho Highlighter Pen Mode + chọn màu/tẩy + số lượng highlight
 * + slot tiện ích (vd. Quick Dictionary ở STORY-3.2b).
 */
export function StudyAnnotationToolbar({
	className,
	rightSlot,
}: StudyAnnotationToolbarProps) {
	const ctx = useStudyAnnotationContext();
	const [confirmClearAll, setConfirmClearAll] = useState(false);

	if (!ctx) return null;
	const isEdit = ctx.mode === "edit";
	const showEditControls = isEdit;
	const hasAnyContent = showEditControls || ctx.totalCount > 0 || rightSlot;
	if (!hasAnyContent) return null;

	return (
		<div
			role="toolbar"
			aria-label="Công cụ học tập"
			data-testid="study-annotation-toolbar"
			data-reading-ui="true"
			className={cn(
				"sticky top-14 z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-border border-b bg-background/95 px-3 py-1.5 backdrop-blur sm:px-4",
				className,
			)}
		>
			<div className="flex flex-wrap items-center gap-1.5">
				{showEditControls && (
					<>
						<button
							type="button"
							data-testid="highlighter-pen-toggle"
							aria-pressed={ctx.penEnabled && ctx.penTool === "highlight"}
							onClick={() => {
								if (ctx.penEnabled && ctx.penTool === "highlight") {
									ctx.setPenEnabled(false);
								} else {
									ctx.setPenTool("highlight");
									ctx.setPenEnabled(true);
								}
							}}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
								ctx.penEnabled && ctx.penTool === "highlight"
									? "border-amber-500/60 bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100"
									: "border-input bg-background text-foreground hover:bg-accent",
							)}
						>
							<Highlighter aria-hidden="true" className="size-3.5" />
							<span>
								{ctx.penEnabled && ctx.penTool === "highlight"
									? "Bút tô sáng: Bật"
									: "Bút tô sáng"}
							</span>
						</button>

						<fieldset
							aria-label="Chọn màu bút tô sáng"
							className="m-0 inline-flex items-center gap-0.5 rounded-md border border-border bg-muted/40 px-1 py-0"
						>
							{READING_HIGHLIGHT_COLORS.map((color) => {
								const meta = COLOR_SWATCH_META[color];
								const active =
									ctx.penColor === color && ctx.penTool === "highlight";
								return (
									<button
										key={color}
										type="button"
										data-testid={`highlighter-color-${color}`}
										aria-label={meta.label}
										aria-pressed={active}
										onClick={() => {
											ctx.setPenColor(color);
											ctx.setPenTool("highlight");
											ctx.setPenEnabled(true);
										}}
										className="group inline-flex size-7 items-center justify-center rounded-full focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
									>
										<span
											aria-hidden="true"
											className={cn(
												"size-5 rounded-full border transition-transform",
												meta.dotClass,
												active
													? "scale-110 ring-2 ring-primary ring-offset-1 ring-offset-background"
													: "opacity-80 group-hover:opacity-100",
											)}
										/>
									</button>
								);
							})}
						</fieldset>

						<button
							type="button"
							data-testid="highlighter-eraser-toggle"
							aria-pressed={ctx.penEnabled && ctx.penTool === "eraser"}
							onClick={() => {
								if (ctx.penEnabled && ctx.penTool === "eraser") {
									ctx.setPenEnabled(false);
									ctx.setPenTool("highlight");
								} else {
									ctx.setPenTool("eraser");
									ctx.setPenEnabled(true);
								}
							}}
							className={cn(
								"inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
								ctx.penEnabled && ctx.penTool === "eraser"
									? "border-destructive/50 bg-destructive-soft text-destructive"
									: "border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
							)}
						>
							<Eraser aria-hidden="true" className="size-3.5" />
							<span>Tẩy tô</span>
						</button>
					</>
				)}

				{ctx.totalCount > 0 && (
					<span
						data-testid="study-annotation-count"
						className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums"
					>
						{ctx.totalCount} tô sáng
					</span>
				)}

				{isEdit &&
					ctx.totalCount > 0 &&
					(confirmClearAll ? (
						<div className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-xs">
							<span className="text-foreground">Xoá toàn bộ tô sáng?</span>
							<button
								type="button"
								data-testid="study-clear-all-confirm"
								onClick={() => {
									ctx.clearAll();
									setConfirmClearAll(false);
								}}
								className="inline-flex min-h-6 items-center justify-center rounded bg-destructive px-2 font-medium text-primary-foreground hover:opacity-90 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
							>
								Xoá
							</button>
							<button
								type="button"
								onClick={() => setConfirmClearAll(false)}
								className="inline-flex min-h-6 items-center justify-center rounded px-2 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
							>
								Huỷ
							</button>
						</div>
					) : (
						<button
							type="button"
							data-testid="study-clear-all-button"
							onClick={() => setConfirmClearAll(true)}
							className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1 font-medium text-muted-foreground text-xs transition-colors hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
						>
							<Trash2 aria-hidden="true" className="size-3.5" />
							<span>Xoá tất cả</span>
						</button>
					))}
			</div>

			{rightSlot ? (
				<div className="flex flex-wrap items-center gap-1.5">{rightSlot}</div>
			) : null}
		</div>
	);
}
