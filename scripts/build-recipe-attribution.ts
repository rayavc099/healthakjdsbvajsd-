/**
 * Renders `public/recipes/ATTRIBUTION.md` from the manifest in
 * `src/data/recipe-image-credits.ts`.
 *
 *   npx tsx scripts/build-recipe-attribution.ts
 */
import fs from "node:fs";
import path from "node:path";
import { RECIPE_IMAGE_CREDITS } from "../src/data/recipe-image-credits";

const OUT = path.join(process.cwd(), "public/recipes/ATTRIBUTION.md");

const lines: string[] = [];
lines.push("# Recipe image attribution");
lines.push("");
lines.push(
  "Every photo served from `public/recipes/` is either artwork generated for this",
  "project or a freely licensed photograph from Wikimedia Commons. This file is",
  "rendered from `src/data/recipe-image-credits.ts` — edit the manifest, then run",
  "`npx tsx scripts/build-recipe-attribution.ts`.",
);
lines.push("");

const thirdParty = RECIPE_IMAGE_CREDITS.filter((c) => !c.projectGenerated);
const generated = RECIPE_IMAGE_CREDITS.filter((c) => c.projectGenerated);

lines.push("## Wikimedia Commons photographs");
lines.push("");
lines.push("| File | Title | Author | License | Source | Modifications |");
lines.push("| --- | --- | --- | --- | --- | --- |");
for (const c of thirdParty) {
  lines.push(
    `| \`${c.file}\` | ${c.title} | ${c.author} | [${c.license}](${c.licenseUrl}) | [Commons](${c.sourceUrl}) | ${c.modifications} |`,
  );
}
lines.push("");
lines.push("## Project-generated artwork");
lines.push("");
lines.push("| File | Title | Modifications |");
lines.push("| --- | --- | --- |");
for (const c of generated) {
  lines.push(`| \`${c.file}\` | ${c.title} | ${c.modifications} |`);
}
lines.push("");
lines.push(
  `${thirdParty.length} photographs from Wikimedia Commons and ${generated.length}`,
  "project-generated illustrations. All images are resized to 1000x1000 px and",
  "re-encoded as WebP.",
);
lines.push("");

fs.writeFileSync(OUT, lines.join("\n"), "utf8");
console.log(`wrote ${OUT} (${thirdParty.length} third-party, ${generated.length} generated)`);
