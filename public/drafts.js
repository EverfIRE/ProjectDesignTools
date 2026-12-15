/** Recoverable source drafts only settle once the server acknowledges their exact submission. */
export function settleSourceDrafts(drafts,outcome,currentBase) {
  const result=structuredClone(drafts),context=outcome.context;
  if(context?.kind!=='source-draft')return result;
  const current=result[context.docId];
  if(context.draft.id&&current?.pending!==context.draft.id)return result;
  if(outcome.status==='ack') {
    if(context.draft.id ? current?.id===context.draft.id : current?.text===context.draft.text)delete result[context.docId];
    else if(current){current.pending=false;current.base=currentBase??current.base;}
  } else {
    result[context.docId]={...(current??context.draft),pending:false};
  }
  return result;
}
