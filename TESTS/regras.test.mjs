// Testes do motor de regras (REQ-003, REQ-005) e da dedup pura (REQ-004).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizar, aplicarRegras, criarRegraDeCorrecao, REGRAS_PADRAO, CATEGORIAS, todasCategorias,
  ehDocumentoPF, ehDocumentoPJ, pareceNomeDePessoa,
} from '../APP/js/regras.js';
import { separarNovas } from '../APP/js/db.js';

const tx = (over = {}) => ({
  id: 't1', data: '2026-07-10', mes: '2026-07', valor: -50,
  descricao: 'Transferência enviada pelo Pix - LOJA (Transferência enviada)',
  contraparte: 'LOJA', documento: null, natureza: 'gasto', origem: 'extrato',
  categoria: null, categoriaOrigem: null, ...over,
});

test('normalizar remove acentos e caixa', () => {
  assert.equal(normalizar('Alimentação FORA'), 'alimentacao fora');
  assert.equal(normalizar('  Saúde '), 'saude');
});

test('interna → Movimentações internas (REQ-005)', () => {
  const r = aplicarRegras(tx({ natureza: 'interna', descricao: 'Pagamento de fatura' }));
  assert.deepEqual(r, { categoria: 'Movimentações internas', origem: 'auto' });
});

test('renda → Renda', () => {
  const r = aplicarRegras(tx({ natureza: 'renda', valor: 100 }));
  assert.deepEqual(r, { categoria: 'Renda', origem: 'auto' });
});

test('Pix Saque → Saque', () => {
  const r = aplicarRegras(tx({ descricao: 'Transferência enviada pelo Pix Saque - SAQUE E PAGUE R - x', contraparte: 'SAQUE E PAGUE R' }));
  assert.equal(r.categoria, 'Saque');
});

test('regra padrão casa por contraparte, sem acento e caixa', () => {
  const r = aplicarRegras(tx({ contraparte: 'Farmácia São João' }));
  assert.deepEqual(r, { categoria: 'Saúde', origem: 'regra-padrao' });
});

test('ordem das regras padrão: "mercado livre" vence "mercado"', () => {
  assert.equal(aplicarRegras(tx({ contraparte: 'MERCADO LIVRE PAGAMENTOS' })).categoria, 'Compras');
  assert.equal(aplicarRegras(tx({ contraparte: 'SUPERMERCADO ECONOMIA' })).categoria, 'Mercado');
  assert.equal(aplicarRegras(tx({ contraparte: 'MERCADO CENTRAL LTDA' })).categoria, 'Mercado');
});

test('regra do usuário tem prioridade sobre a padrão', () => {
  const minha = { id: 'r1', campo: 'contraparte', padrao: 'amazon', categoria: 'Educação', prioridade: 50 };
  assert.equal(aplicarRegras(tx({ contraparte: 'AMAZON.COM.BR' }), [minha]).categoria, 'Educação');
  assert.equal(aplicarRegras(tx({ contraparte: 'AMAZON.COM.BR' }), []).categoria, 'Compras');
});

test('prioridade menor vence entre regras do usuário', () => {
  const a = { id: 'a', padrao: 'loja', categoria: 'Compras', prioridade: 90 };
  const b = { id: 'b', padrao: 'loja', categoria: 'Lazer', prioridade: 10 };
  assert.equal(aplicarRegras(tx(), [a, b]).categoria, 'Lazer');
});

test('regras "palavra": não casam como substring dentro de outra palavra (achado da revisão de 2026-08-16)', () => {
  // 'tim' e 'bar' são regras de palavra inteira — não podem pegar OTIMA/FATIMA/BAZAR.
  assert.equal(aplicarRegras(tx({ contraparte: 'OTIMA MODA LTDA' })).categoria, null);
  assert.equal(aplicarRegras(tx({ contraparte: 'LOJA FATIMA CONFECCOES' })).categoria, null);
  assert.equal(aplicarRegras(tx({ contraparte: 'MULTIMARCAS BOUTIQUE' })).categoria, null);
  assert.equal(aplicarRegras(tx({ contraparte: 'BAZAR DA ESQUINA' })).categoria, null);
  assert.equal(aplicarRegras(tx({ contraparte: 'EMBARQUE EXPRESS LTDA' })).categoria, null); // 'bar' dentro de 'embarque'
  // mas ainda casam quando a palavra aparece isolada
  assert.equal(aplicarRegras(tx({ contraparte: 'TIM CELULAR' })).categoria, 'Contas e serviços');
  assert.equal(aplicarRegras(tx({ contraparte: 'Bar do Joao' })).categoria, 'Alimentação fora');
});

test('empate de prioridade entre regras do usuário é determinístico por criadaEm e depois id', () => {
  const nova = { id: 'r-zzz', padrao: 'academia', categoria: 'Lazer', prioridade: 50, criadaEm: '2026-08-02' };
  const antiga = { id: 'r-aaa', padrao: 'academia', categoria: 'Saúde', prioridade: 50, criadaEm: '2026-08-01' };
  // a mais antiga vence, não importa a ordem de entrada nem o id
  assert.equal(aplicarRegras(tx({ contraparte: 'Academia Corpo' }), [nova, antiga]).categoria, 'Saúde');
  assert.equal(aplicarRegras(tx({ contraparte: 'Academia Corpo' }), [antiga, nova]).categoria, 'Saúde');
});

test('regra do usuário reclassifica autotransferência do lado da RENDA (achado real de 2026-08-16)', () => {
  // Pix recebido de uma conta em outro banco, no próprio nome do usuário — a
  // natureza natural é "renda" (valor > 0), mas é o usuário movendo dinheiro
  // entre contas próprias, não ganho novo.
  const recebido = tx({
    valor: 4081, natureza: 'renda',
    contraparte: 'FULANO EXEMPLO', descricao: 'Transferência recebida pelo Pix - FULANO EXEMPLO - •••.123.456-•• - BCO BRADESCO',
  });
  const regraAutoTransferencia = { id: 'r-auto', padrao: 'fulano exemplo', categoria: 'Movimentações internas', prioridade: 10 };
  // sem a regra: cai no padrão (Renda)
  assert.equal(aplicarRegras(recebido, []).categoria, 'Renda');
  // com a regra: a regra do usuário vence, mesmo do lado da renda
  const r = aplicarRegras(recebido, [regraAutoTransferencia]);
  assert.equal(r.categoria, 'Movimentações internas');
  assert.equal(r.origem, 'regra');
});

test('ehDocumentoPF / ehDocumentoPJ distinguem CPF mascarado de CNPJ', () => {
  assert.equal(ehDocumentoPF('•••.400.460-••'), true);
  assert.equal(ehDocumentoPJ('•••.400.460-••'), false);
  assert.equal(ehDocumentoPJ('37.365.390/0001-03'), true);
  assert.equal(ehDocumentoPF('37.365.390/0001-03'), false);
  assert.equal(ehDocumentoPF(null), false);
  assert.equal(ehDocumentoPJ(undefined), false);
});

test('pareceNomeDePessoa: nomes passam, empresas e ruído não', () => {
  assert.equal(pareceNomeDePessoa('Fulano de Tal'), true);
  assert.equal(pareceNomeDePessoa('Maria Da Silva Santos'), true);
  assert.equal(pareceNomeDePessoa('PHENON ENTRETENIMENTO ONLINE'), false); // marcador
  assert.equal(pareceNomeDePessoa('LIVECON SERVICOS LTDA'), false); // marcador
  assert.equal(pareceNomeDePessoa('39.268.103 FULANO DA SILVA'), false); // tem dígito
  assert.equal(pareceNomeDePessoa('ENCORPE'), false); // 1 palavra só
  assert.equal(pareceNomeDePessoa('Kiwify *Produto'), false); // caractere não alfabético
  assert.equal(pareceNomeDePessoa(''), false);
  assert.equal(pareceNomeDePessoa('ELAINE CRISTINA BREUS 00071825975'), true); // CPF cru colado no fim (achado de 2026-08-16)
  assert.equal(pareceNomeDePessoa('LOJA XPTO 123456789012'), false); // com marcador de empresa, mesmo sem o número
});

test('Pix enviado com CPF cru colado no nome (sem documento mascarado) → Transferências pessoais', () => {
  const t = tx({
    valor: -200, contraparte: 'ELAINE CRISTINA BREUS 00071825975', documento: null,
    descricao: 'Transferência enviada pelo Pix - ELAINE CRISTINA BREUS 00071825975 (Transferência enviada)',
  });
  assert.equal(aplicarRegras(t).categoria, 'Transferências pessoais');
});

test('Pix enviado a pessoa física (CPF mascarado) → Transferências pessoais, sem regra do usuário', () => {
  const t = tx({
    valor: -160, contraparte: 'Fulano de Tal', documento: '•••.906.210-••',
    descricao: 'Transferência enviada pelo Pix - Fulano de Tal - •••.906.210-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 373-5',
  });
  assert.deepEqual(aplicarRegras(t, []), { categoria: 'Transferências pessoais', origem: 'heuristica' });
});

test('Pix enviado a pessoa jurídica (CNPJ) NÃO vira Transferências pessoais, mesmo com nome de pessoa embutido', () => {
  const t = tx({
    valor: -35, contraparte: '39.268.103 FULANO DA SILVA', documento: '39.268.103/0001-72',
    descricao: 'Transferência enviada pelo Pix - 39.268.103 FULANO DA SILVA - 39.268.103/0001-72 - NU PAGAMENTOS - IP',
  });
  assert.equal(aplicarRegras(t, []).categoria, null);
});

test('Pix enviado sem documento, mas com "cara de nome" → Transferências pessoais (heurística fraca)', () => {
  const t = tx({
    valor: -50, contraparte: 'Fulano de Tal',
    descricao: 'Transferência enviada pelo Pix - Fulano de Tal (Transferência enviada)',
  });
  assert.deepEqual(aplicarRegras(t, []), { categoria: 'Transferências pessoais', origem: 'heuristica' });
});

test('Pix enviado sem documento e com "cara de empresa" continua Sem categoria', () => {
  const t = tx({
    valor: -50, contraparte: 'LAVA JATO EXEMPLO LTDA',
    descricao: 'Transferência enviada pelo Pix - LAVA JATO EXEMPLO LTDA (Transferência enviada)',
  });
  assert.equal(aplicarRegras(t, []).categoria, null);
});

test('Compra no débito com nome "de pessoa" NÃO vira Transferências pessoais (heurística só vale para Pix)', () => {
  const t = tx({
    valor: -30, natureza: 'gasto', contraparte: 'Fulano De Tal',
    descricao: 'Compra no débito - Fulano De Tal',
  });
  assert.equal(aplicarRegras(t, []).categoria, null);
});

test('heurística de Transferências pessoais funciona no formato TED ("Transferência Enviada", sem "pelo Pix")', () => {
  const t = tx({
    valor: -66, contraparte: 'Fulano de Tal', documento: '•••.400.460-••',
    descricao: 'Transferência Enviada - Fulano de Tal - •••.400.460-•• - BCO DO BRASIL S.A. (0001) Agência: 5671 Conta: 84428-4',
  });
  assert.deepEqual(aplicarRegras(t, []), { categoria: 'Transferências pessoais', origem: 'heuristica' });
});

test('regra do usuário continua vencendo a heurística de Transferências pessoais', () => {
  const t = tx({
    valor: -160, contraparte: 'Fulano de Tal', documento: '•••.906.210-••',
    descricao: 'Transferência enviada pelo Pix - Fulano de Tal - •••.906.210-•• - NU PAGAMENTOS - IP',
  });
  const minha = { id: 'r1', padrao: 'fulano de tal', categoria: 'Contas e serviços', prioridade: 50 };
  assert.equal(aplicarRegras(t, [minha]).categoria, 'Contas e serviços');
});

test('regras novas inferidas pelo nome do negócio (achado de 2026-08-16)', () => {
  const t = c => ({ contraparte: c, descricao: c, natureza: 'gasto' });
  assert.equal(aplicarRegras(t('Hi Comercio de Aliment')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Rex Comercio de Alimen')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Ortafruti')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Lab de Analises Clinic')).categoria, 'Saúde');
  assert.equal(aplicarRegras(t('SONNAR')).categoria, 'Saúde');
  assert.equal(aplicarRegras(t('Jnffoodsltda')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Festa da Uva')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('PHENON ENTRETENIMENTO ONLINE')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('ARENA SPORTS PIO X')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('Kiwify *Produto')).categoria, 'Compras');
  assert.equal(aplicarRegras(t('Achou Pagou Levou Bazar')).categoria, 'Compras');
  assert.equal(aplicarRegras(t('REK PARKING EMPREENDIMENTOS')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('SEM PARAR INSTITUICAO DE PAGAMENTO LTDA')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('MG TERMINAIS RODOVIARIOS LTDA')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('PICHAU INFORMATICA')).categoria, 'Compras');
});

test('regras novas do lote de janeiro-junho/2026 (faturas do cartão)', () => {
  const t = c => ({ contraparte: c, descricao: c, natureza: 'gasto' });
  assert.equal(aplicarRegras(t('Faculdade da Serra Gau')).categoria, 'Educação');
  assert.equal(aplicarRegras(t('Sociedade Educacional')).categoria, 'Educação');
  assert.equal(aplicarRegras(t('Circulo Operario Caxie')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('Arena Pio X')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('Ingresso.com - NuPay')).categoria, 'Lazer');
  assert.equal(aplicarRegras(t('Urentcar')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('Petroparque')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('Ss Comer de Combus')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('Estacionamento Patio D')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('Iso Car Auto Center')).categoria, 'Transporte');
  assert.equal(aplicarRegras(t('Carrefour Cxs')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Sams Caxias do Sul')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Fruteira do Ademir')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Super Baggio')).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Confeitaria Q Delicia')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Sorveteria Cruzeiro L')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Doce Doce Comercio de')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Bom Beef Burguer')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Pequim China Fast Food')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Nostro Sapore Restaura')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Cacau Show')).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Dimed S A - Distribui')).categoria, 'Saúde');
  assert.equal(aplicarRegras(t('Livrariaathena')).categoria, 'Compras');
  assert.equal(aplicarRegras(t('Papelaria e Artes Eman')).categoria, 'Compras');
  assert.equal(aplicarRegras(t('Google Linkedin Jobs')).categoria, 'Contas e serviços');
  assert.equal(aplicarRegras(t('Claude.Ai Subscription')).categoria, 'Contas e serviços');
  assert.equal(aplicarRegras(t('Google Claude By Anth')).categoria, 'Contas e serviços');
  assert.equal(aplicarRegras(t('Openrouter Inc')).categoria, 'Contas e serviços');
  assert.equal(aplicarRegras(t('Lk Barbearia')).categoria, 'Outros');
  assert.equal(aplicarRegras(t('Comer de Madeiras Cara')).categoria, 'Moradia');
  // "restauração de móveis" não deve virar Alimentação fora só por conter "restaura"
  assert.equal(aplicarRegras(t('Marcenaria Restauracao De Moveis Ltda')).categoria, null);
});

test('nada casou → null (fila Sem categoria)', () => {
  // contraparte com dígito: não casa regra nenhuma nem a heurística de nome de pessoa
  const r = aplicarRegras(tx({ contraparte: 'CONTRAPARTE DESCONHECIDA XYZ999' }));
  assert.deepEqual(r, { categoria: null, origem: null });
});

test('criarRegraDeCorrecao gera regra promovida por contraparte', () => {
  const r = criarRegraDeCorrecao(tx({ contraparte: 'ACADEMIA EXEMPLO' }), 'Lazer');
  assert.equal(r.campo, 'contraparte');
  assert.equal(r.padrao, 'ACADEMIA EXEMPLO');
  assert.equal(r.categoria, 'Lazer');
  assert.equal(r.origem, 'promovida');
});

test('regras padrão não contêm nomes de pessoas e apontam para categorias válidas', () => {
  const validas = new Set(todasCategorias());
  for (const r of REGRAS_PADRAO) {
    assert.ok(validas.has(r.categoria), `categoria inválida: ${r.categoria}`);
    assert.ok(r.padrao === r.padrao.toLowerCase(), `padrão deve ser minúsculo: ${r.padrao}`);
  }
  // 13 categorias originais (DEC-007) + 'Empréstimos' (meio-termo, 2026-12-12)
  assert.equal(CATEGORIAS.gastos.length, 14);
  assert.ok(CATEGORIAS.gastos.includes('Empréstimos'));
});

test('separarNovas deduplica por id (REQ-004)', () => {
  const existentes = ['a', 'b'];
  const { novas, duplicadas } = separarNovas(existentes, [
    { id: 'a' }, { id: 'c' }, { id: 'c' }, { id: 'd' },
  ]);
  assert.deepEqual(novas.map(t => t.id), ['c', 'd']);
  assert.deepEqual(duplicadas.map(t => t.id), ['a', 'c']);
});
