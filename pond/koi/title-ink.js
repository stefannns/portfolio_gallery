// Typeset in the DOM so the water lettering keeps the same line breaks,
// keyboard navigation and accessible names as the plain HTML headings.
import * as T from 'three';
import {waterField} from './water-field.js';
export const titleSelector='#portfolio .work-heading,#portfolio .work-copy h3,#portfolio .resume-head h2,#portfolio .resume-columns h3';
export const titleSlots=12;

export function titleInk(water){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1;
  let texture=new T.CanvasTexture(canvas);
  texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
  const boxes=Array.from({length:titleSlots},()=>new T.Vector4());
  const uvs=boxes.map(()=>new T.Vector4());
  const uniforms={ripples:water.ripples,extent:water.extent,still:water.still,tm:water.tm,travel:{value:0},viewport:{value:new T.Vector2()},titleCount:{value:0},titleBoxes:{value:boxes},titleUVs:{value:uvs},titleMap:{value:texture},titleClip:{value:new T.Vector4(0,0,1,1)}};
  const plain=matchMedia('(prefers-reduced-motion:reduce), (forced-colors:active), (prefers-contrast:more), (prefers-reduced-transparency:reduce)');
  const headings=new Map(),visible=new Set(),painted=new Set();
  let dirty=true,renderer=null,failed=false;
  const scene=new T.Scene(),camera=new T.Camera(),geometry=new T.InstancedBufferGeometry();
  const quad=new T.PlaneGeometry(1,1);geometry.setIndex(quad.index);geometry.setAttribute('position',quad.getAttribute('position'));
  const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,uniforms,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:`precision highp float;
      in vec3 position;uniform vec4 titleBoxes[${titleSlots}];out vec2 screen;flat out int line;
      void main(){line=gl_InstanceID;vec4 b=titleBoxes[line];screen=b.xy+(position.xy*vec2(1.,-1.)+.5)*b.zw;
        gl_Position=vec4(screen*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);}`,
    fragmentShader:`precision highp float;
      in vec2 screen;flat in int line;out vec4 outputColor;
      uniform float travel,tm,still;uniform vec2 extent,viewport;uniform vec4 ripples[12],titleClip,titleBoxes[${titleSlots}],titleUVs[${titleSlots}];uniform sampler2D titleMap;
      float ink(vec2 at,vec4 b,vec4 a){
        vec2 local=(at-b.xy)/b.zw;
        if(any(lessThan(local,vec2(0.)))||any(greaterThan(local,vec2(1.))))return 0.;
        vec2 uv=a.xy+local*a.zw;return texture(titleMap,vec2(uv.x,1.-uv.y)).a;
      }
      void main(){
        if(any(lessThan(screen,titleClip.xy))||any(greaterThan(screen,titleClip.zw)))discard;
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
    renderer.setClearColor(0,0);renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.75));
    renderer.domElement.className='pond-title-surface';renderer.domElement.setAttribute('aria-hidden','true');
    document.body.append(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost',()=>{failed=true;restore();});
    renderer.domElement.addEventListener('webglcontextrestored',()=>{failed=false;dirty=true;});
    return true;
  }
  function restore(){for(const el of painted)el.classList.remove('pond-ink');painted.clear();uniforms.titleCount.value=0;if(renderer)renderer.domElement.hidden=true;}
  const sizes=new ResizeObserver(()=>{dirty=true;});
  const visibility=new IntersectionObserver(entries=>{
    for(const e of entries){if(e.isIntersecting)visible.add(e.target);else visible.delete(e.target);}
  },{rootMargin:'120px'});
  function scan(){
    for(const el of document.querySelectorAll(titleSelector)){
      if(headings.has(el))continue;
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
    dirty=false;
    const scale=Math.min(2,Math.max(1.5,devicePixelRatio||1)),width=1024,pad=9,items=[];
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
  function place(bounds,pane,travel){
    if(plain.matches||failed){if(painted.size)restore();return;}
    if(dirty)rebuild();
    const w=bounds.width,h=bounds.height,now=new Set();let n=0;
    uniforms.titleClip.value.set((pane.left-bounds.left)/w,Math.max(0,(pane.top-bounds.top)/h),(pane.right-bounds.left)/w,Math.min(1,(pane.bottom-bounds.top)/h));
    for(const el of visible){
      const r=el.getBoundingClientRect(),lines=headings.get(el);
      if(!r.height||r.bottom<Math.max(bounds.top,pane.top)||r.top>Math.min(bounds.bottom,pane.bottom)||!lines?.length||n+lines.length>titleSlots)continue;
      for(const l of lines){
        boxes[n].set((r.left-bounds.left+l.left-l.pad)/w,(r.top-bounds.top+l.top-l.pad)/h,l.w/l.scale/w,l.h/l.scale/h);
        uvs[n++].set(l.ax/canvas.width,l.ay/canvas.height,l.w/canvas.width,l.h/canvas.height);
      }
      now.add(el);
    }
    if(!n){if(painted.size)restore();return;}
    if(!renderer&&!init())return;
    renderer.domElement.hidden=false;
    if(w!==uniforms.viewport.value.x||h!==uniforms.viewport.value.y){
      renderer.setSize(w,h,false);uniforms.viewport.value.set(w,h);
    }
    uniforms.travel.value=travel;geometry.instanceCount=n;renderer.render(scene,camera);
    for(const el of now)if(!painted.has(el))el.classList.add('pond-ink');
    for(const el of painted)if(!now.has(el))el.classList.remove('pond-ink');
    painted.clear();for(const el of now)painted.add(el);
    uniforms.titleCount.value=n;
  }
  return {uniforms,place,restore,plain};
}
