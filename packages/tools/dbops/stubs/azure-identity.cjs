// Stubbed @azure/identity for Worker builds.
// dbops SQL Server connects with username/password (or domain) only and does not use Azure Entra ID.
function unsupportedAzureAuth() {
  throw new Error(
    "Azure Entra ID authentication is not supported in Worker runtime",
  );
}

class UnsupportedCredential {
  constructor() {
    unsupportedAzureAuth();
  }
}

module.exports = {
  UsernamePasswordCredential: UnsupportedCredential,
  ManagedIdentityCredential: UnsupportedCredential,
  DefaultAzureCredential: UnsupportedCredential,
  ClientSecretCredential: UnsupportedCredential,
};
