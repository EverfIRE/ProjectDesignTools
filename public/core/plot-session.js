import {normalizePlot,evaluatePlot,PlotValidationError} from './plot.js';

/** All state lives in this instance. Readers never invoke the persistence callback. */
export function createPlotSession(input,{editable=false,onSave}={}){
  let defaults=normalizePlot(input),draft=normalizePlot(defaults),saving=false;
  return {
    getPlot:()=>normalizePlot(draft),
    getDefaultPlot:()=>normalizePlot(defaults),
    isDirty:()=>JSON.stringify(defaults)!==JSON.stringify(draft),
    isSaving:()=>saving,
    setPlot(next){draft=normalizePlot(next);return this.getPlot();},
    setParameter(name,value){
      if(!draft.parameters.some(parameter=>parameter.name===name))throw new PlotValidationError('找不到此参数','parameters');
      draft=normalizePlot({...draft,parameters:draft.parameters.map(parameter=>parameter.name===name?{...parameter,value}:parameter)});
      return this.getPlot();
    },
    evaluate:()=>evaluatePlot(draft),
    reset(){draft=normalizePlot(defaults);return this.getPlot();},
    async save(){
      if(editable!==true)throw new Error('只读视图没有保存默认配置的权限');
      if(typeof onSave!=='function')throw new Error('尚未连接保存功能，请从页面编辑器打开');
      if(saving)throw new Error('正在保存，请稍候');
      const snapshot=normalizePlot(draft);saving=true;
      try{await onSave(normalizePlot(snapshot));defaults=snapshot;return normalizePlot(snapshot);}finally{saving=false;}
    }
  };
}
