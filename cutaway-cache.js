const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('safepack-cutaway', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('current');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('Browser storage is busy.'));
});

export function readBulkState() {
  return transact('readonly', store => store.get('bulk-packaging'));
}

export function saveBulkState(state) {
  return transact('readwrite', store => store.put(state,'bulk-packaging'));
}
// A browser may deny storage before the page asks for a saved model.
database.catch(() => {});

async function transact(mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('current', mode);
    const result = operation(transaction.objectStore('current'));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage was interrupted.'));
  });
}

export function readCutaway() {
  let model;
  let plan;
  return transact('readonly', store => {
    model = store.get('selection');
    plan = store.get('plan');
  }).then(() => model.result && {...model.result,
    plan: plan.result?.id === model.result.id ? plan.result.plan : null});
}

export function replaceCutaway(model) {
  return transact('readwrite', store => {
    store.put(model, 'selection');
    store.delete('plan');
  });
}

export function clearCutaway(id) {
  return transact('readwrite', store => {
    const request = store.get('selection');
    request.onsuccess = () => {
      if (request.result?.id === id) {
        store.delete('selection');
        store.delete('plan');
      }
    };
  });
}

export function updateCutawayPlan(id, plan) {
  return transact('readwrite', store => {
    const request = store.get('selection');
    request.onsuccess = () => {
      if (request.result?.id !== id) return;
      if (plan) store.put({id, plan}, 'plan');
      else store.delete('plan');
    };
  });
}

export function readBatchModel(product) {
  return transact('readonly', store => store.get('batch-model:' + product));
}

export function saveBatchModel(product, file, draftId) {
  return transact('readwrite', store => {
    store.put(file, 'batch-model:' + product);
    if (!draftId) return;
    const key = 'batch-model-draft:' + product;
    const draft = store.get(key);
    draft.onsuccess = () => {
      if (draft.result?.id === draftId) store.delete(key);
    };
  });
}

export function batchModelDraft(product) {
  const key = 'batch-model-draft:' + product;
  return {
    read: () => transact('readonly', store => store.get(key)),
    save: entry => transact('readwrite', store => store.put(entry,key)),
    clear: id => transact('readwrite', store => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result?.id === id) store.delete(key);
      };
    }),
  };
}
