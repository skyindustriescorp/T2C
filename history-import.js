export function normalizeText(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function numeric(value) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) return Number(text.replace(/[.,]/g, ''));
  return Number(text.replace(',', '.'));
}

export function linesFromPdfItems(items) {
  const lines = [];
  for (const item of items.filter(item => typeof item.str === 'string' && item.str.trim())) {
    const y = item.transform[5];
    let line = lines.find(candidate => Math.abs(candidate.y - y) < 2);
    if (!line) { line = { y, items: [] }; lines.push(line); }
    line.items.push(item);
  }
  // Wrapped subjects can share a line with the teacher's surname.
  if(items.some(i=>i.str?.trim()==='IBMR')){
    lines.sort((a,b)=>b.y-a.y);
    for(let k=1;k<lines.length;k++){
      const prior=lines[k-1],next=lines[k];
      const cells=[...prior.items].sort((a,b)=>a.transform[4]-b.transform[4]);
      if(!/^GRA\d+$/i.test(cells[0]?.str.trim())||cells.length<4||prior.y-next.y>15)continue;
      const name=cells[1],x=name.transform[4];
      const tail=next.items.find(t=>Math.abs(t.transform[4]-x)<2);
      if(!next.items.some(t=>t.transform[4]<x-3)&&tail&&/^[A-ZÀ-Ý][A-ZÀ-Ý0-9 (),./&-]*$/.test(tail.str.trim()))prior.items=prior.items.map(t=>t===name?{...t,str:t.str.trim()+' '+tail.str.trim()}:t);
    }
  }
  return lines.sort((left, right) => right.y - left.y).map(line => line.items.sort((left, right) => left.transform[4] - right.transform[4]).map(item => item.str.trim()).join(' ').replace(/\s+/g, ' ').trim());
}

function parseIbmr(lines,text){
 const history=[],warnings=[],extras=[];
 let period=0,other=false;
 const states={DISPENSA:'exempt',DISPENSADO:'exempt',APROVADO:'completed',PENDENTE:'pending',REPROVADO:'pending',CURSANDO:'enrolled',MATRICULADO:'enrolled'};
 for(const line of lines){
  const heading=line.match(/^(\d{1,2})\s*[º°o]?\s*SEMESTRE\b/i);
  if(heading){period=Number(heading[1]);continue}
  if(/^DEMAIS COMPONENTES$/i.test(line)){other=true;continue}
  if(!period||!/^GRA\d+\b/i.test(line))continue;
  const m=line.match(/^(GRA\d+)\s+(.+?)\s+(\d{1,4})\s+(20\d\d[./][12]|-)\s+.+?\s+(\d{1,2}(?:[,.]\d+)?|-)\s+([A-Z]+)$/i);
  if(!m||!Object.hasOwn(states,m[6].toUpperCase())||numeric(m[5])>10){
   warnings.push('Confira '+line.split(' ')[0]+' no PDF. O registro não foi importado.');continue
  }
  const [,code,name,hours,term,mark,status]=m;
  if(other){extras.push(name);continue}
  history.push({code:code.toUpperCase(),name,hours:Number(hours),period,credits:0,semester:term==='-'?'Sem data':term.replace('/','.'),
   grade:mark==='-'?null:numeric(mark),status:states[status.toUpperCase()]});
 }
 if(!history.length)throw Error('O histórico da IBMR foi identificado, mas as colunas das disciplinas não foram reconhecidas.');
 const detected=text.match(/^Curso:\s*(.+?)(?:\s+Cód\. E-MEC|$)/im)?.[1]||'';
 const version=text.match(/Cód\. currículo:.*? - (\d{4}\.[12](?: \[\d+\])?)/i)?.[1]||'';
 const totals=text.match(/Exigida:\s*(\d+)\s+Cumprida:\s*(\d+)/i);
 const hours=text.match(/^- ATIVIDADES COMPLEMENTARES (\d+) (\d+) /im);
 const requirement=hours?{name:'Atividades complementares',required:Number(hours[1]),completed:Number(hours[2])}:null;
 const currentSemester=history.map(r=>r.semester).filter(t=>t!=='Sem data').sort().at(-1)||new Date().getFullYear()+'.'+(new Date().getMonth()<6?1:2);
 if(totals)warnings.push('Carga horária oficial de '+totals[2]+' h cumpridas de '+totals[1]+' h exigidas.');
 if(history.some(r=>r.status==='exempt'))warnings.push('As dispensas contam como concluídas. As notas de origem das equivalências ficam fora da média.');
 if(extras.length)warnings.push('Componentes extras fora da matriz, sem duplicar horas ou substituir optativas automaticamente — '+extras.join(', ')+'.');
 return {history,detected,version,school:'IBMR',currentSemester,officialHours:totals?Number(totals[2]):null,officialCr:null,requirement,categories:[],warnings,matchEP:false};
}

export function parseHistoryLines(pages) {
  const lines = pages.flat().map(line => line.replace(/\s+/g, ' ').trim());
  const text = lines.join('\n');
  if(/\bIBMR\b/i.test(text)&&/Componente Curricular.*Titula[cç][aã]o/i.test(text)&&/^GRA\d+/im.test(text))return parseIbmr(lines,text);
  const version = text.match(/(?:Vers[aã]o|Matriz(?: curricular)?)\s*:\s*([\w./-]{1,32})/i)?.[1]||'';
  const detected=text.match(/^(?:Curso(?: de gradua[cç][aã]o)?|Gradua[cç][aã]o)\s*:\s*([^\n]{1,150})/im)?.[1]?.split(/\s+(?:Matr[ií]cula|Turno|Vers[aã]o|Curr[ií]culo)\s*:/i)[0]?.trim()||'';
  const school=text.match(/^(?:Institui[cç][aã]o|IES|Faculdade)\s*:\s*([^\n]{1,150})/im)?.[1]?.trim()||(/\bunirio\b/i.test(text)?'UNIRIO':'');
  const matchEP=school.toUpperCase()==='UNIRIO'&&version==='2018/1'&&/engenharia de produ[cç][aã]o/i.test(detected||text);
  const history = [];
  const warnings = [];
  let semester = null;
  let previous = null;
  for (let line of lines) {
    const prefix=line.match(/^(20\d{2})[./-]([12])(?:\s+|$)/);
    if(prefix){semester=prefix[1]+'.'+prefix[2];previous=null;line=line.slice(prefix[0].length);if(!line)continue}
    const term=line.match(/^(?:per[ií]odo|ano\/semestre|semestre)(?:\s+letivo)?\s*:?\s*(20\d{2})[./-]([12])\b/i);
    if(term){semester=term[1]+'.'+term[2];previous=null;continue}

    const heading = line.match(/Per[ií]odo\s*:\s*([12])[º°.]*\s*semestre de\s*(\d{4})/i);
    if (heading) { semester = `${heading[2]}.${heading[1]}`; previous = null; continue; }
    const code = line.match(/^([A-Z0-9][A-Z0-9._/-]{0,31})\s+(.*)$/i);
    if(code && !/\d/.test(code[1]) && !/\s(?:APV|APR|DIS|ASC|MAT|REP|APROVAD[OA]|REPROVAD[OA]|CURSANDO|MATRICULAD[OA]|DISPENSAD[OA])\b/i.test(code[2]))code.length=0;
    if (code?.length) {
      code[1]=code[1].toUpperCase();
      let values = code[2].match(/^(.*?)\s+(\d{1,4})\s+(\d{1,3})\s+(?:(\d+[.,]\d+)\s+)?(\d+[.,]\d+)\s+([A-Z]{2,5})\s*(?:-|–|—)/);
      if(!values){
        const plain=code[2].match(/^(.*?)\s+(\d{1,4})\s*h?\s+(?:(\d{1,2}(?:[.,]\d+)?|[-–])\s+)?(APV|APR|DIS|ASC|MAT|REP|APROVAD[OA]|REPROVAD[OA]|CURSANDO|MATRICULAD[OA]|DISPENSAD[OA])(?:\s*[-–—].*)?$/i);
        if(plain)values=[null,plain[1],plain[2],0,plain[3]?.match(/^\d/)?plain[3]:null,null,plain[4].toUpperCase()];
      }
      if (!values || !semester || (values[4] && numeric(values[4])>10)) {
        warnings.push(`Conferir registro ${code[1]} · linha incompleta.`);
        previous = null;
        continue;
      }
      const rawStatus = values[6];
      const statuses = { APV: 'completed', APR: 'completed', DIS: 'exempt', ASC: 'enrolled', MAT: 'enrolled' };
      const status = statuses[rawStatus] || (/^APROV/.test(rawStatus)?'completed':/^DISP/.test(rawStatus)?'exempt':/^(CURS|MATR)/.test(rawStatus)?'enrolled':'pending');
      if (status==='pending'&&!/^REP/.test(rawStatus)) warnings.push(`${code[1]} · situação ${rawStatus} importada como pendente. Confira o registro.`);
      previous = { code: code[1], name: values[1].trim(), hours: Number(values[2]), credits: Number(values[3]),
        grade: values[4] ? numeric(values[4]) : null, status, rawStatus, semester };
      history.push(previous);
      continue;
    }
    if (previous && line && !/^(?:Total|Per[ií]odo|Coeficiente|Carga|Cr[eé]ditos|[1-7]\s*-|V[aá]lido|Autentica|C[oó]digo|Nota|28256|UNIVERSIDADE|Hist[oó]rico)/i.test(line)) {
      const continuation = line.replace(/\s*(?:nota|\d{5,})\s*$/i, '').trim();
      if (continuation && /^[A-ZÀ-Ý][A-ZÀ-Ý\s:()\-/]*$/.test(continuation) && continuation.length < 100) previous.name += ` ${continuation}`;
    }
    if (/^Total/i.test(line)) previous = null;
  }
  if (!history.length) throw new Error('Não encontramos disciplinas legíveis neste PDF. O formato pode ser diferente ou o PDF pode ser uma imagem. Cadastre as disciplinas manualmente ou importe uma tabela no perfil.');
  const categoryKeys = ['eixo basico', 'eixo profissionalizante', 'eixo especifico', 'disciplinas optativas', 'atividades de extensao', 'trabalho de conclusao de curso', 'estagio curricular supervisionado'];
  const categoryValues = categoryKeys.map(key => {
    const line = lines.find(line => /^\d\s*-/.test(line) && normalizeText(line).includes(key));
    const pair = line?.match(/(\d+)\s*\/\s*(\d+)/);
    return pair ? { required: Number(pair[1]), completed: Number(pair[2]) } : null;
  });
  const crMatch = text.match(/Coeficiente de Rendimento Geral\s*:\s*([\d.,]+)/i);
  const totalLine = lines.find(line => /^Total Geral Carga/i.test(line));
  const hoursMatch = totalLine?.match(/(?:Per[ií]odo|Periodo)\s*:\s*([\d.,]+)/i);
  const semesters = history.map(row => row.semester).sort();
  return { history, categories: categoryValues, officialCr: crMatch ? numeric(crMatch[1]) : null,
    officialHours: hoursMatch ? numeric(hoursMatch[1]) : null, currentSemester: semesters.at(-1), warnings: [...new Set(warnings)], version,detected,school,matchEP };
}

export function courseHistory(records, currentSemester) {
  const ordered = [...records].sort((left, right) => left.semester.localeCompare(right.semester));
  const result = new Map();
  for (const row of ordered) {
    const earlier = result.get(row.code);
    if (earlier && ['completed', 'exempt'].includes(earlier.status) && !['completed', 'exempt'].includes(row.status)) continue;
    result.set(row.code, { ...row, status: row.status === 'enrolled' && row.semester !== currentSemester ? 'pending' : row.status });
  }
  return result;
}

export async function readHistoryPdf(file, onProgress) {
  if (file.size > 20 * 1024 * 1024) throw new Error('O PDF deve ter até 20 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signature = new TextDecoder().decode(bytes.slice(0, 5));
  if (signature !== '%PDF-') throw new Error('Escolha um arquivo PDF válido.');
  const pdfjs = await import('./vendor/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
  task.onPassword = () => task.destroy();
  try {
    const document = await task.promise;
    if (document.numPages > 100) throw new Error('O histórico deve ter até 100 páginas.');
    const pages = [];
    for (let index = 1; index <= document.numPages; index++) {
      onProgress?.(`Lendo página ${index} de ${document.numPages}…`);
      const page = await document.getPage(index);
      const content = await page.getTextContent();
      pages.push(linesFromPdfItems(content.items));
      page.cleanup();
    }
    return parseHistoryLines(pages);
  } catch (error) {
    if (/password|worker.*destroyed/i.test(error.message)) throw new Error('Use uma cópia do histórico que abra sem senha.');
    throw error;
  } finally { await task.destroy(); }
}
