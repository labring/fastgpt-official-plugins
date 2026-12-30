// Optional native crypto binding used by ssh2; ssh2 catches this error and falls back to JS/node:crypto.
throw new Error("sshcrypto.node is not available in Worker runtime");
