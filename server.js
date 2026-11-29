const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const JSZip = require("jszip");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const app = express();
const PORT = process.env.PORT || 10000;
const MODEL = process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_FILES = 40;
const MAX_FILE_CHARS = 350000;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "60kb" }));
app.use(express.static(path.join(__dirname, "public")));

const limiter = rateLimit({
  windowMs: 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false,
  message: { error: "Çok sık istek gönderildi. Bir dakika sonra tekrar dene." }
});

app.get("/health", (_req, res) => res.json({ ok:true, service:"AI File Factory", version:"2.0.0", model:MODEL }));

function extractJson(raw) {
  const cleaned = raw.trim().replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "");
  const first = cleaned.indexOf("{"), last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("Model geçerli JSON döndürmedi.");
  return JSON.parse(cleaned.slice(first, last + 1));
}
function validPath(p) {
  if (typeof p !== "string" || !p.trim() || p.includes("\\") || p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return false;
  const parts = p.split("/");
  return parts.every(x => x && x !== "." && x !== ".." && !x.startsWith(".env")) &&
    !["node_modules",".git"].some(x => parts.includes(x));
}
function safeName(s) {
  return String(s || "ai-project").toLowerCase().replace(/[^a-z0-9-_]+/g,"-").replace(/^-+|-+$/g,"").slice(0,48) || "ai-project";
}
function walkFiles(dir, base=dir, out=[]) {
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const full=path.join(dir,entry.name);
    if (entry.isDirectory()) {
      if (![".git","node_modules"].includes(entry.name)) walkFiles(full,base,out);
    } else if (entry.isFile()) out.push({full,rel:path.relative(base,full).split(path.sep).join("/")});
  }
  return out;
}
function runBuild(command, args, cwd, timeoutMs=180000) {
  return new Promise((resolve,reject) => {
    const envArgs = ["-u","builder","--","env","-i",`HOME=${cwd}`,`PATH=${process.env.PATH || "/usr/bin:/bin"}`];
    if (process.env.JAVA_HOME) envArgs.push(`JAVA_HOME=${process.env.JAVA_HOME}`);
    envArgs.push(command,...args);
    const child = spawn("runuser",envArgs,{cwd,stdio:["ignore","pipe","pipe"]});
    let output="";
    const add = chunk => { output += chunk.toString(); if (output.length > 30000) output=output.slice(-30000); };
    child.stdout.on("data",add); child.stderr.on("data",add);
    const timer=setTimeout(()=>{child.kill("SIGKILL"); reject(new Error("Derleme zaman aşımına uğradı. Daha küçük bir proje dene."));},timeoutMs);
    child.on("error",err=>{clearTimeout(timer);reject(err);});
    child.on("close",code=>{clearTimeout(timer); if(code===0) resolve(output); else reject(new Error(output.slice(-5000) || `Derleyici ${code} koduyla kapandı.`));});
  });
}
async function buildProject(dir) {
  const rootFiles = fs.readdirSync(dir);
  const hasGradle = rootFiles.includes("build.gradle") || rootFiles.includes("build.gradle.kts");
  const hasMaven = rootFiles.includes("pom.xml");
  if (hasGradle && hasMaven) throw new Error("Projede hem Gradle hem Maven var. Yalnızca bir derleme sistemi kullan.");
  if (!hasGradle && !hasMaven) return {system:"none",log:"Gradle veya Maven yapılandırması bulunmadı; kaynak dosyaları paketlendi."};

  // Build scripts are untrusted code. They run as a separate unprivileged OS user,
  // with a clean environment that does not contain the OpenRouter API key.
  for (const item of walkFiles(dir)) fs.chmodSync(item.full,0o666);
  for (const item of walkFiles(dir)) {
    let parent=path.dirname(item.full);
    while(parent.startsWith(dir)) { try{fs.chmodSync(parent,0o777);}catch{} if(parent===dir)break; parent=path.dirname(parent); }
  }
  fs.chmodSync(dir,0o777);

  if (hasGradle) {
    const cmd = rootFiles.includes("gradlew") ? "sh" : "gradle";
    const args = cmd==="sh" ? ["./gradlew","--no-daemon","build"] : ["--no-daemon","build"];
    if(cmd==="sh") fs.chmodSync(path.join(dir,"gradlew"),0o755);
    return {system:"Gradle",log:await runBuild(cmd,args,dir)};
  }
  return {system:"Maven",log:await runBuild("mvn",["-B","-ntp","package"],dir)};
}
function zipDirectory(dir) {
  const zip = new JSZip();
  for(const item of walkFiles(dir)) zip.file(item.rel,fs.readFileSync(item.full));
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",compressionOptions:{level:6}});
}

app.post("/api/generate", limiter, async (req,res) => {
  let tempDir;
  try {
    const apiKey=process.env.OPENROUTER_API_KEY;
    if(!apiKey) return res.status(503).json({error:"Sunucu yöneticisi OPENROUTER_API_KEY değişkenini ayarlamalı."});
    const prompt=typeof req.body.prompt==="string"?req.body.prompt.trim():"";
    if(prompt.length<8) return res.status(400).json({error:"Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et."});
    if(prompt.length>6000) return res.status(400).json({error:"İstek en fazla 6000 karakter olabilir."});

    const systemPrompt = `You are AI File Factory 2.0. Return ONLY valid JSON.
Schema: {"project_name":"short-name","summary":"brief summary","files":[{"path":"relative/path","content":"complete file content"}]}.
Generate a complete coherent source project. Up to 40 files, each up to 350000 characters. Include README. For Java projects, choose ONE build system: Gradle OR Maven. Generate a normal build.gradle/build.gradle.kts or pom.xml plus source files. For Minecraft plugins use Paper API conventions; for mods use the framework requested by the user. Do not claim compilation succeeded unless the server reports it. Do not add AI-FILE-FACTORY-INFO.txt. Never include secrets or credentials. Do not generate malware, credential theft, ransomware, destructive payloads, or instructions for real-world harm. Keep paths relative. If unsafe, return {"project_name":"rejected","summary":"brief refusal","files":[]}.`;

    const upstream=await fetch(OPENROUTER_URL,{
      method:"POST",
      headers:{"Authorization":`Bearer ${apiKey}`,"Content-Type":"application/json","HTTP-Referer":process.env.APP_URL||"https://ai-file-factory.onrender.com","X-Title":"AI File Factory"},
      body:JSON.stringify({model:MODEL,messages:[{role:"system",content:systemPrompt},{role:"user",content:`Create this project:\n${prompt}`}],temperature:0.2,max_tokens:16000}),
      signal:AbortSignal.timeout(180000)
    });
    const data=await upstream.json().catch(()=>({}));
    if(!upstream.ok) throw new Error(data?.error?.message||`OpenRouter HTTP ${upstream.status}`);
    const content=data?.choices?.[0]?.message?.content;
    if(typeof content!=="string") throw new Error("Model boş yanıt döndürdü.");
    const project=extractJson(content);
    if(!Array.isArray(project.files)||project.files.length>MAX_FILES) throw new Error("Model geçerli bir dosya listesi döndürmedi.");
    if(project.project_name==="rejected"||!project.files.length) {
      return res.status(422).json({error:project.summary||"Bu istek için dosya oluşturulamıyor."});
    }

    tempDir=fs.mkdtempSync(path.join(os.tmpdir(),"aifactory-"));
    let accepted=0;
    for(const file of project.files) {
      if(!file||!validPath(file.path)||typeof file.content!=="string"||file.content.length>MAX_FILE_CHARS) continue;
      const target=path.join(tempDir,file.path);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,file.content,{encoding:"utf8",mode:0o600});
      accepted++;
    }
    if(!accepted) throw new Error("Model geçerli dosya üretemedi.");
    const build=await buildProject(tempDir);
    const archive=await zipDirectory(tempDir);
    res.setHeader("Content-Type","application/zip");
    res.setHeader("Content-Disposition",`attachment; filename="${safeName(project.project_name)}.zip"`);
    res.setHeader("X-Generated-Files",String(accepted));
    res.setHeader("X-Build-System",build.system);
    res.setHeader("X-Build-Status",build.system==="none"?"source-only":"built");
    res.send(archive);
  } catch(error) {
    console.error("Generation error:",error);
    const msg=String(error.message||"");
    const userMessage=msg.includes("zaman aşımına")?msg:"Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et.";
    res.status(500).json({error:userMessage});
  } finally {
    if(tempDir) { try{fs.rmSync(tempDir,{recursive:true,force:true});}catch{} }
  }
});

app.listen(PORT,"0.0.0.0",()=>console.log(`AI File Factory 2.0.0 listening on ${PORT}; model=${MODEL}`));
