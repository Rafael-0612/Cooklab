const http = require("http");

const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.url === "/") {
    res.end(JSON.stringify({
      app: "CookLab",
      status: "online",
      message: "Servidor funcionando!"
    }));
  } else {
    res.writeHead(404);
    res.end(JSON.stringify({
      error: "Rota não encontrada"
    }));
  }
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("CookLab iniciado na porta " + PORT);
});
