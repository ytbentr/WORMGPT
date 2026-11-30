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

## AI providers

OpenRouter remains the default provider. FreeLLMAPI can be selected without removing or replacing OpenRouter.

### OpenRouter (default)
- `AI_PROVIDER=openrouter`
- `OPENROUTER_API_KEY` (required)
- `OPENROUTER_MODEL` (optional; defaults to `nvidia/nemotron-3.5-super-vl`)

### FreeLLMAPI
- `AI_PROVIDER=freellmapi`
- `FREELLMAPI_BASE_URL` (required; the service root or its `/v1` URL)
- `FREELLMAPI_MODEL` (optional; defaults to `gpt-oss-120b`)
- `FREELLMAPI_API_KEY` (optional; omitted when the provider does not require authentication)

FreeLLMAPI must expose an OpenAI-compatible `POST /v1/chat/completions` endpoint. The app automatically appends `/v1` when it is not present. The model ID must be one actually served by that FreeLLMAPI instance.

The `/health` endpoint reports the active provider and configured model.

## Local development
Requires Node.js 20+. The Minecraft build engine additionally requires Java 21, Gradle and Maven.
Configure the environment variables for the provider you want to use, then run:

```bash
npm install
npm start
```

## Render deployment
Use the Docker runtime. The Dockerfile installs Node.js 22, Java 21, Gradle 8.10.2 and Maven.
For OpenRouter, set `OPENROUTER_API_KEY`.

For FreeLLMAPI, set `AI_PROVIDER=freellmapi` and `FREELLMAPI_BASE_URL`. Set `FREELLMAPI_API_KEY` only if that service requires it.

Optional:
- `OPENROUTER_MODEL`
- `FREELLMAPI_MODEL`
- `FREELLMAPI_API_KEY`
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
