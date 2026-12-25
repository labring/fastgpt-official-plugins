import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";

type CloudflareTcpSocket = {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  closed: Promise<void>;
  close(): Promise<void>;
  startTls(options?: Record<string, unknown>): CloudflareTcpSocket;
};

type CloudflareSocketsModule = {
  connect(
    address: string,
    options?: { secureTransport?: "off" | "on" | "starttls" },
  ): CloudflareTcpSocket;
};

export function isCloudflareWorkerRuntime(): boolean {
  return (
    typeof navigator === "object" &&
    navigator !== null &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}

/**
 * Socket adapter for `pg` in workerd (Cloudflare Workers) runtimes backed by `cloudflare:sockets`.
 * Needed because `pg-cloudflare`'s package exports map resolves to an empty stub when bundled
 * with a Node target, causing `pg` to fail at runtime in workerd.
 */
export class CloudflareSocket extends EventEmitter {
  writable = false;
  destroyed = false;
  private _upgrading = false;
  private _upgraded = false;
  private _cfSocket: CloudflareTcpSocket | null = null;
  private _cfWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private _cfReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  constructor(private readonly ssl: boolean | Record<string, unknown>) {
    super();
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }

  ref(): this {
    return this;
  }

  unref(): this {
    return this;
  }

  async connect(
    port: number,
    host: string,
    connectListener?: () => void,
  ): Promise<this> {
    try {
      if (connectListener) {
        this.once("connect", connectListener);
      }
      const options = this.ssl
        ? { secureTransport: "starttls" as const }
        : undefined;
      const mod = (await import(
        /* @vite-ignore */ "cloudflare:sockets"
      )) as CloudflareSocketsModule;
      const socket = mod.connect(`${host}:${port}`, options);
      this._cfSocket = socket;
      this._cfWriter = socket.writable.getWriter();
      this._addClosedHandler(socket);
      this._cfReader = socket.readable.getReader();

      if (this.ssl) {
        this._listenOnce().catch((e) => this.emit("error", e));
      } else {
        this._listen().catch((e) => this.emit("error", e));
      }

      await this._cfWriter.ready;
      this.writable = true;
      this.emit("connect");
      return this;
    } catch (error) {
      this.emit("error", error);
      return this;
    }
  }

  private async _listen(): Promise<void> {
    const reader = this._cfReader;
    if (!reader) {
      return;
    }
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      this.emit("data", Buffer.from(value));
    }
  }

  private async _listenOnce(): Promise<void> {
    const reader = this._cfReader;
    if (!reader) {
      return;
    }
    const { done, value } = await reader.read();
    if (!done && value) {
      this.emit("data", Buffer.from(value));
    }
  }

  write(
    data: string | Uint8Array | Buffer,
    encodingOrCallback:
      | BufferEncoding
      | ((err?: Error | null) => void) = "utf8",
    callback: (err?: Error | null) => void = () => {},
  ): boolean {
    const encoding: BufferEncoding =
      typeof encodingOrCallback === "function" ? "utf8" : encodingOrCallback;
    const cb =
      typeof encodingOrCallback === "function" ? encodingOrCallback : callback;

    if (data.length === 0) {
      cb();
      return true;
    }

    const bytes =
      typeof data === "string"
        ? Buffer.from(data, encoding)
        : Buffer.from(data);
    const writer = this._cfWriter;
    if (!writer) {
      cb(new Error("Socket is not connected"));
      return false;
    }

    writer.write(bytes).then(
      () => cb(),
      (err) => cb(err instanceof Error ? err : new Error(String(err))),
    );
    return true;
  }

  end(
    data: string | Uint8Array | Buffer = Buffer.alloc(0),
    encoding: BufferEncoding = "utf8",
    callback?: (err?: Error | null) => void,
  ): this {
    this.write(data, encoding, (err) => {
      const socket = this._cfSocket;
      socket
        ?.close()
        .then(() => {
          if (this._cfSocket === socket) {
            this._cfSocket = null;
            this.emit("close");
          }
        })
        .catch((e) => this.emit("error", e));
      callback?.(err);
    });
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    return this.end();
  }

  startTls(options?: Record<string, unknown>): void {
    if (this._upgraded) {
      this.emit("error", new Error("Cannot call startTls() more than once"));
      return;
    }
    if (!this._cfSocket || !this._cfWriter || !this._cfReader) {
      this.emit("error", new Error("Socket is not connected"));
      return;
    }
    this._cfWriter.releaseLock();
    this._cfReader.releaseLock();
    this._upgrading = true;
    const tlsSocket = this._cfSocket.startTls(options);
    this._cfSocket = tlsSocket;
    this._cfWriter = tlsSocket.writable.getWriter();
    this._cfReader = tlsSocket.readable.getReader();
    this._addClosedHandler(tlsSocket);
    this._listen().catch((e) => this.emit("error", e));
  }

  private _addClosedHandler(socket: CloudflareTcpSocket): void {
    socket.closed
      .then(() => {
        if (!this._upgrading) {
          if (this._cfSocket === socket) {
            this._cfSocket = null;
            this.emit("close");
          }
        } else {
          this._upgrading = false;
          this._upgraded = true;
        }
      })
      .catch((e) => this.emit("error", e));
  }
}
