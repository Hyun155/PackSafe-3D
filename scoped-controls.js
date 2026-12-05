export function cloneControls(source, mount, prefix) {
  const copy = source.cloneNode(true);
  const ids = new Map();
  for (const element of [copy,...copy.querySelectorAll('[id]')]) {
    if (!element.id) continue;
    ids.set(element.id,prefix + element.id);
    element.id = prefix + element.id;
  }
  for (const element of [copy,...copy.querySelectorAll('[for], [aria-labelledby], [aria-describedby]')]) {
    for (const attr of ['for','aria-labelledby','aria-describedby']) {
      if (!element.hasAttribute(attr)) continue;
      element.setAttribute(attr,element.getAttribute(attr).split(/\s+/).map(id => ids.get(id) ?? id).join(' '));
    }
  }
  mount.replaceChildren(copy);
  return copy;
}
