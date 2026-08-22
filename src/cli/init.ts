import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

import { generateRealtimeMigration } from "./migration"

export type InitOptions = {
  cwd?: string
  schema?: string
  tables?: string[]
}

export type InitResult = {
  detectedProject: boolean
  migrationsDir: string
  migrationPath: string
  configPath: string
  schema: string
  tables: string[]
}

export function initSupafuse(options: InitOptions = {}): InitResult {
  const cwd = resolve(options.cwd ?? process.cwd())
  const schema = options.schema ?? "public"
  const tables = options.tables ?? []
  const supabaseDir = join(cwd, "supabase")
  const detectedProject = existsSync(join(supabaseDir, "config.toml"))
  const migrationsDir = join(supabaseDir, "migrations")

  mkdirSync(migrationsDir, { recursive: true })

  const stamp = timestamp()
  const migrationPath = join(migrationsDir, `${stamp}_supafuse_realtime.sql`)
  writeFileSync(migrationPath, generateRealtimeMigration({ schema, tables }), "utf8")

  const configPath = join(cwd, "supafuse.config.json")
  writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        cache: {
          realtimeInvalidation: {
            enabled: true,
            schemas: [schema],
            tables,
          },
        },
      },
      null,
      2
    )}\n`,
    "utf8"
  )

  return {
    detectedProject,
    migrationsDir,
    migrationPath,
    configPath,
    schema,
    tables,
  }
}

function timestamp(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join("")
}
