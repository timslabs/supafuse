import { initSupafuse } from "./init"

function help() {
  return [
    "Usage:",
    "  npx supafuse init [--schema public] [--tables products,categories] [--cwd .]",
    "",
    "Commands:",
    "  init    Write a Realtime publication migration and supafuse.config.json",
    "  help    Show this message",
    "",
    "init does not apply SQL. Review the migration, then run `supabase db push`.",
  ].join("\n")
}

export function runCli(argv = process.argv.slice(2)): number {
  const [command, ...rest] = argv
  if (!command || command === "help" || command === "--help" || command === "-h") {
    console.info(help())
    return 0
  }

  if (command !== "init") {
    console.error(`[supafuse] Unknown command: ${command}`)
    console.info(help())
    return 1
  }

  const flags = parseFlags(rest)
  const result = initSupafuse({
    cwd: typeof flags.cwd === "string" ? flags.cwd : undefined,
    schema: typeof flags.schema === "string" ? flags.schema : undefined,
    tables: parseTables(flags.tables),
  })

  console.info(`[supafuse] wrote ${result.migrationPath}`)
  console.info(`[supafuse] wrote ${result.configPath}`)
  if (!result.detectedProject) {
    console.info("[supafuse] no supabase/config.toml found")
  }
  console.info("[supafuse] apply with supabase db push, then set cache.realtimeInvalidation: true")
  return 0
}

function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg?.startsWith("--")) {
      continue
    }
    const key = arg.slice(2)
    const next = args[i + 1]
    if (!next || next.startsWith("--")) {
      flags[key] = true
      continue
    }
    flags[key] = next
    i += 1
  }
  return flags
}

function parseTables(value: string | boolean | undefined): string[] | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined
  }
  return value
    .split(",")
    .map((table) => table.trim())
    .filter(Boolean)
}
