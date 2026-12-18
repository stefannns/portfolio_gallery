// Typeset in the DOM so the water lettering keeps the same line breaks,
// keyboard navigation and accessible names as the plain HTML headings.
import * as T from 'three';
import {waterField} from './water-field.js?v=tide-1';
export const titleSelector='.pond-hero h1,#portfolio .work-heading,#portfolio .work-copy h3,#portfolio .resume-head h2,#portfolio .resume-columns h3';
export const titleSlots=12;

export function titleInk(water,{hero=true}={}){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1;
  let texture=new T.CanvasTexture(canvas);
  texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
  const boxes=Array.from({length:titleSlots},()=>new T.Vector4());
  const uvs=boxes.map(()=>new T.Vector4());
  const targets=boxes.map(()=>new T.Vector4());
  const uniforms={ripples:water.ripples,extent:water.extent,still:water.still,tm:water.tm,travel:{value:0},viewport:{value:new T.Vector2()},titleBoxes:{value:boxes},titleUVs:{value:uvs},titleMap:{value:texture},tileBoxes:{value:targets}};
  const plain=matchMedia('(prefers-reduced-motion:reduce), (forced-colors:active), (prefers-contrast:more), (prefers-reduced-transparency:reduce)');
  const headings=new Map(),visible=new Set(),painted=new Set();
  let dirty=true,renderer=null,failed=false;
  const scene=new T.Scene(),camera=new T.Camera(),geometry=new T.InstancedBufferGeometry();
  const quad=new T.PlaneGeometry(1,1);geometry.setIndex(quad.index);geometry.setAttribute('position',quad.getAttribute('position'));
  const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,uniforms,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:`precision highp float;
      in vec3 position;uniform vec4 titleBoxes[${titleSlots}],tileBoxes[${titleSlots}];out vec2 screen;flat out int line;
      void main(){line=gl_InstanceID;vec4 b=titleBoxes[line];screen=b.xy+(position.xy*vec2(1.,-1.)+.5)*b.zw;
        vec4 tile=tileBoxes[line];vec2 outUV=tile.xy+(position.xy*vec2(1.,-1.)+.5)*tile.zw;
        gl_Position=vec4(outUV*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);}`,
    fragmentShader:`precision highp float;
      in vec2 screen;flat in int line;out vec4 outputColor;
      uniform float travel,tm,still;uniform vec2 extent,viewport;uniform vec4 ripples[12],titleBoxes[${titleSlots}],titleUVs[${titleSlots}];uniform sampler2D titleMap;
      float ink(vec2 at,vec4 b,vec4 a){
        vec2 local=(at-b.xy)/b.zw;
        if(any(lessThan(local,vec2(0.)))||any(greaterThan(local,vec2(1.))))return 0.;
        vec2 uv=a.xy+local*a.zw;return texture(titleMap,vec2(uv.x,1.-uv.y)).a;
      }
      void main(){
        float t=tm;vec2 p=(screen*2.-1.)*extent+vec2(0.,travel);
        ${waterField}
        vec2 at=screen+clamp((slope*.12+push)/(2.*extent),-5./viewport,5./viewport);
        vec4 b=titleBoxes[line],a=titleUVs[line];float glyph=ink(at,b,a);
        vec2 px=1./viewport;
        float shadow=.44*ink(at-vec2(.2,1.2)*px,b,a)+.17*ink(at-vec2(-1.1,1.9)*px,b,a);
        float alpha=glyph+shadow*(1.-glyph);if(alpha<.003)discard;
        vec3 cream=mix(vec3(.91,.94,.85),vec3(1.,.99,.90),clamp(.52+dot(slope+push,vec2(-2.,3.)),0.,1.));
        outputColor=vec4(mix(vec3(.035,.13,.14),cream,glyph/alpha),alpha);
      }`});
  const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;scene.add(mesh);
  function init(){
    try{renderer=new T.WebGLRenderer({alpha:true,antialias:false,depth:false,stencil:false,powerPreference:'low-power'});}
    catch{failed=true;return false;}
    // One offscreen draw for all visible lines. Only the ripple pixels cross
    // into the document; position and clipping are always owned by the DOM.
    renderer.setClearColor(0,0);renderer.setPixelRatio(1);
    renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();failed=true;restore();});
    renderer.domElement.addEventListener('webglcontextrestored',()=>{failed=false;dirty=true;});
    return true;
  }
  function restore(){for(const el of painted)el.classList.remove('pond-ink');painted.clear();}
  const sizes=new ResizeObserver(entries=>{
    for(const entry of entries){entry.target.classList.remove('pond-ink');painted.delete(entry.target);}
    dirty=true;
  });
  const visibility=new IntersectionObserver(entries=>{
    for(const e of entries){if(e.isIntersecting)visible.add(e.target);else visible.delete(e.target);}
  },{rootMargin:'120px'});
  function scan(){
    for(const el of document.querySelectorAll(titleSelector)){
      if(headings.has(el)||(!hero&&el.matches('.pond-hero h1')))continue;
      headings.set(el,[]);sizes.observe(el);visibility.observe(el);dirty=true;
    }
  }
  scan();
  new MutationObserver(changes=>{
    if(changes.some(m=>[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches(titleSelector)||n.querySelector(titleSelector)))))scan();
  }).observe(document.getElementById('portfolio'),{subtree:true,childList:true});
  document.fonts.ready.then(()=>{dirty=true;});
  document.fonts.addEventListener('loadingdone',()=>{dirty=true;});
  plain.addEventListener('change',()=>{restore();dirty=true;});
  function rebuild(){
    dirty=false;restore();
    for(const lines of headings.values())for(const l of lines)l.tile?.remove();
    const scale=Math.min(2,Math.max(1.5,devicePixelRatio||1)),width=2048,pad=9,items=[];
    let x=0,y=0,rowH=0;
    for(const el of headings.keys()){
      const host=el.getBoundingClientRect(),node=el.firstChild,lines=[];
      headings.set(el,lines);
      if(!host.width||!host.height||node?.nodeType!==3)continue;
      const css=getComputedStyle(el),range=document.createRange();
      const font=css.fontStyle+' '+css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
      for(const word of node.data.matchAll(/\S+/g)){
        range.setStart(node,word.index);range.setEnd(node,word.index+word[0].length);
        const r=range.getBoundingClientRect(),last=lines.at(-1);
        if(last&&Math.abs(last.top-(r.top-host.top))<1){
          last.text=node.data.slice(last.start,word.index+word[0].length);last.width=r.right-host.left-last.left;
        }else lines.push({start:word.index,text:word[0],left:r.left-host.left,top:r.top-host.top,width:r.width,height:r.height,font,spacing:css.letterSpacing});
      }
      for(const l of lines){
        l.w=Math.ceil((l.width+2*pad)*scale);l.h=Math.ceil((l.height+2*pad)*scale);
        if(x+l.w>width){x=0;y+=rowH;rowH=0;}
        l.ax=x;l.ay=y;l.scale=scale;l.pad=pad;x+=l.w;rowH=Math.max(rowH,l.h);items.push(l);
      }
    }
    canvas.width=width;canvas.height=Math.max(1,y+rowH);
    const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle='#fff';
    for(const l of items){
      ctx.font=l.font;ctx.letterSpacing=l.spacing==='normal'?'0px':l.spacing;
      const m=ctx.measureText(l.text),ascent=m.fontBoundingBoxAscent??parseFloat(l.height)*.77,descent=m.fontBoundingBoxDescent??l.height*.23;
      ctx.fillText(l.text,l.ax/scale+pad,l.ay/scale+pad+(l.height+ascent-descent)/2);
    }
    // WebGL textures cannot be resized after the first upload.
    texture.dispose();texture=new T.CanvasTexture(canvas);texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;uniforms.titleMap.value=texture;
  }
  // Keep the distorted glyphs in the heading's own scroll and stacking
  // context. Even a missed GPU frame can only freeze a ripple in the letters.
  function mount(el,l){
    const tile=document.createElement('canvas');tile.className='pond-ink-line';
    tile.setAttribute('aria-hidden','true');tile.width=l.w;tile.height=l.h;
    Object.assign(tile.style,{left:(l.left-l.pad)+'px',top:(l.top-l.pad)+'px',
      width:l.w/l.scale+'px',height:l.h/l.scale+'px'});
    l.ctx=tile.getContext('2d',{alpha:true});if(!l.ctx)return false;
    l.ctx.globalCompositeOperation='copy';el.append(tile);l.tile=tile;return true;
  }
  let stageW=0,stageH=0;
  function place(bounds,pane,travel){
    if(plain.matches||failed){if(painted.size)restore();return;}
    if(dirty)rebuild();
    const w=bounds.width,h=bounds.height,now=new Set(),jobs=[];let wide=0,tall=0;
    if(!w||!h)return;
    for(const el of visible){
      const r=el.getBoundingClientRect(),lines=headings.get(el);
      if(!r.height||r.bottom<Math.max(bounds.top,pane.top)||r.top>Math.min(bounds.bottom,pane.bottom)||!lines?.length||jobs.length+lines.length>titleSlots)continue;
      if(lines.some(l=>!l.tile&&!mount(el,l)))continue;
      for(const l of lines){
        const n=jobs.length;
        boxes[n].set((r.left-bounds.left+l.left-l.pad)/w,(r.top-bounds.top+l.top-l.pad)/h,l.w/l.scale/w,l.h/l.scale/h);
        uvs[n].set(l.ax/canvas.width,l.ay/canvas.height,l.w/canvas.width,l.h/canvas.height);
        jobs.push({l,y:tall});wide=Math.max(wide,l.w);tall+=l.h;
      }
      now.add(el);
    }
    if(!jobs.length){if(painted.size)restore();return;}
    if(!renderer&&!init())return;
    if(wide>stageW||tall>stageH){
      stageW=Math.max(stageW,Math.ceil(wide/64)*64);stageH=Math.max(stageH,Math.ceil(tall/64)*64);
      renderer.setSize(stageW,stageH,false);
    }
    for(let i=0;i<jobs.length;i++){const {l,y}=jobs[i];targets[i].set(0,y/stageH,l.w/stageW,l.h/stageH);}
    uniforms.viewport.value.set(w,h);uniforms.travel.value=travel;geometry.instanceCount=jobs.length;
    renderer.render(scene,camera);
    for(const {l,y} of jobs)l.ctx.drawImage(renderer.domElement,0,y,l.w,l.h,0,0,l.w,l.h);
    for(const el of now)if(!painted.has(el))el.classList.add('pond-ink');
    for(const el of painted)if(!now.has(el))el.classList.remove('pond-ink');
    painted.clear();for(const el of now)painted.add(el);
  }
  function warm(){
    if(plain.matches||failed||renderer||document.hidden||!init())return;
    // Use the real first heading at its normal pixel density. This also pays
    // the initial shader and canvas-copy costs before the camera starts moving.
    if(dirty)rebuild();
    const line=headings.get(document.getElementById('work-heading'))?.[0];
    if(!line)return;
    stageW=Math.ceil(line.w/64)*64;stageH=Math.ceil(line.h/64)*64;
    renderer.setSize(stageW,stageH,false);
    geometry.instanceCount=1;
    uniforms.viewport.value.set(innerWidth,innerHeight);
    boxes[0].set(0,1,line.w/line.scale/innerWidth,line.h/line.scale/innerHeight);
    targets[0].set(0,0,line.w/stageW,line.h/stageH);
    uvs[0].set(line.ax/canvas.width,line.ay/canvas.height,line.w/canvas.width,line.h/canvas.height);
    renderer.render(scene,camera);
    if(!line.tile&&mount(document.getElementById('work-heading'),line)){
      line.ctx.drawImage(renderer.domElement,0,0);
    }
  }
  return {place,restore,plain,warm};
}
