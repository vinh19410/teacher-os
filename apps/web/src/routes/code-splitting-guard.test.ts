import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES_DIR = path.resolve(import.meta.dirname);
const ALLOWED_VALUE_EXPORTS = new Set([
	"Route",
	"formatResendToast",
	"toTeacherReturnUrl",
]);

function isAllowedExportName(name: string): boolean {
	return (
		ALLOWED_VALUE_EXPORTS.has(name) || /^validate[A-Z]\w*Search$/.test(name)
	);
}

function collectRouteFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...collectRouteFiles(fullPath));
		} else if (
			entry.isFile() &&
			entry.name.endsWith(".tsx") &&
			!entry.name.endsWith(".test.tsx")
		) {
			files.push(fullPath);
		}
	}
	return files;
}

function findDisallowedValueExports(source: string): string[] {
	const violations: string[] = [];
	const stripped = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

	if (/^\s*export\s+default\b/m.test(stripped)) {
		violations.push("default");
	}
	for (const match of stripped.matchAll(
		/^\s*export\s+\*\s+(?:as\s+(\w+)\s+)?from\b/gm,
	)) {
		violations.push(match[1] ?? "*");
	}
	for (const match of stripped.matchAll(
		/^\s*export\s+(?:async\s+)?(?:function\*?|const|let|var|class|enum)\s+([A-Za-z0-9_$]+)/gm,
	)) {
		if (match[1] && !isAllowedExportName(match[1])) {
			violations.push(match[1]);
		}
	}
	for (const match of stripped.matchAll(
		/^\s*export\s*(?!type\b)\{([\s\S]*?)\}/gm,
	)) {
		if (!match[1]) continue;
		for (const rawSpec of match[1].split(",")) {
			const spec = rawSpec.trim();
			if (!spec || spec.startsWith("type ")) continue;
			const aliasMatch = spec.match(/(?:\w+\s+as\s+)?([A-Za-z0-9_$]+)$/);
			if (aliasMatch?.[1] && !isAllowedExportName(aliasMatch[1])) {
				violations.push(aliasMatch[1]);
			}
		}
	}
	return violations;
}

describe("TanStack Router code-splitting guard", () => {
	it("route files export only Route and allowlisted search/toast helpers", () => {
		const routeFiles = collectRouteFiles(ROUTES_DIR);
		expect(routeFiles.length).toBeGreaterThan(10);
		const offenders: string[] = [];
		for (const file of routeFiles) {
			const source = fs.readFileSync(file, "utf8");
			const bad = findDisallowedValueExports(source);
			if (bad.length > 0) {
				offenders.push(`${path.relative(ROUTES_DIR, file)}: ${bad.join(", ")}`);
			}
		}
		expect(offenders).toEqual([]);
	});
});
