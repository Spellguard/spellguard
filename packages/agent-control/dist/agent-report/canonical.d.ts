/** The digest format these functions produce. */
export declare const CONFIGURATION_DIGEST_FORMAT = 1;
/** A source the plugin could not parse. Its bytes are not hashed. */
export declare const UNREADABLE_SOURCE = "unreadable";
/** The value that replaces a secret. */
export declare const REDACTED = "<redacted>";
/** A parsed source, absent (`null`), or unreadable. */
export type ConfigurationSource = unknown;
/** Where the plugin found the home directory and the checkout. */
export interface CanonicalPaths {
    /** The home directory, absolute, without a trailing slash. */
    home: string | null;
    /** The commit's working tree top level, absolute. Null when unknown. */
    repo: string | null;
}
/** What `canonicalSource` removes before hashing, per framework. */
export interface CanonicalOptions {
    /** Top-level keys the framework writes itself (UI state). */
    dropTopLevelKeys?: readonly string[];
}
/**
 * RFC 8785 (JCS): object members sorted by their names' UTF-16 code units, no
 * whitespace, numbers as ECMAScript writes them. Input must already be plain
 * JSON values: `canonicalValue` makes it so.
 */
export declare function jcs(value: unknown): string;
/**
 * One source's canonical text: the exact bytes its digest covers. Null for an
 * absent source, `unreadable` for one that did not parse.
 */
export declare function canonicalSource(source: ConfigurationSource, paths: CanonicalPaths, options?: CanonicalOptions): string | null | typeof UNREADABLE_SOURCE;
/** What a configuration digest is built from, and the result. */
export interface ConfigurationDigest {
    format: typeof CONFIGURATION_DIGEST_FORMAT;
    /** SHA-256 hex over the framework and every source's digest. */
    digest: string;
    /** Each source's SHA-256 hex, null when absent, `unreadable`. */
    sources: Record<string, string | null>;
    /**
     * Each source's canonical text, for the plugin to keep on the machine so a
     * person can see what was hashed. Never sent.
     */
    canonical: Record<string, string | null>;
}
/**
 * The configuration digest for one framework. `sources` maps each named
 * source role to its parsed content, `null` when absent, or
 * `UNREADABLE_SOURCE`. Every role the framework defines is passed, absent ones
 * included, so the same configuration gives the same digest everywhere.
 */
export declare function configurationDigest(input: {
    framework: string;
    sources: Record<string, ConfigurationSource>;
    paths: CanonicalPaths;
    options?: Record<string, CanonicalOptions>;
}): ConfigurationDigest;
