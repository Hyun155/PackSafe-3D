const labels = {
  created: 'Hi3D accepted the job.',
  queued: 'Waiting in the Hi3D queue.',
  queueing: 'Waiting in the Hi3D queue.',
  pending: 'Waiting in the Hi3D queue.',
  processing: 'Hi3D is generating the model.',
  running: 'Hi3D is generating the model.',
};

export async function pollHi3D({check, update, now = Date.now,
    sleep = delay => new Promise(resolve => setTimeout(resolve, delay))}) {
  const deadline = now() + 8 * 60 * 1000;
  let interruptions = 0;
  while (now() < deadline) {
    let result;
    try {
      result = await check();
      interruptions = 0;
    } catch (error) {
      interruptions++;
      if (!error.retryable || interruptions > 3) throw error;
      update('Status check interrupted. Reconnecting to the same job…');
      await sleep(Math.min(5000 * 2 ** (interruptions - 1), Math.max(0, deadline - now())));
      continue;
    }

    const state = String(result.state ?? '').toLowerCase();
    if (['success', 'succeeded', 'completed'].includes(state)) return;
    if (['failed', 'canceled', 'cancelled', 'error'].includes(state)) {
      throw Object.assign(new Error('Hi3D stopped this generation. Check the job in your Hi3D history.'), {terminal: true});
    }
    if (!Object.hasOwn(labels, state)) throw new Error('Hi3D returned an unrecognized status. Check the job in Hi3D or resume it here.');
    update(labels[state], state === 'processing' || state === 'running' ? 'generating' : 'queued');
    const delay = Math.max(5, Math.min(60, Number(result.delay) || 10)) * 1000;
    await sleep(Math.min(delay, Math.max(0, deadline - now())));
  }
  throw new Error('Automatic checks paused after 8 minutes. Resume to check the same job.');
}
