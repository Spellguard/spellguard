import { type PreToolUseAnswer } from '../lib/host-output';
/**
 * The answer for one PreToolUse call. A host without an env file gets each
 * git or gh command back with the Spellguard git wiring in front of it
 * (`git-command-prefix.ts`), once the push gate has let it through.
 */
export declare function answerPreToolUse(raw: unknown): Promise<PreToolUseAnswer>;
