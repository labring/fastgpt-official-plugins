class Server {
  constructor() {
    throw new Error("SSH server is not supported in Worker runtime");
  }
}

module.exports = Server;
