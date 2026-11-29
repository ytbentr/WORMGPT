const promptEl=document.getElementById("prompt"),countEl=document.getElementById("count"),button=document.getElementById("generate"),statusEl=document.getElementById("status");
promptEl.addEventListener("input",()=>countEl.textContent=`${promptEl.value.length} / 6000`);
button.addEventListener("click",async()=>{
 const prompt=promptEl.value.trim();if(prompt.length<8){statusEl.textContent="Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et.";return;}
 button.disabled=true;button.textContent="✦ Proje oluşturuluyor ve derleniyor...";statusEl.textContent="Nemotron yanıtı ve varsa Gradle/Maven derlemesi bekleniyor.";
 try{
  const response=await fetch("/api/generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt})});
  if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||"Dosya oluşturulurken bir hata oluştu. Geçerli bir istek olduğunu kontrol et.");}
  const blob=await response.blob(),disposition=response.headers.get("Content-Disposition")||"",match=disposition.match(/filename="([^"]+)"/),filename=match?match[1]:"ai-project.zip";
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  const system=response.headers.get("X-Build-System")||"none";statusEl.textContent=system==="none"?"Kaynak projesi ZIP olarak indirildi.":`${system} projesi derlendi ve ZIP olarak indirildi.`;
 }catch(error){statusEl.textContent=error.message;}finally{button.disabled=false;button.textContent="✦ Projeyi oluştur";}
});