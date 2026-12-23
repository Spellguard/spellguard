// SPDX-License-Identifier: Apache-2.0

import { answerPreToolUse } from '../src/hooks/host-pre-tool-use';

async function main() {
  let stdin = '';
  for await (const chunk of process.stdin) stdin += chunk;
  try {
    const answer = await answerPreToolUse(stdin ? JSON.parse(stdin) : {});
    process.stdout.write(`${answer.stdout}\n`);
    if (answer.exitCode !== 0) process.exitCode = answer.exitCode;
  } catch (err) {
    process.stderr.write(
      `hook-pre-tool-use failed: ${(err as Error)?.message ?? err}\n`,
    );
    process.stdout.write('{}\n');
    process.exit(0);
  }
}

main();
