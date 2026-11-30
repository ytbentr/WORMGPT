const promptEl = document.getElementById("prompt");
const targetEl = document.getElementById("target");
const versionEl = document.getElementById("mcVersion");
const countEl = document.getElementById("count");
const button = document.getElementById("generate");
const statusEl = document.getElementById("status");
const FRIENDLY_ERROR = "Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et.";

promptEl.addEventListener("input", () => {
  countEl.textContent = promptEl.value.length + " / 6000";
});

button.addEventListener("click", async () => {
  const prompt = promptEl.value.trim();
  if (prompt.length < 8) {
    statusEl.textContent = FRIENDLY_ERROR;
    return;
  }

  button.disabled = true;
  button.textContent = "✦ Proje oluşturuluyor ve derleniyor...";
  statusEl.textContent = "Nemotron yanıtı ve Gradle/Maven derlemesi bekleniyor.";

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        target: targetEl.value,
        minecraftVersion: versionEl.value.trim()
      })
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || FRIENDLY_ERROR);
    }

    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : "ai-project-deliverables.zip";
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    const buildSystem = response.headers.get("X-Build-System") || "none";
    const artifactCount = Number(response.headers.get("X-Artifact-Count") || "0");
    if (artifactCount > 0) {
      statusEl.textContent = "Derleme başarılı: " + artifactCount + " JAR ve source-code.zip indirildi.";
    } else if (buildSystem === "none") {
      statusEl.textContent = "Kaynak proje oluşturuldu. Paket içinde source-code.zip bulunuyor.";
    } else {
      statusEl.textContent = buildSystem + " derlemesi tamamlandı; kaynak ZIP pakete eklendi.";
    }
  } catch (error) {
    statusEl.textContent = error.message || FRIENDLY_ERROR;
  } finally {
    button.disabled = false;
    button.textContent = "✦ Projeyi oluştur ve derle";
  }
});
