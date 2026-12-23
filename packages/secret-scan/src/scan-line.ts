// SPDX-License-Identifier: Apache-2.0

import {
  PUSH_SCAN_CATEGORIES,
  type SecretCategory,
  type SecretCategoryId,
} from './categories';

/**
 * The ids of the categories whose expression matches somewhere in `line`, in
 * table order. It never returns what matched or where: a caller can learn
 * only which rule fired, which is all a push scan report may carry.
 */
export function scanLine(
  line: string,
  categories: readonly SecretCategory[] = PUSH_SCAN_CATEGORIES,
): SecretCategoryId[] {
  const matched: SecretCategoryId[] = [];
  for (const category of categories) {
    if (category.pattern.test(line)) matched.push(category.id);
  }
  return matched;
}
