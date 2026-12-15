/* Runs inside the opaque-origin render frame. */
(() => {
 const vertexGL='#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID << 1) & 2,gl_VertexID & 2);gl_Position=vec4(p*2.0-1.0,0.,1.);}';
 const vertexGPU='@vertex fn fullscreen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=vec2f(f32((i<<1u)&2u),f32(i&2u));return vec4f(p*2.-1.,0.,1.);}';
 const slots=[0,1,2,3];
 const dateUniform=()=>{const date=new Date();return [date.getFullYear(),date.getMonth()+1,date.getDate(),(date.getHours()*60+date.getMinutes())*60+date.getSeconds()+date.getMilliseconds()/1000];};
 const sizeFor=(canvas,scale)=>[Math.max(1,Math.round(canvas.width*scale)),Math.max(1,Math.round(canvas.height*scale))];
 const channelKind=ch=>ch?.type||'none';
 const keyCodes={Space:32,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Backspace:8,Tab:9,Enter:13,ShiftLeft:16,ShiftRight:16,ControlLeft:17,ControlRight:17,Escape:27};

 function inputs(canvas,input){
  const keyboard=new Uint8Array(256*3),mouse=[0,0,0,0];
  const point=()=>[(input.pointer.x+1)*canvas.width/2,(input.pointer.y+1)*canvas.height/2];
  canvas.addEventListener('pointerdown',()=>{const [x,y]=point();mouse[2]=x;mouse[3]=y;});
  const release=()=>{mouse[2]=-Math.abs(mouse[2]);mouse[3]=-Math.abs(mouse[3]);};
  canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);
  function key(e,down){
   const code=keyCodes[e.code]??e.keyCode;
   if(!Number.isInteger(code)||code<0||code>255)return;
   keyboard[code]=down?255:0;
   if(down&&!e.repeat){keyboard[code+256]=255;keyboard[code+512]^=255;}
  }
  addEventListener('keydown',e=>key(e,true));
  addEventListener('keyup',e=>key(e,false));
  addEventListener('blur',()=>{keyboard.fill(0,0,512);release();});
  return {keyboard,mouse:()=>{if(input.pointer.down){const [x,y]=point();mouse[0]=x;mouse[1]=y;}return mouse;}};
 }

 const emptyCpp=()=>[0,0,0,0];
 async function cppUniforms(binary){
  if(!binary)return null;
  const workerCode="let uniform;\nself.onmessage=async({data})=>{\n try{\n  if(data instanceof ArrayBuffer){\n   const {instance}=await WebAssembly.instantiate(data,{});\n   instance.exports.__wasm_call_ctors?.();\n   uniform=instance.exports.wenshu_uniform;\n   if(typeof uniform!=='function')throw Error('缺少 wenshu_uniform 导出');\n   postMessage('ready');\n  }else postMessage([0,1,2,3].map(index=>uniform(index,data.time,data.frame)));\n }catch(error){postMessage({error:error.message});}\n};";
  const url=URL.createObjectURL(new Blob([workerCode],{type:'text/javascript'}));
  const worker=new Worker(url);URL.revokeObjectURL(url);
  const request=(message,transfer,timeout)=>new Promise((resolve,reject)=>{
   const fail=error=>{clearTimeout(timer);worker.terminate();reject(error);};
   const timer=setTimeout(()=>fail(Error('C++ 每帧计算超时')),timeout);
   worker.onerror=event=>fail(Error(event.message||'C++ 运行窗口失败'));
   worker.onmessage=({data})=>{
    if(data?.error){fail(Error(data.error));return;}
    clearTimeout(timer);resolve(data);
   };
   worker.postMessage(message,transfer);
  });
  await request(binary,[binary],4000);
  return async frame=>(await request({frame:frame.frame,time:frame.time},[],2000)).map(value=>Number.isFinite(value)?value:0);
 }

 function animation(draw,state,cpp,{onError,onFrame}){
  let start,previous,frame=0;
  async function tick(now){
   start??=now;
   const data={time:(now-start)/1000,delta:previous===undefined?0:(now-previous)/1000,frame:frame++,mouse:state.mouse(),date:dateUniform()};
   try{
    draw(data,cpp?await cpp(data):emptyCpp());
    onFrame(performance.now());
   }catch(error){onError(error);return;}
   state.keyboard.fill(0,256,512);previous=now;
   requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
 }
 const mediaURL=source=>source instanceof Blob?URL.createObjectURL(source):source;
 function loadTexture(source){
  if(!(source instanceof Blob)&&!/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(source))throw Error('纹理需要有效的内嵌图像数据');
  const url=mediaURL(source);
  return new Promise((resolve,reject)=>{
   const image=new Image();
   const done=callback=>()=>{if(source instanceof Blob)URL.revokeObjectURL(url);callback();};
   image.onload=done(()=>resolve(image));image.onerror=done(()=>reject(Error('纹理解码失败')));image.src=url;
  });
 }
 function mediaBytes(source){
  if(source instanceof Blob)return source.arrayBuffer();
  const code=source.slice(source.indexOf(',')+1);
  return Uint8Array.from(atob(code),char=>char.charCodeAt(0)).buffer;
 }
 async function loadVolume(source){
  const binary=await mediaBytes(source);
  if(binary.byteLength<21)throw Error('ShaderToy 体纹理缺少数据');
  const view=new DataView(binary),width=view.getUint32(4,true),height=view.getUint32(8,true),depth=view.getUint32(12,true),components=view.getUint32(16,true);
  if(![width,height,depth].every(n=>n>=1&&n<=512)||components<1||components>4||
   binary.byteLength!==20+width*height*depth*components)throw Error('ShaderToy 体纹理尺寸或格式无效');
  return {width,height,depth,components,bytes:new Uint8Array(binary,20)};
 }
 async function loadVideo(source){
  const video=document.createElement('video');video.muted=true;video.loop=true;video.playsInline=true;
  const file=source instanceof Blob?source:new Blob([await mediaBytes(source)],{type:source.slice(5,source.indexOf(';'))});
  video.src=URL.createObjectURL(file);video.load();
  return new Promise((resolve,reject)=>{
   video.addEventListener('loadeddata',()=>{void video.play().catch(()=>{});resolve(video);},{once:true});
   video.addEventListener('error',()=>reject(Error('视频通道无法解码'+(video.error?.message?'：'+video.error.message:''))),{once:true});
  });
 }
 function audioPlayer(required){
  if(!required)return null;
  const Audio=window.AudioContext??window.webkitAudioContext;
  if(!Audio)throw Error('当前浏览器无法创建 ShaderToy 音频');
  const context=new Audio({sampleRate:44100});
  const button=document.createElement('button');
  button.type='button';button.textContent='启用声音';button.className='shader-audio-toggle';
  document.body.append(button);
  const music=[];
  let nextTime=0,sample=0;
  button.addEventListener('click',async()=>{
   if(context.state==='running'){await context.suspend();button.textContent='启用声音';return;}
   await context.resume();button.textContent='静音';
   for(const track of music)if(track.start===undefined){track.source.start();track.start=context.currentTime;}
  });
  return {
   sampleRate:context.sampleRate,
   async addMusic(src){
    const decoded=await context.decodeAudioData(await mediaBytes(src)),source=context.createBufferSource();
    source.buffer=decoded;source.loop=true;
    const analyser=context.createAnalyser();analyser.fftSize=1024;analyser.smoothingTimeConstant=.8;
    source.connect(analyser);analyser.connect(context.destination);
    const track={source,analyser,bytes:new Uint8Array(1024)};
    music.push(track);return track;
   },
   data(track){
    track.analyser.getByteFrequencyData(track.bytes.subarray(0,512));track.analyser.getByteTimeDomainData(track.bytes.subarray(512));
    const time=track.start!==undefined?(context.currentTime-track.start)%track.source.buffer.duration:0;
    return {time,bytes:track.bytes};
   },
   next(){
    if(context.state!=='running'||nextTime>context.currentTime+.14)return null;
    nextTime=Math.max(nextTime,context.currentTime+.045);
    return sample;
   },
   schedule(bytes){
    const count=bytes.length/4,buffer=context.createBuffer(2,count,context.sampleRate);
    const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
    for(let i=0;i<count;i++){left[i]=(bytes[4*i]+256*bytes[4*i+1])/32767.5-1;right[i]=(bytes[4*i+2]+256*bytes[4*i+3])/32767.5-1;}
    const node=context.createBufferSource();node.buffer=buffer;node.connect(context.destination);node.start(nextTime);
    nextTime+=count/context.sampleRate;sample+=count;
   },
  };
 }
 function channelDimension(model,channel){
  if(channel?.type==='cubemap'||channel?.type==='buffer'&&model.passes.some(pass=>pass.name===channel.pass&&pass.kind==='cube'))return 'cube';
  return channel?.type==='volume'?'volume':'2d';
 }
 function validateTypes(model,supported,passKinds=['image']){
  for(const pass of model.passes){
   if(!passKinds.includes(pass.kind))throw Error('此运行后端暂不支持 '+pass.kind+' Pass：'+pass.name);
   for(const channel of pass.channels)if(channel&&!supported.includes(channel.type)){
    throw Error('此运行后端暂不支持 '+channel.type+' 通道：'+pass.name);
   }
  }
 }
 function fragmentGL(model,pass){
  const source=[model.common,pass.source].filter(Boolean).join('\n');
  if(model.language==='glsl'&&pass.kind==='image'&&!/\bmainImage\s*\(/.test(source)){
   if(pass.entry!=='main')throw Error('GLSL ES 使用 main 作为入口：'+pass.name);
   return /^[ \t]*#version\b/m.test(source)?source:'#version 300 es\nprecision highp float;precision highp int;\n'+source;
  }
  const extensions=[];
  const shader=source.replace(/^[ \t]*#version[^\r\n]*/gm,'').replace(/^[ \t]*#extension[^\r\n]*/gm,line=>{extensions.push(line);return '';});
  const declarations=shader.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'').match(/\buniform\s+[^;{}]+;/g)??[];
  const uniforms=(type,names)=>names.filter(name=>{
   const word=new RegExp('\\b'+name.split('[')[0]+'\\b');
   return !declarations.some(declaration=>word.test(declaration));
  }).map(name=>'uniform '+type+' '+name+';\n').join('');
  const samplers=slots.map(i=>uniforms('highp '+({cube:'samplerCube',volume:'sampler3D','2d':'sampler2D'})[channelDimension(model,pass.channels[i])],['iChannel'+i])).join('');
  const cubeMain=`
uniform int wenshuFace;
void main(){
 vec2 p=gl_FragCoord.xy,q=p/iResolution.xy*2.-1.;
 vec3 rayDirection=wenshuFace==0?vec3(1.,-q.y,-q.x):wenshuFace==1?vec3(-1.,-q.y,q.x):
 wenshuFace==2?vec3(q.x,1.,q.y):wenshuFace==3?vec3(q.x,-1.,-q.y):
 wenshuFace==4?vec3(q.x,-q.y,1.):vec3(-q.x,-q.y,-1.);
 mainCubemap(wenshuColor,p,vec3(0.),normalize(rayDirection));
}`;
  const soundMain=`
uniform int wenshuSampleOffset;
void main(){
 int sampleIndex=wenshuSampleOffset+int(gl_FragCoord.y)*512+int(gl_FragCoord.x);
 vec2 value=clamp(mainSound(sampleIndex,float(sampleIndex)/iSampleRate),-1.,1.);
 vec2 parts=floor(.5+(value*.5+.5)*65535.);
 wenshuColor=vec4(mod(parts.x,256.),floor(parts.x/256.),mod(parts.y,256.),floor(parts.y/256.))/255.;
}`;
  const wrapper=pass.kind==='cube'?cubeMain:pass.kind==='sound'?soundMain:'\nvoid main(){mainImage(wenshuColor,gl_FragCoord.xy);}';
  return '#version 300 es\n'+(extensions.length?extensions.join('\n')+'\n':'')+'precision highp float;precision highp int;\n'+
   uniforms('vec3',['iResolution','iChannelResolution[4]'])+
   uniforms('float',['iTime','iTimeDelta','iFrameRate','iSampleRate','iChannelTime[4]'])+
   uniforms('int',['iFrame'])+uniforms('vec4',['iMouse','iDate','iCpp'])+samplers+
   '\nout vec4 wenshuColor;\n#line 1\n'+shader+wrapper;
 }
 function createProgram(gl,vertex,fragment,name){
  const compile=(kind,source)=>{
   const shader=gl.createShader(kind);gl.shaderSource(shader,source);gl.compileShader(shader);
   if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const report=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw Error(name+'：'+report);}
   return shader;
  };
  const vs=compile(gl.VERTEX_SHADER,vertex),fs=compile(gl.FRAGMENT_SHADER,fragment),program=gl.createProgram();
  gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(name+'：'+gl.getProgramInfoLog(program));
  return program;
 }
 async function runGL(model,canvas,input,live,callbacks){
  validateTypes(model,['buffer','texture','keyboard','cubemap','volume','video','music','mic','webcam'],['image','cube','sound']);
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false});
  if(!gl)throw Error('当前浏览器无法创建 WebGL 2 上下文');
  const state=inputs(canvas,input),cpp=await cppUniforms(model.cppBinary);
  const audio=audioPlayer(model.passes.some(pass=>pass.kind==='sound'||pass.channels.some(ch=>ch?.type==='music')));
  const float=!!gl.getExtension('EXT_color_buffer_float');
  const linearFloat=!!gl.getExtension('OES_texture_float_linear');
  let bufferWidth=0,bufferHeight=0;
  const keyboard=gl.createTexture(),empty=gl.createTexture(),staticMedia=new Map(),buffers=new Map(),samplers=new Map();
  gl.bindTexture(gl.TEXTURE_2D,keyboard);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,3,0,gl.RED,gl.UNSIGNED_BYTE,null);
  gl.bindTexture(gl.TEXTURE_2D,empty);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));
  const uploads=model.passes.flatMap(pass=>pass.channels).filter(ch=>['texture','cubemap','volume','video','music','mic','webcam'].includes(ch?.type));
  for(const channel of uploads){
   const texture=gl.createTexture(),surface={texture,target:gl.TEXTURE_2D,width:0,height:0,depth:1,mips:false};
   staticMedia.set(channel,surface);
   if(channel.type==='volume'){
    const {width,height,depth,components,bytes}=await loadVolume(channel.src);
    if(channel.flip){
     const row=width*components,temp=new Uint8Array(row);
     for(let slice=0;slice<depth;slice++)for(let y=0;y<Math.floor(height/2);y++){
      const a=(slice*height+y)*row,b=(slice*height+height-1-y)*row;
      temp.set(bytes.subarray(a,a+row));bytes.copyWithin(a,b,b+row);bytes.set(temp,b);
     }
    }
    const internal=[gl.R8,gl.RG8,gl.RGB8,gl.RGBA8][components-1],format=[gl.RED,gl.RG,gl.RGB,gl.RGBA][components-1];
    Object.assign(surface,{target:gl.TEXTURE_3D,width,height,depth,mips:true});
    gl.bindTexture(surface.target,texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.texImage3D(surface.target,0,internal,width,height,depth,0,format,gl.UNSIGNED_BYTE,bytes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
    gl.generateMipmap(surface.target);
    continue;
   }
   if(channel.type==='webcam'){
    gl.bindTexture(surface.target,texture);gl.texImage2D(surface.target,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    continue;
   }
   if(channel.type==='mic'){
    Object.assign(surface,{width:512,height:2,time:0});
    gl.bindTexture(surface.target,texture);gl.texImage2D(surface.target,0,gl.R8,512,2,0,gl.RED,gl.UNSIGNED_BYTE,null);
    continue;
   }
   if(channel.type==='music'){
    const track=await audio.addMusic(channel.src);
    Object.assign(surface,{track,width:512,height:2,time:0});
    gl.bindTexture(surface.target,texture);gl.texImage2D(surface.target,0,gl.R8,512,2,0,gl.RED,gl.UNSIGNED_BYTE,null);
    continue;
   }
   if(channel.type==='video'){
    const video=await loadVideo(channel.src);
    Object.assign(surface,{video,width:video.videoWidth,height:video.videoHeight,time:-1});
    continue;
   }
   const images=await Promise.all((channel.type==='cubemap'?channel.faces:[channel.src]).map(loadTexture));
   const {naturalWidth:width,naturalHeight:height}=images[0];
   if(channel.type==='cubemap'&&(width!==height||images.some(img=>img.naturalWidth!==width||img.naturalHeight!==height)))throw Error('立方纹理的六个面须为同尺寸的正方形');
   Object.assign(surface,{target:channel.type==='cubemap'?gl.TEXTURE_CUBE_MAP:gl.TEXTURE_2D,width,height,mips:true});
   gl.bindTexture(surface.target,texture);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,channel.flip);
   for(const [face,image] of images.entries())gl.texImage2D(images.length===6?gl.TEXTURE_CUBE_MAP_POSITIVE_X+face:gl.TEXTURE_2D,0,channel.srgb?gl.SRGB8_ALPHA8:gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
   gl.generateMipmap(surface.target);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  }
  function refreshMedia(channel,surface){
   if(channel.type==='mic'||channel.type==='webcam'){
    const captured=live[channel.type];
    if(!captured){
     if(surface.time===undefined)return;
     surface.time=undefined;gl.bindTexture(surface.target,surface.texture);
     const mic=channel.type==='mic';
     surface.width=mic?512:0;surface.height=mic?2:0;
     gl.texImage2D(surface.target,0,mic?gl.R8:gl.RGBA8,mic?512:1,mic?2:1,0,mic?gl.RED:gl.RGBA,gl.UNSIGNED_BYTE,null);
     return;
    }
    if(captured.time===surface.time)return;
    surface.time=captured.time;gl.bindTexture(surface.target,surface.texture);
    if(channel.type==='mic'){gl.texSubImage2D(surface.target,0,0,0,512,2,gl.RED,gl.UNSIGNED_BYTE,captured.bytes);return;}
    const {image}=captured;surface.width=image.width;surface.height=image.height;
    let pixels=image;
    if(channel.flip){
     surface.flipCanvas??=new OffscreenCanvas(image.width,image.height);
     const ctx=surface.flipCanvas.getContext('2d');
     if(surface.flipCanvas.width!==image.width||surface.flipCanvas.height!==image.height){surface.flipCanvas.width=image.width;surface.flipCanvas.height=image.height;}
     ctx.setTransform(1,0,0,-1,0,image.height);ctx.drawImage(image,0,0);pixels=surface.flipCanvas;
    }
    gl.texImage2D(surface.target,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return;
   }
   if(surface.track){
    const {time,bytes}=audio.data(surface.track);surface.time=time;
    gl.bindTexture(surface.target,surface.texture);gl.texSubImage2D(surface.target,0,0,0,512,2,gl.RED,gl.UNSIGNED_BYTE,bytes);
    return;
   }
   if(!surface.video||surface.time===surface.video.currentTime)return;
   const {video}=surface;
   gl.bindTexture(gl.TEXTURE_2D,surface.texture);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,channel.flip);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,video);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
   surface.time=video.currentTime;
  }
  const uniforms=['iResolution','iTime','iTimeDelta','iFrameRate','iSampleRate','iFrame','iCpp','iMouse','iDate','wenshuFace','wenshuSampleOffset','iChannelTime[0]','iChannelResolution[0]',...slots.map(i=>'iChannel'+i)];
  const passes=model.passes.map(pass=>{
   const program=createProgram(gl,vertexGL,fragmentGL(model,pass),pass.name);
   return {...pass,program,uniform:Object.fromEntries(uniforms.map(name=>[name,gl.getUniformLocation(program,name)]))};
  });
  const bindSampler=(slot,channel,texture)=>{
   let filter=channel?.type==='keyboard'?'nearest':channel?.filter??'linear';
   if(texture.floating&&!linearFloat)filter='nearest';
   if(filter==='mipmap'&&!texture.mips)filter='linear';
   const wrap=channel?.wrap==='repeat'?gl.REPEAT:gl.CLAMP_TO_EDGE,key=filter+wrap;
   if(!samplers.has(key)){
    const sampler=gl.createSampler(),mag=filter==='nearest'?gl.NEAREST:gl.LINEAR,min=filter==='mipmap'?gl.LINEAR_MIPMAP_LINEAR:mag;
    gl.samplerParameteri(sampler,gl.TEXTURE_MAG_FILTER,mag);gl.samplerParameteri(sampler,gl.TEXTURE_MIN_FILTER,min);
    gl.samplerParameteri(sampler,gl.TEXTURE_WRAP_S,wrap);gl.samplerParameteri(sampler,gl.TEXTURE_WRAP_T,wrap);samplers.set(key,sampler);
   }
   gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(texture.target??gl.TEXTURE_2D,texture.texture);gl.bindSampler(slot,samplers.get(key));
  };
  function target(width,height,cube,mips,useFloat=float){
   const texture=gl.createTexture(),target=cube?gl.TEXTURE_CUBE_MAP:gl.TEXTURE_2D,framebuffers=[];
   gl.bindTexture(target,texture);
   gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
   const faces=cube?Array.from({length:6},(_,face)=>gl.TEXTURE_CUBE_MAP_POSITIVE_X+face):[target];
   for(const attachment of faces)gl.texImage2D(attachment,0,useFloat?gl.RGBA16F:gl.RGBA8,width,height,0,gl.RGBA,useFloat?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
   for(const attachment of faces){
    const framebuffer=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,attachment,texture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('无法建立中间渲染缓冲区');
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);framebuffers.push(framebuffer);
   }
   if(mips)gl.generateMipmap(target);
   return {texture,target,framebuffers,width,height,floating:useFloat,mips};
  }
  const soundTarget=passes.some(pass=>pass.kind==='sound')?target(512,8,false,false,false):null;
  const soundPixels=soundTarget?new Uint8Array(512*8*4):null;
  function resize(){
   if(canvas.width===bufferWidth&&canvas.height===bufferHeight)return;
   bufferWidth=canvas.width;bufferHeight=canvas.height;
   for(const buffer of buffers.values())for(const surface of buffer.targets){
    gl.deleteTexture(surface.texture);for(const framebuffer of surface.framebuffers)gl.deleteFramebuffer(framebuffer);
   }
   for(const pass of passes)if(pass.name!==model.output&&pass.kind!=='sound'){
    const cube=pass.kind==='cube';
    const size=cube?[1024,1024]:sizeFor(canvas,pass.scale);
    const mips=(!float||linearFloat)&&passes.some(consumer=>consumer.channels.some(ch=>ch?.pass===pass.name&&ch.filter==='mipmap'));
    buffers.set(pass.name,{targets:[target(...size,cube,mips),target(...size,cube,mips)],visible:0});
   }
  }
  function readChannel(channel){
   if(staticMedia.has(channel))return staticMedia.get(channel);
   if(channel?.type==='buffer'){const buffer=buffers.get(channel.pass);return buffer.targets[buffer.visible];}
   if(channel?.type==='keyboard')return {texture:keyboard,width:256,height:3};
   return {texture:empty,width:0,height:0};
  }
  canvas.addEventListener('webglcontextlost',()=>callbacks.onError(Error('WebGL 上下文已丢失，请重新运行')),{once:true});
  animation((frame,cppData)=>{
   resize();
   for(const [channel,surface] of staticMedia)refreshMedia(channel,surface);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,keyboard);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,3,gl.RED,gl.UNSIGNED_BYTE,state.keyboard);
   for(const pass of passes){
    const audioPass=pass.kind==='sound',sampleOffset=audioPass?audio.next():0;
    if(sampleOffset===null)continue;
    const buffer=buffers.get(pass.name),out=audioPass?soundTarget:buffer?.targets[1-buffer.visible];
    const width=out?.width??canvas.width,height=out?.height??canvas.height,u=pass.uniform;
    gl.viewport(0,0,width,height);gl.useProgram(pass.program);
    const channels=slots.map(slot=>readChannel(pass.channels[slot]));
    for(const slot of slots){bindSampler(slot,pass.channels[slot],channels[slot]);gl.uniform1i(u['iChannel'+slot],slot);}
    gl.uniform3f(u.iResolution,width,height,1);gl.uniform1f(u.iTime,frame.time);gl.uniform1f(u.iTimeDelta,frame.delta);
    gl.uniform1f(u.iFrameRate,frame.delta>0?1/frame.delta:0);gl.uniform1i(u.iFrame,frame.frame);gl.uniform1f(u.iSampleRate,audio?.sampleRate??44100);gl.uniform1i(u.wenshuSampleOffset,sampleOffset);
    gl.uniform4fv(u.iMouse,frame.mouse.map((value,i)=>value*(i%2?height/canvas.height:width/canvas.width)));
    gl.uniform4fv(u.iCpp,cppData);gl.uniform4fv(u.iDate,frame.date);gl.uniform1fv(u['iChannelTime[0]'],slots.map(i=>channelKind(pass.channels[i])==='buffer'?frame.time:Math.max(0,channels[i].time??0)));
    gl.uniform3fv(u['iChannelResolution[0]'],channels.flatMap(ch=>[ch.width,ch.height,ch.depth??1]));
    for(const [face,framebuffer] of (out?.framebuffers??[null]).entries()){
     gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.uniform1i(u.wenshuFace,face);gl.drawArrays(gl.TRIANGLES,0,3);
    }
    if(audioPass){gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,soundPixels);audio.schedule(soundPixels);}
    if(out?.mips){gl.bindTexture(out.target,out.texture);gl.generateMipmap(out.target);}
    if(buffer)buffer.visible=1-buffer.visible;
   }
  },state,cpp,callbacks);
 }
 async function runGPU(model,canvas,input,callbacks){
  validateTypes(model,['buffer','texture','keyboard'],['image','compute']);
  if(!navigator.gpu)throw Error('当前浏览器未提供 WebGPU。局域网访问请使用 HTTPS');
  const adapter=await navigator.gpu.requestAdapter();
  if(!adapter)throw Error('没有可用的 WebGPU 适配器');
  const device=await adapter.requestDevice(),context=canvas.getContext('webgpu'),state=inputs(canvas,input),cpp=await cppUniforms(model.cppBinary);
  const format=navigator.gpu.getPreferredCanvasFormat(),bufferFormat='rgba16float';
  context.configure({device,format,alphaMode:'opaque'});
  device.lost.then(info=>{if(info.reason!=='destroyed')callbacks.onError(Error('WebGPU 设备已丢失：'+info.message));});
  device.addEventListener('uncapturederror',event=>callbacks.onError(Error(event.error.message)));
  const createTexture=(width,height,format,usage=0)=>device.createTexture({size:[width,height],format,
   usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|usage});
  const empty=createTexture(1,1,'rgba8unorm'),keyboard=createTexture(256,3,'r8unorm'),textures=new Map(),buffers=new Map(),samplers=new Map();
  for(const channel of model.passes.flatMap(pass=>pass.channels).filter(channel=>channel?.type==='texture')){
   if(textures.has(channel))continue;
   const bitmap=await createImageBitmap(await loadTexture(channel.src));
   const texture=createTexture(bitmap.width,bitmap.height,channel.srgb?'rgba8unorm-srgb':'rgba8unorm',GPUTextureUsage.RENDER_ATTACHMENT);
   device.queue.copyExternalImageToTexture({source:bitmap,flipY:channel.flip},{texture},[bitmap.width,bitmap.height]);
   textures.set(channel,{texture,width:bitmap.width,height:bitmap.height});bitmap.close();
  }
  const outputBinding=9,workgroupSize=8;
  function passLayout(visibility,compute){
   const entries=[{binding:0,visibility,buffer:{type:'uniform'}},...slots.flatMap(slot=>[
    {binding:slot+1,visibility,texture:{sampleType:'float'}},
    {binding:slot+5,visibility,sampler:{type:'filtering'}},
   ])];
   if(compute)entries.push({binding:outputBinding,visibility,storageTexture:{access:'write-only',format:bufferFormat}});
   const bindGroupLayout=device.createBindGroupLayout({entries});
   return {bindGroupLayout,layout:device.createPipelineLayout({bindGroupLayouts:[bindGroupLayout]})};
  }
  const renderLayout=passLayout(GPUShaderStage.FRAGMENT,false);
  const computeLayout=model.passes.some(pass=>pass.kind==='compute')?passLayout(GPUShaderStage.COMPUTE,true):null;
  const vertex=device.createShaderModule({code:vertexGPU});
  const uniformCode='struct WenshuFrame { resolution:vec3f,time:f32,mouse:vec4f,date:vec4f,delta:f32,rate:f32,frame:u32,sampleRate:f32,channelTimes:vec4f,channelResolution:array<vec4f,4>,cpp:vec4f, };\n@group(0) @binding(0) var<uniform> wenshu:WenshuFrame;\n'+
   slots.map(i=>'@group(0) @binding('+(i+1)+') var channel'+i+':texture_2d<f32>; @group(0) @binding('+(i+5)+') var sampler'+i+':sampler;').join('\n')+'\n';
  const storageCode=`@group(0) @binding(${outputBinding}) var wenshuOutput: texture_storage_2d<${bufferFormat}, write>;\n`
   +`const wenshuWorkgroupSize: u32 = ${workgroupSize}u;\n`;
  const passes=[];
  for(const pass of model.passes){
   const compute=pass.kind==='compute';
   const {bindGroupLayout,layout}=compute?computeLayout:renderLayout;
   const prelude=model.compiled?'':uniformCode+(compute?storageCode:'');
   const code=[model.common,pass.source].filter(Boolean).join('\n');
   const module=device.createShaderModule({label:pass.name,code:prelude+code});
   const info=await module.getCompilationInfo(),errors=info.messages.filter(message=>message.type==='error');
   if(errors.length)throw Error(pass.name+'：'+errors.map(error=>error.lineNum+':'+error.linePos+' '+error.message).join('\n'));
   const pipeline=compute
    ? await device.createComputePipelineAsync({label:pass.name,layout,compute:{module,entryPoint:pass.entry}})
    : await device.createRenderPipelineAsync({label:pass.name,layout,vertex:{module:vertex,entryPoint:'fullscreen'},
     fragment:{module,entryPoint:pass.entry,targets:[{format:pass.name===model.output?format:bufferFormat}]},primitive:{topology:'triangle-list'}});
   const uniform=device.createBuffer({size:160,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
   passes.push({...pass,compute,pipeline,uniform,bindGroupLayout});
  }
  let bufferWidth=0,bufferHeight=0;
  function resize(){
   if(canvas.width===bufferWidth&&canvas.height===bufferHeight)return;
   bufferWidth=canvas.width;bufferHeight=canvas.height;
   for(const buffer of buffers.values())for(const texture of buffer.targets)texture.destroy();
   for(const pass of passes)if(pass.name!==model.output){
    const [width,height]=sizeFor(canvas,pass.scale);
    const usage=pass.compute?GPUTextureUsage.STORAGE_BINDING:GPUTextureUsage.RENDER_ATTACHMENT;
    buffers.set(pass.name,{targets:[createTexture(width,height,bufferFormat,usage),createTexture(width,height,bufferFormat,usage)],width,height,visible:0});
   }
  }
  function readChannel(channel){
   if(channel?.type==='texture')return textures.get(channel);
   if(channel?.type==='buffer'){const buffer=buffers.get(channel.pass);return {...buffer,texture:buffer.targets[buffer.visible]};}
   if(channel?.type==='keyboard')return {texture:keyboard,width:256,height:3};
   return {texture:empty,width:0,height:0};
  }
  function sampling(channel){
   const filter=channel?.type==='keyboard'||channel?.filter==='nearest'?'nearest':'linear';
   const mode=channel?.wrap==='repeat'?'repeat':'clamp-to-edge',key=filter+mode;
   if(!samplers.has(key))samplers.set(key,device.createSampler({magFilter:filter,minFilter:filter,addressModeU:mode,addressModeV:mode}));
   return samplers.get(key);
  }
  animation((frame,cppData)=>{
   resize();device.queue.writeTexture({texture:keyboard},state.keyboard,{bytesPerRow:256},[256,3]);
   const encoder=device.createCommandEncoder({label:'图形案例'});
   for(const pass of passes){
    const buffer=buffers.get(pass.name),width=buffer?.width??canvas.width,height=buffer?.height??canvas.height;
    const texture=buffer?buffer.targets[1-buffer.visible]:context.getCurrentTexture();
    const channels=slots.map(slot=>readChannel(pass.channels[slot]));
    const data=new Float32Array(40);
    data.set(cppData,36); // WenshuFrame.cpp is a vec4f at byte offset 144 in the uniform buffer.
    data.set([width,height,1,frame.time],0);
    data.set(frame.mouse.map((value,i)=>value*(i%2?height/canvas.height:width/canvas.width)),4);
    data.set(frame.date,8);data.set([frame.delta,frame.delta>0?1/frame.delta:0,0,44100],12);new Uint32Array(data.buffer)[14]=frame.frame;
    data.set(slots.map(i=>channelKind(pass.channels[i])==='buffer'?frame.time:0),16);
    for(const slot of slots)data.set([channels[slot].width,channels[slot].height,1],20+slot*4);
    device.queue.writeBuffer(pass.uniform,0,data);
    const entries=[{binding:0,resource:{buffer:pass.uniform}},...slots.flatMap(slot=>[
     {binding:slot+1,resource:channels[slot].texture.createView()},
     {binding:slot+5,resource:sampling(pass.channels[slot])},
    ])];
    const outputView=texture.createView();
    if(pass.compute)entries.push({binding:outputBinding,resource:outputView});
    const group=device.createBindGroup({layout:pass.bindGroupLayout,entries});
    if(pass.compute){
     const compute=encoder.beginComputePass({label:pass.name});
     compute.setPipeline(pass.pipeline);compute.setBindGroup(0,group);
     compute.dispatchWorkgroups(Math.ceil(width/workgroupSize),Math.ceil(height/workgroupSize));
     compute.end();
    }else{
     const render=encoder.beginRenderPass({label:pass.name,colorAttachments:[{view:outputView,clearValue:{r:0,g:0,b:0,a:0},loadOp:'clear',storeOp:'store'}]});
     render.setPipeline(pass.pipeline);render.setBindGroup(0,group);render.draw(3);render.end();
    }
    if(buffer)buffer.visible=1-buffer.visible;
   }
   device.queue.submit([encoder.finish()]);
  },state,cpp,callbacks);
 }
 globalThis.WenShuGpuCase={start:(model,canvas,input,live,callbacks)=>model.language==='wgsl'?runGPU(model,canvas,input,callbacks):runGL(model,canvas,input,live,callbacks)};
})();
