#!/usr/bin/env node

import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve from the script location so staging is independent of the caller's CWD.
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(packageDir, "dist-lib");
const targetDir = resolve(packageDir, "docs/public/widget");

// Replace only this generated asset directory; docs/public/demo.html is authored.
rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });

for (const file of [
  "msnwidget.iife.min.js",
  "msnwidget.css",
  "THIRD_PARTY_LICENSES.md",
]) {
  cpSync(resolve(sourceDir, file), resolve(targetDir, file));
}

console.log(`Staged docs demo assets in ${targetDir}`);
