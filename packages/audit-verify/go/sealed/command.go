// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// DefaultUnwrapTimeout bounds one run of an unwrap command.
const DefaultUnwrapTimeout = 30 * time.Second

// CommandUnwrapper unwraps aws-kms-rsa wraps by running a program, so the
// audit checker reaches KMS (or any other holder of the key) without a
// dependency of its own. For each wrap it runs Program with the key ARN as
// its one argument and the 512-byte wrap on standard input; the program
// prints exactly the 64-byte plaintext on standard output and exits 0.
// Anything else is an error: a non-zero exit, more or fewer than 64 bytes,
// or no answer within Timeout. A non-zero exit or a timeout means the key
// couldn't be used, and the opener tries the next key; an answer of the
// wrong length, from a program that exited 0, is final (ErrWrongAnswer). A shell script around `aws kms decrypt
// --key-id "$1" --encryption-algorithm RSAES_OAEP_SHA_256` that checks the
// response's KeyId is "$1" is enough (SPEC.md, "Sealed archives").
type CommandUnwrapper struct {
	Program string
	// Timeout bounds each run; zero means DefaultUnwrapTimeout.
	Timeout time.Duration
}

// cappedBuffer keeps at most limit bytes and counts the rest.
type cappedBuffer struct {
	buf   bytes.Buffer
	limit int
	total int
}

func (c *cappedBuffer) Write(p []byte) (int, error) {
	c.total += len(p)
	if room := c.limit - c.buf.Len(); room > 0 {
		c.buf.Write(p[:min(room, len(p))])
	}
	return len(p), nil
}

// Unwrap runs the program for one wrap.
func (c CommandUnwrapper) Unwrap(keyARN string, wrap []byte) ([]byte, error) {
	if c.Program == "" {
		return nil, errors.New("no unwrap command")
	}
	timeout := c.Timeout
	if timeout <= 0 {
		timeout = DefaultUnwrapTimeout
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.Program, keyARN)
	cmd.Stdin = bytes.NewReader(wrap)
	stdout := &cappedBuffer{limit: kmsPlaintextLen}
	stderr := &cappedBuffer{limit: 2048}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	// A child that keeps the pipes open can't hold the checker past the
	// deadline.
	cmd.WaitDelay = time.Second
	err := cmd.Run()
	defer clear(stdout.buf.Bytes())
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil, fmt.Errorf("the unwrap command did not finish within %s", timeout)
	}
	if err != nil {
		msg := strings.TrimSpace(stderr.buf.String())
		if msg == "" {
			return nil, fmt.Errorf("the unwrap command failed: %w", err)
		}
		return nil, fmt.Errorf("the unwrap command failed: %w: %s", err, msg)
	}
	if stdout.total != kmsPlaintextLen {
		return nil, fmt.Errorf("the unwrap command printed %d bytes, want exactly %d: %w", stdout.total, kmsPlaintextLen, ErrWrongAnswer)
	}
	return bytes.Clone(stdout.buf.Bytes()), nil
}
