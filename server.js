const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const JSZip = require("jszip");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");

const app = express();
// Render terminates the public connection at its proxy; trust the single proxy hop.
app.set("trust proxy", 1);

const PORT = process.env.PORT || 10000;
const AI_PROVIDER = (process.env.AI_PROVIDER || "openrouter").trim().toLowerCase();
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl";
const FREELLMAPI_BASE_URL = (process.env.FREELLMAPI_BASE_URL || "").trim().replace(/\\/+$/, "");
const FREELLMAPI_MODEL = process.env.FREELLMAPI_MODEL || "gpt-oss-120b";
const MODEL = AI_PROVIDER === "freellmapi" ? FREELLMAPI_MODEL : OPENROUTER_MODEL;
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function getAIRequest() {
  if (AI_PROVIDER === "freellmapi") {
    if (!FREELLMAPI_BASE_URL) throw new Error("FREELLMAPI_BASE_URL is not configured");
    const base = FREELLMAPI_BASE_URL.endsWith("/v1")
      ? FREELLMAPI_BASE_URL
      : FREELLMAPI_BASE_URL + "/v1";
    const headers = { "Content-Type": "application/json" };
    if (process.env.FREELLMAPI_API_KEY) {
      headers.Authorization = "Bearer " + process.env.FREELLMAPI_API_KEY;
    }
    return {
      url: base + "/chat/completions",
      headers,
      model: FREELLMAPI_MODEL
    };
  }
  if (AI_PROVIDER !== "openrouter") throw new Error("Unsupported AI_PROVIDER: " + AI_PROVIDER);
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not configured");
  return {
    url: OPENROUTER_URL,
    headers: {
      "Authorization": "Bearer " + apiKey,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.APP_URL || "https://ai-file-factory.onrender.com",
      "X-Title": "AI File Factory"
    },
    model: OPENROUTER_MODEL
  };
}
const MAX_FILES = 40;
const MAX_FILE_CHARS = 350000;
const MAX_BUILD_MS = 300000;
const FRIENDLY_ERROR = "Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et.";

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "60kb" }));
app.use(express.static(path.join(__dirname, "public")));

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: FRIENDLY_ERROR }
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "AI File Factory", version: "2.0.0", provider: AI_PROVIDER, model: MODEL });
});

function extractJson(raw) {
  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = raw.trim()
    .replace(new RegExp("^" + fence + "(?:json)?\\s*", "i"), "")
    .replace(new RegExp("\\s*" + fence + "$"), "");
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("Invalid model JSON");
  return JSON.parse(cleaned.slice(first, last + 1));
}

function validPath(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) return false;
  if (filePath.includes("\\\\") || filePath.startsWith("/") || /^[a-zA-Z]:/.test(filePath)) return false;
  const parts = filePath.split("/");
  if (!parts.every(part => part && part !== "." && part !== "..")) return false;
  if (parts.some(part => part.startsWith(".env"))) return false;
  if (parts[parts.length - 1].toLowerCase() === "ai-file-factory-info.txt") return false;
  if (["node_modules", ".git", ".gradle", "build", "target"].some(name => parts[0] === name)) return false;
  return true;
}

function safeName(value) {
  return String(value || "ai-project").toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "ai-project";
}

function walkFiles(dir, base = dir, out = [], includeBuildOutput = false) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if ([".git", "node_modules", ".gradle", ".idea", "out"].includes(entry.name)) continue;
      if (!includeBuildOutput && ["build", "target"].includes(entry.name)) continue;
      walkFiles(full, base, out, includeBuildOutput);
    } else if (entry.isFile()) {
      out.push({ full, rel: path.relative(base, full).split(path.sep).join("/") });
    }
  }
  return out;
}

function makeWritableForBuilder(dir) {
  fs.chmodSync(dir, 0o777);
  for (const item of walkFiles(dir, dir, [], true)) {
    try { fs.chmodSync(item.full, 0o666); } catch {}
    let parent = path.dirname(item.full);
    while (parent.startsWith(dir)) {
      try { fs.chmodSync(parent, 0o777); } catch {}
      if (parent === dir) break;
      parent = path.dirname(parent);
    }
  }
}

function runBuild(command, args, cwd, homeDir) {
  return new Promise((resolve, reject) => {
    const javaOptions = "-Xms64m -Xmx320m -XX:MaxMetaspaceSize=128m";
    const env = [
      "HOME=" + homeDir,
      "PATH=/usr/local/bin:/usr/bin:/bin",
      "JAVA_HOME=" + (process.env.JAVA_HOME || "/opt/java/openjdk"),
      "GRADLE_USER_HOME=" + path.join(homeDir, ".gradle"),
      "MAVEN_CONFIG=" + path.join(homeDir, ".m2"),
      "JAVA_TOOL_OPTIONS=" + javaOptions,
      "CI=true"
    ];
    const limitArgs = [
      "--cpu=240", "--as=805306368", "--nproc=48", "--nofile=256",
      "--fsize=536870912", "--"
    ];
    const sudoArgs = ["-u", "builder", "--", "/usr/bin/env", "-i", ...env,
      "/usr/bin/prlimit", ...limitArgs, command, ...args];

    const child = spawn("sudo", sudoArgs, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    const append = chunk => {
      output += chunk.toString();
      if (output.length > 24000) output = output.slice(-24000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);

    const timer = setTimeout(() => {
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      reject(new Error("Build timeout"));
    }, MAX_BUILD_MS);

    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(output.slice(-6000) || "Build failed with code " + code));
    });
  });
}

function detectBuildSystem(rootFiles) {
  const gradle = rootFiles.includes("build.gradle") || rootFiles.includes("build.gradle.kts");
  const maven = rootFiles.includes("pom.xml");
  if (gradle && maven) throw new Error("Multiple build systems");
  return gradle ? "Gradle" : maven ? "Maven" : "none";
}

async function runProjectBuild(projectDir, tempRoot, target) {
  const rootFiles = fs.readdirSync(projectDir);
  const system = detectBuildSystem(rootFiles);
  const isMod = ["fabric", "forge", "neoforge"].includes(target);

  if (system === "none") {
    if (target !== "general") throw new Error("Minecraft project is missing build configuration");
    return { system, artifacts: [] };
  }
  if (isMod && system !== "Gradle") throw new Error("Minecraft mod loaders require Gradle");

  fs.chmodSync(tempRoot, 0o777);
  const homeDir = path.join(tempRoot, "build-home");
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o777 });
  fs.chmodSync(homeDir, 0o777);
  makeWritableForBuilder(projectDir);

  let command;
  let args;
  if (system === "Gradle") {
    const wrapperProps = path.join(projectDir, "gradle", "wrapper", "gradle-wrapper.properties");
    const wrapperJar = path.join(projectDir, "gradle", "wrapper", "gradle-wrapper.jar");
    const hasWrapper = rootFiles.includes("gradlew") && fs.existsSync(wrapperProps) && fs.existsSync(wrapperJar);
    if (hasWrapper) {
      fs.chmodSync(path.join(projectDir, "gradlew"), 0o755);
      command = "/bin/sh";
      args = ["./gradlew", "--no-daemon", "--max-workers=1", "--console=plain", "build"];
    } else {
      command = "gradle";
      args = ["--no-daemon", "--max-workers=1", "--console=plain", "build"];
    }
  } else {
    command = "/usr/bin/mvn";
    args = ["-B", "-ntp", "-T", "1", "package"];
  }

  await runBuild(command, args, projectDir, homeDir);

  const artifactRoots = system === "Gradle"
    ? [path.join(projectDir, "build", "libs")]
    : [path.join(projectDir, "target")];
  const artifacts = [];
  for (const root of artifactRoots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".jar")) continue;
      if (/(sources|javadoc|original|dev)\\.jar$/i.test(entry.name)) continue;
      const full = path.join(root, entry.name);
      if (fs.statSync(full).size > 0) artifacts.push({ full, name: entry.name });
    }
  }
  if (target !== "general" && artifacts.length === 0) throw new Error("No compiled JAR was produced");
  if (target !== "general" && artifacts.length > 0) {
    await validateMinecraftJar(artifacts[0].full, target);
  }
  return { system, artifacts };
}

async function validateMinecraftJar(jarPath, target) {
  const jar = await JSZip.loadAsync(fs.readFileSync(jarPath));
  const names = Object.keys(jar.files);
  let valid = false;
  if (target === "paper") valid = names.includes("plugin.yml") || names.includes("paper-plugin.yml");
  if (target === "fabric") valid = names.includes("fabric.mod.json");
  if (target === "forge") valid = names.includes("META-INF/mods.toml");
  if (target === "neoforge") valid = names.includes("META-INF/neoforge.mods.toml") || names.includes("META-INF/mods.toml");
  if (!valid) throw new Error("Compiled JAR is missing its Minecraft loader descriptor");
}

async function zipDirectory(dir) {
  const zip = new JSZip();
  for (const item of walkFiles(dir)) zip.file(item.rel, fs.readFileSync(item.full));
  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 }
  });
}

function targetInstructions(target) {
  const instructions = {
    general: "Create a normal software project.",
    paper: "Create a Minecraft Paper/Purpur SERVER PLUGIN. Include plugin.yml or paper-plugin.yml, a valid main JavaPlugin class, and a Gradle or Maven build. Use the requested Paper API version.",
    fabric: "Create a Minecraft FABRIC MOD. Use Gradle with Fabric Loom, include fabric.mod.json, entrypoint Java classes, and compatible Fabric API dependencies.",
    forge: "Create a Minecraft FORGE MOD. Use Gradle with ForgeGradle, include META-INF/mods.toml, mod entrypoint and correct Forge dependencies.",
    neoforge: "Create a Minecraft NEOFORGE MOD. Use Gradle with NeoGradle/NeoForge plugin, include META-INF/neoforge.mods.toml and mod entrypoint."
  };
  return instructions[target] || instructions.general;
}

app.post("/api/generate", limiter, async (req, res) => {
  let tempRoot;
  try {
    const prompt = typeof req.body.prompt === "string" ? req.body.prompt.trim() : "";
    const target = ["general", "paper", "fabric", "forge", "neoforge"].includes(req.body.target)
      ? req.body.target : "general";
    const minecraftVersion = typeof req.body.minecraftVersion === "string"
      ? req.body.minecraftVersion.trim().slice(0, 24) : "";

    if (prompt.length < 8 || prompt.length > 6000) {
      return res.status(400).json({ error: FRIENDLY_ERROR });
    }

    const systemPrompt = [
      "You are AI File Factory 2.0.0, a software project generator. Return ONLY valid JSON.",
      'Schema: {"project_name":"short-name","summary":"brief summary","files":[{"path":"relative/path.ext","content":"complete file content"}]}.',
      "Task type: " + targetInstructions(target),
      "Minecraft version: " + (minecraftVersion || "infer from user request; if ambiguous, choose a stable compatible version and document it") + ".",
      "Generate a complete, coherent, buildable source project. Up to " + MAX_FILES + " files, each at most " + MAX_FILE_CHARS + " characters.",
      "For Java projects choose exactly ONE build system: Gradle OR Maven. For Minecraft mods use Gradle. For Paper/Purpur plugins Gradle or Maven are allowed.",
      "Include required source files, build files, plugin/mod metadata, and a README.",
      "Never create AI-FILE-FACTORY-INFO.txt. Never include API keys, secrets, credentials, malware, credential theft, ransomware, destructive code, or instructions for real-world harm.",
      'Paths must be relative. Do not claim a build succeeded; the build engine verifies it. If unsafe, return {"project_name":"rejected","summary":"brief refusal","files":[]}.'
    ].join("\\n");

    const aiRequest = getAIRequest();
    const upstream = await fetch(aiRequest.url, {
      method: "POST",
      headers: aiRequest.headers,
      body: JSON.stringify({
        model: aiRequest.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: "Project request:\\n" + prompt }
        ],
        temperature: 0.2,
        max_tokens: 16000
      }),
      signal: AbortSignal.timeout(180000)
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) throw new Error(data?.error?.message || "OpenRouter request failed");
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("Empty model response");

    const project = extractJson(content);
    if (!Array.isArray(project.files) || project.files.length > MAX_FILES) throw new Error("Invalid file list");
    if (project.project_name === "rejected" || project.files.length === 0) {
      return res.status(422).json({ error: FRIENDLY_ERROR });
    }

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aifactory-"));
    const projectDir = path.join(tempRoot, "project");
    fs.mkdirSync(projectDir, { recursive: true });
    let accepted = 0;

    for (const file of project.files) {
      if (!file || !validPath(file.path) || typeof file.content !== "string" || file.content.length > MAX_FILE_CHARS) continue;
      const destination = path.join(projectDir, file.path);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.content, { encoding: "utf8", mode: 0o644 });
      accepted++;
    }
    if (!accepted) throw new Error("No valid files");

    const sourceZip = await zipDirectory(projectDir);
    const build = await runProjectBuild(projectDir, tempRoot, target);

    const bundle = new JSZip();
    bundle.file("source-code.zip", sourceZip);
    for (const artifact of build.artifacts) {
      bundle.file("artifacts/" + artifact.name, fs.readFileSync(artifact.full));
    }
    const archive = await bundle.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 }
    });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="' + safeName(project.project_name) + '-deliverables.zip"');
    res.setHeader("X-Generated-Files", String(accepted));
    res.setHeader("X-Build-System", build.system);
    res.setHeader("X-Build-Status", build.artifacts.length ? "built" : "source-only");
    res.setHeader("X-Artifact-Count", String(build.artifacts.length));
    res.send(archive);
  } catch (error) {
    console.error("Generation/build error:", error);
    res.status(500).json({ error: FRIENDLY_ERROR });
  } finally {
    if (tempRoot) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        try {
          spawnSync("sudo", [
            "-u", "builder", "--", "/usr/bin/env", "-i", "PATH=/usr/bin:/bin",
            "/bin/rm", "-rf", path.join(tempRoot, "project"), path.join(tempRoot, "build-home")
          ], { stdio: "ignore", timeout: 15000 });
          fs.rmSync(tempRoot, { recursive: true, force: true });
        } catch (cleanupError) {
          console.error("Temporary build cleanup failed:", cleanupError);
        }
      }
    }
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("AI File Factory 2.0.0 listening on " + PORT + "; model=" + MODEL);
});
