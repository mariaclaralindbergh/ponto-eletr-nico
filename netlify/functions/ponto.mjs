import { getStore } from "@netlify/blobs";

const cabecalhos = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

const resposta = (corpo, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: cabecalhos });

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cabecalhos });
  }

  const chaveEsperada = process.env.CHAVE_PONTO;
  if (!chaveEsperada) {
    return resposta({ erro: "CHAVE_PONTO não configurada no Netlify" }, 500);
  }

  const url = new URL(req.url);
  const chaveRecebida = req.headers.get("x-chave") || url.searchParams.get("chave");
  if (chaveRecebida !== chaveEsperada) {
    return resposta({ erro: "Chave inválida" }, 401);
  }

  const loja = getStore("registros-ponto");

  if (req.method === "POST") {
    const registro = await req.json();
    const chave = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await loja.setJSON(chave, registro);
    return resposta({ ok: true, chave }, 201);
  }

  if (req.method === "GET") {
    const { blobs } = await loja.list();
    const registros = await Promise.all(
      blobs.map((b) => loja.get(b.key, { type: "json" }))
    );
    return resposta(registros.filter(Boolean));
  }

  return resposta({ erro: "Método não permitido" }, 405);
};
