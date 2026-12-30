// Stubbed Emscripten WASM module used only for chacha20-poly1305@openssh.com.
// sshConnection excludes chacha20-poly1305 and negotiates AES-GCM / AES-CTR instead.
module.exports = async () => ({
  _malloc: () => 0,
  cwrap: () => () => {
    throw new Error(
      "chacha20-poly1305@openssh.com is not supported in Worker runtime",
    );
  },
});
