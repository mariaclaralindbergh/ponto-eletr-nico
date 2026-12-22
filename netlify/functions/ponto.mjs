
import { getStore } from "@netlify/blobs";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

const response = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers
  });

export default async function handler(req) {
  // CORS
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers
    });
  }

  if (!["GET", "POST"].includes(req.method)) {
    return response({
      ok: false,
      erro: "Método não permitido"
    }, 405);
  }

  // VALIDAR CHAVE
  const expectedKey = process.env.CHAVE_PONTO;

  if (!expectedKey) {
    return response({
      ok: false,
      erro: "CHAVE_PONTO não configurada no Netlify"
    }, 500);
  }

  const url = new URL(req.url);

  const receivedKey =
    req.headers.get("x-chave") ||
    url.searchParams.get("chave");

  if (!receivedKey || receivedKey !== expectedKey) {
    return response({
      ok: false,
      erro: "Chave de sincronização inválida"
    }, 401);
  }

  try {
    const store = getStore("registros-ponto");

    // =================================
    // CONSULTAS GET
    // =================================

    if (req.method === "GET") {
      const action = url.searchParams.get("acao");

      // CONSULTAR CADASTRO
      if (action === "cadastro") {
        const cadastro = await store.get(
          "cadastro",
          { type: "json" }
        );

        return response({
          ok: true,
          usuarios: cadastro?.usuarios || []
        });
      }

      // CONSULTAR REGISTROS
      if (action === "receber") {
        const { blobs } = await store.list({
          prefix: "pacote-"
        });

        const pacotes = await Promise.all(
          blobs.map(async (blob) => {
            return await store.get(
              blob.key,
              { type: "json" }
            );
          })
        );

        return response({
          ok: true,
          pacotes: pacotes.filter(Boolean)
        });
      }

      return response({
        ok: false,
        erro: "Ação GET não reconhecida"
      }, 400);
    }

    // =================================
    // RECEBER DADOS POST
    // =================================

    const body = await req.json();

    // SALVAR CADASTRO DE FUNCIONÁRIOS
    if (body.acao === "cadastro") {
      if (!Array.isArray(body.usuarios)) {
        return response({
          ok: false,
          erro: "Cadastro de usuários inválido"
        }, 400);
      }

      const usuarios = body.usuarios;

      const ids = new Set();

      for (const usuario of usuarios) {
        if (
          !usuario.id ||
          !usuario.nome ||
          !usuario.matricula
        ) {
          return response({
            ok: false,
            erro: "Existe usuário com dados incompletos"
          }, 400);
        }

        if (ids.has(usuario.id)) {
          return response({
            ok: false,
            erro: "Existem usuários com IDs duplicados"
          }, 400);
        }

        ids.add(usuario.id);
      }

      await store.setJSON("cadastro", {
        usuarios,
        atualizadoEm: new Date().toISOString()
      });

      return response({
        ok: true,
        mensagem: "Cadastro sincronizado",
        total: usuarios.length
      });
    }

    // RECEBER REGISTROS DOS FUNCIONÁRIOS
    if (body.acao === "enviar") {
      const pacote = body.pacote;

      if (
        !pacote ||
        !pacote.de ||
        !Array.isArray(pacote.registros)
      ) {
        return response({
          ok: false,
          erro: "Pacote de registros inválido"
        }, 400);
      }

      const key =
        "pacote-" + encodeURIComponent(pacote.de);

      // RECUPERAR REGISTROS ANTERIORES
      const anterior = await store.get(
        key,
        { type: "json" }
      );

      // EVITAR REGISTROS DUPLICADOS
      const registros = new Map();

      for (const registro of anterior?.registros || []) {
        if (registro?.id) {
          registros.set(registro.id, registro);
        }
      }

      for (const registro of pacote.registros) {
        if (
          registro?.id &&
          registro.usuarioId === pacote.de
        ) {
          registros.set(registro.id, registro);
        }
      }

      // SALVAR PACOTE ATUALIZADO
      const atualizado = {
        ...pacote,
        registros: [...registros.values()],
        atualizadoEm: new Date().toISOString()
      };

      await store.setJSON(key, atualizado);

      return response({
        ok: true,
        mensagem: "Registros sincronizados",
        total: atualizado.registros.length
      });
    }

    return response({
      ok: false,
      erro: "Ação POST não reconhecida"
    }, 400);

  } catch (error) {
    console.error("Erro na sincronização:", error);

    return response({
      ok: false,
      erro: error.message || "Erro interno no servidor"
    }, 500);
  }
}
