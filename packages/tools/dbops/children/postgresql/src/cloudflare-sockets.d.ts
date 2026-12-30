declare module "cloudflare:sockets" {
  export interface Socket {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    closed: Promise<void>;
    close(): Promise<void>;
    startTls(options?: Record<string, unknown>): Socket;
  }

  export function connect(
    address: string | { hostname: string; port: number },
    options?: {
      secureTransport?: "off" | "on" | "starttls";
      allowHalfOpen?: boolean;
    },
  ): Socket;
}
