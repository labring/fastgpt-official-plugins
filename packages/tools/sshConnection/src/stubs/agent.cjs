function unsupportedAgent() {
  throw new Error(
    "SSH agent authentication is not supported in Worker runtime",
  );
}

class UnsupportedAgent {
  constructor() {
    unsupportedAgent();
  }
}

module.exports = {
  AgentContext: UnsupportedAgent,
  AgentProtocol: UnsupportedAgent,
  BaseAgent: UnsupportedAgent,
  CygwinAgent: UnsupportedAgent,
  OpenSSHAgent: UnsupportedAgent,
  PageantAgent: UnsupportedAgent,
  createAgent: unsupportedAgent,
  isAgent: () => false,
};
