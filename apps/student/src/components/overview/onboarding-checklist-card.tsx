import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@teacher-os/ui/components/button";
import {
	ArrowRight,
	ChevronDown,
	ChevronUp,
	Clock,
	ExternalLink,
	EyeOff,
	PlayCircle,
	RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
	type OnboardingChecklistController,
	useOnboardingChecklist,
} from "@/lib/onboarding-checklist-store";
import {
	type ResolvedOnboardingVideo,
	resolveOnboardingVideos,
} from "@/lib/onboarding-videos-config";

export interface OnboardingChecklistCardProps {
	userId: string;
	videos?: readonly ResolvedOnboardingVideo[];
	checklist?: OnboardingChecklistController;
	/**
	 * Khi `true` (mặc định cho standalone), nếu thẻ bị ẩn sẽ tự render nút
	 * khôi phục gọn `"Xem lại hướng dẫn nhanh"`. Khi nhúng vào trang tổng quan
	 * có vị trí khôi phục riêng ở cuối trang, đặt `false` và dùng
	 * `<OnboardingChecklistRestoreButton />` ở cuối trang.
	 */
	showInlineRestoreWhenDismissed?: boolean;
	className?: string;
}

export function OnboardingChecklistRestoreButton({
	onRestore,
	className,
}: {
	onRestore: () => void;
	className?: string;
}) {
	return (
		<div
			data-testid="onboarding-checklist-restore-bar"
			className={cn("flex justify-center", className)}
		>
			<Button
				type="button"
				variant="ghost"
				size="sm"
				onClick={onRestore}
				data-testid="onboarding-checklist-restore"
				className="text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0"
			>
				<RotateCcw aria-hidden="true" className="size-3.5" />
				<span>Xem lại hướng dẫn nhanh</span>
			</Button>
		</div>
	);
}

export function OnboardingChecklistCard({
	userId,
	videos,
	checklist,
	showInlineRestoreWhenDismissed = true,
	className,
}: OnboardingChecklistCardProps) {
	const internalChecklist = useOnboardingChecklist(
		userId,
		checklist ? null : undefined,
	);
	const controller = checklist ?? internalChecklist;
	const resolvedVideos = videos ?? resolveOnboardingVideos();

	if (controller.state.dismissed) {
		if (!showInlineRestoreWhenDismissed) {
			return null;
		}
		return (
			<OnboardingChecklistRestoreButton
				onRestore={() => controller.setDismissed(false)}
				className={className}
			/>
		);
	}

	const availableVideos = resolvedVideos.filter((video) => video.url !== null);
	const availableCount = availableVideos.length;
	const watchedAvailableCount = availableVideos.filter((video) =>
		controller.state.watchedIds.includes(video.id),
	).length;
	const progressPercent =
		availableCount > 0
			? Math.round((watchedAvailableCount / availableCount) * 100)
			: 0;

	return (
		<section
			id="onboarding-guide"
			aria-labelledby="onboarding-guide-heading"
			data-testid="onboarding-checklist-card"
			className={cn(
				"min-w-0 space-y-4 rounded-xl border bg-card p-5 shadow-sm md:p-6",
				className,
			)}
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0 space-y-1.5">
					<div className="flex flex-wrap items-center gap-2">
						<h2
							id="onboarding-guide-heading"
							className="font-semibold text-foreground text-lg tracking-tight"
						>
							Hướng dẫn nhanh
						</h2>
						<span
							data-testid="onboarding-checklist-status"
							className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 font-medium text-secondary-foreground text-xs tabular-nums"
						>
							{availableCount === 0
								? "Video sắp ra mắt"
								: `${watchedAvailableCount}/${availableCount} đã xem`}
						</span>
					</div>
					<p className="text-muted-foreground text-sm leading-relaxed">
						4 bước ngắn giúp bạn làm quen lịch học, luyện tập, từ vựng và theo
						dõi tiến độ.
					</p>
				</div>

				<div className="flex shrink-0 flex-wrap items-center gap-1.5">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-expanded={!controller.state.collapsed}
						aria-controls="onboarding-guide-list"
						onClick={() => controller.setCollapsed(!controller.state.collapsed)}
						data-testid="onboarding-checklist-toggle-collapse"
						className="text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0"
					>
						{controller.state.collapsed ? (
							<>
								<ChevronDown aria-hidden="true" className="size-4" />
								<span>Mở rộng</span>
							</>
						) : (
							<>
								<ChevronUp aria-hidden="true" className="size-4" />
								<span>Thu gọn</span>
							</>
						)}
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => controller.setDismissed(true)}
						data-testid="onboarding-checklist-dismiss"
						className="text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0"
					>
						<EyeOff aria-hidden="true" className="size-4" />
						<span>Ẩn hướng dẫn</span>
					</Button>
				</div>
			</div>

			{availableCount > 0 ? (
				<div
					role="progressbar"
					aria-label="Tiến độ xem video hướng dẫn"
					aria-valuemin={0}
					aria-valuemax={availableCount}
					aria-valuenow={watchedAvailableCount}
					className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
				>
					<div
						className="h-full rounded-full bg-primary transition-[width] duration-200"
						style={{ width: `${progressPercent}%` }}
					/>
				</div>
			) : null}

			{!controller.state.collapsed ? (
				<ul
					id="onboarding-guide-list"
					className="grid grid-cols-1 gap-3 md:grid-cols-2"
				>
					{resolvedVideos.map((video) => {
						const hasVideo = video.url !== null;
						const isWatched =
							hasVideo && controller.state.watchedIds.includes(video.id);

						return (
							<li
								key={video.id}
								data-testid={`onboarding-video-item-${video.id}`}
								className={cn(
									"flex min-w-0 flex-col justify-between gap-3 rounded-lg border bg-background p-4 transition-colors",
									isWatched && "bg-muted/40",
								)}
							>
								<div className="flex min-w-0 items-start gap-3">
									{hasVideo ? (
										<input
											type="checkbox"
											checked={isWatched}
											onChange={(event) =>
												controller.setWatched(video.id, event.target.checked)
											}
											aria-label={`Đánh dấu đã xem: ${video.title}`}
											data-testid={`onboarding-video-checkbox-${video.id}`}
											className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border border-input accent-primary focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
										/>
									) : (
										<span
											aria-hidden="true"
											className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
										>
											<PlayCircle className="size-3.5" />
										</span>
									)}

									<div className="min-w-0 flex-1 space-y-1">
										<p
											className={cn(
												"break-words font-medium text-foreground text-sm leading-snug",
												isWatched && "text-muted-foreground line-through",
											)}
										>
											{video.title}
										</p>
										<p className="break-words text-muted-foreground text-xs leading-relaxed">
											{video.description}
										</p>
									</div>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
									<div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
										{!hasVideo ? (
											<span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
												Sắp ra mắt
											</span>
										) : isWatched ? (
											<span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
												Đã xem
											</span>
										) : null}
										<span className="inline-flex items-center gap-1 tabular-nums">
											<Clock aria-hidden="true" className="size-3" />
											<span>{video.durationLabel}</span>
										</span>
									</div>

									{video.url ? (
										<a
											href={video.url}
											target="_blank"
											rel="noopener noreferrer"
											onClick={() => controller.markWatched(video.id)}
											data-testid={`onboarding-video-watch-${video.id}`}
											className={cn(
												buttonVariants({
													variant: isWatched ? "outline" : "default",
													size: "sm",
												}),
												"shrink-0 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0",
											)}
										>
											<span>Xem video</span>
											<ExternalLink aria-hidden="true" className="size-3.5" />
										</a>
									) : (
										<Link
											to={video.ctaPath}
											data-testid={`onboarding-video-explore-${video.id}`}
											className={cn(
												buttonVariants({ variant: "outline", size: "sm" }),
												"shrink-0 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0",
											)}
										>
											<span>Khám phá ngay</span>
											<ArrowRight aria-hidden="true" className="size-3.5" />
										</Link>
									)}
								</div>
							</li>
						);
					})}
				</ul>
			) : null}
		</section>
	);
}
