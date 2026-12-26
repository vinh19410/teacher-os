import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

export const VIRTUAL_CHANGELOG_ID = "virtual:changelog-raw";
const RESOLVED_VIRTUAL_CHANGELOG_ID = `\0${VIRTUAL_CHANGELOG_ID}`;

/**
 * Exposes root CHANGELOG.md as a build-time virtual module (`virtual:changelog-raw`)
 * with watch + HMR support so Vite/Vitest bundle it into lazy route chunks only.
 */
export function changelogRawPlugin(changelogPath: string): Plugin {
	const resolvedPath = path.resolve(changelogPath);

	return {
		name: "changelog-raw",
		resolveId(id) {
			if (id === VIRTUAL_CHANGELOG_ID) {
				return RESOLVED_VIRTUAL_CHANGELOG_ID;
			}
			return undefined;
		},
		load(id) {
			if (id !== RESOLVED_VIRTUAL_CHANGELOG_ID) {
				return undefined;
			}
			if (!fs.existsSync(resolvedPath)) {
				throw new Error(
					`[changelog-raw] Missing CHANGELOG.md at ${resolvedPath}`,
				);
			}
			this.addWatchFile(resolvedPath);
			const content = fs.readFileSync(resolvedPath, "utf8");
			return `export default ${JSON.stringify(content)};`;
		},
		handleHotUpdate({ file, server }) {
			if (path.resolve(file) !== resolvedPath) {
				return undefined;
			}
			const mod = server.moduleGraph.getModuleById(
				RESOLVED_VIRTUAL_CHANGELOG_ID,
			);
			if (!mod) {
				return undefined;
			}
			server.moduleGraph.invalidateModule(mod);
			return [mod];
		},
	};
}
