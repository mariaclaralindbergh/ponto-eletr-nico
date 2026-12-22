import { getStore } from "@netlify/blobs";

const cabecalhos = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

const resposta = (corpo, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: cabecalhos });

const idValido = (s) => typeof s === "string" && /^[\w-]{1,60}$/.test(s);

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cabecalhos });
  }

  const chaveEsperada = process.env.CHAVE_PONTO;
  if (!chaveEsperada) {
    return resposta({ ok: false, erro: "CHAVE_PONTO não configurada no Netlify" }, 500);
  }

  const url = new URL(req.url);
  const chaveRecebida = req.headers.get("x-chave") || url.searchParams.get("chave");
  if (chaveRecebida !== chaveEsperada) {
    return resposta({ ok: false, erro: "Chave inválida" }, 401);
  }

  const loja = getStore("registros-ponto");

  if (req.method === "POST") {
    let corpo;
    try {
      corpo = await req.json();
    } catch (e) {
      return resposta({ ok: false, erro: "Dados inválidos" }, 400);
    }

    if (corpo?.acao === "enviar") {
      const p = corpo.pacote;
      if (!p || !idValido(p.de) || !Array.isArray(p.registros)) {
        return resposta({ ok: false, erro: "Pacote inválido" }, 400);
      }
      await loja.setJSON(`pacote-${p.de}`, {
        ...p,
        registros: p.registros.slice(0, 5000),
        recebidoEm: new Date().toISOString()
      });
      return resposta({ ok: true }, 201);
    }

    if (corpo?.acao === "cadastro") {
      if (!Array.isArray(corpo.usuarios)) {
        return resposta({ ok: false, erro: "Cadastro inválido" }, 400);
      }
      await loja.setJSON("cadastro", {
        usuarios: corpo.usuarios.slice(0, 500),
        atualizadoEm: new Date().toISOString()
      });
      return resposta({ ok: true }, 201);
    }

    return resposta({ ok: false, erro: "Ação desconhecida" }, 400);
  }

  if (req.method === "GET") {
    const acao = url.searchParams.get("acao");

    if (acao === "receber") {
      const { blobs } = await loja.list({ prefix: "pacote-" });
      const pacotes = (
        await Promise.all(blobs.map((b) => loja.get(b.key, { type: "json" })))
      ).filter(Boolean);
      return resposta({ ok: true, pacotes });
    }

    if (acao === "cadastro") {
      const c = await loja.get("cadastro", { type: "json" });
      return resposta({ ok: true, usuarios: c ? c.usuarios : [] });
    }

    return resposta({ ok: false, erro: "Ação desconhecida" }, 400);
  }

  return resposta({ ok: false, erro: "Método não permitido" }, 405);
};
