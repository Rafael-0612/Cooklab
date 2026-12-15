
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;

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
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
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

      const result = await response.json();

      if (!response.ok) {
        console.error("Erro Gemini:", response.status, result);

        res.writeHead(502, {
          "Content-Type": "application/json"
        });

        return res.end(JSON.stringify({
          error: "O Gemini não conseguiu responder.",
          details: result.error?.message || "Erro na API."
        }));
      }

      const candidate = result.candidates?.[0];

      let reply = candidate?.content?.parts
        ?.filter(part => !part.thought)
        .map(part => part.text || "")
        .join("")
        .trim();

      const finishReason = candidate?.finishReason || "UNKNOWN";

      if (!reply) {
        throw new Error(
          "O Gemini não retornou uma resposta utilizável. Motivo: " +
          finishReason
        );
      }

      if (finishReason === "MAX_TOKENS") {
        reply += "\n\n⚠️ A análise foi interrompida pelo limite de geração. Tente solicitar a continuação.";
      }

      console.log("CookLab - resposta concluída:", finishReason);

      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8"
      });

      res.end(JSON.stringify({
        reply,
        finishReason,
        truncated: finishReason === "MAX_TOKENS"
      }));

    } catch (error) {
      console.error("Erro no servidor:", error);

      if (!res.headersSent) {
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
