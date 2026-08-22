import { defineConfig } from "tsup"

const shared = {
  dts: true,
  sourcemap: true,
  treeshake: true,
  target: "es2022" as const,
}

export default defineConfig([
  {
    ...shared,
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    clean: true,
  },
  {
    ...shared,
    entry: { cli: "src/cli/bin.ts" },
    format: ["esm"],
    dts: false,
    clean: false,
    banner: { js: "#!/usr/bin/env node" },
  },
])
