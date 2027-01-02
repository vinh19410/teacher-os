import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackButton } from "../components/back-button";
import { Bubble } from "../components/bubble";
import { Button } from "../components/button";
import { Input } from "../components/input";
import {
	InputGroup,
	InputGroupInput,
	InputGroupTextarea,
} from "../components/input-group";
import { Textarea } from "../components/textarea";
import {
	Button as WebKitButton,
	buttonVariants as webKitButtonVariants,
} from "../components/web-kit/button";
import { ChipFilter } from "../components/web-kit/chip-filter";
import {
	Input as WebKitInput,
	Select as WebKitSelect,
	Textarea as WebKitTextarea,
} from "../components/web-kit/field";
import { cn } from "./utils";

interface Rgba {
	r: number;
	g: number;
	b: number;
	a: number;
}

const LEGACY_BG_INPUT = "bg-input/30";
const LEGACY_HOVER_BG_INPUT = "hover:bg-input/50";
const LEGACY_DISABLED_BG_INPUT = "disabled:bg-input/80";

function parseOklchWithAlpha(tokenValue: string): {
	L: number;
	C: number;
	hDeg: number;
	alpha: number;
} {
	const match =
		/oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+)(%)?)?\s*\)/.exec(
			tokenValue,
		);
	if (!match) throw new Error(`Invalid oklch token: ${tokenValue}`);
	const alphaRaw = match[4] ? Number(match[4]) : 1;
	const alpha = match[5] ? alphaRaw / 100 : alphaRaw;
	return {
		L: Number(match[1]),
		C: Number(match[2]),
		hDeg: Number(match[3]),
		alpha,
	};
}

function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

function encodeSrgb(linear: number): number {
	const c = clamp01(linear);
	return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

function srgbToLinear(channel: number): number {
	const c = clamp01(channel);
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function oklchToSrgb(tokenValue: string): Rgba {
	const { L, C, hDeg, alpha } = parseOklchWithAlpha(tokenValue);
	const h = (hDeg * Math.PI) / 180;
	const a = C * Math.cos(h);
	const b = C * Math.sin(h);
	const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
	const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
	const s_ = L - 0.0894841775 * a - 1.291485548 * b;
	const l = l_ ** 3;
	const m = m_ ** 3;
	const s = s_ ** 3;
	const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
	const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
	const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
	return {
		r: encodeSrgb(rLin),
		g: encodeSrgb(gLin),
		b: encodeSrgb(bLin),
		a: alpha,
	};
}

/**
 * Alpha-composites in gamma-encoded sRGB to match Chromium source-over canvas/CSS
 * compositing (do NOT blend in linear sRGB).
 */
function compositeSrgb(top: Rgba, backdrop: Rgba): Rgba {
	const a = clamp01(top.a);
	return {
		r: top.r * a + backdrop.r * (1 - a),
		g: top.g * a + backdrop.g * (1 - a),
		b: top.b * a + backdrop.b * (1 - a),
		a: 1,
	};
}

function relativeLuminance(color: Rgba): number {
	return (
		0.2126 * srgbToLinear(color.r) +
		0.7152 * srgbToLinear(color.g) +
		0.0722 * srgbToLinear(color.b)
	);
}

function wcagContrast(c1: Rgba, c2: Rgba): number {
	const l1 = relativeLuminance(c1);
	const l2 = relativeLuminance(c2);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssVar(block: string, varName: string): string {
	const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const m = new RegExp(`(?:^|[\\s;{])${escaped}:\\s*([^;]+);`).exec(block);
	if (!m?.[1]) throw new Error(`Missing CSS var ${varName}`);
	return m[1].trim();
}

function extractClassTokens(html: string, tagName: string): string[] {
	const match = new RegExp(`<${tagName}\\b[^>]*\\bclass="([^"]*)"`).exec(html);
	if (!match?.[1]) {
		throw new Error(`Missing class attribute on <${tagName}> in: ${html}`);
	}
	return match[1].split(/\s+/).filter(Boolean);
}

describe("input-surface design tokens WCAG AA (#1453)", () => {
	const css = readFileSync(resolve(__dirname, "../styles/globals.css"), "utf8");
	const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
	const darkBlock = /\.dark\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
	const themeBlock = /@theme inline\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";

	it("keeps --input border tokens untouched and defines --input-surface / --input-surface-hover in :root, .dark, and @theme inline", () => {
		expect(extractCssVar(rootBlock, "--input")).toBe("oklch(0.556 0 0)");
		expect(extractCssVar(rootBlock, "--input-surface")).toBe("transparent");
		expect(extractCssVar(rootBlock, "--input-surface-hover")).toBe(
			"var(--accent)",
		);

		expect(extractCssVar(darkBlock, "--input")).toBe("oklch(0.708 0 0)");
		expect(() =>
			parseOklchWithAlpha(extractCssVar(darkBlock, "--input-surface")),
		).not.toThrow();
		expect(() =>
			parseOklchWithAlpha(extractCssVar(darkBlock, "--input-surface-hover")),
		).not.toThrow();

		expect(extractCssVar(themeBlock, "--color-input-surface")).toBe(
			"var(--input-surface)",
		);
		expect(extractCssVar(themeBlock, "--color-input-surface-hover")).toBe(
			"var(--input-surface-hover)",
		);
	});

	it("satisfies >=4.5:1 mutedFg contrast on page, card, card+muted/30, card+muted/50, and rest on muted, plus >=3:1 border contrast", () => {
		const bg = oklchToSrgb(extractCssVar(darkBlock, "--background"));
		const card = oklchToSrgb(extractCssVar(darkBlock, "--card"));
		const muted = oklchToSrgb(extractCssVar(darkBlock, "--muted"));
		const fg = oklchToSrgb(extractCssVar(darkBlock, "--foreground"));
		const mutedFg = oklchToSrgb(extractCssVar(darkBlock, "--muted-foreground"));
		const inputBorder = oklchToSrgb(extractCssVar(darkBlock, "--input"));
		const surface = oklchToSrgb(extractCssVar(darkBlock, "--input-surface"));
		const hover = oklchToSrgb(
			extractCssVar(darkBlock, "--input-surface-hover"),
		);

		const cardMuted30 = compositeSrgb({ ...muted, a: 0.3 }, card);
		const cardMuted50 = compositeSrgb({ ...muted, a: 0.5 }, card);

		const surfaceOnBg = compositeSrgb(surface, bg);
		const surfaceOnCard = compositeSrgb(surface, card);
		const surfaceOnCardM30 = compositeSrgb(surface, cardMuted30);
		const surfaceOnCardM50 = compositeSrgb(surface, cardMuted50);
		const surfaceOnMuted = compositeSrgb(surface, muted);

		const hoverOnBg = compositeSrgb(hover, bg);
		const hoverOnCard = compositeSrgb(hover, card);
		const hoverOnCardM30 = compositeSrgb(hover, cardMuted30);
		const hoverOnCardM50 = compositeSrgb(hover, cardMuted50);

		expect(wcagContrast(mutedFg, surfaceOnBg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, surfaceOnCard)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, surfaceOnCardM30)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, surfaceOnCardM50)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, surfaceOnMuted)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(fg, surfaceOnMuted)).toBeGreaterThanOrEqual(4.5);

		// Hover 11% is validated on page, card, card+muted/30 (/platform/library/packs), and card+muted/50.
		expect(wcagContrast(mutedFg, hoverOnBg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, hoverOnCard)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, hoverOnCardM30)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(mutedFg, hoverOnCardM50)).toBeGreaterThanOrEqual(4.5);

		expect(wcagContrast(inputBorder, bg)).toBeGreaterThanOrEqual(3.0);
		expect(wcagContrast(inputBorder, card)).toBeGreaterThanOrEqual(3.0);
		expect(wcagContrast(inputBorder, muted)).toBeGreaterThanOrEqual(3.0);
		expect(wcagContrast(inputBorder, surfaceOnCard)).toBeGreaterThanOrEqual(
			3.0,
		);
		expect(wcagContrast(inputBorder, surfaceOnMuted)).toBeGreaterThanOrEqual(
			3.0,
		);

		expect(relativeLuminance(surfaceOnBg)).toBeGreaterThan(
			relativeLuminance(bg),
		);
		expect(relativeLuminance(surfaceOnCard)).toBeGreaterThan(
			relativeLuminance(card),
		);
		expect(relativeLuminance(surfaceOnMuted)).toBeGreaterThan(
			relativeLuminance(muted),
		);
		expect(relativeLuminance(hoverOnCard)).toBeGreaterThan(
			relativeLuminance(surfaceOnCard),
		);
		expect(relativeLuminance(hoverOnCardM30)).toBeGreaterThan(
			relativeLuminance(surfaceOnCardM30),
		);
	});
});

describe("input-surface utility merging and primitive rendering (#1453)", () => {
	it("lets twMerge override dark:bg-input-surface and dark:hover:bg-input-surface-hover cleanly", () => {
		expect(cn("dark:bg-input-surface", "dark:bg-transparent")).toBe(
			"dark:bg-transparent",
		);
		expect(
			cn(
				"dark:bg-input-surface dark:hover:bg-input-surface-hover",
				"dark:hover:bg-input-surface",
			),
		).toBe("dark:bg-input-surface dark:hover:bg-input-surface");
		expect(
			webKitButtonVariants({
				variant: "outline",
				className: "dark:hover:bg-input-surface",
			}),
		).not.toContain("dark:hover:bg-input-surface-hover");
		expect(
			webKitButtonVariants({
				variant: "outline",
				className: "dark:hover:bg-input-surface",
			}),
		).toContain("dark:hover:bg-input-surface");
	});

	it("renders dark:bg-input-surface across shared UI primitives without legacy bg-input opacity utilities", () => {
		const samples = [
			{ html: renderToStaticMarkup(<Input />), tag: "input", hover: false },
			{
				html: renderToStaticMarkup(<Textarea />),
				tag: "textarea",
				hover: false,
			},
			{
				html: renderToStaticMarkup(<WebKitInput />),
				tag: "input",
				hover: false,
			},
			{
				html: renderToStaticMarkup(
					<WebKitSelect>
						<option value="a">A</option>
					</WebKitSelect>,
				),
				tag: "select",
				hover: false,
			},
			{
				html: renderToStaticMarkup(<WebKitTextarea />),
				tag: "textarea",
				hover: false,
			},
			{
				html: renderToStaticMarkup(
					<ChipFilter options={["A"]} value="" onChange={() => undefined} />,
				),
				tag: "button",
				hover: true,
			},
			{
				html: renderToStaticMarkup(<BackButton>Quay lại</BackButton>),
				tag: "button",
				hover: true,
			},
			{
				html: renderToStaticMarkup(<Button variant="outline">Nút</Button>),
				tag: "button",
				hover: true,
			},
			{
				html: renderToStaticMarkup(
					<WebKitButton variant="outline">Nút</WebKitButton>,
				),
				tag: "button",
				hover: true,
			},
			{
				html: renderToStaticMarkup(<InputGroup />),
				tag: "div",
				hover: false,
			},
		];

		for (const sample of samples) {
			const tokens = extractClassTokens(sample.html, sample.tag);
			expect(tokens).toContain("dark:bg-input-surface");
			if (sample.hover) {
				expect(tokens).toContain("dark:hover:bg-input-surface-hover");
			}
			expect(sample.html).not.toContain(`dark:${LEGACY_BG_INPUT}`);
			expect(sample.html).not.toContain(`dark:${LEGACY_HOVER_BG_INPUT}`);
			expect(sample.html).not.toContain(`dark:${LEGACY_DISABLED_BG_INPUT}`);
		}
	});

	it("keeps InputGroupInput/InputGroupTextarea transparent in dark mode and maps Bubble outline hover to input-surface-hover", () => {
		const groupInputHtml = renderToStaticMarkup(<InputGroupInput />);
		const groupInputTokens = extractClassTokens(groupInputHtml, "input");
		expect(groupInputTokens).toContain("dark:bg-transparent");
		expect(groupInputTokens).not.toContain("dark:bg-input-surface");
		expect(groupInputHtml).not.toContain(`dark:${LEGACY_DISABLED_BG_INPUT}`);

		const groupTextareaHtml = renderToStaticMarkup(<InputGroupTextarea />);
		const groupTextareaTokens = extractClassTokens(
			groupTextareaHtml,
			"textarea",
		);
		expect(groupTextareaTokens).toContain("dark:bg-transparent");
		expect(groupTextareaTokens).not.toContain("dark:bg-input-surface");
		expect(groupTextareaHtml).not.toContain(`dark:${LEGACY_DISABLED_BG_INPUT}`);

		const bubbleHtml = renderToStaticMarkup(
			<Bubble variant="outline">Nội dung</Bubble>,
		);
		const bubbleTokens = extractClassTokens(bubbleHtml, "div").map((token) =>
			token.replaceAll("&amp;", "&").replaceAll("&gt;", ">"),
		);
		expect(bubbleTokens).toContain(
			"dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-input-surface-hover",
		);
		expect(bubbleHtml).not.toContain(LEGACY_BG_INPUT);
	});
});
