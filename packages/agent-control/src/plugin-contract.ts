// SPDX-License-Identifier: Apache-2.0

/**
 * REQ-027 — the versioned, language-neutral PLUGIN INTEGRATION CONTRACT.
 *
 * The Go CLI provisions an agent, then hands off to the framework plugin's
 * TypeScript daemon (D3/REQ-027): it invokes the plugin's bootstrap entry
 * point, writes/reads the plugin's on-disk config, and resolves the plugin's
 * per-framework paths. Those paths, file names, entry-point names, and the
 * config schema are the plugin's INTERNALS — and the Go CLI is a separate
 * binary that can silently drift from them (it already did once: the CLI
 * modeled `githubCredentials` as a slice while the daemon writes a keyed map,
 * so the freshness gate always reported `credential_not_delivered`).
 *
 * This object is the SINGLE SOURCE OF TRUTH for that contract. It is serialized
 * to the Spellguard CLI's source (committed,
 * Go-embeddable) by `scripts/gen-plugin-contract.mjs`. Two tests pin everything:
 *   - TS (`tests/unit/plugin-contract/contract.test.ts`): the committed JSON
 *     equals this object AND this object matches the LIVE plugin constants
 *     (FRAMEWORK_SLUG, the config-store path fns, the built bin names).
 *   - Go (`internal/plugin/contract_test.go`): the CLI's path/bin resolution +
 *     its config struct match the embedded contract.
 *
 * So: plugin constants → this object → committed JSON → Go CLI, with a hard
 * failure at every hop on drift. Bump `version` on any incompatible change.
 */

/** A framework's two-form slug + install home root. */
export interface FrameworkContract {
  /** Canonical underscore slug (`agents.framework`, wire). */
  readonly canonical: string;
  /** On-disk/CLI hyphen slug — the `~/.config/spellguard/<pathSlug>/` segment. */
  readonly pathSlug: string;
  /** Framework-owned home root (plugin cache for Node runtimes; runtime state for native runtimes). */
  readonly homeRoot: string;
  /** Runtime capabilities; native runtimes deliberately expose no Node bins. */
  readonly runtime: {
    readonly kind: 'node-plugin' | 'native-python';
    readonly launcher: string;
    readonly pluginBins: boolean;
    readonly gitHelper: 'plugin-bundled' | 'cli-owned';
  };
  /**
   * Go-to-native-runtime credential snapshot, relative to this framework's
   * config directory. Present only where a native runtime consumes one.
   */
  readonly credentialSnapshot?: string;
  /**
   * Where this framework's own plugin manager puts the installed plugin's
   * `dist/bin`, as globs relative to `<home>/<homeRoot>`, tried in order.
   * Absent: the shared {@link PluginContract.installCacheGlob}.
   */
  readonly installCacheGlobs?: readonly string[];
  /**
   * Present for a framework that runs the shared coding-agent plugin under a
   * host profile (Grok Build, Oh My Pi, Copilot): the value the CLI and the
   * host's hook manifest set as `SPELLGUARD_HOOK_HOST`, so the plugin's bins
   * act as this framework's agent. Equal to `canonical`.
   */
  readonly hookHost?: string;
  /** Other names setup accepts for this framework, such as `cursor`. */
  readonly aliases?: readonly string[];
}

/**
 * A framework slug reserved for an integration Spellguard does not ship yet
 * (operator decision D1, 2026-12-01). Setup, reset and plugin install refuse
 * it with `framework_not_available`. It is never a canonical framework (not in
 * {@link PluginContract.frameworks}, `agents.framework`, or any route enum), so
 * a reserved framework cannot reach another framework's code path.
 */
export interface ReservedFrameworkContract {
  /** Canonical underscore slug the integration will use. */
  readonly canonical: string;
  /** Hyphen slug for the CLI subcommand and config directory. */
  readonly pathSlug: string;
  /** Product name shown to people. */
  readonly label: string;
  /** Other names setup and host detection accept for it, such as `cursor`. */
  readonly aliases: readonly string[];
}

export interface PluginContract {
  readonly version: number;
  /**
   * The plugin config root. `<env[envOverride]>/spellguard` when the override
   * env var is set, else `<home>/<defaultUnderHome>`.
   */
  readonly configRoot: {
    readonly envOverride: string;
    readonly defaultUnderHome: string;
  };
  /** File/dir names INSIDE a framework's config dir. */
  readonly files: {
    readonly config: string;
    readonly gitTokens: string;
    readonly agentsDir: string;
  };
  /** The plugin dist/bin entry points the CLI invokes (REQ-006.5). */
  readonly bins: {
    /** Managed-bootstrap entry point (run with SPELLGUARD_BOOTSTRAP_NONCE). */
    readonly setup: string;
    /** Brings up the plugin daemon. */
    readonly sessionStart: string;
    /** The long-running credential daemon. */
    readonly daemon: string;
  };
  /**
   * Glob (relative to `<home>/<framework.homeRoot>`) that locates the installed
   * plugin's `dist/bin` directory in the framework CLI's plugin cache.
   */
  readonly installCacheGlob: string;
  readonly frameworks: readonly FrameworkContract[];
  /** Framework slugs reserved for integrations not shipped yet. */
  readonly reservedFrameworks: readonly ReservedFrameworkContract[];
  /**
   * The canonical config schema the CLI must write (REQ-006.4) and read back
   * without loss. Only the contract-bearing fields are pinned.
   */
  readonly configSchema: {
    /** Always present from bootstrap on; the CLI/daemon require these. */
    readonly required: readonly string[];
    /** Resume cursor — losing these re-triggers a spurious credential rotation. */
    readonly resume: readonly string[];
    /**
     * Per-org GitHub credentials. Pinned as `map` because the CLI once modeled
     * it as a list and silently failed every delivery check (the bug REQ-027
     * exists to prevent). Keyed by lowercase org login.
     */
    readonly githubCredentials: {
      readonly shape: 'map';
      readonly keyedBy: string;
      readonly entryFields: readonly string[];
    };
  };
}

export const PLUGIN_CONTRACT: PluginContract = {
  version: 1,
  configRoot: {
    envOverride: 'XDG_CONFIG_HOME',
    defaultUnderHome: '.config/spellguard',
  },
  files: {
    config: 'config.json',
    gitTokens: 'git-tokens',
    agentsDir: 'agents',
  },
  bins: {
    setup: 'run-spellguard-setup.mjs',
    sessionStart: 'run-session-start.mjs',
    daemon: 'spellguard-credential-daemon.mjs',
  },
  installCacheGlob: 'plugins/cache/*/spellguard/*/dist/bin',
  frameworks: [
    {
      canonical: 'claude_code',
      pathSlug: 'claude-code',
      homeRoot: '.claude',
      runtime: {
        kind: 'node-plugin',
        launcher: 'claude',
        pluginBins: true,
        gitHelper: 'plugin-bundled',
      },
    },
    {
      canonical: 'codex',
      pathSlug: 'codex',
      homeRoot: '.codex',
      runtime: {
        kind: 'node-plugin',
        launcher: 'codex',
        pluginBins: true,
        gitHelper: 'plugin-bundled',
      },
    },
    {
      canonical: 'hermes',
      pathSlug: 'hermes',
      homeRoot: '.hermes',
      credentialSnapshot: 'credentials.json',
      runtime: {
        kind: 'native-python',
        launcher: 'hermes',
        pluginBins: false,
        gitHelper: 'cli-owned',
      },
    },
    // The shared coding-agent plugin (packages/claude-code-plugin) under a
    // host profile. Grok Build and Copilot install it from the Spellguard
    // marketplace with their own plugin managers; Oh My Pi loads it as an
    // extension from the CLI-managed checkout under ~/.omp.
    {
      canonical: 'grok_build',
      pathSlug: 'grok-build',
      homeRoot: '.grok',
      runtime: {
        kind: 'node-plugin',
        launcher: 'grok',
        pluginBins: true,
        gitHelper: 'plugin-bundled',
      },
      installCacheGlobs: [
        'plugins/cache/*/spellguard/*/dist/bin',
        'plugins/marketplaces/*/packages/claude-code-plugin/dist/bin',
      ],
      hookHost: 'grok_build',
      aliases: ['cursor'],
    },
    {
      canonical: 'oh_my_pi',
      pathSlug: 'oh-my-pi',
      homeRoot: '.omp',
      runtime: {
        kind: 'node-plugin',
        launcher: 'omp',
        pluginBins: true,
        gitHelper: 'plugin-bundled',
      },
      installCacheGlobs: [
        'spellguard-plugin/packages/claude-code-plugin/dist/bin',
      ],
      hookHost: 'oh_my_pi',
    },
    {
      canonical: 'copilot',
      pathSlug: 'copilot',
      homeRoot: '.copilot',
      runtime: {
        kind: 'node-plugin',
        launcher: 'copilot',
        pluginBins: true,
        gitHelper: 'plugin-bundled',
      },
      installCacheGlobs: ['installed-plugins/*/spellguard/dist/bin'],
      hookHost: 'copilot',
    },
  ],
  reservedFrameworks: [
    {
      canonical: 'antigravity',
      pathSlug: 'antigravity',
      label: 'Antigravity',
      aliases: [],
    },
    { canonical: 'devin', pathSlug: 'devin', label: 'Devin', aliases: [] },
    {
      canonical: 'opencode',
      pathSlug: 'opencode',
      label: 'OpenCode',
      aliases: [],
    },
    { canonical: 'junie', pathSlug: 'junie', label: 'Junie', aliases: [] },
    { canonical: 'kiro', pathSlug: 'kiro', label: 'Kiro', aliases: [] },
  ],
  configSchema: {
    required: ['agentId', 'agentSecret', 'spellguardBaseUrl'],
    resume: ['lastServerSeq', 'knownCredentials'],
    githubCredentials: {
      shape: 'map',
      keyedBy: 'orgLoginLowercase',
      entryFields: [
        'scopedTokenId',
        'expiresAt',
        'scopedToken',
        'scopeSummary',
        'installationId',
        'revoked',
      ],
    },
  },
} as const;
