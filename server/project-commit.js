/** Coordinates project revisions and persistence. Callers hold the project queue. */
export function createProjectCommitter({storage, RequestError, historyLimit, checkTargets, stageEffects}) {
  function prepare(room, project, {now, effectTime = now, origin, clientId, requestId, actor, recordChanges, grouped = false}) {
    const previous = room.record;
    if (previous.project.revision === Number.MAX_SAFE_INTEGER) {
      throw new RequestError(409,'REVISION_LIMIT','项目修订次数已达上限，请导出后创建新项目');
    }
    project.revision = previous.project.revision + 1;
    project.updatedAt = new Date(now).toISOString();
    const event = {clientId,opId:requestId,revision:project.revision,...(actor && {actor})};
    const appliedOperations = grouped ? previous.appliedOperations : [...previous.appliedOperations,event];
    const trimmed = !grouped && appliedOperations.length > historyLimit ? appliedOperations.shift() : null;
    const next = {...previous,...recordChanges?.(project),project,appliedOperations,
      dedupeFloorRevision:trimmed?.revision ?? previous.dedupeFloorRevision};
    checkTargets?.(next);
    stageEffects?.(room,previous,next,effectTime,origin);
    return next;
  }

  async function save(room, previous, next, {beforeCommit, backup = false, pauseOnFailure = false, live = false,
    message = '无法确认已保存，请检查磁盘并重启服务'} = {}) {
    try {
      await storage.save(next,previous,{backup,beforeCommit,...(live?{live}: {})});
    } catch (error) {
      if (error.committed) {
        room.storageError = true;
        const confirmed = new Set((previous.aiReceipts ?? []).map(item=>item.grantId+':'+item.requestId));
        room.uncertainAiReceipts = next.aiReceipts?.filter(item=>!confirmed.has(item.grantId+':'+item.requestId));
        throw new RequestError(503,'STORAGE_OUTCOME_UNKNOWN','保存结果待核对，请重启服务后查询原请求');
      }
      if (error.status) throw error;
      if (pauseOnFailure) room.storageError = true;
      throw new RequestError(503,'STORAGE_ERROR',message);
    }
    room.record = next;
  }
  return {prepare,save};
}
