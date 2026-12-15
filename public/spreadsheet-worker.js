import { executeSpreadsheetTask } from './spreadsheet-io.js';
self.onmessage=async event=>{try{const result=await executeSpreadsheetTask(event.data.task,event.data.payload);self.postMessage({result},result.bytes?[result.bytes.buffer]:[]);}catch(error){self.postMessage({error:error.message||'表格处理失败'});}};
