export function calculateGrades(assessments, target) {
  if (!Number.isFinite(target) || target < 0 || target > 10) return { error: 'Informe uma meta entre 0 e 10.' };
  let totalWeight = 0;
  let gradedWeight = 0;
  let weightedScore = 0;
  for (const assessment of assessments) {
    const weight = Number(assessment.weight);
    const emptyGrade = assessment.grade === '' || assessment.grade === null;
    const grade = Number(assessment.grade);
    if (!Number.isFinite(weight) || weight <= 0) return { error: 'Cada avaliação precisa de um peso maior que zero.' };
    if (!emptyGrade && (!Number.isFinite(grade) || grade < 0 || grade > 10)) return { error: 'As notas devem estar entre 0 e 10.' };
    totalWeight += weight;
    if (!emptyGrade) {
      gradedWeight += weight;
      weightedScore += grade * weight;
    }
  }
  const remainingWeight = totalWeight - gradedWeight;
  return {
    average: gradedWeight > 0 ? weightedScore / gradedWeight : null,
    required: remainingWeight > 0 ? (target * totalWeight - weightedScore) / remainingWeight : null,
    remainingWeight,
    gradedWeight,
    totalWeight,
    final: remainingWeight === 0 && totalWeight > 0,
  };
}
