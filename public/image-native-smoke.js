
import {readImageEnvelope,prepareImagePreview} from './ai-image-output.js';
const status=document.getElementById('status'),preview=document.getElementById('preview'),button=document.getElementById('test');
button.onclick=async()=>{
 button.disabled=true;preview.replaceChildren();status.textContent='Testing…';
 try{
  const local=await fetch('./image-native-smoke.webp',{cache:'no-store'});if(!local.ok)throw Error('fixture missing');
  const raw=new Uint8Array(await local.arrayBuffer());let binary='';for(const b of raw)binary+=String.fromCharCode(b);
  const response=new Response(JSON.stringify({data:[{b64_json:btoa(binary)}]}),{headers:{'Content-Type':'application/octet-stream'}});
  const bytes=await readImageEnvelope(response),out=await prepareImagePreview(bytes);
  const ctx=out.canvas.getContext('2d'),pixel=Array.from(ctx.getImageData(400,360,1,1).data);
  if(out.canvas.width!==816||out.canvas.height!==816||pixel[0]<210||pixel[1]<130||pixel[2]>100||pixel[3]!==255)throw Error('unexpected decoded pixel '+pixel);
  let rejected=0;for(const invalid of [{data:[{b64_json:btoa('<svg/>')}]},{data:[{b64_json:btoa(binary),url:'https://invalid.example'}]}]){
   try{await readImageEnvelope(new Response(JSON.stringify(invalid),{headers:{'Content-Type':'application/octet-stream'}}));}catch{rejected++;}
  }
  if(rejected!==2)throw Error('invalid output accepted');
  out.canvas.setAttribute('aria-label','Synthetic colored shapes');preview.append(out.canvas);
  status.textContent='PASS native WebP decode → canvas → pixel read, invalid SVG and URL rejected. '+bytes.length+' bytes.';
 }catch(e){status.textContent='FAIL: '+e.message;}finally{button.disabled=false;}
};
