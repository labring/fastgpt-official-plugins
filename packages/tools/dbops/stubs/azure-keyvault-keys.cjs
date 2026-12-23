// Stubbed @azure/keyvault-keys for Worker builds.
// dbops SQL Server does not use Always Encrypted Azure Key Vault.
function unsupportedKeyVault() {
  throw new Error(
    "Azure Key Vault Always Encrypted is not supported in Worker runtime",
  );
}

class UnsupportedKeyVaultClient {
  constructor() {
    unsupportedKeyVault();
  }
}

module.exports = {
  KeyClient: UnsupportedKeyVaultClient,
  CryptographyClient: UnsupportedKeyVaultClient,
};
