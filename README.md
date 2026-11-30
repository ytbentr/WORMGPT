# AI File Factory 2.0.0

OpenRouter + NVIDIA Nemotron powered project generator with Minecraft build support.

## Features
- Generates multi-file source projects and a source ZIP.
- Builds Gradle and Maven Java projects.
- Minecraft targets: Paper/Purpur plugins, Fabric mods, Forge mods and NeoForge mods.
- For successful Minecraft builds, validates the loader descriptor inside the JAR.
- Deliverables bundle contains `source-code.zip` and compiled JAR files under `artifacts/`.
- Does not create the old `AI-FILE-FACTORY-INFO.txt` file.
- Uses the friendly error: "Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et."

## Model
Default: `nvidia/nemotron-3.5-super-vl`

## Local development
Requires Node.js 20+. The Minecraft build engine additionally requires Java 21, Gradle and Maven.
Set `OPENROUTER_API_KEY`, then run:

```bash
npm install
npm start
```

## Render deployment
Use the Docker runtime. The Dockerfile installs Node.js 22, Java 21, Gradle 8.10.2 and Maven.
Set the secret environment variable:
- `OPENROUTER_API_KEY`

Optional:
- `OPENROUTER_MODEL` (defaults to the NVIDIA Nemotron model)
- `APP_URL`

Health endpoint: `/health`.

## Minecraft target selector
- Paper/Purpur Plugin: Gradle or Maven; output JAR must contain `plugin.yml` or `paper-plugin.yml`.
- Fabric Mod: Gradle + Fabric Loom; JAR must contain `fabric.mod.json`.
- Forge Mod: Gradle + ForgeGradle; JAR must contain `META-INF/mods.toml`.
- NeoForge Mod: Gradle + NeoGradle; JAR must contain `META-INF/neoforge.mods.toml` or `META-INF/mods.toml`.

Select the Minecraft loader in the web panel and enter the Minecraft version. The build uses a complete Gradle wrapper if the generated project includes one; otherwise it uses the installed Gradle version. Maven projects use `mvn package`.

## Build isolation and limits
Generated build scripts are untrusted code. Builds run as a separate unprivileged OS user, with a clean environment that excludes the OpenRouter API key, plus CPU, memory, process, file-size and wall-clock limits. Dependency downloads require network access, so this is defense-in-depth rather than a fully network-isolated sandbox. Do not use this service to build untrusted projects containing sensitive data.

OpenRouter quotas and Render compute limits still apply; usage is not unlimited. APK and Windows EXE compilation are not included in 2.0.0.
