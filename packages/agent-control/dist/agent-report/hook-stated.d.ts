export interface HookStatedValues {
    model: string | null;
    permissionMode: string | null;
}
/**
 * The model and permission mode a hook's input states, if any. Accepts the
 * field names Claude Code and Codex use: `model` (a string, or an object with
 * an `id` or `name`) and `permission_mode`.
 */
export declare function hookStatedValues(input: unknown): HookStatedValues;
/**
 * Record what a hook's input stated for its session. A value the input
 * doesn't carry keeps the one recorded earlier in the session.
 */
export declare function recordHookStatedValues(configDir: string, sessionId: string | null | undefined, values: HookStatedValues, now?: () => Date): void;
/** What hooks of this session stated, or nulls. */
export declare function readHookStatedValues(configDir: string, sessionId: string | null | undefined): HookStatedValues;
