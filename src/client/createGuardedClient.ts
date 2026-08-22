import { createClient, type SupabaseClient } from "@supabase/supabase-js"

import { resolveGuardConfig } from "../config/resolveConfig"
import { createGuardedFetch } from "../fetch/createGuardedFetch"
import type { GuardController, GuardedClientOptions } from "../types"

type DatabaseWithoutInternals<Database> = Omit<Database, "__InternalSupabase">

export type GuardedSupabaseClient<
  Database = any,
  SchemaNameOrClientOptions extends
    | (string & keyof DatabaseWithoutInternals<Database>)
    | { PostgrestVersion: string } = "public" extends keyof DatabaseWithoutInternals<Database>
    ? "public"
    : string & keyof DatabaseWithoutInternals<Database>,
  SchemaName extends string &
    keyof DatabaseWithoutInternals<Database> = SchemaNameOrClientOptions extends string &
    keyof DatabaseWithoutInternals<Database>
    ? SchemaNameOrClientOptions
    : "public" extends keyof DatabaseWithoutInternals<Database>
      ? "public"
      : string & keyof DatabaseWithoutInternals<Database>,
> = SupabaseClient<Database, SchemaNameOrClientOptions, SchemaName> & {
  guard: GuardController
}

export function createGuardedClient<
  Database = any,
  SchemaNameOrClientOptions extends
    | (string & keyof DatabaseWithoutInternals<Database>)
    | { PostgrestVersion: string } = "public" extends keyof DatabaseWithoutInternals<Database>
    ? "public"
    : string & keyof DatabaseWithoutInternals<Database>,
  SchemaName extends string &
    keyof DatabaseWithoutInternals<Database> = SchemaNameOrClientOptions extends string &
    keyof DatabaseWithoutInternals<Database>
    ? SchemaNameOrClientOptions
    : "public" extends keyof DatabaseWithoutInternals<Database>
      ? "public"
      : string & keyof DatabaseWithoutInternals<Database>,
>(
  supabaseUrl: string,
  supabaseKey: string,
  options?: GuardedClientOptions<SchemaName>
): GuardedSupabaseClient<Database, SchemaNameOrClientOptions, SchemaName> {
  const { dedupe, cache, protection, hooks, debug, ...supabaseOptions } =
    options ?? {}

  const defaultSchema =
    (supabaseOptions.db?.schema as string | undefined) ?? "public"

  const config = resolveGuardConfig(
    supabaseUrl,
    { dedupe, cache, protection, hooks, debug },
    defaultSchema
  )

  const userFetch = resolveBaseFetch(supabaseOptions.global?.fetch)
  const { fetch: guardedFetch, controller, attachRealtime } = createGuardedFetch(
    userFetch,
    config
  )

  const client = createClient<Database, SchemaNameOrClientOptions, SchemaName>(
    supabaseUrl,
    supabaseKey,
    {
      ...supabaseOptions,
      global: {
        ...supabaseOptions.global,
        fetch: guardedFetch,
      },
    }
  )

  if (config.realtimeInvalidation) {
    attachRealtime(client)
  }

  return Object.assign(client, { guard: controller })
}

function resolveBaseFetch(custom?: typeof fetch): typeof fetch {
  if (custom) {
    return custom
  }

  if (typeof globalThis.fetch === "function") {
    return globalThis.fetch.bind(globalThis)
  }

  throw new Error(
    "[supafuse] No fetch implementation is available. Pass options.global.fetch or use a runtime that provides fetch."
  )
}
