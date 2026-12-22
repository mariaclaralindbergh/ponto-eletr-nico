import { getStore } from "@netlify/blobs";

export const config = { schedule: "0 21 * * *" };

const cabecalhos = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

const resposta = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: cabecalhos });

const TIPOS = { entrada: "Entrada", saida_almoco: "Saída almoço", retorno_almoco: "Retorno almoço", saida: "Saída" };

const hojeBrasilia = (ts = Date.now()) => new Date(ts - 3 * 3600 * 1000).toISOString().slice(0, 10);

const escapar = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const minutosDe = (h) => {
  const [a, b] = String(h || "").split(":").map(Number);
  return Number.isInteger(a) && Number.isInteger(b) ? a * 60 + b : null;
};

const fmtMin = (n) => `${Math.floor(n / 60)}h${String(n % 60).padStart(2, "0")}`;

async function carregarRegistros() {
  const loja = getStore("registros-ponto");
  const cadastro = await loja.get("cadastro", { type: "json" });
  const nomes = {};
  for (const u of cadastro?.usuarios || []) nomes[u.id] = u.nome;

  const { blobs } = await loja.list({ prefix: "pacote-" });
  const pacotes = (await Promise.all(blobs.map((b) => loja.get(b.key, { type: "json" })))).filter(Boolean);

  const porId = new Map();
  for (const p of pacotes) {
    for (const r of p.registros || []) {
      if (!r || !r.id || porId.has(r.id)) continue;
      porId.set(r.id, { ...r, nome: nomes[r.usuarioId] || p.nome || "Sem nome" });
    }
  }
  return [...porId.values()];
}

function montarRelatorio(registros, dia) {
  const doDia = registros.filter((r) => r.data === dia);
  const grupos = {};
  for (const r of doDia) (grupos[r.nome] ||= []).push(r);

  const nomes = Object.keys(grupos).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const [ano, mes, dd] = dia.split("-");
  const dataBR = `${dd}/${mes}/${ano}`;

  let linhas = "";
  for (const nome of nomes) {
    const itens = grupos[nome].sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
    let total = 0;
    for (let i = 0; i + 1 < itens.length; i += 2) {
      const entrada = minutosDe(itens[i].hora);
      const saida = minutosDe(itens[i + 1].hora);
      if (entrada !== null && saida !== null && saida > entrada) total += saida - entrada;
    }
    const batidas = itens.map((i) => `${escapar(TIPOS[i.tipo] || i.tipo)} ${escapar(i.hora)}`).join(" · ");
    const aberta = itens.length % 2 === 1 ? " (saída em aberto)" : "";
    linhas += `<tr><td style="padding:8px;border-bottom:1px solid #ddd"><strong>${escapar(nome)}</strong></td><td style="padding:8px;border-bottom:1px solid #ddd">${batidas}</td><td style="padding:8px;border-bottom:1px solid #ddd;text-align:center">${fmtMin(total)}${aberta}</td></tr>`;
  }

  const corpoTabela = nomes.length
    ? `<table style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px"><thead><tr><th style="text-align:left;padding:8px;background:#f2f2f2">Funcionário</th><th style="text-align:left;padding:8px;background:#f2f2f2">Batidas</th><th style="padding:8px;background:#f2f2f2">Trabalhado</th></tr></thead><tbody>${linhas}</tbody></table>`
    : `<p style="font-family:Arial,sans-serif">Nenhum registro de ponto foi feito em ${dataBR}.</p>`;

  const html = `<div style="font-family:Arial,sans-serif;color:#222"><h2 style="margin:0 0 4px">Relatório de ponto: ${dataBR}</h2><p style="margin:0 0 16px;color:#666">Casas Potiguar · ${doDia.length} registro(s) no dia</p>${corpoTabela}</div>`;

  return { assunto: `Relatório de ponto - ${dataBR}`, html, total: doDia.length };
}

async function enviarEmail(assunto, html) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: process.env.EMAIL_REMETENTE,
      to: [process.env.EMAIL_RELATORIO],
      subject: assunto,
      html
    })
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
  return r.json();
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cabecalhos });

  const chaveEsperada = process.env.CHAVE_PONTO;
  if (!chaveEsperada) return resposta({ ok: false, erro: "CHAVE_PONTO não configurada no Netlify" }, 500);
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_RELATORIO || !process.env.EMAIL_REMETENTE) {
    return resposta({ ok: false, erro: "Variáveis RESEND_API_KEY, EMAIL_RELATORIO ou EMAIL_REMETENTE não configuradas" }, 500);
  }

  const url = new URL(req.url);

  let agendado = false;
  if (req.method === "POST") {
    try {
      agendado = !!(await req.clone().json())?.next_run;
    } catch {}
  }

  const chaveRecebida = req.headers.get("x-chave") || url.searchParams.get("chave");
  if (!agendado && chaveRecebida !== chaveEsperada) {
    return resposta({ ok: false, erro: "Chave inválida" }, 401);
  }

  const pedido = url.searchParams.get("dia");
  const dia = pedido && /^\d{4}-\d{2}-\d{2}$/.test(pedido) ? pedido : hojeBrasilia();

  try {
    const registros = await carregarRegistros();
    const { assunto, html, total } = montarRelatorio(registros, dia);
    const envio = await enviarEmail(assunto, html);
    return resposta({ ok: true, dia, registros: total, emailId: envio.id || null }, 200);
  } catch (erro) {
    return resposta({ ok: false, erro: String(erro.message || erro) }, 500);
  }
};
