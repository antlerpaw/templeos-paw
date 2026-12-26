export function numericGradient(lossFn, param, options = {}) {
  const eps = options.eps ?? 1e-6;
  const indices = options.indices || Array.from({ length: param.size }, (_, i) => i);
  const numeric = new Float64Array(param.size);
  for (const index of indices) {
    const original = param.data[index];
    param.data[index] = original + eps;
    const plus = lossFn().item();
    param.data[index] = original - eps;
    const minus = lossFn().item();
    param.data[index] = original;
    numeric[index] = (plus - minus) / (2 * eps);
  }
  return numeric;
}
export function compareGradients(analytic, numeric, indices = null) {
  const checked = indices || Array.from({ length: analytic.length }, (_, i) => i);
  let maxAbsError = 0;
  let maxRelError = 0;
  let worstIndex = -1;
  let sumAbs = 0;
  for (const index of checked) {
    const absError = Math.abs(analytic[index] - numeric[index]);
    const relError = absError / Math.max(1e-8, Math.abs(analytic[index]) + Math.abs(numeric[index]));
    sumAbs += absError;
    if (relError > maxRelError) {
      maxRelError = relError;
      worstIndex = index;
    }
    maxAbsError = Math.max(maxAbsError, absError);
  }
  return {
    maxAbsError,
    maxRelError,
    meanAbsError: sumAbs / checked.length,
    worstIndex,
    checked: checked.length,
  };
}
export function gradCheck(lossFn, params, options = {}) {
  const tolerance = options.tolerance ?? 1e-4;
  const maxPerParam = options.maxPerParam ?? Infinity;
  for (const param of params) param.zeroGrad();
  const loss = lossFn();
  loss.backward();
  const analytic = params.map((param) => Float64Array.from(param.grad));
  const reports = [];
  let overallMaxRel = 0;
  let overallMaxAbs = 0;
  params.forEach((param, paramIndex) => {
    let indices = Array.from({ length: param.size }, (_, i) => i);
    if (indices.length > maxPerParam) {
      const stride = indices.length / maxPerParam;
      indices = Array.from({ length: maxPerParam }, (_, i) => Math.floor(i * stride));
    }
    const numeric = numericGradient(lossFn, param, { eps: options.eps, indices });
    const report = compareGradients(analytic[paramIndex], numeric, indices);
    report.paramIndex = paramIndex;
    report.shape = [...param.shape];
    reports.push(report);
    overallMaxRel = Math.max(overallMaxRel, report.maxRelError);
    overallMaxAbs = Math.max(overallMaxAbs, report.maxAbsError);
  });
  return {
    passed: overallMaxRel < tolerance || overallMaxAbs < 1e-7,
    loss: loss.item(),
    maxRelError: overallMaxRel,
    maxAbsError: overallMaxAbs,
    tolerance,
    reports,
  };
}
export function gradCheckModel(model, lossFn, options = {}) {
  return gradCheck(lossFn, model.parameters(), options);
}
export function assertGradCheck(lossFn, params, options = {}) {
  const report = gradCheck(lossFn, params, options);
  if (!report.passed) {
    throw new Error(
      `gradient check failed: maxRel=${report.maxRelError} maxAbs=${report.maxAbsError}`,
    );
  }
  return report;
}
