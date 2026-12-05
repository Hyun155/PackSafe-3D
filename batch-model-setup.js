import {batchModelDraft} from './cutaway-cache.js';
import {setupPhotoWorkflow} from './photo-workflow.js';
import {prepareModel} from './batch-studio.js';
import {cloneControls} from './scoped-controls.js';

export function setupBatchModelDialog({dialog,mount,source,readConfirmed,applyProduct,rememberTarget}) {
  const prefix = 'batch-';
  let current;

  return product => {
    if (current?.product !== product) {
      if (current?.product.name === product.name && current.applied) {
        current.product = product;
        current.applied = false;
      } else {
        const state = {product};
        current = state;
        const root = cloneControls(source,mount,prefix);
        const $ = id => root.querySelector('#' + prefix + id);
        $('photo-title').textContent = 'Photo, model and scale';
        $('analyze-photo-model').textContent = 'Apply to all templates for this product';
        const connect = $('connect-hi3d');
        connect.href = '/api/hi3d/oauth/login?studio=batch';
        connect.addEventListener('click',rememberTarget);
        const draft = batchModelDraft(product.name);
        setupPhotoWorkflow({
          root,prefix,
          context: {...product, protection:{sturdy:'standard',glass:'fragile',delicate:'delicate'}[product.fragility],
            grams:Math.round(product.weight * 1000),useCradle:Boolean(product.useCradle)},
          cache: {...draft, async read() {
            const saved = await draft.read().catch(() => null);
            if (saved?.file instanceof File) return saved;
            const file = await readConfirmed(product.name);
            return file instanceof Blob && {id:'confirmed',file:new File([file],'Hi3D-product.glb')};
          }},
          async loadModel(file) {
            state.model = await prepareModel(file);
            return state.model.userData.bounds;
          },
          forgetModel() {state.model = null;},
          clearPhotoPlan() {},
          analyzeProduct(details,file,draftId) {
            if (!state.model || !file || !applyProduct(details,file,state.model,draftId)) return false;
            state.applied = true;
            return true;
          },
          afterAnalyze() {if (current === state && dialog.open) dialog.close();},
        });
      }
    }
    if (!dialog.open) dialog.showModal();
  };
}
