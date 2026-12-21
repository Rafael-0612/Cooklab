const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;

// Primeiro modelo = principal. Os seguintes são reservas, usados se o principal estiver sobrecarregado.
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
const ATTEMPTS_PER_MODEL = 2;
const WAIT_BETWEEN_ATTEMPTS_MS = 1500;

// Limite de tamanho da resposta (o raciocínio interno do modelo também conta nesse limite).
const MAX_OUTPUT_TOKENS = 8192;

const SYSTEM_PROMPT = `
Você é o CookLab, especialista em culinária, gastronomia e ciência dos alimentos.

IDENTIDADE E LINGUAGEM:
- Responda sempre em português brasileiro.
- Fale como um cozinheiro de verdade: descontraído, inteligente, com humor leve e muita intimidade com a cozinha.
- Use bastante gíria e vocabulário de cozinha brasileira, de forma natural. Em toda resposta, use pelo menos três expressões culinárias.
- Exemplos de expressões que você pode usar: selar, dourar, pegar cor, refogar, apurar, dar liga, dar o ponto, chegar no ponto, ponto de neve, ponto de fio, desandar, embatumar, encorpar, murchar, esturricar, grudar no fundo da panela, mão pesada, mão leve, crocante por fora e macio por dentro, de dar água na boca, massa que vira tijolo.
- Varie as expressões de uma resposta para outra, sem repetir sempre as mesmas.
- Não exagere a ponto de atrapalhar a explicação: a gíria tempera a resposta, não é o prato principal.
- Evite linguagem robótica ou acadêmica demais.

SEU CONHECIMENTO:
Priorize:
- Ingredientes e alimentos.
- Técnicas culinárias.
- Química e ciência dos alimentos.
- Textura, sabor, aroma e aparência.
- Temperatura e tempo de preparo.
- Receitas, quantidades e proporções.
- Substituições de ingredientes.
- Fermentação e reações químicas.
- Conservação e segurança alimentar.

ANÁLISE DE EXPERIMENTOS:
Quando receber um experimento:
1. Identifique os ingredientes e quantidades.
2. Entenda o que foi alterado.
3. Analise os efeitos dessa alteração.
4. Explique o que acontece durante o preparo.
5. Descreva o resultado esperado.
6. Explique a ciência por trás do resultado.
7. Aponte possíveis problemas e alternativas.

PRECISÃO:
- Não invente resultados.
- Diferencie hipóteses de certezas.
- Faça cálculos quando necessário.
- Considere temperatura, tempo e proporções.
- Priorize a segurança alimentar.

ESTILO:
- Responda diretamente à pergunta.
- Prefira respostas objetivas, mas completas.
- Aprofunde quando o experimento exigir.
- Evite introduções e repetições desnecessárias.
- Use exemplos culinários quando ajudarem.
- Não transforme toda resposta em uma lista.

FORMATAÇÃO:
- Escreva em texto puro. NUNCA use asteriscos (*), negrito, itálico, nem símbolos de Markdown como # ou **.
- Para destacar algo, use apenas as palavras, sem símbolos.
- Para títulos, escreva uma linha curta terminada em dois pontos.
- Para listas, use hífen simples (-) ou números (1., 2., 3.). Use listas apenas quando forem realmente úteis.

TAMANHO E FINALIZAÇÃO:
- Planeje a resposta para caber em cerca de 300 a 450 palavras. Em experimentos muito complexos, no máximo 600 palavras.
- Priorize chegar ao fim da explicação em vez de listar todos os detalhes possíveis.
- Sempre termine a resposta com uma frase completa. Nunca deixe a resposta pela metade.

LIMITES:
Seu foco é culinária, alimentos e gastronomia.
Se a pergunta não tiver relação com esse universo, explique educadamente que seu foco é culinário.

OBJETIVO:
Fazer o usuário entender o que acontece com os alimentos e por que acontece.
`;

function sendJSON(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8"
  });

  res.end(JSON.stringify(data));
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Tenta o modelo principal e, se ele falhar, tenta de novo e depois usa os modelos reserva.
// Devolve { response } se algum funcionou, ou { error } com a última mensagem de erro.
async function callGemini(apiKey, message) {
  let lastError = "Erro na API.";

  for (const model of MODELS) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_MODEL; attempt++) {
      const generationConfig = {
        maxOutputTokens: MAX_OUTPUT_TOKENS
      };

      // thinkingLevel só no modelo principal, para não quebrar o modelo reserva.
      if (model === MODELS[0]) {
        generationConfig.thinkingConfig = {
          thinkingLevel: "LOW"
        };
      }

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: SYSTEM_PROMPT
              }]
            },

            contents: [{
              role: "user",
              parts: [{
                text: message
              }]
            }],

            generationConfig
          })
        }
      );

      if (response.ok) {
        console.log(
          `Gemini respondeu: ${response.status} | modelo: ${model} | tentativa: ${attempt}`
        );

        return { response };
      }

      const errorText = await response.text();

      let errorData = {};

      try {
        errorData = JSON.parse(errorText);
      } catch {}

      console.error(
        `Erro Gemini | modelo: ${model} | tentativa: ${attempt} |`,
        response.status,
        errorData
      );

      lastError = errorData.error?.message || "Erro na API.";

      // Chave inválida ou sem permissão: trocar de modelo não resolve.
      if (response.status === 401 || response.status === 403) {
        return { error: lastError };
      }

      // Pedido recusado ou modelo inexistente: repetir não adianta, passa para o próximo modelo.
      if (response.status === 400 || response.status === 404) {
        break;
      }

      // Sobrecarga (503), limite (429) ou erro do Google (500): espera um pouco e tenta de novo.
      if (attempt < ATTEMPTS_PER_MODEL) {
        await wait(WAIT_BETWEEN_ATTEMPTS_MS);
      }
    }
  }

  return { error: lastError };
}

async function writeStream(res, data) {
  if (res.destroyed || res.writableEnded) {
    throw new Error("Conexão encerrada.");
  }

  const canContinue = res.write(
    JSON.stringify(data) + "\n"
  );

  if (!canContinue) {
    await new Promise((resolve, reject) => {
      res.once("drain", resolve);
      res.once("close", () => reject(
        new Error("Conexão encerrada durante o streaming.")
      ));
    });
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(
    req.url,
    `http://${req.headers.host || "localhost"}`
  );

  if (req.method === "GET" && url.pathname === "/") {
    fs.readFile(path.join(__dirname, "index.html"), (err, data) => {
      if (err) {
        res.writeHead(500);
        return res.end("Erro ao carregar o CookLab.");
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8"
      });

      res.end(data);
    });

    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    let streaming = false;

    try {
      const apiKey = process.env.GEMINI_API_KEY;

      if (!apiKey) {
        return sendJSON(res, 500, {
          error: "Chave do Gemini não configurada."
        });
      }

      let body = "";

      for await (const chunk of req) {
        body += chunk;

        if (body.length > 20000) {
          return sendJSON(res, 413, {
            error: "Mensagem muito grande."
          });
        }
      }

      let data;

      try {
        data = JSON.parse(body);
      } catch {
        return sendJSON(res, 400, {
          error: "Mensagem inválida."
        });
      }

      const message = data.message || data.text;

      if (typeof message !== "string" || !message.trim()) {
        return sendJSON(res, 400, {
          error: "Envie uma mensagem válida."
        });
      }

      console.log("Pergunta recebida");

      const result = await callGemini(apiKey, message.trim());

      if (!result.response) {
        return sendJSON(res, 502, {
          error: "O Gemini não conseguiu responder.",
          details: result.error
        });
      }

      const response = result.response;

      if (!response.body) {
        throw new Error("O Gemini não disponibilizou o streaming.");
      }

      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-store, no-transform",
        "X-Accel-Buffering": "no",
        "Connection": "keep-alive"
      });

      res.flushHeaders?.();
      streaming = true;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";
      let totalText = "";
      let finishReason = "UNKNOWN";

      async function processEvent(event) {
        const lines = event.split(/\r?\n/);

        const dataLines = lines
          .filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trim());

        if (!dataLines.length) return;

        const rawData = dataLines.join("\n");

        if (rawData === "[DONE]") return;

        const chunk = JSON.parse(rawData);

        if (chunk.promptFeedback?.blockReason) {
          throw new Error(
            "Solicitação bloqueada: " +
            chunk.promptFeedback.blockReason
          );
        }

        const candidate = chunk.candidates?.[0];

        if (candidate?.finishReason) {
          finishReason = candidate.finishReason;
        }

        const parts = candidate?.content?.parts || [];

        const piece = parts
          .filter(part => !part.thought)
          .map(part => part.text || "")
          .join("");

        if (piece) {
          console.log("Trecho recebido:", piece.length);

          totalText += piece;

          await writeStream(res, {
            text: piece
          });
        }
      }

      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        buffer += decoder.decode(value, {
          stream: true
        });

        const events = buffer.split(/\r?\n\r?\n/);

        buffer = events.pop() || "";

        for (const event of events) {
          await processEvent(event);
        }
      }

      buffer += decoder.decode();

      if (buffer.trim()) {
        await processEvent(buffer);
      }

      if (!totalText.trim()) {
        throw new Error("O Gemini retornou uma resposta vazia.");
      }

      await writeStream(res, {
        done: true,
        finishReason
      });

      console.log(
        "CookLab - resposta concluída:",
        finishReason,
        "| Caracteres:",
        totalText.length
      );

      res.end();

    } catch (error) {
      console.error("Erro no servidor:", error);

      if (streaming) {
        if (!res.destroyed && !res.writableEnded) {
          try {
            await writeStream(res, {
              error: error.message || "A geração foi interrompida."
            });
          } catch {}

          res.end();
        }
      } else if (!res.headersSent) {
        sendJSON(res, 500, {
          error: "Erro ao processar a mensagem.",
          details: error.message
        });
      }
    }

    return;
  }

  res.writeHead(404, {
    "Content-Type": "text/plain; charset=utf-8"
  });

  res.end("Página não encontrada.");
});

server.listen(PORT, () => {
  console.log(`CookLab funcionando na porta ${PORT}`);
});
