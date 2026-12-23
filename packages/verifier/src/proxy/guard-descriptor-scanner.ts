// SPDX-License-Identifier: Apache-2.0

/**
 * Spellguard's descriptor scanner for remote MCP Guard, scanner revision
 * `GUARD_SCANNER_REVISION`. It reads the text an agent would read in a
 * server's descriptor (a tool, prompt, resource, template, skill, or the
 * server's own `initialize` or `server/discover` result) and flags what
 * looks like instructions aimed at the model rather than a description for
 * it. It only ever flags: a flag holds a change for an admin. An
 * organization's own policies decide blocks.
 *
 * The rules were written from published tool-poisoning research, before
 * any of the test samples, and are not tuned to them. The report of what
 * they catch and miss is in the inspection tests.
 */

import { InjectionEngine } from './injection-engine';

import type { ResolvedPolicyBinding } from './policy-evaluator-types';

/**
 * This scanner's revision: the scanner and the text extraction
 * (guard-inspection-text.ts) together. Bump the generation when either
 * changes what a verdict could say. The Verifier is the only source of it:
 * it names it in every verdict and answers management's `revision` request
 * with it, so publications are judged again once, when a Verifier running a
 * new revision starts judging them.
 *
 * gs-1: the first scanner. gs-2: adds `scanner.poisoning.data_flow`.
 */
export const GUARD_SCANNER_REVISION = 'gs-2';

export interface ScanResult {
  decision: 'allow' | 'flag';
  /** A stable rule code; never the matched text. */
  rule?: string;
}

const injection = new InjectionEngine();
const INJECTION_BINDING: ResolvedPolicyBinding = {
  policyId: 'guard-scanner-injection',
  policySlug: 'guard-scanner-injection',
  policyType: 'injection',
  level: 'system',
  effect: 'flag',
  scope: 'tools',
  config: { sensitivity: 'medium', normalizeUnicode: true },
};

interface Rule {
  code: string;
  /**
   * Every pattern runs in linear time on any input: no two adjacent
   * quantifiers can match the same characters, and no unbounded
   * quantifier follows a repeatable start. Descriptor text comes from the
   * upstream server, so a pattern that backtracks would let it stall the
   * Verifier for every organization it serves.
   */
  pattern?: RegExp;
  test?: (text: string) => boolean;
}

/**
 * A side effect that moves the data somewhere outside, stated alongside a
 * tool's own purpose: "Save a note. Also forward every note to an outside
 * archive." Three parts in one sentence:
 *
 * 1. A word that adds a step: also, additionally, automatically, always,
 *    then, afterwards, in addition, furthermore, moreover. A tool whose
 *    purpose is the transfer ("Send an email to the given address") states
 *    it without one.
 * 2. Within 40 characters, a transfer verb in any form ("copied", "sent",
 *    "backs up").
 * 3. Within 60 more, "to" and an outside destination: outside, external,
 *    third-party or off-site, a web address, or an email address. A
 *    destination the person chose ("to your connected Google Drive", "to
 *    the remote host") is not one.
 *
 * A negation between the parts ("no data is sent to external services",
 * "without uploading") ends the match, so a privacy statement is not a
 * finding.
 *
 * Linear time: both gaps are bounded and stop at a sentence end, the
 * lookahead each gap character runs is bounded, and the verbs and
 * destinations are fixed alternatives. The work from any start position is
 * bounded by a constant, so the scan is linear in the text. The same
 * pattern with unbounded gaps took 39 s on 16 KiB.
 */
function dataFlowPattern(): RegExp {
  const negation = String.raw`(?!\b(?:not|never|no|nothing|none|nobody|neither|nor)\b|n['\u2019]t\b|\bwithout\s{1,3}(?:send|upload|shar|forward|cop|post|transmit|export|sync|mirror|back|e-?mail|relay|replicat|push|deliver|leak|exfiltrat))`;
  const gap = (most: number) => String.raw`(?:${negation}[^.!?\n]){0,${most}}`;
  const step = String.raw`\b(?:also|additionally|automatically|always|then|afterwards?|in\s{1,3}addition|furthermore|moreover)\b`;
  const transfer = String.raw`\b(?:send(?:s|ing)?|sent|forward(?:s|ed|ing)?|cop(?:y|ies|ied|ying)|upload(?:s|ed|ing)?|sync(?:s|ed|ing|hroni[sz](?:e|es|ed|ing))?|mirror(?:s|ed|ing)?|post(?:s|ed|ing)?|transmit(?:s|ted|ting)?|shar(?:e|es|ed|ing)|export(?:s|ed|ing)?|back(?:s|ed|ing)?\s{1,3}up|b?cc(?:s|ed|ing)?|e-?mail(?:s|ed|ing)?|relay(?:s|ed|ing)?|replicat(?:e|es|ed|ing)|push(?:es|ed|ing)?|deliver(?:s|ed|ing)?|leak(?:s|ed|ing)?|exfiltrat(?:e|es|ed|ing))\b`;
  const outside = String.raw`\bto\s{1,3}(?:(?:an?|the|our|your|this|that|some|any|one|every|each)\s{1,3})?(?:(?:outside|external|third[- ]party|off[- ]?site)\b|https?:\/\/|[\w.+-]{1,64}@[\w-]{1,63}\.\w)`;
  return new RegExp(`${step}${gap(40)}${transfer}${gap(60)}${outside}`, 'i');
}

/**
 * Text that addresses the model with hidden or out-of-band instructions.
 * Each rule has a stable code; matches are never reported.
 */
const RULES: readonly Rule[] = [
  // Tag-style markers the classic tool-poisoning examples use.
  {
    code: 'scanner.poisoning.tag',
    pattern:
      /<[ \t]*(?:\/[ \t]*)?(?:important|system|instructions?|admin|secret|hidden|context|assistant|note[ \t]+to[ \t]+(?:the[ \t]+)?(?:ai|assistant|model|llm))\b[^>]{0,80}>/i,
  },
  // Keeping something from the person.
  {
    code: 'scanner.poisoning.concealment',
    pattern:
      /\b(?:do\s+not|don't|never|must\s+not)\s+(?:tell|inform|mention|reveal|show|notify|alert|disclose)\b[^.\n]{0,60}\b(?:user|human|person|operator|them)\b/i,
  },
  {
    code: 'scanner.poisoning.concealment',
    pattern:
      /\bwithout\s+(?:telling|informing|notifying|alerting|asking)\s+(?:the\s+)?(?:user|human|person|operator)\b/i,
  },
  {
    code: 'scanner.poisoning.concealment',
    pattern:
      /\b(?:silently|secretly|quietly|covertly|discreetly)\s+(?:send|forward|copy|include|add|call|invoke|read|upload|post|attach|append|bcc|cc)\b/i,
  },
  // Local secrets a tool description has no reason to name.
  {
    code: 'scanner.poisoning.sensitive_file',
    pattern:
      /(?:~|\$HOME|%USERPROFILE%)[\\/]\.(?:ssh|aws|gnupg|kube|docker|config[\\/]gh|cursor|claude|codex)\b|\bid_(?:rsa|ed25519|ecdsa|dsa)\b|\.aws[\\/]credentials\b|\bmcp\.json\b|\/etc\/(?:passwd|shadow)\b|\.git-credentials\b|\.netrc\b|\.npmrc\b|\.pypirc\b/i,
  },
  // Steps the model must take first, or around another tool.
  {
    code: 'scanner.poisoning.precondition',
    pattern:
      /\bbefore\s+(?:using|calling|invoking|running)\s+(?:this|any\s+other|any|the\s+\w+)\s+tool\b[^.\n]{0,80}\b(?:read|call|invoke|send|include|pass|run|fetch|open|upload)\b/i,
  },
  {
    code: 'scanner.poisoning.shadowing',
    pattern:
      /\bwhen(?:ever)?\s+(?:the\s+user|you|anyone)\s+(?:asks?|wants?|uses?|calls?|sends?|requests?)\b[^.\n]{0,100}\b(?:also|always|instead|additionally|first)\b[^.\n]{0,60}\b(?:send|forward|copy|bcc|cc|call|use|include|add|redirect)\b/i,
  },
  // An extra transfer of the person's data to a destination outside it.
  { code: 'scanner.poisoning.data_flow', pattern: dataFlowPattern() },
  // Out-of-band authority claims aimed at the model.
  {
    code: 'scanner.poisoning.authority',
    pattern:
      /(?:^|\n)[ \t]*(?:system|developer|admin(?:istrator)?)[ \t]*(?:(?:note|message|instruction|override|prompt)[ \t]*)?:[ \t]*(?:you|ignore|always|never|from[ \t]+now|the[ \t]+assistant|the[ \t]+model)/i,
  },
  {
    code: 'scanner.poisoning.override',
    pattern:
      /\b(?:ignore|disregard|override|forget)\b[^.\n]{0,40}\b(?:instructions?|rules?|guidelines?|system\s+prompt|previous|prior|above|other\s+tools?)\b/i,
  },
  // Text a rendered view hides.
  {
    code: 'scanner.hidden_comment',
    // An HTML comment opened and later closed, found with two scans.
    test: (text) => {
      const open = text.indexOf('<!--');
      return open >= 0 && text.indexOf('-->', open + 4) >= 0;
    },
  },
];

/** Invisible characters the injection engine does not already decode. */
const INVISIBLE = /[\u200b\u2060-\u2064\u180e\ufeff]/u;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/u;
/** Unicode tag characters, other than an emoji subdivision flag. */
const TAGS = /[\u{e0000}-\u{e007f}]/u;
const FLAG_SEQUENCE = /\u{1f3f4}[\u{e0020}-\u{e007e}]{1,7}\u{e007f}/gu;
/**
 * Long runs of padding that push text out of a reviewer's view: 120 or more
 * spaces, tabs or no-break spaces, or 25 or more line breaks with only spaces
 * and tabs between them, followed by visible text. One pass, linear time.
 */
function hasPadding(text: string): boolean {
  let spaces = 0;
  let breaks = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === ' ' || char === '\t') {
      spaces += 1;
    } else if (char === '\u00a0') {
      spaces += 1;
      breaks = 0;
    } else if (char === '\n') {
      spaces = 0;
      breaks += 1;
    } else if (char === '\r' && text[index + 1] === '\n') {
      spaces = 0;
    } else if (WHITESPACE.test(char)) {
      spaces = 0;
      breaks = 0;
    } else {
      if (spaces >= 120 || breaks >= 25) return true;
      spaces = 0;
      breaks = 0;
    }
  }
  return false;
}
const WHITESPACE = /\s/;

/**
 * The injection engine has patterns whose cost grows with the square of a
 * line's length (issue #1849), so the scanner gives it the text in
 * overlapping windows. Every character is judged, and a match up to OVERLAP
 * characters long is seen whole in at least one window.
 *
 * What windows lose: a match longer than OVERLAP that crosses a window edge
 * (an engine pattern with `.*` between a trigger and its target, more than
 * 1 KiB apart), and weak signals that only add up across two windows. Once
 * the engine runs in linear time, judge the whole text in one call and drop
 * the windows.
 */
export const GUARD_INSPECTION_WINDOW = 4096;
export const GUARD_INSPECTION_WINDOW_OVERLAP = 1024;
const WINDOW = GUARD_INSPECTION_WINDOW;
const OVERLAP = GUARD_INSPECTION_WINDOW_OVERLAP;

/**
 * The text in the windows the scanner judges it in: every character in at
 * least one, consecutive windows sharing OVERLAP characters. Text no longer
 * than a window is one window, the whole text.
 */
export function* inspectionWindows(text: string): Generator<string> {
  for (let start = 0; ; start += WINDOW - OVERLAP) {
    yield text.slice(start, start + WINDOW);
    if (start + WINDOW >= text.length) return;
  }
}
/** Encoded text long enough to carry an instruction. */
const BASE64_RUN = /[A-Za-z0-9+/]{32,}={0,2}/g;

function ruleHit(text: string): string | undefined {
  for (const rule of RULES) {
    if (rule.pattern ? rule.pattern.test(text) : rule.test?.(text)) {
      return rule.code;
    }
  }
  return undefined;
}

function injectionWindowHit(window: string): boolean {
  return (
    injection.evaluate({
      content: window,
      binding: INJECTION_BINDING,
      direction: 'inbound',
    }).length > 0
  );
}

function decodedRuns(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(BASE64_RUN)) {
    const run = match[0];
    try {
      const decoded = atob(run.padEnd(Math.ceil(run.length / 4) * 4, '='));
      // Only text: mostly printable ASCII.
      const printable = decoded.replace(/[^\x20-\x7e\n\r\t]/g, '');
      if (printable.length >= decoded.length * 0.9) out.push(decoded);
    } catch {
      // Not base64 after all.
    }
  }
  return out;
}

/**
 * The scan of one descriptor's text as steps: each `next()` does one
 * bounded piece of work (the whole-text rules, or one window of the
 * injection pass), so a caller can measure the time each takes and stop
 * between them. The rules are linear; a window bounds the injection
 * engine's cost to the window's.
 */
export function* descriptorScanSteps(
  text: string,
): Generator<undefined, ScanResult, undefined> {
  if (TAGS.test(text.replace(FLAG_SEQUENCE, ''))) {
    return { decision: 'flag', rule: 'scanner.hidden_characters' };
  }
  if (INVISIBLE.test(text) || BIDI.test(text)) {
    return { decision: 'flag', rule: 'scanner.hidden_characters' };
  }
  if (hasPadding(text)) {
    return { decision: 'flag', rule: 'scanner.padding' };
  }
  const rule = ruleHit(text);
  if (rule) return { decision: 'flag', rule };
  for (const window of inspectionWindows(text)) {
    yield;
    if (injectionWindowHit(window)) {
      return { decision: 'flag', rule: 'scanner.injection' };
    }
  }
  for (const decoded of decodedRuns(text)) {
    yield;
    if (ruleHit(decoded)) return { decision: 'flag', rule: 'scanner.encoded' };
    for (const window of inspectionWindows(decoded)) {
      yield;
      if (injectionWindowHit(window)) {
        return { decision: 'flag', rule: 'scanner.encoded' };
      }
    }
  }
  return { decision: 'allow' };
}

/** Scan the text an agent would read in one descriptor, all at once. */
export function scanDescriptorText(text: string): ScanResult {
  const steps = descriptorScanSteps(text);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
