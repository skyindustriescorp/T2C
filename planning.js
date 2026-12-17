const FINISHED = new Set(['completed', 'exempt']);

function semesterOrder(semester) {
  if (!/^\d{4}\.[12]$/.test(semester)) return NaN;
  const [year, term] = semester.split('.').map(Number);
  return year * 2 + term;
}

export function planEligibility(code, semester, context, visiting = new Set()) {
  const { courses, prerequisites, plan } = context;
  if (!Number.isFinite(semesterOrder(semester)) || !Object.hasOwn(prerequisites, code) || visiting.has(code)) {
    return { allowed: false, blockers: [code], conditional: [] };
  }
  const blockers = [];
  const conditional = [];
  const path = new Set(visiting).add(code);
  for (const prerequisite of prerequisites[code]) {
    if (FINISHED.has(courses[prerequisite]?.status)) continue;
    if (courses[prerequisite]?.status === 'enrolled' && context.currentEnrollments?.has(prerequisite) &&
        semesterOrder(context.currentSemester) < semesterOrder(semester)) {
      conditional.push(prerequisite);
      continue;
    }
    const earlierSemester = plan[prerequisite];
    if (!(semesterOrder(earlierSemester) < semesterOrder(semester))) {
      blockers.push(prerequisite);
      continue;
    }
    const earlier = planEligibility(prerequisite, earlierSemester, context, path);
    if (earlier.allowed) conditional.push(prerequisite, ...earlier.conditional);
    else blockers.push(...earlier.blockers);
  }
  return { allowed: blockers.length === 0, blockers: [...new Set(blockers)], conditional: [...new Set(conditional)] };
}

export function reconcilePlan(plan, context) {
  const accepted = {};
  const removed = [];
  const ordered = Object.entries(plan).sort((left, right) => semesterOrder(left[1]) - semesterOrder(right[1]));
  for (const [code, semester] of ordered) {
    const eligible = planEligibility(code, semester, { ...context, plan: accepted });
    if (context.courses[code]?.status === 'pending' && eligible.allowed && semesterOrder(semester) > semesterOrder(context.currentSemester)) accepted[code] = semester;
    else removed.push(code);
  }
  return { plan: accepted, removed };
}
