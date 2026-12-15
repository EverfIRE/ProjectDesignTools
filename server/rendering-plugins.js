import { sendProjectBackup } from './backup.js';
import { projectForRenderPage } from '../public/core/render-archive.js';

const failure = (status, message) => Object.assign(Error(message), {status});

export async function createRenderingPlugins(context, {enabled = process.env.WENSHU_MATERIAL_PLUGIN !== 'off'} = {}) {
  const routes = new Map();
  const plugin = {id:'material', title:'WebGPU 材质', status:enabled?'ready':'disabled'};
  routes.set('/api/rendering/plugins', (request, response) => {
    if (request.method !== 'GET') throw failure(405, '此请求方法不受支持');
    return context.json(response, 200, {plugins:[{id:plugin.id,title:plugin.title,status:plugin.status}]});
  });
  // Archival downloads also work with the optional editor uninstalled.
  routes.set('/api/rendering/page-backup', async (request, response, url) => {
    if (request.method !== 'GET') throw failure(405, '此请求方法不受支持');
    const id = url.searchParams.get('project'), session = context.bearerSession(request, id);
    const backup = await context.prepareExport(id, session, project => {
      const page = project.pages.find(item => item.id === url.searchParams.get('page') && !item.archived);
      if (!page) throw failure(404,'找不到此页面');
      return projectForRenderPage(project,page);
    });
    return sendProjectBackup(backup,response,()=>context.sessionFor(session.token,id));
  });
  return {routes,startup:plugin};
}
