export const maxCartonQuantity = 12;

export function fillQuantityOptions(select) {
  const choices = Array.from({length:maxCartonQuantity}, (_, index) => new Option(index + 1, index + 1));
  select.replaceChildren(...choices);
}
