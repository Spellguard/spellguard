// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"regexp"
	"strings"
)

// kmsKeyARN is a full AWS KMS key ARN in the commercial partition: a region
// of the commercial shape, a 12-digit account, and a key id as KMS writes it
// (a lowercase UUID, or a multi-Region key's mrk- and 32 lowercase hex). No
// alias, no bare key id. The opener checks the shape only, so it still opens
// a record sealed to a key in a region added after it was built.
var kmsKeyARN = regexp.MustCompile(`^arn:aws:kms:([a-z]{2}-[a-z]+-[0-9]+):[0-9]{12}:key/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mrk-[0-9a-f]{32})$`)

// IsKMSKeyARN reports whether arn has a full KMS key ARN's shape, in the
// commercial partition (no us-gov- or cn- region).
func IsKMSKeyARN(arn string) bool {
	m := kmsKeyARN.FindStringSubmatch(arn)
	return m != nil && !strings.HasPrefix(m[1], "us-gov-") && !strings.HasPrefix(m[1], "cn-")
}
