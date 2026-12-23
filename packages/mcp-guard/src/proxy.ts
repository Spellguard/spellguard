// SPDX-License-Identifier: Apache-2.0

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildChildEnv } from './child-env';
import { McpGuard } from './guard';
import type { McpGuardConfig, Upstream } from './types';
import { LocalUpstream } from './upstream/local';
import { RemoteUpstream } from './upstream/remote';

/**
 * The `mcp-guard` command's guard: MCP Guard (guard.ts) in front of a server
 * it starts (`--wrap`) or reaches (`--upstream`), served to the MCP host on
 * stdio.
 */
export class McpGuardProxy {
  private guard: McpGuard;

  /**
   * Called once when the guard has nothing left to do: the MCP client closed
   * its end, or the wrapped server exited. The owner (the CLI) stops the
   * guard and exits, so no guard or server outlives its client (#1501).
   */
  onClose?: (reason: string) => void;

  constructor(config: McpGuardConfig) {
    let upstream: Upstream;
    let upstreamUrl: string;
    if (config.upstreamUrl) {
      upstream = new RemoteUpstream(config.upstreamUrl, config.upstreamToken);
      upstreamUrl = config.upstreamUrl;
    } else if (config.wrapCommand) {
      const [command, ...inlineArgs] = config.wrapArgs
        ? [config.wrapCommand]
        : config.wrapCommand.trim().split(/\s+/);
      upstream = new LocalUpstream(
        command,
        config.wrapArgs ?? inlineArgs,
        buildChildEnv(process.env, config.passEnv ?? []),
      );
      upstreamUrl = [config.wrapCommand, ...(config.wrapArgs ?? [])].join(' ');
    } else {
      throw new Error('Either --upstream or --wrap must be specified');
    }

    this.guard = new McpGuard({
      agentId: config.agentId,
      agentSecret: config.agentSecret,
      managementUrl: config.managementUrl,
      upstream,
      connection: {
        upstreamType: config.upstreamUrl ? 'remote' : 'local',
        upstreamUrl,
      },
      workspace: config.workspace,
      failOpen: config.failOpen,
      verifierTimeout: config.verifierTimeout,
    });
    this.guard.onClose = (why) => this.onClose?.(why);
    if (config.wrapCommand && !config.upstreamUrl) {
      upstream.onClose = () =>
        this.guard.notifyClose('the wrapped MCP server exited');
    }
  }

  async start(): Promise<void> {
    // The SDK's stdio transport doesn't notice stdin ending, so watch for it.
    await this.guard.start(new StdioServerTransport());
    process.stdin.once('end', () =>
      this.guard.notifyClose('the MCP client closed stdin'),
    );
    process.stdin.once('close', () =>
      this.guard.notifyClose('the MCP client closed stdin'),
    );
  }

  async stop(): Promise<void> {
    await this.guard.stop();
  }
}
