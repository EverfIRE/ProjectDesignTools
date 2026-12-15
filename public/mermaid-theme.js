// Mermaid has a module-wide configuration. Keep initialization and rendering
// together so an export cannot inherit a preview palette or vice versa.
let queue=Promise.resolve(), serial=0;
const fontFamily='Arial, Microsoft YaHei, Noto Sans SC, Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif';

function colors(root,workbench){
  if(!root?.dataset.wenshuTheme)return workbench
    ? {primaryColor:'#e9f3e4',primaryTextColor:'#365b2f',primaryBorderColor:'#95b181',lineColor:'#879c7d',secondaryColor:'#f6efd9',tertiaryColor:'#f6f9f0'}
    : {primaryColor:'#edf4e7',primaryTextColor:'#526d42',primaryBorderColor:'#abc597',lineColor:'#8ea57a',secondaryColor:'#f4f6ed',tertiaryColor:'#fafbf6',background:'#fcfdf9'};
  const token=name=>root.style.getPropertyValue('--w-'+name).trim();
  const text=token('text'),line=token('muted-text'),primary=token('primary'),panel=token('surface');
  return {
    darkMode:root.dataset.colorScheme==='dark',background:token('canvas'),textColor:text,lineColor:line,
    primaryColor:token('primary-soft'),primaryTextColor:text,primaryBorderColor:primary,
    secondaryColor:panel,secondaryTextColor:text,secondaryBorderColor:line,
    tertiaryColor:token('elevated'),tertiaryTextColor:text,tertiaryBorderColor:token('border'),
    clusterBkg:panel,clusterBorder:token('border'),titleColor:token('heading-text'),
    nodeTextColor:text,edgeLabelBackground:panel,actorTextColor:text,signalColor:line,signalTextColor:text,
    noteBkgColor:token('warning-soft'),noteTextColor:token('warning'),noteBorderColor:token('warning'),
  };
}

export function mermaidTask(source,{workbench=false,exporting=false,parse=false}={}){
  const run=async()=>{
    const {default:mermaid}=await import('./vendor/mermaid/mermaid.esm.min.mjs');
    await document.fonts?.ready;
    const id='lw_diagram_'+(++serial);
    const config={
      startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,theme:'base',fontFamily,
      secure:['securityLevel','startOnLoad','maxTextSize','maxEdges','suppressErrorRendering'],
      flowchart:{htmlLabels:false,curve:'basis'},
      themeVariables:colors(exporting||parse?null:document.documentElement,workbench)
    };
    if(workbench){
      config.maxTextSize=500000;config.maxEdges=10000;config.themeVariables.fontSize='14px';
    }
    mermaid.initialize(config);
    try{return parse?await mermaid.parse(source):await mermaid.render(id,source);}
    finally{document.getElementById('d'+id)?.remove();}
  };
  const result=queue.then(run);
  queue=result.catch(()=>{});
  return result;
}
