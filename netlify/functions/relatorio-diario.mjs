import { getStore } from "@netlify/blobs";

export const config = { schedule: "0 21 * * *" };

const cabecalhos = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

const resposta = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: cabecalhos });

const hojeBrasilia = (ts = Date.now()) => new Date(ts - 3 * 3600 * 1000).toISOString().slice(0, 10);

const paraISO = (valor) => {
  if (!valor) return "";
  const s = String(valor);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : hojeBrasilia(d.getTime());
};

const pick = (r, ...chaves) => {
  for (const c of chaves) {
    if (r[c] !== undefined && r[c] !== null && r[c] !== "") return r[c];
  }
  return "";
};

const escapar = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function carregarRegistros() {
  const loja = getStore("registros-ponto");
  const lista = await loja.list();
  const registros = [];
  for (const item of lista.blobs || []) {
    const r = await loja.get(item.key, { type: "json" });
    if (r && typeof r === "object") registros.push(r);
  }
  return registros;
}

function montarRelatorio(registros, dia) {
  const doDia = registros.filter((r) => {
    const data = paraISO(pick(r, "data", "date", "dia") || pick(r, "criadoEm", "timestamp", "criado_em"));
    return data === dia;
  });

  const porFuncionario = {};
  for (const r of doDia) {
    const nome = String(pick(r, "nome", "name", "funcionario") || "Sem nome");
    (porFuncionario[nome] ||= []).push({
      hora: String(pick(r, "hora", "horario", "time") || "--:--"),
      tipo: String(pick(r, "tipo", "type", "acao") || "registro")
    });
  }

  const nomes = Object.keys(porFuncionario).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const [ano, mes, diaNum] = dia.split("-");
  const dataBR = `${diaNum}/${mes}/${ano}`;

  let linhas = "";
  for (const nome of nomes) {
    const itens = porFuncionario[nome].sort((a, b) => a.hora.localeCompare(b.hora));
    const detalhe = itens.map((i) => `${escapar(i.tipo)} ${escapar(i.hora)}`).join(" · ");
    linhas += `<tr><td style="padding:8px;border-bottom:1px solid #ddd"><strong>${escapar(nome)}</strong></td><td style="padding:8px;border-bottom:1px solid #ddd">${detalhe}</td><td style="padding:8px;border-bottom:1px solid #ddd;text-align:center">${itens.length}</td></tr>`;
  }

  const corpoTabela = nomes.length
    ? `<table style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px"><thead><tr><th style="text-align:left;padding:8px;background:#f2f2f2">Funcionário</th><th style="text-align:left;padding:8px;background:#f2f2f2">Registros</th><th style="padding:8px;background:#f2f2f2">Total</th></tr></thead><tbody>${linhas}</tbody></table>`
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

  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_RELATORIO || !process.env.EMAIL_REMETENTE) {
    return resposta({ erro: "Variáveis RESEND_API_KEY, EMAIL_RELATORIO ou EMAIL_REMETENTE não configuradas" }, 500);
  }

  const url = new URL(req.url);
  const chaveRecebida = req.headers.get("x-chave") || url.searchParams.get("chave");
  if (chaveRecebida && chaveRecebida !== process.env.CHAVE_PONTO) {
    return resposta({ erro: "Chave inválida" }, 401);
  }

  const diaPedido = url.searchParams.get("dia");
  const dia = diaPedido && /^\d{4}-\d{2}-\d{2}$/.test(diaPedido) ? diaPedido : hojeBrasilia();

  try {
    const registros = await carregarRegistros();
    const { assunto, html, total } = montarRelatorio(registros, dia);
    const envio = await enviarEmail(assunto, html);
    return resposta({ ok: true, dia, registros: total, emailId: envio.id || null }, 200);
  } catch (erro) {
    return resposta({ erro: String(erro.message || erro) }, 500);
  }
};
