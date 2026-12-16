
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const MODEL = "gemini-3.8-flash";

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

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
        res.writeHead(500, {
          "Content-Type": "application/json"
        });

        return res.end(JSON.stringify({
          error: "Chave do Gemini não configurada."
        }));
      }

      let body = "";

      for await (const chunk of req) {
        body += chunk;

        if (body.length > 20000) {
          res.writeHead(413, {
            "Content-Type": "application/json"
          });

          return res.end(JSON.stringify({
            error: "Mensagem muito grande."
          }));
        }
      }

      const data = JSON.parse(body);
      const message = data.message || data.text;

      if (typeof message !== "string" || !message.trim()) {
        res.writeHead(400, {
          "Content-Type": "application/json"
        });

        return res.end(JSON.stringify({
          error: "Envie uma mensagem válida."
        }));
      }

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: `Você é o CookLab, um assistente especialista em culinária.

Responda sempre em português brasileiro.

Sua função é analisar experimentos culinários, ingredientes, quantidades, proporções, substituições e receitas.

Regras:
1. Interprete cuidadosamente as quantidades informadas.
2. Faça cálculos quando necessário.
3. Explique o que acontece com a receita após cada alteração.
4. Considere textura, sabor, consistência e resultado final.
5. Explique as causas dos efeitos observados.
6. Quando faltar informação, peça esclarecimentos.
7. Não invente resultados ou certezas.
8. Priorize a segurança alimentar.
9. Organize respostas complexas em tópicos.
10. Conclua todas as explicações sem encerrar frases pela metade.

Seja detalhado quando a pergunta exigir uma análise aprofundada, mas evite repetições desnecessárias.`
              }]
            },

            contents: [{
              role: "user",
              parts: [{ text: message }]
            }],

            generationConfig: {
              maxOutputTokens: 4000,
              thinkingConfig: {
                thinkingLevel: "LOW"
              }
            }
          })
        }
      );

      if (!response.ok) {
        const errorText = await response.text();

        let errorData = {};
        try {
          errorData = JSON.parse(errorText);
        } catch {}

        console.error("Erro Gemini:", response.status, errorData);

        res.writeHead(502, {
          "Content-Type": "application/json"
        });

        return res.end(JSON.stringify({
          error: "O Gemini não conseguiu responder.",
          details: errorData.error?.message || "Erro na API."
        }));
      }

      if (!response.body) {
        throw new Error("O Gemini não disponibilizou o fluxo de resposta.");
      }

      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
      });

      res.flushHeaders?.();
      streaming = true;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";
      let totalText = "";
      let finishReason = "UNKNOWN";

      function processEvent(event) {
        const lines = event.split(/\r?\n/);

        const dataLines = lines
          .filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trim());

        if (!dataLines.length) return;

        const rawData = dataLines.join("\n");

        if (rawData === "[DONE]") return;

        const chunk = JSON.parse(rawData);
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
          totalText += piece;

          res.write(JSON.stringify({
            text: piece,
            finishReason
          }) + "\n");
        }

        if (chunk.promptFeedback?.blockReason) {
          throw new Error(
            "A solicitação foi bloqueada: " +
            chunk.promptFeedback.blockReason
          );
        }
      }

      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || "";

        for (const event of events) {
          processEvent(event);
        }
      }

      buffer += decoder.decode();

      if (buffer.trim()) {
        processEvent(buffer);
      }

      if (!totalText.trim()) {
        throw new Error("O Gemini retornou uma resposta vazia.");
      }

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
        if (!res.destroyed) {
          res.write(JSON.stringify({
            error: error.message || "A geração foi interrompida."
          }) + "\n");

          res.end();
        }
      } else if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json"
        });

        res.end(JSON.stringify({
          error: "Erro ao processar a mensagem.",
          details: error.message
        }));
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
