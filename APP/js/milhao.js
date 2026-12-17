// Projeção até R$ 1 milhão EM DINHEIRO DE HOJE. Puro, sem DOM.
// Aporte e saídas são em R$ de hoje e sobem com a inflação (o salário é
// reajustado pelo dissídio) — senão a inflação "come" o aporte e a conta fica
// pessimista demais.
import { somarMeses } from './rateio.js';

/**
 * @param o.base       patrimônio de partida
 * @param o.mesInicio  primeiro mês de aporte ('AAAA-MM')
 * @param o.aporte     mes => quanto guarda no mês (R$ de hoje)
 * @param o.entrada    mes => saída única no mês (R$ de hoje; ex.: entrada do apê)
 * @param o.taxas      mes => { rendMes, inflMes }
 * @param o.alvo       em R$ de hoje (padrão 1 mi)
 * @param o.marcos     outros alvos (R$ de hoje) pra saber quando passa
 * @returns { meses|null, nominal, marcos: {valor: meses} }
 */
export function projetar(o) {
  const alvo = o.alvo ?? 1e6;
  const marcos = [...(o.marcos || []), alvo];
  const entrada = o.entrada || (() => 0);
  const achou = {};
  let v = o.base, deflator = 1;
  for (let k = 1; k <= (o.maxMeses ?? 720); k++) {
    const mes = somarMeses(o.mesInicio, k - 1);
    const t = o.taxas(mes);
    deflator *= 1 + t.inflMes;
    v = v * (1 + t.rendMes) + (o.aporte(mes) - entrada(mes)) * deflator;
    const real = v / deflator;
    for (const m of marcos) if (achou[m] == null && real >= m) achou[m] = k;
    if (real >= alvo) return { meses: k, nominal: v, marcos: achou };
  }
  return { meses: null, nominal: v, marcos: achou };
}

// Tesouro IPCA+ (taxa real contratada) líquido de IR 15% e custódia B3 0,20%/ano.
export function rendMesIpcaMais(taxaReal, ipcaAno, ir = 0.15, custodia = 0.002) {
  const bruto = (1 + taxaReal) * (1 + ipcaAno) - 1;
  const liquido = bruto * (1 - ir) - custodia;
  return Math.pow(1 + liquido, 1 / 12) - 1;
}
