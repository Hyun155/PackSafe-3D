const roundCurrency = value => Math.round((value + Number.EPSILON) * 100) / 100;

export function replacementCosts({parcelCost,itemCost,claimCost,breakageRate}) {
  const extraIfBroken = itemCost + parcelCost + claimCost;
  return {
    ifBroken:roundCurrency(parcelCost + extraIfBroken),
    expected:roundCurrency(parcelCost + breakageRate / 100 * extraIfBroken),
  };
}

export function rankDropOptions(options, shockLimit, cradleFits) {
  const ranked = options.map(option => ({
    ...option,
    withinLimits: !option.run.bottomedOut &&
      (shockLimit === null || option.run.peakShock <= shockLimit) &&
      (option.entry.id !== 'cradle' || cradleFits),
  })).sort((a,b) => a.expected - b.expected || a.run.peakShock - b.run.peakShock);
  return {ranked,lowestCost:ranked[0],suitable:ranked.find(option => option.withinLimits)};
}

export function selectDropSize(evaluate, shockLimit, cradleFits) {
  const trials = [];
  for (let size = 1; size <= 5; size += .5) trials.push(evaluate(size));
  const {ranked,suitable} = rankDropOptions(trials,shockLimit,cradleFits);
  // The cost-ranked order breaks ties when no size stays within the limits.
  return suitable ?? ranked.reduce((best,trial) => trial.run.peakShock < best.run.peakShock ? trial : best);
}
