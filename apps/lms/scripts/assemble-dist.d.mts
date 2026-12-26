export interface PortalMount {
	pkg: string;
	mount: string;
	/** Output directory of this build, relative to `apps/<pkg>`. */
	outDir: string;
	/** Build env that belongs to this portal only. */
	env: Record<string, string>;
}

export interface AssemblePortalDistsOptions {
	lmsOutDir?: string;
	repoRoot?: string;
	rebuildPortals?: boolean;
	portalEnv?: Record<string, string | undefined>;
	buildPortal?: (
		portal: PortalMount,
		env: Record<string, string | undefined>,
		repoRoot: string,
	) => void;
}

export declare const PORTAL_MOUNTS: ReadonlyArray<PortalMount>;

export declare function isValidHttpUrl(
	value: string | undefined | null,
): boolean;

export declare function extractViteEnvFromConfig(
	config:
		| {
				env?: Record<string, unknown>;
				define?: Record<string, unknown>;
		  }
		| undefined,
	processEnv?: Record<string, string | undefined>,
): Record<string, string>;

export declare function bundleContainsServerUrl(
	portalDir: string,
	expectedServerUrl: string,
): boolean;

export declare function bundleMatchesStudentPracticeFlag(
	portalDir: string,
	expectedEnabled: boolean,
): boolean;

export declare function bundleUsesMountBase(
	portalDir: string,
	mount: string,
): boolean;

export declare function assemblePortalDists(
	options?: AssemblePortalDistsOptions,
): void;
