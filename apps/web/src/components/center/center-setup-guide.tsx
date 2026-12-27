import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";

/** Việc đầu tiên của trung tâm mới; mất đi khi đã có lớp và học viên. */
export function CenterSetupGuide({
	hasClass,
	hasStudent,
	hasTeacher,
}: {
	hasClass: boolean;
	hasStudent: boolean;
	hasTeacher: boolean;
}) {
	const steps = [
		{
			title: "Tạo lớp học đầu tiên",
			note: "Đặt tên, lịch học và học phí. Giáo trình có thể chọn sau.",
			done: hasClass,
			optional: false,
			action: "Tạo lớp",
			to: "/classes",
			search: { action: "create" as const },
		},
		{
			title: "Thêm học viên",
			note: "Nhập tên và số điện thoại, rồi xếp học viên vào lớp.",
			done: hasStudent,
			optional: false,
			action: "Thêm học viên",
			to: "/students",
			search: undefined,
		},
		{
			title: "Có thêm giáo viên (không bắt buộc)",
			note: "Gửi email của giáo viên cho người quản trị nền tảng để họ gửi lời mời. Bạn tự dạy thì bỏ qua bước này.",
			done: hasTeacher,
			optional: true,
			action: "Xem giáo viên",
			to: "/people",
			search: undefined,
		},
	];
	const nextStep = steps.findIndex((step) => !step.done && !step.optional);

	return (
		<section aria-labelledby="center-setup-title" className="mb-8">
			<h2
				id="center-setup-title"
				className="mb-3 font-semibold text-lg tracking-tight"
			>
				Bắt đầu với trung tâm của bạn
			</h2>
			<Card className="p-0">
				<ol className="divide-y">
					{steps.map((step, index) => (
						<li
							key={step.title}
							className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4"
						>
							<span
								aria-hidden="true"
								className={cn(
									"grid size-7 shrink-0 place-items-center rounded-full border font-medium text-sm tabular-nums",
									step.done && "border-success text-success",
								)}
							>
								{step.done ? <Check className="size-4" /> : index + 1}
							</span>
							<div className="min-w-0 flex-1 basis-48">
								<h3 className="font-medium">{step.title}</h3>
								<p className="text-muted-foreground text-sm">
									{step.done ? "Đã xong" : step.note}
								</p>
							</div>
							{!step.done && (
								<Link
									to={step.to}
									search={step.search}
									className={buttonVariants({
										variant: index === nextStep ? "default" : "outline",
										size: "sm",
									})}
								>
									{step.action}
								</Link>
							)}
						</li>
					))}
				</ol>
			</Card>
		</section>
	);
}
