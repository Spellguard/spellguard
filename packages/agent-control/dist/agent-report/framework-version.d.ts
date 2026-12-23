/** The first executable named `binary` on `PATH`, or null. */
export declare function findOnPath(binary: string, pathValue?: string | undefined): string | null;
/**
 * The version `binary --version` prints, or null when the binary isn't on
 * `PATH` or prints no version within three seconds. `cacheDir` is the
 * plugin's config directory.
 */
export declare function frameworkVersion(input: {
    binary: string;
    cacheDir: string;
    pathValue?: string;
}): Promise<string | null>;
