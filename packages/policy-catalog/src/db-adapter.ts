// SPDX-License-Identifier: Apache-2.0

import { networkBindingRefusal } from '@spellguard/amp';
import postgres from 'postgres';
import type { CatalogEntry } from './schema';
import type { ChangelogEntry, SyncAdapter } from './syncer';

/**
 * After a sync changes a policy, the `network` bindings it leaves outside
 * what such a binding may carry (its type no longer capable, its
 * configuration past the limits, its timeout too long) stop applying: the
 * resolver drops them and the Verifier never evaluates them on a network
 * leg. The sync is not blocked; this names each one so a person can act
 * (V3m recheck R4).
 */
async function reportRefusedNetworkBindings(
  sql: postgres.Sql,
  slug: string,
): Promise<void> {
  const rows = await sql`
    SELECT pb.id, pb.scope_type, pb.scope_id, pb.effect, pb.config AS binding_config,
           p.type, p.config AS policy_config, p.external_timeout
    FROM policy_bindings pb
    JOIN policies p ON p.id = pb.policy_id
    WHERE p.slug = ${slug} AND pb.scope = 'network'
  `;
  const asObject = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  for (const row of rows) {
    const refusal = networkBindingRefusal({
      type: row.type as string,
      config: {
        ...asObject(row.policy_config),
        ...asObject(row.binding_config),
      },
      externalTimeout: row.external_timeout as number | null,
      effect: row.effect as string,
    });
    if (refusal !== null) {
      console.warn(
        JSON.stringify({
          event: 'network_binding_no_longer_applies',
          policySlug: slug,
          bindingId: row.id,
          scopeType: row.scope_type,
          scopeId: row.scope_id,
          reason: refusal,
        }),
      );
    }
  }
}

export function createDbAdapter(
  connectionUrl: string,
): SyncAdapter & { close: () => Promise<void> } {
  const sql = postgres(connectionUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    transform: { undefined: null },
  });

  return {
    fetchExisting: async (): Promise<CatalogEntry[]> => {
      const rows = await sql`
        SELECT slug, name, description, type, level,
               severity, fail_behavior, config, default_binding
        FROM policies
      `;
      return rows
        .filter((row) => row.type !== 'dsl')
        .map((row) => {
          return {
            slug: row.slug,
            name: row.name,
            description: row.description ?? '',
            type: row.type,
            level:
              row.level === 'system' ? ('system' as const) : ('org' as const),
            severity: row.severity ?? undefined,
            failBehavior: row.fail_behavior ?? undefined,
            config: row.config ?? {},
            defaultBinding: row.default_binding ?? undefined,
            provenance: { source: 'db', dateAdded: '' },
          };
        });
    },

    insertPolicy: async (entry: CatalogEntry): Promise<void> => {
      await sql`
        INSERT INTO policies (
          slug, name, description, type, level,
          severity, fail_behavior, config, default_binding, is_public, version
        ) VALUES (
          ${entry.slug}, ${entry.name}, ${entry.description},
          ${entry.type}, ${entry.level},
          ${entry.severity ?? 'medium'}, ${entry.failBehavior ?? 'block'},
          ${sql.json(entry.config as unknown as postgres.JSONValue)}::jsonb,
          ${entry.defaultBinding === undefined ? null : sql.json(entry.defaultBinding)}::jsonb,
          true, '1.0'
        )
      `;
    },

    updatePolicy: async (slug: string, entry: CatalogEntry): Promise<void> => {
      await sql`
        UPDATE policies SET
          name = ${entry.name},
          description = ${entry.description},
          type = ${entry.type},
          level = ${entry.level},
          severity = ${entry.severity ?? 'medium'},
          fail_behavior = ${entry.failBehavior ?? 'block'},
          config = ${sql.json(entry.config as unknown as postgres.JSONValue)}::jsonb,
          default_binding = ${entry.defaultBinding === undefined ? null : sql.json(entry.defaultBinding)}::jsonb,
          dsl_source = NULL,
          updated_at = NOW()
        WHERE slug = ${slug}
      `;
      await reportRefusedNetworkBindings(sql, slug);
    },

    writeChangelog: async (entry: ChangelogEntry): Promise<void> => {
      console.log(JSON.stringify(entry));
    },

    close: async () => {
      await sql.end();
    },
  };
}
