import fs from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rootPkg = JSON.parse(
	await fs.readFile(
		path.resolve(import.meta.dirname, "../../package.json"),
		"utf-8",
	),
) as { version?: string };

export default defineConfig({
	base: "/student/",
	define: {
		__APP_VERSION__: JSON.stringify(rootPkg.version ?? "0.0.0"),
	},
	server: {
		port: 8003,
		strictPort: true,
	},
	resolve: {
		tsconfigPaths: true,
		// transformers.js nạp bản WebGPU kèm một tệp .wasm 28,7 MB, vượt trần
		// 25 MiB mỗi tệp của Workers; bộ nhận diện chỉ dùng bản WASM.
		alias: [
			{
				find: "onnxruntime-web/webgpu",
				replacement: "onnxruntime-web/wasm",
			},
		],
	},
	worker: { format: "es" },
	plugins: [
		tailwindcss(),
		tanstackRouter({
			target: "react",
			autoCodeSplitting: true,
			routeFileIgnorePattern: "\\.test\\.tsx?$",
		}),
		react(),
	],
});
