// Categorias aprovadas (DEC-007) e motor de regras de categorização (REQ-003).
// Funções puras — sem DOM, sem IndexedDB (testáveis em Node).
import { ehSaque } from './parser-extrato.js';

export const CATEGORIAS = {
  gastos: ['Mercado', 'Alimentação fora', 'Moradia', 'Contas e serviços', 'Transporte',
    'Saúde', 'Educação', 'Lazer', 'Compras', 'Impostos e taxas',
    'Transferências pessoais', 'Saque', 'Outros',
    // Meio-termo (2026-12-12): dinheiro emprestado a alguém que vai devolver.
    // Fica nesta lista só pra aparecer nos dropdowns; o cálculo (naturezaEfetiva)
    // trata como nem gasto nem renda.
    'Empréstimos'],
  especiais: ['Renda', 'Movimentações internas'],
};
export const SEM_CATEGORIA = 'Sem categoria';

export function todasCategorias() {
  return [...CATEGORIAS.gastos, ...CATEGORIAS.especiais];
}

// minúsculas + sem acentos, para comparação de padrões
export function normalizar(s) {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Regras padrão embutidas (apenas padrões GENÉRICOS/empresas — nunca nomes de
// pessoas: este código é publicado na Cloudflare Pages; regras pessoais ficam
// no IndexedDB do navegador do usuário). Ordem importa: primeira que casar vence.
export const REGRAS_PADRAO = [
  { padrao: 'iof de', categoria: 'Impostos e taxas' },
  { padrao: 'mercado livre', categoria: 'Compras' },
  { padrao: 'mercadolivre', categoria: 'Compras' },
  { padrao: 'supermerc', categoria: 'Mercado' },
  { padrao: 'mercado', categoria: 'Mercado' },
  { padrao: 'atacad', categoria: 'Mercado' },
  { padrao: 'hortifrut', categoria: 'Mercado' },
  { padrao: 'zaffari', categoria: 'Mercado' },
  { padrao: 'andreazza', categoria: 'Mercado' },
  { padrao: 'carrefour', categoria: 'Mercado' },
  { padrao: 'fruteira', categoria: 'Mercado' },
  { padrao: 'baggio', categoria: 'Mercado' },
  { padrao: 'sams', categoria: 'Mercado', palavra: true }, // Sam's Club
  { padrao: 'padaria', categoria: 'Alimentação fora' },
  { padrao: 'cafeteria', categoria: 'Alimentação fora' },
  { padrao: 'cafe', categoria: 'Alimentação fora' },
  { padrao: 'mc donald', categoria: 'Alimentação fora' },
  { padrao: 'mcdonald', categoria: 'Alimentação fora' },
  { padrao: 'outback', categoria: 'Alimentação fora' },
  { padrao: 'sushi', categoria: 'Alimentação fora' },
  { padrao: 'risson', categoria: 'Alimentação fora' },
  { padrao: 'serrandon', categoria: 'Alimentação fora' }, // restaurante "Ser Randon" (achado de 2026-08-17, dados reais)
  { padrao: 'bar', categoria: 'Alimentação fora', palavra: true },
  { padrao: 'pizz', categoria: 'Alimentação fora' },
  { padrao: 'restaurante', categoria: 'Alimentação fora' },
  { padrao: 'sapore', categoria: 'Alimentação fora' }, // "sabor" em italiano — comum em nome de restaurante; cobre "Nostro Sapore Restaura[nte]" truncado
  { padrao: 'lanch', categoria: 'Alimentação fora' },
  { padrao: 'ifood', categoria: 'Alimentação fora' },
  { padrao: 'fast food', categoria: 'Alimentação fora' },
  { padrao: 'delicias', categoria: 'Alimentação fora' },
  { padrao: 'doce doce', categoria: 'Alimentação fora' },
  { padrao: 'confeitaria', categoria: 'Alimentação fora' },
  { padrao: 'sorveteria', categoria: 'Alimentação fora' },
  { padrao: 'cacau', categoria: 'Alimentação fora' }, // "Cacau Show" e lojas de chocolate/açaí com "cacau" no nome
  { padrao: 'burguer', categoria: 'Alimentação fora' },
  { padrao: 'burger', categoria: 'Alimentação fora' },
  { padrao: 'galeteria', categoria: 'Alimentação fora' }, // restaurante de galeto, comum na Serra Gaúcha
  { padrao: 'bugio eco', categoria: 'Alimentação fora' }, // restaurante em Caxias do Sul (confirmado pelo usuário)
  { padrao: 'rocca garden', categoria: 'Alimentação fora' }, // garden bar/gastronomia em Caxias do Sul
  { padrao: 'val belluna', categoria: 'Alimentação fora' }, // rede de restaurantes (Comércio de Alimentos) em Caxias do Sul
  { padrao: 'sirene', categoria: 'Alimentação fora' }, // rede de fish & chips
  { padrao: 'mokai', categoria: 'Alimentação fora' }, // Mokai Express, delivery de sushi
  { padrao: 'anota ai', categoria: 'Alimentação fora' }, // plataforma de pedidos de restaurante
  { padrao: 'caxias em dobro', categoria: 'Alimentação fora' }, // app de cupons de restaurante em Caxias do Sul
  { padrao: 'beco do dude', categoria: 'Alimentação fora' }, // cervejaria/cafeteria em Caxias do Sul
  { padrao: 'talharim', categoria: 'Alimentação fora' },
  { padrao: 'pelegrino', categoria: 'Alimentação fora' },
  { padrao: 'freshtogo', categoria: 'Alimentação fora' },
  { padrao: 'fabbrica', categoria: 'Alimentação fora' },
  { padrao: 'kreps', categoria: 'Alimentação fora' }, // salgado típico gaúcho
  { padrao: 'bakery', categoria: 'Alimentação fora' },
  { padrao: 'acai', categoria: 'Alimentação fora' },
  { padrao: 'pappatuti', categoria: 'Alimentação fora' },
  { padrao: 'quintal', categoria: 'Alimentação fora' },
  { padrao: 'kalzone', categoria: 'Alimentação fora' },
  { padrao: 'caffea', categoria: 'Alimentação fora' },
  { padrao: 'coxinha', categoria: 'Alimentação fora' },
  { padrao: 'labaredas', categoria: 'Alimentação fora' },
  { padrao: 'villagio', categoria: 'Alimentação fora' },
  { padrao: 'obrabar', categoria: 'Alimentação fora' },
  { padrao: 'pastelaria', categoria: 'Alimentação fora' },
  { padrao: 'croasonho', categoria: 'Alimentação fora' },
  { padrao: 'ifd*', categoria: 'Alimentação fora' }, // prefixo do gateway do iFood (pedido processado por outro nome de loja)
  { padrao: 'casa do bolo', categoria: 'Alimentação fora' },
  { padrao: 'comercio de sobrem', categoria: 'Alimentação fora' }, // "Comércio de Sobremesas" truncado
  { padrao: 'sabor gastronomico', categoria: 'Alimentação fora' },
  { padrao: 'pao e maria', categoria: 'Alimentação fora' },
  { padrao: 'paradouro do suco', categoria: 'Alimentação fora' },
  { padrao: 'alfajor', categoria: 'Alimentação fora' },
  { padrao: 'caracol chocolates', categoria: 'Alimentação fora' },
  { padrao: 'casa sirtoli', categoria: 'Alimentação fora' }, // café & bistrô em Caxias do Sul
  { padrao: 'veio loco', categoria: 'Alimentação fora' }, // pub/gastrobar em Caxias do Sul
  { padrao: 'cervejaria', categoria: 'Alimentação fora' },
  { padrao: 'ordeobarde', categoria: 'Alimentação fora' }, // mesma cervejaria/bar "Ordeo", nome truncado de outro jeito
  { padrao: 'zig *level', categoria: 'Alimentação fora' }, // bar/pizzaria (Level Cult / Level Pizza)
  { padrao: 'tenda serra e mar', categoria: 'Alimentação fora' }, // lancheria/produtos coloniais no litoral gaúcho
  { padrao: 'sarau home', categoria: 'Alimentação fora' }, // cachaçaria/bar em Caxias do Sul
  { padrao: 'oh bruder', categoria: 'Alimentação fora' }, // rede de café/brunch (Oh Brüder)
  { padrao: 'alligator steakhouse', categoria: 'Alimentação fora' },
  { padrao: 'nostro molino', categoria: 'Alimentação fora' }, // mesma linha de restaurantes "Nostro Sapore"
  { padrao: 'farmacia', categoria: 'Saúde' },
  { padrao: 'drogaria', categoria: 'Saúde' },
  { padrao: 'panvel', categoria: 'Saúde' },
  { padrao: 'unimed', categoria: 'Saúde' },
  { padrao: 'clinica', categoria: 'Saúde' },
  { padrao: 'laborator', categoria: 'Saúde' },
  { padrao: 'analises clinic', categoria: 'Saúde' }, // "Análises Clínicas" truncado pelo Nubank
  { padrao: 'sonnar', categoria: 'Saúde' }, // clínica de diagnóstico por imagem (raio-x/ultrassom)
  { padrao: 'dimed', categoria: 'Saúde' }, // distribuidora farmacêutica (dona da Panvel)
  { padrao: 'encorpe', categoria: 'Saúde' }, // clínica de fisioterapia/medicina esportiva em Caxias do Sul
  { padrao: 'hosp fab', categoria: 'Saúde' }, // Hosp Fab Equipamentos Hospitalares, loja de artigos médicos
  { padrao: '7 seven suplementos', categoria: 'Saúde' },
  { padrao: 'uber', categoria: 'Transporte' },
  { padrao: '99app', categoria: 'Transporte' },
  { padrao: 'posto', categoria: 'Transporte' },
  { padrao: 'combustivel', categoria: 'Transporte' },
  { padrao: 'combus', categoria: 'Transporte' }, // "Comércio de Combustível" truncado
  { padrao: 'petroparque', categoria: 'Transporte' },
  { padrao: 'parking', categoria: 'Transporte' },
  { padrao: 'estacionamento', categoria: 'Transporte' },
  { padrao: 'bicho da graxa', categoria: 'Transporte' }, // lava-jato/estética automotiva
  { padrao: 'sem parar', categoria: 'Transporte' }, // tag de pedágio automático
  { padrao: 'rodoviari', categoria: 'Transporte' }, // terminal/estação rodoviária
  { padrao: 'urentcar', categoria: 'Transporte' }, // aluguel de carro
  { padrao: 'isocar', categoria: 'Transporte' },
  { padrao: 'auto center', categoria: 'Transporte' },
  { padrao: 'auto eletrica', categoria: 'Transporte' },
  { padrao: 'sim', categoria: 'Transporte', palavra: true }, // rede de postos/conveniência SIM (RS/SC/PR)
  { padrao: 'sander', categoria: 'Transporte', palavra: true }, // rede de postos Sander (RS)
  { padrao: 'via costeira', categoria: 'Transporte' }, // pedágio
  { padrao: 'via sul', categoria: 'Transporte' }, // pedágio
  { padrao: 'central pecas', categoria: 'Transporte' }, // loja de peças automotivas
  { padrao: 'bcr com de comb', categoria: 'Transporte' }, // "Comércio de Combustível" truncado de outro jeito
  { padrao: 'receita federal', categoria: 'Impostos e taxas' },
  { padrao: 'prefeitura', categoria: 'Impostos e taxas' },
  { padrao: 'imobiliaria', categoria: 'Moradia' },
  { padrao: 'imoveis', categoria: 'Moradia' },
  { padrao: 'condominio', categoria: 'Moradia' },
  { padrao: 'aluguel', categoria: 'Moradia' },
  { padrao: 'terra e verde', categoria: 'Moradia' }, // floricultura/paisagismo em Caxias do Sul
  { padrao: 'viveiros', categoria: 'Moradia' }, // viveiro de plantas
  { padrao: 'netflix', categoria: 'Lazer' },
  { padrao: 'spotify', categoria: 'Lazer' },
  { padrao: 'steam', categoria: 'Lazer' },
  { padrao: 'cinema', categoria: 'Lazer' },
  { padrao: 'youtube', categoria: 'Lazer' },
  { padrao: 'tinder', categoria: 'Lazer' },
  { padrao: 'entretenimento', categoria: 'Lazer' },
  { padrao: 'festa', categoria: 'Lazer' },
  { padrao: 'sports', categoria: 'Lazer' },
  { padrao: 'arena pio', categoria: 'Lazer' },
  { padrao: 'circulo operario', categoria: 'Lazer' }, // clube social/esportivo
  { padrao: 'ingresso.com', categoria: 'Lazer' }, // venda de ingressos para eventos
  { padrao: 'sympla', categoria: 'Lazer' }, // venda de ingressos para eventos
  { padrao: 'shotgun', categoria: 'Lazer' }, // venda de ingressos para eventos
  { padrao: 'bowling', categoria: 'Lazer' },
  { padrao: 'ceu de verao', categoria: 'Lazer' }, // eventos de verão no litoral gaúcho (Atlântida)
  { padrao: 'eros pousada', categoria: 'Lazer' },
  { padrao: 'airbnb', categoria: 'Lazer' }, // hospedagem/viagem
  { padrao: 'vakinha', categoria: 'Lazer' }, // plataforma de vaquinha/crowdfunding
  { padrao: 'ginasiosaocir', categoria: 'Lazer' }, // Ginásio de Esportes São Ciro, Caxias do Sul
  { padrao: 'sociedade educacional', categoria: 'Educação' },
  { padrao: 'faculdade da serra', categoria: 'Educação' }, // FSG, parcelas de mensalidade
  { padrao: 'fsg', categoria: 'Educação', palavra: true }, // Centro Universitário da Serra Gaúcha, outras formas do nome
  { padrao: 'udemy', categoria: 'Educação' }, // plataforma de cursos online
  { padrao: 'anthropic', categoria: 'Contas e serviços' },
  { padrao: 'claude.ai', categoria: 'Contas e serviços' },
  { padrao: 'google claude', categoria: 'Contas e serviços' },
  { padrao: 'openrouter', categoria: 'Contas e serviços' },
  { padrao: 'linkedin', categoria: 'Contas e serviços' },
  { padrao: 'openai', categoria: 'Contas e serviços' }, // assinatura ChatGPT
  { padrao: 'ppro *microsoft', categoria: 'Contas e serviços' },
  { padrao: 'amazon', categoria: 'Compras' },
  { padrao: 'magalu', categoria: 'Compras' },
  { padrao: 'shopee', categoria: 'Compras' },
  { padrao: 'kiwify', categoria: 'Compras' },
  { padrao: 'pichau', categoria: 'Compras' }, // loja de informática/hardware
  { padrao: 'achou pagou levou', categoria: 'Compras' },
  { padrao: 'livraria', categoria: 'Compras' },
  { padrao: 'papelaria', categoria: 'Compras' },
  { padrao: 'agropecuaria', categoria: 'Compras' }, // ração/produtos para animais
  { padrao: 'time line', categoria: 'Compras' }, // Time Line Indústria de Confecções — roupas
  { padrao: 'lojas renner', categoria: 'Compras' },
  { padrao: 'riachuelo', categoria: 'Compras' },
  { padrao: 'cea', categoria: 'Compras', palavra: true }, // loja de roupas C&A, aparece como "Cea" no extrato
  { padrao: 'centauro', categoria: 'Compras' }, // loja de artigos esportivos
  { padrao: 'decathlon', categoria: 'Compras' },
  { padrao: 'petz', categoria: 'Compras' }, // petshop
  { padrao: 'tramontina', categoria: 'Compras' }, // utensílios de cozinha
  { padrao: 'oboticario', categoria: 'Compras' },
  { padrao: 'mm comercio de meias', categoria: 'Compras' },
  { padrao: 'karimbaspapearia', categoria: 'Compras' }, // papelaria
  { padrao: 'tabacaria', categoria: 'Compras' },
  { padrao: 'comercio de alime', categoria: 'Mercado' }, // "Comércio de Alimentos" truncado pelo Nubank em pontos variáveis
  { padrao: 'fruti', categoria: 'Mercado' }, // hortifruti
  { padrao: 'mercearia', categoria: 'Mercado' },
  { padrao: 'comercio de bebid', categoria: 'Mercado' },
  { padrao: 'conveniencia', categoria: 'Mercado' },
  { padrao: 'armazem', categoria: 'Mercado' },
  { padrao: 'produtos alimenticios', categoria: 'Mercado' },
  { padrao: 'super crisan', categoria: 'Mercado' },
  { padrao: 'aprocampo', categoria: 'Mercado' }, // açougue (Aprocampo Carnes Especiais) em Caxias do Sul
  { padrao: 'emporio minuano', categoria: 'Mercado' },
  { padrao: 'foods', categoria: 'Alimentação fora' },
  { padrao: 'madeiras', categoria: 'Moradia' }, // comércio de madeiras
  { padrao: 'barbearia', categoria: 'Outros' },
  { padrao: 'vivo', categoria: 'Contas e serviços' },
  { padrao: 'claro', categoria: 'Contas e serviços' },
  { padrao: 'tim', categoria: 'Contas e serviços', palavra: true },
  { padrao: 'internet', categoria: 'Contas e serviços' },
  { padrao: 'energia', categoria: 'Contas e serviços' },
  { padrao: 'nic. br', categoria: 'Contas e serviços' },
  { padrao: 'nic.br', categoria: 'Contas e serviços' },
];

const escaparRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// O Nubank já diz, no próprio documento mascarado, se o destinatário do Pix
// é pessoa física (CPF) ou jurídica (CNPJ) — sinal mais confiável que tentar
// adivinhar pelo nome. Usado pela heurística de "Transferências pessoais"
// abaixo, para Pix ENVIADO sem regra específica.
export function ehDocumentoPF(documento) {
  return /^•{3}\.\d{3}\.\d{3}-•{2}$/.test(documento || '');
}
export function ehDocumentoPJ(documento) {
  return /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(documento || '');
}

// Marcadores que indicam pessoa JURÍDICA no nome (quando o Nubank não informa
// o documento — forma curta do Pix, "Fulano (Transferência enviada)").
const MARCADORES_EMPRESA = [
  // formas jurídicas e termos corporativos
  'ltda', 'eireli', ' me ', 's.a', 'comercio', 'servicos', 'representa',
  'instituicao', 'pagamentos', 'participa', 'industria', 'cooperativa',
  'associacao', 'sociedade', 'clinica', 'instituto', 'fundacao', 'tecnologia',
  'entretenimento', 'unipart', 'ip)', 'nu pagamentos',
  // nomes comuns de pequeno comércio (evita falso positivo tipo "Barbearia do Zé")
  'loja', 'barbearia', 'bazar', 'boutique', 'multimarcas', 'salao', 'oficina',
  'mercearia', 'acougue', 'confec', 'moda', 'estetica', 'papelaria',
  'autopecas', 'petshop', 'pet shop', 'distribuidora', 'atacad', 'varejo',
];

// Heurística fraca (só usada sem documento): "parece" um nome de pessoa —
// 2 a 5 palavras alfabéticas, sem dígito, sem marcador de empresa.
// Alguns Pix vêm com o CPF cru colado no fim do nome, sem máscara nem campo
// documento separado (ex.: "ELAINE CRISTINA BREUS 00071825975" — achado de
// 2026-08-16); removemos esse bloco de dígitos antes de avaliar o nome.
export function pareceNomeDePessoa(contraparte) {
  const s = (contraparte || '').trim().replace(/\s+\d{6,}$/, '');
  if (!s || /\d/.test(s)) return false;
  if (MARCADORES_EMPRESA.some(m => normalizar(s).includes(m))) return false;
  const palavras = s.split(/\s+/).filter(Boolean);
  if (palavras.length < 2 || palavras.length > 5) return false;
  return palavras.every(p => /^[A-Za-zÀ-ÖØ-öø-ÿ'.-]+$/.test(p));
}

function casa(tx, regra) {
  const alvo = normalizar(regra.campo === 'descricao' ? tx.descricao : tx.contraparte);
  const padrao = normalizar(regra.padrao);
  if (!padrao) return false;
  // palavra: casa só a palavra inteira — evita 'tim' dentro de OTIMA/FATIMA,
  // 'bar' dentro de BAZAR/BARBEARIA etc.
  if (regra.palavra) return new RegExp(`(^|[^a-z0-9])${escaparRegex(padrao)}([^a-z0-9]|$)`).test(alvo);
  return alvo.includes(padrao);
}

// Decide a categoria de uma transação. Precedência:
// 1. natureza interna → "Movimentações internas"   (REQ-005 — rótulo inequívoco do
//    próprio Nubank: Pagamento de fatura, Aplicação/Resgate RDB; não é sobreposta por
//    regra porque não há ambiguidade a resolver)
// 2. regras do usuário (prioridade crescente; empate = criadaEm mais antiga, depois id)
//    — rodam ANTES do padrão de renda/saque, para que o usuário possa reclassificar
//    até transferências recebidas que só ele sabe que são autotransferência (ex.:
//    Pix de/para uma conta em outro banco no próprio nome — entra como "renda" ou
//    "gasto" pelo sinal, mas é o usuário movendo o próprio dinheiro)
// 3. natureza renda   → "Renda"
// 4. Pix Saque        → "Saque"
// 5. regras padrão embutidas (ordem da lista)
// 6. Pix ENVIADO para pessoa física (sem regra própria) → "Transferências pessoais"
//    — o Nubank informa CPF mascarado no documento quando disponível (alta
//    confiança); sem documento, cai numa heurística de nome mais fraca.
// 7. nada casou → null (fila "Sem categoria")
export function aplicarRegras(tx, regrasUsuario = []) {
  if (tx.natureza === 'interna') return { categoria: 'Movimentações internas', origem: 'auto' };
  const ordenadas = [...regrasUsuario].sort((a, b) =>
    (a.prioridade ?? 100) - (b.prioridade ?? 100)
    || String(a.criadaEm ?? '').localeCompare(String(b.criadaEm ?? ''))
    || String(a.id ?? '').localeCompare(String(b.id ?? '')));
  for (const r of ordenadas) {
    if (casa(tx, { campo: r.campo || 'contraparte', padrao: r.padrao, palavra: r.palavra })) {
      return { categoria: r.categoria, origem: 'regra' };
    }
  }
  if (tx.natureza === 'renda') return { categoria: 'Renda', origem: 'auto' };
  if (ehSaque(tx.descricao)) return { categoria: 'Saque', origem: 'auto' };
  for (const r of REGRAS_PADRAO) {
    if (casa(tx, { campo: 'contraparte', padrao: r.padrao, palavra: r.palavra })) {
      return { categoria: r.categoria, origem: 'regra-padrao' };
    }
  }
  if (/^Transferência enviada(?: pelo Pix)? - /i.test(tx.descricao)) {
    if (ehDocumentoPF(tx.documento)) return { categoria: 'Transferências pessoais', origem: 'heuristica' };
    if (!ehDocumentoPJ(tx.documento) && pareceNomeDePessoa(tx.contraparte)) {
      return { categoria: 'Transferências pessoais', origem: 'heuristica' };
    }
  }
  return { categoria: null, origem: null };
}

// Promove uma correção manual a regra permanente (REQ-003).
export function criarRegraDeCorrecao(tx, categoria) {
  return {
    id: 'r-' + tx.id,
    campo: 'contraparte',
    padrao: tx.contraparte,
    categoria,
    prioridade: 50,
    origem: 'promovida',
    criadaEm: tx.data,
  };
}
