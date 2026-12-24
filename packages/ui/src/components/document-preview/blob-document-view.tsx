import { Button } from "@teacher-os/ui/components/button";
import { cn } from "@teacher-os/ui/lib/utils";
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	layoutPdfPages,
	PDF_PAGE_GAP,
	type PdfPageBox,
	type PdfPageSize,
	type PdfPageWindow,
	type PdfScrollAnchor,
	pdfPageWindow,
	pdfScrollAnchor,
	scrollTopForAnchor,
} from "./pdf-page-layout";

// Worker pdfjs qua Vite `?url` — bundle giữ file worker riêng, không inline.
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const ZOOM_MIN = 50;
const ZOOM_MAX = 200;
const ZOOM_STEP = 10;
// Giới hạn cạnh canvas tối đa để tránh OOM khi PDF khai báo MediaBox quá lớn.
const MAX_CANVAS_SIDE = 4096;
const clampZoom = (z: number) =>
	Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z)));

export const PDF_MIME = "application/pdf";

/**
 * Hiển thị một file đã tải về dạng blob URL: PDF render qua pdfjs-dist lên
 * canvas (cuộn dọc liên tục + zoom 50–200% bước 10), còn lại coi là ảnh và dùng
 * <img> với cùng bộ điều khiển zoom. Caller sở hữu blob URL (tạo + revoke).
 * `label` là tên truy cập của khung cuộn PDF / alt của ảnh.
 */
export function BlobDocumentView({
	blobUrl,
	mimeType,
	label,
	viewportClassName,
}: {
	blobUrl: string;
	mimeType: string;
	label: string;
	/** Lớp bổ sung cho vùng khung cuộn (ví dụ `max-h-80` khi xem trước inline). */
	viewportClassName?: string;
}) {
	return mimeType === PDF_MIME ? (
		<PdfScrollView
			key={blobUrl}
			blobUrl={blobUrl}
			label={label}
			viewportClassName={viewportClassName}
		/>
	) : (
		<ImageView
			blobUrl={blobUrl}
			label={label}
			viewportClassName={viewportClassName}
		/>
	);
}

/**
 * Thumbnail thu gọn (mặc định 96×72px) không toolbar dùng cho danh sách tài liệu:
 * PDF render trang đầu bằng pdfjs, ảnh dùng `<img className="object-cover">`.
 */
export function BlobDocumentThumbnail({
	blobUrl,
	mimeType,
	label,
	width = 96,
	height = 72,
}: {
	blobUrl: string;
	mimeType: string;
	label: string;
	width?: number;
	height?: number;
}) {
	return mimeType === PDF_MIME ? (
		<PdfThumbnailCanvas
			blobUrl={blobUrl}
			label={label}
			width={width}
			height={height}
		/>
	) : (
		<ImageThumbnail blobUrl={blobUrl} label={label} />
	);
}

/** Tải PDFDocumentProxy từ blob URL và hủy an toàn khi unmount / đổi URL. */
function usePdfDocument(blobUrl: string) {
	const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setFailed(false);
		const task = pdfjsLib.getDocument({
			url: blobUrl,
			// Blob URL không hỗ trợ range request theo nghĩa network; tắt
			// auto-fetch và giới hạn ảnh nhúng tối đa 16 MP chống OOM.
			disableAutoFetch: true,
			maxImageSize: MAX_CANVAS_SIDE * MAX_CANVAS_SIDE,
		});
		task.promise
			.then((loaded) => {
				if (!cancelled) setDoc(loaded);
			})
			.catch(() => {
				if (!cancelled) setFailed(true);
			});
		return () => {
			cancelled = true;
			void task.destroy();
			setDoc(null);
		};
	}, [blobUrl]);

	return { doc, failed };
}

/** Render một trang PDF lên canvas với clamp kích thước và giữ sắc nét HiDPI. */
function renderPdfPageToCanvas(
	pdfPage: pdfjsLib.PDFPageProxy,
	canvas: HTMLCanvasElement,
	scale: number,
	minDpr: number,
	onUnexpectedError: () => void,
) {
	const viewport = pdfPage.getViewport({ scale });
	const context = canvas.getContext("2d");
	if (!context) return null;
	const rawDpr =
		typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
	const dpr = Math.max(rawDpr, minDpr);
	const maxRaw = Math.max(viewport.width * dpr, viewport.height * dpr);
	const clampFactor = maxRaw > MAX_CANVAS_SIDE ? MAX_CANVAS_SIDE / maxRaw : 1;
	const effectiveScale = dpr * clampFactor;
	canvas.width = Math.max(1, Math.floor(viewport.width * effectiveScale));
	canvas.height = Math.max(1, Math.floor(viewport.height * effectiveScale));
	canvas.style.width = `${Math.floor(viewport.width)}px`;
	canvas.style.height = `${Math.floor(viewport.height)}px`;
	const task = pdfPage.render({
		canvas,
		canvasContext: context,
		viewport,
		transform:
			effectiveScale !== 1
				? [effectiveScale, 0, 0, effectiveScale, 0, 0]
				: undefined,
	});
	task.promise.catch((err: unknown) => {
		if (!(err instanceof Error && err.name === "RenderingCancelledException")) {
			onUnexpectedError();
		}
	});
	return task;
}

/** Chỉ báo trang và điều khiển zoom dùng chung cho PDF và ảnh. */
function ViewerToolbar({
	page,
	totalPages,
	zoom,
	onZoom,
}: {
	page: number;
	totalPages: number;
	zoom: number;
	onZoom: (next: number) => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-2">
			<span
				data-testid="pdf-page-indicator"
				className="text-muted-foreground text-sm tabular-nums"
			>
				Trang {page} / {totalPages}
			</span>
			<div className="ml-auto flex items-center gap-1">
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="zoom-out"
					aria-label="Thu nhỏ"
					onClick={() => onZoom(clampZoom(zoom - ZOOM_STEP))}
					disabled={zoom <= ZOOM_MIN}
				>
					−
				</Button>
				<span
					data-testid="zoom-level"
					className="w-12 text-center text-sm tabular-nums"
				>
					{zoom}%
				</span>
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="zoom-in"
					aria-label="Phóng to"
					onClick={() => onZoom(clampZoom(zoom + ZOOM_STEP))}
					disabled={zoom >= ZOOM_MAX}
				>
					+
				</Button>
			</div>
		</div>
	);
}

const A4_SIZE: PdfPageSize = { width: 595, height: 842 };
// Kéo nhanh thanh cuộn lướt qua hàng chục trang; chờ một nhịp để các trang chỉ
// lướt qua không kịp chiếm worker của pdfjs.
const PAGE_RENDER_DELAY_MS = 80;

/**
 * Kích thước mọi trang ở tỉ lệ 1. Khởi đầu coi mọi trang bằng trang 1, rồi sửa
 * từng trang khi nó được mở, để số trang của file không quyết định lượng việc.
 */
function usePdfPageSizes(doc: pdfjsLib.PDFDocumentProxy | null) {
	const [sizes, setSizes] = useState<PdfPageSize[] | null>(null);

	useEffect(() => {
		if (!doc) return;
		let cancelled = false;
		doc
			.getPage(1)
			.then((pdfPage) => pdfPageSize(pdfPage))
			// Trang 1 hỏng vẫn xem được các trang còn lại.
			.catch(() => A4_SIZE)
			.then((size) => {
				if (!cancelled)
					setSizes(Array.from({ length: doc.numPages }, () => size));
			});
		return () => {
			cancelled = true;
		};
	}, [doc]);

	const reportSize = useCallback((pageNumber: number, size: PdfPageSize) => {
		setSizes((prev) => {
			const known = prev?.[pageNumber - 1];
			if (
				!prev ||
				!known ||
				(known.width === size.width && known.height === size.height)
			) {
				return prev;
			}
			return prev.with(pageNumber - 1, size);
		});
	}, []);

	return { sizes, reportSize };
}

function pdfPageSize(pdfPage: pdfjsLib.PDFPageProxy): PdfPageSize {
	const { width, height } = pdfPage.getViewport({ scale: 1 });
	return { width, height };
}

/** PDF: cuộn dọc qua mọi trang, chỉ các trang gần vùng nhìn có canvas. */
function PdfScrollView({
	blobUrl,
	label,
	viewportClassName,
}: {
	blobUrl: string;
	label: string;
	viewportClassName?: string;
}) {
	const frameRef = useRef<HTMLElement>(null);
	const anchorRef = useRef<PdfScrollAnchor | null>(null);
	const [zoom, setZoom] = useState(100);
	const [pageWindow, setPageWindow] = useState<PdfPageWindow>({
		first: 0,
		last: 0,
		current: 0,
	});
	const { doc, failed } = usePdfDocument(blobUrl);
	const { sizes, reportSize } = usePdfPageSizes(doc);
	const scale = zoom / 100;
	const layout = useMemo(
		() => (sizes ? layoutPdfPages(sizes, scale) : null),
		[sizes, scale],
	);

	const syncWithScroll = useCallback(() => {
		const frame = frameRef.current;
		if (!frame || !layout) return;
		const { scrollTop, clientHeight } = frame;
		anchorRef.current = pdfScrollAnchor(layout, scrollTop, clientHeight);
		const next = pdfPageWindow(layout, scrollTop, clientHeight);
		setPageWindow((prev) =>
			prev.first === next.first &&
			prev.last === next.last &&
			prev.current === next.current
				? prev
				: next,
		);
	}, [layout]);

	// Layout đổi (zoom, kích thước trang thật) làm mọi trang dịch chỗ: đưa điểm
	// đang đọc về lại giữa khung trước khi trình duyệt vẽ.
	useLayoutEffect(() => {
		const frame = frameRef.current;
		if (!frame || !layout) return;
		const top = scrollTopForAnchor(
			layout,
			anchorRef.current,
			frame.clientHeight,
		);
		// Gán scrollTop cắt quán tính cuộn trên iOS, nên chỉ gán khi thật sự lệch.
		if (Math.abs(frame.scrollTop - top) >= 1) frame.scrollTop = top;
		syncWithScroll();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(syncWithScroll);
		observer.observe(frame);
		return () => observer.disconnect();
	}, [layout, syncWithScroll]);

	if (failed) {
		return (
			<p role="alert" className="text-muted-foreground text-sm">
				Không đọc được nội dung PDF này. Hãy tải xuống để mở bằng ứng dụng khác.
			</p>
		);
	}

	return (
		<div className="flex min-w-0 flex-col gap-2">
			<ViewerToolbar
				page={pageWindow.current + 1}
				totalPages={doc?.numPages ?? 1}
				zoom={zoom}
				onZoom={setZoom}
			/>
			<section
				ref={frameRef}
				aria-label={label}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: khung cuộn cần focus để cuộn bằng bàn phím
				tabIndex={0}
				onScroll={syncWithScroll}
				className={cn(
					// Luôn có trần chiều cao: khung cao theo nội dung sẽ coi mọi trang là đang hiện.
					"@container max-h-[calc(100dvh-17rem)] min-h-64 overflow-auto rounded-lg border border-input bg-muted/40 outline-none focus-visible:shadow-[var(--focus-ring)]",
					viewportClassName,
				)}
			>
				{doc && layout ? (
					<div
						className="relative min-w-full"
						style={{ width: layout.width, height: layout.height }}
					>
						{layout.pages
							.slice(pageWindow.first, pageWindow.last + 1)
							.map((box, i) => {
								const pageNumber = pageWindow.first + i + 1;
								return (
									<PdfPageCanvas
										key={pageNumber}
										doc={doc}
										pageNumber={pageNumber}
										scale={scale}
										box={box}
										label={label}
										onSize={reportSize}
									/>
								);
							})}
					</div>
				) : (
					<p role="status" className="p-3 text-muted-foreground text-sm">
						Đang mở PDF…
					</p>
				)}
			</section>
		</div>
	);
}

/** Một trang trong khung cuộn; hủy render và trả bộ nhớ khi rời vùng nhìn. */
function PdfPageCanvas({
	doc,
	pageNumber,
	scale,
	box,
	label,
	onSize,
}: {
	doc: pdfjsLib.PDFDocumentProxy;
	pageNumber: number;
	scale: number;
	box: PdfPageBox;
	label: string;
	onSize: (pageNumber: number, size: PdfPageSize) => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const openedRef = useRef<{
		pdfPage: pdfjsLib.PDFPageProxy;
		canvas: HTMLCanvasElement;
	} | null>(null);
	// Lỗi gắn với tỉ lệ đang xem để đổi zoom là thử lại.
	const [failedScale, setFailedScale] = useState<number | null>(null);
	const failed = failedScale === scale;

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		let cancelled = false;
		let renderTask: { cancel: () => void } | null = null;
		const fail = () => {
			if (!cancelled) setFailedScale(scale);
		};
		const timer = setTimeout(() => {
			doc
				.getPage(pageNumber)
				.then((pdfPage) => {
					if (cancelled) return;
					openedRef.current = { pdfPage, canvas };
					onSize(pageNumber, pdfPageSize(pdfPage));
					renderTask = renderPdfPageToCanvas(pdfPage, canvas, scale, 1, fail);
					if (!renderTask) fail();
				})
				.catch(fail);
		}, PAGE_RENDER_DELAY_MS);
		return () => {
			cancelled = true;
			clearTimeout(timer);
			renderTask?.cancel();
			setFailedScale(null);
		};
	}, [doc, pageNumber, scale, onSize]);

	// Khai báo sau effect render để chạy sau khi render đã bị hủy.
	useEffect(
		() => () => {
			const opened = openedRef.current;
			if (!opened) return;
			opened.pdfPage.cleanup();
			// Safari giới hạn tổng bộ nhớ canvas và chỉ trả lại khi GC; thu canvas
			// về 0 để đọc qua nhiều trang không chạm trần.
			opened.canvas.width = 0;
			opened.canvas.height = 0;
		},
		[],
	);

	return (
		<div
			className="absolute overflow-hidden bg-muted ring-1 ring-border"
			style={{
				...box,
				// Căn giữa theo khung nhìn, không theo trang rộng nhất, để một trang
				// khổ ngang không đẩy các trang dọc lệch sang phải trên màn hẹp.
				left: `max(${PDF_PAGE_GAP}px, calc((100cqw - ${box.width}px) / 2))`,
			}}
		>
			{failed ? (
				<p role="alert" className="p-3 text-muted-foreground text-sm">
					Không hiển thị được trang {pageNumber}.
				</p>
			) : (
				<canvas
					ref={canvasRef}
					role="img"
					className="block"
					aria-label={`${label} – trang ${pageNumber}`}
				/>
			)}
		</div>
	);
}

/** PDF thumbnail: chỉ render trang 1 vừa khung cover, không toolbar. */
function PdfThumbnailCanvas({
	blobUrl,
	label,
	width,
	height,
}: {
	blobUrl: string;
	label: string;
	width: number;
	height: number;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const { doc, failed: docFailed } = usePdfDocument(blobUrl);
	const [renderFailed, setRenderFailed] = useState(false);

	useEffect(() => {
		void blobUrl;
		setRenderFailed(false);
	}, [blobUrl]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!doc || !canvas) return;
		let cancelled = false;
		let renderTask: { cancel: () => void } | null = null;
		doc
			.getPage(1)
			.then((pdfPage) => {
				if (cancelled) return;
				const base = pdfPage.getViewport({ scale: 1 });
				const coverScale = Math.max(
					width / Math.max(1, base.width),
					height / Math.max(1, base.height),
				);
				renderTask = renderPdfPageToCanvas(
					pdfPage,
					canvas,
					coverScale,
					2,
					() => {
						if (!cancelled) setRenderFailed(true);
					},
				);
			})
			.catch(() => {
				if (!cancelled) setRenderFailed(true);
			});
		return () => {
			cancelled = true;
			renderTask?.cancel();
		};
	}, [doc, width, height]);

	if (docFailed || renderFailed) {
		return (
			<span
				role="alert"
				className="flex size-full items-center justify-center px-1 text-center text-[10px] text-destructive leading-tight"
			>
				Lỗi PDF
			</span>
		);
	}

	return (
		<span className="flex size-full items-start justify-center overflow-hidden bg-background">
			<canvas ref={canvasRef} className="block shrink-0" aria-label={label} />
		</span>
	);
}

/** Ảnh thumbnail: lấp đầy khung theo tỉ lệ cover, không toolbar. */
function ImageThumbnail({
	blobUrl,
	label,
}: {
	blobUrl: string;
	label: string;
}) {
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		void blobUrl;
		setFailed(false);
	}, [blobUrl]);

	if (failed) {
		return (
			<span
				role="alert"
				className="flex size-full items-center justify-center px-1 text-center text-[10px] text-destructive leading-tight"
			>
				Lỗi ảnh
			</span>
		);
	}

	return (
		<img
			src={blobUrl}
			alt={label}
			onError={() => setFailed(true)}
			className="size-full object-cover"
		/>
	);
}

/** Ảnh PNG/JPEG/WEBP: <img> scale theo zoom, indicator cố định "1 / 1". */
function ImageView({
	blobUrl,
	label,
	viewportClassName,
}: {
	blobUrl: string;
	label: string;
	viewportClassName?: string;
}) {
	const [zoom, setZoom] = useState(100);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		void blobUrl;
		setFailed(false);
	}, [blobUrl]);

	if (failed) {
		return (
			<p role="alert" className="text-muted-foreground text-sm">
				Không đọc được nội dung ảnh này. Hãy tải xuống để mở bằng ứng dụng khác.
			</p>
		);
	}

	return (
		<div className="flex min-w-0 flex-col gap-2">
			<ViewerToolbar page={1} totalPages={1} zoom={zoom} onZoom={setZoom} />
			<div
				className={cn(
					"overflow-auto rounded-lg border border-input bg-muted/40 p-3",
					viewportClassName,
				)}
			>
				<img
					src={blobUrl}
					alt={label}
					onError={() => setFailed(true)}
					className="mx-auto block max-w-none"
					style={{ width: `${zoom}%` }}
				/>
			</div>
		</div>
	);
}
