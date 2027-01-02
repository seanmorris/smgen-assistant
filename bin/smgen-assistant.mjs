#!/usr/bin/env node

import { main } from "../dist/cli/index.mjs";

try {
  if (process.argv[2] === "chatgpt") {
    const { startLauncher } = await import("../cloud/launcher.mjs");
    await startLauncher();
  } else {
    process.exitCode = await main(process.argv.slice(2));
  }
} catch (error) {
  console.error(`smgen-assistant: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
