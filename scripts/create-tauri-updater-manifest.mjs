import fs from "node:fs/promises";
import path from "node:path";

const repo = process.env.GITHUB_REPOSITORY || "klgaby440-lang/l-link-crypt";
const tag = process.env.GITHUB_REF_NAME || "";
const root = process.cwd();
const configPath = path.join(root, "src-tauri", "tauri.conf.json");
const bundleDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");
const outputDir = path.join(root, "..", "artifacts");

if (!/^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(tag)) {
  throw new Error("Le tag GitHub doit être une version SemVer, par exemple v1.0.1.");
}

const config = JSON.parse(await fs.readFile(configPath, "utf8"));
const releaseVersion = tag.replace(/^v/, "");
if (releaseVersion !== String(config.version || "")) {
  throw new Error("Version incohérente : tag " + releaseVersion + " != tauri.conf.json " + config.version);
}

const candidates = (await fs.readdir(bundleDir)).filter(name => name.toLowerCase().endsWith(".nsis.zip"));
if (candidates.length !== 1) {
  throw new Error("Un seul bundle .nsis.zip est attendu ; trouvés : " + candidates.join(", "));
}
const sourceArchive = path.join(bundleDir, candidates[0]);
const sourceSignature = sourceArchive + ".sig";
const signature = (await fs.readFile(sourceSignature, "utf8")).trim();
if (!signature) throw new Error("Signature Tauri manquante.");

await fs.mkdir(outputDir, { recursive: true });
const archiveName = "Llink-Windows-Updater.nsis.zip";
await fs.copyFile(sourceArchive, path.join(outputDir, archiveName));
await fs.copyFile(sourceSignature, path.join(outputDir, archiveName + ".sig"));

const latest = {
  version: releaseVersion,
  notes: "Mise à jour automatique de Llink pour Windows.",
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: "https://github.com/" + repo + "/releases/download/" + tag + "/" + archiveName
    }
  }
};
await fs.writeFile(path.join(outputDir, "latest.json"), JSON.stringify(latest, null, 2) + "\n", "utf8");
console.log("Manifest Tauri créé pour", tag);
