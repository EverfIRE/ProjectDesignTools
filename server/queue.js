/** Shared per-room queue gate: bounds concurrent queued saves and chains work off room.queue.
 *  errorFactory() must throw (or return) the call site's exact rate-limit error. */
export function enqueue(room, task, errorFactory) {
  if (room.queued >= 64) throw errorFactory();
  room.queued++;
  const work = room.queue.then(task);
  room.queue = work.catch(() => {}).finally(() => { room.queued--; });
  return work;
}
