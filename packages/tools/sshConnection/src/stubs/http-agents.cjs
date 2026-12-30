class UnsupportedHttpAgent {
  constructor() {
    throw new Error("SSH HTTP agent is not supported in Worker runtime");
  }
}

module.exports = {
  SSHTTPAgent: UnsupportedHttpAgent,
  SSHTTPSAgent: UnsupportedHttpAgent,
};
