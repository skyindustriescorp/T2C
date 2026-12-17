export function validateProfile(profile) {
  if (profile === null) return null;
  if (!profile || typeof profile.name !== 'string' || profile.name.length > 80 || typeof profile.currentSemester!=="string" || !/^20\d{2}\.[12]$/.test(profile.currentSemester)) throw new Error('Perfil acadêmico inválido.');
  const finite = (value, maximum) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum);
  if (!finite(profile.officialCr, 10) || !finite(profile.officialHours, 100000)) throw new Error('CR ou carga horária inválidos.');
  if (!Array.isArray(profile.history) || profile.history.length > 5000) throw new Error('Histórico inválido.');
  const history = profile.history.map(row => {
    if (typeof row.code!=='string' || !/^[A-Z0-9][A-Z0-9._/-]{0,31}$/.test(row.code) || typeof row.semester!=='string' || typeof row.name !== 'string' || row.name.length > 300 ||
        (row.semester!=='Sem data'&&!/^20\d{2}\.[12]$/.test(row.semester)) || !['completed', 'exempt', 'enrolled', 'pending'].includes(row.status) ||
        !Number.isInteger(row.hours) || row.hours < 0 || row.hours > 10000 || !finite(row.grade, 10) ||
        !Number.isFinite(row.credits) || row.credits < 0 || row.credits > 1000) throw new Error('Há um registro inválido no histórico.');
    return { code: row.code, name: row.name, semester: row.semester, status: row.status, hours: row.hours, credits: row.credits, grade: row.grade };
  });
  if (!Array.isArray(profile.categories) || profile.categories.length > 50) throw new Error('Requisitos acadêmicos inválidos.');
  const categories = profile.categories.map(row => {
    if (!row || !Number.isInteger(row.required) || row.required < 1 || row.required > 20000 || !finite(row.completed, 100000)) throw new Error('Carga por requisito inválida.');
    return { required: row.required, completed: row.completed };
  });
  return { name: profile.name, currentSemester: profile.currentSemester, officialCr: profile.officialCr,
    officialHours: profile.officialHours, history, categories };
}

export function nextSemesters(currentSemester, plan = {}) {
  const [year, term] = currentSemester.split('.').map(Number);
  const first = year * 2 + term;
  const semesters = Array.from({ length: 4 }, (_, index) => {
    const value = first + index;
    return `${Math.floor(value / 2)}.${value % 2 + 1}`;
  });
  return [...new Set([...semesters, ...Object.values(plan).filter(value => /^20\d{2}\.[12]$/.test(value) && value > currentSemester)])].sort();
}
