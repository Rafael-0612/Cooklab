
const http = require("http");
const fs = require("fs");
const path = require("path");

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/api/chat") {
    let body = "";

    req.on("data", chunk => {
      body += chunk;

      if (body.length > 10000) {
        req.destroy();
      }
    });

    req.on("end", () => {
      try {
        const data = JSON.parse(body);

        if (!data.message || typeof data.message !== "string") {
          res.writeHead(400, {
            "Content-Type": "application/json; charset=utf-8"
          });
          res.end(JSON.stringify({
            error: "Envie uma pergunta válida."
          }));
          return;
        }

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8"
        });

        res.end(JSON.stringify({
          reply: "Recebi sua pergunta: " + data.message,
          status: "connected"
        }));

      } catch (error) {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8"
        });
        res.end(JSON.stringify({
          error: "Mensagem inválida."
        }));
      }
    });

    return;
  }

  if (req.method === "GET" && req.url === "/") {
    const filePath = path.join(__dirname, "index.html");

    fs.readFile(filePath, (err, data) => {
      if (err) {
        console.error("Erro ao carregar index.html:", err);
        res.writeHead(500);
        res.end("Erro ao carregar CookLab");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8"
      });

      res.end(data);
    });

    return;
  }

  res.writeHead(404, {
    "Content-Type": "text/plain; charset=utf-8"
  });

  res.end("Página não encontrada");
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("CookLab iniciado na porta " + PORT);
});
