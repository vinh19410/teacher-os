import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	MCP_TOKEN_ERROR_CODES,
	MCP_TOKEN_MAX_ACTIVE,
	type McpTokenCreate,
	type McpTokenSummary,
} from "@teacher-os/api/mcp-token-contracts";
import { ChevronDown } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { SectionLabel } from "@/components/ui/section-label";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";
import {
	buildAntigravityCliCommand,
	buildAntigravityConfigJson,
	buildClaudeDesktopConfigJson,
	buildMcpEndpointUrl,
	createMcpTokenRequest,
	McpTokenRequestError,
	mcpTokensQueryKey,
	mcpTokensQueryOptions,
	revokeMcpTokenRequest,
} from "@/lib/repos/mcp-tokens";

type ExpiryOption = "30" | "90" | "365" | "never";
type McpClientId = "claude-desktop" | "antigravity";

function parseExpiryOption(
	value: ExpiryOption,
): McpTokenCreate["expiresInDays"] {
	if (value === "30") return 30;
	if (value === "90") return 90;
	if (value === "365") return 365;
	return null;
}

function formatDateVi(iso: string): string {
	return new Date(iso).toLocaleString("vi-VN", {
		dateStyle: "short",
		timeStyle: "short",
	});
}

function maskToken(tokenPrefix: string): string {
	return `${tokenPrefix}${"•".repeat(20)}`;
}

function isTokenExpired(token: McpTokenSummary, nowMs: number): boolean {
	if (!token.expiresAt) return false;
	return new Date(token.expiresAt).getTime() <= nowMs;
}

export function McpTokenCard() {
	const baseUrl = getApiBaseUrl();
	const queryClient = useQueryClient();
	const { data, isLoading, error, refetch } = useQuery(
		mcpTokensQueryOptions(baseUrl),
	);

	const [deviceName, setDeviceName] = useState("");
	const [expiry, setExpiry] = useState<ExpiryOption>("90");
	const [creating, setCreating] = useState(false);
	const [createdSecret, setCreatedSecret] = useState<{
		token: McpTokenSummary;
		rawToken: string;
	} | null>(null);
	const [revealed, setRevealed] = useState(false);
	const [activeClient, setActiveClient] =
		useState<McpClientId>("claude-desktop");
	const [guideOpen, setGuideOpen] = useState(false);
	const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [liveStatus, setLiveStatus] = useState("");

	const tokens = data?.tokens ?? [];
	const maxActive = data?.maxActiveTokens ?? MCP_TOKEN_MAX_ACTIVE;
	const mcpPath = data?.mcpPath ?? "/mcp";
	const mcpUrl = buildMcpEndpointUrl(baseUrl, mcpPath);
	const isForbidden =
		error instanceof McpTokenRequestError && error.status === 403;
	const nowMs = Date.now();
	const activeCount = useMemo(
		() =>
			tokens.filter((item) => !item.revokedAt && !isTokenExpired(item, nowMs))
				.length,
		[tokens, nowMs],
	);
	const atLimit = activeCount >= maxActive;

	async function handleCreate(event: FormEvent) {
		event.preventDefault();
		if (creating || atLimit) return;
		const trimmed = deviceName.trim();
		if (!trimmed || trimmed.length > 80) {
			toast.error("Tên thiết bị phải từ 1 đến 80 ký tự.");
			return;
		}
		setCreating(true);
		try {
			const res = await createMcpTokenRequest(
				{
					name: trimmed,
					expiresInDays: parseExpiryOption(expiry),
				},
				baseUrl,
			);
			setCreatedSecret(res);
			setRevealed(false);
			setDeviceName("");
			setLiveStatus(`Đã tạo mã kết nối ${res.token.name}.`);
			toast.success("Đã tạo mã kết nối MCP");
			await queryClient.invalidateQueries({ queryKey: mcpTokensQueryKey });
		} catch (err) {
			if (
				err instanceof McpTokenRequestError &&
				err.code === MCP_TOKEN_ERROR_CODES.LIMIT_REACHED
			) {
				toast.error(
					`Đã đạt tối đa ${maxActive} mã đang hoạt động. Hãy thu hồi bớt mã cũ trước khi tạo thêm.`,
				);
			} else if (err instanceof McpTokenRequestError && err.status === 403) {
				setCreatedSecret(null);
				setRevealed(false);
				setConfirmRevokeId(null);
				toast.error("Tài khoản của bạn không có quyền tạo mã kết nối MCP.");
				await queryClient.invalidateQueries({ queryKey: mcpTokensQueryKey });
			} else {
				toast.error("Không tạo được mã kết nối. Vui lòng thử lại.");
			}
		} finally {
			setCreating(false);
		}
	}

	async function handleRevoke(tokenId: string) {
		if (revokingId) return;
		setRevokingId(tokenId);
		try {
			await revokeMcpTokenRequest(tokenId, baseUrl);
			setConfirmRevokeId(null);
			if (createdSecret?.token.id === tokenId) {
				setCreatedSecret(null);
				setRevealed(false);
			}
			setLiveStatus("Đã thu hồi mã kết nối.");
			toast.success("Đã thu hồi mã kết nối");
			await queryClient.invalidateQueries({ queryKey: mcpTokensQueryKey });
		} catch (err) {
			if (err instanceof McpTokenRequestError && err.status === 403) {
				setConfirmRevokeId(null);
				setCreatedSecret(null);
				setRevealed(false);
				toast.error("Tài khoản của bạn không có quyền quản lý mã kết nối MCP.");
				await queryClient.invalidateQueries({ queryKey: mcpTokensQueryKey });
			} else {
				toast.error("Không thu hồi được mã kết nối. Vui lòng thử lại.");
			}
		} finally {
			setRevokingId(null);
		}
	}

	async function copyText(value: string, label: string) {
		try {
			await navigator.clipboard.writeText(value);
			setLiveStatus(`Đã sao chép ${label}.`);
			toast.success(`Đã sao chép ${label}`);
		} catch {
			toast.error("Trình duyệt không cho phép sao chép tự động.");
		}
	}

	function handleToggleReveal() {
		setRevealed((prev) => {
			const next = !prev;
			setLiveStatus(next ? "Đã hiện mã MCP." : "Đã ẩn mã MCP.");
			return next;
		});
	}

	const displayedToken = createdSecret
		? revealed
			? createdSecret.rawToken
			: maskToken(createdSecret.token.tokenPrefix)
		: "";
	const displayedConfigJson = createdSecret
		? buildClaudeDesktopConfigJson(baseUrl, displayedToken)
		: "";
	const realConfigJson = createdSecret
		? buildClaudeDesktopConfigJson(baseUrl, createdSecret.rawToken)
		: "";
	const displayedAntigravityConfigJson = createdSecret
		? buildAntigravityConfigJson(baseUrl, displayedToken, mcpPath)
		: "";
	const realAntigravityConfigJson = createdSecret
		? buildAntigravityConfigJson(baseUrl, createdSecret.rawToken, mcpPath)
		: "";
	const displayedAntigravityCli = createdSecret
		? buildAntigravityCliCommand(baseUrl, displayedToken, mcpPath)
		: "";
	const realAntigravityCli = createdSecret
		? buildAntigravityCliCommand(baseUrl, createdSecret.rawToken, mcpPath)
		: "";

	return (
		<Card variant="white" className="@container flex min-w-0 flex-col gap-4">
			<div>
				<div className="mb-1 flex flex-wrap items-center justify-between gap-2">
					<span className="font-medium text-primary text-sm">
						Kết nối AI (MCP)
					</span>
					{!isForbidden && !isLoading && !error && data !== undefined && (
						<Badge variant="outline" className="tabular-nums">
							{activeCount}/{maxActive} mã
						</Badge>
					)}
				</div>
				<SectionLabel>Kết nối Claude Desktop & Antigravity</SectionLabel>
				<p className="mt-1 text-muted-foreground text-xs leading-relaxed">
					Tạo mã truy cập cá nhân dùng chung cho Claude Desktop và Google
					Antigravity để soạn đề 6 kỹ năng, ghép Full Test, tạo bộ từ vựng và
					giao bài tập trực tiếp vào Teacher OS.
				</p>
			</div>

			<div aria-live="polite" className="sr-only">
				{liveStatus}
			</div>

			{isForbidden ? (
				<div
					className="rounded-lg border border-border bg-muted/30 p-3 text-muted-foreground text-xs leading-relaxed"
					data-testid="mcp-token-forbidden-notice"
				>
					Tài khoản trợ giảng (TA) chưa có quyền tạo hoặc quản lý mã kết nối MCP
					(Claude Desktop & Antigravity). Chỉ giáo viên có quyền soạn bài mới có
					thể sử dụng tính năng này.
				</div>
			) : isLoading ? (
				<p className="text-muted-foreground text-xs">Đang tải danh sách…</p>
			) : error ? (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<p className="text-destructive text-xs">
						Không tải được danh sách mã kết nối.
					</p>
					<Button variant="secondary" size="sm" onClick={() => void refetch()}>
						Thử lại
					</Button>
				</div>
			) : (
				<>
					<form
						noValidate
						onSubmit={handleCreate}
						className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3"
					>
						<div className="grid @[340px]:grid-cols-[1fr_140px] gap-3">
							<Field label="Tên thiết bị">
								<Input
									value={deviceName}
									onChange={(e) => setDeviceName(e.target.value)}
									maxLength={80}
									placeholder="VD: MacBook Cô Mỹ"
									data-testid="mcp-token-name-input"
								/>
							</Field>
							<Field label="Thời hạn">
								<Select
									value={expiry}
									onChange={(e) => setExpiry(e.target.value as ExpiryOption)}
									data-testid="mcp-token-expiry-select"
								>
									<option value="30">30 ngày</option>
									<option value="90">90 ngày</option>
									<option value="365">1 năm</option>
									<option value="never">Không hết hạn</option>
								</Select>
							</Field>
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<Button
								type="submit"
								size="sm"
								disabled={creating || atLimit}
								data-testid="mcp-token-create-btn"
							>
								{creating ? "Đang tạo…" : "Tạo mã kết nối"}
							</Button>
							{atLimit && (
								<span className="text-muted-foreground text-xs">
									Đã đạt giới hạn {maxActive} mã — hãy thu hồi bớt mã cũ.
								</span>
							)}
						</div>
					</form>

					{createdSecret && (
						<div
							className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/50 p-3"
							data-testid="mcp-token-reveal-panel"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="font-semibold text-xs">
									Mã mới tạo (chỉ hiển thị một lần duy nhất)
								</div>
								<Button
									variant="ghost"
									size="sm"
									aria-pressed={revealed}
									onClick={handleToggleReveal}
									data-testid="mcp-token-toggle-reveal"
								>
									{revealed ? "Ẩn mã" : "Hiện mã"}
								</Button>
							</div>

							<div className="flex min-w-0 flex-wrap items-center gap-2">
								<code
									className="min-w-[min(100%,11rem)] flex-1 overflow-x-auto rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
									data-testid="mcp-token-secret-value"
								>
									{displayedToken}
								</code>
								<Button
									variant="outline"
									size="sm"
									onClick={() =>
										void copyText(createdSecret.rawToken, "mã MCP")
									}
									data-testid="mcp-token-copy-raw"
								>
									Sao chép mã
								</Button>
							</div>

							<div className="flex min-w-0 flex-col gap-1.5">
								<div className="font-medium text-muted-foreground text-xs">
									Cấu hình theo ứng dụng
								</div>
								<Tabs
									ariaLabel="Chọn ứng dụng AI kết nối MCP"
									idPrefix="mcp-client"
									className="mb-0"
									tabs={[
										{
											id: "claude-desktop",
											label: "Claude Desktop",
											testId: "mcp-client-tab-claude-desktop",
										},
										{
											id: "antigravity",
											label: "Antigravity",
											testId: "mcp-client-tab-antigravity",
										},
									]}
									active={activeClient}
									onChange={(id) => setActiveClient(id as McpClientId)}
								/>
							</div>

							{activeClient === "claude-desktop" ? (
								<div
									role="tabpanel"
									id="mcp-client-panel-claude-desktop"
									aria-labelledby="mcp-client-tab-claude-desktop"
									data-testid="mcp-client-panel-claude-desktop"
									className="flex min-w-0 flex-col gap-3"
								>
									<div className="flex min-w-0 flex-col gap-2">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-xs">
												Cấu hình <code>claude_desktop_config.json</code>
											</span>
											<Button
												variant="secondary"
												size="sm"
												onClick={() =>
													void copyText(
														realConfigJson,
														"cấu hình Claude Desktop",
													)
												}
												data-testid="mcp-token-copy-json"
											>
												Sao chép cấu hình JSON
											</Button>
										</div>
										<pre
											className="w-full max-w-full overflow-x-auto rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed"
											data-testid="mcp-token-config-preview"
										>
											{displayedConfigJson}
										</pre>
									</div>

									<ol className="list-decimal space-y-1 pl-4 text-muted-foreground text-xs leading-relaxed">
										<li>
											Cài sẵn Node.js ≥ 20 trên máy, rồi mở{" "}
											<strong>
												Claude → Settings → Developer → Edit Config
											</strong>{" "}
											(macOS:{" "}
											<code className="break-all">
												~/Library/Application
												Support/Claude/claude_desktop_config.json
											</code>
											; Windows:{" "}
											<code className="break-all">
												%APPDATA%\Claude\claude_desktop_config.json
											</code>
											).
										</li>
										<li>
											Dán đoạn cấu hình JSON vừa sao chép ở trên và lưu lại.
										</li>
										<li>
											Khởi động lại Claude Desktop rồi thử prompt tạo bài tập
											IELTS.
										</li>
									</ol>
								</div>
							) : (
								<div
									role="tabpanel"
									id="mcp-client-panel-antigravity"
									aria-labelledby="mcp-client-tab-antigravity"
									data-testid="mcp-client-panel-antigravity"
									className="flex min-w-0 flex-col gap-3"
								>
									<div
										className="flex items-start gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-xs leading-relaxed"
										data-testid="mcp-antigravity-native-badge"
									>
										<span
											aria-hidden="true"
											className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success"
										/>
										<p className="min-w-0 text-muted-foreground">
											<strong className="font-medium text-foreground">
												Kết nối trực tiếp (Streamable HTTP)
											</strong>{" "}
											— Antigravity hỗ trợ gốc, không cần cài Node.js hay{" "}
											<code className="font-mono text-[11px]">mcp-remote</code>.
										</p>
									</div>

									<div className="flex min-w-0 flex-col gap-1.5">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-xs">
												Server URL{" "}
												<span className="font-normal text-muted-foreground">
													(dùng cho Antigravity App)
												</span>
											</span>
											<Button
												variant="outline"
												size="sm"
												onClick={() => void copyText(mcpUrl, "Server URL MCP")}
												data-testid="mcp-antigravity-copy-url"
											>
												Sao chép URL
											</Button>
										</div>
										<code
											className="block w-full max-w-full overflow-x-auto whitespace-nowrap rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] leading-relaxed"
											data-testid="mcp-antigravity-url-preview"
										>
											{mcpUrl}
										</code>
										<p className="text-[11px] text-muted-foreground">
											Header xác thực: Authorization = Bearer &lt;mã MCP&gt;
										</p>
									</div>

									<div className="flex min-w-0 flex-col gap-2">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-xs">
												Cấu hình <code>mcp_config.json</code>
											</span>
											<Button
												variant="secondary"
												size="sm"
												onClick={() =>
													void copyText(
														realAntigravityConfigJson,
														"cấu hình Antigravity JSON",
													)
												}
												data-testid="mcp-antigravity-copy-json"
											>
												Sao chép JSON
											</Button>
										</div>
										<pre
											className="w-full max-w-full overflow-x-auto rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed"
											data-testid="mcp-antigravity-config-preview"
										>
											{displayedAntigravityConfigJson}
										</pre>
									</div>

									<div className="flex min-w-0 flex-col gap-2">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-xs">
												Lệnh nhanh Antigravity CLI
											</span>
											<Button
												variant="outline"
												size="sm"
												onClick={() =>
													void copyText(
														realAntigravityCli,
														"lệnh Antigravity CLI",
													)
												}
												data-testid="mcp-antigravity-copy-cli"
											>
												Sao chép lệnh CLI
											</Button>
										</div>
										<pre
											className="w-full max-w-full overflow-x-auto whitespace-pre rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed"
											data-testid="mcp-antigravity-cli-preview"
										>
											{displayedAntigravityCli}
										</pre>
									</div>

									<div className="flex min-w-0 flex-col gap-1.5">
										<div className="font-medium text-foreground text-xs">
											Cách kết nối theo giao diện
										</div>
										<ul className="space-y-2 border-border border-l-2 pl-2.5 text-muted-foreground text-xs leading-relaxed">
											<li>
												<strong className="text-foreground">
													Antigravity App:
												</strong>{" "}
												Mở{" "}
												<strong>
													Plugins → Installed → MCP Servers → Add MCP Server (+)
													→ + Custom
												</strong>{" "}
												→ đặt tên <code>teacher-os</code>, dán{" "}
												<strong>Server URL</strong>, bấm{" "}
												<strong>+ Add extra header</strong> (
												<code>Authorization</code> /{" "}
												<code>Bearer &lt;mã MCP&gt;</code>) → bấm{" "}
												<strong>Add</strong>. <em>Lưu ý giao diện:</em> Nếu đang
												dùng <strong>Knowledge Work</strong> và chưa thấy{" "}
												<em>MCP Servers</em>, vào{" "}
												<strong>Settings → General → Interface Layout</strong>{" "}
												chuyển sang <strong>Software Engineering</strong>.
											</li>
											<li>
												<strong className="text-foreground">
													Antigravity IDE:
												</strong>{" "}
												Bấm <strong>…</strong> ở góc bảng agent side panel →{" "}
												<strong>
													MCP Servers → Manage MCP Servers → View raw config
												</strong>
												, dán JSON ở trên và lưu lại (toàn cục:{" "}
												<code className="break-all">
													~/.gemini/config/mcp_config.json
												</code>
												; workspace:{" "}
												<code className="break-all">
													&lt;workspace&gt;/.agents/mcp_config.json
												</code>
												). Không commit{" "}
												<code className="break-all">
													.agents/mcp_config.json
												</code>{" "}
												chứa token vào Git.
											</li>
											<li>
												<strong className="text-foreground">
													Antigravity CLI:
												</strong>{" "}
												Chạy lệnh CLI ở trên trong terminal, sau đó dùng{" "}
												<code>/mcp</code> để kiểm tra và quản lý kết nối.
											</li>
										</ul>
									</div>
								</div>
							)}

							<Button
								variant="outline"
								size="sm"
								className="self-start"
								onClick={() => {
									setCreatedSecret(null);
									setRevealed(false);
								}}
								data-testid="mcp-token-dismiss-secret"
							>
								Đã lưu, đóng khung này
							</Button>
						</div>
					)}

					{!createdSecret && data !== undefined && (
						<div className="min-w-0">
							<button
								type="button"
								aria-expanded={guideOpen}
								aria-controls="mcp-setup-guide-panel"
								data-testid="mcp-guide-toggle"
								onClick={() => setGuideOpen((prev) => !prev)}
								className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-left font-medium text-foreground text-xs outline-none transition-colors duration-150 hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50"
							>
								<span>Xem Server URL &amp; hướng dẫn kết nối</span>
								<ChevronDown
									aria-hidden="true"
									className={cn(
										"size-4 shrink-0 text-muted-foreground transition-transform duration-150",
										guideOpen && "rotate-180",
									)}
								/>
							</button>
							{guideOpen && (
								<div
									id="mcp-setup-guide-panel"
									data-testid="mcp-guide-panel"
									className="mt-2 flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs leading-relaxed"
								>
									<div className="flex min-w-0 flex-col gap-1.5">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-foreground">
												Server URL
											</span>
											<Button
												variant="outline"
												size="sm"
												onClick={() => void copyText(mcpUrl, "Server URL MCP")}
												data-testid="mcp-guide-copy-url"
											>
												Sao chép URL
											</Button>
										</div>
										<code
											className="block w-full max-w-full overflow-x-auto whitespace-nowrap rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] leading-relaxed"
											data-testid="mcp-guide-url-preview"
										>
											{mcpUrl}
										</code>
									</div>

									<p className="text-muted-foreground">
										Dùng mã MCP bạn đã lưu trước đó (hoặc tạo mã mới ở trên nếu
										đã quên — vì lý do bảo mật, mã cũ không hiển thị lại).
									</p>

									<div className="space-y-1.5 text-muted-foreground">
										<div className="font-medium text-foreground">
											Google Antigravity
										</div>
										<p>
											Không cần Node.js hay{" "}
											<code className="font-mono text-[11px]">mcp-remote</code>.
										</p>
										<ul className="space-y-1 border-border border-l-2 pl-2.5">
											<li>
												<strong className="text-foreground">App:</strong>{" "}
												Plugins → Installed → MCP Servers → + → + Custom (tên{" "}
												<code>teacher-os</code>, header{" "}
												<code>Authorization</code> /{" "}
												<code>Bearer &lt;mã MCP&gt;</code>). Nếu đang dùng{" "}
												<strong>Knowledge Work</strong>, chuyển{" "}
												<strong>Interface Layout</strong> sang{" "}
												<strong>Software Engineering</strong> trong{" "}
												<code>Settings → General</code>.
											</li>
											<li>
												<strong className="text-foreground">IDE:</strong> … ở
												side panel → MCP Servers → Manage MCP Servers → View raw
												config (
												<code className="break-all">
													~/.gemini/config/mcp_config.json
												</code>{" "}
												hoặc{" "}
												<code className="break-all">
													&lt;workspace&gt;/.agents/mcp_config.json
												</code>{" "}
												— không commit file chứa token vào Git).
											</li>
											<li>
												<strong className="text-foreground">CLI:</strong>{" "}
												<code className="mt-1 block max-w-full overflow-x-auto whitespace-pre rounded border border-input bg-background px-2 py-1 font-mono text-[11px]">
													{`agy mcp add --type http -H "Authorization: Bearer <mã MCP>" teacher-os ${mcpUrl}`}
												</code>{" "}
												rồi quản lý bằng <code>/mcp</code>.
											</li>
										</ul>
									</div>

									<div className="space-y-1 text-muted-foreground">
										<div className="font-medium text-foreground">
											Claude Desktop
										</div>
										<p>
											Cài Node.js ≥ 20, mở{" "}
											<strong>
												Claude → Settings → Developer → Edit Config
											</strong>
											, cấu hình qua <code>npx -y mcp-remote</code> trỏ tới
											Server URL ở trên với header{" "}
											<code>Authorization:Bearer &lt;mã MCP&gt;</code>, rồi khởi
											động lại.
										</p>
									</div>
								</div>
							)}
						</div>
					)}

					<div className="flex min-w-0 flex-col gap-2">
						<div className="font-medium text-muted-foreground text-xs">
							Mã đang lưu ({tokens.length})
						</div>
						{tokens.length === 0 ? (
							<p className="text-muted-foreground text-xs">
								Chưa có mã kết nối nào. Tạo mã đầu tiên ở trên để kết nối Claude
								Desktop hoặc Google Antigravity.
							</p>
						) : (
							<ul className="flex min-w-0 flex-col gap-2">
								{tokens.map((item) => {
									const expired = isTokenExpired(item, nowMs);
									const confirming = confirmRevokeId === item.id;
									return (
										<li
											key={item.id}
											className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
											data-testid={`mcp-token-item-${item.id}`}
										>
											<div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
												<div className="min-w-[min(100%,11rem)] flex-1">
													<div className="flex min-w-0 flex-wrap items-center gap-2">
														<span
															className="min-w-0 max-w-full truncate font-semibold text-sm"
															title={item.name}
														>
															{item.name}
														</span>
														<code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
															{item.tokenPrefix}…
														</code>
														{expired && (
															<Badge variant="warn">Đã hết hạn</Badge>
														)}
													</div>
													<div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
														<span>Tạo: {formatDateVi(item.createdAt)}</span>
														<span>
															{item.lastUsedAt
																? `Dùng gần nhất: ${formatDateVi(item.lastUsedAt)}`
																: "Chưa dùng lần nào"}
														</span>
														<span>
															{item.expiresAt
																? `Hết hạn: ${formatDateVi(item.expiresAt)}`
																: "Không hết hạn"}
														</span>
													</div>
												</div>
												{!confirming ? (
													<Button
														variant="outline"
														size="sm"
														onClick={() => setConfirmRevokeId(item.id)}
														data-testid={`mcp-token-revoke-${item.id}`}
													>
														Thu hồi
													</Button>
												) : (
													<div className="flex flex-wrap items-center gap-1.5">
														<Button
															variant="destructive"
															size="sm"
															disabled={revokingId === item.id}
															onClick={() => void handleRevoke(item.id)}
															data-testid={`mcp-token-confirm-revoke-${item.id}`}
														>
															{revokingId === item.id
																? "Đang thu hồi…"
																: "Xác nhận thu hồi"}
														</Button>
														<Button
															variant="outline"
															size="sm"
															disabled={revokingId === item.id}
															onClick={() => setConfirmRevokeId(null)}
														>
															Huỷ
														</Button>
													</div>
												)}
											</div>
										</li>
									);
								})}
							</ul>
						)}
					</div>
				</>
			)}
		</Card>
	);
}
