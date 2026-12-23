// SPDX-License-Identifier: Apache-2.0

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Upstream } from '../types';
import { VERSION } from '../version';
import { listAllTools } from './list-tools';

/**
 * A guarded server reached over any MCP client transport: for example an
 * in-process server joined by `InMemoryTransport.createLinkedPair()`, as the
 * demo fleet's code host is inside its Worker.
 */
export class TransportUpstream implements Upstream {
  private client: Client | null = null;

  onClose?: () => void;

  constructor(private transport: Transport) {}

  async connect(): Promise<void> {
    const client = new Client({
      name: 'spellguard-mcp-guard',
      version: VERSION,
    });
    client.onclose = () => this.onClose?.();
    await client.connect(this.transport);
    this.client = client;
  }

  async toolsList(): Promise<Tool[]> {
    if (!this.client) throw new Error('Not connected');
    return listAllTools(this.client);
  }

  async toolsCall(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (!this.client) throw new Error('Not connected');
    return this.client.callTool({ name, arguments: args });
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client) {
      // Closing is ours, not the server going away.
      client.onclose = undefined;
      await client.close();
    }
  }
}
