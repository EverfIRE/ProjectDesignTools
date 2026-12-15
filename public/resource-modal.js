import {captureResourceSession,matchesResourceSession} from './resource-actions.js';

/** Saving may finish after Cancel or a different dialog. Only its own live view may react. */
export function captureResourceModal(control,session,getView){
 const origin=captureResourceSession(session),view=getView();
 return ()=>!!control?.isConnected&&control.closest('dialog')?.open===true&&matchesResourceSession(session,origin)&&getView()===view;
}
