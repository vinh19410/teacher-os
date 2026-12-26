import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { Building2, Info, Plus } from "lucide-react";
import { useState } from "react";
import { CreateCenterDialog } from "@/components/centers/center-dialogs";
import {
	CenterChips,
	CenterCounts,
	QuerySection,
} from "@/components/centers/center-ui";
import { centersQueryOptions } from "@/lib/repos/centers";

export const Route = createFileRoute("/_auth/centers/")({
	component: AdminCentersRoute,
});

export function AdminCentersRoute() {
	const navigate = useNavigate();
	const query = useQuery(centersQueryOptions());
	const [creating, setCreating] = useState(false);
	const currentIntake = query.data?.centers.find((c) => c.isDefaultIntake);

	return (
		<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1 basis-72">
					<h1 className="font-semibold text-xl tracking-tight">Trung tâm</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Tạo trung tâm, mời chủ trung tâm và giáo viên đứng lớp, ngưng hoặc
						khôi phục thành viên. Không gian riêng của giáo viên dùng từ trước
						không nằm trong danh sách này.
					</p>
				</div>
				<Button onClick={() => setCreating(true)} disabled={!query.data}>
					<Plus aria-hidden="true" />
					Tạo trung tâm
				</Button>
			</div>

			<QuerySection
				query={query}
				loadingText="Đang tải danh sách trung tâm…"
				errorText="Không tải được danh sách trung tâm."
			>
				{({ centers }) =>
					centers.length === 0 ? (
						<Card className="flex flex-col items-center gap-3 p-8 text-center">
							<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
								<Building2 aria-hidden="true" className="size-5" />
							</span>
							<div className="max-w-md">
								<p className="font-medium text-sm">Chưa có trung tâm nào</p>
								<p className="mt-1 text-muted-foreground text-sm">
									Tạo trung tâm đầu tiên rồi mời chủ trung tâm qua email.
								</p>
							</div>
						</Card>
					) : (
						<>
							<div className="flex items-start gap-2.5 rounded-xl border bg-card px-4 py-3 text-sm shadow-xs">
								<Info
									aria-hidden="true"
									className="mt-0.5 size-4 shrink-0 text-muted-foreground"
								/>
								<p className="min-w-0 flex-1">
									{currentIntake ? (
										<>
											Đăng ký từ website và học viên lạ vào{" "}
											<strong className="font-medium">
												{currentIntake.displayName}
											</strong>
											.
										</>
									) : (
										"Chưa chọn nơi nhận mặc định: đăng ký từ website và học viên lạ vẫn đi theo cách cũ."
									)}{" "}
									<span className="text-muted-foreground">
										Website chỉ nhận đăng ký khi bộ phận kỹ thuật đã bật phần
										này.
									</span>
								</p>
							</div>
							<ul className="flex flex-col gap-4">
								{centers.map((center) => (
									<li key={center.orgId}>
										<Card
											className="relative flex flex-col gap-4 p-5 transition-colors hover:bg-muted/40"
											data-testid="center-card"
										>
											<div className="flex flex-wrap items-center gap-2">
												<h2 className="min-w-0 break-words font-semibold text-base">
													<Link
														to="/centers/$orgId"
														params={{ orgId: center.orgId }}
														className="rounded-sm underline-offset-4 outline-none after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:after:shadow-[var(--focus-ring)]"
													>
														{center.displayName}
													</Link>
												</h2>
												<CenterChips center={center} />
											</div>
											<CenterCounts center={center} />
										</Card>
									</li>
								))}
							</ul>
						</>
					)
				}
			</QuerySection>

			{creating && (
				<CreateCenterDialog
					currentIntake={currentIntake}
					onClose={() => setCreating(false)}
					onCreated={(center) => {
						setCreating(false);
						void navigate({
							to: "/centers/$orgId",
							params: { orgId: center.orgId },
						});
					}}
				/>
			)}
		</div>
	);
}
