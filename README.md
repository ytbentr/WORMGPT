# AI File Factory 2.0.0

OpenRouter + NVIDIA Nemotron powered project generator.

## Features
- Generates multi-file source projects and ZIP downloads.
- Omits the old AI-FILE-FACTORY-INFO.txt marker file.
- Supports Gradle and Maven project detection and build attempts.
- Build commands run under a separate unprivileged OS account with a clean environment; the OpenRouter key is not passed to build processes.
- Friendly request error: "Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et."

## Model
Default: `nvidia/nemotron-3.5-super-vl`

## Render deployment
This project uses the Docker runtime because Java, Gradle and Maven are required.
Set:
- `OPENROUTER_API_KEY` (secret)
- `OPENROUTER_MODEL` (optional; default is above)

Build and Start commands are handled by Dockerfile. Health endpoint: `/health`.

## Important limitations
- Gradle/Maven builds can fail if the generated project has incorrect code, unavailable dependencies, or incompatible Minecraft/API versions.
- This image includes Java, Gradle and Maven. Android SDK and Windows cross-compilation are not included yet, so APK and EXE compilation are not supported in this release.
- OpenRouter usage and Render compute are not unlimited.
- Build scripts are untrusted project code. They run as a separate unprivileged user without the OpenRouter key, but this is not a complete network-isolated sandbox. Do not use this service for confidential source code.
