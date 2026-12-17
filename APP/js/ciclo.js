// Ciclo do salário: o "mês" do app vai do dia em que o salário entra até a
// véspera do próximo (ele zera o cartão no dia 10, junto com o salário).
// Puro, sem DOM. A data real e o mês de calendário de cada lançamento NÃO
// mudam no banco — só o agrupamento na tela.

const pad = n => String(n).padStart(2, '0');
export function somarMesCiclo(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/**
 * Dia em que cada ciclo começa: a data do salário daquele mês (entre os dias
 * 1 e 20), ou o dia padrão quando o salário não aparece.
 * @param datasSalario ['AAAA-MM-DD', ...]
 */
export function criarCiclos(datasSalario, diaPadrao = 10) {
  const inicio = new Map();
  for (const d of [...datasSalario].sort()) {
    const dia = Number(d.slice(8, 10));
    const mes = d.slice(0, 7);
    if (dia >= 1 && dia <= 20 && !inicio.has(mes)) inicio.set(mes, d);
  }
  const inicioDe = mes => inicio.get(mes) || `${mes}-${pad(diaPadrao)}`;
  // ciclo de uma data: o mês cujo início já passou
  const cicloDe = data => {
    const mes = data.slice(0, 7);
    return data >= inicioDe(mes) ? mes : somarMesCiclo(mes, -1);
  };
  // último dia do ciclo = véspera do início do próximo
  const fimDe = mes => {
    const prox = new Date(inicioDe(somarMesCiclo(mes, 1)) + 'T12:00:00Z');
    prox.setUTCDate(prox.getUTCDate() - 1);
    return prox.toISOString().slice(0, 10);
  };
  return { cicloDe, inicioDe, fimDe };
}

// Datas de salário: entradas de renda >= 70% da renda do plano.
export function datasDeSalario(txs, renda, ehRenda) {
  if (!(renda > 0)) return [];
  return txs.filter(t => t.valor >= renda * 0.7 && ehRenda(t)).map(t => t.data);
}
