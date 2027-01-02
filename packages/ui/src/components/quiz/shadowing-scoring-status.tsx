import { Button } from "@teacher-os/ui/components/button";
import type {
	ShadowingModelOffer,
	ShadowingScoringJob,
} from "@teacher-os/ui/components/quiz/use-shadowing-scoring";
import { Download } from "lucide-react";

function megabytes(bytes: number): string {
	return `${Math.round(bytes / 1_000_000)} MB`;
}

function jobLabel(job: ShadowingScoringJob): string {
	switch (job.stage) {
		case "download":
			return "Đang tải bộ nhận diện giọng nói (chỉ tải một lần)";
		case "prepare":
			return "Đang khởi động bộ nhận diện…";
		case "transcribe":
			return "Đang nghe lại bản ghi của bạn…";
		case "check":
			return "Đang chuẩn bị chấm…";
		default:
			return "Đang chấm điểm…";
	}
}

export interface ShadowingScoringStatusProps {
	job: ShadowingScoringJob | null;
	offer: ShadowingModelOffer | null;
	currentIndex: number;
	/** Luôn ghi rõ số câu, khi câu đang mở không hiện trên màn hình. */
	named: boolean;
	onCancel: () => void;
	onAcceptOffer: () => void;
}

/** Tiến trình của lượt đang chấm, hoặc lời mời tải bộ nhận diện. */
export function ShadowingScoringStatus({
	job,
	offer,
	currentIndex,
	named,
	onCancel,
	onAcceptOffer,
}: ShadowingScoringStatusProps) {
	if (job) {
		const label = jobLabel(job);
		const elsewhere = named || job.sentenceIndex !== currentIndex;
		const percent =
			job.stage === "download" && job.total > 0
				? Math.min(100, Math.floor((job.loaded / job.total) * 100))
				: null;
		return (
			<div
				data-testid="shadowing-scoring-status"
				className="space-y-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<p role="status" className="text-foreground">
						{elsewhere ? `Câu ${job.sentenceIndex + 1}: ` : null}
						{label}
					</p>
					<Button type="button" variant="outline" size="xs" onClick={onCancel}>
						Hủy
					</Button>
				</div>
				{job.stage === "download" && percent !== null ? (
					<div className="flex items-center gap-3">
						<div
							role="progressbar"
							aria-label="Tiến trình tải bộ nhận diện"
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={percent}
							className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
						>
							<div
								className="h-full rounded-full bg-primary"
								style={{ width: `${percent}%` }}
							/>
						</div>
						<span className="font-mono text-muted-foreground tabular-nums">
							{megabytes(job.loaded)} / {megabytes(job.total)}
						</span>
					</div>
				) : null}
			</div>
		);
	}
	if (offer) {
		return (
			<div
				data-testid="shadowing-model-offer"
				className="space-y-2.5 rounded-lg border border-border bg-card px-3.5 py-3 text-xs"
			>
				<p role="status" className="text-foreground leading-relaxed">
					{offer.transient
						? "Lượt này trình duyệt chưa nhận diện được lời bạn nói."
						: "Trình duyệt này chưa tự nhận diện được giọng nói."}{" "}
					Bạn có thể tải bộ nhận diện (khoảng {megabytes(offer.bytes)}, chỉ tải
					một lần) để chấm {named ? `câu ${currentIndex + 1}` : "câu này"}. Bộ
					nhận diện chạy ngay trên máy và không gửi bản ghi của bạn đi đâu.
				</p>
				<Button type="button" size="sm" onClick={onAcceptOffer}>
					<Download className="size-3.5" aria-hidden="true" />
					Tải và chấm câu này
				</Button>
			</div>
		);
	}
	return null;
}
