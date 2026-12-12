import {boundBox, suggestFromDetections} from './detector.js';


// A language change must never reload a file or replace user-entered content.
const localeKey = 'freekit.language';
let en = !/^zh\b/i.test(navigator.language);
try {
  const preference = localStorage.getItem(localeKey);
  if (['en','zh'].includes(preference)) en = preference === 'en';
} catch { /* private browsing */ }
const tx = (zh, english) => en ? english : zh;
function localize() {
  document.documentElement.lang = tx('zh-CN','en');
  const button = document.getElementById('language');
  button.textContent = tx('English','中文');
  button.lang = tx('en','zh-CN');
  const fields = {en:null,'en-label':'aria-label','en-title':'title','en-placeholder':'placeholder','en-content':'content','en-alt':'alt'};
  for (const [key,attr] of Object.entries(fields)) {
    for (const element of document.querySelectorAll('[data-'+key+']')) {
      const saved = 'data-original-'+key;
      if (!element.hasAttribute(saved)) element.setAttribute(saved, attr ? element.getAttribute(attr) : element.textContent);
      const value = tx(element.getAttribute(saved),element.getAttribute('data-'+key));
      if (attr) element.setAttribute(attr,value);
      else element.textContent=value;
    }
  }
  const feedback=document.querySelector('[data-copy-feedback]');
  feedback.textContent='';
}
document.getElementById('language').addEventListener('click',()=>{
  en = !en;
  try { localStorage.setItem(localeKey, tx('zh','en')); } catch {}
  localize();
  document.dispatchEvent(new Event('languagechanged'));
});
localize();

async function copyPublicText(value) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
    const field = document.createElement('textarea');
    field.className='temporary-copy';
    field.readOnly=true;
    field.value=value;
    const active=document.activeElement;
    document.body.append(field);
    field.select();
    try { return document.execCommand('copy'); }
    finally { field.remove(); active?.focus({preventScroll:true}); }
  } catch { return false; }
}
document.querySelector('[data-copy-wechat]').addEventListener('click',async()=>{
  const success = await copyPublicText('AIPMAndy');
  document.querySelector('[data-copy-feedback]').textContent=success
    ? tx('已复制微信号 AIPMAndy','Copied WeChat ID AIPMAndy')
    : tx('复制未成功，请长按或选中 AIPMAndy 手动复制。','Select or press and hold AIPMAndy to copy it manually.');
});
const shareButton=document.getElementById('shareTool');
if (shareButton) {
  let timer;
  const feedback = document.createElement('span');
  feedback.className='share-feedback';
  feedback.setAttribute('role','status');
  document.body.append(feedback);
  shareButton.addEventListener('click',async()=>{
    const url=document.querySelector('link[rel=canonical]').href;
    const success=await copyPublicText(url);
    feedback.textContent=success ? tx('已复制工具网址，未包含图片。','Tool link copied. No images included.') : tx('请手动复制 ','Copy manually ')+url;
    clearTimeout(timer);
    timer=setTimeout(()=>feedback.textContent='',success?2800:12000);
  });
}

const $ = selector => document.querySelector(selector);
const canvas=$('#canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
const source=document.createElement('canvas');
let originalName='screenshot',imageWidth=0,imageHeight=0,boxes=[],history=[],future=[],selected=-1,gesture=null,suggestions=[];
let busy=false;
// Invalidate operations started for a previous image.
let loadRequest=0,imageVersion=0,editVersion=0;
const MAX_SIZE=25*1024*1024,MAX_PIXELS=30_000_000;
const fileInput=$('#fileInput');

function notice(message,type='normal'){
  $('#status').textContent=message;
  $('#status').dataset.type=type;
}
function hasImage(){return imageWidth>0&&imageHeight>0;}
function cloneBoxes(src=boxes){return src.map(b=>({...b}));}
function snapshot(){editVersion++;history.push(cloneBoxes());if(history.length>70)history.shift();future=[];updateControls();}
function updateControls(){
  $('#undoBtn').disabled=!hasImage()||!history.length;
  $('#redoBtn').disabled=!hasImage()||!future.length;
  $('#clearBtn').disabled=!hasImage()||!boxes.length;
  $('#downloadBtn').disabled=!hasImage()||busy;
  $('#copyBtn').disabled=!hasImage()||busy;
  $('#scanBtn').disabled=!hasImage()||busy;
  $('#proofBtn').disabled=!boxes.length||busy;
  $('#regionCount').textContent=String(boxes.length);
  const list=$('#regions');list.replaceChildren();

  boxes.forEach((box,i)=>{
    const row=document.createElement('div');row.className='region-row'+(selected===i?' active':'');
    const color=document.createElement('span');color.className='mini-box';
    const name=document.createElement('button');name.className='region-name';name.textContent=tx(`区域 ${i+1} · ${Math.round(box.w)} × ${Math.round(box.h)}`,`Mask ${i+1} · ${Math.round(box.w)} × ${Math.round(box.h)}`);name.type='button';name.addEventListener('click',()=>{selected=i;render();updateControls();canvas.focus();});
    const del=document.createElement('button');del.title=tx(`删除区域 ${i+1}`,`Remove mask ${i+1}`);del.setAttribute('aria-label',del.title);del.type='button';del.textContent='×';del.addEventListener('click',()=>{snapshot();boxes.splice(i,1);selected=-1;render();updateControls();});
    row.append(color,name,del);list.append(row);
  });
}
function getBoxForCanvas(box){return boundBox(box,imageWidth,imageHeight,0);}
function render(){
  if(!hasImage())return;
  canvas.width=imageWidth;canvas.height=imageHeight;
  ctx.clearRect(0,0,imageWidth,imageHeight);ctx.drawImage(source,0,0);
  boxes.forEach((raw,i)=>{
    const box=getBoxForCanvas(raw);if(box.w<1||box.h<1)return;
    ctx.fillStyle='#15271d';ctx.fillRect(box.x,box.y,box.w,box.h);
    if(selected===i){const stroke=Math.max(2,Math.round(imageWidth/600));ctx.lineWidth=stroke;ctx.strokeStyle='#66d797';ctx.strokeRect(box.x+stroke/2,box.y+stroke/2,Math.max(0,box.w-stroke),Math.max(0,box.h-stroke));}
  });
  if(gesture&&gesture.kind==='new'){
    const box=normalizeDrag(gesture.startX,gesture.startY,gesture.nowX,gesture.nowY);
    ctx.fillStyle='rgba(29,87,54,.45)';ctx.fillRect(box.x,box.y,box.w,box.h);
    ctx.lineWidth=Math.max(2,imageWidth/500);ctx.strokeStyle='#3caa73';ctx.strokeRect(box.x,box.y,box.w,box.h);
  }
}
function normalizeDrag(x1,y1,x2,y2){return boundBox({x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.abs(x2-x1),h:Math.abs(y2-y1)},imageWidth,imageHeight);}
function fromPointer(event){const b=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(imageWidth,(event.clientX-b.left)*imageWidth/b.width)),y:Math.max(0,Math.min(imageHeight,(event.clientY-b.top)*imageHeight/b.height))};}
function findHit(point){for(let i=boxes.length-1;i>=0;i--){const b=boxes[i];if(point.x>=b.x&&point.x<=b.x+b.w&&point.y>=b.y&&point.y<=b.y+b.h)return i;}return -1;}
canvas.addEventListener('pointerdown',event=>{
  if(!hasImage()||event.button!==0)return;event.preventDefault();
  // Editing invalidates a pending PNG export, even before pointerup.
  editVersion++;
  const p=fromPointer(event),hit=findHit(p);
  if(hit>=0){selected=hit;gesture={kind:'move',startX:p.x,startY:p.y,origin:{...boxes[hit]},index:hit,changed:false};}
  else{selected=-1;gesture={kind:'new',startX:p.x,startY:p.y,nowX:p.x,nowY:p.y};}
  canvas.setPointerCapture(event.pointerId);render();updateControls();
});
canvas.addEventListener('pointermove',event=>{
  if(!gesture)return;const p=fromPointer(event);
  if(gesture.kind==='new'){gesture.nowX=p.x;gesture.nowY=p.y;}
  else{const dx=p.x-gesture.startX,dy=p.y-gesture.startY;
    const target=boxes[gesture.index];if(target){target.x=Math.round(Math.max(0,Math.min(imageWidth-target.w,gesture.origin.x+dx)));target.y=Math.round(Math.max(0,Math.min(imageHeight-target.h,gesture.origin.y+dy)));gesture.changed=gesture.changed||Math.abs(dx)>1||Math.abs(dy)>1;}}
  render();
});
function cancelGesture(){
  if(!gesture)return;
  const g=gesture;gesture=null;
  if(g.kind==='move'&&boxes[g.index])boxes[g.index]={...g.origin};
  render();updateControls();
}
function endGesture(){if(!gesture)return;
  const g=gesture;gesture=null;
  if(g.kind==='new'){
    const box=normalizeDrag(g.startX,g.startY,g.nowX,g.nowY);
    if(box.w>=5&&box.h>=5){snapshot();boxes.push(box);selected=boxes.length-1;notice(tx('遮挡已添加。请继续检查图中其他敏感信息。','Mask added. Review the rest of the image.'),'success');}
  } else if(g.changed){history.push(boxes.map((b,i)=>i===g.index?{...g.origin}:{...b}));if(history.length>70)history.shift();future=[];}
  render();updateControls();
}
canvas.addEventListener('pointerup',endGesture);canvas.addEventListener('pointercancel',cancelGesture);
function undo(){if(!history.length)return;editVersion++;future.push(cloneBoxes());boxes=history.pop();selected=-1;render();updateControls();}
function redo(){if(!future.length)return;editVersion++;history.push(cloneBoxes());boxes=future.pop();selected=-1;render();updateControls();}
$('#undoBtn').addEventListener('click',undo);$('#redoBtn').addEventListener('click',redo);
$('#clearBtn').addEventListener('click',()=>{if(!boxes.length)return;snapshot();boxes=[];selected=-1;render();updateControls();notice(tx('已清除所有遮挡；请重新标注敏感区域。','Masks cleared. Cover private details again before saving.'));});
document.addEventListener('keydown',event=>{
  if($('#review').open)return;
  const el=document.activeElement;if(el&&['INPUT','TEXTAREA'].includes(el.tagName))return;
  const mod=event.metaKey||event.ctrlKey;
  if(mod&&event.key.toLowerCase()==='z'){event.preventDefault();if(event.shiftKey)redo();else undo();}
  if((event.key==='Delete'||event.key==='Backspace')&&selected>=0){event.preventDefault();snapshot();boxes.splice(selected,1);selected=-1;render();updateControls();}
  if(event.key==='Escape'&&gesture){event.preventDefault();cancelGesture();}
});
function cleanupSuggestions(){suggestions=[];const node=$('#suggestions');if(node)node.remove();}
function resetImage(width,height,name){imageVersion++;imageWidth=width;imageHeight=height;originalName=name||'screenshot';boxes=[];history=[];future=[];selected=-1;gesture=null;cleanupSuggestions();
  if(!$('#canvasWrap').contains($('#status'))) $('.actions').after($('#status'));
  $('#emptyState').hidden=true;$('#review').close();$('#canvasWrap').hidden=false;
  if($('#demoAgain')){
    $('#demoAgain').replaceWith($('#demoBtn'));
    $('#demoBtn').dataset.en='Load demo';
    $('#demoBtn').dataset.originalEn='使用示例图';
    $('#demoBtn').textContent=tx('使用示例图','Load demo');
  }
  $('#editor').scrollIntoView({block:'start'});
  $('#imageInfo').textContent=tx(`${width} × ${height} px · PNG 导出`,`${width} × ${height} px · PNG`);
  render();updateControls();
}
async function openFile(file){
  if(!file)return;
  const requestId=++loadRequest;
  const accepted=['image/png','image/jpeg','image/webp'];if(!accepted.includes(file.type)){notice(tx('仅支持 PNG、JPG、WebP 图片。','Choose a PNG, JPG or WebP.'),'error');return;}
  if(file.size>MAX_SIZE){notice(tx('图片超过 25MB，请先压缩后再导入。','This file exceeds 25 MB. Compress it first.'),'error');return;}
  notice(tx('正在本机读取图片…','Opening image on this device…'));
  let bitmap;
  try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
    if(requestId!==loadRequest)return;
    if(bitmap.width*bitmap.height>MAX_PIXELS){notice(tx('图片像素过大（最多 3000 万像素），请先缩小再处理。','Resize to 30 megapixels or fewer.'),'error');return;}
    if(!bitmap.width||!bitmap.height){notice(tx('无法读取此图片。','Cannot read this file.'),'error');return;}
    source.width=bitmap.width;source.height=bitmap.height;source.getContext('2d',{alpha:false}).drawImage(bitmap,0,0);resetImage(bitmap.width,bitmap.height,file.name.replace(/\.[^/.]+$/,''));
    notice(tx('图片已在本地打开。拖动鼠标或手指来添加实心遮挡框。','Opened locally. Drag to draw a solid mask.'),'success');
  }catch(err){if(requestId===loadRequest){notice(tx('无法打开这张图片，请重新选择 PNG、JPG 或 WebP。','Cannot open this image. Try a different PNG, JPG or WebP.'),'error');}}
  finally{if(bitmap)bitmap.close();fileInput.value='';}
}
fileInput.addEventListener('change',()=>openFile(fileInput.files?.[0]));
$('#emptyPick').addEventListener('click',()=>fileInput.click());
const drop=$('#dropZone');
for(const type of ['dragenter','dragover'])drop.addEventListener(type,event=>{event.preventDefault();drop.classList.add('dragging');$('#dropHint').hidden=false;});
for(const type of ['dragleave','drop'])drop.addEventListener(type,event=>{event.preventDefault();drop.classList.remove('dragging');$('#dropHint').hidden=true;});
drop.addEventListener('drop',e=>{
  const image=[...e.dataTransfer.files].find(f=>f.type.startsWith('image/'));
  if(image)openFile(image);
  else notice(tx('请拖入 PNG、JPG 或 WebP 图片。','Drop a PNG, JPG or WebP image.'),'error');
});
document.addEventListener('paste',event=>{const item=[...event.clipboardData?.items||[]].find(i=>i.type.startsWith('image/'));if(item){event.preventDefault();openFile(item.getAsFile());}});

// Generate demo with entirely fictional examples; no user's data is involved.
function openExample(){
  ++loadRequest;
  const d=document.createElement('canvas');d.width=960;d.height=610;const c=d.getContext('2d');
  c.fillStyle='#f4f6f4';c.fillRect(0,0,960,610);c.fillStyle='#fff';c.beginPath();c.roundRect(62,46,836,510,25);c.fill();
  c.fillStyle='#174b38';c.font='bold 28px Arial';c.fillText(tx('项目沟通记录 · 示例截图','Support ticket · sample'),105,109);
  c.fillStyle='#85978a';c.font='20px Arial';c.fillText(tx('这是虚构的演示数据，请在分享真实截图前检查每个细节。','Fictional data. Check every detail before sharing real screenshots.'),105,149);
  c.strokeStyle='#e9eee9';c.beginPath();c.moveTo(100,176);c.lineTo(858,176);c.stroke();
  const rows=[[tx('客户','Client'),tx('张同学','Sam Lee')],[tx('电话','Phone'),'13812345678'],[tx('邮箱','Email'),'demo@example.com'],[tx('工单','Ticket'),'FR-2026-0123'],[tx('访问令牌','Access code'),'DEMO-EXAMPLE-ONLY']];
  rows.forEach((row,i)=>{const y=225+i*62;c.fillStyle='#5a7063';c.font='22px Arial';c.fillText(row[0],111,y);c.fillStyle='#15271d';c.font='bold 22px Arial';c.fillText(row[1],270,y);});
  c.fillStyle='#f0f6ef';c.fillRect(105,510,747,1);
  c.fillStyle='#83978a';c.font='17px Arial';c.fillText(tx('演示数据均为虚构 · 拖框遮挡手机号、邮箱和密钥','Practice by covering the phone number, email and access code.'),107,538);
  source.width=d.width;source.height=d.height;source.getContext('2d',{alpha:false}).drawImage(d,0,0);resetImage(d.width,d.height,'freeredact-demo');
  notice(tx('已加载虚构示例图。试着遮挡手机号、邮箱和密钥。','Sample loaded. Try covering the phone number, email and access code.'),'success');
}
$('#demoBtn').addEventListener('click',openExample);


function exportCanvas(){
  const output=document.createElement('canvas');output.width=imageWidth;output.height=imageHeight;
  const out=output.getContext('2d',{alpha:false,willReadFrequently:true});out.drawImage(source,0,0);
  // Opaque masks overwrite the original pixels; no original image layer is retained.
  out.fillStyle='#15271d';
  for(const item of boxes){const b=boundBox(item,imageWidth,imageHeight,3);if(b.w>0&&b.h>0)out.fillRect(b.x,b.y,b.w,b.h);}
  return output;
}
async function exportBlob(){return new Promise((resolve,reject)=>exportCanvas().toBlob(blob=>blob?resolve(blob):reject(new Error(tx('浏览器无法生成 PNG','Cannot create a PNG in this browser.'))),'image/png'));}
async function runExport(copy=false){
  if(!hasImage()||busy)return;
  if(gesture){notice(tx('请先结束当前的遮挡操作，再导出。','Finish drawing before exporting.'),'error');return;}
  if(boxes.length===0){notice(tx('还没有添加任何遮挡框。请先遮挡需要保护的信息，再导出。','Add a mask before exporting.'),'error');return;}
  busy=true;updateControls();
  const exportVersion=imageVersion,exportEditVersion=editVersion;
  try{const blob=await exportBlob();
    if(exportVersion!==imageVersion){notice(tx('图片已更换，已取消旧截图的导出。','Image replaced. Previous export canceled.'),'error');return;}
    if(exportEditVersion!==editVersion){notice(tx('遮挡区域已更改，已取消旧截图的导出。','Masks changed. Previous export canceled.'),'error');return;}
    if(copy){if(!navigator.clipboard?.write||!window.ClipboardItem)throw new Error(tx('当前浏览器不支持复制 PNG，请使用下载按钮。','PNG copy is unavailable here. Use Save PNG.'));await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      if(exportVersion!==imageVersion||exportEditVersion!==editVersion){notice(tx('复制期间截图或遮挡已更改，剪贴板中可能是旧版本，请勿粘贴并重新复制。','The image changed. Your clipboard may be out of date. Copy the image again before pasting.'),'error');return;}
      notice(tx('安全图片已复制到剪贴板，请确认后再分享。','Image copied. Check it before sharing.'),'success');}
    else{const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='freeredact-safe.png';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);notice(tx('已生成全新的 PNG 图片。分享前请放大复查所有敏感区域。','PNG created. Zoom in to review before sharing.'),'success');}
  }catch(err){notice(err.message||tx('导出失败，请重试。','Export failed. Please try again.'),'error');}finally{busy=false;updateControls();}
}
$('#downloadBtn').addEventListener('click',()=>runExport(false));$('#copyBtn').addEventListener('click',()=>runExport(true));

function paintSuggestions(items){
  cleanupSuggestions();suggestions=items;
  const outer=document.createElement('div');outer.id='suggestions';outer.className='suggestions';
  const h=document.createElement('p');h.textContent=tx(`识别到 ${items.length} 个待确认区域（仅列类型，不展示原文）`,`Review ${items.length} suggestions. Only categories are shown.`);
  outer.append(h);
  items.forEach((item,i)=>{
    const row=document.createElement('div');row.className='region-row';
    const text=document.createElement('span');text.textContent=en ? ({'邮箱':'Email','手机号':'Phone','身份证号':'Identity number','令牌 / 密钥':'Token or key','IP 地址':'IP address','银行卡号':'Card number','敏感字段':'Sensitive field'})[item.category] : item.category;text.style.flex='1';
    const btn=document.createElement('button');btn.textContent=tx('遮挡','Mask');btn.style.fontSize='12px';btn.addEventListener('click',()=>{snapshot();boxes.push({x:item.x,y:item.y,w:item.w,h:item.h});selected=boxes.length-1;suggestions=suggestions.filter(x=>x!==item);paintSuggestions(suggestions);render();updateControls();notice(tx('已添加建议区域，请检查其覆盖范围。','Suggestion added. Check the edges.'),'success');});row.append(text,btn);outer.append(row);
  });
  if(items.length){const all=document.createElement('button');all.className='btn btn-outline';all.textContent=tx('确认并遮挡全部建议','Mask all suggestions');all.addEventListener('click',()=>{snapshot();boxes.push(...suggestions.map(({x,y,w,h})=>({x,y,w,h})));selected=-1;cleanupSuggestions();render();updateControls();notice(tx('已应用全部建议；自动识别可能漏检，仍需人工检查。','Suggestions applied. Check for missed details.'),'success');});outer.append(all);}
  $('.auto-block').append(outer);
}
$('#scanBtn').addEventListener('click',async()=>{
  if(!hasImage()||busy)return;
  if(typeof window.TextDetector!=='function'){
    notice(tx('当前浏览器没有本地文字识别接口，自动识别不可用。你仍可完整使用手动遮挡功能。','Local text detection is unavailable here. Draw masks manually.'),'error');return;
  }
  busy=true;updateControls();
  const scanVersion=imageVersion;
  notice(tx('正在尝试通过浏览器内置接口识别文字；图片不会上传…','Reading text with browser tools on this device…'));
  try{
    const detector=new window.TextDetector();const found=await detector.detect(source);
    if(scanVersion!==imageVersion)return;
    const candidates=suggestFromDetections(found,imageWidth,imageHeight);
    if(!candidates.length){cleanupSuggestions();notice(tx('没有发现明显的敏感文字。注意：识别可能漏检，请手动检查。','No matches. Check for missed details by hand.'));}
    else{paintSuggestions(candidates);notice(tx(`发现 ${candidates.length} 个候选区域，确认后才会加入遮挡。`,`Found ${candidates.length} suggestions. Confirm before applying.`));}
  }catch(err){if(scanVersion===imageVersion){console.error(err);notice(tx('本机文字识别失败，请使用手动遮挡。','Local detection failed. Draw masks manually.'),'error');}}
  finally{busy=false;updateControls();}
});
updateControls();


$('#changeBtn').addEventListener('click',()=>fileInput.click());
function sampleLabel() {
  const shown=$('#showSample').getAttribute('aria-pressed')==='true';
  $('.ticket').classList.toggle('unmasked',shown);
  $('#showSample span').textContent=shown?tx('重新遮挡','Mask sample'):tx('查看遮挡前','Reveal sample');
}
$('#showSample').addEventListener('click',e=>{
  const button=e.currentTarget;
  button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
  sampleLabel();
});
sampleLabel();
document.addEventListener('languagechanged',()=>{
  sampleLabel();
  updateControls();
  if(suggestions.length)paintSuggestions(suggestions);
  $('#status').textContent='';
  if(hasImage())$('#imageInfo').textContent=`${imageWidth} × ${imageHeight} px · PNG`;
});
$('#addMask').addEventListener('click',()=>{
  if(!hasImage()||gesture)return;
  snapshot();
  boxes.push(boundBox({x:imageWidth*.35,y:imageHeight*.45,w:imageWidth*.3,h:imageHeight*.1},imageWidth,imageHeight));
  selected=boxes.length-1;
  render();
  updateControls();
  canvas.focus();
  notice(tx('方向键移动，Shift 加方向键调大小。','Use arrows to move. Shift + arrows resize.'));
});
canvas.addEventListener('keydown',e=>{
  if(gesture||selected<0||!e.key.startsWith('Arrow'))return;
  e.preventDefault();
  const step=e.altKey?1:Math.max(1,Math.round(imageWidth/150));
  const dx=step*((e.key==='ArrowRight')-(e.key==='ArrowLeft'));
  const dy=step*((e.key==='ArrowDown')-(e.key==='ArrowUp'));
  snapshot();
  const b=boxes[selected];
  if(e.shiftKey) {
    b.w=Math.min(imageWidth-b.x,Math.max(1,b.w+dx));
    b.h=Math.min(imageHeight-b.y,Math.max(1,b.h+dy));
  } else {
    b.x=Math.max(0,Math.min(imageWidth-b.w,b.x+dx));
    b.y=Math.max(0,Math.min(imageHeight-b.h,b.y+dy));
  }
  render(); updateControls();
  notice(`x ${b.x}, y ${b.y} · ${b.w} × ${b.h} px`);
});

// Review the exact flattened export. Never expose the source under a toggle.
const review=$('#review');
$('#proofBtn').addEventListener('click',()=>{
  if(!boxes.length||gesture)return;
  $('.scroll').replaceChildren(exportCanvas());
  $('.scroll').classList.remove('zoom');
  $('#reviewZoom').textContent='200%';
  review.showModal();
  $('.scroll').scrollTo(0,0);
});
$('#reviewZoom').addEventListener('click',()=>{
  $('#reviewZoom').textContent=$('.scroll').classList.toggle('zoom')?'100%':'200%';
});
$('#reviewClose').addEventListener('click',()=>review.close());
review.addEventListener('close',()=>$('.scroll').replaceChildren());
