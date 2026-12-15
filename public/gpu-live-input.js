export async function startGpuLiveInput({camera,microphone,publish,signal}){
 if(signal.aborted)throw signal.reason;
 if(!navigator.mediaDevices?.getUserMedia)throw Error('摄像头和麦克风需要 HTTPS 或本机访问');
 const audio=microphone?new AudioContext():null;
 const resumed=audio?.resume();
 resumed?.catch(()=>{});
 let video,stream,timer=null,creatingImage=false;
 const stop=()=>{
  clearInterval(timer);
  for(const track of stream?.getTracks()??[])track.stop();
  if(video)video.srcObject=null;
  if(audio)void audio.close().catch(()=>{});
  signal.removeEventListener('abort',stop);
 };
 signal.addEventListener('abort',stop,{once:true});
 try{
  stream=await navigator.mediaDevices.getUserMedia({video:camera?{width:{ideal:640},height:{ideal:480}}:false,audio:microphone});
  if(signal.aborted)throw signal.reason;
  if(camera){
   video=document.createElement('video');video.muted=true;video.playsInline=true;video.srcObject=stream;
   await video.play();
  }
  let analyzer,bytes,started;
  if(microphone){
   await resumed;
   analyzer=audio.createAnalyser();analyzer.fftSize=1024;
   audio.createMediaStreamSource(stream).connect(analyzer);
   bytes=new Uint8Array(1024);started=audio.currentTime;
  }
  if(signal.aborted)throw signal.reason;
  timer=setInterval(async()=>{
   if(document.hidden||signal.aborted)return;
   if(video?.readyState>=2&&!creatingImage){
    creatingImage=true;
    try{
     const time=video.currentTime;
     const image=await createImageBitmap(video,{resizeWidth:Math.min(video.videoWidth,640)});
     if(signal.aborted)image.close();else publish({kind:'webcam',image,time},[image]);
    }catch{}finally{creatingImage=false;}
   }
   if(analyzer&&!signal.aborted){
    analyzer.getByteFrequencyData(bytes.subarray(0,512));analyzer.getByteTimeDomainData(bytes.subarray(512));
    publish({kind:'mic',bytes,time:audio.currentTime-started},[]);
   }
  },1000/30);
  return stop;
 }catch(error){stop();throw error;}
}
