import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { identity, PITCH, POSITIONING, SANDBOX_MODE_LABEL, LIVE_MODE_LABEL } from "@/lib/identity";

const root = process.cwd();

function rawJsonString(file: string, key: string): Buffer {
  const text = readFileSync(file, "utf8");
  const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(text);
  if (!match) throw new Error(`missing ${key} in ${file}`);
  let index = match.index + match[0].length;
  let out = "";
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") throw new Error(`${key} contains an escape; keep the identity strings plain`);
    if (char === '"') break;
    out += char;
    index += 1;
  }
  return Buffer.from(out, "utf8");
}

describe("identity byte match", () => {
  const readme = Buffer.from(readFileSync(`${root}/README.md`));
  const configPath = `${root}/rainpeg.config.json`;

  it("matches name, tagline, track, and description byte-for-byte in README.md and rainpeg.config.json", () => {
    for (const key of ["name", "tagline", "track", "description"] as const) {
      const raw = rawJsonString(configPath, key);
      const at = readme.indexOf(raw);
      expect(at, key).toBeGreaterThanOrEqual(0);
      expect(Buffer.compare(readme.subarray(at, at + raw.length), raw)).toBe(0);
      expect(Buffer.from(identity[key], "utf8").equals(raw)).toBe(true);
    }
  });

  it("keeps the pitch, positioning, and mode labels exact", () => {
    const text = readme.toString("utf8");
    expect(text).toContain(PITCH);
    expect(PITCH.includes("\u2014")).toBe(true);
    expect(text).toContain(POSITIONING);
    expect(text).toContain(SANDBOX_MODE_LABEL);
    expect(text).toContain(LIVE_MODE_LABEL);
    const ui = [
      "src/components/HomeScreen.tsx",
      "src/components/Shell.tsx",
    ]
      .map((file) => readFileSync(`${root}/${file}`, "utf8"))
      .join("\n");
    for (const token of ["identity.name", "identity.tagline", "identity.description", "identity.track", "PITCH", "POSITIONING"]) {
      expect(ui).toContain(token);
    }
  });
});
